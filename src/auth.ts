// Authentication, session cookies/tokens, and system user administration.

import type { Env } from "./env";
import { storageBackend } from "./blobs";
import { fail, hashPassword, json, newId, now, readJson, sha256hex, verifyPassword } from "./http";
import { clientIp, limitAuth } from "./limiter";
import { getTrashRetentionDays } from "./routes/trash";

export const SESSION_COOKIE = "litelane_session";
const SESSION_TTL_MS = 30 * 24 * 3_600_000; // 30 days
const LAST_SEEN_STEP_MS = 3_600_000;
const SESSION_CACHE_TTL_MS = 60_000;
const SESSION_CACHE_MAX = 512;
const DUMMY_HASH =
  "pbkdf2$100000$00000000000000000000000000000000$0000000000000000000000000000000000000000000000000000000000000000";

interface CachedAuthEntry {
  who: Who;
  lastSeen: number;
  expiresAt: number | null;
  until: number;
}
const authCache = new Map<string, CachedAuthEntry>();

export function invalidateAuthCacheByHash(tokenHash?: string | null): void {
  if (!tokenHash) return;
  authCache.delete(tokenHash);
}

export function invalidateUserAuthCache(userId: string): void {
  for (const [k, v] of authCache) {
    if (v.who.user === userId) authCache.delete(k);
  }
}

export function invalidateApiTokenCacheById(tokenId: string): void {
  for (const [k, v] of authCache) {
    if (v.who.via === "token" && v.who.session === tokenId) authCache.delete(k);
  }
}

function setAuthCache(hash: string, who: Who, lastSeen: number, expiresAt: number | null): void {
  if (authCache.size >= SESSION_CACHE_MAX) authCache.clear();
  authCache.set(hash, {
    who,
    lastSeen,
    expiresAt,
    until: now() + SESSION_CACHE_TTL_MS,
  });
}

export type SystemRole = "admin" | "project_admin" | "member";
export const SYSTEM_ROLES: readonly SystemRole[] = ["admin", "project_admin", "member"];

export function isSystemRole(v: unknown): v is SystemRole {
  return typeof v === "string" && (SYSTEM_ROLES as readonly string[]).includes(v);
}

export interface PublicUser {
  id: string;
  username: string;
  display_name: string;
  email: string;
  phone: string;
  im_user_id: string;
  role: SystemRole;
  disabled_at: number | null;
  created_at: number;
}

export interface Who {
  user: string;
  username: string;
  display_name: string;
  role: SystemRole;
  session: string;
  via?: "session" | "token";
}

export const API_TOKEN_PREFIX = "lt_";
const MAX_API_TOKENS_PER_USER = 20;
const DAY_MS = 86_400_000;

interface UserRow extends PublicUser {
  password_hash: string;
}

export function maxStorageBytes(env: Env): number {
  const n = Number(env.MAX_STORAGE_BYTES);
  if (Number.isSafeInteger(n) && n > 0) return n;
  return storageBackend(env) === "do" ? 4_294_967_296 : 9_663_676_416;
}

export function maxAttachmentBytes(env: Env): number {
  const n = Number(env.MAX_ATTACHMENT_BYTES);
  if (Number.isSafeInteger(n) && n > 0) return n;
  return storageBackend(env) === "do" ? 10_485_760 : 26_214_400;
}

export function validUsername(s: unknown): s is string {
  return typeof s === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]{1,31}$/.test(s);
}

export function validPassword(s: unknown): s is string {
  return typeof s === "string" && s.length >= 6 && s.length <= 128;
}

export function normalizePhone(raw: unknown): string {
  if (raw === undefined || raw === null) return "";
  if (typeof raw !== "string") fail("bad_request", "手机号格式无效");
  const cleaned = raw.trim().replace(/[\s-]+/g, "");
  if (!cleaned) return "";
  if (!/^\+?\d{5,20}$/.test(cleaned)) {
    fail("bad_request", "手机号格式无效");
  }
  return cleaned;
}

export function normalizeImUserId(raw: unknown): string {
  if (raw === undefined || raw === null) return "";
  if (typeof raw !== "string") fail("bad_request", "IM 成员 ID 格式无效");
  const cleaned = raw.trim();
  if (!cleaned) return "";
  if (cleaned.length > 64 || /[\s<>]/.test(cleaned)) {
    fail("bad_request", "IM 成员 ID 格式无效");
  }
  return cleaned;
}

