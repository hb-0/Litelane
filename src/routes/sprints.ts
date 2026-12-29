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
      `WITH sprint_items AS (
         SELECT ws.sprint_id, w.id, w.kind, w.status, w.estimate_hours, w.spent_hours, w.remaining_hours
           FROM work_item_sprints ws
           JOIN work_items w ON w.id = ws.item_id
          WHERE w.project_id = ? AND w.kind != 'bug' AND w.deleted_at IS NULL
         UNION ALL
         SELECT ws.sprint_id, b.id, b.kind, b.status, b.estimate_hours, b.spent_hours, b.remaining_hours
           FROM work_item_sprints ws
           JOIN work_items b ON b.parent_id = ws.item_id
          WHERE b.project_id = ? AND b.kind = 'bug' AND b.deleted_at IS NULL
       )
       SELECT s.*,
              COUNT(si.id) AS total_items,
              COALESCE(SUM(CASE WHEN si.status IN ('done', 'closed') THEN 1 ELSE 0 END), 0) AS done_items,
              COALESCE(SUM(CASE WHEN si.kind = 'story' THEN 1 ELSE 0 END), 0) AS story_count,
              COALESCE(SUM(CASE WHEN si.kind = 'task' THEN 1 ELSE 0 END), 0) AS task_count,
              COALESCE(SUM(CASE WHEN si.kind = 'bug' THEN 1 ELSE 0 END), 0) AS bug_count,
              COALESCE(SUM(si.estimate_hours), 0) AS total_hours,
              COALESCE(SUM(CASE WHEN si.status IN ('done', 'closed') THEN si.estimate_hours ELSE 0 END), 0) AS done_hours,
              COALESCE(SUM(si.spent_hours), 0) AS spent_hours,
              COALESCE(SUM(CASE WHEN si.status IN ('done', 'closed') THEN 0 ELSE COALESCE(si.remaining_hours, si.estimate_hours, 0) END), 0) AS remaining_hours
         FROM sprints s
         LEFT JOIN sprint_items si ON si.sprint_id = s.id
        WHERE s.project_id = ?
        GROUP BY s.id
        ORDER BY CASE s.status WHEN 'active' THEN 0 WHEN 'planned' THEN 1 ELSE 2 END, s.created_at DESC`,
    )
      .bind(projectId, projectId, projectId)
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

  // When closing an open sprint, optionally roll over unfinished non-bug work items.
  // - move: keep historical membership in the closing sprint AND add to the target open sprint.
  // - backlog: remove unfinished items from the closing sprint (returning to backlog if in no other sprint).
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
          `INSERT OR IGNORE INTO work_item_sprints (item_id, sprint_id, created_at)
           SELECT ws.item_id, ?, ?
             FROM work_item_sprints ws
             JOIN work_items w ON w.id = ws.item_id
            WHERE ws.sprint_id = ? AND w.kind != 'bug' AND w.status NOT IN ('done', 'closed') AND w.deleted_at IS NULL`,
        ).bind(target.id, t, sprintId),
        env.DB.prepare(
          `UPDATE work_items
              SET updated_at = ?
            WHERE id IN (SELECT item_id FROM work_item_sprints WHERE sprint_id = ?)
              AND kind != 'bug' AND status NOT IN ('done', 'closed') AND deleted_at IS NULL`,
        ).bind(t, sprintId),
      );
    } else if (body.unfinished_action === "backlog") {
      stmts.push(
        env.DB.prepare(
          `DELETE FROM work_item_sprints
            WHERE sprint_id = ?
              AND item_id IN (
                SELECT id FROM work_items
                 WHERE project_id = ? AND kind != 'bug' AND status NOT IN ('done', 'closed') AND deleted_at IS NULL
              )`,
        ).bind(sprintId, existing.project_id),
        env.DB.prepare(
          `UPDATE work_items
              SET sprint_id = (SELECT ws.sprint_id FROM work_item_sprints ws WHERE ws.item_id = work_items.id LIMIT 1),
                  updated_at = ?
            WHERE project_id = ? AND sprint_id = ? AND kind != 'bug' AND status NOT IN ('done', 'closed') AND deleted_at IS NULL`,
        ).bind(t, existing.project_id, sprintId),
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
    env.DB.prepare("DELETE FROM work_item_sprints WHERE sprint_id = ?").bind(sprintId),
    env.DB.prepare(
      `UPDATE work_items
          SET sprint_id = (SELECT ws.sprint_id FROM work_item_sprints ws WHERE ws.item_id = work_items.id LIMIT 1),
              updated_at = ?
        WHERE project_id = ? AND sprint_id = ?`,
    ).bind(now(), existing.project_id, sprintId),
    env.DB.prepare("DELETE FROM sprints WHERE id = ?").bind(sprintId),
  ]);
  return json({ ok: true });
}

