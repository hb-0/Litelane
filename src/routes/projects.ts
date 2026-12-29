// Project CRUD and project membership / role checks.

import type { Who } from "../auth";
import { isProjectRole, type ProjectRole } from "../domain";
import type { Env } from "../env";
import { fail, json, newId, now, readJson } from "../http";

const ROLE_RANK: Record<ProjectRole, number> = { viewer: 1, member: 2, owner: 3 };

export interface ProjectRow {
  id: string;
  key: string;
  name: string;
  description: string;
  status: "active" | "archived";
  item_seq: number;
  tests_enabled: number;
  created_by: string;
  created_at: number;
  updated_at: number;
}

export interface ProjectAccess {
  project: ProjectRow;
  role: ProjectRole;
}

/** Verify project exists and caller holds at least `minRole`. System admins always have owner access. */
export async function requireProjectAccess(
  env: Env,
  projectId: string,
  who: Who,
  minRole: ProjectRole = "viewer",
): Promise<ProjectAccess> {
  const project = await env.DB.prepare(
    "SELECT id, key, name, description, status, item_seq, tests_enabled, created_by, created_at, updated_at FROM projects WHERE id = ? AND deleted_at IS NULL",
  )
    .bind(projectId)
    .first<ProjectRow>();
  if (!project) fail("not_found", "项目不存在");

  if (who.role === "admin") {
    return { project, role: "owner" };
  }

  const membership = await env.DB.prepare("SELECT role FROM project_members WHERE project_id = ? AND user_id = ?")
    .bind(projectId, who.user)
    .first<{ role: ProjectRole }>();
  if (!membership) fail("forbidden", "无权访问该项目");

  if (ROLE_RANK[membership.role] < ROLE_RANK[minRole]) {
    if (minRole === "owner") fail("forbidden", "仅项目负责人或系统管理员可执行此操作");
    fail("forbidden", "只读成员无法修改项目内容");
  }
  return { project, role: membership.role };
}

export async function listProjects(env: Env, who: Who): Promise<Response> {
  const isAdmin = who.role === "admin";
  const sql = isAdmin
    ? `SELECT p.*,
              COALESCE(pm.role, 'owner') AS my_role,
              (SELECT COUNT(*) FROM project_members m WHERE m.project_id = p.id) AS member_count,
              (SELECT COUNT(*) FROM work_items w WHERE w.project_id = p.id AND w.deleted_at IS NULL AND w.kind = 'story' AND w.status NOT IN ('done', 'closed')) AS open_stories,
              (SELECT COUNT(*) FROM work_items w WHERE w.project_id = p.id AND w.deleted_at IS NULL AND w.kind = 'task' AND w.status NOT IN ('done', 'closed')) AS open_tasks,
              (SELECT COUNT(*) FROM work_items w WHERE w.project_id = p.id AND w.deleted_at IS NULL AND w.kind = 'bug' AND w.status NOT IN ('done', 'closed')) AS open_bugs,
              (SELECT s.name FROM sprints s WHERE s.project_id = p.id AND s.status = 'active' AND s.deleted_at IS NULL ORDER BY s.created_at DESC LIMIT 1) AS active_sprint_name
         FROM projects p
         LEFT JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = ?
        WHERE p.deleted_at IS NULL
        ORDER BY CASE WHEN p.status = 'active' THEN 0 ELSE 1 END, p.updated_at DESC`
    : `SELECT p.*,
              pm.role AS my_role,
              (SELECT COUNT(*) FROM project_members m WHERE m.project_id = p.id) AS member_count,
              (SELECT COUNT(*) FROM work_items w WHERE w.project_id = p.id AND w.deleted_at IS NULL AND w.kind = 'story' AND w.status NOT IN ('done', 'closed')) AS open_stories,
              (SELECT COUNT(*) FROM work_items w WHERE w.project_id = p.id AND w.deleted_at IS NULL AND w.kind = 'task' AND w.status NOT IN ('done', 'closed')) AS open_tasks,
              (SELECT COUNT(*) FROM work_items w WHERE w.project_id = p.id AND w.deleted_at IS NULL AND w.kind = 'bug' AND w.status NOT IN ('done', 'closed')) AS open_bugs,
              (SELECT s.name FROM sprints s WHERE s.project_id = p.id AND s.status = 'active' AND s.deleted_at IS NULL ORDER BY s.created_at DESC LIMIT 1) AS active_sprint_name
         FROM projects p
         JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = ?
        WHERE p.deleted_at IS NULL
        ORDER BY CASE WHEN p.status = 'active' THEN 0 ELSE 1 END, p.updated_at DESC`;

  const rows = (await env.DB.prepare(sql).bind(who.user).all()).results;
  return json({ projects: rows });
}

