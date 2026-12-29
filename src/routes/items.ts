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
  type SprintStatus,
} from "../domain";
import type { Env } from "../env";
import { fail, json, newId, now, readJson } from "../http";
import { detectRequestLang } from "../i18n";
import {
  emitItemNotifications,
  extractMentionUsernames,
  resolveMentionedUserIds,
  type NotificationCandidate,
  type NotificationKind,
} from "./notifications";
import { requireProjectAccess } from "./projects";

interface WorkItemRow {
  id: string;
  project_id: string;
  seq: number;
  kind: ItemKind;
  parent_id: string | null;
  sprint_id: string | null;
  module_id: string | null;
  case_id: string | null;
  title: string;
  description: string;
  status: string;
  priority: string;
  severity: string | null;
  resolution: string | null;
  assignee_id: string | null;
  reporter_id: string;
  estimate_hours: number | null;
  spent_hours: number;
  remaining_hours: number | null;
  start_date: string | null;
  due_date: string | null;
  sort_order: number;
  created_at: number;
  updated_at: number;
  closed_at: number | null;
}

interface LabelRef {
  id: string;
  name: string;
  color: string;
}

interface SprintRef {
  id: string;
  name: string;
  status: SprintStatus;
}

const EFFECTIVE_SPRINT_OWNER = "CASE WHEN w.kind = 'bug' THEN w.parent_id ELSE w.id END";

const ITEM_SELECT = `
  SELECT w.*,
         p.key AS project_key,
         p.name AS project_name,
         pm.name AS module_name,
         u1.username AS assignee_username,
         u1.display_name AS assignee_name,
         u2.username AS reporter_username,
         u2.display_name AS reporter_name,
         COALESCE(
           (SELECT json_group_array(json_object('id', s.id, 'name', s.name, 'status', s.status, 'created_at', s.created_at))
              FROM work_item_sprints ws
              JOIN sprints s ON s.id = ws.sprint_id
             WHERE ws.item_id = ${EFFECTIVE_SPRINT_OWNER} AND s.deleted_at IS NULL),
           '[]'
         ) AS sprints_json,
         COALESCE(
           (SELECT json_group_array(json_object('id', l.id, 'name', l.name, 'color', l.color))
              FROM work_item_labels wl
              JOIN project_labels l ON l.id = wl.label_id
             WHERE wl.item_id = w.id),
           '[]'
         ) AS labels_json,
         (SELECT COUNT(*) FROM comments c WHERE c.item_id = w.id AND c.deleted_at IS NULL) AS comment_count,
         (SELECT COUNT(*) FROM attachments a WHERE a.item_id = w.id AND a.deleted_at IS NULL) AS attachment_count,
         (SELECT COUNT(*) FROM work_items ch WHERE ch.parent_id = w.id AND ch.deleted_at IS NULL) AS child_count
    FROM work_items w
    JOIN projects p ON p.id = w.project_id
    LEFT JOIN project_modules pm ON pm.id = w.module_id
    LEFT JOIN users u1 ON u1.id = w.assignee_id
    JOIN users u2 ON u2.id = w.reporter_id
`;

function sprintStatusRank(status: string): number {
  return status === "active" ? 0 : status === "planned" ? 1 : 2;
}

function hydrateWorkItem<T extends Record<string, unknown>>(row: T | null): T | null {
  if (!row) return null;
  let sprints: SprintRef[] = [];
  const raw = row.sprints_json;
  if (typeof raw === "string" && raw) {
    try {
      const parsed = JSON.parse(raw) as Array<{ id?: string; name?: string; status?: SprintStatus; created_at?: number }>;
      if (Array.isArray(parsed)) {
        sprints = parsed
          .filter((s): s is { id: string; name: string; status: SprintStatus; created_at?: number } => Boolean(s && s.id && s.name))
          .sort(
            (a, b) =>
              sprintStatusRank(a.status) - sprintStatusRank(b.status) ||
              Number(b.created_at ?? 0) - Number(a.created_at ?? 0),
          )
          .map(({ id, name, status }) => ({ id, name, status }));
      }
    } catch {}
  }
  let labels: LabelRef[] = [];
  const rawLabels = row.labels_json;
  if (typeof rawLabels === "string" && rawLabels) {
    try {
      const parsed = JSON.parse(rawLabels) as Array<{ id?: string; name?: string; color?: string }>;
      if (Array.isArray(parsed)) {
        labels = parsed
          .filter((l): l is LabelRef => Boolean(l && l.id && l.name && l.color))
          .sort((a, b) => a.name.localeCompare(b.name));
      }
    } catch {}
  }
  const copy: Record<string, unknown> = { ...row };
  delete copy.sprints_json;
  delete copy.labels_json;
  copy.sprints = sprints;
  copy.sprint_ids = sprints.map((s) => s.id);
  copy.sprint_id = sprints[0]?.id ?? null;
  copy.sprint_name = sprints.length > 0 ? sprints.map((s) => s.name).join(", ") : null;
  copy.labels = labels;
  copy.label_ids = labels.map((l) => l.id);
  copy.module_name = (row.module_name as string | null) ?? null;
  return copy as T;
}

function parseLabelIdsInput(raw: unknown): string[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    fail("bad_request", "标签列表格式无效");
  }
  const out: string[] = [];
  const seen = new Set<string>();
  for (const v of raw) {
    if (typeof v !== "string") fail("bad_request", "标签列表格式无效");
    const trimmed = v.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out.slice(0, 30);
}

async function verifyProjectModule(env: Env, projectId: string, moduleId: string): Promise<void> {
  const row = await env.DB.prepare("SELECT id FROM project_modules WHERE id = ? AND project_id = ?")
    .bind(moduleId, projectId)
    .first<{ id: string }>();
  if (!row) {
    fail("bad_request", "所属模块不存在或不属于当前项目");
  }
}

async function verifyProjectCase(env: Env, projectId: string, caseId: string): Promise<void> {
  const row = await env.DB.prepare("SELECT id FROM test_cases WHERE id = ? AND project_id = ? AND deleted_at IS NULL")
    .bind(caseId, projectId)
    .first<{ id: string }>();
  if (!row) {
    fail("bad_request", "关联的测试用例不存在或不属于当前项目");
  }
}

async function verifyProjectLabels(env: Env, projectId: string, labelIds: string[]): Promise<void> {
  if (labelIds.length === 0) return;
  const placeholders = labelIds.map(() => "?").join(", ");
  const res = await env.DB.prepare(
    `SELECT id FROM project_labels WHERE project_id = ? AND id IN (${placeholders})`,
  )
    .bind(projectId, ...labelIds)
    .all<{ id: string }>();
  if (res.results.length !== labelIds.length) {
    fail("bad_request", "部分标签不存在或不属于当前项目");
  }
}

