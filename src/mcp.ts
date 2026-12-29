// Zero-dependency stateless Streamable HTTP MCP endpoint (/api/mcp).
// Reuses existing route handlers directly so permissions, validation, bug verification
// locks, activity logs, notifications, and webhooks stay in one source of truth.

import { listUsers, type Who } from "./auth";
import type { Env } from "./env";
import { ApiError, json } from "./http";
import { detectRequestLang, localizeErrorMessage, type Lang } from "./i18n";
import {
  batchUpdateWorkItems,
  createComment,
  createWorkItem,
  createWorkLog,
  getDashboard,
  getWorkItem,
  listProjectItems,
  updateWorkItem,
} from "./routes/items";
import { createProject, getProject, listProjects, updateProject } from "./routes/projects";
import { createSprint, getSprintBurndown, listSprints, updateSprint } from "./routes/sprints";

const SUPPORTED_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const DEFAULT_PROTOCOL_VERSION = "2025-03-26";
const SERVER_INFO = { name: "litelane", version: "0.1.0" };

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

interface ToolContext {
  req: Request;
  env: Env;
  who: Who;
  ctx?: ExecutionContext;
  origin: string;
}

interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  run: (args: Record<string, unknown>, tc: ToolContext) => Promise<Response>;
}

function reqStr(args: Record<string, unknown>, key: string): string {
  const v = args[key];
  if (typeof v !== "string" || !v.trim()) {
    throw new ApiError("bad_request", `缺少必填参数: ${key}`);
  }
  return v.trim();
}

function syntheticReq(tc: ToolContext, method: string, path: string, body?: unknown): Request {
  const headers = new Headers();
  const acceptLang = tc.req.headers.get("Accept-Language");
  if (acceptLang) headers.set("Accept-Language", acceptLang);
  const cookie = tc.req.headers.get("Cookie");
  if (cookie) headers.set("Cookie", cookie);
  const init: RequestInit = { method, headers };
  if (body !== undefined) {
    headers.set("Content-Type", "application/json");
    init.body = JSON.stringify(body);
  }
  return new Request(`${tc.origin}${path}`, init);
}

function omitKeys(obj: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (!keys.includes(k)) out[k] = v;
  }
  return out;
}