export async function createProject(req: Request, env: Env, who: Who): Promise<Response> {
  if (who.role !== "admin" && who.role !== "project_admin") {
    fail("forbidden", "仅项目管理员或系统管理员可新建项目");
  }
  const body = await readJson<{ key?: string; name?: string; description?: string }>(req);
  const name = (body.name ?? "").trim();
  if (!name || name.length > 80) fail("bad_request", "项目名称不能为空（最多 80 字）");

  const key = (body.key ?? "").trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]{1,11}$/.test(key)) {
    fail("bad_request", "项目标识需为 2-12 位大写字母或数字，且以字母开头");
  }

  const description = (body.description ?? "").trim().slice(0, 2000);
  const id = newId("p_");
  const t = now();

  try {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO projects (id, key, name, description, status, item_seq, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'active', 0, ?, ?, ?)`,
      ).bind(id, key, name, description, who.user, t, t),
      env.DB.prepare(
        `INSERT INTO project_members (project_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)`,
      ).bind(id, who.user, t),
    ]);
  } catch (e: any) {
    if (String(e?.message ?? e).includes("UNIQUE")) {
      const trashed = await env.DB.prepare("SELECT id FROM projects WHERE key = ? AND deleted_at IS NOT NULL")
        .bind(key)
        .first<{ id: string }>();
      if (trashed) {
        fail("conflict", "该项目标识已被回收站中的项目占用，请先恢复或彻底删除");
      }
      fail("conflict", "该项目标识已被占用");
    }
    throw e;
  }

  return json(
    {
      project: {
        id,
        key,
        name,
        description,
        status: "active",
        item_seq: 0,
        tests_enabled: 1,
        created_by: who.user,
        created_at: t,
        updated_at: t,
        my_role: "owner",
      },
    },
    201,
  );
}

export async function getProject(env: Env, who: Who, projectId: string): Promise<Response> {
  const { project, role } = await requireProjectAccess(env, projectId, who, "viewer");
  const [membersRes, statsRow, testCaseRow] = await Promise.all([
    env.DB.prepare(
      `SELECT pm.user_id, pm.role, pm.joined_at, u.username, u.display_name, u.disabled_at
         FROM project_members pm
         JOIN users u ON u.id = pm.user_id
        WHERE pm.project_id = ?
        ORDER BY CASE pm.role WHEN 'owner' THEN 0 WHEN 'member' THEN 1 ELSE 2 END, u.display_name ASC`,
    )
      .bind(projectId)
      .all(),
    env.DB.prepare(
      `SELECT
          SUM(CASE WHEN kind = 'story' THEN 1 ELSE 0 END) AS total_stories,
          SUM(CASE WHEN kind = 'story' AND status NOT IN ('done', 'closed') THEN 1 ELSE 0 END) AS open_stories,
          SUM(CASE WHEN kind = 'task' THEN 1 ELSE 0 END) AS total_tasks,
          SUM(CASE WHEN kind = 'task' AND status NOT IN ('done', 'closed') THEN 1 ELSE 0 END) AS open_tasks,
          SUM(CASE WHEN kind = 'bug' THEN 1 ELSE 0 END) AS total_bugs,
          SUM(CASE WHEN kind = 'bug' AND status NOT IN ('done', 'closed') THEN 1 ELSE 0 END) AS open_bugs
         FROM work_items WHERE project_id = ? AND deleted_at IS NULL`,
    )
      .bind(projectId)
      .first(),
    env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM test_cases WHERE project_id = ? AND deleted_at IS NULL`,
    )
      .bind(projectId)
      .first<{ cnt: number }>(),
  ]);

  return json({
    project: { ...project, my_role: role },
    members: membersRes.results,
    stats: {
      total_stories: Number((statsRow as any)?.total_stories ?? 0),
      open_stories: Number((statsRow as any)?.open_stories ?? 0),
      total_tasks: Number((statsRow as any)?.total_tasks ?? 0),
      open_tasks: Number((statsRow as any)?.open_tasks ?? 0),
      total_bugs: Number((statsRow as any)?.total_bugs ?? 0),
      open_bugs: Number((statsRow as any)?.open_bugs ?? 0),
      test_cases_count: Number(testCaseRow?.cnt ?? 0),
    },
  });
}