function parseSprintIdsInput(body: { sprint_ids?: unknown; sprint_id?: unknown }): string[] | undefined {
  if (body.sprint_ids !== undefined) {
    if (!Array.isArray(body.sprint_ids)) {
      fail("bad_request", "所属迭代列表格式无效");
    }
    const out: string[] = [];
    const seen = new Set<string>();
    for (const v of body.sprint_ids) {
      if (typeof v !== "string") fail("bad_request", "所属迭代列表格式无效");
      const trimmed = v.trim();
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed);
        out.push(trimmed);
      }
    }
    return out;
  }
  if (body.sprint_id !== undefined) {
    if (body.sprint_id === null || body.sprint_id === "") return [];
    if (typeof body.sprint_id !== "string") fail("bad_request", "所属迭代列表格式无效");
    const trimmed = body.sprint_id.trim();
    return trimmed ? [trimmed] : [];
  }
  return undefined;
}

async function verifyProjectSprints(env: Env, projectId: string, sprintIds: string[]): Promise<void> {
  if (sprintIds.length === 0) return;
  const placeholders = sprintIds.map(() => "?").join(", ");
  const res = await env.DB.prepare(
    `SELECT id FROM sprints WHERE project_id = ? AND deleted_at IS NULL AND id IN (${placeholders})`,
  )
    .bind(projectId, ...sprintIds)
    .all<{ id: string }>();
  if (res.results.length !== sprintIds.length) {
    fail("bad_request", "所属迭代不存在或不属于当前项目");
  }
}

function sameStringSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const setA = new Set(a);
  return b.every((x) => setA.has(x));
}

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
  const parent = await env.DB.prepare("SELECT id, kind FROM work_items WHERE id = ? AND project_id = ? AND deleted_at IS NULL")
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
    ? "p.deleted_at IS NULL"
    : "p.deleted_at IS NULL AND w.project_id IN (SELECT project_id FROM project_members WHERE user_id = ?)";
  const activityFilter = isAdmin
    ? "p.deleted_at IS NULL AND (w.id IS NULL OR w.deleted_at IS NULL)"
    : "p.deleted_at IS NULL AND (w.id IS NULL OR w.deleted_at IS NULL) AND a.project_id IN (SELECT project_id FROM project_members WHERE user_id = ?)";

  const [assignedRes, pendingVerifyRes, reportedRes, countsRow, activitiesRes, unreadNotifRow] = await Promise.all([
    env.DB.prepare(
      `${ITEM_SELECT}
        WHERE w.deleted_at IS NULL AND w.assignee_id = ? AND w.status NOT IN ('done', 'closed') AND ${projectFilter}
        ORDER BY w.priority ASC, w.updated_at DESC
        LIMIT 50`,
    )
      .bind(...(isAdmin ? [who.user] : [who.user, who.user]))
      .all(),
    env.DB.prepare(
      `${ITEM_SELECT}
        WHERE w.deleted_at IS NULL AND w.kind = 'bug' AND w.status = 'resolved'
          AND (w.assignee_id = ? OR (w.assignee_id IS NULL AND w.reporter_id = ?))
          AND ${projectFilter}
        ORDER BY w.updated_at DESC
        LIMIT 50`,
    )
      .bind(...(isAdmin ? [who.user, who.user] : [who.user, who.user, who.user]))
      .all(),
    env.DB.prepare(
      `${ITEM_SELECT}
        WHERE w.deleted_at IS NULL AND w.reporter_id = ? AND ${projectFilter}
        ORDER BY w.updated_at DESC
        LIMIT 30`,
    )
      .bind(...(isAdmin ? [who.user] : [who.user, who.user]))
      .all(),
    env.DB.prepare(
      `SELECT
          SUM(CASE WHEN w.assignee_id = ? AND w.kind = 'story' AND w.status NOT IN ('done', 'closed') THEN 1 ELSE 0 END) AS open_stories,
          SUM(CASE WHEN w.assignee_id = ? AND w.kind = 'task' AND w.status NOT IN ('done', 'closed') THEN 1 ELSE 0 END) AS open_tasks,
          SUM(CASE WHEN w.assignee_id = ? AND w.kind = 'bug' AND w.status IN ('active', 'in_progress') THEN 1 ELSE 0 END) AS open_bugs,
          SUM(CASE WHEN w.kind = 'bug' AND w.status = 'resolved' AND (w.assignee_id = ? OR (w.assignee_id IS NULL AND w.reporter_id = ?)) THEN 1 ELSE 0 END) AS pending_verify_bugs
         FROM work_items w
         JOIN projects p ON p.id = w.project_id
        WHERE w.deleted_at IS NULL AND (w.assignee_id = ? OR w.reporter_id = ?) AND ${projectFilter}`,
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
    env.DB.prepare(
      `SELECT COUNT(*) AS n
         FROM notifications n
         JOIN projects p ON p.id = n.project_id
         JOIN work_items w ON w.id = n.item_id
        WHERE n.user_id = ? AND n.read_at IS NULL AND p.deleted_at IS NULL AND w.deleted_at IS NULL`,
    )
      .bind(who.user)
      .first<{ n: number }>(),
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
      unread_notifications: Number(unreadNotifRow?.n ?? 0),
    },
    assigned_to_me: assignedRes.results.map((r) => hydrateWorkItem(r as Record<string, unknown>)),
    pending_verify_bugs: pendingVerifyRes.results.map((r) => hydrateWorkItem(r as Record<string, unknown>)),
    reported_by_me: reportedRes.results.map((r) => hydrateWorkItem(r as Record<string, unknown>)),
    recent_activities: activitiesRes.results,
  });
}

function buildProjectItemsFilter(url: URL, projectId: string): { whereSql: string; args: unknown[]; orderSql: string } {
  const kind = url.searchParams.get("kind");
  const status = url.searchParams.get("status");
  const sprintId = url.searchParams.get("sprint_id");
  const moduleId = url.searchParams.get("module_id");
  const labelId = url.searchParams.get("label_id");
  const assigneeId = url.searchParams.get("assignee_id");
  const reporterId = url.searchParams.get("reporter_id");
  const parentId = url.searchParams.get("parent_id");
  const priority = url.searchParams.get("priority");
  const sort = url.searchParams.get("sort");
  const q = url.searchParams.get("q")?.trim() ?? "";

  const where: string[] = ["w.project_id = ?", "w.deleted_at IS NULL"];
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
      where.push(`NOT EXISTS (SELECT 1 FROM work_item_sprints ws JOIN sprints s ON s.id = ws.sprint_id WHERE ws.item_id = ${EFFECTIVE_SPRINT_OWNER} AND s.deleted_at IS NULL)`);
    } else {
      where.push(`EXISTS (SELECT 1 FROM work_item_sprints ws JOIN sprints s ON s.id = ws.sprint_id WHERE ws.item_id = ${EFFECTIVE_SPRINT_OWNER} AND ws.sprint_id = ? AND s.deleted_at IS NULL)`);
      args.push(sprintId);
    }
  }
  if (moduleId) {
    if (moduleId === "none") {
      where.push("w.module_id IS NULL");
    } else {
      where.push("w.module_id = ?");
      args.push(moduleId);
    }
  }
  if (labelId) {
    where.push("EXISTS (SELECT 1 FROM work_item_labels wl WHERE wl.item_id = w.id AND wl.label_id = ?)");
    args.push(labelId);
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

  const orderSql =
    sort === "picker"
      ? "CASE WHEN w.status IN ('done', 'closed') THEN 1 ELSE 0 END ASC, w.updated_at DESC"
      : "w.sort_order ASC, w.updated_at DESC";
  return { whereSql: where.join(" AND "), args, orderSql };
}

