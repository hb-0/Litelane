import React, { useEffect, useState } from "react";
import { apiFetch } from "../api";
import { t, tDynamic } from "../i18n";
import type { Lang, ProjectMember, Sprint, WorkItem } from "../types";

interface Props {
  lang: Lang;
  projectId: string;
  members: ProjectMember[];
  sprints: Sprint[];
  initialItems?: Array<{ id: string; project_key: string; seq: number; kind: "story" | "task"; title: string; sprint_id?: string | null }>;
  onClose: () => void;
  onCreated: () => void;
  onToast?: (msg: string) => void;
}

export const CreateSubmissionModal: React.FC<Props> = ({
  lang,
  projectId,
  members,
  sprints,
  initialItems,
  onClose,
  onCreated,
  onToast,
}) => {
  const [title, setTitle] = useState(() => {
    if (initialItems && initialItems.length === 1) {
      const it = initialItems[0];
      return `${it.project_key}-${it.seq} ${it.title}`.slice(0, 120);
    }
    return "";
  });
  const [sprintId, setSprintId] = useState(() => {
    if (initialItems?.[0]?.sprint_id) return initialItems[0].sprint_id!;
    return sprints.find((s) => s.status === "active")?.id ?? "";
  });
  const [envVersion, setEnvVersion] = useState("");
  const [notes, setNotes] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>(() => initialItems?.map((i) => i.id) ?? []);
  const [candidates, setCandidates] = useState<WorkItem[]>([]);
  const [searchQ, setSearchQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const params = new URLSearchParams();
    params.set("kind", "story,task");
    params.set("limit", "100");
    if (searchQ.trim()) params.set("q", searchQ.trim());
    void apiFetch<{ items: WorkItem[] }>(`/api/projects/${projectId}/items?${params.toString()}`)
      .then((res) => setCandidates(res.items))
      .catch(() => {});
  }, [projectId, searchQ]);

  function toggleItem(id: string) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || selectedIds.length === 0) {
      setError(t(lang, "selectItemsHint"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      await apiFetch(`/api/projects/${projectId}/test-submissions`, {
        method: "POST",
        body: {
          title: title.trim(),
          sprint_id: sprintId || null,
          env_version: envVersion.trim(),
          notes,
          assignee_id: assigneeId || null,
          item_ids: selectedIds,
        },
      });
      onToast?.(t(lang, "submissionCreatedToast"));
      onCreated();
    } catch (err: any) {
      setError(err?.message ?? "Submit failed");
    } finally {
      setBusy(false);
    }
  }

  // Merge initialItems into display list so pre-selected items are always visible even if filtered
  const initialMap = new Map((initialItems ?? []).map((i) => [i.id, i]));
  const candidateIds = new Set(candidates.map((c) => c.id));
  const extraSelected = selectedIds
    .filter((id) => !candidateIds.has(id) && initialMap.has(id))
    .map((id) => initialMap.get(id)!);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{t(lang, "newSubmission")}</h2>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>✕</button>
        </div>
        {error && <div className="error-banner">{error}</div>}
        <form onSubmit={submit}>
          <div className="field">
            <label>{t(lang, "submissionTitle")} *</label>
            <input
              className="input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={120}
              required
              autoFocus
            />
          </div>
          <div className="row-2">
            <div className="field">
              <label>{t(lang, "submissionAssignee")}</label>
              <select className="select" value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}>
                <option value="">{t(lang, "unassigned")}</option>
                {members.map((m) => (
                  <option key={m.user_id} value={m.user_id}>{m.display_name || m.username}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>{t(lang, "sprint")}</label>
              <select className="select" value={sprintId} onChange={(e) => setSprintId(e.target.value)}>
                <option value="">{t(lang, "none")}</option>
                {sprints.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="field">
            <label>{t(lang, "submissionEnv")}</label>
            <input
              className="input"
              value={envVersion}
              onChange={(e) => setEnvVersion(e.target.value)}
              placeholder={t(lang, "submissionEnvPlaceholder")}
              maxLength={120}
            />
          </div>
          <div className="field">
            <label>{t(lang, "submissionItems")} ({selectedIds.length}) *</label>
            <input
              className="input"
              style={{ marginBottom: 6 }}
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              placeholder={t(lang, "searchPlaceholder")}
            />
            <div
              style={{
                maxHeight: 190,
                overflowY: "auto",
                border: "1px solid var(--border)",
                borderRadius: 8,
                padding: 6,
                display: "flex",
                flexDirection: "column",
                gap: 4,
              }}
            >
              {[...extraSelected, ...candidates].map((it) => {
                const checked = selectedIds.includes(it.id);
                return (
                  <label
                    key={it.id}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      padding: "5px 7px",
                      borderRadius: 6,
                      cursor: "pointer",
                      background: checked ? "var(--primary-c)" : undefined,
                      fontSize: 13,
                    }}
                  >
                    <input
                      type="checkbox"
                      className="row-check"
                      checked={checked}
                      onChange={() => toggleItem(it.id)}
                    />
                    <span className={`badge badge-${it.kind}`}>{tDynamic(lang, "kind", it.kind)}</span>
                    <span className="item-code">{it.project_key}-{it.seq}</span>
                    <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {it.title}
                    </span>
                  </label>
                );
              })}
              {candidates.length === 0 && extraSelected.length === 0 && (
                <div className="muted" style={{ padding: 8, textAlign: "center" }}>{t(lang, "noItems")}</div>
              )}
            </div>
          </div>
          <div className="field">
            <label>{t(lang, "submissionNotes")}</label>
            <textarea
              className="textarea"
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={t(lang, "markdownHint")}
            />
          </div>
          <div className="modal-foot">
            <button type="button" className="btn" onClick={onClose}>{t(lang, "cancel")}</button>
            <button type="submit" className="btn btn-primary" disabled={busy || selectedIds.length === 0}>
              {t(lang, "newSubmission")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
