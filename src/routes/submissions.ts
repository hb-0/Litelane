// Lightweight test submissions supporting stories, tasks, or mixed batches.
// Works seamlessly even when a project has zero test cases.

import type { Who } from "../auth";
import type { Env } from "../env";
import { fail, json, newId, now, readJson } from "../http";
import { emitItemNotifications, type NotificationCandidate } from "./notifications";
import { requireProjectAccess } from "./projects";

export type SubmissionStatus = "pending" | "testing" | "rejected" | "passed";
const SUBMISSION_STATUSES: readonly SubmissionStatus[] = ["pending", "testing", "rejected", "passed"];

function isSubmissionStatus(v: unknown): v is SubmissionStatus {
  return typeof v === "string" && (SUBMISSION_STATUSES as readonly string[]).includes(v);
}

const SUBMISSION_SELECT = `
  SELECT ts.*,
         p.key AS project_key,
         p.name AS project_name,
         s.name AS sprint_name,
         u1.username AS submitter_username,
         u1.display_name AS submitter_name,
         u2.username AS assignee_username,
         u2.display_name AS assignee_name,
         COALESCE(
           (SELECT json_group_array(json_object(
                     'id', w.id, 'seq', w.seq, 'kind', w.kind, 'title', w.title,
                     'status', w.status, 'parent_id', w.parent_id, 'module_id', w.module_id
                   ))
              FROM test_submission_items tsi
              JOIN work_items w ON w.id = tsi.item_id
             WHERE tsi.submission_id = ts.id AND w.deleted_at IS NULL),
           '[]'
         ) AS items_json
    FROM test_submissions ts
    JOIN projects p ON p.id = ts.project_id
    LEFT JOIN sprints s ON s.id = ts.sprint_id AND s.deleted_at IS NULL
    JOIN users u1 ON u1.id = ts.submitter_id
    LEFT JOIN users u2 ON u2.id = ts.assignee_id
`;

function hydrateSubmission<T extends Record<string, any>>(row: T): T {
  let items: Array<{
    id: string;
    seq: number;
    kind: "story" | "task";
    title: string;
    status: string;
    parent_id: string | null;
    module_id: string | null;
  }> = [];
  if (typeof row.items_json === "string" && row.items_json) {
    try {
      const parsed = JSON.parse(row.items_json);
      if (Array.isArray(parsed)) {
        items = parsed.sort((a, b) => Number(a.seq) - Number(b.seq));
      }
    } catch {}
  }
  const copy: Record<string, unknown> = { ...row };
  delete copy.items_json;
  copy.items = items;
  return copy as T;
}

export async function listTestSubmissions(req: Request, env: Env, who: Who, projectId: string): Promise<Response> {
  await requireProjectAccess(env, projectId, who, "viewer");
  const url = new URL(req.url);
  const status = url.searchParams.get("status");
  const sprintId = url.searchParams.get("sprint_id");

  const where: string[] = ["ts.project_id = ?", "ts.deleted_at IS NULL"];
  const args: unknown[] = [projectId];
  if (status && isSubmissionStatus(status)) {
    where.push("ts.status = ?");
    args.push(status);
  }
  if (sprintId) {
    where.push("ts.sprint_id = ?");
    args.push(sprintId);
  }

  const res = await env.DB.prepare(
    `${SUBMISSION_SELECT} WHERE ${where.join(" AND ")} ORDER BY ts.created_at DESC LIMIT 200`,
  )
    .bind(...args)
    .all<Record<string, any>>();

  return json({ submissions: res.results.map(hydrateSubmission) });
}

