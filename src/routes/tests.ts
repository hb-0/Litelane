// Lightweight test cases library, story acceptance links, and sprint test runs.

import type { Who } from "../auth";
import { isPriority } from "../domain";
import type { Env } from "../env";
import { fail, json, newId, now, readJson } from "../http";
import { requireProjectAccess } from "./projects";

export type TestRunStatus = "untested" | "passed" | "failed" | "blocked" | "skipped";
const TEST_RUN_STATUSES: readonly TestRunStatus[] = ["untested", "passed", "failed", "blocked", "skipped"];

function isTestRunStatus(v: unknown): v is TestRunStatus {
  return typeof v === "string" && (TEST_RUN_STATUSES as readonly string[]).includes(v);
}

const CASE_SELECT = `
  SELECT tc.*,
         p.key AS project_key,
         pm.name AS module_name,
         st.seq AS story_seq,
         st.title AS story_title,
         st.status AS story_status,
         u1.display_name AS created_by_name,
         u1.username AS created_by_username,
         u2.display_name AS updated_by_name,
         u2.username AS updated_by_username,
         (SELECT COUNT(*) FROM work_items w WHERE w.case_id = tc.id AND w.kind = 'bug' AND w.deleted_at IS NULL) AS bug_count,
         (SELECT COUNT(*) FROM work_items w WHERE w.case_id = tc.id AND w.kind = 'bug' AND w.status != 'closed' AND w.deleted_at IS NULL) AS open_bug_count
    FROM test_cases tc
    JOIN projects p ON p.id = tc.project_id
    LEFT JOIN project_modules pm ON pm.id = tc.module_id
    LEFT JOIN work_items st ON st.id = tc.story_id AND st.deleted_at IS NULL
    JOIN users u1 ON u1.id = tc.created_by
    JOIN users u2 ON u2.id = tc.updated_by
`;

async function verifyCaseRefs(
  env: Env,
  projectId: string,
  moduleId: string | null,
  storyId: string | null,
): Promise<void> {
  if (moduleId) {
    const mod = await env.DB.prepare("SELECT id FROM project_modules WHERE id = ? AND project_id = ?")
      .bind(moduleId, projectId)
      .first<{ id: string }>();
    if (!mod) fail("bad_request", "所属模块不存在或不属于当前项目");
  }
  if (storyId) {
    const st = await env.DB.prepare("SELECT id, kind FROM work_items WHERE id = ? AND project_id = ? AND deleted_at IS NULL")
      .bind(storyId, projectId)
      .first<{ id: string; kind: string }>();
    if (!st || st.kind !== "story") fail("bad_request", "关联的需求不存在或不属于当前项目");
  }
}

