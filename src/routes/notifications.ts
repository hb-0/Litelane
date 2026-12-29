// In-app notifications, @mention extraction, and outbound project webhooks
// (Feishu / WeCom / DingTalk / Slack / Generic JSON with SSRF protection).

import type { Who } from "../auth";
import type { ItemKind } from "../domain";
import type { Env } from "../env";
import { fail, json, newId, now, readJson } from "../http";
import { requireProjectAccess } from "./projects";

export type NotificationKind =
  | "assigned"
  | "bug_verify"
  | "bug_reopen"
  | "mention"
  | "comment"
  | "test_submit"
  | "test_reject"
  | "test_pass";
export type WebhookProvider = "feishu" | "wecom" | "dingtalk" | "slack" | "generic";

export const WEBHOOK_PROVIDERS: readonly WebhookProvider[] = ["feishu", "wecom", "dingtalk", "slack", "generic"];
export const WEBHOOK_EVENTS: readonly NotificationKind[] = [
  "assigned",
  "bug_verify",
  "bug_reopen",
  "mention",
  "comment",
  "test_submit",
  "test_reject",
  "test_pass",
];

const NOTIF_PRIORITY: Record<NotificationKind, number> = {
  mention: 4,
  bug_verify: 3,
  bug_reopen: 3,
  test_submit: 3,
  test_reject: 3,
  test_pass: 2,
  assigned: 2,
  comment: 1,
};

const MAX_WEBHOOKS_PER_PROJECT = 10;
const WEBHOOK_TIMEOUT_MS = 5000;

interface WebhookRow {
  id: string;
  project_id: string | null;
  name: string;
  url: string;
  provider: WebhookProvider;
  secret: string;
  events: string;
  enabled: number;
  last_status: number | null;
  last_error: string | null;
  created_at: number;
  updated_at: number;
}

export interface NotificationCandidate {
  userId: string;
  kind: NotificationKind;
  snippet?: string;
}

export interface EmitNotificationParams {
  projectId: string;
  projectKey: string;
  projectName: string;
  itemId: string;
  itemSeq: number;
  itemKind: ItemKind;
  itemTitle: string;
  origin: string;
  actor: { id: string; username: string; display_name: string };
  candidates: NotificationCandidate[];
  webhookEvents: NotificationKind[];
  webhookSnippet?: string;
  assigneeName?: string | null;
}

// ---------------------------------------------------------------------------
// @mention extraction & project-scoped user resolution
// ---------------------------------------------------------------------------

