import { env, SELF } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { purgeExpiredTrash } from "../src/routes/trash";
import {
  buildWebhookRequest,
  detectWebhookProvider,
  extractMentionUsernames,
  validateWebhookUrl,
} from "../src/routes/notifications";

async function api(
  path: string,
  opts: { method?: string; token?: string; body?: unknown; lang?: "zh" | "en"; form?: FormData } = {},
) {
  const headers: Record<string, string> = {};
  if (opts.token) headers["Authorization"] = `Bearer ${opts.token}`;
  if (opts.lang) headers["Cookie"] = `litelane_lang=${opts.lang}`;
  let body: BodyInit | undefined;
  if (opts.form) {
    body = opts.form;
  } else if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.body);
  }
  const resp = await SELF.fetch(`https://litelane.test${path}`, {
    method: opts.method ?? "GET",
    headers,
    body,
  });
  const text = await resp.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: resp.status, json, text, resp };
}

describe("Litelane full workflow (R2 mode)", () => {
  it("runs auth, projects, sprints, stories/tasks/bugs, kanban, comments, attachments & i18n", async () => {
    // 0. SPA root served via Static Assets
    const home = await SELF.fetch("https://litelane.test/");
    expect(home.status).toBe(200);
    expect(await home.text()).toContain('<div id="root"></div>');

    // 1. Initial status
    const st0 = await api("/api/status");
    expect(st0.status).toBe(200);
    expect(st0.json.initialized).toBe(false);
    expect(st0.json.storage_backend).toBe("r2");

    // 2. First user becomes admin
    const reg = await api("/api/auth/register", {
      method: "POST",
      body: { username: "alice", password: "password123", display_name: "Alice" },
    });
    expect(reg.status).toBe(201);
    expect(reg.json.user.role).toBe("admin");
    const adminId = reg.json.user.id as string;
    const adminToken = reg.json.token as string;

    // 3. Second public signup rejected in closed mode, with bilingual errors
    const reg2Zh = await api("/api/auth/register", {
      method: "POST",
      lang: "zh",
      body: { username: "bob", password: "password123" },
    });
    expect(reg2Zh.status).toBe(403);
    expect(reg2Zh.json.error.message).toContain("公开注册");

    const reg2En = await api("/api/auth/register", {
      method: "POST",
      lang: "en",
      body: { username: "bob", password: "password123" },
    });
    expect(reg2En.status).toBe(403);
    expect(reg2En.json.error.message).toContain("Public registration is disabled");

    // 4. Admin creates member Bob and viewer Carol
    const bobRes = await api("/api/users", {
      method: "POST",
      token: adminToken,
      body: { username: "bob", password: "password123", display_name: "Bob Dev" },
    });
    expect(bobRes.status).toBe(201);
    const bobId = bobRes.json.user.id as string;

    const carolRes = await api("/api/users", {
      method: "POST",
      token: adminToken,
      body: { username: "carol", password: "password123", display_name: "Carol QA" },
    });
    expect(carolRes.status).toBe(201);
    const carolId = carolRes.json.user.id as string;

    const bobLogin = await api("/api/auth/login", {
      method: "POST",
      body: { username: "bob", password: "password123" },
    });
    expect(bobLogin.status).toBe(200);
    const bobToken = bobLogin.json.token as string;

    const carolLogin = await api("/api/auth/login", {
      method: "POST",
      body: { username: "carol", password: "password123" },
    });
    const carolToken = carolLogin.json.token as string;

    // 5. Create project & verify isolation
    const projRes = await api("/api/projects", {
      method: "POST",
      token: adminToken,
      body: { key: "zen", name: "Litelane Core", description: "Core project" },
    });
    expect(projRes.status).toBe(201);
    expect(projRes.json.project.key).toBe("ZEN");
    const projectId = projRes.json.project.id as string;

    // Bob cannot access project before being added
    expect((await api(`/api/projects/${projectId}`, { token: bobToken })).status).toBe(403);

    // Add Bob as member, Carol as viewer
    expect(
      (await api(`/api/projects/${projectId}/members`, {
        method: "POST",
        token: adminToken,
        body: { user_id: bobId, role: "member" },
      })).status,
    ).toBe(200);
    expect(
      (await api(`/api/projects/${projectId}/members`, {
        method: "POST",
        token: adminToken,
        body: { user_id: carolId, role: "viewer" },
      })).status,
    ).toBe(200);

    // Carol (viewer) can read but cannot create items
    expect((await api(`/api/projects/${projectId}`, { token: carolToken })).status).toBe(200);
    expect(
      (await api(`/api/projects/${projectId}/items`, {
        method: "POST",
        token: carolToken,
        body: { kind: "task", title: "Forbidden task" },
      })).status,
    ).toBe(403);

    // 6. Sprints
    const sp1 = await api(`/api/projects/${projectId}/sprints`, {
      method: "POST",
      token: bobToken,
      body: { name: "Sprint 1", goal: "MVP", start_date: "2026-12-01", end_date: "2026-12-14", status: "active" },
    });
    expect(sp1.status).toBe(201);
    const sp1Id = sp1.json.sprint.id as string;

    const sp2 = await api(`/api/projects/${projectId}/sprints`, {
      method: "POST",
      token: bobToken,
      body: { name: "Sprint 2", goal: "Polish", status: "planned" },
    });
    const sp2Id = sp2.json.sprint.id as string;

    // 7. Create Story -> Child Task & Bug
    const story = await api(`/api/projects/${projectId}/items`, {
      method: "POST",
      token: bobToken,
      body: {
        kind: "story",
        title: "User login and RBAC",
        priority: "p1",
        sprint_id: sp1Id,
        assignee_id: bobId,
        estimate_hours: 8,
      },
    });
    expect(story.status).toBe(201);
    expect(story.json.item.seq).toBe(1);
    const storyId = story.json.item.id as string;

    const task = await api(`/api/projects/${projectId}/items`, {
      method: "POST",
      token: bobToken,
      body: {
        kind: "task",
        title: "Build login page",
        parent_id: storyId,
        sprint_ids: [sp1Id, sp2Id],
        assignee_id: bobId,
        estimate_hours: 4,
        start_date: "2026-12-02",
        due_date: "2026-12-10",
      },
    });
    expect(task.status).toBe(201);
    expect(task.json.item.seq).toBe(2);
    expect(task.json.item.start_date).toBe("2026-12-02");
    expect(task.json.item.due_date).toBe("2026-12-10");
    expect(task.json.item.sprint_ids).toEqual([sp1Id, sp2Id]);
    const taskId = task.json.item.id as string;

    // Reject due_date earlier than start_date on create & update
    expect(
      (await api(`/api/projects/${projectId}/items`, {
        method: "POST",
        token: bobToken,
        body: { kind: "task", title: "Bad dates", start_date: "2026-12-10", due_date: "2026-12-05" },
      })).status,
    ).toBe(400);
    expect(
      (await api(`/api/items/${taskId}`, {
        method: "PATCH",
        token: bobToken,
        body: { start_date: "2026-12-12" },
      })).status,
    ).toBe(400);

    // Bugs cannot set sprint_id / sprint_ids directly; sprints are inherited from parent Story/Task
    expect(
      (await api(`/api/projects/${projectId}/items`, {
        method: "POST",
        token: adminToken,
        body: {
          kind: "bug",
          title: "Direct sprint rejected on bug",
          parent_id: storyId,
          sprint_id: sp1Id,
        },
      })).status,
    ).toBe(400);

    const bug = await api(`/api/projects/${projectId}/items`, {
      method: "POST",
      token: adminToken,
      body: {
        kind: "bug",
        title: "Login button misaligned on mobile",
        parent_id: storyId,
        priority: "p0",
        severity: "critical",
        assignee_id: bobId,
      },
    });
    expect(bug.status).toBe(201);
    expect(bug.json.item.seq).toBe(3);
    expect(bug.json.item.sprint_ids).toEqual([sp1Id]);
    const bugId = bug.json.item.id as string;

    // Direct sprint PATCH on bug is rejected
    expect(
      (await api(`/api/items/${bugId}`, {
        method: "PATCH",
        token: adminToken,
        body: { sprint_ids: [sp2Id] },
      })).status,
    ).toBe(400);

    // Bug linked to a multi-sprint Task inherits all of the Task's sprints
    const taskBug = await api(`/api/projects/${projectId}/items`, {
      method: "POST",
      token: adminToken,
      body: {
        kind: "bug",
        title: "Validation error missing on login page task",
        parent_id: taskId,
        assignee_id: bobId,
      },
    });
    expect(taskBug.status).toBe(201);
    expect(taskBug.json.item.sprint_ids).toEqual([sp1Id, sp2Id]);
    const taskBugId = taskBug.json.item.id as string;

    const taskDetail = await api(`/api/items/${taskId}`, { token: bobToken });
    expect(taskDetail.status).toBe(200);
    expect(taskDetail.json.children.map((x: any) => x.id)).toEqual([taskBugId]);

    const taskBugDetail = await api(`/api/items/${taskBugId}`, { token: bobToken });
    expect(taskBugDetail.status).toBe(200);
    expect(taskBugDetail.json.parent.id).toBe(taskId);
    expect(taskBugDetail.json.parent.kind).toBe("task");

    // Disallow Bug -> Bug, Task -> Task, Story -> Story
    expect(
      (await api(`/api/projects/${projectId}/items`, {
        method: "POST",
        token: bobToken,
        body: { kind: "bug", title: "Invalid child bug", parent_id: bugId },
      })).status,
    ).toBe(400);
    expect(
      (await api(`/api/projects/${projectId}/items`, {
        method: "POST",
        token: bobToken,
        body: { kind: "task", title: "Invalid child task", parent_id: taskId },
      })).status,
    ).toBe(400);
    expect(
      (await api(`/api/projects/${projectId}/items`, {
        method: "POST",
        token: bobToken,
        body: { kind: "story", title: "Invalid child story", parent_id: storyId },
      })).status,
    ).toBe(400);

    // 8. Kanban column drag transitions
    const moveTask = await api(`/api/items/${taskId}`, {
      method: "PATCH",
      token: bobToken,
      body: { kanban_column: "done" },
    });
    expect(moveTask.status).toBe(200);
    expect(moveTask.json.item.status).toBe("done");
    expect(moveTask.json.item.closed_at).toBeTruthy();

    const moveBug = await api(`/api/items/${bugId}`, {
      method: "PATCH",
      token: bobToken,
      body: { kanban_column: "review", resolution: "fixed" },
    });
    expect(moveBug.status).toBe(200);
    expect(moveBug.json.item.status).toBe("resolved");
    expect(moveBug.json.item.resolution).toBe("fixed");
    // Auto-routed back to reporter (Alice) for verification
    expect(moveBug.json.item.assignee_id).toBe(adminId);

    // 9. Close Sprint 1 and roll over unfinished items (story) to Sprint 2 while keeping history in Sprint 1
    const closeSp1 = await api(`/api/sprints/${sp1Id}`, {
      method: "PATCH",
      token: bobToken,
      body: { status: "closed", unfinished_action: "move", target_sprint_id: sp2Id },
    });
    expect(closeSp1.status).toBe(200);

    // Sprint 1 preserves historical membership for all 4 items (story, task, bug, taskBug)
    const sp1Items = await api(`/api/projects/${projectId}/items?sprint_id=${sp1Id}`, { token: bobToken });
    expect(sp1Items.json.items.map((x: any) => x.id).sort()).toEqual([bugId, storyId, taskBugId, taskId].sort());

    // Sprint 2 now has rolled-over story + its inherited bug, plus multi-sprint task + its inherited taskBug
    const sp2Items = await api(`/api/projects/${projectId}/items?sprint_id=${sp2Id}`, { token: bobToken });
    expect(sp2Items.json.items.map((x: any) => x.id).sort()).toEqual([bugId, storyId, taskBugId, taskId].sort());

    // Sprint list counts reflect multi-sprint membership & inherited bugs accurately
    const sprintsList = await api(`/api/projects/${projectId}/sprints`, { token: bobToken });
    expect(sprintsList.status).toBe(200);
    const sp2Stats = sprintsList.json.sprints.find((s: any) => s.id === sp2Id);
    expect(sp2Stats.total_items).toBe(4);
    expect(sp2Stats.story_count).toBe(1);
    expect(sp2Stats.task_count).toBe(1);
    expect(sp2Stats.bug_count).toBe(2);
    expect(sp2Stats.done_items).toBe(1);

    // Multi-kind remote picker search (story,task), prioritizing open items over done/closed
    const pickerAll = await api(
      `/api/projects/${projectId}/items?kind=story,task&sort=picker&limit=20`,
      { token: bobToken },
    );
    expect(pickerAll.status).toBe(200);
    // storyId is still open (active), taskId is done -> storyId must appear before taskId, and bugs are excluded
    expect(pickerAll.json.items.map((x: any) => x.id)).toEqual([storyId, taskId]);

    const pickerBySeq = await api(
      `/api/projects/${projectId}/items?kind=story,task&sort=picker&q=%232&limit=20`,
      { token: bobToken },
    );
    expect(pickerBySeq.status).toBe(200);
    expect(pickerBySeq.json.items.map((x: any) => x.id)).toEqual([taskId]);

    // Filter bugs by reporter_id + status=resolved
    const myVerifyList = await api(
      `/api/projects/${projectId}/items?kind=bug&status=resolved&reporter_id=${adminId}`,
      { token: adminToken },
    );
    expect(myVerifyList.status).toBe(200);
    expect(myVerifyList.json.items.map((x: any) => x.id)).toEqual([bugId]);

    // 10. Comments & Attachments
    const form = new FormData();
    form.append("file", new File([new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4])], "screenshot.png", { type: "image/png" }));
    form.append("item_id", bugId);
    const up = await api(`/api/projects/${projectId}/attachments`, { method: "POST", token: bobToken, form });
    expect(up.status).toBe(201);
    const attId = up.json.attachment.id as string;

    // Download authenticated attachment
    const dl = await SELF.fetch(`https://litelane.test/api/attachments/${attId}`, {
      headers: { Authorization: `Bearer ${carolToken}` },
    });
    expect(dl.status).toBe(200);
    expect(dl.headers.get("Content-Type")).toBe("image/png");
    expect(new Uint8Array(await dl.arrayBuffer())).toEqual(new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4]));

    // Unauthenticated attachment download is blocked
    const dlUnauth = await SELF.fetch(`https://litelane.test/api/attachments/${attId}`);
    expect(dlUnauth.status).toBe(401);

    // Comment
    const cm = await api(`/api/items/${bugId}/comments`, {
      method: "POST",
      token: bobToken,
      body: { body: "Fixed layout in commit abc123" },
    });
    expect(cm.status).toBe(201);

    // Full item detail
    const detail = await api(`/api/items/${bugId}`, { token: bobToken });
    expect(detail.status).toBe(200);
    expect(detail.json.comments.length).toBe(1);
    expect(detail.json.attachments.length).toBe(1);
    expect(detail.json.activities.length).toBeGreaterThanOrEqual(3);
    expect(detail.json.parent.id).toBe(storyId);

    // Dashboard: Bob has 1 open story & 1 active bug (taskBug); Alice (reporter) has 1 pending-verify bug
    const dash = await api("/api/dashboard", { token: bobToken });
    expect(dash.status).toBe(200);
    expect(dash.json.counts.open_stories).toBe(1);
    expect(dash.json.counts.open_bugs).toBe(1);
    expect(dash.json.counts.pending_verify_bugs).toBe(0);
    expect(dash.json.counts.open_tasks).toBe(0);

    const aliceDash = await api("/api/dashboard", { token: adminToken });
    expect(aliceDash.status).toBe(200);
    expect(aliceDash.json.counts.pending_verify_bugs).toBe(1);
    expect(aliceDash.json.pending_verify_bugs.map((x: any) => x.id)).toEqual([bugId]);

    // Non-verifier (Bob) cannot close, reopen to active, or edit fields of a resolved bug
    expect(
      (await api(`/api/items/${bugId}`, { method: "PATCH", token: bobToken, body: { status: "closed" } })).status,
    ).toBe(403);
    expect(
      (await api(`/api/items/${bugId}`, { method: "PATCH", token: bobToken, body: { status: "active" } })).status,
    ).toBe(403);
    expect(
      (await api(`/api/items/${bugId}`, { method: "PATCH", token: bobToken, body: { title: "Tampered title" } })).status,
    ).toBe(403);

    // Bob (the last resolver) CAN withdraw his own resolution back to in_progress, then re-resolve
    const withdraw = await api(`/api/items/${bugId}`, {
      method: "PATCH",
      token: bobToken,
      body: { status: "in_progress", assignee_id: bobId, resolution: null },
    });
    expect(withdraw.status).toBe(200);
    expect(withdraw.json.item.status).toBe("in_progress");
    expect(withdraw.json.item.assignee_id).toBe(bobId);
    expect(withdraw.json.item.resolution).toBeNull();

    const reResolve = await api(`/api/items/${bugId}`, {
      method: "PATCH",
      token: bobToken,
      body: { status: "resolved", resolution: "fixed" },
    });
    expect(reResolve.status).toBe(200);
    expect(reResolve.json.item.status).toBe("resolved");
    expect(reResolve.json.item.assignee_id).toBe(adminId);

    // Alice (the assigned verifier) verifies and closes the resolved bug -> pending_verify_bugs drops to 0
    const verifyClose = await api(`/api/items/${bugId}`, {
      method: "PATCH",
      token: adminToken,
      body: { status: "closed" },
    });
    expect(verifyClose.status).toBe(200);
    expect(verifyClose.json.item.status).toBe("closed");

    const aliceDashAfter = await api("/api/dashboard", { token: adminToken });
    expect(aliceDashAfter.status).toBe(200);
    expect(aliceDashAfter.json.counts.pending_verify_bugs).toBe(0);
    expect(aliceDashAfter.json.pending_verify_bugs).toEqual([]);

    // Admin/owner fallback verification: resolve taskBug assigned to Bob as verifier, then Alice (admin/owner) can still close it
    const resolveTaskBug = await api(`/api/items/${taskBugId}`, {
      method: "PATCH",
      token: bobToken,
      body: { status: "resolved", resolution: "fixed", assignee_id: bobId },
    });
    expect(resolveTaskBug.status).toBe(200);
    expect(resolveTaskBug.json.item.assignee_id).toBe(bobId);

    // Since verifier is Bob (not reporter Alice), pending_verify_bugs shows on Bob's dashboard, not Alice's
    const bobVerifyDash = await api("/api/dashboard", { token: bobToken });
    expect(bobVerifyDash.json.counts.pending_verify_bugs).toBe(1);
    expect(bobVerifyDash.json.pending_verify_bugs.map((x: any) => x.id)).toEqual([taskBugId]);
    const aliceNotVerifierDash = await api("/api/dashboard", { token: adminToken });
    expect(aliceNotVerifierDash.json.counts.pending_verify_bugs).toBe(0);

    const adminFallbackClose = await api(`/api/items/${taskBugId}`, {
      method: "PATCH",
      token: adminToken,
      body: { status: "closed" },
    });
    expect(adminFallbackClose.status).toBe(200);
    expect(adminFallbackClose.json.item.status).toBe("closed");

    // Bug stats endpoint: verify summary, by_assignee, by_reporter, and sprint filter
    const bugStats = await api(`/api/projects/${projectId}/bug-stats`, { token: carolToken });
    expect(bugStats.status).toBe(200);
    expect(bugStats.json.summary.total).toBe(2);
    expect(bugStats.json.summary.closed).toBe(2);
    expect(bugStats.json.summary.open).toBe(0);
    expect(bugStats.json.summary.close_rate).toBe(100);
    expect(bugStats.json.by_reporter.length).toBe(1);
    expect(bugStats.json.by_reporter[0].user_id).toBe(adminId);
    expect(bugStats.json.by_reporter[0].total).toBe(2);
    expect(bugStats.json.by_assignee.length).toBe(2);

    const bugStatsSp2 = await api(`/api/projects/${projectId}/bug-stats?sprint_id=${sp2Id}`, { token: bobToken });
    expect(bugStatsSp2.status).toBe(200);
    expect(bugStatsSp2.json.summary.total).toBe(2);

    // Removing sp2 from task immediately removes sp2 from its linked taskBug as well
    const updateTaskSprints = await api(`/api/items/${taskId}`, {
      method: "PATCH",
      token: bobToken,
      body: { sprint_ids: [sp1Id] },
    });
    expect(updateTaskSprints.status).toBe(200);
    expect(updateTaskSprints.json.item.sprint_ids).toEqual([sp1Id]);

    const taskBugAfterTaskChange = await api(`/api/items/${taskBugId}`, { token: bobToken });
    expect(taskBugAfterTaskChange.json.item.sprint_ids).toEqual([sp1Id]);

    const bugStatsSp2After = await api(`/api/projects/${projectId}/bug-stats?sprint_id=${sp2Id}`, { token: bobToken });
    expect(bugStatsSp2After.status).toBe(200);
    expect(bugStatsSp2After.json.summary.total).toBe(1);

    // Unlinked bug belongs to backlog
    const orphanBug = await api(`/api/projects/${projectId}/items`, {
      method: "POST",
      token: adminToken,
      body: { kind: "bug", title: "Standalone bug without parent" },
    });
    expect(orphanBug.status).toBe(201);
    expect(orphanBug.json.item.sprint_ids).toEqual([]);
    const backlogItems = await api(`/api/projects/${projectId}/items?sprint_id=backlog`, { token: bobToken });
    expect(backlogItems.json.items.map((x: any) => x.id)).toEqual([orphanBug.json.item.id]);
    expect((await api(`/api/items/${orphanBug.json.item.id}`, { method: "DELETE", token: adminToken })).status).toBe(200);

    // Storage info (admin)
    const storage = await api("/api/admin/storage", { token: adminToken });
    expect(storage.status).toBe(200);
    expect(storage.json.backend).toBe("r2");
    expect(storage.json.used_bytes).toBe(8);
    expect(storage.json.file_count).toBe(1);

    // Delete attachment
    expect((await api(`/api/attachments/${attId}`, { method: "DELETE", token: bobToken })).status).toBe(200);
    const dlGone = await SELF.fetch(`https://litelane.test/api/attachments/${attId}`, {
      headers: { Authorization: `Bearer ${bobToken}` },
    });
    expect(dlGone.status).toBe(404);

    // 11. System role RBAC: project_admin & role modification restrictions
    // Member Bob cannot create a project or change user roles
    expect(
      (await api("/api/projects", {
        method: "POST",
        token: bobToken,
        body: { key: "DENY", name: "Denied Project" },
      })).status,
    ).toBe(403);
    expect(
      (await api(`/api/users/${carolId}`, {
        method: "PATCH",
        token: bobToken,
        body: { role: "project_admin" },
      })).status,
    ).toBe(403);

    // Admin rejects invalid system role
    expect(
      (await api(`/api/users/${bobId}`, {
        method: "PATCH",
        token: adminToken,
        body: { role: "super_root" },
      })).status,
    ).toBe(400);

    // Admin promotes Bob to project_admin
    const promote = await api(`/api/users/${bobId}`, {
      method: "PATCH",
      token: adminToken,
      body: { role: "project_admin" },
    });
    expect(promote.status).toBe(200);
    expect(promote.json.user.role).toBe("project_admin");

    // project_admin still cannot modify anyone's system role
    expect(
      (await api(`/api/users/${carolId}`, {
        method: "PATCH",
        token: bobToken,
        body: { role: "project_admin" },
      })).status,
    ).toBe(403);

    // project_admin CAN create a project and manage its members
    const bobProj = await api("/api/projects", {
      method: "POST",
      token: bobToken,
      body: { key: "PA1", name: "Bob Project" },
    });
    expect(bobProj.status).toBe(201);
    const bobProjId = bobProj.json.project.id as string;
    expect(bobProj.json.project.my_role).toBe("owner");

    expect(
      (await api(`/api/projects/${bobProjId}/members`, {
        method: "POST",
        token: bobToken,
        body: { user_id: carolId, role: "member" },
      })).status,
    ).toBe(200);

    // Upload an attachment to Bob's project to verify blob cleanup on project deletion
    const bobItem = await api(`/api/projects/${bobProjId}/items`, {
      method: "POST",
      token: bobToken,
      body: { kind: "task", title: "Temp task before delete" },
    });
    expect(bobItem.status).toBe(201);
    const bobItemId = bobItem.json.item.id as string;

    const bobForm = new FormData();
    bobForm.append("file", new File([new Uint8Array([1, 2, 3, 4, 5])], "temp.bin", { type: "application/octet-stream" }));
    bobForm.append("item_id", bobItemId);
    const bobAtt = await api(`/api/projects/${bobProjId}/attachments`, { method: "POST", token: bobToken, form: bobForm });
    expect(bobAtt.status).toBe(201);
    const bobAttId = bobAtt.json.attachment.id as string;

    // 12. Delete project permissions & cascading cleanup
    // Non-owner member (Carol) cannot delete Bob's project
    expect((await api(`/api/projects/${bobProjId}`, { method: "DELETE", token: carolToken })).status).toBe(403);

    // Project owner (Bob) moves his own project to trash (soft delete)
    expect((await api(`/api/projects/${bobProjId}`, { method: "DELETE", token: bobToken })).status).toBe(200);
    expect((await api(`/api/projects/${bobProjId}`, { token: adminToken })).status).toBe(404);
    expect((await api(`/api/items/${bobItemId}`, { token: adminToken })).status).toBe(404);
    expect(
      (await SELF.fetch(`https://litelane.test/api/attachments/${bobAttId}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      })).status,
    ).toBe(404);

    // Key remains reserved while in trash
    const dupKey = await api("/api/projects", {
      method: "POST",
      token: adminToken,
      body: { key: "PA1", name: "Conflicting Project" },
    });
    expect(dupKey.status).toBe(409);

    // Attachments remain accounted for while project is in trash
    const storageTrashed = await api("/api/admin/storage", { token: adminToken });
    expect(storageTrashed.status).toBe(200);
    expect(storageTrashed.json.used_bytes).toBe(5);
    expect(storageTrashed.json.file_count).toBe(1);

    // Permanently deleting the trashed project purges attachments and frees key
    expect((await api(`/api/projects/${bobProjId}/permanent`, { method: "DELETE", token: bobToken })).status).toBe(200);
    const storageAfter = await api("/api/admin/storage", { token: adminToken });
    expect(storageAfter.status).toBe(200);
    expect(storageAfter.json.used_bytes).toBe(0);
    expect(storageAfter.json.file_count).toBe(0);

    // System admin can move the initial project to trash and permanently delete it
    expect((await api(`/api/projects/${projectId}`, { method: "DELETE", token: adminToken })).status).toBe(200);
    expect((await api(`/api/projects/${projectId}`, { token: adminToken })).status).toBe(404);
    expect((await api(`/api/projects/${projectId}/permanent`, { method: "DELETE", token: adminToken })).status).toBe(200);
  });
});

describe("Phase 1: notifications, @mentions & webhooks", () => {
  it("validates @mention parsing, SSRF URL guard, provider detection & payload signing", async () => {
    // @mention extraction ignores emails, code blocks, and inline code
    expect(
      extractMentionUsernames(
        "Hello @Alice and @bob_dev! Email foo@bar.com ignored. `@carol` and ```\n@dave\n``` ignored. (@BOB_DEV)",
      ),
    ).toEqual(["alice", "bob_dev"]);

    // Provider auto-detection
    expect(detectWebhookProvider("https://open.feishu.cn/open-apis/bot/v2/hook/abc")).toBe("feishu");
    expect(detectWebhookProvider("https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=xyz")).toBe("wecom");
    expect(detectWebhookProvider("https://oapi.dingtalk.com/robot/send?access_token=xyz")).toBe("dingtalk");
    expect(detectWebhookProvider("https://hooks.slack.com/services/T0/B0/XX")).toBe("slack");
    expect(detectWebhookProvider("https://example.com/hook")).toBe("generic");

    // SSRF & protocol checks
    expect(validateWebhookUrl("https://hooks.slack.com/services/T1/B1/SECRET")).toContain("https://hooks.slack.com/");
    for (const bad of [
      "http://example.com/hook",
      "https://localhost/hook",
      "https://127.0.0.1/hook",
      "https://10.0.0.1/hook",
      "https://192.168.1.5/hook",
      "https://169.254.169.254/latest/meta-data/",
      "https://[::1]/hook",
      "https://example.com:8443/hook",
      "https://user:pass@example.com/hook",
    ]) {
      expect(() => validateWebhookUrl(bad)).toThrow();
    }

    // Payload formatting & HMAC signatures
    const sampleCtx = {
      event: "assigned" as const,
      projectId: "p_1",
      projectKey: "APP",
      projectName: "Demo",
      itemCode: "APP-1",
      itemKind: "bug" as const,
      itemTitle: "Crash on login",
      actorName: "Alice",
      assigneeName: "Bob",
      snippet: "Please check",
      itemUrl: "https://litelane.test/?project=p_1&item=wi_1",
    };

    const feishu = await buildWebhookRequest(
      { url: "https://open.feishu.cn/open-apis/bot/v2/hook/123", provider: "feishu", secret: "sec1" },
      sampleCtx,
    );
    const feishuBody = JSON.parse(feishu.body);
    expect(feishuBody.msg_type).toBe("post");
    expect(typeof feishuBody.sign).toBe("string");
    expect(typeof feishuBody.timestamp).toBe("string");

    const dingtalk = await buildWebhookRequest(
      { url: "https://oapi.dingtalk.com/robot/send?access_token=tok", provider: "dingtalk", secret: "sec2" },
      sampleCtx,
    );
    expect(dingtalk.targetUrl).toContain("timestamp=");
    expect(dingtalk.targetUrl).toContain("sign=");
    expect(JSON.parse(dingtalk.body).msgtype).toBe("markdown");

    const generic = await buildWebhookRequest(
      { url: "https://example.com/hook", provider: "generic", secret: "sec3" },
      sampleCtx,
    );
    expect(generic.headers["X-Litelane-Signature"]).toMatch(/^sha256=[0-9a-f]{64}$/);

    // Native @mention payloads: Feishu / WeCom / DingTalk
    const targetPhoneOnly = { username: "bob", name: "Bob", phone: "13800138000", im_user_id: "" };
    const targetImOnly = { username: "carol", name: "Carol", phone: "", im_user_id: "ou_carol123" };
    const targetBoth = { username: "dave", name: "Dave", phone: "13900139000", im_user_id: "ou_dave456" };

    // Feishu: post rich text with native `at` nodes (only targets with im_user_id)
    const feishuAt = await buildWebhookRequest(
      { url: "https://open.feishu.cn/open-apis/bot/v2/hook/123", provider: "feishu", secret: "" },
      { ...sampleCtx, atTargets: [targetPhoneOnly, targetImOnly, targetBoth] },
    );
    const feishuAtLines = JSON.parse(feishuAt.body).content.post.zh_cn.content as any[][];
    const atNodes = feishuAtLines.flat().filter((n) => n.tag === "at");
    expect(atNodes).toEqual([
      { tag: "at", user_id: "ou_carol123", user_name: "Carol" },
      { tag: "at", user_id: "ou_dave456", user_name: "Dave" },
    ]);

    // WeCom: IM user ID only -> markdown with <@userid>
    const wecomMd = await buildWebhookRequest(
      { url: "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=k", provider: "wecom", secret: "" },
      { ...sampleCtx, atTargets: [targetImOnly] },
    );
    const wecomMdBody = JSON.parse(wecomMd.body);
    expect(wecomMdBody.msgtype).toBe("markdown");
    expect(wecomMdBody.markdown.content).toContain("<@ou_carol123>");

    // WeCom: phone only -> switches to text with mentioned_mobile_list
    const wecomText = await buildWebhookRequest(
      { url: "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=k", provider: "wecom", secret: "" },
      { ...sampleCtx, atTargets: [targetPhoneOnly] },
    );
    const wecomTextBody = JSON.parse(wecomText.body);
    expect(wecomTextBody.msgtype).toBe("text");
    expect(wecomTextBody.text.mentioned_mobile_list).toEqual(["13800138000"]);
    expect(wecomTextBody.text.mentioned_list).toBeUndefined();

    // WeCom: mixed -> text with both mentioned_mobile_list and mentioned_list
    const wecomMixed = await buildWebhookRequest(
      { url: "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=k", provider: "wecom", secret: "" },
      { ...sampleCtx, atTargets: [targetPhoneOnly, targetImOnly] },
    );
    const wecomMixedBody = JSON.parse(wecomMixed.body);
    expect(wecomMixedBody.msgtype).toBe("text");
    expect(wecomMixedBody.text.mentioned_mobile_list).toEqual(["13800138000"]);
    expect(wecomMixedBody.text.mentioned_list).toEqual(["ou_carol123"]);

    // DingTalk: markdown body includes @mobile / @userid AND `at` object
    const dingtalkAt = await buildWebhookRequest(
      { url: "https://oapi.dingtalk.com/robot/send?access_token=tok", provider: "dingtalk", secret: "" },
      { ...sampleCtx, atTargets: [targetPhoneOnly, targetImOnly, targetBoth] },
    );
    const dingtalkAtBody = JSON.parse(dingtalkAt.body);
    expect(dingtalkAtBody.msgtype).toBe("markdown");
    expect(dingtalkAtBody.at).toEqual({
      atMobiles: ["13800138000", "13900139000"],
      atUserIds: ["ou_carol123"],
      isAtAll: false,
    });
    expect(dingtalkAtBody.markdown.text).toContain("@13800138000");
    expect(dingtalkAtBody.markdown.text).toContain("@13900139000");
    expect(dingtalkAtBody.markdown.text).toContain("@ou_carol123");
  });

  it("delivers deduplicated notifications, blocks cross-project @mentions, and triggers webhooks", async () => {
    // Reuse admin alice (created in prior test sharing D1), or register if run standalone
    let adminLogin = await api("/api/auth/login", {
      method: "POST",
      body: { username: "alice", password: "password123" },
    });
    if (adminLogin.status !== 200) {
      adminLogin = await api("/api/auth/register", {
        method: "POST",
        body: { username: "alice", password: "password123", display_name: "Alice" },
      });
    }
    expect([200, 201]).toContain(adminLogin.status);
    const adminToken = adminLogin.json.token as string;

    const createAndLogin = async (username: string, display_name: string) => {
      const u = await api("/api/users", {
        method: "POST",
        token: adminToken,
        body: { username, password: "password123", display_name },
      });
      expect(u.status).toBe(201);
      const l = await api("/api/auth/login", {
        method: "POST",
        body: { username, password: "password123" },
      });
      expect(l.status).toBe(200);
      return { id: u.json.user.id as string, token: l.json.token as string };
    };

    const bob = await createAndLogin("ntf_bob", "Bob Dev");
    const carol = await createAndLogin("ntf_carol", "Carol QA");
    const outsider = await createAndLogin("ntf_outsider", "Outsider");

    const proj = await api("/api/projects", {
      method: "POST",
      token: adminToken,
      body: { key: "NTF", name: "Notify Demo" },
    });
    expect(proj.status).toBe(201);
    const projectId = proj.json.project.id as string;

    for (const uid of [bob.id, carol.id]) {
      expect(
        (await api(`/api/projects/${projectId}/members`, {
          method: "POST",
          token: adminToken,
          body: { user_id: uid, role: "member" },
        })).status,
      ).toBe(200);
    }

    // 1. Configure webhook (member forbidden, owner allowed, SSRF rejected, secret masked)
    expect(
      (await api(`/api/projects/${projectId}/webhooks`, {
        method: "POST",
        token: bob.token,
        body: { name: "Forbidden", url: "https://example.com/hook" },
      })).status,
    ).toBe(403);

    expect(
      (await api(`/api/projects/${projectId}/webhooks`, {
        method: "POST",
        token: adminToken,
        body: { name: "Bad", url: "https://127.0.0.1/hook" },
      })).status,
    ).toBe(400);

    const whCreate = await api(`/api/projects/${projectId}/webhooks`, {
      method: "POST",
      token: adminToken,
      body: {
        name: "WeCom Group",
        url: "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=abcdef1234567890",
        secret: "top-secret-value",
        events: ["assigned", "bug_verify", "bug_reopen", "mention"],
      },
    });
    expect(whCreate.status).toBe(201);
    expect(whCreate.json.webhook.provider).toBe("wecom");
    expect(whCreate.json.webhook.has_secret).toBe(true);
    expect(whCreate.json.webhook.secret).toBeUndefined();
    expect(whCreate.json.webhook.url_masked).not.toContain("abcdef1234567890");
    const webhookId = whCreate.json.webhook.id as string;

    // Intercept outbound webhook delivery via globalThis.fetch spy (same isolate as SELF)
    const delivered: Array<{ url: string; body: any }> = [];
    const origFetch = globalThis.fetch;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const target = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (target.startsWith("https://qyapi.weixin.qq.com/")) {
        delivered.push({ url: target, body: init?.body ? JSON.parse(String(init.body)) : null });
        return new Response(JSON.stringify({ errcode: 0, errmsg: "ok" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return origFetch(input as any, init);
    });

    try {
      // Test webhook delivery endpoint
      const testRes = await api(`/api/webhooks/${webhookId}/test`, { method: "POST", token: adminToken });
      expect(testRes.status).toBe(200);
      expect(testRes.json.ok).toBe(true);
      expect(testRes.json.status).toBe(200);
      expect(testRes.json.webhook.last_status).toBe(200);
      expect(testRes.json.webhook.last_error).toBeNull();
      expect(delivered.length).toBe(1);
      expect(delivered[0].body.msgtype).toBe("markdown");

      // 2. Carol reports a bug assigned to Bob and mentions @outsider (must NOT notify outsider)
      const bugRes = await api(`/api/projects/${projectId}/items`, {
        method: "POST",
        token: carol.token,
        body: {
          kind: "bug",
          title: "Payment button frozen",
          description: "Repro steps... cc @ntf_outsider and @ntf_carol",
          assignee_id: bob.id,
        },
      });
      expect(bugRes.status).toBe(201);
      const bugId = bugRes.json.item.id as string;

      // Bob receives 1 assigned notification; Carol (actor) & outsider receive 0
      const bobN1 = await api("/api/notifications", { token: bob.token });
      expect(bobN1.status).toBe(200);
      expect(bobN1.json.unread_count).toBe(1);
      expect(bobN1.json.notifications[0].kind).toBe("assigned");

      const outsiderN = await api("/api/notifications", { token: outsider.token });
      expect(outsiderN.json.unread_count).toBe(0);
      const carolN0 = await api("/api/notifications", { token: carol.token });
      expect(carolN0.json.unread_count).toBe(0);

      // Dashboard also reports unread_notifications count
      const bobDash = await api("/api/dashboard", { token: bob.token });
      expect(bobDash.json.counts.unread_notifications).toBe(1);

      // 3. Alice comments mentioning @ntf_bob (who is ALSO the assignee) -> deduplicated to 1 'mention' for Bob, plus 1 'comment' for Carol (reporter)
      const cmRes = await api(`/api/items/${bugId}/comments`, {
        method: "POST",
        token: adminToken,
        body: { body: "Hi @ntf_bob please take a look asap" },
      });
      expect(cmRes.status).toBe(201);

      const bobN2 = await api("/api/notifications", { token: bob.token });
      expect(bobN2.json.unread_count).toBe(2); // 1 assigned + 1 mention (NOT 3!)
      expect(bobN2.json.notifications[0].kind).toBe("mention");

      const carolN1 = await api("/api/notifications", { token: carol.token });
      expect(carolN1.json.unread_count).toBe(1);
      expect(carolN1.json.notifications[0].kind).toBe("comment");

      // 4. Bob resolves bug -> auto-routes back to Carol with 'bug_verify'
      expect(
        (await api(`/api/items/${bugId}`, {
          method: "PATCH",
          token: bob.token,
          body: { status: "resolved", resolution: "fixed" },
        })).status,
      ).toBe(200);

      const carolN2 = await api("/api/notifications", { token: carol.token });
      expect(carolN2.json.unread_count).toBe(2);
      expect(carolN2.json.notifications[0].kind).toBe("bug_verify");

      // 5. Carol reopens bug back to Bob -> Bob receives 'bug_reopen'
      expect(
        (await api(`/api/items/${bugId}`, {
          method: "PATCH",
          token: carol.token,
          body: { status: "active", assignee_id: bob.id },
        })).status,
      ).toBe(200);

      const bobN3 = await api("/api/notifications", { token: bob.token });
      expect(bobN3.json.unread_count).toBe(3);
      expect(bobN3.json.notifications[0].kind).toBe("bug_reopen");

      // 5.5 Editing description only notifies NEWLY added @mentions (not existing ones)
      expect(
        (await api(`/api/items/${bugId}`, {
          method: "PATCH",
          token: carol.token,
          body: { description: "Repro steps... cc @ntf_outsider and @ntf_carol and @ntf_bob" },
        })).status,
      ).toBe(200);
      const bobN4 = await api("/api/notifications", { token: bob.token });
      expect(bobN4.json.unread_count).toBe(4);
      expect(bobN4.json.notifications[0].kind).toBe("mention");

      // Re-editing description without adding new @ntf_bob must NOT re-notify Bob
      expect(
        (await api(`/api/items/${bugId}`, {
          method: "PATCH",
          token: carol.token,
          body: { description: "Updated repro steps... cc @ntf_bob" },
        })).status,
      ).toBe(200);
      const bobN5 = await api("/api/notifications", { token: bob.token });
      expect(bobN5.json.unread_count).toBe(4);

      // All 6 webhook events (test + assigned + mention comment + bug_verify + bug_reopen + new desc mention) delivered
      expect(delivered.length).toBe(6);

      // 6. Mark single notification read & mark all read
      const firstId = bobN5.json.notifications[0].id as number;
      const readOne = await api("/api/notifications/read", {
        method: "POST",
        token: bob.token,
        body: { id: firstId },
      });
      expect(readOne.status).toBe(200);
      expect(readOne.json.unread_count).toBe(3);

      const readAll = await api("/api/notifications/read", {
        method: "POST",
        token: bob.token,
        body: { all: true },
      });
      expect(readAll.status).toBe(200);
      expect(readAll.json.unread_count).toBe(0);

      const unreadOnly = await api("/api/notifications?unread_only=1", { token: bob.token });
      expect(unreadOnly.json.notifications).toHaveLength(0);

      // 7. Global webhooks: admin-only, auto-applies to new projects, deduplicates identical URLs with project webhooks
      expect(
        (await api("/api/admin/webhooks", {
          method: "POST",
          token: bob.token,
          body: { name: "Forbidden global", url: "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=global123456" },
        })).status,
      ).toBe(403);

      // Add a global webhook with the SAME URL as projectId's webhook -> should deduplicate (1 delivery, not 2)
      const globalWhSame = await api("/api/admin/webhooks", {
        method: "POST",
        token: adminToken,
        body: {
          name: "Global R&D Group",
          url: "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=abcdef1234567890",
          events: ["assigned", "bug_verify", "bug_reopen", "mention"],
        },
      });
      expect(globalWhSame.status).toBe(201);
      expect(globalWhSame.json.webhook.project_id).toBeNull();
      const globalWhId = globalWhSame.json.webhook.id as string;

      // Project webhook list reports global_enabled_count = 1
      const projWhList = await api(`/api/projects/${projectId}/webhooks`, { token: adminToken });
      expect(projWhList.status).toBe(200);
      expect(projWhList.json.global_enabled_count).toBe(1);

      // Test global webhook directly
      const beforeGlobalTest = delivered.length;
      const gTest = await api(`/api/webhooks/${globalWhId}/test`, { method: "POST", token: adminToken });
      expect(gTest.status).toBe(200);
      expect(gTest.json.ok).toBe(true);
      expect(delivered.length).toBe(beforeGlobalTest + 1);

      // Creating an assigned task in projectId (which has BOTH project & global webhook pointing to same URL) delivers ONLY ONCE
      const beforeDedup = delivered.length;
      expect(
        (await api(`/api/projects/${projectId}/items`, {
          method: "POST",
          token: adminToken,
          body: { kind: "task", title: "Dedup check", assignee_id: bob.id },
        })).status,
      ).toBe(201);
      await vi.waitFor(() => expect(delivered.length).toBe(beforeDedup + 1));
      await new Promise((r) => setTimeout(r, 30));
      expect(delivered.length).toBe(beforeDedup + 1);

      // Brand-new project with ZERO project webhooks automatically inherits the global webhook
      const proj2 = await api("/api/projects", {
        method: "POST",
        token: adminToken,
        body: { key: "NTF2", name: "Second Project" },
      });
      expect(proj2.status).toBe(201);
      const proj2Id = proj2.json.project.id as string;
      expect(
        (await api(`/api/projects/${proj2Id}/members`, {
          method: "POST",
          token: adminToken,
          body: { user_id: bob.id, role: "member" },
        })).status,
      ).toBe(200);

      const beforeProj2 = delivered.length;
      expect(
        (await api(`/api/projects/${proj2Id}/items`, {
          method: "POST",
          token: adminToken,
          body: { kind: "task", title: "Auto global delivery", assignee_id: bob.id },
        })).status,
      ).toBe(201);
      await vi.waitFor(() => expect(delivered.length).toBe(beforeProj2 + 1));

      // 8. User IM contacts (self-service PATCH /api/auth/me, privacy in /api/users, native @ in webhooks)
      expect(
        (await api("/api/auth/me", {
          method: "PATCH",
          token: bob.token,
          body: { phone: "not-a-phone" },
        })).status,
      ).toBe(400);
      expect(
        (await api("/api/auth/me", {
          method: "PATCH",
          token: bob.token,
          body: { im_user_id: "bad<id>" },
        })).status,
      ).toBe(400);

      const bobProfile = await api("/api/auth/me", {
        method: "PATCH",
        token: bob.token,
        body: { phone: "138 0013-8000", im_user_id: "" },
      });
      expect(bobProfile.status).toBe(200);
      expect(bobProfile.json.user.phone).toBe("13800138000");

      const adminEditCarol = await api(`/api/users/${carol.id}`, {
        method: "PATCH",
        token: adminToken,
        body: { im_user_id: "carol_wx" },
      });
      expect(adminEditCarol.status).toBe(200);
      expect(adminEditCarol.json.user.im_user_id).toBe("carol_wx");

      // Non-admin listUsers must NOT expose other members' phone or im_user_id
      const bobListUsers = await api("/api/users", { token: bob.token });
      expect(bobListUsers.status).toBe(200);
      const carolEntry = bobListUsers.json.users.find((u: any) => u.id === carol.id);
      expect(carolEntry.phone).toBe("");
      expect(carolEntry.im_user_id).toBe("");

      // Admin edits own phone too, but actor must NEVER be @mentioned
      expect(
        (await api("/api/auth/me", {
          method: "PATCH",
          token: adminToken,
          body: { phone: "13700137000" },
        })).status,
      ).toBe(200);

      // Assign to Bob (phone only) -> WeCom sends text with mentioned_mobile_list: ["13800138000"]
      const beforeBobAt = delivered.length;
      expect(
        (await api(`/api/projects/${proj2Id}/items`, {
          method: "POST",
          token: adminToken,
          body: { kind: "task", title: "Native phone @", assignee_id: bob.id },
        })).status,
      ).toBe(201);
      await vi.waitFor(() => expect(delivered.length).toBe(beforeBobAt + 1));
      const bobPayload = delivered[delivered.length - 1].body;
      expect(bobPayload.msgtype).toBe("text");
      expect(bobPayload.text.mentioned_mobile_list).toEqual(["13800138000"]);

      // Assign to Carol (im_user_id only) -> WeCom sends markdown with <@carol_wx>
      expect(
        (await api(`/api/projects/${proj2Id}/members`, {
          method: "POST",
          token: adminToken,
          body: { user_id: carol.id, role: "member" },
        })).status,
      ).toBe(200);
      const beforeCarolAt = delivered.length;
      expect(
        (await api(`/api/projects/${proj2Id}/items`, {
          method: "POST",
          token: adminToken,
          body: { kind: "task", title: "Native userid @", assignee_id: carol.id },
        })).status,
      ).toBe(201);
      await vi.waitFor(() => expect(delivered.length).toBe(beforeCarolAt + 1));
      const carolPayload = delivered[delivered.length - 1].body;
      expect(carolPayload.msgtype).toBe("markdown");
      expect(carolPayload.markdown.content).toContain("<@carol_wx>");
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

describe("Phase 2: modules, labels, batch updates & CSV export", () => {
  it("supports taxonomy CRUD, filtering, bug stats by module, guarded batch updates & safe CSV export", async () => {
    let adminLogin = await api("/api/auth/login", {
      method: "POST",
      body: { username: "alice", password: "password123" },
    });
    if (adminLogin.status !== 200) {
      adminLogin = await api("/api/auth/register", {
        method: "POST",
        body: { username: "alice", password: "password123", display_name: "Alice" },
      });
    }
    expect([200, 201]).toContain(adminLogin.status);
    const adminToken = adminLogin.json.token as string;

    const createAndLogin = async (username: string, display_name: string) => {
      const u = await api("/api/users", {
        method: "POST",
        token: adminToken,
        body: { username, password: "password123", display_name },
      });
      expect(u.status).toBe(201);
      const l = await api("/api/auth/login", {
        method: "POST",
        body: { username, password: "password123" },
      });
      expect(l.status).toBe(200);
      return { id: u.json.user.id as string, token: l.json.token as string };
    };

    const dev = await createAndLogin("p2_dev", "P2 Dev");
    const qa = await createAndLogin("p2_qa", "P2 QA");
    const viewer = await createAndLogin("p2_view", "P2 Viewer");

    const proj = await api("/api/projects", {
      method: "POST",
      token: adminToken,
      body: { key: "PH2", name: "Phase 2 Project" },
    });
    expect(proj.status).toBe(201);
    const projectId = proj.json.project.id as string;

    await api(`/api/projects/${projectId}/members`, {
      method: "POST",
      token: adminToken,
      body: { user_id: dev.id, role: "member" },
    });
    await api(`/api/projects/${projectId}/members`, {
      method: "POST",
      token: adminToken,
      body: { user_id: qa.id, role: "member" },
    });
    await api(`/api/projects/${projectId}/members`, {
      method: "POST",
      token: adminToken,
      body: { user_id: viewer.id, role: "viewer" },
    });

    // 1. Modules & labels CRUD + validation + permissions
    expect(
      (await api(`/api/projects/${projectId}/modules`, {
        method: "POST",
        token: viewer.token,
        body: { name: "Forbidden" },
      })).status,
    ).toBe(403);

    const modAuth = await api(`/api/projects/${projectId}/modules`, {
      method: "POST",
      token: dev.token,
      body: { name: "Auth Center" },
    });
    expect(modAuth.status).toBe(201);
    const modAuthId = modAuth.json.module.id as string;

    const modPay = await api(`/api/projects/${projectId}/modules`, {
      method: "POST",
      token: adminToken,
      body: { name: "Payments" },
    });
    expect(modPay.status).toBe(201);
    const modPayId = modPay.json.module.id as string;

    // Duplicate case-insensitive module rejected
    expect(
      (await api(`/api/projects/${projectId}/modules`, {
        method: "POST",
        token: dev.token,
        body: { name: "auth center" },
      })).status,
    ).toBe(409);

    // Invalid hex color rejected
    expect(
      (await api(`/api/projects/${projectId}/labels`, {
        method: "POST",
        token: dev.token,
        body: { name: "Urgent", color: "red" },
      })).status,
    ).toBe(400);

    const lblCust = await api(`/api/projects/${projectId}/labels`, {
      method: "POST",
      token: dev.token,
      body: { name: "Customer", color: "#ef4444" },
    });
    expect(lblCust.status).toBe(201);
    const lblCustId = lblCust.json.label.id as string;

    const lblDebt = await api(`/api/projects/${projectId}/labels`, {
      method: "POST",
      token: dev.token,
      body: { name: "TechDebt", color: "#8b5cf6" },
    });
    expect(lblDebt.status).toBe(201);
    const lblDebtId = lblDebt.json.label.id as string;

    // Member cannot delete module/label (owner only)
    expect((await api(`/api/modules/${modAuthId}`, { method: "DELETE", token: dev.token })).status).toBe(403);
    expect((await api(`/api/labels/${lblCustId}`, { method: "DELETE", token: dev.token })).status).toBe(403);

    // 2. Create sprint & items with module/labels and formula-like CSV title
    const sp = await api(`/api/projects/${projectId}/sprints`, {
      method: "POST",
      token: adminToken,
      body: { name: "Sprint P2", status: "active" },
    });
    const spId = sp.json.sprint.id as string;

    const t1 = await api(`/api/projects/${projectId}/items`, {
      method: "POST",
      token: dev.token,
      body: {
        kind: "task",
        title: "=CMD|' /C calc'!A0",
        module_id: modAuthId,
        label_ids: [lblCustId],
      },
    });
    expect(t1.status).toBe(201);
    expect(t1.json.item.module_name).toBe("Auth Center");
    expect(t1.json.item.labels).toHaveLength(1);
    const t1Id = t1.json.item.id as string;

    const t2 = await api(`/api/projects/${projectId}/items`, {
      method: "POST",
      token: dev.token,
      body: { kind: "task", title: "Plain task", module_id: modPayId },
    });
    const t2Id = t2.json.item.id as string;

    const t3 = await api(`/api/projects/${projectId}/items`, {
      method: "POST",
      token: dev.token,
      body: { kind: "task", title: "No module task" },
    });
    const t3Id = t3.json.item.id as string;

    // Bug reported by QA, resolved by Dev (now locked awaiting QA verification)
    const bug1 = await api(`/api/projects/${projectId}/items`, {
      method: "POST",
      token: qa.token,
      body: { kind: "bug", title: "Login timeout", module_id: modAuthId, assignee_id: dev.id },
    });
    const bug1Id = bug1.json.item.id as string;
    expect(
      (await api(`/api/items/${bug1Id}`, {
        method: "PATCH",
        token: dev.token,
        body: { status: "resolved", resolution: "fixed" },
      })).status,
    ).toBe(200);

    // Dev cannot edit module/labels on resolved bug
    expect(
      (await api(`/api/items/${bug1Id}`, {
        method: "PATCH",
        token: dev.token,
        body: { module_id: modPayId },
      })).status,
    ).toBe(403);
    expect(
      (await api(`/api/items/${bug1Id}`, {
        method: "PATCH",
        token: dev.token,
        body: { label_ids: [lblDebtId] },
      })).status,
    ).toBe(403);

    // 3. Filtering by module_id (including "none") and label_id
    const byModAuth = await api(`/api/projects/${projectId}/items?module_id=${modAuthId}`, { token: viewer.token });
    expect(byModAuth.json.items.map((x: any) => x.id).sort()).toEqual([bug1Id, t1Id].sort());

    const byModNone = await api(`/api/projects/${projectId}/items?module_id=none`, { token: viewer.token });
    expect(byModNone.json.items.map((x: any) => x.id)).toEqual([t3Id]);

    const byLbl = await api(`/api/projects/${projectId}/items?label_id=${lblCustId}`, { token: viewer.token });
    expect(byLbl.json.items.map((x: any) => x.id)).toEqual([t1Id]);

    // 4. Bug stats includes by_module
    const stats = await api(`/api/projects/${projectId}/bug-stats`, { token: viewer.token });
    expect(stats.status).toBe(200);
    expect(stats.json.by_module).toEqual([
      { module_id: modAuthId, name: "Auth Center", total: 1, open: 1, closed: 0 },
    ]);

    // 5. Batch update: updates t1, t2, t3; skips locked resolved bug1
    const batchRes = await api(`/api/projects/${projectId}/items/batch`, {
      method: "POST",
      token: dev.token,
      body: {
        item_ids: [t1Id, t2Id, bug1Id],
        priority: "p0",
        module_id: modPayId,
        assignee_id: qa.id,
        add_label_ids: [lblDebtId],
        add_sprint_id: spId,
      },
    });
    expect(batchRes.status).toBe(200);
    expect(batchRes.json.updated_count).toBe(2);
    expect(batchRes.json.skipped).toHaveLength(1);
    expect(batchRes.json.skipped[0].id).toBe(bug1Id);
    expect(batchRes.json.skipped[0].reason).toBe("bug_resolved_locked");

    const t1After = await api(`/api/items/${t1Id}`, { token: viewer.token });
    expect(t1After.json.item.priority).toBe("p0");
    expect(t1After.json.item.module_id).toBe(modPayId);
    expect(t1After.json.item.assignee_id).toBe(qa.id);
    expect(t1After.json.item.sprint_ids).toEqual([spId]);
    expect(t1After.json.item.label_ids.sort()).toEqual([lblCustId, lblDebtId].sort());

    // Batch assign generated in-app notifications for QA
    const qaNotifs = await api("/api/notifications", { token: qa.token });
    expect(qaNotifs.json.unread_count).toBeGreaterThanOrEqual(2);

    // 6. Safe CSV export: UTF-8 BOM bytes (EF BB BF), localized headers, filter match, formula injection neutralized
    const csvZhResp = await SELF.fetch(
      `https://litelane.test/api/projects/${projectId}/items/export.csv?kind=task&module_id=${modPayId}`,
      {
        headers: {
          Authorization: `Bearer ${viewer.token}`,
          Cookie: "litelane_lang=zh",
        },
      },
    );
    expect(csvZhResp.status).toBe(200);
    expect(csvZhResp.headers.get("content-type")).toContain("text/csv");
    const csvZhBytes = new Uint8Array(await csvZhResp.arrayBuffer());
    expect(Array.from(csvZhBytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    const csvZhText = new TextDecoder("utf-8", { fatal: false, ignoreBOM: true }).decode(csvZhBytes);
    expect(csvZhText).toContain("编号,类型,标题");
    expect(csvZhText).toContain("'=CMD|' /C calc'!A0");
    expect(csvZhText).not.toContain("No module task");

    const csvEn = await api(`/api/projects/${projectId}/items/export.csv?kind=task&limit=10`, {
      token: viewer.token,
      lang: "en",
    });
    expect(csvEn.status).toBe(200);
    expect(csvEn.text).toContain("Code,Type,Title");

    // 7. Deleting module sets work_items.module_id = NULL instead of deleting work items
    expect((await api(`/api/modules/${modPayId}`, { method: "DELETE", token: adminToken })).status).toBe(200);
    const t1PostDel = await api(`/api/items/${t1Id}`, { token: viewer.token });
    expect(t1PostDel.status).toBe(200);
    expect(t1PostDel.json.item.module_id).toBeNull();
  });
});

