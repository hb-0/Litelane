import React, { useState } from "react";
import { apiFetch, uploadAttachmentFile } from "../api";
import { t, tDynamic } from "../i18n";
import { Select } from "./Select";
import type {
  ItemKind,
  Lang,
  ParentRef,
  Priority,
  ProjectLabel,
  ProjectMember,
  ProjectModule,
  Severity,
  Sprint,
  WorkItem,
} from "../types";
import { LabelPicker } from "./LabelPicker";
import { MentionTextarea } from "./MentionTextarea";
import { ParentPicker } from "./ParentPicker";
import { SprintPicker } from "./SprintPicker";

interface Props {
  lang: Lang;
  projectId: string;
  initialKind: ItemKind;
  initialParent?: ParentRef | null;
  initialSprintId?: string | null;
  initialTitle?: string;
  initialDescription?: string;
  initialModuleId?: string | null;
  initialCaseId?: string | null;
  members: ProjectMember[];
  sprints: Sprint[];
  modules: ProjectModule[];
  labels: ProjectLabel[];
  onClose: () => void;
  onCreated: (item?: WorkItem) => void;
  onToast?: (msg: string) => void;
}

export const CreateItemModal: React.FC<Props> = ({
  lang,
  projectId,
  initialKind,
  initialParent = null,
  initialSprintId = null,
  initialTitle = "",
  initialDescription = "",
  initialModuleId = null,
  initialCaseId = null,
  members,
  sprints,
  modules,
  labels,
  onClose,
  onCreated,
  onToast,
}) => {
  const [kind, setKind] = useState<ItemKind>(initialKind);
  const [batchMode, setBatchMode] = useState(false);
  const [batchTitles, setBatchTitles] = useState("");
  const [title, setTitle] = useState(initialTitle);
  const [description, setDescription] = useState(initialDescription);
  const [priority, setPriority] = useState<Priority>("p2");
  const [severity, setSeverity] = useState<Severity>("normal");
  const [assigneeId, setAssigneeId] = useState("");
  const [sprintIds, setSprintIds] = useState<string[]>(initialSprintId ? [initialSprintId] : []);
  const [moduleId, setModuleId] = useState(initialModuleId ?? "");
  const [labelIds, setLabelIds] = useState<string[]>([]);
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
    const commonBody = {
      kind,
      description: batchMode ? "" : description,
      priority,
      severity: kind === "bug" ? severity : null,
      assignee_id: assigneeId || null,
      ...(kind !== "bug" ? { sprint_ids: sprintIds } : {}),
      module_id: moduleId || null,
      case_id: kind === "bug" ? initialCaseId : null,
      label_ids: labelIds,
      parent_id: kind === "story" ? null : parent?.id ?? null,
      estimate_hours: estimateHours === "" ? null : Number(estimateHours),
      start_date: kind === "bug" ? null : startDate || null,
      due_date: dueDate || null,
      attachment_ids: batchMode ? [] : attachmentIds,
    };

    if (batchMode) {
      const titles = batchTitles
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 50);
      if (titles.length === 0) return;
      setSaving(true);
      setError("");
      let createdCount = 0;
      try {
        for (const itemTitle of titles) {
          await apiFetch<{ item: WorkItem }>(`/api/projects/${projectId}/items`, {
            method: "POST",
            body: { ...commonBody, title: itemTitle.slice(0, 200) },
          });
          createdCount++;
        }
        onToast?.(`${t(lang, "batchCreatedToast")} ${createdCount}`);
        onCreated();
      } catch (err: any) {
        setError(
          createdCount > 0
            ? `${t(lang, "batchCreatedToast")} ${createdCount}. ${err?.message ?? "Error"}`
            : err?.message ?? "Error",
        );
      } finally {
        setSaving(false);
      }
      return;
    }

    if (!title.trim()) return;
    setSaving(true);
    setError("");
    try {
      const res = await apiFetch<{ item: WorkItem }>(`/api/projects/${projectId}/items`, {
        method: "POST",
        body: { ...commonBody, title: title.trim() },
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
              <Select
                value={kind}
                onChange={(v) => {
                  const nextKind = v as ItemKind;
                  setKind(nextKind);
                  if (nextKind === "story") {
                    setParent(null);
                  } else if (nextKind === "task" && parent && parent.kind !== "story") {
                    setParent(null);
                  }
                }}
                options={[
                  { value: "story", label: t(lang, "kind_story"), dot: "var(--purple)" },
                  { value: "task", label: t(lang, "kind_task"), dot: "var(--primary)" },
                  { value: "bug", label: t(lang, "kind_bug"), dot: "var(--danger)" },
                ]}
              />
            </div>
            <div className="field">
              <label>{t(lang, "priority")}</label>
              <Select
                value={priority}
                onChange={(v) => setPriority(v as Priority)}
                options={(["p0", "p1", "p2", "p3"] as Priority[]).map((p) => ({
                  value: p,
                  label: tDynamic(lang, "priority", p),
                  dot: p === "p0" ? "var(--danger)" : p === "p1" ? "var(--warn)" : p === "p2" ? "var(--primary)" : "var(--muted)",
                }))}
              />
            </div>
          </div>

          <div className="field">
            <label style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <span>{t(lang, "title")} *</span>
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  fontWeight: 500,
                  cursor: "pointer",
                  fontSize: 12,
                  color: "var(--muted)",
                }}
                onClick={() => setBatchMode((v) => !v)}
              >
                <input
                  type="checkbox"
                  checked={batchMode}
                  onChange={(e) => setBatchMode(e.target.checked)}
                  onClick={(e) => e.stopPropagation()}
                />
                {t(lang, "batchCreateToggle")}
              </span>
            </label>
            {batchMode ? (
              <textarea
                className="textarea"
                rows={4}
                value={batchTitles}
                onChange={(e) => setBatchTitles(e.target.value)}
                placeholder={t(lang, "batchTitlesPlaceholder")}
                required
                autoFocus
              />
            ) : (
              <input
                className="input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={200}
                required
                autoFocus
              />
            )}
          </div>

          {!batchMode && (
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
          )}

          {(modules.length > 0 || labels.length > 0) && (
            <div className="row-2">
              <div className="field">
                <label>{t(lang, "module")}</label>
                <Select
                  value={moduleId}
                  onChange={setModuleId}
                  options={[
                    { value: "", label: t(lang, "noModule") },
                    ...modules.map((m) => ({ value: m.id, label: m.name })),
                  ]}
                />
              </div>
              <div className="field">
                <label>{t(lang, "labels")}</label>
                <LabelPicker lang={lang} labels={labels} value={labelIds} onChange={setLabelIds} />
              </div>
            </div>
          )}

          <div className="row-2">
            <div className="field">
              <label>{t(lang, "assignee")}</label>
              <Select
                value={assigneeId}
                onChange={setAssigneeId}
                options={[
                  { value: "", label: t(lang, "unassigned") },
                  ...members.map((m) => ({
                    value: m.user_id,
                    label: m.display_name || m.username,
                  })),
                ]}
              />
            </div>
            {kind === "bug" ? (
              <div className="field">
                <label>{t(lang, "severity")}</label>
                <Select
                  value={severity}
                  onChange={(v) => setSeverity(v as Severity)}
                  options={(["blocker", "critical", "normal", "minor"] as Severity[]).map((sv) => ({
                    value: sv,
                    label: tDynamic(lang, "severity", sv),
                  }))}
                />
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
