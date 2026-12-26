// Work items (Stories, Tasks, Bugs), Kanban moves, comments, activities, and personal dashboard.

import type { Who } from "../auth";
import {
  CLOSED_STATUSES,
  DEFAULT_STATUS_BY_KIND,
  PRIORITIES,
  RESOLUTIONS,
  SEVERITIES,
  STATUSES_BY_KIND,
  isIsoDate,
  isItemKind,
  isPriority,
  isResolution,
  isSeverity,
  isValidStatus,
  kanbanColumnToStatus,
  type ItemKind,
  type KanbanColumn,
} from "../domain";
import type { Env } from "../env";
import { fail, json, newId, now, readJson } from "../http";
import { requireProjectAccess } from "./projects";

interface WorkItemRow {
  id: string;
  project_id: string;
  seq: number;
  kind: ItemKind;
  parent_id: string | null;
  sprint_id: string | null;
  title: string;
  description: string;
  status: string;
  priority: string;
  severity: string | null;
  resolution: string | null;
  assignee_id: string | null;
  reporter_id: string;
  estimate_hours: number | null;
  start_date: string | null;
  due_date: string | null;
  sort_order: number;
  created_at: number;
  updated_at: number;
  closed_at: number | null;
}

const ITEM_SELECT = `
  SELECT w.*,
         p.key AS project_key,
         p.name AS project_name,
         u1.username AS assignee_username,
         u1.display_name AS assignee_name,
         u2.username AS reporter_username,
         u2.display_name AS reporter_name,
         sp.name AS sprint_name,
         (SELECT COUNT(*) FROM comments c WHERE c.item_id = w.id AND c.deleted_at IS NULL) AS comment_count,
         (SELECT COUNT(*) FROM attachments a WHERE a.item_id = w.id AND a.deleted_at IS NULL) AS attachment_count,
         (SELECT COUNT(*) FROM work_items ch WHERE ch.parent_id = w.id) AS child_count
    FROM work_items w
    JOIN projects p ON p.id = w.project_id
    LEFT JOIN users u1 ON u1.id = w.assignee_id
    JOIN users u2 ON u2.id = w.reporter_id
    LEFT JOIN sprints sp ON sp.id = w.sprint_id
`;

async function isProjectMemberOrAdmin(env: Env, projectId: string, userId: string): Promise<boolean> {
  const row = await env.DB.prepare(
    `SELECT u.id, u.role, pm.user_id AS member_id
       FROM users u
       LEFT JOIN project_members pm ON pm.project_id = ? AND pm.user_id = u.id
      WHERE u.id = ? AND u.disabled_at IS NULL`,
  )
    .bind(projectId, userId)
    .first<{ id: string; role: string; member_id: string | null }>();
  return Boolean(row && (row.role === "admin" || row.member_id));
}

async function verifyMemberOrAdmin(env: Env, projectId: string, userId: string): Promise<void> {
  if (!(await isProjectMemberOrAdmin(env, projectId, userId))) {
    fail("bad_request", "指派人不是该项目成员");
  }
}

async function getLastResolverId(env: Env, itemId: string): Promise<string | null> {
  const res = await env.DB.prepare(
    `SELECT actor_id, detail
       FROM activities
      WHERE item_id = ? AND action IN ('status', 'update')
      ORDER BY id DESC
      LIMIT 20`,
  )
    .bind(itemId)
    .all<{ actor_id: string; detail: string }>();
  for (const row of res.results) {
    try {
      const d = JSON.parse(row.detail);
      if (Array.isArray(d.status) && d.status[1] === "resolved") {
        return row.actor_id;
      }
    } catch {}
  }
  return null;
}

async function verifyParentItem(
  env: Env,
  projectId: string,
  childKind: ItemKind,
  parentId: string,
  selfId?: string,
): Promise<void> {
  if (childKind === "story") {
    fail("bad_request", "需求不支持关联父级工作项");
  }
  if (selfId && parentId === selfId) {
    fail("bad_request", "不能将工作项自身设为父项");
  }
  const parent = await env.DB.prepare("SELECT id, kind FROM work_items WHERE id = ? AND project_id = ?")
    .bind(parentId, projectId)
    .first<{ id: string; kind: ItemKind }>();
  if (!parent) {
    fail("bad_request", "关联的父级工作项不存在或不属于当前项目");
  }
  if (childKind === "task" && parent.kind !== "story") {
    fail("bad_request", "任务仅支持关联需求");
  }
  if (childKind === "bug" && parent.kind !== "story" && parent.kind !== "task") {
    fail("bad_request", "缺陷仅支持关联需求或任务");
  }
}

