// Admin API handlers for inspecting, configuring, switching, and simplifying full migration
// across object storage backends (R2 / S3 / DO Blobs).

import { maxAttachmentBytes, maxStorageBytes, type Who } from "../auth";
import {
  activeBackendId,
  applyActiveStorage,
  backendLabel,
  bucketForBackend,
  bucketFromState,
  defaultBackendId,
  invalidateStorageCache,
  loadStorageState,
  probeBucket,
  rawCapabilities,
  storageBackend,
} from "../blobs";
import type { Env } from "../env";
import { fail, json, now, readJson } from "../http";
import { normalizeS3Endpoint, s3BucketFromConfig, s3ProfileId } from "../s3";

interface MaskedProfile {
  id: string;
  name: string;
  endpoint: string;
  bucket: string;
  region: string;
  access_key_id: string;
  has_secret: boolean;
  force_path_style: boolean;
  from_env: boolean;
}

interface BackendSummary {
  id: string;
  kind: "r2" | "do" | "s3";
  label: string;
  available: boolean;
  active: boolean;
}

const kindOf = (id: string): "r2" | "do" | "s3" => (id.startsWith("s3:") ? "s3" : id === "do" ? "do" : "r2");

const ATTACHMENT_PREFIX = "litelane/";
const CLEAR_PAGE_LIMIT = 500;

function requireAdmin(who: Who) {
  if (who.role !== "admin") fail("forbidden", "仅系统管理员可执行此操作");
}

export async function getStorageInfo(env: Env, who: Who): Promise<Response> {
  requireAdmin(who);
  const state = await loadStorageState(env, { force: true });
  const caps = rawCapabilities(env);
  const active = state.activeBackend ?? defaultBackendId(env);

  const row = await env.DB.prepare(
    "SELECT COALESCE(SUM(size_bytes), 0) AS used_bytes, COUNT(*) AS file_count FROM attachments WHERE deleted_at IS NULL",
  ).first<{ used_bytes: number; file_count: number }>();

  const dbProfileIds = new Set(
    (await env.DB.prepare("SELECT id FROM storage_profiles").all<{ id: string }>()).results.map((r) => r.id),
  );

  const ids = new Set<string>([active, ...state.profiles.keys()]);
  if (caps.has_r2) ids.add("r2");
  if (caps.has_do) ids.add("do");
  if (caps.env_s3_id) ids.add(caps.env_s3_id);

  const backends: BackendSummary[] = [...ids]
    .sort((a, b) => (a === active ? -1 : b === active ? 1 : a.localeCompare(b)))
    .map((id) => ({
      id,
      kind: kindOf(id),
      label: backendLabel(id, state.profiles),
      available: bucketFromState(env, id, state) !== null,
      active: id === active,
    }));

  const profiles: MaskedProfile[] = [...state.profiles.values()].map((p) => ({
    id: p.id,
    name: p.name,
    endpoint: p.endpoint,
    bucket: p.bucket,
    region: p.region,
    access_key_id: p.access_key_id,
    has_secret: Boolean(p.secret_access_key),
    force_path_style: p.force_path_style,
    from_env: !dbProfileIds.has(p.id) && p.id === caps.env_s3_id,
  }));

  return json({
    backend: storageBackend(env),
    used_bytes: Number(row?.used_bytes ?? 0),
    file_count: Number(row?.file_count ?? 0),
    max_storage_bytes: maxStorageBytes(env),
    max_attachment_bytes: maxAttachmentBytes(env),
    active_backend: active,
    default_backend: defaultBackendId(env),
    capabilities: caps,
    backends,
    profiles,
  });
}

interface ProfileBody {
  name?: string;
  endpoint?: string;
  bucket?: string;
  region?: string;
  access_key_id?: string;
  secret_access_key?: string;
  force_path_style?: boolean;
  test?: boolean;
}

