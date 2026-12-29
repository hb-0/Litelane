// Project-scoped single-level modules and colored labels CRUD.

import type { Who } from "../auth";
import type { Env } from "../env";
import { fail, json, newId, now, readJson } from "../http";
import { requireProjectAccess } from "./projects";

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const MAX_MODULES_PER_PROJECT = 100;
const MAX_LABELS_PER_PROJECT = 100;

interface ModuleRow {
  id: string;
  project_id: string;
  name: string;
  sort_order: number;
  created_at: number;
  item_count?: number;
}

interface LabelRow {
  id: string;
  project_id: string;
  name: string;
  color: string;
  created_at: number;
  item_count?: number;
}

function normalizeColor(raw: unknown): string {
  if (raw === undefined || raw === null || raw === "") return "#3b82f6";
  if (typeof raw !== "string" || !HEX_COLOR_RE.test(raw.trim())) {
    fail("bad_request", "标签颜色格式无效");
  }
  return raw.trim().toLowerCase();
}

// ---------------------------------------------------------------------------
// Modules
// ---------------------------------------------------------------------------

export async function listModules(env: Env, who: Who, projectId: string): Promise<Response> {
  await requireProjectAccess(env, projectId, who, "viewer");
  const rows = (
    await env.DB.prepare(
      `SELECT m.*,
              (SELECT COUNT(*) FROM work_items w WHERE w.module_id = m.id AND w.deleted_at IS NULL) AS item_count
         FROM project_modules m
        WHERE m.project_id = ?
        ORDER BY m.sort_order ASC, m.created_at ASC`,
    )
      .bind(projectId)
      .all<ModuleRow>()
  ).results;
  return json({ modules: rows });
}

export async function createModule(req: Request, env: Env, who: Who, projectId: string): Promise<Response> {
  await requireProjectAccess(env, projectId, who, "member");
  const body = await readJson<{ name?: string; sort_order?: number }>(req);
  const name = (body.name ?? "").trim();
  if (!name || name.length > 40) fail("bad_request", "模块名称不能为空（最多 40 字）");

  const countRow = await env.DB.prepare("SELECT COUNT(*) AS n FROM project_modules WHERE project_id = ?")
    .bind(projectId)
    .first<{ n: number }>();
  if (Number(countRow?.n ?? 0) >= MAX_MODULES_PER_PROJECT) {
    fail("bad_request", "单个项目最多创建 100 个模块");
  }

  const sortOrder =
    body.sort_order !== undefined && Number.isFinite(Number(body.sort_order))
      ? Math.round(Number(body.sort_order))
      : Number(countRow?.n ?? 0);
  const id = newId("mod_");
  const t = now();

  try {
    await env.DB.prepare(
      "INSERT INTO project_modules (id, project_id, name, sort_order, created_at) VALUES (?, ?, ?, ?, ?)",
    )
      .bind(id, projectId, name, sortOrder, t)
      .run();
  } catch (e: any) {
    if (String(e?.message ?? e).includes("UNIQUE")) {
      fail("conflict", "该模块名称已存在");
    }
    throw e;
  }

  return json({ module: { id, project_id: projectId, name, sort_order: sortOrder, created_at: t, item_count: 0 } }, 201);
}

export async function updateModule(req: Request, env: Env, who: Who, moduleId: string): Promise<Response> {
  const existing = await env.DB.prepare("SELECT * FROM project_modules WHERE id = ?")
    .bind(moduleId)
    .first<ModuleRow>();
  if (!existing) fail("not_found", "模块不存在");
  await requireProjectAccess(env, existing.project_id, who, "member");

  const body = await readJson<{ name?: string; sort_order?: number }>(req);
  const name = body.name !== undefined ? body.name.trim() : existing.name;
  if (!name || name.length > 40) fail("bad_request", "模块名称不能为空（最多 40 字）");
  const sortOrder =
    body.sort_order !== undefined && Number.isFinite(Number(body.sort_order))
      ? Math.round(Number(body.sort_order))
      : existing.sort_order;

  try {
    await env.DB.prepare("UPDATE project_modules SET name = ?, sort_order = ? WHERE id = ?")
      .bind(name, sortOrder, moduleId)
      .run();
  } catch (e: any) {
    if (String(e?.message ?? e).includes("UNIQUE")) {
      fail("conflict", "该模块名称已存在");
    }
    throw e;
  }

  return json({ module: { ...existing, name, sort_order: sortOrder } });
}