// ---------------------------------------------------------------------------
// Dual-metric Sprint Burndown Chart (items + remaining/spent hours)
// ---------------------------------------------------------------------------

const MS_PER_DAY = 86_400_000;
const MAX_BURNDOWN_DAYS = 120;

function parseIsoDay(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / MS_PER_DAY);
}

function formatIsoDay(day: number): string {
  const d = new Date(day * MS_PER_DAY);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export async function getSprintBurndown(env: Env, who: Who, sprintId: string): Promise<Response> {
  const sprint = await env.DB.prepare("SELECT * FROM sprints WHERE id = ?").bind(sprintId).first<SprintRow>();
  if (!sprint) fail("not_found", "迭代不存在");
  await requireProjectAccess(env, sprint.project_id, who, "viewer");

  const items = (
    await env.DB.prepare(
      `SELECT DISTINCT w.id, w.status, w.estimate_hours, w.spent_hours, w.remaining_hours, w.created_at, w.closed_at
         FROM work_items w
        WHERE w.project_id = ? AND w.deleted_at IS NULL
          AND (
            (w.kind != 'bug' AND EXISTS (SELECT 1 FROM work_item_sprints ws WHERE ws.item_id = w.id AND ws.sprint_id = ?))
            OR (w.kind = 'bug' AND EXISTS (SELECT 1 FROM work_item_sprints ws WHERE ws.item_id = w.parent_id AND ws.sprint_id = ?))
          )`,
    )
      .bind(sprint.project_id, sprintId, sprintId)
      .all<{
        id: string;
        status: string;
        estimate_hours: number | null;
        spent_hours: number;
        remaining_hours: number | null;
        created_at: number;
        closed_at: number | null;
      }>()
  ).results;

  const itemIds = items.map((i) => i.id);
  let logs: Array<{ item_id: string; work_date: string; spent_hours: number; remaining_hours: number | null; created_at: number }> = [];
  if (itemIds.length > 0) {
    const chunks: string[][] = [];
    for (let i = 0; i < itemIds.length; i += 80) chunks.push(itemIds.slice(i, i + 80));
    const logBatches = await Promise.all(
      chunks.map((chunk) => {
        const ph = chunk.map(() => "?").join(", ");
        return env.DB.prepare(
          `SELECT item_id, work_date, spent_hours, remaining_hours, created_at
             FROM work_logs
            WHERE item_id IN (${ph})
            ORDER BY work_date ASC, created_at ASC`,
        )
          .bind(...chunk)
          .all<{ item_id: string; work_date: string; spent_hours: number; remaining_hours: number | null; created_at: number }>();
      }),
    );
    logs = logBatches.flatMap((b) => b.results);
  }

  const todayDay = Math.floor(Date.now() / MS_PER_DAY);
  const hasExplicitDates = Boolean(sprint.start_date && sprint.end_date);
  let startDay = parseIsoDay(sprint.start_date);
  let endDay = parseIsoDay(sprint.end_date);
  if (startDay === null) {
    const minCreated = items.length > 0 ? Math.min(...items.map((i) => i.created_at)) : sprint.created_at;
    startDay = Math.floor(minCreated / MS_PER_DAY);
  }
  if (endDay === null || endDay < startDay) {
    endDay = Math.max(startDay + 13, todayDay);
  }
  if (endDay - startDay + 1 > MAX_BURNDOWN_DAYS) {
    startDay = endDay - MAX_BURNDOWN_DAYS + 1;
  }

  // Group logs by item_id and daily spent hours
  const logsByItem = new Map<string, Array<{ work_date: string; remaining_hours: number | null }>>();
  const spentByDate = new Map<string, number>();
  for (const l of logs) {
    spentByDate.set(l.work_date, round2((spentByDate.get(l.work_date) ?? 0) + Number(l.spent_hours ?? 0)));
    if (l.remaining_hours !== null) {
      let arr = logsByItem.get(l.item_id);
      if (!arr) {
        arr = [];
        logsByItem.set(l.item_id, arr);
      }
      arr.push({ work_date: l.work_date, remaining_hours: Number(l.remaining_hours) });
    }
  }

  const totalItems = items.length;
  const doneItems = items.filter((i) => i.status === "done" || i.status === "closed").length;
  const remainingItemsNow = totalItems - doneItems;
  const totalHours = round2(
    items.reduce((sum, i) => {
      const est = i.estimate_hours ?? i.remaining_hours ?? 0;
      return sum + Number(est);
    }, 0),
  );
  const spentHoursTotal = round2(items.reduce((sum, i) => sum + Number(i.spent_hours ?? 0), 0));
  const remainingHoursNow = round2(
    items.reduce((sum, i) => {
      if (i.status === "done" || i.status === "closed") return sum;
      return sum + Number(i.remaining_hours ?? i.estimate_hours ?? 0);
    }, 0),
  );

  const daysCount = endDay - startDay + 1;
  const points: Array<{
    date: string;
    is_weekend: boolean;
    ideal_items: number;
    actual_items: number | null;
    ideal_hours: number;
    actual_hours: number | null;
    daily_spent: number;
  }> = [];

  for (let idx = 0; idx < daysCount; idx++) {
    const day = startDay + idx;
    const dateStr = formatIsoDay(day);
    const dow = new Date(day * MS_PER_DAY).getUTCDay();
    const isWeekend = dow === 0 || dow === 6;
    const progress = daysCount > 1 ? idx / (daysCount - 1) : 1;
    const idealItems = round2(totalItems * (1 - progress));
    const idealHours = round2(totalHours * (1 - progress));
    const dailySpent = spentByDate.get(dateStr) ?? 0;

    let actualItems: number | null = null;
    let actualHours: number | null = null;
    if (day <= todayDay) {
      const endOfDayMs = (day + 1) * MS_PER_DAY - 1;
      let remItems = 0;
      let remHours = 0;
      for (const it of items) {
        const closedByDay =
          it.closed_at !== null
            ? it.closed_at <= endOfDayMs
            : (it.status === "done" || it.status === "closed") && day >= todayDay;
        if (!closedByDay) {
          remItems++;
          const itemLogs = logsByItem.get(it.id);
          let snapshot: number | null = null;
          if (itemLogs) {
            for (const entry of itemLogs) {
              if (entry.work_date <= dateStr && entry.remaining_hours !== null) {
                snapshot = entry.remaining_hours;
              }
            }
          }
          if (snapshot !== null) {
            remHours += snapshot;
          } else {
            remHours += Number(it.estimate_hours ?? it.remaining_hours ?? 0);
          }
        }
      }
      actualItems = remItems;
      actualHours = round2(remHours);
    }

    points.push({
      date: dateStr,
      is_weekend: isWeekend,
      ideal_items: idealItems,
      actual_items: actualItems,
      ideal_hours: idealHours,
      actual_hours: actualHours,
      daily_spent: dailySpent,
    });
  }

  return json({
    sprint_id: sprint.id,
    sprint_name: sprint.name,
    summary: {
      start_date: formatIsoDay(startDay),
      end_date: formatIsoDay(endDay),
      has_explicit_dates: hasExplicitDates,
      today: formatIsoDay(todayDay),
      total_items: totalItems,
      done_items: doneItems,
      remaining_items: remainingItemsNow,
      total_hours: totalHours,
      spent_hours: spentHoursTotal,
      remaining_hours: remainingHoursNow,
      days_count: daysCount,
    },
    points,
  });
}