describe("Phase 3: work logs & dual-metric sprint burndown", () => {
  it("tracks spent/remaining hours with status sync and computes dual-metric burndown series", async () => {
    let adminLogin = await api("/api/auth/login", {
      method: "POST",
      body: { username: "alice", password: "password123" },
    });
    if (adminLogin.status !== 200) {
      adminLogin = await api("/api/auth/register", {
        method: "POST",
        body: { username: "alice", password: "password123", display_name: "Alice" },
      });
    }
    expect([200, 201]).toContain(adminLogin.status);
    const adminToken = adminLogin.json.token as string;

    const createAndLogin = async (username: string, display_name: string) => {
      const u = await api("/api/users", {
        method: "POST",
        token: adminToken,
        body: { username, password: "password123", display_name },
      });
      expect(u.status).toBe(201);
      const l = await api("/api/auth/login", {
        method: "POST",
        body: { username, password: "password123" },
      });
      expect(l.status).toBe(200);
      return { id: u.json.user.id as string, token: l.json.token as string };
    };

    const dev = await createAndLogin("p3_dev", "P3 Dev");
    const dev2 = await createAndLogin("p3_dev2", "P3 Dev2");
    const viewer = await createAndLogin("p3_view", "P3 Viewer");

    const proj = await api("/api/projects", {
      method: "POST",
      token: adminToken,
      body: { key: "PH3", name: "Phase 3 Project" },
    });
    const projectId = proj.json.project.id as string;

    await api(`/api/projects/${projectId}/members`, { method: "POST", token: adminToken, body: { user_id: dev.id, role: "member" } });
    await api(`/api/projects/${projectId}/members`, { method: "POST", token: adminToken, body: { user_id: dev2.id, role: "member" } });
    await api(`/api/projects/${projectId}/members`, { method: "POST", token: adminToken, body: { user_id: viewer.id, role: "viewer" } });

    const todayIso = new Date().toISOString().slice(0, 10);
    const startIso = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
    const endIso = new Date(Date.now() + 4 * 86_400_000).toISOString().slice(0, 10);

    const sp = await api(`/api/projects/${projectId}/sprints`, {
      method: "POST",
      token: adminToken,
      body: { name: "Sprint P3", status: "active", start_date: startIso, end_date: endIso },
    });
    expect(sp.status).toBe(201);
    const spId = sp.json.sprint.id as string;

    // Task 1: 10h estimate -> remaining_hours auto-initialized to 10
    const t1 = await api(`/api/projects/${projectId}/items`, {
      method: "POST",
      token: dev.token,
      body: { kind: "task", title: "API refactor", sprint_ids: [spId], estimate_hours: 10 },
    });
    expect(t1.status).toBe(201);
    expect(t1.json.item.spent_hours).toBe(0);
    expect(t1.json.item.remaining_hours).toBe(10);
    const t1Id = t1.json.item.id as string;

    // Task 2: 6h estimate
    const t2 = await api(`/api/projects/${projectId}/items`, {
      method: "POST",
      token: dev.token,
      body: { kind: "task", title: "UI polish", sprint_ids: [spId], estimate_hours: 6 },
    });
    const t2Id = t2.json.item.id as string;

    // Validation & permission checks on work logs
    expect(
      (await api(`/api/items/${t1Id}/work-logs`, {
        method: "POST",
        token: viewer.token,
        body: { spent_hours: 2 },
      })).status,
    ).toBe(403);
    expect(
      (await api(`/api/items/${t1Id}/work-logs`, {
        method: "POST",
        token: dev.token,
        body: { spent_hours: 0 },
      })).status,
    ).toBe(400);

    // Log 3h on t1 -> remaining auto-decrements 10 -> 7
    const wl1 = await api(`/api/items/${t1Id}/work-logs`, {
      method: "POST",
      token: dev.token,
      body: { work_date: todayIso, spent_hours: 3, note: "Schema cleanup" },
    });
    expect(wl1.status).toBe(201);
    expect(wl1.json.spent_hours).toBe(3);
    expect(wl1.json.remaining_hours).toBe(7);
    const wl1Id = wl1.json.work_log.id as string;

    // Log 2h on t1 with explicit remaining_hours override -> 6h
    const wl2 = await api(`/api/items/${t1Id}/work-logs`, {
      method: "POST",
      token: dev.token,
      body: { work_date: todayIso, spent_hours: 2, remaining_hours: 6 },
    });
    expect(wl2.status).toBe(201);
    expect(wl2.json.spent_hours).toBe(5);
    expect(wl2.json.remaining_hours).toBe(6);

    // Other non-owner member cannot delete dev's work log
    expect((await api(`/api/work-logs/${wl1Id}`, { method: "DELETE", token: dev2.token })).status).toBe(403);

    // Delete wl1 -> spent_hours recalculated to 2
    const delWl1 = await api(`/api/work-logs/${wl1Id}`, { method: "DELETE", token: dev.token });
    expect(delWl1.status).toBe(200);
    expect(delWl1.json.spent_hours).toBe(2);

    // Closing t2 automatically zeroes remaining_hours
    const closeT2 = await api(`/api/items/${t2Id}`, {
      method: "PATCH",
      token: dev.token,
      body: { status: "done" },
    });
    expect(closeT2.status).toBe(200);
    expect(closeT2.json.item.remaining_hours).toBe(0);

    // Reopening t2 restores remaining_hours = estimate - spent (6)
    const reopenT2 = await api(`/api/items/${t2Id}`, {
      method: "PATCH",
      token: dev.token,
      body: { status: "in_progress" },
    });
    expect(reopenT2.status).toBe(200);
    expect(reopenT2.json.item.remaining_hours).toBe(6);

    // Close t2 again for burndown verification
    await api(`/api/items/${t2Id}`, { method: "PATCH", token: dev.token, body: { status: "done" } });

    // Item detail returns work_logs
    const t1Detail = await api(`/api/items/${t1Id}`, { token: viewer.token });
    expect(t1Detail.json.work_logs).toHaveLength(1);
    expect(t1Detail.json.work_logs[0].spent_hours).toBe(2);

    // Sprint list exposes aggregated spent_hours / remaining_hours
    const sprintsRes = await api(`/api/projects/${projectId}/sprints`, { token: viewer.token });
    const spRow = sprintsRes.json.sprints.find((s: any) => s.id === spId);
    expect(spRow.spent_hours).toBe(2);
    expect(spRow.remaining_hours).toBe(6);

    // Burndown API returns dual-metric daily points
    const bd = await api(`/api/sprints/${spId}/burndown`, { token: viewer.token });
    expect(bd.status).toBe(200);
    expect(bd.json.summary.total_items).toBe(2);
    expect(bd.json.summary.done_items).toBe(1);
    expect(bd.json.summary.remaining_items).toBe(1);
    expect(bd.json.summary.total_hours).toBe(16);
    expect(bd.json.summary.spent_hours).toBe(2);
    expect(bd.json.summary.remaining_hours).toBe(6);
    expect(bd.json.points).toHaveLength(7);

    const todayPt = bd.json.points.find((p: any) => p.date === todayIso);
    expect(todayPt).toBeTruthy();
    expect(todayPt.actual_items).toBe(1);
    expect(todayPt.actual_hours).toBe(6);
    expect(todayPt.daily_spent).toBe(2);
  });
});