export function parseCookie(req: Request, name: string): string | null {
  const raw = req.headers.get("Cookie");
  if (!raw) return null;
  for (const part of raw.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === name) return decodeURIComponent(part.slice(eq + 1).trim());
  }
  return null;
}

export function sessionCookieHeader(req: Request, token: string, maxAgeSec = Math.floor(SESSION_TTL_MS / 1000)): string {
  const secure = new URL(req.url).protocol === "https:" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure}`;
}

export function clearCookieHeader(req: Request): string {
  const secure = new URL(req.url).protocol === "https:" ? "; Secure" : "";
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

function toPublic(r: UserRow): PublicUser {
  return {
    id: r.id,
    username: r.username,
    display_name: r.display_name,
    email: r.email,
    phone: r.phone ?? "",
    im_user_id: r.im_user_id ?? "",
    role: r.role,
    disabled_at: r.disabled_at,
    created_at: r.created_at,
  };
}

async function createSession(env: Env, userId: string): Promise<string> {
  const token = newId("s_");
  const hash = await sha256hex(token);
  const t = now();
  await env.DB.prepare(
    "INSERT INTO sessions (token_hash, user_id, created_at, last_seen, expires_at) VALUES (?, ?, ?, ?, ?)",
  )
    .bind(hash, userId, t, t, t + SESSION_TTL_MS)
    .run();
  return token;
}

export async function getSystemStatus(env: Env): Promise<Response> {
  const [row, trashRetentionDays] = await Promise.all([
    env.DB.prepare("SELECT COUNT(*) AS n FROM users").first<{ n: number }>(),
    getTrashRetentionDays(env),
  ]);
  const initialized = Number(row?.n ?? 0) > 0;
  return json({
    initialized,
    signup: (env.SIGNUP ?? "closed").toLowerCase() === "open" ? "open" : "closed",
    storage_backend: storageBackend(env),
    max_attachment_bytes: maxAttachmentBytes(env),
    max_storage_bytes: maxStorageBytes(env),
    trash_retention_days: trashRetentionDays,
  });
}

export async function registerUser(req: Request, env: Env): Promise<Response> {
  await limitAuth(env, clientIp(req), "register");
  const body = await readJson<{ username?: string; password?: string; display_name?: string; email?: string }>(req);
  const username = body.username?.trim() ?? "";
  if (!validUsername(username)) {
    fail("bad_request", "用户名需为 2-32 位字母、数字、点、下划线或短横线，且以字母或数字开头");
  }
  if (!validPassword(body.password)) {
    fail("bad_request", "密码长度需在 6-128 个字符之间");
  }

  const countRow = await env.DB.prepare("SELECT COUNT(*) AS n FROM users").first<{ n: number }>();
  const isFirst = Number(countRow?.n ?? 0) === 0;
  const signupOpen = (env.SIGNUP ?? "closed").toLowerCase() === "open";
  if (!isFirst && !signupOpen) {
    fail("forbidden", "当前服务器已关闭公开注册");
  }

  const id = newId("u_");
  const t = now();
  const role: SystemRole = isFirst ? "admin" : "member";
  const displayName = (body.display_name ?? "").trim().slice(0, 64) || username;
  const email = (body.email ?? "").trim().slice(0, 128);
  const passwordHash = await hashPassword(body.password);

  try {
    await env.DB.prepare(
      `INSERT INTO users (id, username, display_name, email, password_hash, role, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(id, username, displayName, email, passwordHash, role, t, t)
      .run();
  } catch (e: any) {
    if (String(e?.message ?? e).includes("UNIQUE")) {
      fail("conflict", "该用户名已被注册");
    }
    throw e;
  }

  const token = await createSession(env, id);
  return json(
    {
      user: {
        id,
        username,
        display_name: displayName,
        email,
        phone: "",
        im_user_id: "",
        role,
        disabled_at: null,
        created_at: t,
      },
      token,
    },
    201,
    { "Set-Cookie": sessionCookieHeader(req, token) },
  );
}