export async function getDashboard(env: Env, who: Who): Promise<Response> {
  const isAdmin = who.role === "admin";
  const projectFilter = isAdmin
    ? "1 = 1"
    : "w.project_id IN (SELECT project_id FROM project_members WHERE user_id = ?)";
  const activityFilter = isAdmin
    ? "1 = 1"
    : "a.project_id IN (SELECT project_id FROM project_members WHERE user_id = ?)";

  const [assignedRes, pendingVerifyRes, reportedRes, countsRow, activitiesRes] = await Promise.all([
    env.DB.prepare(
      `${ITEM_SELECT}
        WHERE w.assignee_id = ? AND w.status NOT IN ('done', 'closed') AND ${projectFilter}
        ORDER BY w.priority ASC, w.updated_at DESC
        LIMIT 50`,
    )
      .bind(...(isAdmin ? [who.user] : [who.user, who.user]))
      .all(),
    env.DB.prepare(
      `${ITEM_SELECT}
        WHERE w.kind = 'bug' AND w.status = 'resolved'
          AND (w.assignee_id = ? OR (w.assignee_id IS NULL AND w.reporter_id = ?))
          AND ${projectFilter}
        ORDER BY w.updated_at DESC
        LIMIT 50`,
    )
      .bind(...(isAdmin ? [who.user, who.user] : [who.user, who.user, who.user]))
      .all(),
    env.DB.prepare(
      `${ITEM_SELECT}
        WHERE w.reporter_id = ? AND ${projectFilter}
        ORDER BY w.updated_at DESC
        LIMIT 30`,
    )
      .bind(...(isAdmin ? [who.user] : [who.user, who.user]))
      .all(),
    env.DB.prepare(
      `SELECT
          SUM(CASE WHEN w.assignee_id = ? AND kind = 'story' AND status NOT IN ('done', 'closed') THEN 1 ELSE 0 END) AS open_stories,
          SUM(CASE WHEN w.assignee_id = ? AND kind = 'task' AND status NOT IN ('done', 'closed') THEN 1 ELSE 0 END) AS open_tasks,
          SUM(CASE WHEN w.assignee_id = ? AND kind = 'bug' AND status IN ('active', 'in_progress') THEN 1 ELSE 0 END) AS open_bugs,
          SUM(CASE WHEN kind = 'bug' AND status = 'resolved' AND (w.assignee_id = ? OR (w.assignee_id IS NULL AND w.reporter_id = ?)) THEN 1 ELSE 0 END) AS pending_verify_bugs
         FROM work_items w
        WHERE (w.assignee_id = ? OR w.reporter_id = ?) AND ${projectFilter}`,
    )
      .bind(
        ...(isAdmin
          ? [who.user, who.user, who.user, who.user, who.user, who.user, who.user]
          : [who.user, who.user, who.user, who.user, who.user, who.user, who.user, who.user]),
      )
      .first(),
    env.DB.prepare(
      `SELECT a.id, a.project_id, p.key AS project_key, a.item_id, w.seq AS item_seq, w.title AS item_title,
              a.actor_id, u.display_name AS actor_name, u.username AS actor_username,
              a.action, a.detail, a.created_at
         FROM activities a
         JOIN projects p ON p.id = a.project_id
         JOIN users u ON u.id = a.actor_id
         LEFT JOIN work_items w ON w.id = a.item_id
        WHERE ${activityFilter}
        ORDER BY a.created_at DESC
        LIMIT 20`,
    )
      .bind(...(isAdmin ? [] : [who.user]))
      .all(),
  ]);

  const openStories = Number((countsRow as any)?.open_stories ?? 0);
  const openTasks = Number((countsRow as any)?.open_tasks ?? 0);
  const openBugs = Number((countsRow as any)?.open_bugs ?? 0);
  const pendingVerifyBugs = Number((countsRow as any)?.pending_verify_bugs ?? 0);

  return json({
    counts: {
      open_stories: openStories,
      open_tasks: openTasks,
      open_bugs: openBugs,
      pending_verify_bugs: pendingVerifyBugs,
      total_open: openStories + openTasks + openBugs + pendingVerifyBugs,
    },
    assigned_to_me: assignedRes.results,
    pending_verify_bugs: pendingVerifyRes.results,
    reported_by_me: reportedRes.results,
    recent_activities: activitiesRes.results,
  });
}

