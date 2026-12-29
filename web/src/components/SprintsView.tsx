import React, { useState } from "react";
import { apiFetch } from "../api";
import { t, tDynamic } from "../i18n";
import type { Lang, Sprint } from "../types";
import { BurndownChart } from "./BurndownChart";
import { ConfirmDialog } from "./ConfirmDialog";

interface Props {
  lang: Lang;
  projectId: string;
  sprints: Sprint[];
  canEdit: boolean;
  canOwner: boolean;
  trashRetentionDays?: number;
  onRefresh: () => void;
  onOpenBoard: (sprintId: string) => void;
  onToast?: (msg: string) => void;
}

export const SprintsView: React.FC<Props> = ({
  lang,
  projectId,
  sprints,
  canEdit,
  canOwner,
  trashRetentionDays = 30,
  onRefresh,
  onOpenBoard,
  onToast,
}) => {
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState("");
  const [goal, setGoal] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [closingSprint, setClosingSprint] = useState<Sprint | null>(null);
  const [rolloverAction, setRolloverAction] = useState<"backlog" | "move">("backlog");
  const [targetSprintId, setTargetSprintId] = useState("");
  const [expandedBurndownId, setExpandedBurndownId] = useState<string | null>(null);
  const [deletingSprint, setDeletingSprint] = useState<Sprint | null>(null);
  const [error, setError] = useState("");

  async function createSprint(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setError("");
    try {
      await apiFetch(`/api/projects/${projectId}/sprints`, {
        method: "POST",
        body: { name: name.trim(), goal: goal.trim(), start_date: startDate || null, end_date: endDate || null },
      });
      setName("");
      setGoal("");
      setStartDate("");
      setEndDate("");
      setShowCreate(false);
      onRefresh();
    } catch (err: any) {
      setError(err?.message ?? "Failed");
    }
  }

  async function startSprint(sp: Sprint) {
    setError("");
    try {
      await apiFetch(`/api/sprints/${sp.id}`, { method: "PATCH", body: { status: "active" } });
      onRefresh();
    } catch (err: any) {
      setError(err?.message ?? "Failed");
    }
  }

  async function confirmCloseSprint(e: React.FormEvent) {
    e.preventDefault();
    if (!closingSprint) return;
    setError("");
    try {
      await apiFetch(`/api/sprints/${closingSprint.id}`, {
        method: "PATCH",
        body: {
          status: "closed",
          unfinished_action: rolloverAction,
          target_sprint_id: rolloverAction === "move" ? targetSprintId : null,
        },
      });
      setClosingSprint(null);
      onRefresh();
    } catch (err: any) {
      setError(err?.message ?? "Failed");
    }
  }

  function deleteSprint(sp: Sprint) {
    setDeletingSprint(sp);
  }

  async function confirmDeleteSprint() {
    if (!deletingSprint) return;
    const sp = deletingSprint;
    setDeletingSprint(null);
    setError("");
    try {
      await apiFetch(`/api/sprints/${sp.id}`, { method: "DELETE" });
      onToast?.(t(lang, "itemTrashedToast"));
      onRefresh();
    } catch (err: any) {
      setError(err?.message ?? "Failed");
    }
  }

  const openOthers = closingSprint ? sprints.filter((s) => s.status !== "closed" && s.id !== closingSprint.id) : [];

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
        <div className="muted">{sprints.length} {t(lang, "sprints")}</div>
        {canEdit && (
          <button className="btn btn-primary btn-sm" onClick={() => setShowCreate(true)}>
            + {t(lang, "newSprint")}
          </button>
        )}
      </div>

      {error && <div className="error-banner">{error}</div>}

      {sprints.length === 0 ? (
        <div className="panel muted">{t(lang, "noItems")}</div>
      ) : (
        sprints.map((sp) => {
          const total = Number(sp.total_items ?? 0);
          const done = Number(sp.done_items ?? 0);
          const pct = total > 0 ? Math.round((done / total) * 100) : 0;
          return (
            <div key={sp.id} className="sprint-card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <strong style={{ fontSize: 15 }}>{sp.name}</strong>
                  <span className={`badge ${sp.status === "active" ? "badge-progress" : sp.status === "closed" ? "badge-done" : "badge-muted"}`}>
                    {tDynamic(lang, "sprint", sp.status)}
                  </span>
                  {(sp.start_date || sp.end_date) && (
                    <span className="muted">{sp.start_date || "?"} ~ {sp.end_date || "?"}</span>
                  )}
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <button
                    className={`btn btn-sm ${expandedBurndownId === sp.id ? "btn-primary" : ""}`}
                    onClick={() => setExpandedBurndownId((cur) => (cur === sp.id ? null : sp.id))}
                  >
                    {expandedBurndownId === sp.id ? t(lang, "hideBurndown") : t(lang, "burndown")}
                  </button>
                  <button className="btn btn-sm" onClick={() => onOpenBoard(sp.id)}>{t(lang, "viewBoard")}</button>
                  {canEdit && sp.status === "planned" && (
                    <button className="btn btn-sm btn-primary" onClick={() => startSprint(sp)}>{t(lang, "startSprint")}</button>
                  )}
                  {canEdit && sp.status !== "closed" && (
                    <button
                      className="btn btn-sm"
                      onClick={() => {
                        setClosingSprint(sp);
                        setRolloverAction("backlog");
                        setTargetSprintId("");
                      }}
                    >
                      {t(lang, "closeSprint")}
                    </button>
                  )}
                  {canOwner && (
                    <button className="btn btn-sm btn-danger" onClick={() => deleteSprint(sp)}>{t(lang, "delete")}</button>
                  )}
                </div>
              </div>
              {sp.goal && <div className="muted" style={{ marginTop: 6 }}>{sp.goal}</div>}
              <div className="progress-bar">
                <div className="progress-fill" style={{ width: `${pct}%` }} />
              </div>
              <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }} className="muted">
                <span>{done} / {total} ({pct}%)</span>
                <span>{t(lang, "kind_story")}: {sp.story_count ?? 0}</span>
                <span>{t(lang, "kind_task")}: {sp.task_count ?? 0}</span>
                <span>{t(lang, "kind_bug")}: {sp.bug_count ?? 0}</span>
                {Number(sp.total_hours ?? 0) > 0 && (
                  <span>{sp.done_hours ?? 0}h / {sp.total_hours}h</span>
                )}
                {Number(sp.spent_hours ?? 0) > 0 && (
                  <span>{t(lang, "spentHours")}: {sp.spent_hours}h</span>
                )}
                {Number(sp.remaining_hours ?? 0) > 0 && (
                  <span>{t(lang, "remainingHours")}: {sp.remaining_hours}h</span>
                )}
              </div>
              {expandedBurndownId === sp.id && (
                <BurndownChart lang={lang} sprintId={sp.id} />
              )}
            </div>
          );
        })
      )}

      {showCreate && (
        <div className="modal-overlay" onClick={() => setShowCreate(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h2>{t(lang, "newSprint")}</h2>
              <button className="btn btn-ghost btn-sm" onClick={() => setShowCreate(false)}>✕</button>
            </div>
            <form onSubmit={createSprint}>
              <div className="field">
                <label>{t(lang, "sprintName")} *</label>
                <input className="input" value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
              </div>
              <div className="field">
                <label>{t(lang, "sprintGoal")}</label>
                <textarea className="textarea" value={goal} onChange={(e) => setGoal(e.target.value)} />
              </div>
              <div className="row-2">
                <div className="field">
                  <label>{t(lang, "startDate")}</label>
                  <input className="input" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
                </div>
                <div className="field">
                  <label>{t(lang, "endDate")}</label>
                  <input className="input" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
                </div>
              </div>
              <div className="modal-foot">
                <button type="button" className="btn" onClick={() => setShowCreate(false)}>{t(lang, "cancel")}</button>
                <button type="submit" className="btn btn-primary">{t(lang, "create")}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {closingSprint && (
        <div className="modal-overlay" onClick={() => setClosingSprint(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h2>{t(lang, "closeSprintTitle")}</h2>
              <button className="btn btn-ghost btn-sm" onClick={() => setClosingSprint(null)}>✕</button>
            </div>
            <form onSubmit={confirmCloseSprint}>
              <div className="field">
                <label style={{ display: "flex", gap: 8, alignItems: "center", cursor: "pointer" }}>
                  <input
                    type="radio"
                    checked={rolloverAction === "backlog"}
                    onChange={() => setRolloverAction("backlog")}
                  />
                  <span>{t(lang, "moveToBacklog")}</span>
                </label>
              </div>
              {openOthers.length > 0 && (
                <div className="field">
                  <label style={{ display: "flex", gap: 8, alignItems: "center", cursor: "pointer" }}>
                    <input
                      type="radio"
                      checked={rolloverAction === "move"}
                      onChange={() => {
                        setRolloverAction("move");
                        if (!targetSprintId) setTargetSprintId(openOthers[0].id);
                      }}
                    />
                    <span>{t(lang, "moveToSprint")}</span>
                  </label>
                  {rolloverAction === "move" && (
                    <select className="select" value={targetSprintId} onChange={(e) => setTargetSprintId(e.target.value)}>
                      {openOthers.map((o) => (
                        <option key={o.id} value={o.id}>{o.name}</option>
                      ))}
                    </select>
                  )}
                </div>
              )}
              <div className="modal-foot">
                <button type="button" className="btn" onClick={() => setClosingSprint(null)}>{t(lang, "cancel")}</button>
                <button type="submit" className="btn btn-primary">{t(lang, "closeSprint")}</button>
              </div>
            </form>
          </div>
        </div>
      )}
      <ConfirmDialog
        open={Boolean(deletingSprint)}
        title={t(lang, "delete")}
        message={
          deletingSprint
            ? t(lang, "confirmMoveSprintToTrash")
                .replace("{name}", deletingSprint.name)
                .replace("{days}", String(trashRetentionDays))
            : ""
        }
        confirmLabel={t(lang, "delete")}
        cancelLabel={t(lang, "cancel")}
        danger
        onConfirm={() => void confirmDeleteSprint()}
        onCancel={() => setDeletingSprint(null)}
      />
    </div>
  );
};