export async function deleteModule(env: Env, who: Who, moduleId: string): Promise<Response> {
  const existing = await env.DB.prepare("SELECT project_id FROM project_modules WHERE id = ?")
    .bind(moduleId)
    .first<{ project_id: string }>();
  if (!existing) fail("not_found", "模块不存在");
  await requireProjectAccess(env, existing.project_id, who, "owner");

  await env.DB.batch([
    env.DB.prepare("UPDATE work_items SET module_id = NULL WHERE module_id = ?").bind(moduleId),
    env.DB.prepare("DELETE FROM project_modules WHERE id = ?").bind(moduleId),
  ]);
  return json({ ok: true });
}

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

export async function listLabels(env: Env, who: Who, projectId: string): Promise<Response> {
  await requireProjectAccess(env, projectId, who, "viewer");
  const rows = (
    await env.DB.prepare(
      `SELECT l.*,
              (SELECT COUNT(*) FROM work_item_labels wl JOIN work_items w ON w.id = wl.item_id WHERE wl.label_id = l.id AND w.deleted_at IS NULL) AS item_count
         FROM project_labels l
        WHERE l.project_id = ?
        ORDER BY l.created_at ASC, l.name ASC`,
    )
      .bind(projectId)
      .all<LabelRow>()
  ).results;
  return json({ labels: rows });
}

export async function createLabel(req: Request, env: Env, who: Who, projectId: string): Promise<Response> {
  await requireProjectAccess(env, projectId, who, "member");
  const body = await readJson<{ name?: string; color?: string }>(req);
  const name = (body.name ?? "").trim();
  if (!name || name.length > 32) fail("bad_request", "标签名称不能为空（最多 32 字）");
  const color = normalizeColor(body.color);

  const countRow = await env.DB.prepare("SELECT COUNT(*) AS n FROM project_labels WHERE project_id = ?")
    .bind(projectId)
    .first<{ n: number }>();
  if (Number(countRow?.n ?? 0) >= MAX_LABELS_PER_PROJECT) {
    fail("bad_request", "单个项目最多创建 100 个标签");
  }

  const id = newId("lbl_");
  const t = now();
  try {
    await env.DB.prepare(
      "INSERT INTO project_labels (id, project_id, name, color, created_at) VALUES (?, ?, ?, ?, ?)",
    )
      .bind(id, projectId, name, color, t)
      .run();
  } catch (e: any) {
    if (String(e?.message ?? e).includes("UNIQUE")) {
      fail("conflict", "该标签名称已存在");
    }
    throw e;
  }

  return json({ label: { id, project_id: projectId, name, color, created_at: t, item_count: 0 } }, 201);
}

export async function updateLabel(req: Request, env: Env, who: Who, labelId: string): Promise<Response> {
  const existing = await env.DB.prepare("SELECT * FROM project_labels WHERE id = ?")
    .bind(labelId)
    .first<LabelRow>();
  if (!existing) fail("not_found", "标签不存在");
  await requireProjectAccess(env, existing.project_id, who, "member");

  const body = await readJson<{ name?: string; color?: string }>(req);
  const name = body.name !== undefined ? body.name.trim() : existing.name;
  if (!name || name.length > 32) fail("bad_request", "标签名称不能为空（最多 32 字）");
  const color = body.color !== undefined ? normalizeColor(body.color) : existing.color;

  try {
    await env.DB.prepare("UPDATE project_labels SET name = ?, color = ? WHERE id = ?")
      .bind(name, color, labelId)
      .run();
  } catch (e: any) {
    if (String(e?.message ?? e).includes("UNIQUE")) {
      fail("conflict", "该标签名称已存在");
    }
    throw e;
  }

  return json({ label: { ...existing, name, color } });
}

export async function deleteLabel(env: Env, who: Who, labelId: string): Promise<Response> {
  const existing = await env.DB.prepare("SELECT project_id FROM project_labels WHERE id = ?")
    .bind(labelId)
    .first<{ project_id: string }>();
  if (!existing) fail("not_found", "标签不存在");
  await requireProjectAccess(env, existing.project_id, who, "owner");

  await env.DB.batch([
    env.DB.prepare("DELETE FROM work_item_labels WHERE label_id = ?").bind(labelId),
    env.DB.prepare("DELETE FROM project_labels WHERE id = ?").bind(labelId),
  ]);
  return json({ ok: true });
}