export async function loginUser(req: Request, env: Env): Promise<Response> {
  await limitAuth(env, clientIp(req), "login");
  const body = await readJson<{ username?: string; password?: string }>(req);
  const username = body.username?.trim() ?? "";
  const password = body.password ?? "";
  if (!username || !password) {
    fail("bad_request", "请输入用户名和密码");
  }

  const row = await env.DB.prepare(
    "SELECT id, username, display_name, email, phone, im_user_id, password_hash, role, disabled_at, created_at FROM users WHERE username = ?",
  )
    .bind(username)
    .first<UserRow>();

  const ok = await verifyPassword(password, row?.password_hash ?? DUMMY_HASH);
  if (!row || !ok) {
    fail("unauthorized", "用户名或密码错误");
  }
  if (row.disabled_at) {
    fail("forbidden", "账号已被禁用");
  }

  const token = await createSession(env, row.id);
  return json({ user: toPublic(row), token }, 200, { "Set-Cookie": sessionCookieHeader(req, token) });
}

export async function authenticate(req: Request, env: Env, ctx?: ExecutionContext): Promise<Who> {
  const auth = req.headers.get("Authorization");
  let token: string | null = null;
  if (auth?.startsWith("Bearer ")) {
    token = auth.slice(7).trim();
  } else {
    token = parseCookie(req, SESSION_COOKIE);
  }
  if (!token) fail("unauthorized", "请先登录");

  const hash = await sha256hex(token);
  const t = now();
  const isApiToken = token.startsWith(API_TOKEN_PREFIX);

  const cached = authCache.get(hash);
  if (cached && cached.until > t && (cached.expiresAt === null || cached.expiresAt >= t)) {
    if (t - cached.lastSeen > LAST_SEEN_STEP_MS) {
      cached.lastSeen = t;
      const updatePromise = isApiToken
        ? env.DB.prepare("UPDATE api_tokens SET last_used_at = ? WHERE id = ?").bind(t, cached.who.session).run()
        : env.DB.prepare("UPDATE sessions SET last_seen = ?, expires_at = ? WHERE token_hash = ?")
            .bind(t, t + SESSION_TTL_MS, hash)
            .run();
      if (ctx) ctx.waitUntil(updatePromise.catch(() => {}));
      else await updatePromise.catch(() => {});
    }
    return cached.who;
  }

  if (isApiToken) {
    const row = await env.DB.prepare(
      `SELECT t.id, t.expires_at, t.revoked_at, t.last_used_at,
              u.id AS user_id, u.username, u.display_name, u.role, u.disabled_at
         FROM api_tokens t
         JOIN users u ON u.id = t.user_id
        WHERE t.token_hash = ?`,
    )
      .bind(hash)
      .first<{
        id: string;
        expires_at: number | null;
        revoked_at: number | null;
        last_used_at: number | null;
        user_id: string;
        username: string;
        display_name: string;
        role: SystemRole;
        disabled_at: number | null;
      }>();

    if (!row || row.revoked_at || (row.expires_at !== null && row.expires_at < t)) {
      fail("unauthorized", "API Token 无效或已失效");
    }
    if (row.disabled_at) {
      fail("forbidden", "账号已被禁用");
    }
    let lastUsed = row.last_used_at ?? 0;
    if (row.last_used_at === null || t - row.last_used_at > LAST_SEEN_STEP_MS) {
      lastUsed = t;
      const upd = env.DB.prepare("UPDATE api_tokens SET last_used_at = ? WHERE id = ?").bind(t, row.id).run();
      if (ctx) ctx.waitUntil(upd.catch(() => {}));
      else await upd;
    }
    const who: Who = {
      user: row.user_id,
      username: row.username,
      display_name: row.display_name,
      role: row.role,
      session: row.id,
      via: "token",
    };
    setAuthCache(hash, who, lastUsed, row.expires_at);
    return who;
  }

  const row = await env.DB.prepare(
    `SELECT s.token_hash, s.expires_at, s.revoked_at, s.last_seen,
            u.id AS user_id, u.username, u.display_name, u.role, u.disabled_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?`,
  )
    .bind(hash)
    .first<{
      token_hash: string;
      expires_at: number;
      revoked_at: number | null;
      last_seen: number;
      user_id: string;
      username: string;
      display_name: string;
      role: SystemRole;
      disabled_at: number | null;
    }>();

  if (!row || row.revoked_at || row.expires_at < t) {
    fail("unauthorized", "登录状态已失效，请重新登录");
  }
  if (row.disabled_at) {
    fail("forbidden", "账号已被禁用");
  }

  let lastSeen = row.last_seen;
  if (t - row.last_seen > LAST_SEEN_STEP_MS) {
    lastSeen = t;
    const upd = env.DB.prepare("UPDATE sessions SET last_seen = ?, expires_at = ? WHERE token_hash = ?")
      .bind(t, t + SESSION_TTL_MS, hash)
      .run();
    if (ctx) ctx.waitUntil(upd.catch(() => {}));
    else await upd;
  }

  const who: Who = {
    user: row.user_id,
    username: row.username,
    display_name: row.display_name,
    role: row.role,
    session: row.token_hash,
    via: "session",
  };
  setAuthCache(hash, who, lastSeen, row.expires_at);
  return who;
}