/** Extract unique lowercase usernames from `@username` tokens while ignoring code blocks and email addresses. */
export function extractMentionUsernames(text: string | null | undefined): string[] {
  if (!text) return [];
  // Strip fenced code blocks and inline code spans so code snippets don't trigger mentions.
  const cleaned = text.replace(/```[\s\S]*?```/g, " ").replace(/`[^`\n]+`/g, " ");
  const out = new Set<string>();
  const re = /(^|[^a-zA-Z0-9._-])@([a-zA-Z0-9][a-zA-Z0-9._-]{1,31})(?=$|[^a-zA-Z0-9._-])/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(cleaned)) !== null) {
    out.add(m[2].toLowerCase());
    if (out.size >= 30) break;
  }
  return Array.from(out);
}

/** Resolve mentioned usernames to active user IDs who have access to the target project. */
export async function resolveMentionedUserIds(
  env: Env,
  projectId: string,
  usernames: string[],
): Promise<string[]> {
  if (usernames.length === 0) return [];
  const lower = Array.from(new Set(usernames.map((u) => u.toLowerCase()))).slice(0, 30);
  const placeholders = lower.map(() => "?").join(", ");
  const res = await env.DB.prepare(
    `SELECT u.id
       FROM users u
       LEFT JOIN project_members pm ON pm.project_id = ? AND pm.user_id = u.id
      WHERE lower(u.username) IN (${placeholders})
        AND u.disabled_at IS NULL
        AND (u.role = 'admin' OR pm.user_id IS NOT NULL)`,
  )
    .bind(projectId, ...lower)
    .all<{ id: string }>();
  return res.results.map((r) => r.id);
}

// ---------------------------------------------------------------------------
// Webhook URL validation (SSRF protection) & provider detection
// ---------------------------------------------------------------------------

function isPrivateIpv4(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const [a, b, c, d] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  if (a > 255 || b > 255 || c > 255 || d > 255) return true;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true; // Link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a >= 224) return true; // Multicast / reserved
  return false;
}

function isBlockedHost(rawHost: string): boolean {
  const host = rawHost.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".lan") ||
    host.endsWith(".home.arpa")
  ) {
    return true;
  }
  // Decimal/hex single-number IPv4 tricks (e.g., 2130706433, 0x7f000001)
  if (/^(0x[0-9a-f]+|\d+)$/i.test(host)) return true;
  if (isPrivateIpv4(host)) return true;
  // IPv6 literals: block loopback, unspecified, ULA (fc00::/7), link-local (fe80::/10), IPv4-mapped (::ffff:)
  if (host.includes(":")) {
    if (
      host === "::1" ||
      host === "::" ||
      host.startsWith("fc") ||
      host.startsWith("fd") ||
      host.startsWith("fe8") ||
      host.startsWith("fe9") ||
      host.startsWith("fea") ||
      host.startsWith("feb") ||
      host.startsWith("::ffff:")
    ) {
      return true;
    }
  }
  return false;
}

/** Validate outbound webhook URL (HTTPS only, standard port, no loopback/private hosts). */
export function validateWebhookUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 1000) {
    fail("bad_request", "Webhook 地址格式无效");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    fail("bad_request", "Webhook 地址格式无效");
  }
  if (parsed.protocol !== "https:") {
    fail("bad_request", "Webhook 地址仅支持 HTTPS 协议");
  }
  if (parsed.username || parsed.password) {
    fail("bad_request", "Webhook 地址格式无效");
  }
  if (parsed.port && parsed.port !== "443") {
    fail("bad_request", "Webhook 地址不支持自定义端口");
  }
  if (isBlockedHost(parsed.hostname)) {
    fail("bad_request", "Webhook 地址不允许指向本地或内网地址");
  }
  return parsed.toString();
}

export function detectWebhookProvider(urlStr: string): WebhookProvider {
  try {
    const host = new URL(urlStr).hostname.toLowerCase();
    if (host === "open.feishu.cn" || host === "open.larksuite.com" || host.endsWith(".feishu.cn") || host.endsWith(".larksuite.com")) {
      return "feishu";
    }
    if (host === "qyapi.weixin.qq.com") return "wecom";
    if (host === "oapi.dingtalk.com") return "dingtalk";
    if (host === "hooks.slack.com") return "slack";
  } catch {}
  return "generic";
}

function parseWebhookEvents(input: unknown): NotificationKind[] {
  if (!Array.isArray(input)) fail("bad_request", "无效的订阅事件列表");
  const out: NotificationKind[] = [];
  const seen = new Set<string>();
  for (const ev of input) {
    if (typeof ev !== "string" || !(WEBHOOK_EVENTS as readonly string[]).includes(ev)) {
      fail("bad_request", "无效的订阅事件列表");
    }
    if (!seen.has(ev)) {
      seen.add(ev);
      out.push(ev as NotificationKind);
    }
  }
  if (out.length === 0) fail("bad_request", "请至少选择一个订阅事件");
  return out;
}

function maskWebhookUrl(raw: string): string {
  try {
    const u = new URL(raw);
    for (const k of Array.from(u.searchParams.keys())) {
      const v = u.searchParams.get(k) ?? "";
      if (v.length > 8) {
        u.searchParams.set(k, `${v.slice(0, 4)}***${v.slice(-4)}`);
      }
    }
    const parts = u.pathname.split("/");
    if (parts.length > 2) {
      const last = parts[parts.length - 1];
      if (last && last.length > 10) {
        parts[parts.length - 1] = `${last.slice(0, 4)}***${last.slice(-4)}`;
        u.pathname = parts.join("/");
      }
    }
    return u.toString();
  } catch {
    return raw;
  }
}

function serializeWebhook(row: WebhookRow) {
  return {
    id: row.id,
    project_id: row.project_id,
    name: row.name,
    url_masked: maskWebhookUrl(row.url),
    provider: row.provider,
    has_secret: Boolean(row.secret),
    events: row.events
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean) as NotificationKind[],
    enabled: Boolean(row.enabled),
    last_status: row.last_status,
    last_error: row.last_error,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

// ---------------------------------------------------------------------------
// Outbound webhook payload formatting & signing
// ---------------------------------------------------------------------------

async function hmacSha256(keyStr: string, dataStr: string): Promise<ArrayBuffer> {
  const enc = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    enc.encode(keyStr),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return crypto.subtle.sign("HMAC", cryptoKey, enc.encode(dataStr));
}

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

const EVENT_LABEL_ZH: Record<NotificationKind | "test", string> = {
  assigned: "指派了工作项",
  bug_verify: "标记缺陷已解决（待复查）",
  bug_reopen: "重新激活了缺陷",
  mention: "在工作项中 @ 提及了成员",
  comment: "发表了新评论",
  test_submit: "发起了提测单",
  test_reject: "打回了提测单",
  test_pass: "标记提测通过",
  test: "发送了 Webhook 测试消息",
};

export interface WebhookMentionTarget {
  username: string;
  name: string;
  phone: string;
  im_user_id: string;
}

export interface WebhookPayloadContext {
  event: NotificationKind | "test";
  projectId: string;
  projectKey: string;
  projectName: string;
  itemCode: string;
  itemKind?: ItemKind;
  itemTitle: string;
  actorName: string;
  assigneeName?: string | null;
  snippet?: string;
  itemUrl: string;
  atTargets?: WebhookMentionTarget[];
}

export async function buildWebhookRequest(
  hook: { url: string; provider: WebhookProvider; secret: string },
  payload: WebhookPayloadContext,
): Promise<{ targetUrl: string; headers: Record<string, string>; body: string }> {
  const actionLabel = EVENT_LABEL_ZH[payload.event];
  const heading = `[${payload.projectName}] ${payload.actorName}${actionLabel}`;
  const itemLine = payload.itemCode ? `${payload.itemCode} ${payload.itemTitle}` : payload.itemTitle;
  const snippetLine = payload.snippet ? payload.snippet.slice(0, 160) : "";
  const atTargets = payload.atTargets ?? [];

  let targetUrl = hook.url;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  let bodyObj: Record<string, unknown>;

  if (hook.provider === "feishu") {
    const contentLines: Array<Array<Record<string, unknown>>> = [
      [{ tag: "text", text: `工作项：${itemLine}` }],
    ];
    if (payload.assigneeName) {
      contentLines.push([{ tag: "text", text: `负责人：${payload.assigneeName}` }]);
    }
    const feishuAts = atTargets.filter((t) => Boolean(t.im_user_id));
    if (feishuAts.length > 0) {
      const atRow: Array<Record<string, unknown>> = [{ tag: "text", text: "提醒：" }];
      for (const target of feishuAts) {
        atRow.push({ tag: "at", user_id: target.im_user_id, user_name: target.name });
        atRow.push({ tag: "text", text: " " });
      }
      contentLines.push(atRow);
    }
    if (snippetLine) {
      contentLines.push([{ tag: "text", text: `内容：${snippetLine}` }]);
    }
    if (payload.itemUrl) {
      contentLines.push([{ tag: "a", text: "点击查看详情", href: payload.itemUrl }]);
    }
    bodyObj = {
      msg_type: "post",
      content: {
        post: {
          zh_cn: {
            title: heading,
            content: contentLines,
          },
        },
      },
    };
    if (hook.secret) {
      const ts = String(Math.floor(Date.now() / 1000));
      const sig = toBase64(await hmacSha256(`${ts}\n${hook.secret}`, ""));
      bodyObj.timestamp = ts;
      bodyObj.sign = sig;
    }
  } else if (hook.provider === "wecom") {
    // WeCom official protocol:
    // - markdown only supports `<@userid>` (no phone-based mentions)
    // - text supports `mentioned_mobile_list` (phone) & `mentioned_list` (userid)
    const mentionedList = Array.from(new Set(atTargets.map((t) => t.im_user_id).filter(Boolean)));
    const mentionedMobileList = Array.from(
      new Set(atTargets.filter((t) => !t.im_user_id && t.phone).map((t) => t.phone)),
    );
    if (mentionedMobileList.length > 0) {
      const lines = [heading, `工作项：${itemLine}`];
      if (payload.assigneeName) lines.push(`负责人：${payload.assigneeName}`);
      if (snippetLine) lines.push(`内容：${snippetLine}`);
      if (payload.itemUrl) lines.push(`详情：${payload.itemUrl}`);
      const textPayload: Record<string, unknown> = {
        content: lines.join("\n"),
        mentioned_mobile_list: mentionedMobileList,
      };
      if (mentionedList.length > 0) textPayload.mentioned_list = mentionedList;
      bodyObj = { msgtype: "text", text: textPayload };
    } else {
      const lines = [`**${heading}**`, `> 工作项：${itemLine}`];
      if (payload.assigneeName) lines.push(`> 负责人：${payload.assigneeName}`);
      if (mentionedList.length > 0) {
        lines.push(`> 提醒：${mentionedList.map((uid) => `<@${uid}>`).join(" ")}`);
      }
      if (snippetLine) lines.push(`> 内容：${snippetLine}`);
      if (payload.itemUrl) lines.push(`[查看详情](${payload.itemUrl})`);
      bodyObj = {
        msgtype: "markdown",
        markdown: { content: lines.join("\n") },
      };
    }
  } else if (hook.provider === "dingtalk") {
    // DingTalk markdown requires explicit `@mobile` or `@userid` tokens in body AND `at` object.
    const atMobiles = Array.from(new Set(atTargets.map((t) => t.phone).filter(Boolean)));
    const atUserIds = Array.from(new Set(atTargets.filter((t) => !t.phone && t.im_user_id).map((t) => t.im_user_id)));
    const atTokens = [...atMobiles.map((m) => `@${m}`), ...atUserIds.map((id) => `@${id}`)];

    const lines = [`### ${heading}`, `- **工作项**：${itemLine}`];
    if (payload.assigneeName) lines.push(`- **负责人**：${payload.assigneeName}`);
    if (atTokens.length > 0) lines.push(`- **提醒**：${atTokens.join(" ")}`);
    if (snippetLine) lines.push(`- **内容**：${snippetLine}`);
    if (payload.itemUrl) lines.push(`\n[点击查看详情](${payload.itemUrl})`);
    bodyObj = {
      msgtype: "markdown",
      markdown: { title: heading, text: lines.join("\n\n") },
      ...(atTokens.length > 0 ? { at: { atMobiles, atUserIds, isAtAll: false } } : {}),
    };
    if (hook.secret) {
      const ts = String(Date.now());
      const sig = encodeURIComponent(toBase64(await hmacSha256(hook.secret, `${ts}\n${hook.secret}`)));
      const u = new URL(targetUrl);
      u.searchParams.set("timestamp", ts);
      u.searchParams.set("sign", sig);
      targetUrl = u.toString();
    }
  } else if (hook.provider === "slack") {
    const lines = [`*${heading}*`, `• ${itemLine}`];
    if (payload.assigneeName) lines.push(`• 负责人: ${payload.assigneeName}`);
    const slackAts = atTargets.filter((t) => Boolean(t.im_user_id));
    if (slackAts.length > 0) lines.push(`• 提醒: ${slackAts.map((t) => `<@${t.im_user_id}>`).join(" ")}`);
    if (snippetLine) lines.push(`> ${snippetLine}`);
    if (payload.itemUrl) lines.push(`<${payload.itemUrl}|查看详情>`);
    bodyObj = { text: lines.join("\n") };
  } else {
    bodyObj = {
      event: payload.event,
      timestamp: Date.now(),
      project: { id: payload.projectId, key: payload.projectKey, name: payload.projectName },
      item: { code: payload.itemCode, kind: payload.itemKind ?? null, title: payload.itemTitle, url: payload.itemUrl },
      actor: payload.actorName,
      assignee: payload.assigneeName ?? null,
      snippet: snippetLine,
      mentions: atTargets.map((t) => ({
        username: t.username,
        display_name: t.name,
        im_user_id: t.im_user_id || null,
      })),
    };
  }

  const body = JSON.stringify(bodyObj);
  if (hook.provider === "generic" && hook.secret) {
    headers["X-Litelane-Signature"] = `sha256=${toHex(await hmacSha256(hook.secret, body))}`;
  }
  return { targetUrl, headers, body };
}