export async function listTestCases(req: Request, env: Env, who: Who, projectId: string): Promise<Response> {
  await requireProjectAccess(env, projectId, who, "viewer");
  const url = new URL(req.url);
  const moduleId = url.searchParams.get("module_id");
  const storyId = url.searchParams.get("story_id");
  const priority = url.searchParams.get("priority");
  const q = url.searchParams.get("q")?.trim() ?? "";

  const where: string[] = ["tc.project_id = ?", "tc.deleted_at IS NULL"];
  const args: unknown[] = [projectId];

  if (moduleId) {
    if (moduleId === "none") {
      where.push("tc.module_id IS NULL");
    } else {
      where.push("tc.module_id = ?");
      args.push(moduleId);
    }
  }
  if (storyId) {
    if (storyId === "none") {
      where.push("tc.story_id IS NULL");
    } else {
      where.push("tc.story_id = ?");
      args.push(storyId);
    }
  }
  if (priority && isPriority(priority)) {
    where.push("tc.priority = ?");
    args.push(priority);
  }
  if (q) {
    const seqMatch = q.match(/^(?:TC-|#)?(\d+)$/i);
    if (seqMatch) {
      where.push("(tc.seq = ? OR tc.title LIKE ?)");
      args.push(Number(seqMatch[1]), `%${q}%`);
    } else {
      where.push("(tc.title LIKE ? OR tc.steps LIKE ? OR tc.expected LIKE ?)");
      args.push(`%${q}%`, `%${q}%`, `%${q}%`);
    }
  }

  const res = await env.DB.prepare(
    `${CASE_SELECT} WHERE ${where.join(" AND ")} ORDER BY tc.priority ASC, tc.seq DESC LIMIT 500`,
  )
    .bind(...args)
    .all();

  return json({ test_cases: res.results });
}

export async function createTestCase(req: Request, env: Env, who: Who, projectId: string): Promise<Response> {
  await requireProjectAccess(env, projectId, who, "member");
  const body = await readJson<{
    title?: string;
    module_id?: string | null;
    story_id?: string | null;
    precondition?: string;
    steps?: string;
    expected?: string;
    priority?: string;
  }>(req);

  const title = (body.title ?? "").trim();
  if (!title || title.length > 200) fail("bad_request", "用例标题不能为空（最多 200 字）");

  const priority = body.priority ?? "p2";
  if (!isPriority(priority)) fail("bad_request", "无效的优先级");

  const moduleId = body.module_id ? body.module_id.trim() : null;
  const storyId = body.story_id ? body.story_id.trim() : null;
  await verifyCaseRefs(env, projectId, moduleId, storyId);

  const precondition = (body.precondition ?? "").slice(0, 10_000);
  const steps = (body.steps ?? "").slice(0, 20_000);
  const expected = (body.expected ?? "").slice(0, 20_000);
  const t = now();
  const id = newId("tc_");

  const seqRow = await env.DB.prepare(
    "UPDATE projects SET case_seq = case_seq + 1, updated_at = ? WHERE id = ? RETURNING case_seq",
  )
    .bind(t, projectId)
    .first<{ case_seq: number }>();
  if (!seqRow) fail("not_found", "项目不存在");

  await env.DB.prepare(
    `INSERT INTO test_cases (
       id, project_id, seq, module_id, story_id, title, precondition, steps, expected, priority,
       created_by, updated_by, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, projectId, seqRow.case_seq, moduleId, storyId, title, precondition, steps, expected, priority, who.user, who.user, t, t)
    .run();

  const created = await env.DB.prepare(`${CASE_SELECT} WHERE tc.id = ?`).bind(id).first();
  return json({ test_case: created }, 201);
}

export async function getTestCase(env: Env, who: Who, caseId: string): Promise<Response> {
  const row = await env.DB.prepare(`${CASE_SELECT} WHERE tc.id = ? AND tc.deleted_at IS NULL`).bind(caseId).first<Record<string, unknown>>();
  if (!row) fail("not_found", "测试用例不存在");
  await requireProjectAccess(env, String(row.project_id), who, "viewer");

  const bugsRes = await env.DB.prepare(
    `SELECT w.id, w.seq, w.title, w.status, w.priority, w.severity, p.key AS project_key
       FROM work_items w
       JOIN projects p ON p.id = w.project_id
      WHERE w.case_id = ? AND w.kind = 'bug' AND w.deleted_at IS NULL
      ORDER BY w.seq DESC`,
  )
    .bind(caseId)
    .all();

  return json({ test_case: row, bugs: bugsRes.results });
}

export async function updateTestCase(req: Request, env: Env, who: Who, caseId: string): Promise<Response> {
  const existing = await env.DB.prepare("SELECT * FROM test_cases WHERE id = ? AND deleted_at IS NULL").bind(caseId).first<Record<string, any>>();
  if (!existing) fail("not_found", "测试用例不存在");
  await requireProjectAccess(env, existing.project_id, who, "member");

  const body = await readJson<{
    title?: string;
    module_id?: string | null;
    story_id?: string | null;
    precondition?: string;
    steps?: string;
    expected?: string;
    priority?: string;
  }>(req);

  const title = body.title !== undefined ? body.title.trim() : existing.title;
  if (!title || title.length > 200) fail("bad_request", "用例标题不能为空（最多 200 字）");

  const priority = body.priority !== undefined ? body.priority : existing.priority;
  if (!isPriority(priority)) fail("bad_request", "无效的优先级");

  const moduleId = body.module_id !== undefined ? (body.module_id ? body.module_id.trim() : null) : existing.module_id;
  const storyId = body.story_id !== undefined ? (body.story_id ? body.story_id.trim() : null) : existing.story_id;
  await verifyCaseRefs(env, existing.project_id, moduleId, storyId);

  const precondition = body.precondition !== undefined ? body.precondition.slice(0, 10_000) : existing.precondition;
  const steps = body.steps !== undefined ? body.steps.slice(0, 20_000) : existing.steps;
  const expected = body.expected !== undefined ? body.expected.slice(0, 20_000) : existing.expected;
  const t = now();

  await env.DB.prepare(
    `UPDATE test_cases
        SET title = ?, module_id = ?, story_id = ?, precondition = ?, steps = ?, expected = ?, priority = ?,
            updated_by = ?, updated_at = ?
      WHERE id = ?`,
  )
    .bind(title, moduleId, storyId, precondition, steps, expected, priority, who.user, t, caseId)
    .run();

  const updated = await env.DB.prepare(`${CASE_SELECT} WHERE tc.id = ?`).bind(caseId).first();
  return json({ test_case: updated });
}

export async function duplicateTestCase(env: Env, who: Who, caseId: string): Promise<Response> {
  const existing = await env.DB.prepare("SELECT * FROM test_cases WHERE id = ? AND deleted_at IS NULL").bind(caseId).first<Record<string, any>>();
  if (!existing) fail("not_found", "测试用例不存在");
  await requireProjectAccess(env, existing.project_id, who, "member");

  const t = now();
  const id = newId("tc_");
  const seqRow = await env.DB.prepare(
    "UPDATE projects SET case_seq = case_seq + 1, updated_at = ? WHERE id = ? RETURNING case_seq",
  )
    .bind(t, existing.project_id)
    .first<{ case_seq: number }>();
  if (!seqRow) fail("not_found", "项目不存在");

  const title = `${String(existing.title).slice(0, 194)} (copy)`;
  await env.DB.prepare(
    `INSERT INTO test_cases (
       id, project_id, seq, module_id, story_id, title, precondition, steps, expected, priority,
       created_by, updated_by, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      existing.project_id,
      seqRow.case_seq,
      existing.module_id,
      existing.story_id,
      title,
      existing.precondition,
      existing.steps,
      existing.expected,
      existing.priority,
      who.user,
      who.user,
      t,
      t,
    )
    .run();

  const created = await env.DB.prepare(`${CASE_SELECT} WHERE tc.id = ?`).bind(id).first();
  return json({ test_case: created }, 201);
}

export async function deleteTestCase(env: Env, who: Who, caseId: string): Promise<Response> {
  const existing = await env.DB.prepare("SELECT project_id, created_by FROM test_cases WHERE id = ? AND deleted_at IS NULL")
    .bind(caseId)
    .first<{ project_id: string; created_by: string }>();
  if (!existing) fail("not_found", "测试用例不存在");
  const { role } = await requireProjectAccess(env, existing.project_id, who, "member");
  if (role !== "owner" && existing.created_by !== who.user) {
    fail("forbidden", "仅项目负责人或系统管理员可执行此操作");
  }

  const t = now();
  await env.DB.prepare("UPDATE test_cases SET deleted_at = ?, deleted_by = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL")
    .bind(t, who.user, t, caseId)
    .run();
  return json({ ok: true, trashed: true });
}

// ---------------------------------------------------------------------------
// Sprint Test Runs
// ---------------------------------------------------------------------------

export async function listSprintTestRuns(env: Env, who: Who, sprintId: string): Promise<Response> {
  const sprint = await env.DB.prepare("SELECT id, project_id, name, status FROM sprints WHERE id = ? AND deleted_at IS NULL")
    .bind(sprintId)
    .first<{ id: string; project_id: string; name: string; status: string }>();
  if (!sprint) fail("not_found", "迭代不存在");
  await requireProjectAccess(env, sprint.project_id, who, "viewer");

  const rows = (
    await env.DB.prepare(
      `SELECT tr.sprint_id, tr.case_id, tr.status AS run_status, tr.executed_by, tr.executed_at, tr.note,
              u.display_name AS executed_by_name, u.username AS executed_by_username,
              tc.seq, tc.title, tc.precondition, tc.steps, tc.expected, tc.priority,
              tc.module_id, pm.name AS module_name,
              tc.story_id, st.seq AS story_seq, st.title AS story_title,
              p.key AS project_key,
              (SELECT COUNT(*) FROM work_items w WHERE w.case_id = tc.id AND w.kind = 'bug' AND w.deleted_at IS NULL) AS bug_count,
              (SELECT COUNT(*) FROM work_items w WHERE w.case_id = tc.id AND w.kind = 'bug' AND w.status != 'closed' AND w.deleted_at IS NULL) AS open_bug_count
         FROM test_runs tr
         JOIN test_cases tc ON tc.id = tr.case_id
         JOIN projects p ON p.id = tc.project_id
         LEFT JOIN project_modules pm ON pm.id = tc.module_id
         LEFT JOIN work_items st ON st.id = tc.story_id AND st.deleted_at IS NULL
         LEFT JOIN users u ON u.id = tr.executed_by
        WHERE tr.sprint_id = ? AND tc.deleted_at IS NULL
        ORDER BY CASE tr.status WHEN 'failed' THEN 0 WHEN 'blocked' THEN 1 WHEN 'untested' THEN 2 WHEN 'passed' THEN 3 ELSE 4 END,
                 tc.priority ASC, tc.seq ASC`,
    )
      .bind(sprintId)
      .all<Record<string, any>>()
  ).results;

  const counts = { total: rows.length, untested: 0, passed: 0, failed: 0, blocked: 0, skipped: 0 };
  for (const r of rows) {
    const s = String(r.run_status) as TestRunStatus;
    if (s in counts) counts[s]++;
  }
  const executed = counts.passed + counts.failed + counts.blocked;
  const passRate = executed > 0 ? Math.round((counts.passed / executed) * 100) : 0;

  return json({
    sprint_id: sprint.id,
    sprint_name: sprint.name,
    summary: { ...counts, pass_rate: passRate },
    runs: rows,
  });
}

export async function syncSprintTestRuns(env: Env, who: Who, sprintId: string): Promise<Response> {
  const sprint = await env.DB.prepare("SELECT id, project_id FROM sprints WHERE id = ? AND deleted_at IS NULL")
    .bind(sprintId)
    .first<{ id: string; project_id: string }>();
  if (!sprint) fail("not_found", "迭代不存在");
  await requireProjectAccess(env, sprint.project_id, who, "member");

  const result = await env.DB.prepare(
    `INSERT OR IGNORE INTO test_runs (sprint_id, case_id, status, note)
     SELECT ?, tc.id, 'untested', ''
       FROM test_cases tc
      WHERE tc.project_id = ? AND tc.deleted_at IS NULL
        AND tc.story_id IN (
          SELECT ws.item_id
            FROM work_item_sprints ws
            JOIN work_items w ON w.id = ws.item_id
           WHERE ws.sprint_id = ? AND w.kind = 'story' AND w.deleted_at IS NULL
        )`,
  )
    .bind(sprintId, sprint.project_id, sprintId)
    .run();

  return json({ added: Number(result.meta?.changes ?? 0) });
}

export async function addSprintTestRuns(req: Request, env: Env, who: Who, sprintId: string): Promise<Response> {
  const sprint = await env.DB.prepare("SELECT id, project_id FROM sprints WHERE id = ? AND deleted_at IS NULL")
    .bind(sprintId)
    .first<{ id: string; project_id: string }>();
  if (!sprint) fail("not_found", "迭代不存在");
  await requireProjectAccess(env, sprint.project_id, who, "member");

  const body = await readJson<{ case_ids?: unknown }>(req);
  if (!Array.isArray(body.case_ids) || body.case_ids.length === 0) {
    fail("bad_request", "请先选择要加入测试的用例");
  }
  const caseIds = Array.from(
    new Set(body.case_ids.filter((v): v is string => typeof v === "string" && v.trim().length > 0).map((s) => s.trim())),
  ).slice(0, 200);
  if (caseIds.length === 0) fail("bad_request", "请先选择要加入测试的用例");

  const ph = caseIds.map(() => "?").join(", ");
  const validRows = (
    await env.DB.prepare(`SELECT id FROM test_cases WHERE project_id = ? AND deleted_at IS NULL AND id IN (${ph})`)
      .bind(sprint.project_id, ...caseIds)
      .all<{ id: string }>()
  ).results;

  if (validRows.length === 0) fail("bad_request", "测试用例不存在");

  await env.DB.batch(
    validRows.map((r) =>
      env.DB.prepare("INSERT OR IGNORE INTO test_runs (sprint_id, case_id, status, note) VALUES (?, ?, 'untested', '')").bind(
        sprintId,
        r.id,
      ),
    ),
  );
  return json({ added: validRows.length });
}

export async function updateSprintTestRun(
  req: Request,
  env: Env,
  who: Who,
  sprintId: string,
  caseId: string,
): Promise<Response> {
  const sprint = await env.DB.prepare("SELECT id, project_id FROM sprints WHERE id = ? AND deleted_at IS NULL")
    .bind(sprintId)
    .first<{ id: string; project_id: string }>();
  if (!sprint) fail("not_found", "迭代不存在");
  await requireProjectAccess(env, sprint.project_id, who, "member");

  const body = await readJson<{ status?: string; note?: string }>(req);
  if (!isTestRunStatus(body.status)) {
    fail("bad_request", "无效的测试执行状态");
  }
  const note = body.note !== undefined ? body.note.trim().slice(0, 1000) : undefined;
  const existing = await env.DB.prepare("SELECT note FROM test_runs WHERE sprint_id = ? AND case_id = ?")
    .bind(sprintId, caseId)
    .first<{ note: string }>();
  if (!existing) fail("not_found", "测试执行记录不存在");

  const t = now();
  const nextNote = note !== undefined ? note : existing.note;
  await env.DB.prepare(
    `UPDATE test_runs
        SET status = ?, note = ?, executed_by = ?, executed_at = ?
      WHERE sprint_id = ? AND case_id = ?`,
  )
    .bind(body.status, nextNote, body.status === "untested" ? null : who.user, body.status === "untested" ? null : t, sprintId, caseId)
    .run();

  return json({
    ok: true,
    sprint_id: sprintId,
    case_id: caseId,
    status: body.status,
    note: nextNote,
    executed_by: body.status === "untested" ? null : who.user,
    executed_at: body.status === "untested" ? null : t,
  });
}

export async function removeSprintTestRun(env: Env, who: Who, sprintId: string, caseId: string): Promise<Response> {
  const sprint = await env.DB.prepare("SELECT id, project_id FROM sprints WHERE id = ? AND deleted_at IS NULL")
    .bind(sprintId)
    .first<{ id: string; project_id: string }>();
  if (!sprint) fail("not_found", "迭代不存在");
  await requireProjectAccess(env, sprint.project_id, who, "member");

  await env.DB.prepare("DELETE FROM test_runs WHERE sprint_id = ? AND case_id = ?").bind(sprintId, caseId).run();
  return json({ ok: true });
}