export async function logoutUser(req: Request, env: Env, who: Who): Promise<Response> {
  if (who.via !== "token") {
    invalidateAuthCacheByHash(who.session);
    await env.DB.prepare("UPDATE sessions SET revoked_at = ? WHERE token_hash = ?").bind(now(), who.session).run();
  }
  return json({ ok: true }, 200, { "Set-Cookie": clearCookieHeader(req) });
}

function requireSessionAuth(who: Who): void {
  if (who.via === "token") {
    fail("forbidden", "请使用网页登录会话执行此操作，API Token 暂不支持");
  }
}

export async function listApiTokens(env: Env, who: Who): Promise<Response> {
  requireSessionAuth(who);
  const rows = (
    await env.DB.prepare(
      `SELECT id, name, token_prefix, last_used_at, expires_at, created_at
         FROM api_tokens
        WHERE user_id = ? AND revoked_at IS NULL
        ORDER BY created_at DESC`,
    )
      .bind(who.user)
      .all()
  ).results;
  return json({ tokens: rows });
}

export async function createApiToken(req: Request, env: Env, who: Who): Promise<Response> {
  requireSessionAuth(who);
  const body = await readJson<{ name?: string; expires_in_days?: number | null }>(req);
  const name = (body.name ?? "").trim();
  if (!name || name.length > 64) {
    fail("bad_request", "Token 名称不能为空（最多 64 字）");
  }

  const t = now();
  let expiresAt: number | null = null;
  if (body.expires_in_days !== undefined && body.expires_in_days !== null && Number(body.expires_in_days) !== 0) {
    const days = Number(body.expires_in_days);
    if (!Number.isInteger(days) || days < 1 || days > 3650) {
      fail("bad_request", "有效期需为 1-3650 天的整数（或留空表示长期有效）");
    }
    expiresAt = t + days * DAY_MS;
  }

  const countRow = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM api_tokens WHERE user_id = ? AND revoked_at IS NULL",
  )
    .bind(who.user)
    .first<{ n: number }>();
  if (Number(countRow?.n ?? 0) >= MAX_API_TOKENS_PER_USER) {
    fail("bad_request", "最多只能同时保留 20 个有效 API Token");
  }

  const id = newId("pat_");
  const token = newId(API_TOKEN_PREFIX);
  const tokenPrefix = token.slice(0, 10);
  const tokenHash = await sha256hex(token);

  await env.DB.prepare(
    `INSERT INTO api_tokens (id, user_id, name, token_prefix, token_hash, last_used_at, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, NULL, ?, ?)`,
  )
    .bind(id, who.user, name, tokenPrefix, tokenHash, expiresAt, t)
    .run();

  return json(
    {
      token,
      api_token: {
        id,
        name,
        token_prefix: tokenPrefix,
        last_used_at: null,
        expires_at: expiresAt,
        created_at: t,
      },
    },
    201,
  );
}

export async function revokeApiToken(env: Env, who: Who, tokenId: string): Promise<Response> {
  requireSessionAuth(who);
  const existing = await env.DB.prepare(
    "SELECT id FROM api_tokens WHERE id = ? AND user_id = ? AND revoked_at IS NULL",
  )
    .bind(tokenId, who.user)
    .first<{ id: string }>();
  if (!existing) fail("not_found", "API Token 不存在");

  await env.DB.prepare("UPDATE api_tokens SET revoked_at = ? WHERE id = ? AND user_id = ?")
    .bind(now(), tokenId, who.user)
    .run();
  invalidateApiTokenCacheById(tokenId);
  return json({ ok: true });
}