async function deliverSingleWebhook(
  env: Env,
  hook: WebhookRow,
  payload: WebhookPayloadContext,
): Promise<{ ok: boolean; status: number; error: string | null }> {
  let status = 0;
  let error: string | null = null;
  try {
    const reqSpec = await buildWebhookRequest(hook, payload);
    const resp = await fetch(reqSpec.targetUrl, {
      method: "POST",
      headers: reqSpec.headers,
      body: reqSpec.body,
      signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
    });
    status = resp.status;
    if (!resp.ok) {
      const text = (await resp.text().catch(() => "")).trim().slice(0, 200);
      error = text || `HTTP ${status}`;
    } else {
      // Check common IM bot business error codes (Feishu/DingTalk/WeCom return HTTP 200 with non-zero errcode/code).
      const text = (await resp.text().catch(() => "")).trim();
      if (text.startsWith("{")) {
        try {
          const parsed = JSON.parse(text) as { errcode?: number; errmsg?: string; code?: number; msg?: string };
          if (typeof parsed.errcode === "number" && parsed.errcode !== 0) {
            error = `${parsed.errcode}: ${parsed.errmsg ?? "Webhook error"}`.slice(0, 200);
          } else if (typeof parsed.code === "number" && parsed.code !== 0) {
            error = `${parsed.code}: ${parsed.msg ?? "Webhook error"}`.slice(0, 200);
          }
        } catch {}
      }
    }
  } catch (e: any) {
    error = String(e?.message ?? e).slice(0, 200);
  }

  await env.DB.prepare("UPDATE project_webhooks SET last_status = ?, last_error = ?, updated_at = ? WHERE id = ?")
    .bind(status, error, now(), hook.id)
    .run()
    .catch(() => {});

  return { ok: status >= 200 && status < 300 && !error, status, error };
}