export async function getTestSubmission(env: Env, who: Who, submissionId: string): Promise<Response> {
  const row = await env.DB.prepare(`${SUBMISSION_SELECT} WHERE ts.id = ? AND ts.deleted_at IS NULL`).bind(submissionId).first<Record<string, any>>();
  if (!row) fail("not_found", "提测单不存在");
  await requireProjectAccess(env, String(row.project_id), who, "viewer");

  const sub = hydrateSubmission(row);
  const items = (sub.items ?? []) as Array<{ id: string; kind: "story" | "task"; parent_id: string | null }>;
  const storyIds = Array.from(
    new Set(
      items
        .map((it) => (it.kind === "story" ? it.id : it.parent_id))
        .filter((id): id is string => Boolean(id)),
    ),
  );
  const itemIds = items.map((it) => it.id);

  let cases: any[] = [];
  if (storyIds.length > 0) {
    const ph = storyIds.map(() => "?").join(", ");
    const cRes = await env.DB.prepare(
      `SELECT tc.id, tc.seq, tc.title, tc.priority, tc.story_id, tc.module_id,
              tc.precondition, tc.steps, tc.expected,
              pm.name AS module_name,
              (SELECT COUNT(*) FROM work_items w WHERE w.case_id = tc.id AND w.kind = 'bug' AND w.status != 'closed' AND w.deleted_at IS NULL) AS open_bug_count
         FROM test_cases tc
         LEFT JOIN project_modules pm ON pm.id = tc.module_id
        WHERE tc.project_id = ? AND tc.deleted_at IS NULL AND tc.story_id IN (${ph})
        ORDER BY tc.priority ASC, tc.seq ASC`,
    )
      .bind(sub.project_id, ...storyIds)
      .all();
    cases = cRes.results;
  }

  let bugs: any[] = [];
  if (itemIds.length > 0) {
    const ph = itemIds.map(() => "?").join(", ");
    const bRes = await env.DB.prepare(
      `SELECT w.id, w.seq, w.title, w.status, w.priority, w.severity, w.parent_id, p.key AS project_key
         FROM work_items w
         JOIN projects p ON p.id = w.project_id
        WHERE w.project_id = ? AND w.kind = 'bug' AND w.deleted_at IS NULL AND w.parent_id IN (${ph})
        ORDER BY w.seq DESC`,
    )
      .bind(sub.project_id, ...itemIds)
      .all();
    bugs = bRes.results;
  }

  return json({ submission: sub, cases, bugs });
}

