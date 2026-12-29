// Trash bin (soft-deleted projects & work items): listing, restore, permanent delete,
// configurable retention settings, and scheduled auto-purge.

import type { Who } from "../auth";
import type { ProjectRole } from "../domain";
import type { Env } from "../env";
import { fail, json, now, readJson } from "../http";
import { requireProjectAccess } from "./projects";

const DAY_MS = 86_400_000;
const DEFAULT_RETENTION_DAYS = 30;
const MIN_RETENTION_DAYS = 1;
const MAX_RETENTION_DAYS = 365;
const PURGE_BATCH_LIMIT = 200;

function parseEnvRetentionDays(env: Env): number {
  const n = Number(env.TRASH_RETENTION_DAYS);
  if (Number.isInteger(n) && n >= MIN_RETENTION_DAYS && n <= MAX_RETENTION_DAYS) {
    return n;
  }
  return DEFAULT_RETENTION_DAYS;
}

/** Resolve effective trash retention days: DB setting > env.TRASH_RETENTION_DAYS > 30. */
export async function getTrashRetentionDays(env: Env): Promise<number> {
  const row = await env.DB.prepare("SELECT retention_days FROM trash_settings WHERE id = 1")
    .first<{ retention_days: number }>();
  const val = Number(row?.retention_days);
  if (Number.isInteger(val) && val >= MIN_RETENTION_DAYS && val <= MAX_RETENTION_DAYS) {
    return val;
  }
  return parseEnvRetentionDays(env);
}

function expiresAtMs(deletedAt: number, retentionDays: number): number {
  return deletedAt + retentionDays * DAY_MS;
}

async function deleteStorageKeys(env: Env, keys: string[]): Promise<void> {
  if (keys.length === 0 || !env.ATTACHMENTS) return;
  for (let i = 0; i < keys.length; i += 500) {
    await env.ATTACHMENTS.delete(keys.slice(i, i + 500));
  }
}

async function hardDeleteWorkItem(env: Env, itemId: string): Promise<void> {
  const attRows = (
    await env.DB.prepare("SELECT storage_key FROM attachments WHERE item_id = ?")
      .bind(itemId)
      .all<{ storage_key: string }>()
  ).results;

  await env.DB.batch([
    env.DB.prepare("DELETE FROM attachments WHERE item_id = ?").bind(itemId),
    env.DB.prepare("DELETE FROM work_items WHERE id = ?").bind(itemId),
  ]);

  await deleteStorageKeys(
    env,
    attRows.map((r) => r.storage_key),
  );
}

export async function hardDeleteProject(env: Env, projectId: string): Promise<void> {
  const attRows = (
    await env.DB.prepare("SELECT storage_key FROM attachments WHERE project_id = ?")
      .bind(projectId)
      .all<{ storage_key: string }>()
  ).results;

  await env.DB.prepare("DELETE FROM projects WHERE id = ?").bind(projectId).run();

  await deleteStorageKeys(
    env,
    attRows.map((r) => r.storage_key),
  );
}

/** Verify project exists (including soft-deleted) and caller is owner or system admin. */
async function requireTrashedProjectOwner(env: Env, projectId: string, who: Who): Promise<{ id: string; key: string; name: string }> {
  const project = await env.DB.prepare(
    "SELECT id, key, name, deleted_at FROM projects WHERE id = ?",
  )
    .bind(projectId)
    .first<{ id: string; key: string; name: string; deleted_at: number | null }>();
  if (!project || !project.deleted_at) fail("not_found", "回收站中不存在该项目");

  if (who.role === "admin") return { id: project.id, key: project.key, name: project.name };

  const membership = await env.DB.prepare("SELECT role FROM project_members WHERE project_id = ? AND user_id = ?")
    .bind(projectId, who.user)
    .first<{ role: ProjectRole }>();
  if (!membership || membership.role !== "owner") {
    fail("forbidden", "仅项目负责人或系统管理员可执行此操作");
  }
  return { id: project.id, key: project.key, name: project.name };
}

