import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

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

    // Project owner (Bob) deletes his own project
    expect((await api(`/api/projects/${bobProjId}`, { method: "DELETE", token: bobToken })).status).toBe(200);
    expect((await api(`/api/projects/${bobProjId}`, { token: adminToken })).status).toBe(404);
    expect((await api(`/api/items/${bobItemId}`, { token: adminToken })).status).toBe(404);
    expect(
      (await SELF.fetch(`https://litelane.test/api/attachments/${bobAttId}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      })).status,
    ).toBe(404);

    // Storage quota reflects deleted project's attachments are purged
    const storageAfter = await api("/api/admin/storage", { token: adminToken });
    expect(storageAfter.status).toBe(200);
    expect(storageAfter.json.used_bytes).toBe(0);
    expect(storageAfter.json.file_count).toBe(0);

    // System admin can delete the initial project too
    expect((await api(`/api/projects/${projectId}`, { method: "DELETE", token: adminToken })).status).toBe(200);
    expect((await api(`/api/projects/${projectId}`, { token: adminToken })).status).toBe(404);
  });
});
