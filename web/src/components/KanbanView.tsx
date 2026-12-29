import React, { useState } from "react";
import { apiFetch } from "../api";
import { t, tDynamic } from "../i18n";
import { Select } from "./Select";
import {
  statusToKanbanColumn,
  type ItemKind,
  type KanbanColumn,
  type Lang,
  type ProjectMember,
  type Sprint,
  type WorkItem,
} from "../types";

interface Props {
  lang: Lang;
  items: WorkItem[];
  sprints: Sprint[];
  members: ProjectMember[];
  sprintFilter: string;
  onSprintFilterChange: (v: string) => void;
  canEdit: boolean;
  onSelectItem: (id: string) => void;
  onMoved: () => void;
  onError: (msg: string) => void;
}

const COLUMNS: KanbanColumn[] = ["todo", "in_progress", "review", "done"];

export const KanbanView: React.FC<Props> = ({
  lang,
  items,
  sprints,
  members,
  sprintFilter,
  onSprintFilterChange,
  canEdit,
  onSelectItem,
  onMoved,
  onError,
}) => {
  const [kindFilter, setKindFilter] = useState<"" | ItemKind>("");
  const [assigneeFilter, setAssigneeFilter] = useState("");
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [overCol, setOverCol] = useState<KanbanColumn | null>(null);

  const filtered = items.filter((it) => {
    if (kindFilter && it.kind !== kindFilter) return false;
    if (assigneeFilter === "unassigned" && it.assignee_id !== null) return false;
    if (assigneeFilter && assigneeFilter !== "unassigned" && it.assignee_id !== assigneeFilter) return false;
    return true;
  });

  async function moveToColumn(itemId: string, col: KanbanColumn) {
    const target = items.find((i) => i.id === itemId);
    if (!target || statusToKanbanColumn(target.status) === col) return;
    try {
      await apiFetch(`/api/items/${itemId}`, { method: "PATCH", body: { kanban_column: col } });
      onMoved();
    } catch (err: any) {
      onError(err?.message ?? "Move failed");
    }
  }

  return (
    <div className="kanban-view">
      <div className="filter-bar">
        <Select
          variant="inline"
          clearable
          value={sprintFilter}
          onChange={onSprintFilterChange}
          options={[
            { value: "", label: t(lang, "allSprints") },
            { value: "backlog", label: t(lang, "backlog") },
            ...sprints.map((s) => ({
              value: s.id,
              label: s.name,
              dot: s.status === "active" ? "var(--success)" : s.status === "planned" ? "var(--primary)" : "var(--muted)",
              meta: tDynamic(lang, "sprint", s.status),
            })),
          ]}
        />

        <Select
          variant="inline"
          clearable
          value={kindFilter}
          onChange={(v) => setKindFilter(v as "" | ItemKind)}
          options={[
            { value: "", label: t(lang, "allTypes") },
            { value: "story", label: t(lang, "kind_story"), dot: "var(--purple)" },
            { value: "task", label: t(lang, "kind_task"), dot: "var(--primary)" },
            { value: "bug", label: t(lang, "kind_bug"), dot: "var(--danger)" },
          ]}
        />

        <Select
          variant="inline"
          clearable
          value={assigneeFilter}
          onChange={setAssigneeFilter}
          options={[
            { value: "", label: t(lang, "allAssignees") },
            { value: "unassigned", label: t(lang, "unassigned") },
            ...members.map((m) => ({ value: m.user_id, label: m.display_name || m.username })),
          ]}
        />

        {canEdit && <span className="muted" style={{ marginLeft: "auto" }}>{t(lang, "dragHint")}</span>}
      </div>

      <div className="kanban-grid">
        {COLUMNS.map((col) => {
          const colItems = filtered.filter((it) => statusToKanbanColumn(it.status) === col);
          return (
            <div
              key={col}
              className="kanban-drop"
              onDragOver={(e) => {
                if (!canEdit) return;
                e.preventDefault();
                setOverCol(col);
              }}
              onDragLeave={(e) => {
                if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                setOverCol((prev) => (prev === col ? null : prev));
              }}
              onDrop={(e) => {
                e.preventDefault();
                setOverCol(null);
                const id = e.dataTransfer.getData("text/plain") || draggingId;
                setDraggingId(null);
                if (canEdit && id) void moveToColumn(id, col);
              }}
            >
              <div className={`kanban-col ${overCol === col ? "drag-over" : ""}`}>
                <div className="kanban-col-head">
                <span>{tDynamic(lang, "col", col)}</span>
                <span className="badge badge-muted">{colItems.length}</span>
              </div>

              {colItems.map((it) => (
                <div
                  key={it.id}
                  className="kanban-card"
                  draggable={canEdit}
                  onDragStart={(e) => {
                    setDraggingId(it.id);
                    e.dataTransfer.setData("text/plain", it.id);
                  }}
                  onDragEnd={() => {
                    setDraggingId(null);
                    setOverCol(null);
                  }}
                  onClick={() => onSelectItem(it.id)}
                >
                  <div className="kanban-card-top">
                    <span style={{ display: "flex", gap: 5, alignItems: "center" }}>
                      <span className={`badge badge-${it.kind}`}>{tDynamic(lang, "kind", it.kind)}</span>
                      <span className="item-code">{it.project_key}-{it.seq}</span>
                    </span>
                    <span className={`badge badge-${it.priority}`}>{it.priority.toUpperCase()}</span>
                  </div>
                  <div className="kanban-card-title">{it.title}</div>
                  <div className="kanban-card-foot">
                    <span>{it.assignee_name || it.assignee_username || t(lang, "unassigned")}</span>
                    <span>
                      {tDynamic(lang, "status", it.status)}
                      {it.estimate_hours ? ` · ${it.estimate_hours}h` : ""}
                    </span>
                  </div>
                </div>
              ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