export async function getMe(env: Env, who: Who): Promise<Response> {
  const row = await env.DB.prepare(
    "SELECT id, username, display_name, email, phone, im_user_id, role, disabled_at, created_at FROM users WHERE id = ?",
  )
    .bind(who.user)
    .first<PublicUser>();
  if (!row) fail("unauthorized", "登录状态已失效，请重新登录");
  return json({
    user: row,
    storage_backend: storageBackend(env),
    max_attachment_bytes: maxAttachmentBytes(env),
    max_storage_bytes: maxStorageBytes(env),
  });
}

export async function updateMe(req: Request, env: Env, who: Who): Promise<Response> {
  const existing = await env.DB.prepare(
    "SELECT id, username, display_name, email, phone, im_user_id, role, disabled_at, created_at FROM users WHERE id = ?",
  )
    .bind(who.user)
    .first<PublicUser>();
  if (!existing) fail("unauthorized", "登录状态已失效，请重新登录");

  const body = await readJson<{
    display_name?: string;
    email?: string;
    phone?: string;
    im_user_id?: string;
  }>(req);

  const displayName =
    body.display_name !== undefined ? body.display_name.trim().slice(0, 64) || existing.username : existing.display_name;
  const email = body.email !== undefined ? body.email.trim().slice(0, 128) : existing.email;
  const phone = body.phone !== undefined ? normalizePhone(body.phone) : existing.phone;
  const imUserId = body.im_user_id !== undefined ? normalizeImUserId(body.im_user_id) : existing.im_user_id;

  await env.DB.prepare(
    "UPDATE users SET display_name = ?, email = ?, phone = ?, im_user_id = ?, updated_at = ? WHERE id = ?",
  )
    .bind(displayName, email, phone, imUserId, now(), who.user)
    .run();
  invalidateUserAuthCache(who.user);

  return json({
    user: {
      ...existing,
      display_name: displayName,
      email,
      phone,
      im_user_id: imUserId,
    },
  });
}

export async function changePassword(req: Request, env: Env, who: Who): Promise<Response> {
  requireSessionAuth(who);
  const body = await readJson<{ old_password?: string; new_password?: string }>(req);
  if (!validPassword(body.new_password)) {
    fail("bad_request", "新密码长度需在 6-128 个字符之间");
  }
  const row = await env.DB.prepare("SELECT password_hash FROM users WHERE id = ?")
    .bind(who.user)
    .first<{ password_hash: string }>();
  if (!row || !(await verifyPassword(body.old_password ?? "", row.password_hash))) {
    fail("unauthorized", "原密码错误");
  }
  const nextHash = await hashPassword(body.new_password);
  const t = now();
  await env.DB.batch([
    env.DB.prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?").bind(nextHash, t, who.user),
    env.DB.prepare("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND token_hash != ? AND revoked_at IS NULL").bind(
      t,
      who.user,
      who.session,
    ),
  ]);
  invalidateUserAuthCache(who.user);
  return json({ ok: true });
}

export async function listUsers(env: Env, who: Who): Promise<Response> {
  const sql =
    who.role === "admin"
      ? "SELECT id, username, display_name, email, phone, im_user_id, role, disabled_at, created_at FROM users ORDER BY created_at ASC"
      : "SELECT id, username, display_name, '' AS email, '' AS phone, '' AS im_user_id, role, disabled_at, created_at FROM users WHERE disabled_at IS NULL ORDER BY display_name ASC, username ASC";
  const rows = (await env.DB.prepare(sql).all<PublicUser>()).results;
  return json({ users: rows });
}

