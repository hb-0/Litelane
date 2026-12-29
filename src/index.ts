// Litelane Worker entrypoint:
//   /api/*     -> Bilingual REST API (Auth, Projects, Sprints, Stories/Tasks/Bugs, Kanban, Attachments)
//   /*         -> Cloudflare Workers Static Assets (SPA fallback handled by wrangler `assets`)
//   scheduled  -> Daily orphan attachment cleanup

import {
  authenticate,
  changePassword,
  createApiToken,
  createUserByAdmin,
  getMe,
  getSystemStatus,
  listApiTokens,
  listUsers,
  loginUser,
  logoutUser,
  registerUser,
  revokeApiToken,
  updateMe,
  updateUserByAdmin,
} from "./auth";
import { applyActiveStorage } from "./blobs";
import type { Env } from "./env";
import { ApiError, errorResponse, fail, json } from "./http";
import { detectRequestLang } from "./i18n";
import { handleMcpRequest } from "./mcp";
import { ensureSchema } from "./schema";
import {
  cleanupOrphanAttachments,
  deleteAttachment,
  downloadAttachment,
  uploadAttachment,
} from "./routes/attachments";
import {
  getStorageInfo,
  handleAdminStorageDeleteProfile,
  handleAdminStorageMigrate,
  handleAdminStorageSaveProfile,
  handleAdminStorageSwitch,
  handleAdminStorageTest,
} from "./routes/storage-admin";
import {
  batchUpdateWorkItems,
  createComment,
  createWorkItem,
  createWorkLog,
  deleteComment,
  deleteWorkItem,
  deleteWorkLog,
  exportProjectItemsCsv,
  getBugStats,
  getDashboard,
  getWorkItem,
  listProjectItems,
  updateWorkItem,
} from "./routes/items";
import {
  createTestSubmission,
  deleteTestSubmission,
  getTestSubmission,
  listTestSubmissions,
  updateTestSubmission,
} from "./routes/submissions";
import {
  createLabel,
  createModule,
  deleteLabel,
  deleteModule,
  listLabels,
  listModules,
  updateLabel,
  updateModule,
} from "./routes/taxonomy";
import {
  addSprintTestRuns,
  createTestCase,
  deleteTestCase,
  duplicateTestCase,
  getTestCase,
  listSprintTestRuns,
  listTestCases,
  removeSprintTestRun,
  syncSprintTestRuns,
  updateSprintTestRun,
  updateTestCase,
} from "./routes/tests";
import {
  cleanupOldNotifications,
  createGlobalWebhook,
  createProjectWebhook,
  deleteProjectWebhook,
  listGlobalWebhooks,
  listNotifications,
  listProjectWebhooks,
  markNotificationsRead,
  testProjectWebhook,
  updateProjectWebhook,
} from "./routes/notifications";
import {
  createProject,
  deleteProject,
  getProject,
  listProjects,
  removeProjectMember,
  updateProject,
  upsertProjectMember,
} from "./routes/projects";
import { createSprint, deleteSprint, getSprintBurndown, listSprints, updateSprint } from "./routes/sprints";
import {
  getTrashSettings,
  listProjectTrash,
  listTrashedItems,
  listTrashedProjects,
  listTrashedSprints,
  listTrashedTestCases,
  listTrashedTestSubmissions,
  permanentlyDeleteProject,
  permanentlyDeleteSprint,
  permanentlyDeleteTestCase,
  permanentlyDeleteTestSubmission,
  permanentlyDeleteWorkItem,
  purgeExpiredTrash,
  restoreProject,
  restoreSprint,
  restoreTestCase,
  restoreTestSubmission,
  restoreWorkItem,
  updateTrashSettings,
} from "./routes/trash";

export { Blobs } from "./blobs";
export { Limiter } from "./limiter";

function corsHeaders(env: Env, req: Request): Record<string, string> {
  const origin = req.headers.get("Origin");
  if (!origin || !env.ALLOWED_ORIGINS) return {};
  const allowed = env.ALLOWED_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean);
  if (!allowed.includes(origin) && !allowed.includes("*")) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,Authorization,MCP-Protocol-Version,Mcp-Session-Id",
    "Access-Control-Expose-Headers": "Mcp-Session-Id, Server-Timing",
    Vary: "Origin",
  };
}