describe("Phase 4: lightweight test cases, sprint runs & bug linking", () => {
  it("supports tests_enabled toggle, case CRUD, sprint sync, pass rate & failed-case bug linking", async () => {
    let adminLogin = await api("/api/auth/login", {
      method: "POST",
      body: { username: "alice", password: "password123" },
    });
    if (adminLogin.status !== 200) {
      adminLogin = await api("/api/auth/register", {
        method: "POST",
        body: { username: "alice", password: "password123", display_name: "Alice" },
      });
    }
    expect([200, 201]).toContain(adminLogin.status);
    const adminToken = adminLogin.json.token as string;

    const createAndLogin = async (username: string, display_name: string) => {
      const u = await api("/api/users", {
        method: "POST",
        token: adminToken,
        body: { username, password: "password123", display_name },
      });
      expect(u.status).toBe(201);
      const l = await api("/api/auth/login", {
        method: "POST",
        body: { username, password: "password123" },
      });
      expect(l.status).toBe(200);
      return { id: u.json.user.id as string, token: l.json.token as string };
    };

    const qa = await createAndLogin("p4_qa", "P4 QA");
    const viewer = await createAndLogin("p4_view", "P4 Viewer");

    const proj = await api("/api/projects", {
      method: "POST",
      token: adminToken,
      body: { key: "PH4", name: "Phase 4 Project" },
    });
    expect(proj.status).toBe(201);
    expect(proj.json.project.tests_enabled).toBe(1);
    const projectId = proj.json.project.id as string;

    await api(`/api/projects/${projectId}/members`, { method: "POST", token: adminToken, body: { user_id: qa.id, role: "member" } });
    await api(`/api/projects/${projectId}/members`, { method: "POST", token: adminToken, body: { user_id: viewer.id, role: "viewer" } });

    // Toggle tests_enabled off and back on
    const disableTests = await api(`/api/projects/${projectId}`, {
      method: "PATCH",
      token: adminToken,
      body: { tests_enabled: false },
    });
    expect(disableTests.status).toBe(200);
    expect(disableTests.json.project.tests_enabled).toBe(0);

    const enableTests = await api(`/api/projects/${projectId}`, {
      method: "PATCH",
      token: adminToken,
      body: { tests_enabled: true },
    });
    expect(enableTests.status).toBe(200);
    expect(enableTests.json.project.tests_enabled).toBe(1);

    // Module, Sprint, Story
    const mod = await api(`/api/projects/${projectId}/modules`, {
      method: "POST",
      token: qa.token,
      body: { name: "Checkout" },
    });
    const modId = mod.json.module.id as string;

    const sp = await api(`/api/projects/${projectId}/sprints`, {
      method: "POST",
      token: adminToken,
      body: { name: "Sprint P4", status: "active" },
    });
    const spId = sp.json.sprint.id as string;

    const story = await api(`/api/projects/${projectId}/items`, {
      method: "POST",
      token: qa.token,
      body: { kind: "story", title: "Apply coupon code", sprint_ids: [spId], module_id: modId },
    });
    const storyId = story.json.item.id as string;

    // Viewer cannot create test case
    expect(
      (await api(`/api/projects/${projectId}/test-cases`, {
        method: "POST",
        token: viewer.token,
        body: { title: "Forbidden case" },
      })).status,
    ).toBe(403);

    // QA creates two cases linked to the story
    const tc1 = await api(`/api/projects/${projectId}/test-cases`, {
      method: "POST",
      token: qa.token,
      body: {
        title: "Valid coupon applies 10% off",
        story_id: storyId,
        module_id: modId,
        priority: "p0",
        precondition: "User has items in cart",
        steps: "1. Enter SAVE10\n2. Click Apply",
        expected: "Total decreases by 10%",
      },
    });
    expect(tc1.status).toBe(201);
    expect(tc1.json.test_case.seq).toBe(1);
    const tc1Id = tc1.json.test_case.id as string;

    const tc2 = await api(`/api/projects/${projectId}/test-cases`, {
      method: "POST",
      token: qa.token,
      body: { title: "Expired coupon shows error", story_id: storyId, priority: "p1" },
    });
    expect(tc2.status).toBe(201);
    expect(tc2.json.test_case.seq).toBe(2);
    const tc2Id = tc2.json.test_case.id as string;

    // Duplicate case creates TC-3
    const tc3 = await api(`/api/test-cases/${tc1Id}/duplicate`, { method: "POST", token: qa.token });
    expect(tc3.status).toBe(201);
    expect(tc3.json.test_case.seq).toBe(3);

    // Sync sprint pulls all 3 story-linked cases idempotently
    const sync1 = await api(`/api/sprints/${spId}/test-runs/sync`, { method: "POST", token: qa.token });
    expect(sync1.status).toBe(200);
    expect(sync1.json.added).toBe(3);
    const sync2 = await api(`/api/sprints/${spId}/test-runs/sync`, { method: "POST", token: qa.token });
    expect(sync2.json.added).toBe(0);

    // Mark TC-1 failed with note, TC-2 passed
    expect(
      (await api(`/api/sprints/${spId}/test-runs/${tc1Id}`, {
        method: "PATCH",
        token: qa.token,
        body: { status: "failed", note: "Discount rounded wrong" },
      })).status,
    ).toBe(200);
    expect(
      (await api(`/api/sprints/${spId}/test-runs/${tc2Id}`, {
        method: "PATCH",
        token: qa.token,
        body: { status: "passed" },
      })).status,
    ).toBe(200);

    const runs = await api(`/api/sprints/${spId}/test-runs`, { token: viewer.token });
    expect(runs.status).toBe(200);
    expect(runs.json.summary).toEqual({
      total: 3,
      untested: 1,
      passed: 1,
      failed: 1,
      blocked: 0,
      skipped: 0,
      pass_rate: 50,
    });

    // File bug from failed TC-1 linked to story & case
    const bug = await api(`/api/projects/${projectId}/items`, {
      method: "POST",
      token: qa.token,
      body: {
        kind: "bug",
        title: "[Test Failed] TC-1 Valid coupon applies 10% off",
        parent_id: storyId,
        module_id: modId,
        case_id: tc1Id,
      },
    });
    expect(bug.status).toBe(201);
    const bugId = bug.json.item.id as string;

    // Bug detail exposes source_case
    const bugDetail = await api(`/api/items/${bugId}`, { token: viewer.token });
    expect(bugDetail.json.source_case.id).toBe(tc1Id);
    expect(bugDetail.json.source_case.seq).toBe(1);

    // Story detail exposes linked_cases with latest run status and open_bug_count
    const storyDetail = await api(`/api/items/${storyId}`, { token: viewer.token });
    expect(storyDetail.json.linked_cases).toHaveLength(3);
    const lc1 = storyDetail.json.linked_cases.find((c: any) => c.id === tc1Id);
    expect(lc1.latest_run_status).toBe("failed");
    expect(lc1.open_bug_count).toBe(1);

    // Test case detail lists derived bug
    const tc1Detail = await api(`/api/test-cases/${tc1Id}`, { token: viewer.token });
    expect(tc1Detail.json.bugs).toHaveLength(1);
    expect(tc1Detail.json.bugs[0].id).toBe(bugId);

    // Deleting TC-1 nulls bug.case_id without deleting the bug
    expect((await api(`/api/test-cases/${tc1Id}`, { method: "DELETE", token: qa.token })).status).toBe(200);
    const bugAfter = await api(`/api/items/${bugId}`, { token: viewer.token });
    expect(bugAfter.status).toBe(200);
    expect(bugAfter.json.source_case).toBeNull();
  });

  it("supports lightweight test submissions for tasks alone, zero-case flow, reject/accept/pass & notifications", async () => {
    const adminLogin = await api("/api/auth/login", {
      method: "POST",
      body: { username: "alice", password: "password123" },
    });
    expect(adminLogin.status).toBe(200);
    const adminToken = adminLogin.json.token as string;

    const createAndLogin = async (username: string, display_name: string) => {
      const u = await api("/api/users", {
        method: "POST",
        token: adminToken,
        body: { username, password: "password123", display_name },
      });
      const l = await api("/api/auth/login", {
        method: "POST",
        body: { username, password: "password123" },
      });
      return { id: u.json.user.id as string, token: l.json.token as string };
    };

    const dev = await createAndLogin("sub_dev", "Sub Dev");
    const qa = await createAndLogin("sub_qa", "Sub QA");
    const viewer = await createAndLogin("sub_view", "Sub Viewer");

    const proj = await api("/api/projects", {
      method: "POST",
      token: adminToken,
      body: { key: "SUB", name: "Submission Demo" },
    });
    const projectId = proj.json.project.id as string;
    await api(`/api/projects/${projectId}/members`, { method: "POST", token: adminToken, body: { user_id: dev.id, role: "member" } });
    await api(`/api/projects/${projectId}/members`, { method: "POST", token: adminToken, body: { user_id: qa.id, role: "member" } });
    await api(`/api/projects/${projectId}/members`, { method: "POST", token: adminToken, body: { user_id: viewer.id, role: "viewer" } });

    const sp = await api(`/api/projects/${projectId}/sprints`, {
      method: "POST",
      token: adminToken,
      body: { name: "Sprint SUB", status: "active" },
    });
    const spId = sp.json.sprint.id as string;

    const story = await api(`/api/projects/${projectId}/items`, {
      method: "POST",
      token: dev.token,
      body: { kind: "story", title: "Big payment story", sprint_ids: [spId] },
    });
    const storyId = story.json.item.id as string;

    const task1 = await api(`/api/projects/${projectId}/items`, {
      method: "POST",
      token: dev.token,
      body: { kind: "task", title: "Backend API part", parent_id: storyId, sprint_ids: [spId] },
    });
    const task1Id = task1.json.item.id as string;

    // 1. Submit task1 alone when project has ZERO test cases
    expect(
      (await api(`/api/projects/${projectId}/test-submissions`, {
        method: "POST",
        token: viewer.token,
        body: { title: "Forbidden", item_ids: [task1Id] },
      })).status,
    ).toBe(403);

    const sub1 = await api(`/api/projects/${projectId}/test-submissions`, {
      method: "POST",
      token: dev.token,
      body: {
        title: "Batch 1: API only",
        sprint_id: spId,
        env_version: "staging v1.0",
        notes: "Self-tested with Postman",
        assignee_id: qa.id,
        item_ids: [task1Id],
      },
    });
    expect(sub1.status).toBe(201);
    expect(sub1.json.submission.seq).toBe(1);
    expect(sub1.json.submission.status).toBe("pending");
    expect(sub1.json.submission.items).toHaveLength(1);
    expect(sub1.json.submission.items[0].kind).toBe("task");
    const sub1Id = sub1.json.submission.id as string;

    // QA receives test_submit notification
    const qaNotifs = await api("/api/notifications", { token: qa.token });
    expect(qaNotifs.json.unread_count).toBeGreaterThanOrEqual(1);
    expect(qaNotifs.json.notifications[0].kind).toBe("test_submit");

    // Detail works cleanly with zero cases
    const d0 = await api(`/api/test-submissions/${sub1Id}`, { token: viewer.token });
    expect(d0.status).toBe(200);
    expect(d0.json.cases).toEqual([]);

    // 2. Reject with reason -> dev gets test_reject notification
    const rej = await api(`/api/test-submissions/${sub1Id}`, {
      method: "PATCH",
      token: qa.token,
      body: { status: "rejected", reject_reason: "Smoke test 500 on staging" },
    });
    expect(rej.status).toBe(200);
    expect(rej.json.submission.status).toBe("rejected");
    expect(rej.json.submission.reject_reason).toBe("Smoke test 500 on staging");

    const devNotif1 = await api("/api/notifications", { token: dev.token });
    expect(devNotif1.json.notifications[0].kind).toBe("test_reject");

    // 3. Add a test case to parent story, then QA accepts submission with sync_cases: true
    await api(`/api/projects/${projectId}/test-cases`, {
      method: "POST",
      token: qa.token,
      body: { title: "Payment happy path", story_id: storyId },
    });

    const acc = await api(`/api/test-submissions/${sub1Id}`, {
      method: "PATCH",
      token: qa.token,
      body: { status: "testing", sync_cases: true },
    });
    expect(acc.status).toBe(200);
    expect(acc.json.submission.status).toBe("testing");
    expect(acc.json.synced_cases).toBe(1);

    // Detail now automatically surfaces parent story's test case for the submitted task
    const d1 = await api(`/api/test-submissions/${sub1Id}`, { token: viewer.token });
    expect(d1.json.cases).toHaveLength(1);
    expect(d1.json.cases[0].title).toBe("Payment happy path");

    // 4. QA marks passed -> dev gets test_pass notification
    const pass = await api(`/api/test-submissions/${sub1Id}`, {
      method: "PATCH",
      token: qa.token,
      body: { status: "passed" },
    });
    expect(pass.status).toBe(200);
    expect(pass.json.submission.status).toBe("passed");

    const devNotif2 = await api("/api/notifications", { token: dev.token });
    expect(devNotif2.json.notifications[0].kind).toBe("test_pass");

    // 5. Non-submitter member cannot delete; submitter can delete
    expect((await api(`/api/test-submissions/${sub1Id}`, { method: "DELETE", token: qa.token })).status).toBe(403);
    expect((await api(`/api/test-submissions/${sub1Id}`, { method: "DELETE", token: dev.token })).status).toBe(200);
  });
});

