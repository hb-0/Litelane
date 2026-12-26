// Attachment upload/download/delete using R2 or DO Blobs fallback transparently.

import { maxAttachmentBytes, maxStorageBytes, type Who } from "../auth";
import { storageBackend } from "../blobs";
import type { Env } from "../env";
import { fail, json, newId, now } from "../http";
import { requireProjectAccess } from "./projects";

const SAFE_INLINE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "application/pdf",
]);

function sanitizeFilename(raw: string): string {
  const cleaned = raw
    .replace(/[\r\n\0/\\]+/g, "_")
    .trim()
    .slice(0, 180);
  return cleaned || "attachment";
}

function contentDisposition(filename: string, inline: boolean): string {
  const fallback = filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  const encoded = encodeURIComponent(filename);
  return `${inline ? "inline" : "attachment"}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

export async function getStorageInfo(env: Env, who: Who): Promise<Response> {
  if (who.role !== "admin") fail("forbidden", "仅系统管理员可执行此操作");
  const row = await env.DB.prepare(
    "SELECT COALESCE(SUM(size_bytes), 0) AS used_bytes, COUNT(*) AS file_count FROM attachments WHERE deleted_at IS NULL",
  ).first<{ used_bytes: number; file_count: number }>();

  return json({
    backend: storageBackend(env),
    used_bytes: Number(row?.used_bytes ?? 0),
    file_count: Number(row?.file_count ?? 0),
    max_storage_bytes: maxStorageBytes(env),
    max_attachment_bytes: maxAttachmentBytes(env),
  });
}

export async function uploadAttachment(req: Request, env: Env, who: Who, projectId: string): Promise<Response> {
  await requireProjectAccess(env, projectId, who, "member");
  if (!env.ATTACHMENTS) fail("internal", "不支持的存储后端配置");

  const ct = req.headers.get("Content-Type") ?? "";
  let fileBytes: ArrayBuffer;
  let filename = "attachment";
  let contentType = "application/octet-stream";
  let itemId: string | null = null;

  if (ct.includes("multipart/form-data")) {
    const form = await req.formData();
    const file = form.get("file");
    if (!file || typeof file === "string") fail("bad_request", "请选择要上传的文件");
    filename = sanitizeFilename(file.name || "attachment");
    contentType = (file.type || "application/octet-stream").split(";")[0].trim().toLowerCase();
    fileBytes = await file.arrayBuffer();
    const rawItem = form.get("item_id");
    if (typeof rawItem === "string" && rawItem.trim()) itemId = rawItem.trim();
  } else {
    const url = new URL(req.url);
    filename = sanitizeFilename(url.searchParams.get("filename") ?? "attachment");
    contentType = (ct || "application/octet-stream").split(";")[0].trim().toLowerCase();
    itemId = url.searchParams.get("item_id")?.trim() || null;
    fileBytes = await req.arrayBuffer();
  }

  const size = fileBytes.byteLength;
  if (size <= 0) fail("bad_request", "请选择要上传的文件");

  const singleLimit = maxAttachmentBytes(env);
  if (size > singleLimit) fail("payload_too_large", "附件超过单文件大小上限");

  if (itemId) {
    const item = await env.DB.prepare("SELECT id FROM work_items WHERE id = ? AND project_id = ?")
      .bind(itemId, projectId)
      .first();
    if (!item) fail("not_found", "工作项不存在");
  }

  const usage = await env.DB.prepare(
    "SELECT COALESCE(SUM(size_bytes), 0) AS used FROM attachments WHERE deleted_at IS NULL",
  ).first<{ used: number }>();
  if (Number(usage?.used ?? 0) + size > maxStorageBytes(env)) {
    fail("quota_exceeded", "附件存储空间已满，请联系管理员清理");
  }

  const id = newId("att_");
  const storageKey = `p/${projectId}/${id}`;
  const t = now();

  await env.ATTACHMENTS.put(storageKey, fileBytes, {
    httpMetadata: { contentType },
  });

  const stmts: D1PreparedStatement[] = [
    env.DB.prepare(
      `INSERT INTO attachments (id, project_id, item_id, uploader_id, filename, content_type, size_bytes, storage_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, projectId, itemId, who.user, filename, contentType, size, storageKey, t),
  ];

  if (itemId) {
    stmts.push(
      env.DB.prepare(
        "INSERT INTO activities (project_id, item_id, actor_id, action, detail, created_at) VALUES (?, ?, ?, 'attach', ?, ?)",
      ).bind(projectId, itemId, who.user, JSON.stringify({ filename, size_bytes: size }), t),
    );
  }

  await env.DB.batch(stmts);

  return json(
    {
      attachment: {
        id,
        project_id: projectId,
        item_id: itemId,
        uploader_id: who.user,
        uploader_name: who.display_name,
        filename,
        content_type: contentType,
        size_bytes: size,
        created_at: t,
        url: `/api/attachments/${id}`,
      },
    },
    201,
  );
}