export async function createTestSubmission(
  req: Request,
  env: Env,
  who: Who,
  projectId: string,
  ctx?: ExecutionContext,
): Promise<Response> {
  const { project } = await requireProjectAccess(env, projectId, who, "member");
  const body = await readJson<{
    title?: string;
    sprint_id?: string | null;
    env_version?: string;
    notes?: string;
    assignee_id?: string | null;
    item_ids?: unknown;
  }>(req);

  const title = (body.title ?? "").trim();
  if (!title || title.length > 120) fail("bad_request", "提测标题不能为空（最多 120 字）");

  if (!Array.isArray(body.item_ids) || body.item_ids.length === 0) {
    fail("bad_request", "请至少选择一个需求或任务进行提测");
  }
  const itemIds = Array.from(
    new Set(body.item_ids.filter((v): v is string => typeof v === "string" && v.trim().length > 0).map((s) => s.trim())),
  ).slice(0, 50);
  if (itemIds.length === 0) fail("bad_request", "请至少选择一个需求或任务进行提测");

  const ph = itemIds.map(() => "?").join(", ");
  const validItems = (
    await env.DB.prepare(
      `SELECT id, seq, kind, title FROM work_items WHERE project_id = ? AND kind IN ('story', 'task') AND deleted_at IS NULL AND id IN (${ph})`,
    )
      .bind(projectId, ...itemIds)
      .all<{ id: string; seq: number; kind: "story" | "task"; title: string }>()
  ).results;
  if (validItems.length === 0) {
    fail("bad_request", "所选需求或任务不存在");
  }

  const sprintId = body.sprint_id ? body.sprint_id.trim() : null;
  if (sprintId) {
    const sp = await env.DB.prepare("SELECT id FROM sprints WHERE id = ? AND project_id = ? AND deleted_at IS NULL")
      .bind(sprintId, projectId)
      .first();
    if (!sp) fail("bad_request", "所属迭代不存在或不属于当前项目");
  }

  const assigneeId = body.assignee_id ? body.assignee_id.trim() : null;
  let assigneeName: string | null = null;
  if (assigneeId) {
    const member = await env.DB.prepare(
      `SELECT u.id, u.display_name, u.username, u.role, pm.user_id AS member_id
         FROM users u
         LEFT JOIN project_members pm ON pm.project_id = ? AND pm.user_id = u.id
        WHERE u.id = ? AND u.disabled_at IS NULL`,
    )
      .bind(projectId, assigneeId)
      .first<{ id: string; display_name: string; username: string; role: string; member_id: string | null }>();
    if (!member || (member.role !== "admin" && !member.member_id)) {
      fail("bad_request", "测试负责人不是该项目成员");
    }
    assigneeName = member.display_name || member.username;
  }

  const envVersion = (body.env_version ?? "").trim().slice(0, 120);
  const notes = (body.notes ?? "").slice(0, 10_000);
  const t = now();
  const id = newId("ts_");

  const seqRow = await env.DB.prepare(
    "UPDATE projects SET submission_seq = submission_seq + 1, updated_at = ? WHERE id = ? RETURNING submission_seq",
  )
    .bind(t, projectId)
    .first<{ submission_seq: number }>();
  if (!seqRow) fail("not_found", "项目不存在");

  const stmts: D1PreparedStatement[] = [
    env.DB.prepare(
      `INSERT INTO test_submissions (
         id, project_id, seq, sprint_id, title, env_version, notes, status,
         submitter_id, assignee_id, reject_reason, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, '', ?, ?)`,
    ).bind(id, projectId, seqRow.submission_seq, sprintId, title, envVersion, notes, who.user, assigneeId, t, t),
    ...validItems.map((it) =>
      env.DB.prepare("INSERT OR IGNORE INTO test_submission_items (submission_id, item_id) VALUES (?, ?)").bind(
        id,
        it.id,
      ),
    ),
  ];
  await env.DB.batch(stmts);

  // Notify assignee via in-app notification + chat webhook (native @mention)
  const firstItem = validItems[0];
  const snippetParts = [`[TR-${seqRow.submission_seq}] ${title}`];
  if (envVersion) snippetParts.push(envVersion);
  snippetParts.push(`(${validItems.length} 项)`);
  const candidates: NotificationCandidate[] = [];
  if (assigneeId) {
    candidates.push({ userId: assigneeId, kind: "test_submit", snippet: snippetParts.join(" · ") });
  }
  await emitItemNotifications(env, ctx, {
    projectId,
    projectKey: project.key,
    projectName: project.name,
    itemId: firstItem.id,
    itemSeq: firstItem.seq,
    itemKind: firstItem.kind,
    itemTitle: `[TR-${seqRow.submission_seq}] ${title}`,
    origin: new URL(req.url).origin,
    actor: { id: who.user, username: who.username, display_name: who.display_name },
    candidates,
    webhookEvents: ["test_submit"],
    webhookSnippet: snippetParts.join(" · "),
    assigneeName,
  });

  const created = hydrateSubmission(
    (await env.DB.prepare(`${SUBMISSION_SELECT} WHERE ts.id = ?`).bind(id).first<Record<string, any>>())!,
  );
  return json({ submission: created }, 201);
}