describe("Trash bin (soft delete, restore, settings & auto-purge)", () => {
  it("handles work item and project trash, visibility, restore, retention settings, and expiration purge", async () => {
    const adminLogin = await api("/api/auth/login", {
      method: "POST",
      body: { username: "alice", password: "password123" },
    });
    expect(adminLogin.status).toBe(200);
    const adminToken = adminLogin.json.token as string;
    const usedBefore = (await api("/api/admin/storage", { token: adminToken })).json.used_bytes as number;

    const u1 = await api("/api/users", {
      method: "POST",
      token: adminToken,
      body: { username: "tdev", password: "password123", display_name: "Dev" },
    });
    const u2 = await api("/api/users", {
      method: "POST",
      token: adminToken,
      body: { username: "tqa", password: "password123", display_name: "QA" },
    });
    const devToken = (await api("/api/auth/login", { method: "POST", body: { username: "tdev", password: "password123" } })).json.token as string;
    const qaToken = (await api("/api/auth/login", { method: "POST", body: { username: "tqa", password: "password123" } })).json.token as string;

    // Default retention is 30 days and admin can update it
    expect((await api("/api/status")).json.trash_retention_days).toBe(30);
    expect((await api("/api/admin/trash/settings", { method: "PATCH", token: devToken, body: { retention_days: 7 } })).status).toBe(403);
    expect((await api("/api/admin/trash/settings", { method: "PATCH", token: adminToken, body: { retention_days: 0 } })).status).toBe(400);
    const upd = await api("/api/admin/trash/settings", { method: "PATCH", token: adminToken, body: { retention_days: 14 } });
    expect(upd.status).toBe(200);
    expect(upd.json.retention_days).toBe(14);
    expect((await api("/api/status")).json.trash_retention_days).toBe(14);

    // Create project & members
    const proj = await api("/api/projects", { method: "POST", token: adminToken, body: { key: "TRSH", name: "Trash Proj" } });
    const projId = proj.json.project.id as string;
    await api(`/api/projects/${projId}/members`, { method: "POST", token: adminToken, body: { user_id: u1.json.user.id, role: "member" } });
    await api(`/api/projects/${projId}/members`, { method: "POST", token: adminToken, body: { user_id: u2.json.user.id, role: "viewer" } });

    // Create story, child task, and attachment on story
    const story = await api(`/api/projects/${projId}/items`, { method: "POST", token: devToken, body: { kind: "story", title: "Main Story" } });
    const storyId = story.json.item.id as string;
    const child = await api(`/api/projects/${projId}/items`, {
      method: "POST",
      token: devToken,
      body: { kind: "task", title: "Child Task", parent_id: storyId },
    });
    const childId = child.json.item.id as string;

    const form = new FormData();
    form.append("file", new File([new Uint8Array([9, 8, 7])], "spec.bin", { type: "application/octet-stream" }));
    form.append("item_id", storyId);
    const att = await api(`/api/projects/${projId}/attachments`, { method: "POST", token: devToken, form });
    const attId = att.json.attachment.id as string;

    // Soft delete story -> hidden from list, child remains, attachment inaccessible
    expect((await api(`/api/items/${storyId}`, { method: "DELETE", token: devToken })).status).toBe(200);
    expect((await api(`/api/items/${storyId}`, { token: devToken })).status).toBe(404);
    expect((await api(`/api/items/${childId}`, { token: devToken })).status).toBe(200);
    expect((await api(`/api/items/${childId}`, { token: devToken })).json.parent).toBeNull();
    expect(
      (await SELF.fetch(`https://litelane.test/api/attachments/${attId}`, {
        headers: { Authorization: `Bearer ${devToken}` },
      })).status,
    ).toBe(404);

    // Viewer cannot access project trash; dev sees own deleted story (both project-scoped and global trash list)
    expect((await api(`/api/projects/${projId}/trash`, { token: qaToken })).status).toBe(403);
    expect((await api("/api/trash/items", { token: qaToken })).json.items).toHaveLength(0);
    const devTrashAll = await api("/api/trash/items", { token: devToken });
    expect(devTrashAll.status).toBe(200);
    expect(devTrashAll.json.items.map((x: any) => x.id)).toEqual([storyId]);
    expect(devTrashAll.json.items[0].project_name).toBe("Trash Proj");
    const devTrashFiltered = await api(`/api/trash/items?project_id=${projId}`, { token: devToken });
    expect(devTrashFiltered.status).toBe(200);
    expect(devTrashFiltered.json.items.map((x: any) => x.id)).toEqual([storyId]);
    const adminTrashAll = await api("/api/trash/items", { token: adminToken });
    expect(adminTrashAll.status).toBe(200);
    expect(adminTrashAll.json.items.map((x: any) => x.id)).toContain(storyId);
    const devTrash = await api(`/api/projects/${projId}/trash`, { token: devToken });
    expect(devTrash.status).toBe(200);
    expect(devTrash.json.retention_days).toBe(14);
    expect(devTrash.json.items.map((x: any) => x.id)).toEqual([storyId]);

    // Restore story -> item, child link, and attachment all work again
    expect((await api(`/api/items/${storyId}/restore`, { method: "POST", token: devToken })).status).toBe(200);
    expect((await api(`/api/items/${storyId}`, { token: devToken })).status).toBe(200);
    expect((await api(`/api/items/${childId}`, { token: devToken })).json.parent.id).toBe(storyId);
    expect(
      (await SELF.fetch(`https://litelane.test/api/attachments/${attId}`, {
        headers: { Authorization: `Bearer ${devToken}` },
      })).status,
    ).toBe(200);

    // Trash story again, then trash project, restore project -> story stays in trash!
    expect((await api(`/api/items/${storyId}`, { method: "DELETE", token: devToken })).status).toBe(200);
    expect((await api(`/api/projects/${projId}`, { method: "DELETE", token: adminToken })).status).toBe(200);
    expect((await api(`/api/projects/${projId}`, { token: adminToken })).status).toBe(404);

    const projTrash = await api("/api/trash/projects", { token: adminToken });
    expect(projTrash.json.projects.map((p: any) => p.id)).toContain(projId);
    expect((await api(`/api/projects/${projId}/restore`, { method: "POST", token: adminToken })).status).toBe(200);
    expect((await api(`/api/projects/${projId}`, { token: adminToken })).status).toBe(200);
    expect((await api(`/api/items/${storyId}`, { token: adminToken })).status).toBe(404);
    expect((await api(`/api/projects/${projId}/trash`, { token: adminToken })).json.items.map((x: any) => x.id)).toEqual([storyId]);

    // Expire story past 14 days and run scheduled purge
    const oldTs = Date.now() - 15 * 86_400_000;
    const testEnv = env as any;
    await testEnv.DB.prepare("UPDATE work_items SET deleted_at = ? WHERE id = ?").bind(oldTs, storyId).run();
    const purged = await purgeExpiredTrash(testEnv);
    expect(purged.purged_items).toBe(1);
    expect((await api(`/api/projects/${projId}/trash`, { token: adminToken })).json.items).toHaveLength(0);
    expect((await api("/api/admin/storage", { token: adminToken })).json.used_bytes).toBe(usedBefore);

    // Sprints, test cases & test submissions trash + restore + auto-purge
    const sp = await api(`/api/projects/${projId}/sprints`, {
      method: "POST",
      token: devToken,
      body: { name: "Sprint Trash Test", status: "active" },
    });
    const spId = sp.json.sprint.id as string;
    const task2 = await api(`/api/projects/${projId}/items`, {
      method: "POST",
      token: devToken,
      body: { kind: "task", title: "Task in Sprint", sprint_id: spId },
    });
    const task2Id = task2.json.item.id as string;

    // Non-owner cannot delete sprint; owner can move to trash
    expect((await api(`/api/sprints/${spId}`, { method: "DELETE", token: devToken })).status).toBe(403);
    expect((await api(`/api/sprints/${spId}`, { method: "DELETE", token: adminToken })).status).toBe(200);
    expect((await api(`/api/projects/${projId}/sprints`, { token: devToken })).json.sprints).toHaveLength(0);
    // Task now appears in backlog filter while its sprint is trashed
    const backlogNow = await api(`/api/projects/${projId}/items?sprint_id=backlog`, { token: devToken });
    expect(backlogNow.json.items.map((x: any) => x.id)).toContain(task2Id);
    expect((await api(`/api/trash/sprints?project_id=${projId}`, { token: devToken })).status).toBe(403);
    expect((await api(`/api/trash/sprints?project_id=${projId}`, { token: adminToken })).json.sprints.map((x: any) => x.id)).toEqual([spId]);

    // Restore sprint -> item sprint association comes back intact
    expect((await api(`/api/sprints/${spId}/restore`, { method: "POST", token: adminToken })).status).toBe(200);
    expect((await api(`/api/projects/${projId}/sprints`, { token: devToken })).json.sprints.map((x: any) => x.id)).toEqual([spId]);
    expect((await api(`/api/items/${task2Id}`, { token: devToken })).json.item.sprint_ids).toEqual([spId]);

    // Test case trash & restore (preserves derived bug source_case link)
    const tc = await api(`/api/projects/${projId}/test-cases`, {
      method: "POST",
      token: devToken,
      body: { title: "Trash Case" },
    });
    const tcId = tc.json.test_case.id as string;
    const bugFromCase = await api(`/api/projects/${projId}/items`, {
      method: "POST",
      token: devToken,
      body: { kind: "bug", title: "Case Bug", case_id: tcId },
    });
    const bugFromCaseId = bugFromCase.json.item.id as string;

    expect((await api(`/api/test-cases/${tcId}`, { method: "DELETE", token: devToken })).status).toBe(200);
    expect((await api(`/api/test-cases/${tcId}`, { token: devToken })).status).toBe(404);
    expect((await api(`/api/items/${bugFromCaseId}`, { token: devToken })).json.source_case).toBeNull();
    expect((await api(`/api/trash/test-cases?project_id=${projId}`, { token: devToken })).json.test_cases.map((x: any) => x.id)).toEqual([tcId]);
    expect((await api(`/api/trash/test-cases`, { token: qaToken })).json.test_cases).toHaveLength(0);

    expect((await api(`/api/test-cases/${tcId}/restore`, { method: "POST", token: devToken })).status).toBe(200);
    expect((await api(`/api/items/${bugFromCaseId}`, { token: devToken })).json.source_case.id).toBe(tcId);

    // Test submission trash & restore
    const sub = await api(`/api/projects/${projId}/test-submissions`, {
      method: "POST",
      token: devToken,
      body: { title: "Trash Sub", item_ids: [task2Id], sprint_id: spId },
    });
    const subId = sub.json.submission.id as string;
    expect((await api(`/api/test-submissions/${subId}`, { method: "DELETE", token: devToken })).status).toBe(200);
    expect((await api(`/api/test-submissions/${subId}`, { token: devToken })).status).toBe(404);
    expect((await api(`/api/trash/test-submissions?project_id=${projId}`, { token: devToken })).json.submissions.map((x: any) => x.id)).toEqual([subId]);
    expect((await api(`/api/test-submissions/${subId}/restore`, { method: "POST", token: devToken })).status).toBe(200);
    expect((await api(`/api/test-submissions/${subId}`, { token: devToken })).status).toBe(200);

    // Trash all three, backdate past retention, and verify purgeExpiredTrash cleans them up
    expect((await api(`/api/sprints/${spId}`, { method: "DELETE", token: adminToken })).status).toBe(200);
    expect((await api(`/api/test-cases/${tcId}`, { method: "DELETE", token: devToken })).status).toBe(200);
    expect((await api(`/api/test-submissions/${subId}`, { method: "DELETE", token: devToken })).status).toBe(200);
    await testEnv.DB.batch([
      testEnv.DB.prepare("UPDATE sprints SET deleted_at = ? WHERE id = ?").bind(oldTs, spId),
      testEnv.DB.prepare("UPDATE test_cases SET deleted_at = ? WHERE id = ?").bind(oldTs, tcId),
      testEnv.DB.prepare("UPDATE test_submissions SET deleted_at = ? WHERE id = ?").bind(oldTs, subId),
    ]);
    const purged2 = await purgeExpiredTrash(testEnv);
    expect(purged2.purged_sprints).toBe(1);
    expect(purged2.purged_test_cases).toBe(1);
    expect(purged2.purged_submissions).toBe(1);
    expect((await api(`/api/items/${task2Id}`, { token: devToken })).json.item.sprint_ids).toEqual([]);
    expect((await api(`/api/items/${bugFromCaseId}`, { token: devToken })).json.item.case_id).toBeNull();
  });
});