async function dispatchProjectWebhooks(
  env: Env,
  projectId: string,
  events: NotificationKind[],
  payload: Omit<WebhookPayloadContext, "event">,
): Promise<void> {
  if (events.length === 0) return;
  const rows = (
    await env.DB.prepare(
      `SELECT * FROM project_webhooks
        WHERE (project_id = ? OR project_id IS NULL) AND enabled = 1
        ORDER BY CASE WHEN project_id IS NOT NULL THEN 0 ELSE 1 END, created_at ASC`,
    )
      .bind(projectId)
      .all<WebhookRow>()
  ).results;
  if (rows.length === 0) return;

  const jobs: Promise<unknown>[] = [];
  const seenUrls = new Set<string>();
  for (const hook of rows) {
    if (seenUrls.has(hook.url)) continue;
    const subscribed = new Set(
      hook.events
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    );
    const matchedEvent = events.find((ev) => subscribed.has(ev));
    if (matchedEvent) {
      seenUrls.add(hook.url);
      jobs.push(deliverSingleWebhook(env, hook, { ...payload, event: matchedEvent }));
    }
  }
  if (jobs.length === 0) return;
  await Promise.allSettled(jobs);
}

// ---------------------------------------------------------------------------
// Unified event emitter: deduplicated in-app notifications + async webhooks
// ---------------------------------------------------------------------------