const TOOLS: McpTool[] = [
  {
    name: "get_dashboard",
    description: "Get the current user's workspace overview: open item counts, assigned_to_me, pending_verify_bugs, reported_by_me, and recent_activities.",
    inputSchema: { type: "object", properties: {} },
    run: (_args, tc) => getDashboard(tc.env, tc.who),
  },
  {
    name: "list_users",
    description: "List active team members (useful for resolving assignee_id / user_id).",
    inputSchema: { type: "object", properties: {} },
    run: (_args, tc) => listUsers(tc.env, tc.who),
  },
  {
    name: "list_projects",
    description: "List projects accessible to the current user with open item counts and active sprint name.",
    inputSchema: { type: "object", properties: {} },
    run: (_args, tc) => listProjects(tc.env, tc.who),
  },
  {
    name: "get_project",
    description: "Get details, members, and item stats of a specific project.",
    inputSchema: {
      type: "object",
      properties: { project_id: { type: "string", description: "Project ID (e.g. p_...)." } },
      required: ["project_id"],
    },
    run: (args, tc) => getProject(tc.env, tc.who, reqStr(args, "project_id")),
  },
  {
    name: "create_project",
    description: "Create a new project (requires admin or project_admin role).",
    inputSchema: {
      type: "object",
      properties: {
        key: { type: "string", description: "Uppercase project key, 2-12 alphanumeric chars starting with a letter." },
        name: { type: "string", description: "Project name (max 80 chars)." },
        description: { type: "string", description: "Optional project description." },
      },
      required: ["key", "name"],
    },
    run: (args, tc) => createProject(syntheticReq(tc, "POST", "/api/projects", args), tc.env, tc.who),
  },
  {
    name: "update_project",
    description: "Update a project's name, description, status, or tests_enabled flag (requires owner or admin).",
    inputSchema: {
      type: "object",
      properties: {
        project_id: { type: "string" },
        name: { type: "string" },
        description: { type: "string" },
        status: { type: "string", enum: ["active", "archived"] },
        tests_enabled: { type: "boolean" },
      },
      required: ["project_id"],
    },
    run: (args, tc) => {
      const projectId = reqStr(args, "project_id");
      return updateProject(syntheticReq(tc, "PATCH", `/api/projects/${encodeURIComponent(projectId)}`, omitKeys(args, ["project_id"])), tc.env, tc.who, projectId);
    },
  },
  {
    name: "list_sprints",
    description: "List sprints in a project with progress and hour rollups.",
    inputSchema: {
      type: "object",
      properties: { project_id: { type: "string" } },
      required: ["project_id"],
    },
    run: (args, tc) => listSprints(tc.env, tc.who, reqStr(args, "project_id")),
  },
  {
    name: "create_sprint",
    description: "Create a new sprint in a project.",
    inputSchema: {
      type: "object",
      properties: {
        project_id: { type: "string" },
        name: { type: "string", description: "Sprint name (max 80 chars)." },
        goal: { type: "string" },
        start_date: { type: "string", description: "YYYY-MM-DD" },
        end_date: { type: "string", description: "YYYY-MM-DD" },
        status: { type: "string", enum: ["planned", "active"] },
      },
      required: ["project_id", "name"],
    },
    run: (args, tc) => {
      const projectId = reqStr(args, "project_id");
      return createSprint(
        syntheticReq(tc, "POST", `/api/projects/${encodeURIComponent(projectId)}/sprints`, omitKeys(args, ["project_id"])),
        tc.env,
        tc.who,
        projectId,
      );
    },
  },
  {
    name: "update_sprint",
    description: "Update a sprint, or close it and optionally roll over unfinished items to backlog or another open sprint.",
    inputSchema: {
      type: "object",
      properties: {
        sprint_id: { type: "string" },
        name: { type: "string" },
        goal: { type: "string" },
        start_date: { type: ["string", "null"], description: "YYYY-MM-DD or null" },
        end_date: { type: ["string", "null"], description: "YYYY-MM-DD or null" },
        status: { type: "string", enum: ["planned", "active", "closed"] },
        unfinished_action: { type: "string", enum: ["backlog", "move"] },
        target_sprint_id: { type: ["string", "null"] },
      },
      required: ["sprint_id"],
    },
    run: (args, tc) => {
      const sprintId = reqStr(args, "sprint_id");
      return updateSprint(
        syntheticReq(tc, "PATCH", `/api/sprints/${encodeURIComponent(sprintId)}`, omitKeys(args, ["sprint_id"])),
        tc.env,
        tc.who,
        sprintId,
      );
    },
  },
  {
    name: "get_sprint_burndown",
    description: "Get daily burndown chart data (remaining items and hours) for a sprint.",
    inputSchema: {
      type: "object",
      properties: { sprint_id: { type: "string" } },
      required: ["sprint_id"],
    },
    run: (args, tc) => getSprintBurndown(tc.env, tc.who, reqStr(args, "sprint_id")),
  },
  {
    name: "list_items",
    description: "Query work items (stories, tasks, bugs) in a project with optional filters and search.",
    inputSchema: {
      type: "object",
      properties: {
        project_id: { type: "string" },
        kind: { type: "string", description: "story, task, bug, or comma-separated list." },
        status: { type: "string", description: "Specific status, or 'open' / 'closed_all'." },
        sprint_id: { type: "string", description: "Sprint ID or 'backlog'." },
        module_id: { type: "string", description: "Module ID or 'none'." },
        label_id: { type: "string" },
        assignee_id: { type: "string", description: "User ID or 'unassigned'." },
        reporter_id: { type: "string" },
        parent_id: { type: "string" },
        priority: { type: "string", enum: ["p0", "p1", "p2", "p3"] },
        q: { type: "string", description: "Search keyword or item number (e.g. '12', '#12', 'PRJ-12')." },
        sort: { type: "string", enum: ["default", "picker"] },
        limit: { type: "integer", minimum: 1, maximum: 200 },
        offset: { type: "integer", minimum: 0 },
      },
      required: ["project_id"],
    },
    run: (args, tc) => {
      const projectId = reqStr(args, "project_id");
      const params = new URLSearchParams();
      for (const [k, v] of Object.entries(args)) {
        if (k === "project_id" || v === undefined || v === null || v === "") continue;
        params.set(k, String(v));
      }
      const qs = params.toString();
      const path = `/api/projects/${encodeURIComponent(projectId)}/items${qs ? `?${qs}` : ""}`;
      return listProjectItems(syntheticReq(tc, "GET", path), tc.env, tc.who, projectId);
    },
  },
  {
    name: "get_item",
    description: "Get full details of a work item including child items, comments, work logs, attachments, and activity.",
    inputSchema: {
      type: "object",
      properties: { item_id: { type: "string", description: "Work item ID (e.g. wi_...)." } },
      required: ["item_id"],
    },
    run: (args, tc) => getWorkItem(tc.env, tc.who, reqStr(args, "item_id")),
  },
  {
    name: "create_item",
    description: "Create a story, task, or bug in a project. Bugs cannot set sprint_id directly; link them to a story or task via parent_id.",
    inputSchema: {
      type: "object",
      properties: {
        project_id: { type: "string" },
        kind: { type: "string", enum: ["story", "task", "bug"] },
        title: { type: "string", description: "Max 200 chars." },
        description: { type: "string", description: "Markdown description." },
        status: { type: "string", description: "Valid status for the chosen kind." },
        priority: { type: "string", enum: ["p0", "p1", "p2", "p3"] },
        severity: { type: "string", enum: ["blocker", "critical", "normal", "minor"], description: "Bugs only." },
        parent_id: { type: ["string", "null"], description: "Parent story (for task) or story/task (for bug)." },
        sprint_id: { type: ["string", "null"] },
        sprint_ids: { type: "array", items: { type: "string" } },
        module_id: { type: ["string", "null"] },
        case_id: { type: ["string", "null"] },
        label_ids: { type: "array", items: { type: "string" } },
        assignee_id: { type: ["string", "null"] },
        estimate_hours: { type: ["number", "null"] },
        remaining_hours: { type: ["number", "null"] },
        start_date: { type: ["string", "null"], description: "YYYY-MM-DD (non-bugs)." },
        due_date: { type: ["string", "null"], description: "YYYY-MM-DD." },
      },
      required: ["project_id", "kind", "title"],
    },
    run: (args, tc) => {
      const projectId = reqStr(args, "project_id");
      return createWorkItem(
        syntheticReq(tc, "POST", `/api/projects/${encodeURIComponent(projectId)}/items`, omitKeys(args, ["project_id"])),
        tc.env,
        tc.who,
        projectId,
        tc.ctx,
      );
    },
  },
  {
    name: "update_item",
    description: "Update a work item's fields, status, or Kanban column. Respects bug verification and read-only rules.",
    inputSchema: {
      type: "object",
      properties: {
        item_id: { type: "string" },
        title: { type: "string" },
        description: { type: "string" },
        status: { type: "string" },
        kanban_column: { type: "string", enum: ["todo", "in_progress", "review", "done"] },
        priority: { type: "string", enum: ["p0", "p1", "p2", "p3"] },
        severity: { type: ["string", "null"], enum: ["blocker", "critical", "normal", "minor", null] },
        resolution: {
          type: ["string", "null"],
          enum: ["fixed", "by_design", "duplicate", "wontfix", "external", "cannot_repro", null],
        },
        parent_id: { type: ["string", "null"] },
        sprint_id: { type: ["string", "null"] },
        sprint_ids: { type: "array", items: { type: "string" } },
        module_id: { type: ["string", "null"] },
        case_id: { type: ["string", "null"] },
        label_ids: { type: "array", items: { type: "string" } },
        assignee_id: { type: ["string", "null"] },
        estimate_hours: { type: ["number", "null"] },
        remaining_hours: { type: ["number", "null"] },
        start_date: { type: ["string", "null"] },
        due_date: { type: ["string", "null"] },
        sort_order: { type: "number" },
      },
      required: ["item_id"],
    },
    run: (args, tc) => {
      const itemId = reqStr(args, "item_id");
      return updateWorkItem(
        syntheticReq(tc, "PATCH", `/api/items/${encodeURIComponent(itemId)}`, omitKeys(args, ["item_id"])),
        tc.env,
        tc.who,
        itemId,
        tc.ctx,
      );
    },
  },
  {
    name: "batch_update_items",
    description: "Batch update up to 100 work items in a project (status, priority, assignee, module, labels, sprints).",
    inputSchema: {
      type: "object",
      properties: {
        project_id: { type: "string" },
        item_ids: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 100 },
        status: { type: "string" },
        priority: { type: "string", enum: ["p0", "p1", "p2", "p3"] },
        assignee_id: { type: ["string", "null"] },
        module_id: { type: ["string", "null"] },
        add_label_ids: { type: "array", items: { type: "string" } },
        remove_label_ids: { type: "array", items: { type: "string" } },
        add_sprint_id: { type: "string" },
        remove_sprint_id: { type: "string" },
      },
      required: ["project_id", "item_ids"],
    },
    run: (args, tc) => {
      const projectId = reqStr(args, "project_id");
      return batchUpdateWorkItems(
        syntheticReq(tc, "POST", `/api/projects/${encodeURIComponent(projectId)}/items/batch`, omitKeys(args, ["project_id"])),
        tc.env,
        tc.who,
        projectId,
      );
    },
  },
  {
    name: "add_comment",
    description: "Add a Markdown comment to a work item (supports @username mentions and triggers notifications/webhooks).",
    inputSchema: {
      type: "object",
      properties: {
        item_id: { type: "string" },
        body: { type: "string", description: "Comment content (Markdown, max 20000 chars)." },
      },
      required: ["item_id", "body"],
    },
    run: (args, tc) => {
      const itemId = reqStr(args, "item_id");
      return createComment(
        syntheticReq(tc, "POST", `/api/items/${encodeURIComponent(itemId)}/comments`, { body: args.body }),
        tc.env,
        tc.who,
        itemId,
        tc.ctx,
      );
    },
  },
  {
    name: "log_work",
    description: "Log spent hours on a work item and optionally update remaining hours.",
    inputSchema: {
      type: "object",
      properties: {
        item_id: { type: "string" },
        spent_hours: { type: "number", exclusiveMinimum: 0, maximum: 1000 },
        remaining_hours: { type: ["number", "null"] },
        work_date: { type: "string", description: "YYYY-MM-DD (defaults to today)." },
        note: { type: "string", description: "Optional note (max 500 chars)." },
      },
      required: ["item_id", "spent_hours"],
    },
    run: (args, tc) => {
      const itemId = reqStr(args, "item_id");
      return createWorkLog(
        syntheticReq(tc, "POST", `/api/items/${encodeURIComponent(itemId)}/work-logs`, omitKeys(args, ["item_id"])),
        tc.env,
        tc.who,
        itemId,
      );
    },
  },
];

