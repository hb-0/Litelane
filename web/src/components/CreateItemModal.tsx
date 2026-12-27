import React, { useState } from "react";
import { apiFetch, uploadAttachmentFile } from "../api";
import { t, tDynamic } from "../i18n";
import type { ItemKind, Lang, ParentRef, Priority, ProjectMember, Severity, Sprint, WorkItem } from "../types";
import { MentionTextarea } from "./MentionTextarea";
import { ParentPicker } from "./ParentPicker";
import { SprintPicker } from "./SprintPicker";

interface Props {
  lang: Lang;
  projectId: string;
  initialKind: ItemKind;
  initialParent?: ParentRef | null;
  initialSprintId?: string | null;
  members: ProjectMember[];
  sprints: Sprint[];
  onClose: () => void;
  onCreated: (item: WorkItem) => void;
}

export const CreateItemModal: React.FC<Props> = ({
  lang,
  projectId,
  initialKind,
  initialParent = null,
  initialSprintId = null,
  members,
  sprints,
  onClose,
  onCreated,
}) => {
  const [kind, setKind] = useState<ItemKind>(initialKind);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<Priority>("p2");
  const [severity, setSeverity] = useState<Severity>("normal");
  const [assigneeId, setAssigneeId] = useState("");
  const [sprintIds, setSprintIds] = useState<string[]>(initialSprintId ? [initialSprintId] : []);
  const [parent, setParent] = useState<ParentRef | null>(initialParent ?? null);
  const [estimateHours, setEstimateHours] = useState("");
  const [startDate, setStartDate] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [attachmentIds, setAttachmentIds] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function handlePaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const items = Array.from(e.clipboardData.items);
    const fileItem = items.find((i) => i.kind === "file");
    if (!fileItem) return;
    const file = fileItem.getAsFile();
    if (!file) return;
    e.preventDefault();
    setUploading(true);
    setError("");
    try {
      const att = await uploadAttachmentFile(projectId, file);
      setAttachmentIds((prev) => [...prev, att.id]);
      const url = att.url ?? `/api/attachments/${att.id}`;
      const snippet = file.type.startsWith("image/") ? `\n![${att.filename}](${url})\n` : `\n[${att.filename}](${url})\n`;
      setDescription((prev) => prev + snippet);
    } catch (err: any) {
      setError(err?.message ?? "Upload failed");
    } finally {
      setUploading(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    setError("");
    try {
      const res = await apiFetch<{ item: WorkItem }>(`/api/projects/${projectId}/items`, {
        method: "POST",
        body: {
          kind,
          title: title.trim(),
          description,
          priority,
          severity: kind === "bug" ? severity : null,
          assignee_id: assigneeId || null,
          ...(kind !== "bug" ? { sprint_ids: sprintIds } : {}),
          parent_id: kind === "story" ? null : parent?.id ?? null,
          estimate_hours: estimateHours === "" ? null : Number(estimateHours),
          start_date: kind === "bug" ? null : startDate || null,
          due_date: dueDate || null,
          attachment_ids: attachmentIds,
        },
      });
      onCreated(res.item);
    } catch (err: any) {
      setError(err?.message ?? "Error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{t(lang, "newItem")}</h2>
          <button className="btn btn-ghost btn-sm" onClick={onClose}>✕</button>
        </div>
        {error && <div className="error-banner">{error}</div>}
        <form onSubmit={submit}>
          <div className="row-2">
            <div className="field">
              <label>{t(lang, "type")}</label>
              <select
                className="select"
                value={kind}
                onChange={(e) => {
                  const nextKind = e.target.value as ItemKind;
                  setKind(nextKind);
                  if (nextKind === "story") {
                    setParent(null);
                  } else if (nextKind === "task" && parent && parent.kind !== "story") {
                    setParent(null);
                  }
                }}
              >
                <option value="story">{t(lang, "kind_story")}</option>
                <option value="task">{t(lang, "kind_task")}</option>
                <option value="bug">{t(lang, "kind_bug")}</option>
              </select>
            </div>
            <div className="field">
              <label>{t(lang, "priority")}</label>
              <select className="select" value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
                {(["p0", "p1", "p2", "p3"] as Priority[]).map((p) => (
                  <option key={p} value={p}>{tDynamic(lang, "priority", p)}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="field">
            <label>{t(lang, "title")} *</label>
            <input
              className="input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={200}
              required
              autoFocus
            />
          </div>

          <div className="field">
            <label>{t(lang, "description")}</label>
            <MentionTextarea
              value={description}
              onChange={setDescription}
              members={members}
              onPaste={handlePaste}
              placeholder={t(lang, "markdownHint")}
            />
            <span className="field-hint">{uploading ? t(lang, "uploading") : t(lang, "markdownHint")}</span>
          </div>

          <div className="row-2">
            <div className="field">
              <label>{t(lang, "assignee")}</label>
              <select className="select" value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}>
                <option value="">{t(lang, "unassigned")}</option>
                {members.map((m) => (
                  <option key={m.user_id} value={m.user_id}>
                    {m.display_name || m.username}
                  </option>
                ))}
              </select>
            </div>
            {kind === "bug" ? (
              <div className="field">
                <label>{t(lang, "severity")}</label>
                <select className="select" value={severity} onChange={(e) => setSeverity(e.target.value as Severity)}>
                  {(["blocker", "critical", "normal", "minor"] as Severity[]).map((sv) => (
                    <option key={sv} value={sv}>{tDynamic(lang, "severity", sv)}</option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="field">
                <label>{t(lang, "sprint")}</label>
                <SprintPicker
                  lang={lang}
                  sprints={sprints.filter((s) => s.status !== "closed")}
                  value={sprintIds}
                  onChange={setSprintIds}
                />
              </div>
            )}
          </div>

          {kind !== "story" && (
            <div className="field">
              <label>{kind === "bug" ? t(lang, "parentStoryOrTask") : t(lang, "parentStory")}</label>
              <ParentPicker
                lang={lang}
                projectId={projectId}
                allowedKinds={kind === "bug" ? ["story", "task"] : ["story"]}
                value={parent}
                onChange={setParent}
              />
              {kind === "bug" && <span className="field-hint">{t(lang, "bugSprintInheritedHint")}</span>}
            </div>
          )}

          <div className={kind === "bug" ? "row-2" : "row-3"}>
            <div className="field">
              <label>{t(lang, "estimateHours")}</label>
              <input
                className="input"
                type="number"
                min="0"
                step="0.5"
                value={estimateHours}
                onChange={(e) => setEstimateHours(e.target.value)}
              />
            </div>
            {kind !== "bug" && (
              <div className="field">
                <label>{t(lang, "plannedStartDate")}</label>
                <input
                  className="input"
                  type="date"
                  max={dueDate || undefined}
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                />
              </div>
            )}
            <div className="field">
              <label>{t(lang, "dueDate")}</label>
              <input
                className="input"
                type="date"
                min={kind !== "bug" ? startDate || undefined : undefined}
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
              />
            </div>
          </div>

          <div className="modal-foot">
            <button type="button" className="btn" onClick={onClose}>{t(lang, "cancel")}</button>
            <button type="submit" className="btn btn-primary" disabled={saving || uploading}>
              {t(lang, "create")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