// ---------------------------------------------------------------------------
// Retention settings (admin)
// ---------------------------------------------------------------------------

export async function getTrashSettings(env: Env, who: Who): Promise<Response> {
  if (who.role !== "admin") fail("forbidden", "仅系统管理员可执行此操作");
  const retentionDays = await getTrashRetentionDays(env);
  return json({ retention_days: retentionDays });
}

export async function updateTrashSettings(req: Request, env: Env, who: Who): Promise<Response> {
  if (who.role !== "admin") fail("forbidden", "仅系统管理员可执行此操作");
  const body = await readJson<{ retention_days?: unknown }>(req);
  const days = Number(body.retention_days);
  if (!Number.isInteger(days) || days < MIN_RETENTION_DAYS || days > MAX_RETENTION_DAYS) {
    fail("bad_request", "回收站保留天数需为 1-365 的整数");
  }
  await env.DB.prepare(
    `INSERT INTO trash_settings (id, retention_days, updated_at)
     VALUES (1, ?, ?)
     ON CONFLICT(id) DO UPDATE SET retention_days = excluded.retention_days, updated_at = excluded.updated_at`,
  )
    .bind(days, now())
    .run();
  return json({ retention_days: days });
}

// ---------------------------------------------------------------------------
// Project-scoped work item trash
// ---------------------------------------------------------------------------

export async function listTrashedItems(req: Request, env: Env, who: Who): Promise<Response> {
  const url = new URL(req.url);
  const projectId = url.searchParams.get("project_id")?.trim() || null;
  if (projectId) {
    return listProjectTrash(env, who, projectId);
  }

  const retentionDays = await getTrashRetentionDays(env);
  const isAdmin = who.role === "admin";
  const sql = isAdmin
    ? `SELECT w.id, w.project_id, p.key AS project_key, p.name AS project_name,
              w.seq, w.kind, w.title, w.status, w.priority,
              w.parent_id, w.reporter_id, w.deleted_at, w.deleted_by,
              u1.username AS deleted_by_username, u1.display_name AS deleted_by_name,
              u2.username AS reporter_username, u2.display_name AS reporter_name,
              (SELECT COUNT(*) FROM attachments a WHERE a.item_id = w.id AND a.deleted_at IS NULL) AS attachment_count
         FROM work_items w
         JOIN projects p ON p.id = w.project_id
         LEFT JOIN users u1 ON u1.id = w.deleted_by
         JOIN users u2 ON u2.id = w.reporter_id
        WHERE p.deleted_at IS NULL AND w.deleted_at IS NOT NULL
        ORDER BY w.deleted_at DESC
        LIMIT 200`
    : `SELECT w.id, w.project_id, p.key AS project_key, p.name AS project_name,
              w.seq, w.kind, w.title, w.status, w.priority,
              w.parent_id, w.reporter_id, w.deleted_at, w.deleted_by,
              u1.username AS deleted_by_username, u1.display_name AS deleted_by_name,
              u2.username AS reporter_username, u2.display_name AS reporter_name,
              (SELECT COUNT(*) FROM attachments a WHERE a.item_id = w.id AND a.deleted_at IS NULL) AS attachment_count
         FROM work_items w
         JOIN projects p ON p.id = w.project_id
         JOIN project_members pm ON pm.project_id = w.project_id AND pm.user_id = ?
         LEFT JOIN users u1 ON u1.id = w.deleted_by
         JOIN users u2 ON u2.id = w.reporter_id
        WHERE p.deleted_at IS NULL
          AND w.deleted_at IS NOT NULL
          AND (pm.role = 'owner' OR (pm.role = 'member' AND (w.deleted_by = ? OR w.reporter_id = ?)))
        ORDER BY w.deleted_at DESC
        LIMIT 200`;

  const rows = (
    await (isAdmin ? env.DB.prepare(sql) : env.DB.prepare(sql).bind(who.user, who.user, who.user)).all<Record<string, unknown>>()
  ).results;

  return json({
    retention_days: retentionDays,
    items: rows.map((r) => ({
      ...r,
      expires_at: expiresAtMs(Number(r.deleted_at), retentionDays),
    })),
  });
}