export async function updateTestSubmission(
  req: Request,
  env: Env,
  who: Who,
  submissionId: string,
  ctx?: ExecutionContext,
): Promise<Response> {
  const existing = await env.DB.prepare(`${SUBMISSION_SELECT} WHERE ts.id = ? AND ts.deleted_at IS NULL`)
    .bind(submissionId)
    .first<Record<string, any>>();
  if (!existing) fail("not_found", "提测单不存在");
  await requireProjectAccess(env, String(existing.project_id), who, "member");

  const body = await readJson<{
    status?: string;
    reject_reason?: string;
    env_version?: string;
    notes?: string;
    sync_cases?: boolean;
  }>(req);

  const nextStatus: SubmissionStatus =
    body.status !== undefined
      ? isSubmissionStatus(body.status)
        ? body.status
        : fail("bad_request", "无效的提测单状态")
      : (existing.status as SubmissionStatus);

  const rejectReason =
    body.reject_reason !== undefined
      ? body.reject_reason.trim().slice(0, 500)
      : nextStatus === "rejected"
        ? String(existing.reject_reason ?? "")
        : "";
  const envVersion = body.env_version !== undefined ? body.env_version.trim().slice(0, 120) : String(existing.env_version ?? "");
  const notes = body.notes !== undefined ? body.notes.slice(0, 10_000) : String(existing.notes ?? "");
  const t = now();

  await env.DB.prepare(
    `UPDATE test_submissions
        SET status = ?, reject_reason = ?, env_version = ?, notes = ?, updated_at = ?
      WHERE id = ?`,
  )
    .bind(nextStatus, rejectReason, envVersion, notes, t, submissionId)
    .run();

  // Optionally sync linked story/parent-story test cases into the submission's sprint when accepting for test.
  let syncedCases = 0;
  const sub = hydrateSubmission(existing);
  const items = (sub.items ?? []) as Array<{ id: string; seq: number; kind: "story" | "task"; parent_id: string | null }>;
  if (body.sync_cases && nextStatus === "testing" && existing.sprint_id) {
    const storyIds = Array.from(
      new Set(
        items
          .map((it) => (it.kind === "story" ? it.id : it.parent_id))
          .filter((id): id is string => Boolean(id)),
      ),
    );
    if (storyIds.length > 0) {
      const ph = storyIds.map(() => "?").join(", ");
      const syncRes = await env.DB.prepare(
        `INSERT OR IGNORE INTO test_runs (sprint_id, case_id, status, note)
         SELECT ?, tc.id, 'untested', ''
           FROM test_cases tc
          WHERE tc.project_id = ? AND tc.deleted_at IS NULL AND tc.story_id IN (${ph})`,
      )
        .bind(existing.sprint_id, existing.project_id, ...storyIds)
        .run();
      syncedCases = Number(syncRes.meta?.changes ?? 0);
    }
  }

  // Notify submitter on reject or pass
  if (items.length > 0 && existing.status !== nextStatus && (nextStatus === "rejected" || nextStatus === "passed")) {
    const event = nextStatus === "rejected" ? "test_reject" : "test_pass";
    const snippet =
      nextStatus === "rejected" && rejectReason
        ? `[TR-${existing.seq}] ${rejectReason}`
        : `[TR-${existing.seq}] ${existing.title}`;
    await emitItemNotifications(env, ctx, {
      projectId: String(existing.project_id),
      projectKey: String(existing.project_key),
      projectName: String(existing.project_name),
      itemId: items[0].id,
      itemSeq: items[0].seq,
      itemKind: items[0].kind,
      itemTitle: `[TR-${existing.seq}] ${existing.title}`,
      origin: new URL(req.url).origin,
      actor: { id: who.user, username: who.username, display_name: who.display_name },
      candidates: [{ userId: String(existing.submitter_id), kind: event, snippet }],
      webhookEvents: [event],
      webhookSnippet: snippet,
    });
  }

  const updated = hydrateSubmission(
    (await env.DB.prepare(`${SUBMISSION_SELECT} WHERE ts.id = ?`).bind(submissionId).first<Record<string, any>>())!,
  );
  return json({ submission: updated, synced_cases: syncedCases });
}

export async function deleteTestSubmission(env: Env, who: Who, submissionId: string): Promise<Response> {
  const existing = await env.DB.prepare("SELECT project_id, submitter_id FROM test_submissions WHERE id = ? AND deleted_at IS NULL")
    .bind(submissionId)
    .first<{ project_id: string; submitter_id: string }>();
  if (!existing) fail("not_found", "提测单不存在");
  const { role } = await requireProjectAccess(env, existing.project_id, who, "member");
  if (role !== "owner" && existing.submitter_id !== who.user) {
    fail("forbidden", "仅项目负责人或系统管理员可执行此操作");
  }

  const t = now();
  await env.DB.prepare("UPDATE test_submissions SET deleted_at = ?, deleted_by = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL")
    .bind(t, who.user, t, submissionId)
    .run();
  return json({ ok: true, trashed: true });
}