const TOOL_MAP = new Map<string, McpTool>(TOOLS.map((t) => [t.name, t]));

function rpcResult(id: string | number | null, result: unknown) {
  return { jsonrpc: "2.0", id, result };
}

function rpcError(id: string | number | null, code: number, message: string) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

async function handleRpcMessage(msg: unknown, tc: ToolContext, lang: Lang): Promise<Record<string, unknown> | null> {
  if (!msg || typeof msg !== "object" || Array.isArray(msg)) {
    return rpcError(null, -32600, "Invalid Request");
  }
  const req = msg as JsonRpcRequest;
  const hasId = req.id !== undefined;
  const id = req.id ?? null;

  if (req.jsonrpc !== "2.0" || typeof req.method !== "string") {
    return rpcError(id, -32600, "Invalid Request");
  }

  // Notifications carry no `id` and expect no JSON-RPC response.
  if (!hasId) {
    return null;
  }

  const method = req.method;
  const params = req.params && typeof req.params === "object" && !Array.isArray(req.params) ? req.params : {};

  if (method === "initialize") {
    const requested = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
    const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : DEFAULT_PROTOCOL_VERSION;
    return rpcResult(id, {
      protocolVersion,
      capabilities: { tools: {} },
      serverInfo: SERVER_INFO,
    });
  }

  if (method === "ping") {
    return rpcResult(id, {});
  }

  if (method === "tools/list") {
    return rpcResult(id, {
      tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
    });
  }

  if (method === "tools/call") {
    const toolName = typeof params.name === "string" ? params.name : "";
    const tool = TOOL_MAP.get(toolName);
    if (!tool) {
      return rpcError(id, -32602, `Unknown tool: ${toolName}`);
    }
    const rawArgs = params.arguments;
    if (rawArgs !== undefined && (!rawArgs || typeof rawArgs !== "object" || Array.isArray(rawArgs))) {
      return rpcError(id, -32602, "Tool arguments must be an object");
    }
    const args = (rawArgs ?? {}) as Record<string, unknown>;

    try {
      const resp = await tool.run(args, tc);
      const data = await resp.json().catch(() => null);
      if (!resp.ok) {
        const msgText = (data as any)?.error?.message ?? `HTTP ${resp.status}`;
        return rpcResult(id, {
          content: [{ type: "text", text: localizeErrorMessage(String(msgText), lang) }],
          isError: true,
        });
      }
      return rpcResult(id, {
        content: [{ type: "text", text: JSON.stringify(data) }],
      });
    } catch (e) {
      if (e instanceof ApiError) {
        return rpcResult(id, {
          content: [{ type: "text", text: localizeErrorMessage(e.message, lang) }],
          isError: true,
        });
      }
      console.error(e);
      return rpcResult(id, {
        content: [{ type: "text", text: localizeErrorMessage("服务器内部错误", lang) }],
        isError: true,
      });
    }
  }

  return rpcError(id, -32601, `Method not found: ${method}`);
}

export async function handleMcpRequest(
  req: Request,
  env: Env,
  who: Who,
  ctx?: ExecutionContext,
): Promise<Response> {
  if (req.method !== "POST") {
    return new Response("Method Not Allowed", {
      status: 405,
      headers: { Allow: "POST, OPTIONS" },
    });
  }

  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return json(rpcError(null, -32700, "Parse error"), 400);
  }

  const lang = detectRequestLang(req);
  const tc: ToolContext = { req, env, who, ctx, origin: new URL(req.url).origin };

  if (Array.isArray(payload)) {
    if (payload.length === 0) {
      return json(rpcError(null, -32600, "Invalid Request"), 400);
    }
    const responses: Record<string, unknown>[] = [];
    for (const item of payload) {
      const r = await handleRpcMessage(item, tc, lang);
      if (r) responses.push(r);
    }
    if (responses.length === 0) {
      return new Response(null, { status: 202 });
    }
    return json(responses);
  }

  const result = await handleRpcMessage(payload, tc, lang);
  if (!result) {
    return new Response(null, { status: 202 });
  }
  return json(result);
}