export async function updateProject(req: Request, env: Env, who: Who, projectId: string): Promise<Response> {
  const { project } = await requireProjectAccess(env, projectId, who, "owner");
  const body = await readJson<{
    name?: string;
    description?: string;
    status?: "active" | "archived";
    tests_enabled?: boolean;
  }>(req);

  const name = body.name !== undefined ? body.name.trim() : project.name;
  if (!name || name.length > 80) fail("bad_request", "项目名称不能为空（最多 80 字）");
  const description = body.description !== undefined ? body.description.trim().slice(0, 2000) : project.description;
  const status = body.status === "archived" ? "archived" : body.status === "active" ? "active" : project.status;
  const testsEnabled =
    body.tests_enabled !== undefined ? (body.tests_enabled ? 1 : 0) : Number(project.tests_enabled ?? 1);
  const t = now();

  await env.DB.prepare(
    "UPDATE projects SET name = ?, description = ?, status = ?, tests_enabled = ?, updated_at = ? WHERE id = ?",
  )
    .bind(name, description, status, testsEnabled, t, projectId)
    .run();

  return json({ project: { ...project, name, description, status, tests_enabled: testsEnabled, updated_at: t } });
}

export async function upsertProjectMember(req: Request, env: Env, who: Who, projectId: string): Promise<Response> {
  await requireProjectAccess(env, projectId, who, "owner");
  const body = await readJson<{ user_id?: string; role?: ProjectRole }>(req);
  if (!body.user_id) fail("bad_request", "用户不存在");
  if (!isProjectRole(body.role ?? "member")) fail("bad_request", "无效的项目角色");
  const role: ProjectRole = body.role ?? "member";

  const user = await env.DB.prepare("SELECT id, username, display_name, disabled_at FROM users WHERE id = ?")
    .bind(body.user_id)
    .first<{ id: string; username: string; display_name: string; disabled_at: number | null }>();
  if (!user) fail("not_found", "用户不存在");

  // Prevent demoting the last owner of a project.
  if (role !== "owner") {
    const existing = await env.DB.prepare("SELECT role FROM project_members WHERE project_id = ? AND user_id = ?")
      .bind(projectId, user.id)
      .first<{ role: ProjectRole }>();
    if (existing?.role === "owner") {
      const owners = await env.DB.prepare(
        "SELECT COUNT(*) AS n FROM project_members WHERE project_id = ? AND role = 'owner'",
      )
        .bind(projectId)
        .first<{ n: number }>();
      if (Number(owners?.n ?? 0) <= 1) {
        fail("bad_request", "无法移除项目最后一位负责人");
      }
    }
  }

  const t = now();
  await env.DB.prepare(
    `INSERT INTO project_members (project_id, user_id, role, joined_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(project_id, user_id) DO UPDATE SET role = excluded.role`,
  )
    .bind(projectId, user.id, role, t)
    .run();

  return json({
    member: {
      user_id: user.id,
      username: user.username,
      display_name: user.display_name,
      role,
      joined_at: t,
      disabled_at: user.disabled_at,
    },
  });
}

export async function removeProjectMember(env: Env, who: Who, projectId: string, userId: string): Promise<Response> {
  await requireProjectAccess(env, projectId, who, "owner");
  const existing = await env.DB.prepare("SELECT role FROM project_members WHERE project_id = ? AND user_id = ?")
    .bind(projectId, userId)
    .first<{ role: ProjectRole }>();
  if (!existing) return json({ ok: true });

  if (existing.role === "owner") {
    const owners = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM project_members WHERE project_id = ? AND role = 'owner'",
    )
      .bind(projectId)
      .first<{ n: number }>();
    if (Number(owners?.n ?? 0) <= 1) {
      fail("bad_request", "无法移除项目最后一位负责人");
    }
  }

  await env.DB.prepare("DELETE FROM project_members WHERE project_id = ? AND user_id = ?").bind(projectId, userId).run();
  return json({ ok: true });
}

export async function deleteProject(env: Env, who: Who, projectId: string): Promise<Response> {
  await requireProjectAccess(env, projectId, who, "owner");
  const t = now();
  await env.DB.prepare("UPDATE projects SET deleted_at = ?, deleted_by = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL")
    .bind(t, who.user, t, projectId)
    .run();
  return json({ ok: true, trashed: true });
}
