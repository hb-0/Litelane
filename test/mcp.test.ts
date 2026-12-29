import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

async function api(
  path: string,
  opts: { method?: string; token?: string; body?: unknown; lang?: "zh" | "en" } = {},
) {
  const headers: Record<string, string> = {};
  if (opts.token) headers["Authorization"] = `Bearer ${opts.token}`;
  if (opts.lang) headers["Accept-Language"] = opts.lang === "en" ? "en-US" : "zh-CN";
  let body: BodyInit | undefined;
  if (opts.body !== undefined) {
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

async function mcp(payload: unknown, token: string, lang: "zh" | "en" = "zh") {
  return api("/api/mcp", { method: "POST", token, body: payload, lang });
}

function parseToolJson(res: any): any {
  expect(res.error).toBeUndefined();
  expect(res.result.isError).not.toBe(true);
  return JSON.parse(res.result.content[0].text);
}

describe("Personal API Tokens & MCP endpoint (/api/mcp)", () => {
  it("supports PAT lifecycle, Streamable HTTP MCP protocol, core tools, and permission boundaries", async () => {
    // 1. Unauthenticated /api/mcp is rejected
    const unauth = await api("/api/mcp", {
      method: "POST",
      body: { jsonrpc: "2.0", id: 1, method: "ping" },
    });
    expect(unauth.status).toBe(401);

    // 2. Register first user (admin) and create a viewer user
    const adminReg = await api("/api/auth/register", {
      method: "POST",
      body: { username: "admin", password: "password123", display_name: "Admin" },
    });
    expect(adminReg.status).toBe(201);
    const adminSession = adminReg.json.token;

    const viewerCreate = await api("/api/users", {
      method: "POST",
      token: adminSession,
      body: { username: "viewer", password: "password123", display_name: "Viewer", role: "member" },
    });
    expect(viewerCreate.status).toBe(201);
    const viewerId = viewerCreate.json.user.id;

    const viewerLogin = await api("/api/auth/login", {
      method: "POST",
      body: { username: "viewer", password: "password123" },
    });
    const viewerSession = viewerLogin.json.token;

    // 3. Create & list PAT (plaintext returned once, never in list)
    const patCreate = await api("/api/auth/tokens", {
      method: "POST",
      token: adminSession,
      body: { name: "Cursor MCP", expires_in_days: 30 },
    });
    expect(patCreate.status).toBe(201);
    const pat: string = patCreate.json.token;
    const patId: string = patCreate.json.api_token.id;
    expect(pat.startsWith("lt_")).toBe(true);
    expect(patCreate.json.api_token.token_prefix).toBe(pat.slice(0, 10));
    expect(patCreate.json.api_token.expires_at).toBeTypeOf("number");

    const patList = await api("/api/auth/tokens", { token: adminSession });
    expect(patList.status).toBe(200);
    expect(patList.json.tokens).toHaveLength(1);
    expect(patList.json.tokens[0].id).toBe(patId);
    expect(JSON.stringify(patList.json)).not.toContain(pat);

    // 4. PAT cannot manage tokens or change password
    expect((await api("/api/auth/tokens", { token: pat })).status).toBe(403);
    expect(
      (await api("/api/auth/tokens", { method: "POST", token: pat, body: { name: "Nested" } })).status,
    ).toBe(403);
    expect(
      (await api(`/api/auth/tokens/${patId}`, { method: "DELETE", token: pat })).status,
    ).toBe(403);
    expect(
      (
        await api("/api/auth/password", {
          method: "POST",
          token: pat,
          body: { old_password: "password123", new_password: "newpassword123" },
        })
      ).status,
    ).toBe(403);

    // 5. Stateless Streamable HTTP rejects GET/DELETE with 405
    expect((await api("/api/mcp", { method: "GET", token: pat })).status).toBe(405);
    expect((await api("/api/mcp", { method: "DELETE", token: pat })).status).toBe(405);

    // 6. Initialize, notification, ping, batch
    const init = await mcp(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "vitest", version: "1.0.0" },
        },
      },
      pat,
    );
    expect(init.status).toBe(200);
    expect(init.json.result.protocolVersion).toBe("2025-03-26");
    expect(init.json.result.capabilities.tools).toEqual({});
    expect(init.json.result.serverInfo.name).toBe("litelane");

    const notif = await mcp({ jsonrpc: "2.0", method: "notifications/initialized" }, pat);
    expect(notif.status).toBe(202);
    expect(notif.text).toBe("");

    const batch = await mcp(
      [
        { jsonrpc: "2.0", method: "notifications/initialized" },
        { jsonrpc: "2.0", id: "p1", method: "ping" },
      ],
      pat,
    );
    expect(batch.status).toBe(200);
    expect(batch.json).toEqual([{ jsonrpc: "2.0", id: "p1", result: {} }]);

    // 7. tools/list contains core 17 tools and excludes destructive/admin tools
    const listTools = await mcp({ jsonrpc: "2.0", id: 2, method: "tools/list" }, pat);
    const toolNames: string[] = listTools.json.result.tools.map((t: any) => t.name);
    expect(toolNames).toHaveLength(17);
    expect(toolNames).toContain("create_item");
    expect(toolNames).toContain("batch_update_items");
    expect(toolNames).toContain("log_work");
    expect(toolNames).toContain("get_sprint_burndown");
    for (const forbidden of ["delete_project", "delete_item", "delete_sprint", "delete_comment", "manage_users"]) {
      expect(toolNames).not.toContain(forbidden);
    }

    // 8. Core workflow via MCP tool calls
    const callTool = async (name: string, args: Record<string, unknown> = {}, token = pat, lang: "zh" | "en" = "zh") => {
      const r = await mcp({ jsonrpc: "2.0", id: 10, method: "tools/call", params: { name, arguments: args } }, token, lang);
      expect(r.status).toBe(200);
      return r.json;
    };

    const projData = parseToolJson(await callTool("create_project", { key: "MCP", name: "MCP Demo" }));
    const projectId = projData.project.id;
    expect(parseToolJson(await callTool("list_projects")).projects).toHaveLength(1);
    expect(parseToolJson(await callTool("get_project", { project_id: projectId })).project.key).toBe("MCP");
    expect(
      parseToolJson(await callTool("update_project", { project_id: projectId, description: "Updated via MCP" })).project
        .description,
    ).toBe("Updated via MCP");

    const sprintData = parseToolJson(
      await callTool("create_sprint", {
        project_id: projectId,
        name: "Sprint 1",
        status: "active",
        start_date: "2026-12-20",
        end_date: "2026-12-31",
      }),
    );
    const sprintId = sprintData.sprint.id;
    expect(parseToolJson(await callTool("list_sprints", { project_id: projectId })).sprints).toHaveLength(1);

    const storyData = parseToolJson(
      await callTool("create_item", {
        project_id: projectId,
        kind: "story",
        title: "Implement MCP server",
        sprint_id: sprintId,
        estimate_hours: 8,
      }),
    );
    const storyId = storyData.item.id;

    const bugData = parseToolJson(
      await callTool("create_item", {
        project_id: projectId,
        kind: "bug",
        title: "Handle empty batch",
        parent_id: storyId,
        severity: "normal",
      }),
    );
    const bugId = bugData.item.id;

    const itemsRes = parseToolJson(await callTool("list_items", { project_id: projectId, q: "MCP" }));
    expect(itemsRes.total).toBe(1);
    expect(itemsRes.items[0].id).toBe(storyId);

    const updatedStory = parseToolJson(
      await callTool("update_item", { item_id: storyId, kanban_column: "in_progress" }),
    );
    expect(updatedStory.item.status).toBe("in_progress");

    const batchRes = parseToolJson(
      await callTool("batch_update_items", { project_id: projectId, item_ids: [storyId, bugId], priority: "p1" }),
    );
    expect(batchRes.updated_count).toBe(2);

    const commentRes = parseToolJson(await callTool("add_comment", { item_id: storyId, body: "Looks good via MCP" }));
    expect(commentRes.comment.body).toBe("Looks good via MCP");

    const workRes = parseToolJson(
      await callTool("log_work", { item_id: storyId, spent_hours: 2.5, work_date: "2026-12-29", note: "Coding" }),
    );
    expect(workRes.spent_hours).toBe(2.5);
    expect(workRes.remaining_hours).toBe(5.5);

    const itemDetail = parseToolJson(await callTool("get_item", { item_id: storyId }));
    expect(itemDetail.comments).toHaveLength(1);
    expect(itemDetail.work_logs).toHaveLength(1);

    const burndown = parseToolJson(await callTool("get_sprint_burndown", { sprint_id: sprintId }));
    expect(burndown.summary.total_items).toBe(2);

    expect(parseToolJson(await callTool("get_dashboard")).counts.unread_notifications).toBe(0);
    expect(parseToolJson(await callTool("list_users")).users.length).toBeGreaterThanOrEqual(2);

    // 9. Validation & unknown tool errors (including EN localization)
    const missingArg = await callTool("get_project", {}, pat, "en");
    expect(missingArg.result.isError).toBe(true);
    expect(missingArg.result.content[0].text).toContain("Missing required parameter");

    const unknownTool = await callTool("delete_project", { project_id: projectId });
    expect(unknownTool.error.code).toBe(-32602);

    // 10. Viewer role enforcement via PAT
    await api(`/api/projects/${projectId}/members`, {
      method: "POST",
      token: adminSession,
      body: { user_id: viewerId, role: "viewer" },
    });
    const viewerPat = (
      await api("/api/auth/tokens", { method: "POST", token: viewerSession, body: { name: "Viewer MCP" } })
    ).json.token;
    expect(parseToolJson(await callTool("list_items", { project_id: projectId }, viewerPat)).total).toBe(2);
    const viewerWrite = await callTool(
      "create_item",
      { project_id: projectId, kind: "task", title: "Forbidden" },
      viewerPat,
      "en",
    );
    expect(viewerWrite.result.isError).toBe(true);
    expect(viewerWrite.result.content[0].text).toContain("Viewers cannot modify");

    // 11. Revoking the PAT immediately invalidates MCP access
    const revoke = await api(`/api/auth/tokens/${patId}`, { method: "DELETE", token: adminSession });
    expect(revoke.status).toBe(200);
    expect((await mcp({ jsonrpc: "2.0", id: 99, method: "ping" }, pat)).status).toBe(401);
  });
});