/** Deduplicate by userId (highest priority wins, never notify actor) and insert in-app notifications + schedule webhooks. */
export async function emitItemNotifications(
  env: Env,
  ctx: ExecutionContext | undefined,
  params: EmitNotificationParams,
): Promise<void> {
  const merged = new Map<string, { kind: NotificationKind; snippet: string }>();
  for (const c of params.candidates) {
    if (!c.userId || c.userId === params.actor.id) continue;
    const prev = merged.get(c.userId);
    const snippet = (c.snippet ?? "").slice(0, 120);
    if (!prev || NOTIF_PRIORITY[c.kind] > NOTIF_PRIORITY[prev.kind]) {
      merged.set(c.userId, { kind: c.kind, snippet });
    }
  }

  if (merged.size > 0) {
    const t = now();
    const stmts: D1PreparedStatement[] = [];
    for (const [userId, info] of merged.entries()) {
      stmts.push(
        env.DB.prepare(
          `INSERT INTO notifications (user_id, project_id, item_id, actor_id, kind, snippet, read_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`,
        ).bind(userId, params.projectId, params.itemId, params.actor.id, info.kind, info.snippet, t),
      );
    }
    await env.DB.batch(stmts);
  }

  if (params.webhookEvents.length === 0) return;

  // Resolve IM contact info for deduplicated recipients (never @mention the actor themselves)
  let atTargets: WebhookMentionTarget[] = [];
  if (merged.size > 0) {
    const targetIds = Array.from(merged.keys());
    const placeholders = targetIds.map(() => "?").join(", ");
    const targetRows = (
      await env.DB.prepare(
        `SELECT id, username, display_name, phone, im_user_id FROM users WHERE id IN (${placeholders}) AND disabled_at IS NULL`,
      )
        .bind(...targetIds)
        .all<{ id: string; username: string; display_name: string; phone: string; im_user_id: string }>()
    ).results;
    atTargets = targetRows.map((u) => ({
      username: u.username,
      name: u.display_name || u.username,
      phone: u.phone ?? "",
      im_user_id: u.im_user_id ?? "",
    }));
  }

  const itemUrl = params.origin
    ? `${params.origin}/?project=${encodeURIComponent(params.projectId)}&item=${encodeURIComponent(params.itemId)}`
    : "";
  const webhookPayload: Omit<WebhookPayloadContext, "event"> = {
    projectId: params.projectId,
    projectKey: params.projectKey,
    projectName: params.projectName,
    itemCode: `${params.projectKey}-${params.itemSeq}`,
    itemKind: params.itemKind,
    itemTitle: params.itemTitle,
    actorName: params.actor.display_name || params.actor.username,
    assigneeName: params.assigneeName ?? null,
    snippet: params.webhookSnippet ?? "",
    itemUrl,
    atTargets,
  };

  const promise = dispatchProjectWebhooks(env, params.projectId, params.webhookEvents, webhookPayload);
  if (ctx) {
    ctx.waitUntil(promise);
  } else {
    await promise;
  }
}