export async function listProjectItems(req: Request, env: Env, who: Who, projectId: string): Promise<Response> {
  await requireProjectAccess(env, projectId, who, "viewer");
  const url = new URL(req.url);
  const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit") ?? 100) || 100));
  const offset = Math.max(0, Number(url.searchParams.get("offset") ?? 0) || 0);
  const { whereSql, args, orderSql } = buildProjectItemsFilter(url, projectId);

  const [itemsRes, countRow] = await Promise.all([
    env.DB.prepare(`${ITEM_SELECT} WHERE ${whereSql} ORDER BY ${orderSql} LIMIT ? OFFSET ?`)
      .bind(...args, limit, offset)
      .all(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM work_items w WHERE ${whereSql}`).bind(...args).first<{ n: number }>(),
  ]);

  return json({
    items: itemsRes.results.map((r) => hydrateWorkItem(r as Record<string, unknown>)),
    total: Number(countRow?.n ?? 0),
  });
}

function escapeCsvCell(raw: unknown): string {
  if (raw === null || raw === undefined) return "";
  let s = String(raw);
  // Neutralize spreadsheet formula injection (=, +, -, @, tab, CR)
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export async function exportProjectItemsCsv(req: Request, env: Env, who: Who, projectId: string): Promise<Response> {
  const { project } = await requireProjectAccess(env, projectId, who, "viewer");
  const url = new URL(req.url);
  const lang = detectRequestLang(req);
  const { whereSql, args, orderSql } = buildProjectItemsFilter(url, projectId);

  const res = await env.DB.prepare(`${ITEM_SELECT} WHERE ${whereSql} ORDER BY ${orderSql} LIMIT 2000`)
    .bind(...args)
    .all<Record<string, unknown>>();

  const headers =
    lang === "en"
      ? [
          "Code",
          "Type",
          "Title",
          "Status",
          "Priority",
          "Severity",
          "Resolution",
          "Module",
          "Labels",
          "Sprint",
          "Assignee",
          "Reporter",
          "Estimate (h)",
          "Start Date",
          "Due Date",
          "Updated At",
        ]
      : [
          "编号",
          "类型",
          "标题",
          "状态",
          "优先级",
          "严重程度",
          "解决结果",
          "所属模块",
          "标签",
          "所属迭代",
          "指派人",
          "创建人",
          "预计工时(h)",
          "开始日期",
          "截止日期",
          "更新时间",
        ];

  const lines: string[] = [headers.map(escapeCsvCell).join(",")];
  for (const rawRow of res.results) {
    const it = hydrateWorkItem(rawRow)!;
    const labelStr = Array.isArray(it.labels) ? (it.labels as LabelRef[]).map((l) => l.name).join(" / ") : "";
    const updatedIso = it.updated_at ? new Date(Number(it.updated_at)).toISOString().replace("T", " ").slice(0, 19) : "";
    const cells = [
      `${it.project_key}-${it.seq}`,
      it.kind,
      it.title,
      it.status,
      String(it.priority ?? "").toUpperCase(),
      it.severity ?? "",
      it.resolution ?? "",
      it.module_name ?? "",
      labelStr,
      it.sprint_name ?? "",
      it.assignee_name || it.assignee_username || "",
      it.reporter_name || it.reporter_username || "",
      it.estimate_hours ?? "",
      it.start_date ?? "",
      it.due_date ?? "",
      updatedIso,
    ];
    lines.push(cells.map(escapeCsvCell).join(","));
  }

  const csvBody = `\uFEFF${lines.join("\r\n")}\r\n`;
  const kindTag = url.searchParams.get("kind") || "items";
  const filename = `${project.key}-${kindTag}.csv`.replace(/[^A-Za-z0-9._-]/g, "_");
  return new Response(csvBody, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}

export async function getBugStats(req: Request, env: Env, who: Who, projectId: string): Promise<Response> {
  await requireProjectAccess(env, projectId, who, "viewer");
  const url = new URL(req.url);
  const sprintId = url.searchParams.get("sprint_id");

  const where: string[] = ["w.project_id = ?", "w.kind = 'bug'", "w.deleted_at IS NULL"];
  const args: unknown[] = [projectId];
  if (sprintId) {
    if (sprintId === "backlog") {
      where.push("NOT EXISTS (SELECT 1 FROM work_item_sprints ws JOIN sprints s ON s.id = ws.sprint_id WHERE ws.item_id = w.parent_id AND s.deleted_at IS NULL)");
    } else {
      where.push("EXISTS (SELECT 1 FROM work_item_sprints ws JOIN sprints s ON s.id = ws.sprint_id WHERE ws.item_id = w.parent_id AND ws.sprint_id = ? AND s.deleted_at IS NULL)");
      args.push(sprintId);
    }
  }
  const whereSql = where.join(" AND ");

  const [summaryRow, byAssigneeRes, byReporterRes, byModuleRes, comboRes] = await Promise.all([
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
      `SELECT
          w.module_id,
          pm.name AS module_name,
          COUNT(*) AS total,
          SUM(CASE WHEN w.status != 'closed' THEN 1 ELSE 0 END) AS open_count,
          SUM(CASE WHEN w.status = 'closed' THEN 1 ELSE 0 END) AS closed
         FROM work_items w
         LEFT JOIN project_modules pm ON pm.id = w.module_id
        WHERE ${whereSql}
        GROUP BY w.module_id, pm.name
        ORDER BY open_count DESC, total DESC`,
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
    by_module: byModuleRes.results.map((r) => ({
      module_id: (r.module_id as string | null) ?? null,
      name: (r.module_name as string | null) ?? null,
      total: Number(r.total ?? 0),
      open: Number(r.open_count ?? 0),
      closed: Number(r.closed ?? 0),
    })),
  });
}

export async function createWorkItem(
  req: Request,
  env: Env,
  who: Who,
  projectId: string,
  ctx?: ExecutionContext,
): Promise<Response> {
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
    sprint_ids?: string[];
    module_id?: string | null;
    case_id?: string | null;
    label_ids?: string[];
    assignee_id?: string | null;
    estimate_hours?: number | null;
    remaining_hours?: number | null;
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

  const requestedSprintIds = parseSprintIdsInput(body) ?? [];
  let sprintIds: string[] = [];
  if (kind === "bug") {
    if (requestedSprintIds.length > 0) {
      fail("bad_request", "缺陷不支持直接设置迭代，其所属迭代由关联的需求或任务决定");
    }
  } else {
    sprintIds = requestedSprintIds;
    await verifyProjectSprints(env, projectId, sprintIds);
  }
  const primarySprintId = sprintIds[0] ?? null;

  const moduleId = body.module_id ? body.module_id.trim() : null;
  if (moduleId) {
    await verifyProjectModule(env, projectId, moduleId);
  }

  const caseId = body.case_id ? body.case_id.trim() : null;
  if (caseId) {
    await verifyProjectCase(env, projectId, caseId);
  }

  const labelIds = parseLabelIdsInput(body.label_ids) ?? [];
  if (labelIds.length > 0) {
    await verifyProjectLabels(env, projectId, labelIds);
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
  const remainingHours = estimateHours !== null ? (CLOSED_STATUSES.has(status) ? 0 : estimateHours) : null;
  const stmts: D1PreparedStatement[] = [
    env.DB.prepare(
      `INSERT INTO work_items (
        id, project_id, seq, kind, parent_id, sprint_id, module_id, case_id, title, description,
        status, priority, severity, resolution, assignee_id, reporter_id,
        estimate_hours, spent_hours, remaining_hours, start_date, due_date, sort_order, created_at, updated_at, closed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      id,
      projectId,
      seqRow.item_seq,
      kind,
      parentId,
      primarySprintId,
      moduleId,
      caseId,
      title,
      description,
      status,
      priority,
      severity,
      assigneeId,
      who.user,
      estimateHours,
      remainingHours,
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

  for (const spId of sprintIds) {
    stmts.push(
      env.DB.prepare("INSERT OR IGNORE INTO work_item_sprints (item_id, sprint_id, created_at) VALUES (?, ?, ?)").bind(
        id,
        spId,
        t,
      ),
    );
  }

  for (const lblId of labelIds) {
    stmts.push(
      env.DB.prepare("INSERT OR IGNORE INTO work_item_labels (item_id, label_id) VALUES (?, ?)").bind(id, lblId),
    );
  }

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
  const item = hydrateWorkItem(await env.DB.prepare(`${ITEM_SELECT} WHERE w.id = ?`).bind(id).first<Record<string, unknown>>());

  if (item) {
    const candidates: NotificationCandidate[] = [];
    const webhookEvents: NotificationKind[] = [];
    if (assigneeId) {
      candidates.push({ userId: assigneeId, kind: "assigned" });
      webhookEvents.push("assigned");
    }
    const mentionedNames = extractMentionUsernames(description);
    if (mentionedNames.length > 0) {
      const mentionedIds = await resolveMentionedUserIds(env, projectId, mentionedNames);
      for (const uid of mentionedIds) {
        candidates.push({ userId: uid, kind: "mention", snippet: description.slice(0, 120) });
      }
      if (mentionedIds.some((uid) => uid !== who.user)) {
        webhookEvents.push("mention");
      }
    }
    if (candidates.length > 0 || webhookEvents.length > 0) {
      await emitItemNotifications(env, ctx, {
        projectId,
        projectKey: String(item.project_key),
        projectName: String(item.project_name),
        itemId: id,
        itemSeq: seqRow.item_seq,
        itemKind: kind,
        itemTitle: title,
        origin: new URL(req.url).origin,
        actor: { id: who.user, username: who.username, display_name: who.display_name },
        candidates,
        webhookEvents,
        webhookSnippet: description.slice(0, 120),
        assigneeName: (item.assignee_name as string | null) || (item.assignee_username as string | null),
      });
    }
  }

  return json({ item }, 201);
}

export async function getWorkItem(env: Env, who: Who, itemId: string): Promise<Response> {
  const item = await env.DB.prepare(`${ITEM_SELECT} WHERE w.id = ? AND w.deleted_at IS NULL`).bind(itemId).first<WorkItemRow & Record<string, unknown>>();
  if (!item) fail("not_found", "工作项不存在");
  await requireProjectAccess(env, item.project_id, who, "viewer");

  const [parent, childrenRes, commentsRes, attachmentsRes, workLogsRes, activitiesRes, sourceCase, linkedCasesRes] = await Promise.all([
    item.parent_id
      ? env.DB.prepare("SELECT id, seq, kind, title, status, priority FROM work_items WHERE id = ? AND deleted_at IS NULL").bind(item.parent_id).first()
      : Promise.resolve(null),
    env.DB.prepare(`${ITEM_SELECT} WHERE w.parent_id = ? AND w.deleted_at IS NULL ORDER BY w.kind ASC, w.seq ASC`).bind(itemId).all(),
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
      `SELECT l.id, l.item_id, l.user_id, u.username AS user_username, u.display_name AS user_name,
              l.work_date, l.spent_hours, l.remaining_hours, l.note, l.created_at
         FROM work_logs l
         JOIN users u ON u.id = l.user_id
        WHERE l.item_id = ?
        ORDER BY l.work_date DESC, l.created_at DESC`,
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
    item.case_id
      ? env.DB.prepare("SELECT id, seq, title, priority FROM test_cases WHERE id = ? AND deleted_at IS NULL").bind(item.case_id).first()
      : Promise.resolve(null),
    item.kind === "story"
      ? env.DB.prepare(
          `SELECT tc.id, tc.seq, tc.title, tc.priority,
                  (SELECT tr.status FROM test_runs tr JOIN sprints s ON s.id = tr.sprint_id
                    WHERE tr.case_id = tc.id AND s.deleted_at IS NULL
                    ORDER BY CASE s.status WHEN 'active' THEN 0 WHEN 'planned' THEN 1 ELSE 2 END, COALESCE(tr.executed_at, 0) DESC
                    LIMIT 1) AS latest_run_status,
                  (SELECT COUNT(*) FROM work_items w WHERE w.case_id = tc.id AND w.kind = 'bug' AND w.status != 'closed' AND w.deleted_at IS NULL) AS open_bug_count
             FROM test_cases tc
            WHERE tc.story_id = ? AND tc.deleted_at IS NULL
            ORDER BY tc.priority ASC, tc.seq ASC`,
        )
          .bind(itemId)
          .all()
      : Promise.resolve({ results: [] }),
  ]);

  return json({
    item: hydrateWorkItem(item),
    parent,
    children: childrenRes.results.map((r) => hydrateWorkItem(r as Record<string, unknown>)),
    comments: commentsRes.results,
    attachments: attachmentsRes.results,
    work_logs: workLogsRes.results,
    activities: activitiesRes.results,
    source_case: sourceCase,
    linked_cases: linkedCasesRes.results,
  });
}

export async function updateWorkItem(
  req: Request,
  env: Env,
  who: Who,
  itemId: string,
  ctx?: ExecutionContext,
): Promise<Response> {
  const existing = await env.DB.prepare("SELECT * FROM work_items WHERE id = ? AND deleted_at IS NULL").bind(itemId).first<WorkItemRow>();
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
    sprint_ids?: string[];
    module_id?: string | null;
    case_id?: string | null;
    label_ids?: string[];
    assignee_id?: string | null;
    estimate_hours?: number | null;
    remaining_hours?: number | null;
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

  const parsedSprintIds = parseSprintIdsInput(body);
  if (existing.kind === "bug" && parsedSprintIds !== undefined && parsedSprintIds.length > 0) {
    fail("bad_request", "缺陷不支持直接设置迭代，其所属迭代由关联的需求或任务决定");
  }

  const parsedLabelIds = parseLabelIdsInput(body.label_ids);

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
        (body.module_id !== undefined && (body.module_id ? body.module_id.trim() : null) !== existing.module_id) ||
        parsedLabelIds !== undefined ||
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

  let moduleId = existing.module_id;
  if (body.module_id !== undefined) {
    moduleId = body.module_id ? body.module_id.trim() : null;
    if (moduleId) {
      await verifyProjectModule(env, existing.project_id, moduleId);
    }
  }

  let existingLabelIds: string[] = [];
  let nextLabelIds: string[] = [];
  let labelsChanged = false;
  if (parsedLabelIds !== undefined) {
    const curLblRes = await env.DB.prepare("SELECT label_id FROM work_item_labels WHERE item_id = ?")
      .bind(itemId)
      .all<{ label_id: string }>();
    existingLabelIds = curLblRes.results.map((r) => r.label_id);
    await verifyProjectLabels(env, existing.project_id, parsedLabelIds);
    nextLabelIds = parsedLabelIds;
    labelsChanged = !sameStringSet(existingLabelIds, nextLabelIds);
  }

  let existingSprintIds: string[] = [];
  let nextSprintIds: string[] = [];
  let sprintsChanged = false;
  if (existing.kind !== "bug") {
    const curSpRes = await env.DB.prepare("SELECT sprint_id FROM work_item_sprints WHERE item_id = ?")
      .bind(itemId)
      .all<{ sprint_id: string }>();
    existingSprintIds = curSpRes.results.map((r) => r.sprint_id);
    if (parsedSprintIds !== undefined) {
      await verifyProjectSprints(env, existing.project_id, parsedSprintIds);
      nextSprintIds = parsedSprintIds;
      sprintsChanged = !sameStringSet(existingSprintIds, nextSprintIds);
    } else {
      nextSprintIds = existingSprintIds;
    }
  }
  const sprintId = existing.kind === "bug" ? null : nextSprintIds[0] ?? null;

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

  let remainingHours = existing.remaining_hours;
  if (body.remaining_hours !== undefined) {
    if (body.remaining_hours === null) {
      remainingHours = null;
    } else {
      const h = Number(body.remaining_hours);
      if (!Number.isFinite(h) || h < 0 || h > 10000) fail("bad_request", "剩余工时必须为非负数字");
      remainingHours = Math.round(h * 100) / 100;
    }
  } else if (CLOSED_STATUSES.has(status) && !CLOSED_STATUSES.has(existing.status)) {
    remainingHours = 0;
  } else if (!CLOSED_STATUSES.has(status) && CLOSED_STATUSES.has(existing.status)) {
    if (estimateHours !== null && (remainingHours === null || remainingHours === 0)) {
      remainingHours = Math.round(Math.max(0, estimateHours - Number(existing.spent_hours ?? 0)) * 100) / 100;
    }
  } else if (
    body.estimate_hours !== undefined &&
    !CLOSED_STATUSES.has(status) &&
    (existing.remaining_hours === null || (Number(existing.spent_hours ?? 0) === 0 && existing.remaining_hours === existing.estimate_hours))
  ) {
    remainingHours = estimateHours;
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
  if (sprintsChanged) changes.sprint_ids = [existingSprintIds, nextSprintIds];
  if (moduleId !== existing.module_id) changes.module_id = [existing.module_id, moduleId];
  if (labelsChanged) changes.label_ids = [existingLabelIds, nextLabelIds];
  if (priority !== existing.priority) changes.priority = [existing.priority, priority];
  if (severity !== existing.severity) changes.severity = [existing.severity, severity];
  if (resolution !== existing.resolution) changes.resolution = [existing.resolution, resolution];
  if (title !== existing.title) changes.title = [existing.title, title];
  if (startDate !== existing.start_date) changes.start_date = [existing.start_date, startDate];
  if (dueDate !== existing.due_date) changes.due_date = [existing.due_date, dueDate];
  if (estimateHours !== existing.estimate_hours) changes.estimate_hours = [existing.estimate_hours, estimateHours];
  if (remainingHours !== existing.remaining_hours) changes.remaining_hours = [existing.remaining_hours, remainingHours];

  const stmts: D1PreparedStatement[] = [
    env.DB.prepare(
      `UPDATE work_items
          SET title = ?, description = ?, status = ?, priority = ?, severity = ?, resolution = ?,
              parent_id = ?, sprint_id = ?, module_id = ?, assignee_id = ?, estimate_hours = ?, remaining_hours = ?, start_date = ?, due_date = ?,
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
      moduleId,
      assigneeId,
      estimateHours,
      remainingHours,
      startDate,
      dueDate,
      sortOrder,
      t,
      closedAt,
      itemId,
    ),
  ];

  if (sprintsChanged) {
    stmts.push(env.DB.prepare("DELETE FROM work_item_sprints WHERE item_id = ?").bind(itemId));
    for (const spId of nextSprintIds) {
      stmts.push(
        env.DB.prepare("INSERT OR IGNORE INTO work_item_sprints (item_id, sprint_id, created_at) VALUES (?, ?, ?)").bind(
          itemId,
          spId,
          t,
        ),
      );
    }
  }

  if (labelsChanged) {
    stmts.push(env.DB.prepare("DELETE FROM work_item_labels WHERE item_id = ?").bind(itemId));
    for (const lblId of nextLabelIds) {
      stmts.push(
        env.DB.prepare("INSERT OR IGNORE INTO work_item_labels (item_id, label_id) VALUES (?, ?)").bind(itemId, lblId),
      );
    }
  }

  const keys = Object.keys(changes);
  if (keys.length > 0 || description !== existing.description) {
    const action =
      keys.length === 1 && keys[0] === "status"
        ? "status"
        : keys.length === 1 && keys[0] === "assignee_id"
          ? "assign"
          : keys.length === 1 && keys[0] === "sprint_ids"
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
  const item = hydrateWorkItem(await env.DB.prepare(`${ITEM_SELECT} WHERE w.id = ?`).bind(itemId).first<Record<string, unknown>>());

  if (item) {
    const candidates: NotificationCandidate[] = [];
    const webhookEvents: NotificationKind[] = [];

    const isBugVerify = existing.kind === "bug" && existing.status !== "resolved" && status === "resolved";
    const isBugReopen =
      existing.kind === "bug" &&
      (existing.status === "resolved" || existing.status === "closed") &&
      (status === "active" || status === "in_progress") &&
      !isWithdrawResolve;

    if (isBugVerify) {
      const verifier = assigneeId ?? existing.reporter_id;
      if (verifier) candidates.push({ userId: verifier, kind: "bug_verify" });
      webhookEvents.push("bug_verify");
    } else if (isBugReopen) {
      const fixer = assigneeId ?? (await getLastResolverId(env, itemId));
      if (fixer) candidates.push({ userId: fixer, kind: "bug_reopen" });
      webhookEvents.push("bug_reopen");
    }

    if (assigneeId && assigneeId !== existing.assignee_id) {
      candidates.push({ userId: assigneeId, kind: "assigned" });
      if (!webhookEvents.includes("assigned")) webhookEvents.push("assigned");
    }

    if (description !== existing.description) {
      const prevMentions = new Set(extractMentionUsernames(existing.description));
      const addedMentions = extractMentionUsernames(description).filter((u) => !prevMentions.has(u));
      if (addedMentions.length > 0) {
        const mentionedIds = await resolveMentionedUserIds(env, existing.project_id, addedMentions);
        for (const uid of mentionedIds) {
          candidates.push({ userId: uid, kind: "mention", snippet: description.slice(0, 120) });
        }
        if (mentionedIds.some((uid) => uid !== who.user)) {
          webhookEvents.push("mention");
        }
      }
    }

    if (candidates.length > 0 || webhookEvents.length > 0) {
      await emitItemNotifications(env, ctx, {
        projectId: existing.project_id,
        projectKey: String(item.project_key),
        projectName: String(item.project_name),
        itemId,
        itemSeq: existing.seq,
        itemKind: existing.kind,
        itemTitle: title,
        origin: new URL(req.url).origin,
        actor: { id: who.user, username: who.username, display_name: who.display_name },
        candidates,
        webhookEvents,
        webhookSnippet: description !== existing.description ? description.slice(0, 120) : "",
        assigneeName: (item.assignee_name as string | null) || (item.assignee_username as string | null),
      });
    }
  }

  return json({ item });
}

export async function batchUpdateWorkItems(
  req: Request,
  env: Env,
  who: Who,
  projectId: string,
): Promise<Response> {
  const { role } = await requireProjectAccess(env, projectId, who, "member");
  const body = await readJson<{
    item_ids?: unknown;
    status?: string;
    priority?: string;
    assignee_id?: string | null;
    module_id?: string | null;
    add_label_ids?: unknown;
    remove_label_ids?: unknown;
    add_sprint_id?: string;
    remove_sprint_id?: string;
  }>(req);

  if (!Array.isArray(body.item_ids)) fail("bad_request", "请先选择要批量操作的工作项");
  const itemIds = Array.from(
    new Set(body.item_ids.filter((id): id is string => typeof id === "string" && id.trim().length > 0).map((s) => s.trim())),
  );
  if (itemIds.length === 0) fail("bad_request", "请先选择要批量操作的工作项");
  if (itemIds.length > 100) fail("bad_request", "单次批量操作最多支持 100 条工作项");

  if (body.priority !== undefined && !isPriority(body.priority)) {
    fail("bad_request", "无效的优先级");
  }
  let targetAssignee: string | null | undefined = undefined;
  if (body.assignee_id !== undefined) {
    targetAssignee = body.assignee_id ? body.assignee_id.trim() : null;
    if (targetAssignee) await verifyMemberOrAdmin(env, projectId, targetAssignee);
  }
  let targetModule: string | null | undefined = undefined;
  if (body.module_id !== undefined) {
    targetModule = body.module_id ? body.module_id.trim() : null;
    if (targetModule) await verifyProjectModule(env, projectId, targetModule);
  }
  const addLabelIds = parseLabelIdsInput(body.add_label_ids) ?? [];
  const removeLabelIds = parseLabelIdsInput(body.remove_label_ids) ?? [];
  if (addLabelIds.length > 0) await verifyProjectLabels(env, projectId, addLabelIds);
  if (removeLabelIds.length > 0) await verifyProjectLabels(env, projectId, removeLabelIds);

  const addSprintId = body.add_sprint_id ? body.add_sprint_id.trim() : undefined;
  const removeSprintId = body.remove_sprint_id ? body.remove_sprint_id.trim() : undefined;
  if (addSprintId) await verifyProjectSprints(env, projectId, [addSprintId]);
  if (removeSprintId) await verifyProjectSprints(env, projectId, [removeSprintId]);

  const placeholders = itemIds.map(() => "?").join(", ");
  const existingRows = (
    await env.DB.prepare(`SELECT * FROM work_items WHERE project_id = ? AND deleted_at IS NULL AND id IN (${placeholders})`)
      .bind(projectId, ...itemIds)
      .all<WorkItemRow>()
  ).results;

  const isManager = who.role === "admin" || role === "owner";
  const t = now();
  const stmts: D1PreparedStatement[] = [];
  const updated: string[] = [];
  const skipped: Array<{ id: string; seq: number; reason: string }> = [];

  for (const row of existingRows) {
    const nextStatus = body.status !== undefined ? body.status : row.status;
    if (body.status !== undefined && !isValidStatus(row.kind, nextStatus)) {
      skipped.push({ id: row.id, seq: row.seq, reason: "invalid_status" });
      continue;
    }

    const nextPriority = body.priority !== undefined ? body.priority : row.priority;
    const nextModule = targetModule !== undefined ? targetModule : row.module_id;
    let nextAssignee = targetAssignee !== undefined ? targetAssignee : row.assignee_id;
    let nextResolution = row.resolution;

    // Enforce bug verification permissions & read-only lock while resolved.
    if (row.kind === "bug") {
      const verifierId = row.assignee_id ?? row.reporter_id;
      const canVerify = who.user === verifierId || isManager;

      if (nextStatus === "closed" && row.status !== "closed" && !canVerify) {
        skipped.push({ id: row.id, seq: row.seq, reason: "verify_forbidden" });
        continue;
      }
      if (row.status === "resolved") {
        const statusChanged = nextStatus !== "resolved";
        const touchesContent =
          nextPriority !== row.priority ||
          nextModule !== row.module_id ||
          addLabelIds.length > 0 ||
          removeLabelIds.length > 0;
        if (touchesContent || (statusChanged && !canVerify) || (!statusChanged && targetAssignee !== undefined && nextAssignee !== row.assignee_id && !isManager)) {
          skipped.push({ id: row.id, seq: row.seq, reason: "bug_resolved_locked" });
          continue;
        }
      }
      if (row.status !== "resolved" && nextStatus === "resolved") {
        if (!nextResolution) nextResolution = "fixed";
        if (targetAssignee === undefined && (await isProjectMemberOrAdmin(env, projectId, row.reporter_id))) {
          nextAssignee = row.reporter_id;
        }
      }
    }

    const changes: Record<string, [unknown, unknown]> = {};
    if (nextStatus !== row.status) changes.status = [row.status, nextStatus];
    if (nextPriority !== row.priority) changes.priority = [row.priority, nextPriority];
    if (nextModule !== row.module_id) changes.module_id = [row.module_id, nextModule];
    if (nextAssignee !== row.assignee_id) changes.assignee_id = [row.assignee_id, nextAssignee];
    if (nextResolution !== row.resolution) changes.resolution = [row.resolution, nextResolution];

    const touchSprint = row.kind !== "bug" && Boolean(addSprintId || removeSprintId);
    const touchLabels = addLabelIds.length > 0 || removeLabelIds.length > 0;
    if (Object.keys(changes).length === 0 && !touchSprint && !touchLabels) {
      updated.push(row.id);
      continue;
    }

    const closedAt = CLOSED_STATUSES.has(nextStatus) ? row.closed_at ?? t : null;
    let nextRemaining = row.remaining_hours;
    if (CLOSED_STATUSES.has(nextStatus) && !CLOSED_STATUSES.has(row.status)) {
      nextRemaining = 0;
    } else if (
      !CLOSED_STATUSES.has(nextStatus) &&
      CLOSED_STATUSES.has(row.status) &&
      row.estimate_hours !== null &&
      (row.remaining_hours === null || row.remaining_hours === 0)
    ) {
      nextRemaining = Math.round(Math.max(0, row.estimate_hours - Number(row.spent_hours ?? 0)) * 100) / 100;
    }
    stmts.push(
      env.DB.prepare(
        `UPDATE work_items
            SET status = ?, priority = ?, resolution = ?, module_id = ?, assignee_id = ?, remaining_hours = ?, updated_at = ?, closed_at = ?
          WHERE id = ?`,
      ).bind(nextStatus, nextPriority, nextResolution, nextModule, nextAssignee, nextRemaining, t, closedAt, row.id),
    );

    if (row.kind !== "bug") {
      if (addSprintId) {
        stmts.push(
          env.DB.prepare("INSERT OR IGNORE INTO work_item_sprints (item_id, sprint_id, created_at) VALUES (?, ?, ?)").bind(
            row.id,
            addSprintId,
            t,
          ),
        );
        if (!row.sprint_id) {
          stmts.push(env.DB.prepare("UPDATE work_items SET sprint_id = ? WHERE id = ?").bind(addSprintId, row.id));
        }
      }
      if (removeSprintId) {
        stmts.push(
          env.DB.prepare("DELETE FROM work_item_sprints WHERE item_id = ? AND sprint_id = ?").bind(row.id, removeSprintId),
        );
        if (row.sprint_id === removeSprintId) {
          stmts.push(
            env.DB.prepare(
              "UPDATE work_items SET sprint_id = (SELECT sprint_id FROM work_item_sprints WHERE item_id = ? LIMIT 1) WHERE id = ?",
            ).bind(row.id, row.id),
          );
        }
      }
    }

    for (const lblId of addLabelIds) {
      stmts.push(env.DB.prepare("INSERT OR IGNORE INTO work_item_labels (item_id, label_id) VALUES (?, ?)").bind(row.id, lblId));
    }
    for (const lblId of removeLabelIds) {
      stmts.push(env.DB.prepare("DELETE FROM work_item_labels WHERE item_id = ? AND label_id = ?").bind(row.id, lblId));
    }

    if (Object.keys(changes).length > 0) {
      const action =
        Object.keys(changes).length === 1 && changes.status
          ? "status"
          : Object.keys(changes).length === 1 && changes.assignee_id
            ? "assign"
            : "update";
      stmts.push(
        env.DB.prepare(
          "INSERT INTO activities (project_id, item_id, actor_id, action, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        ).bind(projectId, row.id, who.user, action, JSON.stringify(changes), t),
      );
    }

    // ponytail: emit in-app notifications in DB.batch and skip per-item outbound webhook fan-out to avoid Cloudflare subrequest caps on large batches
    const isBugVerify = row.kind === "bug" && row.status !== "resolved" && nextStatus === "resolved";
    const isBugReopen =
      row.kind === "bug" &&
      (row.status === "resolved" || row.status === "closed") &&
      (nextStatus === "active" || nextStatus === "in_progress");
    if (isBugVerify) {
      const verifier = nextAssignee ?? row.reporter_id;
      if (verifier && verifier !== who.user) {
        stmts.push(
          env.DB.prepare(
            "INSERT INTO notifications (user_id, project_id, item_id, actor_id, kind, snippet, read_at, created_at) VALUES (?, ?, ?, ?, 'bug_verify', '', NULL, ?)",
          ).bind(verifier, projectId, row.id, who.user, t),
        );
      }
    } else if (isBugReopen && nextAssignee && nextAssignee !== who.user) {
      stmts.push(
        env.DB.prepare(
          "INSERT INTO notifications (user_id, project_id, item_id, actor_id, kind, snippet, read_at, created_at) VALUES (?, ?, ?, ?, 'bug_reopen', '', NULL, ?)",
        ).bind(nextAssignee, projectId, row.id, who.user, t),
      );
    } else if (nextAssignee && nextAssignee !== row.assignee_id && nextAssignee !== who.user) {
      stmts.push(
        env.DB.prepare(
          "INSERT INTO notifications (user_id, project_id, item_id, actor_id, kind, snippet, read_at, created_at) VALUES (?, ?, ?, ?, 'assigned', '', NULL, ?)",
        ).bind(nextAssignee, projectId, row.id, who.user, t),
      );
    }

    updated.push(row.id);
  }

  if (stmts.length > 0) {
    // D1 batch executes atomically; chunk defensively for very large batches.
    for (let i = 0; i < stmts.length; i += 80) {
      await env.DB.batch(stmts.slice(i, i + 80));
    }
  }

  return json({ updated_count: updated.length, updated_ids: updated, skipped });
}

export async function deleteWorkItem(env: Env, who: Who, itemId: string): Promise<Response> {
  const existing = await env.DB.prepare("SELECT id, project_id, reporter_id FROM work_items WHERE id = ? AND deleted_at IS NULL")
    .bind(itemId)
    .first<{ id: string; project_id: string; reporter_id: string }>();
  if (!existing) fail("not_found", "工作项不存在");
  const { role } = await requireProjectAccess(env, existing.project_id, who, "member");
  if (role !== "owner" && existing.reporter_id !== who.user) {
    fail("forbidden", "仅项目负责人或系统管理员可执行此操作");
  }

  const t = now();
  await env.DB.prepare("UPDATE work_items SET deleted_at = ?, deleted_by = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL")
    .bind(t, who.user, t, itemId)
    .run();
  return json({ ok: true, trashed: true });
}

export async function createComment(
  req: Request,
  env: Env,
  who: Who,
  itemId: string,
  ctx?: ExecutionContext,
): Promise<Response> {
  const existing = await env.DB.prepare(
    `SELECT w.id, w.project_id, w.seq, w.kind, w.title, w.assignee_id, w.reporter_id,
            p.key AS project_key, p.name AS project_name
       FROM work_items w
       JOIN projects p ON p.id = w.project_id
      WHERE w.id = ? AND w.deleted_at IS NULL`,
  )
    .bind(itemId)
    .first<{
      id: string;
      project_id: string;
      seq: number;
      kind: ItemKind;
      title: string;
      assignee_id: string | null;
      reporter_id: string;
      project_key: string;
      project_name: string;
    }>();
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

  const snippet = text.slice(0, 120);
  const candidates: NotificationCandidate[] = [];
  const mentionedNames = extractMentionUsernames(text);
  const mentionedIds =
    mentionedNames.length > 0 ? await resolveMentionedUserIds(env, existing.project_id, mentionedNames) : [];
  for (const uid of mentionedIds) {
    candidates.push({ userId: uid, kind: "mention", snippet });
  }
  if (existing.assignee_id) {
    candidates.push({ userId: existing.assignee_id, kind: "comment", snippet });
  }
  if (existing.reporter_id) {
    candidates.push({ userId: existing.reporter_id, kind: "comment", snippet });
  }
  const hasExternalMention = mentionedIds.some((uid) => uid !== who.user);
  await emitItemNotifications(env, ctx, {
    projectId: existing.project_id,
    projectKey: existing.project_key,
    projectName: existing.project_name,
    itemId,
    itemSeq: existing.seq,
    itemKind: existing.kind,
    itemTitle: existing.title,
    origin: new URL(req.url).origin,
    actor: { id: who.user, username: who.username, display_name: who.display_name },
    candidates,
    webhookEvents: hasExternalMention ? ["mention", "comment"] : ["comment"],
    webhookSnippet: snippet,
  });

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
      WHERE c.id = ? AND c.deleted_at IS NULL AND w.deleted_at IS NULL`,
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

// ---------------------------------------------------------------------------
// Work Logs (actual spent hours & remaining hours snapshots)
// ---------------------------------------------------------------------------

export async function createWorkLog(req: Request, env: Env, who: Who, itemId: string): Promise<Response> {
  const existing = await env.DB.prepare(
    "SELECT id, project_id, status, estimate_hours, spent_hours, remaining_hours FROM work_items WHERE id = ? AND deleted_at IS NULL",
  )
    .bind(itemId)
    .first<{
      id: string;
      project_id: string;
      status: string;
      estimate_hours: number | null;
      spent_hours: number;
      remaining_hours: number | null;
    }>();
  if (!existing) fail("not_found", "工作项不存在");
  await requireProjectAccess(env, existing.project_id, who, "member");

  const body = await readJson<{
    work_date?: string;
    spent_hours?: number;
    remaining_hours?: number | null;
    note?: string;
  }>(req);

  const spent = Number(body.spent_hours);
  if (!Number.isFinite(spent) || spent <= 0 || spent > 1000) {
    fail("bad_request", "本次耗时必须大于 0（最多 1000 小时）");
  }
  const spentRounded = Math.round(spent * 100) / 100;

  const todayIso = new Date().toISOString().slice(0, 10);
  const workDate = body.work_date ? body.work_date.trim() : todayIso;
  if (!isIsoDate(workDate)) fail("bad_request", "日期格式需为 YYYY-MM-DD");

  let nextRemaining: number | null = existing.remaining_hours;
  if (body.remaining_hours !== undefined) {
    if (body.remaining_hours === null) {
      nextRemaining = null;
    } else {
      const rem = Number(body.remaining_hours);
      if (!Number.isFinite(rem) || rem < 0 || rem > 10000) fail("bad_request", "剩余工时必须为非负数字");
      nextRemaining = Math.round(rem * 100) / 100;
    }
  } else {
    const baseRem = existing.remaining_hours ?? existing.estimate_hours;
    if (baseRem !== null) {
      nextRemaining = CLOSED_STATUSES.has(existing.status)
        ? 0
        : Math.round(Math.max(0, Number(baseRem) - spentRounded) * 100) / 100;
    }
  }

  const note = (body.note ?? "").trim().slice(0, 500);
  const id = newId("wl_");
  const t = now();
  const nextTotalSpent = Math.round((Number(existing.spent_hours ?? 0) + spentRounded) * 100) / 100;

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO work_logs (id, project_id, item_id, user_id, work_date, spent_hours, remaining_hours, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, existing.project_id, itemId, who.user, workDate, spentRounded, nextRemaining, note, t),
    env.DB.prepare("UPDATE work_items SET spent_hours = ?, remaining_hours = ?, updated_at = ? WHERE id = ?").bind(
      nextTotalSpent,
      nextRemaining,
      t,
      itemId,
    ),
    env.DB.prepare(
      "INSERT INTO activities (project_id, item_id, actor_id, action, detail, created_at) VALUES (?, ?, ?, 'worklog', ?, ?)",
    ).bind(
      existing.project_id,
      itemId,
      who.user,
      JSON.stringify({ spent_hours: spentRounded, remaining_hours: nextRemaining, work_date: workDate }),
      t,
    ),
  ]);

  return json(
    {
      work_log: {
        id,
        item_id: itemId,
        user_id: who.user,
        user_username: who.username,
        user_name: who.display_name,
        work_date: workDate,
        spent_hours: spentRounded,
        remaining_hours: nextRemaining,
        note,
        created_at: t,
      },
      spent_hours: nextTotalSpent,
      remaining_hours: nextRemaining,
    },
    201,
  );
}

export async function deleteWorkLog(env: Env, who: Who, logId: string): Promise<Response> {
  const row = await env.DB.prepare(
    `SELECT l.id, l.project_id, l.item_id, l.user_id
       FROM work_logs l
       JOIN work_items w ON w.id = l.item_id
      WHERE l.id = ? AND w.deleted_at IS NULL`,
  )
    .bind(logId)
    .first<{ id: string; project_id: string; item_id: string; user_id: string }>();
  if (!row) fail("not_found", "工时记录不存在");

  const { role } = await requireProjectAccess(env, row.project_id, who, "member");
  if (row.user_id !== who.user && role !== "owner") {
    fail("forbidden", "无权删除该工时记录");
  }

  const t = now();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM work_logs WHERE id = ?").bind(logId),
    env.DB.prepare(
      `UPDATE work_items
          SET spent_hours = ROUND(COALESCE((SELECT SUM(spent_hours) FROM work_logs WHERE item_id = ?), 0), 2),
              updated_at = ?
        WHERE id = ?`,
    ).bind(row.item_id, t, row.item_id),
  ]);

  const item = await env.DB.prepare("SELECT spent_hours, remaining_hours FROM work_items WHERE id = ?")
    .bind(row.item_id)
    .first<{ spent_hours: number; remaining_hours: number | null }>();
  return json({
    ok: true,
    spent_hours: Number(item?.spent_hours ?? 0),
    remaining_hours: item?.remaining_hours ?? null,
  });
}