export async function listProjectItems(req: Request, env: Env, who: Who, projectId: string): Promise<Response> {
  await requireProjectAccess(env, projectId, who, "viewer");
  const url = new URL(req.url);
  const kind = url.searchParams.get("kind");
  const status = url.searchParams.get("status");
  const sprintId = url.searchParams.get("sprint_id");
  const assigneeId = url.searchParams.get("assignee_id");
  const reporterId = url.searchParams.get("reporter_id");
  const parentId = url.searchParams.get("parent_id");
  const priority = url.searchParams.get("priority");
  const sort = url.searchParams.get("sort");
  const q = url.searchParams.get("q")?.trim() ?? "";
  const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit") ?? 100) || 100));
  const offset = Math.max(0, Number(url.searchParams.get("offset") ?? 0) || 0);

  const where: string[] = ["w.project_id = ?"];
  const args: unknown[] = [projectId];

  if (kind) {
    const kinds = Array.from(new Set(kind.split(",").map((s) => s.trim()).filter(isItemKind)));
    if (kinds.length === 1) {
      where.push("w.kind = ?");
      args.push(kinds[0]);
    } else if (kinds.length > 1) {
      where.push(`w.kind IN (${kinds.map(() => "?").join(", ")})`);
      args.push(...kinds);
    }
  }
  if (status) {
    if (status === "open") {
      where.push("w.status NOT IN ('done', 'closed')");
    } else if (status === "closed_all") {
      where.push("w.status IN ('done', 'closed')");
    } else {
      where.push("w.status = ?");
      args.push(status);
    }
  }
  if (sprintId) {
    if (sprintId === "backlog") {
      where.push("w.sprint_id IS NULL");
    } else {
      where.push("w.sprint_id = ?");
      args.push(sprintId);
    }
  }
  if (assigneeId) {
    if (assigneeId === "unassigned") {
      where.push("w.assignee_id IS NULL");
    } else {
      where.push("w.assignee_id = ?");
      args.push(assigneeId);
    }
  }
  if (reporterId) {
    where.push("w.reporter_id = ?");
    args.push(reporterId);
  }
  if (parentId) {
    where.push("w.parent_id = ?");
    args.push(parentId);
  }
  if (priority && isPriority(priority)) {
    where.push("w.priority = ?");
    args.push(priority);
  }
  if (q) {
    const seqMatch = q.match(/^(?:[A-Za-z][A-Za-z0-9]*-|#)?(\d+)$/);
    if (seqMatch) {
      where.push("(w.seq = ? OR w.title LIKE ?)");
      args.push(Number(seqMatch[1]), `%${q}%`);
    } else {
      where.push("(w.title LIKE ? OR w.description LIKE ?)");
      args.push(`%${q}%`, `%${q}%`);
    }
  }

  const whereSql = where.join(" AND ");
  const orderSql =
    sort === "picker"
      ? "CASE WHEN w.status IN ('done', 'closed') THEN 1 ELSE 0 END ASC, w.updated_at DESC"
      : "w.sort_order ASC, w.updated_at DESC";
  const [itemsRes, countRow] = await Promise.all([
    env.DB.prepare(`${ITEM_SELECT} WHERE ${whereSql} ORDER BY ${orderSql} LIMIT ? OFFSET ?`)
      .bind(...args, limit, offset)
      .all(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM work_items w WHERE ${whereSql}`).bind(...args).first<{ n: number }>(),
  ]);

  return json({ items: itemsRes.results, total: Number(countRow?.n ?? 0) });
}

export async function getBugStats(req: Request, env: Env, who: Who, projectId: string): Promise<Response> {
  await requireProjectAccess(env, projectId, who, "viewer");
  const url = new URL(req.url);
  const sprintId = url.searchParams.get("sprint_id");

  const where: string[] = ["w.project_id = ?", "w.kind = 'bug'"];
  const args: unknown[] = [projectId];
  if (sprintId) {
    if (sprintId === "backlog") {
      where.push("w.sprint_id IS NULL");
    } else {
      where.push("w.sprint_id = ?");
      args.push(sprintId);
    }
  }
  const whereSql = where.join(" AND ");

  const [summaryRow, byAssigneeRes, byReporterRes, comboRes] = await Promise.all([
    env.DB.prepare(
      `SELECT
          COUNT(*) AS total,
          SUM(CASE WHEN w.status IN ('active', 'in_progress') THEN 1 ELSE 0 END) AS active_fix,
          SUM(CASE WHEN w.status = 'resolved' THEN 1 ELSE 0 END) AS pending_verify,
          SUM(CASE WHEN w.status = 'closed' THEN 1 ELSE 0 END) AS closed,
          SUM(CASE WHEN w.status != 'closed' AND w.severity IN ('blocker', 'critical') THEN 1 ELSE 0 END) AS open_high_severity
         FROM work_items w
        WHERE ${whereSql}`,
    )
      .bind(...args)
      .first<Record<string, unknown>>(),
    env.DB.prepare(
      `SELECT
          w.assignee_id AS user_id,
          u.username,
          u.display_name,
          COUNT(*) AS total,
          SUM(CASE WHEN w.status != 'closed' THEN 1 ELSE 0 END) AS open_count,
          SUM(CASE WHEN w.status IN ('active', 'in_progress') THEN 1 ELSE 0 END) AS active_fix,
          SUM(CASE WHEN w.status = 'resolved' THEN 1 ELSE 0 END) AS pending_verify,
          SUM(CASE WHEN w.status = 'closed' THEN 1 ELSE 0 END) AS closed,
          SUM(CASE WHEN w.status != 'closed' AND w.severity IN ('blocker', 'critical') THEN 1 ELSE 0 END) AS open_high_severity
         FROM work_items w
         LEFT JOIN users u ON u.id = w.assignee_id
        WHERE ${whereSql}
        GROUP BY w.assignee_id, u.username, u.display_name
        ORDER BY open_count DESC, active_fix DESC, total DESC`,
    )
      .bind(...args)
      .all<Record<string, unknown>>(),
    env.DB.prepare(
      `SELECT
          w.reporter_id AS user_id,
          u.username,
          u.display_name,
          COUNT(*) AS total,
          SUM(CASE WHEN w.status != 'closed' THEN 1 ELSE 0 END) AS open_count,
          SUM(CASE WHEN w.status = 'resolved' THEN 1 ELSE 0 END) AS pending_verify,
          SUM(CASE WHEN w.status = 'closed' THEN 1 ELSE 0 END) AS closed
         FROM work_items w
         JOIN users u ON u.id = w.reporter_id
        WHERE ${whereSql}
        GROUP BY w.reporter_id, u.username, u.display_name
        ORDER BY total DESC, open_count DESC`,
    )
      .bind(...args)
      .all<Record<string, unknown>>(),
    env.DB.prepare(
      `SELECT w.status, w.severity, w.priority, w.resolution, COUNT(*) AS n
         FROM work_items w
        WHERE ${whereSql}
        GROUP BY w.status, w.severity, w.priority, w.resolution`,
    )
      .bind(...args)
      .all<{ status: string; severity: string | null; priority: string; resolution: string | null; n: number }>(),
  ]);

  const total = Number(summaryRow?.total ?? 0);
  const activeFix = Number(summaryRow?.active_fix ?? 0);
  const pendingVerify = Number(summaryRow?.pending_verify ?? 0);
  const closed = Number(summaryRow?.closed ?? 0);
  const open = activeFix + pendingVerify;
  const openHighSeverity = Number(summaryRow?.open_high_severity ?? 0);

  const statusMap = new Map<string, number>(STATUSES_BY_KIND.bug.map((s) => [s, 0]));
  const sevMap = new Map<string, { total: number; open: number }>(SEVERITIES.map((s) => [s, { total: 0, open: 0 }]));
  const prioMap = new Map<string, { total: number; open: number }>(PRIORITIES.map((p) => [p, { total: 0, open: 0 }]));
  const resMap = new Map<string, number>(RESOLUTIONS.map((r) => [r, 0]));

  for (const row of comboRes.results) {
    const n = Number(row.n ?? 0);
    const isOpen = row.status !== "closed";
    statusMap.set(row.status, (statusMap.get(row.status) ?? 0) + n);

    const sv = row.severity ?? "normal";
    const svEntry = sevMap.get(sv) ?? { total: 0, open: 0 };
    svEntry.total += n;
    if (isOpen) svEntry.open += n;
    sevMap.set(sv, svEntry);

    const prEntry = prioMap.get(row.priority) ?? { total: 0, open: 0 };
    prEntry.total += n;
    if (isOpen) prEntry.open += n;
    prioMap.set(row.priority, prEntry);

    if (row.resolution) {
      resMap.set(row.resolution, (resMap.get(row.resolution) ?? 0) + n);
    }
  }

  return json({
    summary: {
      total,
      open,
      active_fix: activeFix,
      pending_verify: pendingVerify,
      closed,
      open_high_severity: openHighSeverity,
      close_rate: total > 0 ? Math.round((closed / total) * 100) : 0,
    },
    by_assignee: byAssigneeRes.results.map((r) => ({
      user_id: (r.user_id as string | null) ?? null,
      username: (r.username as string | null) ?? null,
      display_name: (r.display_name as string | null) ?? null,
      total: Number(r.total ?? 0),
      open: Number(r.open_count ?? 0),
      active_fix: Number(r.active_fix ?? 0),
      pending_verify: Number(r.pending_verify ?? 0),
      closed: Number(r.closed ?? 0),
      open_high_severity: Number(r.open_high_severity ?? 0),
    })),
    by_reporter: byReporterRes.results.map((r) => ({
      user_id: String(r.user_id),
      username: String(r.username ?? ""),
      display_name: String(r.display_name ?? ""),
      total: Number(r.total ?? 0),
      open: Number(r.open_count ?? 0),
      pending_verify: Number(r.pending_verify ?? 0),
      closed: Number(r.closed ?? 0),
    })),
    by_status: Array.from(statusMap.entries()).map(([key, count]) => ({ key, count })),
    by_severity: Array.from(sevMap.entries()).map(([key, v]) => ({ key, total: v.total, open: v.open })),
    by_priority: Array.from(prioMap.entries()).map(([key, v]) => ({ key, total: v.total, open: v.open })),
    by_resolution: Array.from(resMap.entries())
      .map(([key, count]) => ({ key, count }))
      .filter((x) => x.count > 0),
  });
}

export async function createWorkItem(req: Request, env: Env, who: Who, projectId: string): Promise<Response> {
  await requireProjectAccess(env, projectId, who, "member");
  const body = await readJson<{
    kind?: string;
    title?: string;
    description?: string;
    status?: string;
    priority?: string;
    severity?: string | null;
    parent_id?: string | null;
    sprint_id?: string | null;
    assignee_id?: string | null;
    estimate_hours?: number | null;
    start_date?: string | null;
    due_date?: string | null;
    attachment_ids?: string[];
  }>(req);

  if (!isItemKind(body.kind)) fail("bad_request", "无效的工作项类型");
  const kind = body.kind;
  const title = (body.title ?? "").trim();
  if (!title || title.length > 200) fail("bad_request", "标题不能为空（最多 200 字）");

  const status = body.status ?? DEFAULT_STATUS_BY_KIND[kind];
  if (!isValidStatus(kind, status)) fail("bad_request", "无效的状态值");

  const priority = body.priority ?? "p2";
  if (!isPriority(priority)) fail("bad_request", "无效的优先级");

  let severity: string | null = null;
  if (kind === "bug") {
    severity = body.severity ?? "normal";
    if (!isSeverity(severity)) fail("bad_request", "无效的严重程度");
  }

  const parentId = body.parent_id ? body.parent_id.trim() : null;
  if (parentId) {
    await verifyParentItem(env, projectId, kind, parentId);
  }

  const sprintId = body.sprint_id ? body.sprint_id.trim() : null;
  if (sprintId) {
    const sp = await env.DB.prepare("SELECT id FROM sprints WHERE id = ? AND project_id = ?")
      .bind(sprintId, projectId)
      .first();
    if (!sp) fail("bad_request", "所属迭代不存在或不属于当前项目");
  }

  const assigneeId = body.assignee_id ? body.assignee_id.trim() : null;
  if (assigneeId) {
    await verifyMemberOrAdmin(env, projectId, assigneeId);
  }

  let estimateHours: number | null = null;
  if (body.estimate_hours !== undefined && body.estimate_hours !== null) {
    const h = Number(body.estimate_hours);
    if (!Number.isFinite(h) || h < 0 || h > 10000) fail("bad_request", "预计工时必须为非负数字");
    estimateHours = Math.round(h * 100) / 100;
  }

  let startDate: string | null = null;
  if (kind !== "bug") {
    startDate = body.start_date ? body.start_date.trim() : null;
    if (startDate && !isIsoDate(startDate)) fail("bad_request", "日期格式需为 YYYY-MM-DD");
  }

  const dueDate = body.due_date ? body.due_date.trim() : null;
  if (dueDate && !isIsoDate(dueDate)) fail("bad_request", "日期格式需为 YYYY-MM-DD");
  if (startDate && dueDate && dueDate < startDate) fail("bad_request", "预计截止日期不能早于预计开始日期");

  const description = (body.description ?? "").slice(0, 100_000);
  const t = now();
  const id = newId("wi_");

  // Atomically allocate next project-local sequence number.
  const seqRow = await env.DB.prepare(
    "UPDATE projects SET item_seq = item_seq + 1, updated_at = ? WHERE id = ? RETURNING item_seq",
  )
    .bind(t, projectId)
    .first<{ item_seq: number }>();
  if (!seqRow) fail("not_found", "项目不存在");

  const closedAt = CLOSED_STATUSES.has(status) ? t : null;
  const stmts: D1PreparedStatement[] = [
    env.DB.prepare(
      `INSERT INTO work_items (
        id, project_id, seq, kind, parent_id, sprint_id, title, description,
        status, priority, severity, resolution, assignee_id, reporter_id,
        estimate_hours, start_date, due_date, sort_order, created_at, updated_at, closed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      id,
      projectId,
      seqRow.item_seq,
      kind,
      parentId,
      sprintId,
      title,
      description,
      status,
      priority,
      severity,
      assigneeId,
      who.user,
      estimateHours,
      startDate,
      dueDate,
      t,
      t,
      t,
      closedAt,
    ),
    env.DB.prepare(
      "INSERT INTO activities (project_id, item_id, actor_id, action, detail, created_at) VALUES (?, ?, ?, 'create', ?, ?)",
    ).bind(projectId, id, who.user, JSON.stringify({ kind, status, priority }), t),
  ];

  if (Array.isArray(body.attachment_ids) && body.attachment_ids.length > 0) {
    for (const attId of body.attachment_ids.slice(0, 20)) {
      if (typeof attId === "string" && attId) {
        stmts.push(
          env.DB.prepare(
            "UPDATE attachments SET item_id = ? WHERE id = ? AND project_id = ? AND item_id IS NULL AND deleted_at IS NULL",
          ).bind(id, attId, projectId),
        );
      }
    }
  }

  await env.DB.batch(stmts);
  const item = await env.DB.prepare(`${ITEM_SELECT} WHERE w.id = ?`).bind(id).first();
  return json({ item }, 201);
}

export async function getWorkItem(env: Env, who: Who, itemId: string): Promise<Response> {
  const item = await env.DB.prepare(`${ITEM_SELECT} WHERE w.id = ?`).bind(itemId).first<WorkItemRow & Record<string, unknown>>();
  if (!item) fail("not_found", "工作项不存在");
  await requireProjectAccess(env, item.project_id, who, "viewer");

  const [parent, childrenRes, commentsRes, attachmentsRes, activitiesRes] = await Promise.all([
    item.parent_id
      ? env.DB.prepare("SELECT id, seq, kind, title, status, priority FROM work_items WHERE id = ?").bind(item.parent_id).first()
      : Promise.resolve(null),
    env.DB.prepare(`${ITEM_SELECT} WHERE w.parent_id = ? ORDER BY w.kind ASC, w.seq ASC`).bind(itemId).all(),
    env.DB.prepare(
      `SELECT c.id, c.item_id, c.author_id, u.username AS author_username, u.display_name AS author_name,
              c.body, c.created_at, c.updated_at
         FROM comments c
         JOIN users u ON u.id = c.author_id
        WHERE c.item_id = ? AND c.deleted_at IS NULL
        ORDER BY c.created_at ASC`,
    )
      .bind(itemId)
      .all(),
    env.DB.prepare(
      `SELECT a.id, a.project_id, a.item_id, a.uploader_id, u.display_name AS uploader_name,
              a.filename, a.content_type, a.size_bytes, a.created_at
         FROM attachments a
         JOIN users u ON u.id = a.uploader_id
        WHERE a.item_id = ? AND a.deleted_at IS NULL
        ORDER BY a.created_at DESC`,
    )
      .bind(itemId)
      .all(),
    env.DB.prepare(
      `SELECT a.id, a.actor_id, u.username AS actor_username, u.display_name AS actor_name,
              a.action, a.detail, a.created_at
         FROM activities a
         JOIN users u ON u.id = a.actor_id
        WHERE a.item_id = ?
        ORDER BY a.created_at DESC
        LIMIT 50`,
    )
      .bind(itemId)
      .all(),
  ]);

  return json({
    item,
    parent,
    children: childrenRes.results,
    comments: commentsRes.results,
    attachments: attachmentsRes.results,
    activities: activitiesRes.results,
  });
}

export async function updateWorkItem(req: Request, env: Env, who: Who, itemId: string): Promise<Response> {
  const existing = await env.DB.prepare("SELECT * FROM work_items WHERE id = ?").bind(itemId).first<WorkItemRow>();
  if (!existing) fail("not_found", "工作项不存在");
  const { role } = await requireProjectAccess(env, existing.project_id, who, "member");

  const body = await readJson<{
    title?: string;
    description?: string;
    status?: string;
    kanban_column?: KanbanColumn;
    priority?: string;
    severity?: string | null;
    resolution?: string | null;
    parent_id?: string | null;
    sprint_id?: string | null;
    assignee_id?: string | null;
    estimate_hours?: number | null;
    start_date?: string | null;
    due_date?: string | null;
    sort_order?: number;
  }>(req);

  const title = body.title !== undefined ? body.title.trim() : existing.title;
  if (!title || title.length > 200) fail("bad_request", "标题不能为空（最多 200 字）");

  const description = body.description !== undefined ? body.description.slice(0, 100_000) : existing.description;

  let status = existing.status;
  if (body.kanban_column !== undefined) {
    if (!["todo", "in_progress", "review", "done"].includes(body.kanban_column)) {
      fail("bad_request", "无效的状态值");
    }
    status = kanbanColumnToStatus(existing.kind, body.kanban_column);
  } else if (body.status !== undefined) {
    if (!isValidStatus(existing.kind, body.status)) fail("bad_request", "无效的状态值");
    status = body.status;
  }

  // Enforce bug verification permissions & read-only lock while resolved/closed.
  let isWithdrawResolve = false;
  if (existing.kind === "bug") {
    const verifierId = existing.assignee_id ?? existing.reporter_id;
    const isVerifier = who.user === verifierId;
    const isManager = who.role === "admin" || role === "owner";
    const canVerify = isVerifier || isManager;

    if (status === "closed" && existing.status !== "closed" && !canVerify) {
      fail("forbidden", "仅当前复查人、项目负责人或系统管理员可验证关闭缺陷");
    }
    if (existing.status === "resolved") {
      const statusChanged = status !== "resolved";
      const touchesContentFields =
        (body.title !== undefined && title !== existing.title) ||
        (body.description !== undefined && description !== existing.description) ||
        (body.priority !== undefined && body.priority !== existing.priority) ||
        (body.severity !== undefined && (body.severity || null) !== existing.severity) ||
        (body.parent_id !== undefined && (body.parent_id ? body.parent_id.trim() : null) !== existing.parent_id) ||
        (body.sprint_id !== undefined && (body.sprint_id ? body.sprint_id.trim() : null) !== existing.sprint_id) ||
        (body.estimate_hours !== undefined && body.estimate_hours !== existing.estimate_hours) ||
        (body.start_date !== undefined && (body.start_date ? body.start_date.trim() : null) !== existing.start_date) ||
        (body.due_date !== undefined && (body.due_date ? body.due_date.trim() : null) !== existing.due_date);

      // Allow the developer who last resolved this bug to withdraw it back to in_progress.
      if (
        status === "in_progress" &&
        !touchesContentFields &&
        (body.resolution === undefined || body.resolution === null || body.resolution === "") &&
        (body.assignee_id === undefined || body.assignee_id === who.user)
      ) {
        const lastResolverId = await getLastResolverId(env, itemId);
        if (lastResolverId === who.user) {
          isWithdrawResolve = true;
        }
      }

      if (statusChanged && !canVerify && !isWithdrawResolve) {
        fail("forbidden", "该缺陷待复查中，仅当前复查人、项目负责人或系统管理员可验证关闭或重新激活");
      }
      const touchesResolution =
        !isWithdrawResolve && body.resolution !== undefined && (body.resolution || null) !== existing.resolution;
      if (touchesContentFields || touchesResolution) {
        fail("forbidden", "已解决的缺陷处于待复查只读状态，请先重新激活后再编辑");
      }
      if (
        !statusChanged &&
        body.assignee_id !== undefined &&
        (body.assignee_id ? body.assignee_id.trim() : null) !== existing.assignee_id &&
        !isManager
      ) {
        fail("forbidden", "已解决的缺陷仅项目负责人或系统管理员可转派复查人");
      }
    }
  }

  let priority = existing.priority;
  if (body.priority !== undefined) {
    if (!isPriority(body.priority)) fail("bad_request", "无效的优先级");
    priority = body.priority;
  }

  let severity = existing.severity;
  if (body.severity !== undefined) {
    if (body.severity === null || body.severity === "") {
      severity = null;
    } else if (!isSeverity(body.severity)) {
      fail("bad_request", "无效的严重程度");
    } else {
      severity = body.severity;
    }
  }

  let resolution = existing.resolution;
  if (body.resolution !== undefined) {
    if (body.resolution === null || body.resolution === "") {
      resolution = null;
    } else if (!isResolution(body.resolution)) {
      fail("bad_request", "无效的解决结果");
    } else {
      resolution = body.resolution;
    }
  }

  let parentId = existing.parent_id;
  if (body.parent_id !== undefined) {
    parentId = body.parent_id ? body.parent_id.trim() : null;
    if (parentId) {
      await verifyParentItem(env, existing.project_id, existing.kind, parentId, itemId);
    }
  }

  let sprintId = existing.sprint_id;
  if (body.sprint_id !== undefined) {
    sprintId = body.sprint_id ? body.sprint_id.trim() : null;
    if (sprintId) {
      const sp = await env.DB.prepare("SELECT id FROM sprints WHERE id = ? AND project_id = ?")
        .bind(sprintId, existing.project_id)
        .first();
      if (!sp) fail("bad_request", "所属迭代不存在或不属于当前项目");
    }
  }

  let assigneeId = existing.assignee_id;
  if (body.assignee_id !== undefined) {
    assigneeId = body.assignee_id ? body.assignee_id.trim() : null;
    if (assigneeId) await verifyMemberOrAdmin(env, existing.project_id, assigneeId);
  } else if (isWithdrawResolve) {
    assigneeId = who.user;
  } else if (existing.kind === "bug" && existing.status !== "resolved" && status === "resolved") {
    // Auto-route resolved bugs back to the reporter for verification if they still have access.
    if (await isProjectMemberOrAdmin(env, existing.project_id, existing.reporter_id)) {
      assigneeId = existing.reporter_id;
    }
  }

  if (isWithdrawResolve) {
    resolution = null;
  } else if (existing.kind === "bug" && existing.status !== "resolved" && status === "resolved" && !resolution) {
    resolution = "fixed";
  }

  let estimateHours = existing.estimate_hours;
  if (body.estimate_hours !== undefined) {
    if (body.estimate_hours === null) {
      estimateHours = null;
    } else {
      const h = Number(body.estimate_hours);
      if (!Number.isFinite(h) || h < 0 || h > 10000) fail("bad_request", "预计工时必须为非负数字");
      estimateHours = Math.round(h * 100) / 100;
    }
  }

  let startDate = existing.kind === "bug" ? null : existing.start_date;
  if (existing.kind !== "bug" && body.start_date !== undefined) {
    startDate = body.start_date ? body.start_date.trim() : null;
    if (startDate && !isIsoDate(startDate)) fail("bad_request", "日期格式需为 YYYY-MM-DD");
  }

  let dueDate = existing.due_date;
  if (body.due_date !== undefined) {
    dueDate = body.due_date ? body.due_date.trim() : null;
    if (dueDate && !isIsoDate(dueDate)) fail("bad_request", "日期格式需为 YYYY-MM-DD");
  }
  if (startDate && dueDate && dueDate < startDate) fail("bad_request", "预计截止日期不能早于预计开始日期");

  const sortOrder =
    body.sort_order !== undefined && Number.isFinite(Number(body.sort_order))
      ? Math.round(Number(body.sort_order))
      : existing.sort_order;

  const t = now();
  const closedAt = CLOSED_STATUSES.has(status) ? existing.closed_at ?? t : null;

  const changes: Record<string, [unknown, unknown]> = {};
  if (status !== existing.status) changes.status = [existing.status, status];
  if (assigneeId !== existing.assignee_id) changes.assignee_id = [existing.assignee_id, assigneeId];
  if (sprintId !== existing.sprint_id) changes.sprint_id = [existing.sprint_id, sprintId];
  if (priority !== existing.priority) changes.priority = [existing.priority, priority];
  if (severity !== existing.severity) changes.severity = [existing.severity, severity];
  if (resolution !== existing.resolution) changes.resolution = [existing.resolution, resolution];
  if (title !== existing.title) changes.title = [existing.title, title];
  if (startDate !== existing.start_date) changes.start_date = [existing.start_date, startDate];
  if (dueDate !== existing.due_date) changes.due_date = [existing.due_date, dueDate];
  if (estimateHours !== existing.estimate_hours) changes.estimate_hours = [existing.estimate_hours, estimateHours];

  const stmts: D1PreparedStatement[] = [
    env.DB.prepare(
      `UPDATE work_items
          SET title = ?, description = ?, status = ?, priority = ?, severity = ?, resolution = ?,
              parent_id = ?, sprint_id = ?, assignee_id = ?, estimate_hours = ?, start_date = ?, due_date = ?,
              sort_order = ?, updated_at = ?, closed_at = ?
        WHERE id = ?`,
    ).bind(
      title,
      description,
      status,
      priority,
      severity,
      resolution,
      parentId,
      sprintId,
      assigneeId,
      estimateHours,
      startDate,
      dueDate,
      sortOrder,
      t,
      closedAt,
      itemId,
    ),
  ];

  const keys = Object.keys(changes);
  if (keys.length > 0 || description !== existing.description) {
    const action =
      keys.length === 1 && keys[0] === "status"
        ? "status"
        : keys.length === 1 && keys[0] === "assignee_id"
          ? "assign"
          : keys.length === 1 && keys[0] === "sprint_id"
            ? "sprint"
            : "update";
    const detail = keys.length > 0 ? changes : { description: "updated" };
    stmts.push(
      env.DB.prepare(
        "INSERT INTO activities (project_id, item_id, actor_id, action, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      ).bind(existing.project_id, itemId, who.user, action, JSON.stringify(detail), t),
    );
  }

  await env.DB.batch(stmts);
  const item = await env.DB.prepare(`${ITEM_SELECT} WHERE w.id = ?`).bind(itemId).first();
  return json({ item });
}

export async function deleteWorkItem(env: Env, who: Who, itemId: string): Promise<Response> {
  const existing = await env.DB.prepare("SELECT id, project_id, reporter_id FROM work_items WHERE id = ?")
    .bind(itemId)
    .first<{ id: string; project_id: string; reporter_id: string }>();
  if (!existing) fail("not_found", "工作项不存在");
  const { role } = await requireProjectAccess(env, existing.project_id, who, "member");
  if (role !== "owner" && existing.reporter_id !== who.user) {
    fail("forbidden", "仅项目负责人或系统管理员可执行此操作");
  }

  const t = now();
  await env.DB.batch([
    env.DB.prepare("UPDATE attachments SET deleted_at = ?, item_id = NULL WHERE item_id = ?").bind(t, itemId),
    env.DB.prepare("DELETE FROM work_items WHERE id = ?").bind(itemId),
  ]);
  return json({ ok: true });
}

export async function createComment(req: Request, env: Env, who: Who, itemId: string): Promise<Response> {
  const existing = await env.DB.prepare("SELECT id, project_id FROM work_items WHERE id = ?")
    .bind(itemId)
    .first<{ id: string; project_id: string }>();
  if (!existing) fail("not_found", "工作项不存在");
  await requireProjectAccess(env, existing.project_id, who, "member");

  const body = await readJson<{ body?: string; attachment_ids?: string[] }>(req);
  const text = (body.body ?? "").trim();
  if (!text || text.length > 20_000) fail("bad_request", "评论内容不能为空");

  const id = newId("cm_");
  const t = now();
  const stmts: D1PreparedStatement[] = [
    env.DB.prepare("INSERT INTO comments (id, item_id, author_id, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").bind(
      id,
      itemId,
      who.user,
      text,
      t,
      t,
    ),
    env.DB.prepare("UPDATE work_items SET updated_at = ? WHERE id = ?").bind(t, itemId),
    env.DB.prepare(
      "INSERT INTO activities (project_id, item_id, actor_id, action, detail, created_at) VALUES (?, ?, ?, 'comment', ?, ?)",
    ).bind(existing.project_id, itemId, who.user, JSON.stringify({ preview: text.slice(0, 80) }), t),
  ];

  if (Array.isArray(body.attachment_ids)) {
    for (const attId of body.attachment_ids.slice(0, 10)) {
      if (typeof attId === "string" && attId) {
        stmts.push(
          env.DB.prepare(
            "UPDATE attachments SET item_id = ? WHERE id = ? AND project_id = ? AND item_id IS NULL AND deleted_at IS NULL",
          ).bind(itemId, attId, existing.project_id),
        );
      }
    }
  }

  await env.DB.batch(stmts);
  return json(
    {
      comment: {
        id,
        item_id: itemId,
        author_id: who.user,
        author_username: who.username,
        author_name: who.display_name,
        body: text,
        created_at: t,
        updated_at: t,
      },
    },
    201,
  );
}

export async function deleteComment(env: Env, who: Who, commentId: string): Promise<Response> {
  const row = await env.DB.prepare(
    `SELECT c.id, c.author_id, w.project_id
       FROM comments c
       JOIN work_items w ON w.id = c.item_id
      WHERE c.id = ? AND c.deleted_at IS NULL`,
  )
    .bind(commentId)
    .first<{ id: string; author_id: string; project_id: string }>();
  if (!row) fail("not_found", "评论不存在");

  const { role } = await requireProjectAccess(env, row.project_id, who, "member");
  if (row.author_id !== who.user && role !== "owner") {
    fail("forbidden", "无权修改或删除该评论");
  }

  await env.DB.prepare("UPDATE comments SET deleted_at = ? WHERE id = ?").bind(now(), commentId).run();
  return json({ ok: true });
}