// ---------------------------------------------------------------------------
// Notification REST API handlers
// ---------------------------------------------------------------------------

export async function listNotifications(req: Request, env: Env, who: Who): Promise<Response> {
  const url = new URL(req.url);
  const unreadOnly = url.searchParams.get("unread_only") === "1" || url.searchParams.get("unread_only") === "true";
  const limit = Math.min(50, Math.max(1, Number(url.searchParams.get("limit") ?? 30) || 30));

  const where = unreadOnly
    ? "n.user_id = ? AND n.read_at IS NULL AND p.deleted_at IS NULL AND w.deleted_at IS NULL"
    : "n.user_id = ? AND p.deleted_at IS NULL AND w.deleted_at IS NULL";
  const [rowsRes, unreadRow] = await Promise.all([
    env.DB.prepare(
      `SELECT n.id, n.project_id, p.key AS project_key, p.name AS project_name,
              n.item_id, w.seq AS item_seq, w.kind AS item_kind, w.title AS item_title,
              n.actor_id, u.username AS actor_username, u.display_name AS actor_name,
              n.kind, n.snippet, n.read_at, n.created_at
         FROM notifications n
         JOIN projects p ON p.id = n.project_id
         JOIN work_items w ON w.id = n.item_id
         JOIN users u ON u.id = n.actor_id
        WHERE ${where}
        ORDER BY n.created_at DESC, n.id DESC
        LIMIT ?`,
    )
      .bind(who.user, limit)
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

  return json({
    notifications: rowsRes.results,
    unread_count: Number(unreadRow?.n ?? 0),
  });
}

export async function markNotificationsRead(req: Request, env: Env, who: Who): Promise<Response> {
  const body = await readJson<{ id?: number; all?: boolean }>(req);
  const t = now();
  if (body.all) {
    await env.DB.prepare("UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL")
      .bind(t, who.user)
      .run();
  } else if (typeof body.id === "number" && Number.isInteger(body.id) && body.id > 0) {
    await env.DB.prepare("UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ? AND read_at IS NULL")
      .bind(t, body.id, who.user)
      .run();
  } else {
    fail("bad_request", "请指定要标为已读的通知");
  }

  const unreadRow = await env.DB.prepare(
    `SELECT COUNT(*) AS n
       FROM notifications n
       JOIN projects p ON p.id = n.project_id
       JOIN work_items w ON w.id = n.item_id
      WHERE n.user_id = ? AND n.read_at IS NULL AND p.deleted_at IS NULL AND w.deleted_at IS NULL`,
  )
    .bind(who.user)
    .first<{ n: number }>();
  return json({ ok: true, unread_count: Number(unreadRow?.n ?? 0) });
}

/** Daily scheduled cleanup of read notifications older than 90 days. */
export async function cleanupOldNotifications(env: Env): Promise<void> {
  const cutoff = now() - 90 * 24 * 60 * 60 * 1000;
  await env.DB.prepare("DELETE FROM notifications WHERE read_at IS NOT NULL AND created_at < ?")
    .bind(cutoff)
    .run();
}

// ---------------------------------------------------------------------------
// Global & Project Webhook CRUD & test endpoint
// ---------------------------------------------------------------------------

async function createWebhookForScope(req: Request, env: Env, projectId: string | null): Promise<Response> {
  const countRow =
    projectId === null
      ? await env.DB.prepare("SELECT COUNT(*) AS n FROM project_webhooks WHERE project_id IS NULL").first<{ n: number }>()
      : await env.DB.prepare("SELECT COUNT(*) AS n FROM project_webhooks WHERE project_id = ?")
          .bind(projectId)
          .first<{ n: number }>();
  if (Number(countRow?.n ?? 0) >= MAX_WEBHOOKS_PER_PROJECT) {
    fail("bad_request", projectId === null ? "全局最多配置 10 个 Webhook" : "单个项目最多配置 10 个 Webhook");
  }

  const body = await readJson<{
    name?: string;
    url?: string;
    provider?: WebhookProvider | "auto";
    secret?: string;
    events?: string[];
    enabled?: boolean;
  }>(req);

  const name = (body.name ?? "").trim();
  if (!name || name.length > 60) fail("bad_request", "Webhook 名称不能为空（最多 60 字）");
  const url = validateWebhookUrl(body.url ?? "");
  let provider: WebhookProvider;
  if (!body.provider || body.provider === "auto") {
    provider = detectWebhookProvider(url);
  } else if ((WEBHOOK_PROVIDERS as readonly string[]).includes(body.provider)) {
    provider = body.provider;
  } else {
    fail("bad_request", "无效的 Webhook 平台类型");
  }

  const events = body.events !== undefined ? parseWebhookEvents(body.events) : ["assigned", "bug_verify", "bug_reopen", "mention"];
  const secret = (body.secret ?? "").trim().slice(0, 256);
  const enabled = body.enabled === false ? 0 : 1;
  const id = newId("wh_");
  const t = now();

  await env.DB.prepare(
    `INSERT INTO project_webhooks (id, project_id, name, url, provider, secret, events, enabled, last_status, last_error, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
  )
    .bind(id, projectId, name, url, provider, secret, events.join(","), enabled, t, t)
    .run();

  const row = await env.DB.prepare("SELECT * FROM project_webhooks WHERE id = ?").bind(id).first<WebhookRow>();
  return json({ webhook: serializeWebhook(row!) }, 201);
}

export async function listGlobalWebhooks(env: Env, who: Who): Promise<Response> {
  if (who.role !== "admin") fail("forbidden", "仅系统管理员可执行此操作");
  const rows = (
    await env.DB.prepare("SELECT * FROM project_webhooks WHERE project_id IS NULL ORDER BY created_at DESC")
      .all<WebhookRow>()
  ).results;
  return json({ webhooks: rows.map(serializeWebhook) });
}

export async function createGlobalWebhook(req: Request, env: Env, who: Who): Promise<Response> {
  if (who.role !== "admin") fail("forbidden", "仅系统管理员可执行此操作");
  return createWebhookForScope(req, env, null);
}

export async function listProjectWebhooks(env: Env, who: Who, projectId: string): Promise<Response> {
  await requireProjectAccess(env, projectId, who, "owner");
  const [rowsRes, globalCountRow] = await Promise.all([
    env.DB.prepare("SELECT * FROM project_webhooks WHERE project_id = ? ORDER BY created_at DESC")
      .bind(projectId)
      .all<WebhookRow>(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM project_webhooks WHERE project_id IS NULL AND enabled = 1").first<{ n: number }>(),
  ]);
  return json({
    webhooks: rowsRes.results.map(serializeWebhook),
    global_enabled_count: Number(globalCountRow?.n ?? 0),
  });
}

export async function createProjectWebhook(req: Request, env: Env, who: Who, projectId: string): Promise<Response> {
  await requireProjectAccess(env, projectId, who, "owner");
  return createWebhookForScope(req, env, projectId);
}

export async function updateProjectWebhook(req: Request, env: Env, who: Who, webhookId: string): Promise<Response> {
  const existing = await env.DB.prepare("SELECT * FROM project_webhooks WHERE id = ?").bind(webhookId).first<WebhookRow>();
  if (!existing) fail("not_found", "Webhook 不存在");
  if (existing.project_id === null) {
    if (who.role !== "admin") fail("forbidden", "仅系统管理员可执行此操作");
  } else {
    await requireProjectAccess(env, existing.project_id, who, "owner");
  }

  const body = await readJson<{
    name?: string;
    url?: string;
    provider?: WebhookProvider | "auto";
    secret?: string;
    clear_secret?: boolean;
    events?: string[];
    enabled?: boolean;
  }>(req);

  const name = body.name !== undefined ? body.name.trim() : existing.name;
  if (!name || name.length > 60) fail("bad_request", "Webhook 名称不能为空（最多 60 字）");

  const url = body.url !== undefined ? validateWebhookUrl(body.url) : existing.url;
  let provider = existing.provider;
  if (body.provider !== undefined) {
    if (body.provider === "auto") {
      provider = detectWebhookProvider(url);
    } else if ((WEBHOOK_PROVIDERS as readonly string[]).includes(body.provider)) {
      provider = body.provider;
    } else {
      fail("bad_request", "无效的 Webhook 平台类型");
    }
  } else if (body.url !== undefined) {
    provider = detectWebhookProvider(url);
  }

  const events = body.events !== undefined ? parseWebhookEvents(body.events).join(",") : existing.events;
  const secret = body.clear_secret
    ? ""
    : body.secret !== undefined && body.secret.trim() !== ""
      ? body.secret.trim().slice(0, 256)
      : existing.secret;
  const enabled = body.enabled !== undefined ? (body.enabled ? 1 : 0) : existing.enabled;
  const t = now();

  await env.DB.prepare(
    `UPDATE project_webhooks
        SET name = ?, url = ?, provider = ?, secret = ?, events = ?, enabled = ?, updated_at = ?
      WHERE id = ?`,
  )
    .bind(name, url, provider, secret, events, enabled, t, webhookId)
    .run();

  const updated = await env.DB.prepare("SELECT * FROM project_webhooks WHERE id = ?").bind(webhookId).first<WebhookRow>();
  return json({ webhook: serializeWebhook(updated!) });
}

export async function deleteProjectWebhook(env: Env, who: Who, webhookId: string): Promise<Response> {
  const existing = await env.DB.prepare("SELECT project_id FROM project_webhooks WHERE id = ?")
    .bind(webhookId)
    .first<{ project_id: string | null }>();
  if (!existing) fail("not_found", "Webhook 不存在");
  if (existing.project_id === null) {
    if (who.role !== "admin") fail("forbidden", "仅系统管理员可执行此操作");
  } else {
    await requireProjectAccess(env, existing.project_id, who, "owner");
  }

  await env.DB.prepare("DELETE FROM project_webhooks WHERE id = ?").bind(webhookId).run();
  return json({ ok: true });
}

export async function testProjectWebhook(req: Request, env: Env, who: Who, webhookId: string): Promise<Response> {
  const existing = await env.DB.prepare("SELECT * FROM project_webhooks WHERE id = ?").bind(webhookId).first<WebhookRow>();
  if (!existing) fail("not_found", "Webhook 不存在");

  let projectId = "global";
  let projectKey = "GLOBAL";
  let projectName = "Litelane 全局";
  if (existing.project_id === null) {
    if (who.role !== "admin") fail("forbidden", "仅系统管理员可执行此操作");
  } else {
    const { project } = await requireProjectAccess(env, existing.project_id, who, "owner");
    projectId = project.id;
    projectKey = project.key;
    projectName = project.name;
  }

  const origin = new URL(req.url).origin;
  const result = await deliverSingleWebhook(env, existing, {
    event: "test",
    projectId,
    projectKey,
    projectName,
    itemCode: `${projectKey}-TEST`,
    itemTitle: "Litelane Webhook 连通性测试",
    actorName: who.display_name || who.username,
    snippet:
      existing.project_id === null
        ? "如果你看到这条消息，说明全局群机器人已配置成功（对所有项目生效）。"
        : "如果你看到这条消息，说明该项目群机器人已配置成功。",
    itemUrl: `${origin}/`,
  });

  const updated = await env.DB.prepare("SELECT * FROM project_webhooks WHERE id = ?").bind(webhookId).first<WebhookRow>();
  return json({ ...result, webhook: serializeWebhook(updated!) });
}