function parseProfileInput(body: ProfileBody): {
  id: string;
  name: string;
  endpoint: string;
  bucket: string;
  region: string;
  access_key_id: string;
  secret_access_key: string;
  force_path_style: boolean;
} {
  let endpoint: string;
  try {
    endpoint = normalizeS3Endpoint(body.endpoint ?? "");
  } catch {
    fail("bad_request", "S3 Endpoint 必须是合法的 http/https 地址");
  }
  const bucket = (body.bucket ?? "").trim();
  const access_key_id = (body.access_key_id ?? "").trim();
  const region = (body.region ?? "").trim() || "auto";
  const force_path_style = body.force_path_style !== false;
  if (!bucket) fail("bad_request", "Bucket 名称不能为空");
  if (!access_key_id) fail("bad_request", "Access Key ID 不能为空");
  const name = (body.name ?? "").trim() || bucket;
  const id = s3ProfileId(endpoint, bucket);
  return {
    id,
    name,
    endpoint,
    bucket,
    region,
    access_key_id,
    secret_access_key: (body.secret_access_key ?? "").trim(),
    force_path_style,
  };
}

export async function handleAdminStorageSaveProfile(req: Request, env: Env, who: Who): Promise<Response> {
  requireAdmin(who);
  const body = await readJson<ProfileBody>(req);
  const p = parseProfileInput(body);
  const state = await loadStorageState(env, { force: true });
  const existing = state.profiles.get(p.id);
  const secret = p.secret_access_key || existing?.secret_access_key || "";
  if (!secret) fail("bad_request", "首次创建 S3 配置时必须填写 Secret Access Key");

  if (body.test) {
    try {
      await probeBucket(
        s3BucketFromConfig({
          endpoint: p.endpoint,
          bucket: p.bucket,
          region: p.region,
          access_key_id: p.access_key_id,
          secret_access_key: secret,
          force_path_style: p.force_path_style,
        }),
      );
    } catch (e) {
      fail("bad_request", `S3 连通性测试失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }

  const t = now();
  await env.DB.prepare(
    `INSERT INTO storage_profiles (id, name, endpoint, bucket, region, access_key_id, secret_access_key, force_path_style, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       endpoint = excluded.endpoint,
       bucket = excluded.bucket,
       region = excluded.region,
       access_key_id = excluded.access_key_id,
       secret_access_key = excluded.secret_access_key,
       force_path_style = excluded.force_path_style,
       updated_at = excluded.updated_at`,
  )
    .bind(p.id, p.name, p.endpoint, p.bucket, p.region, p.access_key_id, secret, p.force_path_style ? 1 : 0, t, t)
    .run();

  invalidateStorageCache();
  return json({
    ok: true,
    profile: {
      id: p.id,
      name: p.name,
      endpoint: p.endpoint,
      bucket: p.bucket,
      region: p.region,
      access_key_id: p.access_key_id,
      has_secret: true,
      force_path_style: p.force_path_style,
      from_env: false,
    },
  });
}

export async function handleAdminStorageDeleteProfile(env: Env, who: Who, id: string): Promise<Response> {
  requireAdmin(who);
  const decodedId = decodeURIComponent(id);
  const state = await loadStorageState(env, { force: true });
  const active = state.activeBackend ?? defaultBackendId(env);
  if (decodedId === active) fail("conflict", "不能删除当前正在使用的存储后端");
  await env.DB.prepare("DELETE FROM storage_profiles WHERE id = ?").bind(decodedId).run();
  invalidateStorageCache();
  return json({ ok: true });
}

export async function handleAdminStorageTest(req: Request, env: Env, who: Who): Promise<Response> {
  requireAdmin(who);
  const body = await readJson<ProfileBody & { backend_id?: string }>(req);
  const start = Date.now();
  let bucket: R2Bucket;
  if (body.backend_id) {
    try {
      bucket = await bucketForBackend(env, body.backend_id, { force: true });
    } catch (e) {
      fail("bad_request", e instanceof Error ? e.message : String(e));
    }
  } else {
    const p = parseProfileInput(body);
    const state = await loadStorageState(env, { force: true });
    const existing = state.profiles.get(p.id);
    const secret = p.secret_access_key || existing?.secret_access_key || "";
    if (!secret) fail("bad_request", "请填写 Secret Access Key");
    bucket = s3BucketFromConfig({
      endpoint: p.endpoint,
      bucket: p.bucket,
      region: p.region,
      access_key_id: p.access_key_id,
      secret_access_key: secret,
      force_path_style: p.force_path_style,
    });
  }
  try {
    await probeBucket(bucket!);
  } catch (e) {
    fail("bad_request", `连通性测试失败：${e instanceof Error ? e.message : String(e)}`);
  }
  return json({ ok: true, latency_ms: Date.now() - start });
}

export async function handleAdminStorageSwitch(req: Request, env: Env, who: Who): Promise<Response> {
  requireAdmin(who);
  const body = await readJson<{ backend_id?: string }>(req);
  const target = (body.backend_id ?? "").trim();
  if (!target) fail("bad_request", "请指定目标后端 backend_id");
  const state = await loadStorageState(env, { force: true });
  if (!bucketFromState(env, target, state)) {
    fail("bad_request", `存储后端 ${target} 当前不可用（请检查 Worker 绑定或 S3 配置）`);
  }
  const t = now();
  await env.DB.prepare(
    `INSERT INTO storage_settings (id, active_backend, updated_at)
     VALUES (1, ?, ?)
     ON CONFLICT(id) DO UPDATE SET active_backend = excluded.active_backend, updated_at = excluded.updated_at`,
  )
    .bind(target, t)
    .run();
  invalidateStorageCache();
  await applyActiveStorage(env, { force: true });
  return json({ ok: true, active_backend: activeBackendId(env), storage_backend: storageBackend(env) });
}

interface MigrateBody {
  source_backend?: string;
  target_backend?: string;
  clear_target?: boolean;
  phase?: "clear" | "copy";
  cursor?: string | null;
  batch_size?: number;
}

interface AttachmentRow {
  id: string;
  storage_key: string;
  content_type: string;
  size_bytes: number;
}

async function clearPrefixPage(bucket: R2Bucket, prefix: string, cursor?: string): Promise<{ deleted: number; nextCursor: string | null }> {
  const res = await bucket.list({ prefix, limit: CLEAR_PAGE_LIMIT, ...(cursor ? { cursor } : {}) });
  const keys = res.objects.map((o) => o.key).filter(Boolean);
  if (keys.length > 0) {
    await bucket.delete(keys);
  }
  return {
    deleted: keys.length,
    // Always pass undefined cursor when deleting from the front to avoid skipping objects in shifting listings.
    nextCursor: res.truncated && keys.length > 0 ? (res.cursor ?? null) : null,
  };
}

/**
 * Simplified full migration from `source_backend` to `target_backend` (defaults to active backend).
 * Optionally clears all objects under prefix `litelane/` in the target backend first.
 * Supports both one-shot execution (when `phase` and `batch_size` are omitted) and
 * paginated execution (used by the Web UI to stay within Cloudflare Free subrequest limits).
 */
export async function handleAdminStorageMigrate(req: Request, env: Env, who: Who): Promise<Response> {
  requireAdmin(who);
  const body = await readJson<MigrateBody>(req);
  const state = await loadStorageState(env, { force: true });
  const sourceId = (body.source_backend ?? "").trim();
  const targetId = (body.target_backend ?? (state.activeBackend ?? defaultBackendId(env))).trim();
  const clearTarget = body.clear_target === true;

  if (!sourceId) fail("bad_request", "请指定源存储后端");
  if (!targetId) fail("bad_request", "请指定目标存储后端");
  if (sourceId === targetId) fail("bad_request", "源后端与目标后端不能相同");

  const source = bucketFromState(env, sourceId, state);
  if (!source) fail("bad_request", `源存储后端 ${sourceId} 当前不可用`);
  const target = bucketFromState(env, targetId, state);
  if (!target) fail("bad_request", `目标存储后端 ${targetId} 当前不可用`);

  const countRow = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM attachments WHERE deleted_at IS NULL",
  ).first<{ n: number }>();
  const total = Number(countRow?.n ?? 0);

  const isPaged = body.phase !== undefined || (typeof body.batch_size === "number" && body.batch_size > 0);
  const batchSize =
    typeof body.batch_size === "number" && Number.isFinite(body.batch_size) && body.batch_size > 0
      ? Math.min(200, Math.floor(body.batch_size))
      : 500;

  let cleared = 0;
  let copied = 0;
  let bytesCopied = 0;
  let missing = 0;
  const errors: string[] = [];

  // Phase 1: Clear target bucket (`litelane/` prefix) if requested.
  if (body.phase === "clear" || (!body.phase && clearTarget)) {
    if (isPaged) {
      const page = await clearPrefixPage(target!, ATTACHMENT_PREFIX);
      cleared += page.deleted;
      // Check if more objects remain under prefix `litelane/` after deletion.
      const more = page.deleted > 0 ? await target!.list({ prefix: ATTACHMENT_PREFIX, limit: 1 }) : { objects: [] };
      const stillClearing = more.objects.length > 0;
      return json({
        ok: true,
        source_backend: sourceId,
        target_backend: targetId,
        clear_target: clearTarget,
        phase: stillClearing ? "clear" : "copy",
        done: false,
        cleared,
        copied: 0,
        total,
        bytes_copied: 0,
        missing: 0,
        errors,
        next_cursor: null,
      });
    }

    // One-shot clear loop with safety cap to avoid infinite loops if a backend rejects deletes.
    for (let round = 0; round < 100; round++) {
      const page = await clearPrefixPage(target!, ATTACHMENT_PREFIX);
      cleared += page.deleted;
      if (page.deleted === 0) break;
      const more = await target!.list({ prefix: ATTACHMENT_PREFIX, limit: 1 });
      if (more.objects.length === 0) break;
    }
  }

  // Phase 2: Copy all active attachments from source to target.
  let cursor = body.cursor ?? "";
  let nextCursor: string | null = null;
  let done = false;

  while (true) {
    const rows = (
      cursor
        ? await env.DB.prepare(
            `SELECT id, storage_key, content_type, size_bytes
               FROM attachments
              WHERE deleted_at IS NULL AND id > ?
              ORDER BY id ASC
              LIMIT ?`,
          )
            .bind(cursor, batchSize + 1)
            .all<AttachmentRow>()
        : await env.DB.prepare(
            `SELECT id, storage_key, content_type, size_bytes
               FROM attachments
              WHERE deleted_at IS NULL
              ORDER BY id ASC
              LIMIT ?`,
          )
            .bind(batchSize + 1)
            .all<AttachmentRow>()
    ).results;

    const hasMore = rows.length > batchSize;
    const slice = hasMore ? rows.slice(0, batchSize) : rows;

    for (const row of slice) {
      try {
        const obj = await source!.get(row.storage_key);
        if (!obj) {
          missing++;
          if (errors.length < 20) errors.push(`${row.storage_key}: missing in source`);
          continue;
        }
        const bytes = await obj.arrayBuffer();
        await target!.put(row.storage_key, bytes, {
          httpMetadata: { contentType: row.content_type || "application/octet-stream" },
        });
        copied++;
        bytesCopied += bytes.byteLength;
      } catch (e) {
        if (errors.length < 20) {
          errors.push(`${row.storage_key}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    }

    if (isPaged) {
      nextCursor = hasMore && slice.length > 0 ? slice[slice.length - 1].id : null;
      done = !hasMore;
      break;
    }

    if (!hasMore || slice.length === 0) {
      done = true;
      nextCursor = null;
      break;
    }
    cursor = slice[slice.length - 1].id;
  }

  return json({
    ok: true,
    source_backend: sourceId,
    target_backend: targetId,
    clear_target: clearTarget,
    phase: done ? "done" : "copy",
    done,
    cleared,
    copied,
    total,
    bytes_copied: bytesCopied,
    missing,
    errors,
    next_cursor: nextCursor,
  });
}
