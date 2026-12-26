// Sprint lifecycle management (planned -> active -> closed with rollover).

import type { Who } from "../auth";
import { isIsoDate, type SprintStatus } from "../domain";
import type { Env } from "../env";
import { fail, json, newId, now, readJson } from "../http";
import { requireProjectAccess } from "./projects";

interface SprintRow {
  id: string;
  project_id: string;
  name: string;
  goal: string;
  status: SprintStatus;
  start_date: string | null;
  end_date: string | null;
  created_at: number;
  updated_at: number;
}

export async function listSprints(env: Env, who: Who, projectId: string): Promise<Response> {
  await requireProjectAccess(env, projectId, who, "viewer");
  const rows = (
    await env.DB.prepare(
      `SELECT s.*,
              (SELECT COUNT(*) FROM work_items w WHERE w.sprint_id = s.id) AS total_items,
              (SELECT COUNT(*) FROM work_items w WHERE w.sprint_id = s.id AND w.status IN ('done', 'closed')) AS done_items,
              (SELECT COUNT(*) FROM work_items w WHERE w.sprint_id = s.id AND w.kind = 'story') AS story_count,
              (SELECT COUNT(*) FROM work_items w WHERE w.sprint_id = s.id AND w.kind = 'task') AS task_count,
              (SELECT COUNT(*) FROM work_items w WHERE w.sprint_id = s.id AND w.kind = 'bug') AS bug_count,
              (SELECT COALESCE(SUM(w.estimate_hours), 0) FROM work_items w WHERE w.sprint_id = s.id) AS total_hours,
              (SELECT COALESCE(SUM(w.estimate_hours), 0) FROM work_items w WHERE w.sprint_id = s.id AND w.status IN ('done', 'closed')) AS done_hours
         FROM sprints s
        WHERE s.project_id = ?
        ORDER BY CASE s.status WHEN 'active' THEN 0 WHEN 'planned' THEN 1 ELSE 2 END, s.created_at DESC`,
    )
      .bind(projectId)
      .all()
  ).results;

  return json({ sprints: rows });
}

export async function createSprint(req: Request, env: Env, who: Who, projectId: string): Promise<Response> {
  await requireProjectAccess(env, projectId, who, "member");
  const body = await readJson<{
    name?: string;
    goal?: string;
    start_date?: string | null;
    end_date?: string | null;
    status?: SprintStatus;
  }>(req);

  const name = (body.name ?? "").trim();
  if (!name || name.length > 80) fail("bad_request", "迭代名称不能为空（最多 80 字）");
  const goal = (body.goal ?? "").trim().slice(0, 1000);
  const startDate = body.start_date ? body.start_date.trim() : null;
  const endDate = body.end_date ? body.end_date.trim() : null;
  if (startDate && !isIsoDate(startDate)) fail("bad_request", "日期格式需为 YYYY-MM-DD");
  if (endDate && !isIsoDate(endDate)) fail("bad_request", "日期格式需为 YYYY-MM-DD");
  if (startDate && endDate && endDate < startDate) fail("bad_request", "结束日期不能早于开始日期");

  const status: SprintStatus = body.status === "active" ? "active" : "planned";
  const id = newId("sp_");
  const t = now();

  await env.DB.prepare(
    `INSERT INTO sprints (id, project_id, name, goal, status, start_date, end_date, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, projectId, name, goal, status, startDate, endDate, t, t)
    .run();

  return json(
    {
      sprint: {
        id,
        project_id: projectId,
        name,
        goal,
        status,
        start_date: startDate,
        end_date: endDate,
        created_at: t,
        updated_at: t,
      },
    },
    201,
  );
}

export async function updateSprint(req: Request, env: Env, who: Who, sprintId: string): Promise<Response> {
  const existing = await env.DB.prepare("SELECT * FROM sprints WHERE id = ?").bind(sprintId).first<SprintRow>();
  if (!existing) fail("not_found", "迭代不存在");
  await requireProjectAccess(env, existing.project_id, who, "member");

  const body = await readJson<{
    name?: string;
    goal?: string;
    start_date?: string | null;
    end_date?: string | null;
    status?: SprintStatus;
    unfinished_action?: "backlog" | "move";
    target_sprint_id?: string | null;
  }>(req);

  const name = body.name !== undefined ? body.name.trim() : existing.name;
  if (!name || name.length > 80) fail("bad_request", "迭代名称不能为空（最多 80 字）");
  const goal = body.goal !== undefined ? body.goal.trim().slice(0, 1000) : existing.goal;
  const startDate = body.start_date !== undefined ? (body.start_date ? body.start_date.trim() : null) : existing.start_date;
  const endDate = body.end_date !== undefined ? (body.end_date ? body.end_date.trim() : null) : existing.end_date;
  if (startDate && !isIsoDate(startDate)) fail("bad_request", "日期格式需为 YYYY-MM-DD");
  if (endDate && !isIsoDate(endDate)) fail("bad_request", "日期格式需为 YYYY-MM-DD");
  if (startDate && endDate && endDate < startDate) fail("bad_request", "结束日期不能早于开始日期");

  const nextStatus: SprintStatus =
    body.status === "planned" || body.status === "active" || body.status === "closed" ? body.status : existing.status;

  const t = now();
  const stmts: D1PreparedStatement[] = [
    env.DB.prepare(
      "UPDATE sprints SET name = ?, goal = ?, status = ?, start_date = ?, end_date = ?, updated_at = ? WHERE id = ?",
    ).bind(name, goal, nextStatus, startDate, endDate, t, sprintId),
  ];

  // When closing an open sprint, optionally move unfinished work items to backlog or another open sprint.
  if (existing.status !== "closed" && nextStatus === "closed") {
    if (body.unfinished_action === "move" && body.target_sprint_id) {
      const target = await env.DB.prepare(
        "SELECT id FROM sprints WHERE id = ? AND project_id = ? AND status != 'closed' AND id != ?",
      )
        .bind(body.target_sprint_id, existing.project_id, sprintId)
        .first<{ id: string }>();
      if (!target) fail("bad_request", "目标迭代不存在或已关闭");
      stmts.push(
        env.DB.prepare(
          "UPDATE work_items SET sprint_id = ?, updated_at = ? WHERE sprint_id = ? AND status NOT IN ('done', 'closed')",
        ).bind(target.id, t, sprintId),
      );
    } else if (body.unfinished_action === "backlog") {
      stmts.push(
        env.DB.prepare(
          "UPDATE work_items SET sprint_id = NULL, updated_at = ? WHERE sprint_id = ? AND status NOT IN ('done', 'closed')",
        ).bind(t, sprintId),
      );
    }
  }

  await env.DB.batch(stmts);
  return json({
    sprint: {
      ...existing,
      name,
      goal,
      status: nextStatus,
      start_date: startDate,
      end_date: endDate,
      updated_at: t,
    },
  });
}

export async function deleteSprint(env: Env, who: Who, sprintId: string): Promise<Response> {
  const existing = await env.DB.prepare("SELECT * FROM sprints WHERE id = ?").bind(sprintId).first<SprintRow>();
  if (!existing) fail("not_found", "迭代不存在");
  await requireProjectAccess(env, existing.project_id, who, "owner");

  await env.DB.batch([
    env.DB.prepare("UPDATE work_items SET sprint_id = NULL, updated_at = ? WHERE sprint_id = ?").bind(now(), sprintId),
    env.DB.prepare("DELETE FROM sprints WHERE id = ?").bind(sprintId),
  ]);
  return json({ ok: true });
}
