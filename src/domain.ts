// Domain definitions & validation for Litelane (Stories, Tasks, Bugs, Sprints, Kanban).

export type ItemKind = "story" | "task" | "bug";
export type Priority = "p0" | "p1" | "p2" | "p3";
export type Severity = "blocker" | "critical" | "normal" | "minor";
export type Resolution = "fixed" | "by_design" | "duplicate" | "wontfix" | "external" | "cannot_repro";
export type ProjectRole = "owner" | "member" | "viewer";
export type SprintStatus = "planned" | "active" | "closed";
export type KanbanColumn = "todo" | "in_progress" | "review" | "done";

export const ITEM_KINDS: readonly ItemKind[] = ["story", "task", "bug"];
export const PRIORITIES: readonly Priority[] = ["p0", "p1", "p2", "p3"];
export const SEVERITIES: readonly Severity[] = ["blocker", "critical", "normal", "minor"];
export const RESOLUTIONS: readonly Resolution[] = ["fixed", "by_design", "duplicate", "wontfix", "external", "cannot_repro"];
export const PROJECT_ROLES: readonly ProjectRole[] = ["owner", "member", "viewer"];

export const STATUSES_BY_KIND: Record<ItemKind, readonly string[]> = {
  story: ["draft", "active", "in_progress", "done", "closed"],
  task: ["todo", "in_progress", "in_review", "done", "closed"],
  bug: ["active", "in_progress", "resolved", "closed"],
};

export const DEFAULT_STATUS_BY_KIND: Record<ItemKind, string> = {
  story: "active",
  task: "todo",
  bug: "active",
};

export const CLOSED_STATUSES = new Set(["done", "closed"]);

export function isItemKind(v: unknown): v is ItemKind {
  return typeof v === "string" && (ITEM_KINDS as readonly string[]).includes(v);
}

export function isValidStatus(kind: ItemKind, status: unknown): status is string {
  return typeof status === "string" && STATUSES_BY_KIND[kind].includes(status);
}

export function isPriority(v: unknown): v is Priority {
  return typeof v === "string" && (PRIORITIES as readonly string[]).includes(v);
}

export function isSeverity(v: unknown): v is Severity {
  return typeof v === "string" && (SEVERITIES as readonly string[]).includes(v);
}

export function isResolution(v: unknown): v is Resolution {
  return typeof v === "string" && (RESOLUTIONS as readonly string[]).includes(v);
}

export function isProjectRole(v: unknown): v is ProjectRole {
  return typeof v === "string" && (PROJECT_ROLES as readonly string[]).includes(v);
}

export function isIsoDate(v: unknown): v is string {
  return typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
}

/** Map a work item's kind + status to a unified 4-column Kanban lane. */
export function statusToKanbanColumn(kind: ItemKind, status: string): KanbanColumn {
  if (status === "in_progress") return "in_progress";
  if (status === "in_review" || status === "resolved") return "review";
  if (status === "done" || status === "closed") return "done";
  return "todo";
}

/** Map a Kanban column drop back to the natural target status for each item kind. */
export function kanbanColumnToStatus(kind: ItemKind, col: KanbanColumn): string {
  if (kind === "story") {
    if (col === "todo") return "active";
    if (col === "in_progress") return "in_progress";
    if (col === "review") return "in_progress";
    return "done";
  }
  if (kind === "bug") {
    if (col === "todo") return "active";
    if (col === "in_progress") return "in_progress";
    if (col === "review") return "resolved";
    return "closed";
  }
  // task
  if (col === "todo") return "todo";
  if (col === "in_progress") return "in_progress";
  if (col === "review") return "in_review";
  return "done";
}
