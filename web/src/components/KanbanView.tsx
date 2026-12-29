import React, { useState } from "react";
import { apiFetch } from "../api";
import { t, tDynamic } from "../i18n";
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
        <select className="select select-inline" value={sprintFilter} onChange={(e) => onSprintFilterChange(e.target.value)}>
          <option value="">{t(lang, "allSprints")}</option>
          <option value="backlog">{t(lang, "backlog")}</option>
          {sprints.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} ({tDynamic(lang, "sprint", s.status)})
            </option>
          ))}
        </select>

        <select className="select select-inline" value={kindFilter} onChange={(e) => setKindFilter(e.target.value as "" | ItemKind)}>
          <option value="">{t(lang, "allTypes")}</option>
          <option value="story">{t(lang, "kind_story")}</option>
          <option value="task">{t(lang, "kind_task")}</option>
          <option value="bug">{t(lang, "kind_bug")}</option>
        </select>

        <select className="select select-inline" value={assigneeFilter} onChange={(e) => setAssigneeFilter(e.target.value)}>
          <option value="">{t(lang, "allAssignees")}</option>
          <option value="unassigned">{t(lang, "unassigned")}</option>
          {members.map((m) => (
            <option key={m.user_id} value={m.user_id}>{m.display_name || m.username}</option>
          ))}
        </select>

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