export async function listProjectTrash(env: Env, who: Who, projectId: string): Promise<Response> {
  const { role } = await requireProjectAccess(env, projectId, who, "member");
  const retentionDays = await getTrashRetentionDays(env);
  const isOwner = role === "owner";

  const whereSql = isOwner
    ? "w.project_id = ? AND w.deleted_at IS NOT NULL"
    : "w.project_id = ? AND w.deleted_at IS NOT NULL AND (w.deleted_by = ? OR w.reporter_id = ?)";
  const args = isOwner ? [projectId] : [projectId, who.user, who.user];

  const rows = (
    await env.DB.prepare(
      `SELECT w.id, w.project_id, p.key AS project_key, p.name AS project_name, w.seq, w.kind, w.title, w.status, w.priority,
              w.parent_id, w.reporter_id, w.deleted_at, w.deleted_by,
              u1.username AS deleted_by_username, u1.display_name AS deleted_by_name,
              u2.username AS reporter_username, u2.display_name AS reporter_name,
              (SELECT COUNT(*) FROM attachments a WHERE a.item_id = w.id AND a.deleted_at IS NULL) AS attachment_count
         FROM work_items w
         JOIN projects p ON p.id = w.project_id
         LEFT JOIN users u1 ON u1.id = w.deleted_by
         JOIN users u2 ON u2.id = w.reporter_id
        WHERE ${whereSql}
        ORDER BY w.deleted_at DESC
        LIMIT 200`,
    )
      .bind(...args)
      .all<Record<string, unknown>>()
  ).results;

  return json({
    retention_days: retentionDays,
    items: rows.map((r) => ({
      ...r,
      expires_at: expiresAtMs(Number(r.deleted_at), retentionDays),
    })),
  });
}

async function requireTrashedWorkItemPermission(
  env: Env,
  itemId: string,
  who: Who,
): Promise<{ id: string; project_id: string }> {
  const row = await env.DB.prepare(
    "SELECT id, project_id, reporter_id, deleted_at, deleted_by FROM work_items WHERE id = ?",
  )
    .bind(itemId)
    .first<{ id: string; project_id: string; reporter_id: string; deleted_at: number | null; deleted_by: string | null }>();
  if (!row || !row.deleted_at) fail("not_found", "回收站中不存在该工作项");

  const { role } = await requireProjectAccess(env, row.project_id, who, "member");
  if (role !== "owner" && row.deleted_by !== who.user && row.reporter_id !== who.user) {
    fail("forbidden", "仅项目负责人、系统管理员、删除人或创建人可执行此操作");
  }
  return { id: row.id, project_id: row.project_id };
}

export async function restoreWorkItem(env: Env, who: Who, itemId: string): Promise<Response> {
  await requireTrashedWorkItemPermission(env, itemId, who);
  await env.DB.prepare("UPDATE work_items SET deleted_at = NULL, deleted_by = NULL, updated_at = ? WHERE id = ?")
    .bind(now(), itemId)
    .run();
  return json({ ok: true });
}

export async function permanentlyDeleteWorkItem(env: Env, who: Who, itemId: string): Promise<Response> {
  await requireTrashedWorkItemPermission(env, itemId, who);
  await hardDeleteWorkItem(env, itemId);
  return json({ ok: true });
}

// ---------------------------------------------------------------------------
// System / owner project trash
// ---------------------------------------------------------------------------