function fmtDur(ms: number): string {
  return ms.toFixed(1);
}

function isSchemaMissingError(e: unknown): boolean {
  const msg = String((e as any)?.message ?? e ?? "");
  return /no such table|no such column/i.test(msg);
}

function needsStorageInit(path: string): boolean {
  return (
    path === "/api/status" ||
    path === "/api/auth/me" ||
    path === "/api/mcp" ||
    path.startsWith("/api/admin/storage") ||
    path.startsWith("/api/attachments/") ||
    path.endsWith("/permanent") ||
    /^\/api\/projects\/[^/]+\/attachments$/.test(path)
  );
}

function withTiming(resp: Response, serverTiming: string): Response {
  const next = new Response(resp.body, resp);
  next.headers.set("Server-Timing", serverTiming);
  return next;
}

function withCors(resp: Response, headers: Record<string, string>): Response {
  const keys = Object.keys(headers);
  if (keys.length === 0) return resp;
  const next = new Response(resp.body, resp);
  for (const k of keys) next.headers.set(k, headers[k]);
  return next;
}

async function routeApi(
  req: Request,
  env: Env,
  url: URL,
  ctx: ExecutionContext | undefined,
  timings: { authMs: number },
): Promise<Response> {
  const m = req.method;
  const p = url.pathname;

  // Public endpoints
  if (m === "GET" && p === "/api/health") return json({ ok: true });
  if (m === "GET" && p === "/api/status") return getSystemStatus(env);
  if (m === "POST" && p === "/api/auth/register") return registerUser(req, env);
  if (m === "POST" && p === "/api/auth/login") return loginUser(req, env);

  // Authenticated endpoints
  const tAuth = performance.now();
  const who = await authenticate(req, env, ctx);
  timings.authMs = performance.now() - tAuth;

  // MCP Streamable HTTP endpoint (stateless JSON-RPC 2.0)
  if (p === "/api/mcp") return handleMcpRequest(req, env, who, ctx);

  if (m === "POST" && p === "/api/auth/logout") return logoutUser(req, env, who);
  if (m === "GET" && p === "/api/auth/me") return getMe(env, who);
  if (m === "PATCH" && p === "/api/auth/me") return updateMe(req, env, who);
  if (m === "POST" && p === "/api/auth/password") return changePassword(req, env, who);
  if (m === "GET" && p === "/api/auth/tokens") return listApiTokens(env, who);
  if (m === "POST" && p === "/api/auth/tokens") return createApiToken(req, env, who);
  let match = p.match(/^\/api\/auth\/tokens\/([^/]+)$/);
  if (match && m === "DELETE") return revokeApiToken(env, who, match[1]);

  // Dashboard, notifications & storage
  if (m === "GET" && p === "/api/dashboard") return getDashboard(env, who);
  if (m === "GET" && p === "/api/notifications") return listNotifications(req, env, who);
  if (m === "POST" && p === "/api/notifications/read") return markNotificationsRead(req, env, who);
  if (m === "GET" && p === "/api/admin/storage") return getStorageInfo(env, who);
  if (m === "POST" && p === "/api/admin/storage/profiles") return handleAdminStorageSaveProfile(req, env, who);
  match = p.match(/^\/api\/admin\/storage\/profiles\/([^/]+)$/);
  if (match && m === "DELETE") return handleAdminStorageDeleteProfile(env, who, match[1]);
  if (m === "POST" && p === "/api/admin/storage/test") return handleAdminStorageTest(req, env, who);
  if (m === "POST" && p === "/api/admin/storage/switch") return handleAdminStorageSwitch(req, env, who);
  if (m === "POST" && p === "/api/admin/storage/migrate") return handleAdminStorageMigrate(req, env, who);
  if (m === "GET" && p === "/api/admin/webhooks") return listGlobalWebhooks(env, who);
  if (m === "POST" && p === "/api/admin/webhooks") return createGlobalWebhook(req, env, who);
  if (m === "GET" && p === "/api/admin/trash/settings") return getTrashSettings(env, who);
  if (m === "PATCH" && p === "/api/admin/trash/settings") return updateTrashSettings(req, env, who);
  if (m === "GET" && p === "/api/trash/items") return listTrashedItems(req, env, who);
  if (m === "GET" && p === "/api/trash/projects") return listTrashedProjects(env, who);
  if (m === "GET" && p === "/api/trash/sprints") return listTrashedSprints(req, env, who);
  if (m === "GET" && p === "/api/trash/test-cases") return listTrashedTestCases(req, env, who);
  if (m === "GET" && p === "/api/trash/test-submissions") return listTrashedTestSubmissions(req, env, who);

  // Users
  if (m === "GET" && p === "/api/users") return listUsers(env, who);
  if (m === "POST" && p === "/api/users") return createUserByAdmin(req, env, who);
  match = p.match(/^\/api\/users\/([^/]+)$/);
  if (match && m === "PATCH") return updateUserByAdmin(req, env, who, match[1]);

  // Projects & members
  if (m === "GET" && p === "/api/projects") return listProjects(env, who);
  if (m === "POST" && p === "/api/projects") return createProject(req, env, who);
  match = p.match(/^\/api\/projects\/([^/]+)\/restore$/);
  if (match && m === "POST") return restoreProject(env, who, match[1]);
  match = p.match(/^\/api\/projects\/([^/]+)\/permanent$/);
  if (match && m === "DELETE") return permanentlyDeleteProject(env, who, match[1]);
  match = p.match(/^\/api\/projects\/([^/]+)\/trash$/);
  if (match && m === "GET") return listProjectTrash(env, who, match[1]);
  match = p.match(/^\/api\/projects\/([^/]+)$/);
  if (match) {
    if (m === "GET") return getProject(env, who, match[1]);
    if (m === "PATCH") return updateProject(req, env, who, match[1]);
    if (m === "DELETE") return deleteProject(env, who, match[1]);
  }
  match = p.match(/^\/api\/projects\/([^/]+)\/members$/);
  if (match && m === "POST") return upsertProjectMember(req, env, who, match[1]);
  match = p.match(/^\/api\/projects\/([^/]+)\/members\/([^/]+)$/);
  if (match && m === "DELETE") return removeProjectMember(env, who, match[1], match[2]);

  // Webhooks
  match = p.match(/^\/api\/projects\/([^/]+)\/webhooks$/);
  if (match) {
    if (m === "GET") return listProjectWebhooks(env, who, match[1]);
    if (m === "POST") return createProjectWebhook(req, env, who, match[1]);
  }
  match = p.match(/^\/api\/webhooks\/([^/]+)\/test$/);
  if (match && m === "POST") return testProjectWebhook(req, env, who, match[1]);
  match = p.match(/^\/api\/webhooks\/([^/]+)$/);
  if (match) {
    if (m === "PATCH") return updateProjectWebhook(req, env, who, match[1]);
    if (m === "DELETE") return deleteProjectWebhook(env, who, match[1]);
  }

  // Sprints
  match = p.match(/^\/api\/projects\/([^/]+)\/sprints$/);
  if (match) {
    if (m === "GET") return listSprints(env, who, match[1]);
    if (m === "POST") return createSprint(req, env, who, match[1]);
  }
  match = p.match(/^\/api\/sprints\/([^/]+)\/restore$/);
  if (match && m === "POST") return restoreSprint(env, who, match[1]);
  match = p.match(/^\/api\/sprints\/([^/]+)\/permanent$/);
  if (match && m === "DELETE") return permanentlyDeleteSprint(env, who, match[1]);
  match = p.match(/^\/api\/sprints\/([^/]+)\/burndown$/);
  if (match && m === "GET") return getSprintBurndown(env, who, match[1]);
  match = p.match(/^\/api\/sprints\/([^/]+)$/);
  if (match) {
    if (m === "PATCH") return updateSprint(req, env, who, match[1]);
    if (m === "DELETE") return deleteSprint(env, who, match[1]);
  }

  // Modules & labels
  match = p.match(/^\/api\/projects\/([^/]+)\/modules$/);
  if (match) {
    if (m === "GET") return listModules(env, who, match[1]);
    if (m === "POST") return createModule(req, env, who, match[1]);
  }
  match = p.match(/^\/api\/modules\/([^/]+)$/);
  if (match) {
    if (m === "PATCH") return updateModule(req, env, who, match[1]);
    if (m === "DELETE") return deleteModule(env, who, match[1]);
  }
  match = p.match(/^\/api\/projects\/([^/]+)\/labels$/);
  if (match) {
    if (m === "GET") return listLabels(env, who, match[1]);
    if (m === "POST") return createLabel(req, env, who, match[1]);
  }
  match = p.match(/^\/api\/labels\/([^/]+)$/);
  if (match) {
    if (m === "PATCH") return updateLabel(req, env, who, match[1]);
    if (m === "DELETE") return deleteLabel(env, who, match[1]);
  }

  // Work items (Stories, Tasks, Bugs)
  match = p.match(/^\/api\/projects\/([^/]+)\/bug-stats$/);
  if (match && m === "GET") return getBugStats(req, env, who, match[1]);
  match = p.match(/^\/api\/projects\/([^/]+)\/items\/batch$/);
  if (match && m === "POST") return batchUpdateWorkItems(req, env, who, match[1]);
  match = p.match(/^\/api\/projects\/([^/]+)\/items\/export\.csv$/);
  if (match && m === "GET") return exportProjectItemsCsv(req, env, who, match[1]);
  match = p.match(/^\/api\/projects\/([^/]+)\/items$/);
  if (match) {
    if (m === "GET") return listProjectItems(req, env, who, match[1]);
    if (m === "POST") return createWorkItem(req, env, who, match[1], ctx);
  }
  match = p.match(/^\/api\/items\/([^/]+)\/restore$/);
  if (match && m === "POST") return restoreWorkItem(env, who, match[1]);
  match = p.match(/^\/api\/items\/([^/]+)\/permanent$/);
  if (match && m === "DELETE") return permanentlyDeleteWorkItem(env, who, match[1]);
  match = p.match(/^\/api\/items\/([^/]+)$/);
  if (match) {
    if (m === "GET") return getWorkItem(env, who, match[1]);
    if (m === "PATCH") return updateWorkItem(req, env, who, match[1], ctx);
    if (m === "DELETE") return deleteWorkItem(env, who, match[1]);
  }

  // Test submissions (supports stories, tasks, or mixed batches)
  match = p.match(/^\/api\/projects\/([^/]+)\/test-submissions$/);
  if (match) {
    if (m === "GET") return listTestSubmissions(req, env, who, match[1]);
    if (m === "POST") return createTestSubmission(req, env, who, match[1], ctx);
  }
  match = p.match(/^\/api\/test-submissions\/([^/]+)\/restore$/);
  if (match && m === "POST") return restoreTestSubmission(env, who, match[1]);
  match = p.match(/^\/api\/test-submissions\/([^/]+)\/permanent$/);
  if (match && m === "DELETE") return permanentlyDeleteTestSubmission(env, who, match[1]);
  match = p.match(/^\/api\/test-submissions\/([^/]+)$/);
  if (match) {
    if (m === "GET") return getTestSubmission(env, who, match[1]);
    if (m === "PATCH") return updateTestSubmission(req, env, who, match[1], ctx);
    if (m === "DELETE") return deleteTestSubmission(env, who, match[1]);
  }

  // Test cases & sprint test runs
  match = p.match(/^\/api\/projects\/([^/]+)\/test-cases$/);
  if (match) {
    if (m === "GET") return listTestCases(req, env, who, match[1]);
    if (m === "POST") return createTestCase(req, env, who, match[1]);
  }
  match = p.match(/^\/api\/test-cases\/([^/]+)\/restore$/);
  if (match && m === "POST") return restoreTestCase(env, who, match[1]);
  match = p.match(/^\/api\/test-cases\/([^/]+)\/permanent$/);
  if (match && m === "DELETE") return permanentlyDeleteTestCase(env, who, match[1]);
  match = p.match(/^\/api\/test-cases\/([^/]+)\/duplicate$/);
  if (match && m === "POST") return duplicateTestCase(env, who, match[1]);
  match = p.match(/^\/api\/test-cases\/([^/]+)$/);
  if (match) {
    if (m === "GET") return getTestCase(env, who, match[1]);
    if (m === "PATCH") return updateTestCase(req, env, who, match[1]);
    if (m === "DELETE") return deleteTestCase(env, who, match[1]);
  }
  match = p.match(/^\/api\/sprints\/([^/]+)\/test-runs\/sync$/);
  if (match && m === "POST") return syncSprintTestRuns(env, who, match[1]);
  match = p.match(/^\/api\/sprints\/([^/]+)\/test-runs\/([^/]+)$/);
  if (match) {
    if (m === "PATCH") return updateSprintTestRun(req, env, who, match[1], match[2]);
    if (m === "DELETE") return removeSprintTestRun(env, who, match[1], match[2]);
  }
  match = p.match(/^\/api\/sprints\/([^/]+)\/test-runs$/);
  if (match) {
    if (m === "GET") return listSprintTestRuns(env, who, match[1]);
    if (m === "POST") return addSprintTestRuns(req, env, who, match[1]);
  }

  // Work logs
  match = p.match(/^\/api\/items\/([^/]+)\/work-logs$/);
  if (match && m === "POST") return createWorkLog(req, env, who, match[1]);
  match = p.match(/^\/api\/work-logs\/([^/]+)$/);
  if (match && m === "DELETE") return deleteWorkLog(env, who, match[1]);

  // Comments
  match = p.match(/^\/api\/items\/([^/]+)\/comments$/);
  if (match && m === "POST") return createComment(req, env, who, match[1], ctx);
  match = p.match(/^\/api\/comments\/([^/]+)$/);
  if (match && m === "DELETE") return deleteComment(env, who, match[1]);

  // Attachments
  match = p.match(/^\/api\/projects\/([^/]+)\/attachments$/);
  if (match && m === "POST") return uploadAttachment(req, env, who, match[1]);
  match = p.match(/^\/api\/attachments\/([^/]+)$/);
  if (match) {
    if (m === "GET") return downloadAttachment(req, env, who, match[1]);
    if (m === "DELETE") return deleteAttachment(env, who, match[1]);
  }

  fail("not_found", `未知路由 ${m} ${p}`);
}