export async function downloadAttachment(req: Request, env: Env, who: Who, attId: string): Promise<Response> {
  if (!env.ATTACHMENTS) fail("internal", "不支持的存储后端配置");
  const row = await env.DB.prepare(
    "SELECT id, project_id, filename, content_type, size_bytes, storage_key FROM attachments WHERE id = ? AND deleted_at IS NULL",
  )
    .bind(attId)
    .first<{
      id: string;
      project_id: string;
      filename: string;
      content_type: string;
      size_bytes: number;
      storage_key: string;
    }>();
  if (!row) fail("not_found", "附件不存在");

  await requireProjectAccess(env, row.project_id, who, "viewer");

  const obj = await env.ATTACHMENTS.get(row.storage_key);
  if (!obj) fail("not_found", "附件不存在");

  const forceDownload = new URL(req.url).searchParams.get("download") === "1";
  const inline = !forceDownload && SAFE_INLINE_TYPES.has(row.content_type);
  const safeContentType = inline ? row.content_type : "application/octet-stream";

  return new Response(obj.body, {
    status: 200,
    headers: {
      "Content-Type": safeContentType,
      "Content-Length": String(row.size_bytes),
      "Content-Disposition": contentDisposition(row.filename, inline),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=31536000, immutable",
    },
  });
}

export async function deleteAttachment(env: Env, who: Who, attId: string): Promise<Response> {
  const row = await env.DB.prepare(
    "SELECT id, project_id, uploader_id, storage_key FROM attachments WHERE id = ? AND deleted_at IS NULL",
  )
    .bind(attId)
    .first<{ id: string; project_id: string; uploader_id: string; storage_key: string }>();
  if (!row) fail("not_found", "附件不存在");

  const { role } = await requireProjectAccess(env, row.project_id, who, "member");
  if (row.uploader_id !== who.user && role !== "owner") {
    fail("forbidden", "无权删除该附件");
  }

  await env.DB.prepare("UPDATE attachments SET deleted_at = ? WHERE id = ?").bind(now(), attId).run();
  if (env.ATTACHMENTS) {
    await env.ATTACHMENTS.delete(row.storage_key);
  }
  return json({ ok: true });
}

/** Scheduled maintenance: purge soft-deleted blobs and orphaned unattached uploads older than 24h. */
export async function cleanupOrphanAttachments(env: Env): Promise<{ purged: number }> {
  if (!env.ATTACHMENTS) return { purged: 0 };
  const cutoff = now() - 24 * 3_600_000;
  const rows = (
    await env.DB.prepare(
      `SELECT id, storage_key FROM attachments
        WHERE deleted_at IS NOT NULL OR (item_id IS NULL AND created_at < ?)
        LIMIT 200`,
    )
      .bind(cutoff)
      .all<{ id: string; storage_key: string }>()
  ).results;

  if (rows.length === 0) return { purged: 0 };

  await env.ATTACHMENTS.delete(rows.map((r) => r.storage_key));
  const placeholders = rows.map(() => "?").join(",");
  await env.DB.prepare(`DELETE FROM attachments WHERE id IN (${placeholders})`)
    .bind(...rows.map((r) => r.id))
    .run();

  return { purged: rows.length };
}