export async function listTrashedProjects(env: Env, who: Who): Promise<Response> {
  const retentionDays = await getTrashRetentionDays(env);
  const isAdmin = who.role === "admin";
  const sql = isAdmin
    ? `SELECT p.id, p.key, p.name, p.description, p.status, p.deleted_at, p.deleted_by,
              u.username AS deleted_by_username, u.display_name AS deleted_by_name,
              (SELECT COUNT(*) FROM work_items w WHERE w.project_id = p.id) AS item_count,
              (SELECT COUNT(*) FROM attachments a WHERE a.project_id = p.id AND a.deleted_at IS NULL) AS attachment_count
         FROM projects p
         LEFT JOIN users u ON u.id = p.deleted_by
        WHERE p.deleted_at IS NOT NULL
        ORDER BY p.deleted_at DESC
        LIMIT 200`
    : `SELECT p.id, p.key, p.name, p.description, p.status, p.deleted_at, p.deleted_by,
              u.username AS deleted_by_username, u.display_name AS deleted_by_name,
              (SELECT COUNT(*) FROM work_items w WHERE w.project_id = p.id) AS item_count,
              (SELECT COUNT(*) FROM attachments a WHERE a.project_id = p.id AND a.deleted_at IS NULL) AS attachment_count
         FROM projects p
         JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = ? AND pm.role = 'owner'
         LEFT JOIN users u ON u.id = p.deleted_by
        WHERE p.deleted_at IS NOT NULL
        ORDER BY p.deleted_at DESC
        LIMIT 200`;

  const rows = (
    await (isAdmin ? env.DB.prepare(sql) : env.DB.prepare(sql).bind(who.user)).all<Record<string, unknown>>()
  ).results;

  return json({
    retention_days: retentionDays,
    projects: rows.map((r) => ({
      ...r,
      expires_at: expiresAtMs(Number(r.deleted_at), retentionDays),
    })),
  });
}

export async function restoreProject(env: Env, who: Who, projectId: string): Promise<Response> {
  await requireTrashedProjectOwner(env, projectId, who);
  await env.DB.prepare("UPDATE projects SET deleted_at = NULL, deleted_by = NULL, updated_at = ? WHERE id = ?")
    .bind(now(), projectId)
    .run();
  return json({ ok: true });
}

export async function permanentlyDeleteProject(env: Env, who: Who, projectId: string): Promise<Response> {
  await requireTrashedProjectOwner(env, projectId, who);
  await hardDeleteProject(env, projectId);
  return json({ ok: true });
}

// ---------------------------------------------------------------------------
// Scheduled auto-purge
// ---------------------------------------------------------------------------

/** Daily scheduled maintenance: permanently delete projects and work items past retention period. */
export async function purgeExpiredTrash(env: Env): Promise<{ purged_projects: number; purged_items: number }> {
  const retentionDays = await getTrashRetentionDays(env);
  const cutoff = now() - retentionDays * DAY_MS;

  const expiredProjects = (
    await env.DB.prepare(
      "SELECT id FROM projects WHERE deleted_at IS NOT NULL AND deleted_at < ? ORDER BY deleted_at ASC LIMIT ?",
    )
      .bind(cutoff, PURGE_BATCH_LIMIT)
      .all<{ id: string }>()
  ).results;

  for (const p of expiredProjects) {
    await hardDeleteProject(env, p.id);
  }

  const expiredItems = (
    await env.DB.prepare(
      `SELECT w.id FROM work_items w
         JOIN projects p ON p.id = w.project_id
        WHERE w.deleted_at IS NOT NULL AND w.deleted_at < ? AND p.deleted_at IS NULL
        ORDER BY w.deleted_at ASC
        LIMIT ?`,
    )
      .bind(cutoff, PURGE_BATCH_LIMIT)
      .all<{ id: string }>()
  ).results;

  for (const it of expiredItems) {
    await hardDeleteWorkItem(env, it.id);
  }

  return {
    purged_projects: expiredProjects.length,
    purged_items: expiredItems.length,
  };
}