export default {
  async fetch(req: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);

    if (!url.pathname.startsWith("/api/")) {
      if (env.ASSETS) return env.ASSETS.fetch(req);
      return new Response("Not Found", { status: 404 });
    }

    const cors = corsHeaders(env, req);
    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }

    const lang = detectRequestLang(req);
    const reqStart = performance.now();
    let schemaMs = 0;
    let storageMs = 0;
    const timings = { authMs: 0 };

    const initStorageIfNeeded = async () => {
      if (!needsStorageInit(url.pathname)) return;
      const ts = performance.now();
      await applyActiveStorage(env);
      storageMs = performance.now() - ts;
    };

    const runOnce = async (): Promise<Response> => {
      await initStorageIfNeeded();
      return routeApi(req, env, url, ctx, timings);
    };

    try {
      let resp: Response;
      try {
        resp = await runOnce();
      } catch (e) {
        if (!isSchemaMissingError(e)) throw e;
        const tSchema = performance.now();
        await ensureSchema(env.DB);
        schemaMs = performance.now() - tSchema;
        resp = await runOnce();
      }
      const totalMs = performance.now() - reqStart;
      const serverTiming = [
        `schema;dur=${fmtDur(schemaMs)}${schemaMs === 0 ? ';desc="skipped"' : ""}`,
        `storage;dur=${fmtDur(storageMs)}${storageMs === 0 ? ';desc="skipped"' : ""}`,
        `auth;dur=${fmtDur(timings.authMs)}`,
        `total;dur=${fmtDur(totalMs)}`,
      ].join(", ");
      return withCors(withTiming(resp, serverTiming), cors);
    } catch (e) {
      if (e instanceof ApiError) {
        return withCors(errorResponse(e, lang), cors);
      }
      console.error(e);
      return withCors(errorResponse(new ApiError("internal", "服务器内部错误"), lang), cors);
    }
  },

  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    await ensureSchema(env.DB);
    await applyActiveStorage(env, { force: true });
    await Promise.all([cleanupOrphanAttachments(env), cleanupOldNotifications(env), purgeExpiredTrash(env)]);
  },
};
