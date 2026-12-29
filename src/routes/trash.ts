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

async function hardDeleteSprint(env: Env, sprintId: string, projectId: string): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM work_item_sprints WHERE sprint_id = ?").bind(sprintId),
    env.DB.prepare(
      `UPDATE work_items
          SET sprint_id = (SELECT ws.sprint_id FROM work_item_sprints ws JOIN sprints s ON s.id = ws.sprint_id WHERE ws.item_id = work_items.id AND s.deleted_at IS NULL LIMIT 1),
              updated_at = ?
        WHERE project_id = ? AND sprint_id = ?`,
    ).bind(now(), projectId, sprintId),
    env.DB.prepare("DELETE FROM sprints WHERE id = ?").bind(sprintId),
  ]);
}

async function hardDeleteTestCase(env: Env, caseId: string): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("UPDATE work_items SET case_id = NULL WHERE case_id = ?").bind(caseId),
    env.DB.prepare("DELETE FROM test_runs WHERE case_id = ?").bind(caseId),
    env.DB.prepare("DELETE FROM test_cases WHERE id = ?").bind(caseId),
  ]);
}

async function hardDeleteTestSubmission(env: Env, submissionId: string): Promise<void> {
  await env.DB.prepare("DELETE FROM test_submissions WHERE id = ?").bind(submissionId).run();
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
// Sprints trash
// ---------------------------------------------------------------------------

export async function listTrashedSprints(req: Request, env: Env, who: Who): Promise<Response> {
  const url = new URL(req.url);
  const projectId = url.searchParams.get("project_id")?.trim() || null;
  if (projectId) {
    await requireProjectAccess(env, projectId, who, "owner");
  }
  const retentionDays = await getTrashRetentionDays(env);
  const isAdmin = who.role === "admin";

  const whereParts = ["p.deleted_at IS NULL", "s.deleted_at IS NOT NULL"];
  const args: unknown[] = [];
  if (projectId) {
    whereParts.push("s.project_id = ?");
    args.push(projectId);
  }

  let sql: string;
  if (isAdmin) {
    sql = `SELECT s.id, s.project_id, p.key AS project_key, p.name AS project_name,
                  s.name, s.status, s.start_date, s.end_date, s.deleted_at, s.deleted_by,
                  u.username AS deleted_by_username, u.display_name AS deleted_by_name,
                  (SELECT COUNT(*) FROM work_item_sprints ws JOIN work_items w ON w.id = ws.item_id WHERE ws.sprint_id = s.id AND w.deleted_at IS NULL) AS item_count
             FROM sprints s
             JOIN projects p ON p.id = s.project_id
             LEFT JOIN users u ON u.id = s.deleted_by
            WHERE ${whereParts.join(" AND ")}
            ORDER BY s.deleted_at DESC
            LIMIT 200`;
  } else {
    sql = `SELECT s.id, s.project_id, p.key AS project_key, p.name AS project_name,
                  s.name, s.status, s.start_date, s.end_date, s.deleted_at, s.deleted_by,
                  u.username AS deleted_by_username, u.display_name AS deleted_by_name,
                  (SELECT COUNT(*) FROM work_item_sprints ws JOIN work_items w ON w.id = ws.item_id WHERE ws.sprint_id = s.id AND w.deleted_at IS NULL) AS item_count
             FROM sprints s
             JOIN projects p ON p.id = s.project_id
             JOIN project_members pm ON pm.project_id = s.project_id AND pm.user_id = ? AND pm.role = 'owner'
             LEFT JOIN users u ON u.id = s.deleted_by
            WHERE ${whereParts.join(" AND ")}
            ORDER BY s.deleted_at DESC
            LIMIT 200`;
    args.unshift(who.user);
  }

  const rows = (await env.DB.prepare(sql).bind(...args).all<Record<string, unknown>>()).results;
  return json({
    retention_days: retentionDays,
    sprints: rows.map((r) => ({ ...r, expires_at: expiresAtMs(Number(r.deleted_at), retentionDays) })),
  });
}

async function requireTrashedSprintOwner(env: Env, sprintId: string, who: Who): Promise<{ id: string; project_id: string }> {
  const row = await env.DB.prepare("SELECT id, project_id, deleted_at FROM sprints WHERE id = ?")
    .bind(sprintId)
    .first<{ id: string; project_id: string; deleted_at: number | null }>();
  if (!row || !row.deleted_at) fail("not_found", "回收站中不存在该迭代");
  await requireProjectAccess(env, row.project_id, who, "owner");
  return { id: row.id, project_id: row.project_id };
}

export async function restoreSprint(env: Env, who: Who, sprintId: string): Promise<Response> {
  await requireTrashedSprintOwner(env, sprintId, who);
  await env.DB.prepare("UPDATE sprints SET deleted_at = NULL, deleted_by = NULL, updated_at = ? WHERE id = ?")
    .bind(now(), sprintId)
    .run();
  return json({ ok: true });
}

export async function permanentlyDeleteSprint(env: Env, who: Who, sprintId: string): Promise<Response> {
  const s = await requireTrashedSprintOwner(env, sprintId, who);
  await hardDeleteSprint(env, s.id, s.project_id);
  return json({ ok: true });
}

// ---------------------------------------------------------------------------
// Test cases trash
// ---------------------------------------------------------------------------

export async function listTrashedTestCases(req: Request, env: Env, who: Who): Promise<Response> {
  const url = new URL(req.url);
  const projectId = url.searchParams.get("project_id")?.trim() || null;
  let projectRole: ProjectRole | null = null;
  if (projectId) {
    const access = await requireProjectAccess(env, projectId, who, "member");
    projectRole = access.role;
  }
  const retentionDays = await getTrashRetentionDays(env);
  const isAdmin = who.role === "admin";

  const whereParts = ["p.deleted_at IS NULL", "tc.deleted_at IS NOT NULL"];
  const args: unknown[] = [];
  if (projectId) {
    whereParts.push("tc.project_id = ?");
    args.push(projectId);
  }

  let sql: string;
  if (isAdmin || projectRole === "owner") {
    sql = `SELECT tc.id, tc.project_id, p.key AS project_key, p.name AS project_name,
                  tc.seq, tc.title, tc.priority, tc.created_by, tc.deleted_at, tc.deleted_by,
                  u1.username AS deleted_by_username, u1.display_name AS deleted_by_name,
                  u2.username AS created_by_username, u2.display_name AS created_by_name
             FROM test_cases tc
             JOIN projects p ON p.id = tc.project_id
             LEFT JOIN users u1 ON u1.id = tc.deleted_by
             JOIN users u2 ON u2.id = tc.created_by
            WHERE ${whereParts.join(" AND ")}
            ORDER BY tc.deleted_at DESC
            LIMIT 200`;
  } else {
    sql = `SELECT tc.id, tc.project_id, p.key AS project_key, p.name AS project_name,
                  tc.seq, tc.title, tc.priority, tc.created_by, tc.deleted_at, tc.deleted_by,
                  u1.username AS deleted_by_username, u1.display_name AS deleted_by_name,
                  u2.username AS created_by_username, u2.display_name AS created_by_name
             FROM test_cases tc
             JOIN projects p ON p.id = tc.project_id
             JOIN project_members pm ON pm.project_id = tc.project_id AND pm.user_id = ?
             LEFT JOIN users u1 ON u1.id = tc.deleted_by
             JOIN users u2 ON u2.id = tc.created_by
            WHERE ${whereParts.join(" AND ")}
              AND (pm.role = 'owner' OR (pm.role = 'member' AND (tc.deleted_by = ? OR tc.created_by = ?)))
            ORDER BY tc.deleted_at DESC
            LIMIT 200`;
    args.unshift(who.user);
    args.push(who.user, who.user);
  }

  const rows = (await env.DB.prepare(sql).bind(...args).all<Record<string, unknown>>()).results;
  return json({
    retention_days: retentionDays,
    test_cases: rows.map((r) => ({ ...r, expires_at: expiresAtMs(Number(r.deleted_at), retentionDays) })),
  });
}

async function requireTrashedTestCasePermission(env: Env, caseId: string, who: Who): Promise<{ id: string }> {
  const row = await env.DB.prepare("SELECT id, project_id, created_by, deleted_at, deleted_by FROM test_cases WHERE id = ?")
    .bind(caseId)
    .first<{ id: string; project_id: string; created_by: string; deleted_at: number | null; deleted_by: string | null }>();
  if (!row || !row.deleted_at) fail("not_found", "回收站中不存在该测试用例");
  const { role } = await requireProjectAccess(env, row.project_id, who, "member");
  if (role !== "owner" && row.deleted_by !== who.user && row.created_by !== who.user) {
    fail("forbidden", "仅项目负责人、系统管理员、删除人或创建人可执行此操作");
  }
  return { id: row.id };
}

export async function restoreTestCase(env: Env, who: Who, caseId: string): Promise<Response> {
  await requireTrashedTestCasePermission(env, caseId, who);
  await env.DB.prepare("UPDATE test_cases SET deleted_at = NULL, deleted_by = NULL, updated_at = ? WHERE id = ?")
    .bind(now(), caseId)
    .run();
  return json({ ok: true });
}

export async function permanentlyDeleteTestCase(env: Env, who: Who, caseId: string): Promise<Response> {
  const tc = await requireTrashedTestCasePermission(env, caseId, who);
  await hardDeleteTestCase(env, tc.id);
  return json({ ok: true });
}

// ---------------------------------------------------------------------------
// Test submissions trash
// ---------------------------------------------------------------------------

export async function listTrashedTestSubmissions(req: Request, env: Env, who: Who): Promise<Response> {
  const url = new URL(req.url);
  const projectId = url.searchParams.get("project_id")?.trim() || null;
  let projectRole: ProjectRole | null = null;
  if (projectId) {
    const access = await requireProjectAccess(env, projectId, who, "member");
    projectRole = access.role;
  }
  const retentionDays = await getTrashRetentionDays(env);
  const isAdmin = who.role === "admin";

  const whereParts = ["p.deleted_at IS NULL", "ts.deleted_at IS NOT NULL"];
  const args: unknown[] = [];
  if (projectId) {
    whereParts.push("ts.project_id = ?");
    args.push(projectId);
  }

  let sql: string;
  if (isAdmin || projectRole === "owner") {
    sql = `SELECT ts.id, ts.project_id, p.key AS project_key, p.name AS project_name,
                  ts.seq, ts.title, ts.status, ts.env_version, ts.submitter_id, ts.deleted_at, ts.deleted_by,
                  u1.username AS deleted_by_username, u1.display_name AS deleted_by_name,
                  u2.username AS submitter_username, u2.display_name AS submitter_name
             FROM test_submissions ts
             JOIN projects p ON p.id = ts.project_id
             LEFT JOIN users u1 ON u1.id = ts.deleted_by
             JOIN users u2 ON u2.id = ts.submitter_id
            WHERE ${whereParts.join(" AND ")}
            ORDER BY ts.deleted_at DESC
            LIMIT 200`;
  } else {
    sql = `SELECT ts.id, ts.project_id, p.key AS project_key, p.name AS project_name,
                  ts.seq, ts.title, ts.status, ts.env_version, ts.submitter_id, ts.deleted_at, ts.deleted_by,
                  u1.username AS deleted_by_username, u1.display_name AS deleted_by_name,
                  u2.username AS submitter_username, u2.display_name AS submitter_name
             FROM test_submissions ts
             JOIN projects p ON p.id = ts.project_id
             JOIN project_members pm ON pm.project_id = ts.project_id AND pm.user_id = ?
             LEFT JOIN users u1 ON u1.id = ts.deleted_by
             JOIN users u2 ON u2.id = ts.submitter_id
            WHERE ${whereParts.join(" AND ")}
              AND (pm.role = 'owner' OR (pm.role = 'member' AND (ts.deleted_by = ? OR ts.submitter_id = ?)))
            ORDER BY ts.deleted_at DESC
            LIMIT 200`;
    args.unshift(who.user);
    args.push(who.user, who.user);
  }

  const rows = (await env.DB.prepare(sql).bind(...args).all<Record<string, unknown>>()).results;
  return json({
    retention_days: retentionDays,
    submissions: rows.map((r) => ({ ...r, expires_at: expiresAtMs(Number(r.deleted_at), retentionDays) })),
  });
}

async function requireTrashedSubmissionPermission(env: Env, submissionId: string, who: Who): Promise<{ id: string }> {
  const row = await env.DB.prepare("SELECT id, project_id, submitter_id, deleted_at, deleted_by FROM test_submissions WHERE id = ?")
    .bind(submissionId)
    .first<{ id: string; project_id: string; submitter_id: string; deleted_at: number | null; deleted_by: string | null }>();
  if (!row || !row.deleted_at) fail("not_found", "回收站中不存在该提测单");
  const { role } = await requireProjectAccess(env, row.project_id, who, "member");
  if (role !== "owner" && row.deleted_by !== who.user && row.submitter_id !== who.user) {
    fail("forbidden", "仅项目负责人、系统管理员、删除人或创建人可执行此操作");
  }
  return { id: row.id };
}

export async function restoreTestSubmission(env: Env, who: Who, submissionId: string): Promise<Response> {
  await requireTrashedSubmissionPermission(env, submissionId, who);
  await env.DB.prepare("UPDATE test_submissions SET deleted_at = NULL, deleted_by = NULL, updated_at = ? WHERE id = ?")
    .bind(now(), submissionId)
    .run();
  return json({ ok: true });
}

export async function permanentlyDeleteTestSubmission(env: Env, who: Who, submissionId: string): Promise<Response> {
  const sub = await requireTrashedSubmissionPermission(env, submissionId, who);
  await hardDeleteTestSubmission(env, sub.id);
  return json({ ok: true });
}

// ---------------------------------------------------------------------------
// Scheduled auto-purge
// ---------------------------------------------------------------------------

/** Daily scheduled maintenance: permanently delete projects, work items, sprints, test cases, and submissions past retention period. */
export async function purgeExpiredTrash(env: Env): Promise<{
  purged_projects: number;
  purged_items: number;
  purged_sprints: number;
  purged_test_cases: number;
  purged_submissions: number;
}> {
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

  const expiredSprints = (
    await env.DB.prepare(
      `SELECT s.id, s.project_id FROM sprints s
         JOIN projects p ON p.id = s.project_id
        WHERE s.deleted_at IS NOT NULL AND s.deleted_at < ? AND p.deleted_at IS NULL
        ORDER BY s.deleted_at ASC
        LIMIT ?`,
    )
      .bind(cutoff, PURGE_BATCH_LIMIT)
      .all<{ id: string; project_id: string }>()
  ).results;

  for (const sp of expiredSprints) {
    await hardDeleteSprint(env, sp.id, sp.project_id);
  }

  const expiredCases = (
    await env.DB.prepare(
      `SELECT tc.id FROM test_cases tc
         JOIN projects p ON p.id = tc.project_id
        WHERE tc.deleted_at IS NOT NULL AND tc.deleted_at < ? AND p.deleted_at IS NULL
        ORDER BY tc.deleted_at ASC
        LIMIT ?`,
    )
      .bind(cutoff, PURGE_BATCH_LIMIT)
      .all<{ id: string }>()
  ).results;

  for (const tc of expiredCases) {
    await hardDeleteTestCase(env, tc.id);
  }

  const expiredSubmissions = (
    await env.DB.prepare(
      `SELECT ts.id FROM test_submissions ts
         JOIN projects p ON p.id = ts.project_id
        WHERE ts.deleted_at IS NOT NULL AND ts.deleted_at < ? AND p.deleted_at IS NULL
        ORDER BY ts.deleted_at ASC
        LIMIT ?`,
    )
      .bind(cutoff, PURGE_BATCH_LIMIT)
      .all<{ id: string }>()
  ).results;

  for (const sub of expiredSubmissions) {
    await hardDeleteTestSubmission(env, sub.id);
  }

  return {
    purged_projects: expiredProjects.length,
    purged_items: expiredItems.length,
    purged_sprints: expiredSprints.length,
    purged_test_cases: expiredCases.length,
    purged_submissions: expiredSubmissions.length,
  };
}