export async function createUserByAdmin(req: Request, env: Env, who: Who): Promise<Response> {
  if (who.role !== "admin") fail("forbidden", "仅系统管理员可执行此操作");
  const body = await readJson<{
    username?: string;
    password?: string;
    display_name?: string;
    email?: string;
    phone?: string;
    im_user_id?: string;
    role?: SystemRole;
  }>(req);
  const username = body.username?.trim() ?? "";
  if (!validUsername(username)) {
    fail("bad_request", "用户名需为 2-32 位字母、数字、点、下划线或短横线，且以字母或数字开头");
  }
  if (!validPassword(body.password)) {
    fail("bad_request", "密码长度需在 6-128 个字符之间");
  }
  if (body.role !== undefined && !isSystemRole(body.role)) {
    fail("bad_request", "无效的系统角色");
  }
  const role: SystemRole = body.role ?? "member";
  const displayName = (body.display_name ?? "").trim().slice(0, 64) || username;
  const email = (body.email ?? "").trim().slice(0, 128);
  const phone = normalizePhone(body.phone);
  const imUserId = normalizeImUserId(body.im_user_id);
  const id = newId("u_");
  const t = now();
  const passwordHash = await hashPassword(body.password);

  try {
    await env.DB.prepare(
      `INSERT INTO users (id, username, display_name, email, phone, im_user_id, password_hash, role, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(id, username, displayName, email, phone, imUserId, passwordHash, role, t, t)
      .run();
  } catch (e: any) {
    if (String(e?.message ?? e).includes("UNIQUE")) {
      fail("conflict", "该用户名已被注册");
    }
    throw e;
  }

  return json(
    {
      user: {
        id,
        username,
        display_name: displayName,
        email,
        phone,
        im_user_id: imUserId,
        role,
        disabled_at: null,
        created_at: t,
      },
    },
    201,
  );
}

export async function updateUserByAdmin(req: Request, env: Env, who: Who, userId: string): Promise<Response> {
  if (who.role !== "admin") fail("forbidden", "仅系统管理员可执行此操作");
  const existing = await env.DB.prepare(
    "SELECT id, username, display_name, email, phone, im_user_id, role, disabled_at, created_at FROM users WHERE id = ?",
  )
    .bind(userId)
    .first<PublicUser>();
  if (!existing) fail("not_found", "用户不存在");

  const body = await readJson<{
    display_name?: string;
    email?: string;
    phone?: string;
    im_user_id?: string;
    role?: SystemRole;
    disabled?: boolean;
    password?: string;
  }>(req);

  const displayName =
    body.display_name !== undefined ? body.display_name.trim().slice(0, 64) || existing.username : existing.display_name;
  const email = body.email !== undefined ? body.email.trim().slice(0, 128) : existing.email;
  const phone = body.phone !== undefined ? normalizePhone(body.phone) : existing.phone;
  const imUserId = body.im_user_id !== undefined ? normalizeImUserId(body.im_user_id) : existing.im_user_id;
  let role: SystemRole = existing.role;
  if (body.role !== undefined) {
    if (!isSystemRole(body.role)) {
      fail("bad_request", "无效的系统角色");
    }
    if (userId === who.user && body.role !== "admin") {
      fail("bad_request", "不能取消自己的管理员权限");
    }
    role = body.role;
  }

  const t = now();
  let disabledAt = existing.disabled_at;
  if (body.disabled !== undefined) {
    if (userId === who.user && body.disabled) {
      fail("bad_request", "不能禁用当前登录的管理员账号");
    }
    disabledAt = body.disabled ? t : null;
  }

  const stmts: D1PreparedStatement[] = [];
  if (body.password !== undefined && body.password !== "") {
    if (!validPassword(body.password)) fail("bad_request", "新密码长度需在 6-128 个字符之间");
    const passwordHash = await hashPassword(body.password);
    stmts.push(
      env.DB.prepare(
        "UPDATE users SET display_name = ?, email = ?, phone = ?, im_user_id = ?, role = ?, disabled_at = ?, password_hash = ?, updated_at = ? WHERE id = ?",
      ).bind(displayName, email, phone, imUserId, role, disabledAt, passwordHash, t, userId),
    );
    stmts.push(env.DB.prepare("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL").bind(t, userId));
  } else {
    stmts.push(
      env.DB.prepare(
        "UPDATE users SET display_name = ?, email = ?, phone = ?, im_user_id = ?, role = ?, disabled_at = ?, updated_at = ? WHERE id = ?",
      ).bind(displayName, email, phone, imUserId, role, disabledAt, t, userId),
    );
    if (disabledAt !== null) {
      stmts.push(env.DB.prepare("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL").bind(t, userId));
    }
  }

  await env.DB.batch(stmts);
  invalidateUserAuthCache(userId);
  return json({
    user: {
      id: existing.id,
      username: existing.username,
      display_name: displayName,
      email,
      phone,
      im_user_id: imUserId,
      role,
      disabled_at: disabledAt,
      created_at: existing.created_at,
    },
  });
}
