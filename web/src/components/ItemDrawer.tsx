import React, { useEffect, useRef, useState } from "react";
import { apiFetch, formatBytes, formatTime, uploadAttachmentFile } from "../api";
import { t, tDynamic } from "../i18n";
import { MarkdownView } from "../markdown";
import {
  STATUSES_BY_KIND,
  type ItemKind,
  type Lang,
  type ParentRef,
  type Priority,
  type ProjectLabel,
  type ProjectMember,
  type ProjectModule,
  type ProjectRole,
  type Resolution,
  type Severity,
  type Sprint,
  type User,
  type WorkItemDetail,
} from "../types";
import { LabelPicker } from "./LabelPicker";
import { ConfirmDialog } from "./ConfirmDialog";
import { MentionTextarea } from "./MentionTextarea";
import { ParentPicker } from "./ParentPicker";
import { SprintPicker } from "./SprintPicker";

interface Props {
  lang: Lang;
  itemId: string;
  me: User;
  projectRole: ProjectRole;
  members: ProjectMember[];
  sprints: Sprint[];
  modules: ProjectModule[];
  labels: ProjectLabel[];
  testsEnabled?: boolean;
  trashRetentionDays?: number;
  onClose: () => void;
  onChanged: () => void;
  onOpenItem: (id: string) => void;
  onCreateChild: (kind: ItemKind, parent: ParentRef) => void;
  onSubmitForTest?: (item: { id: string; project_key: string; seq: number; kind: "story" | "task"; title: string; sprint_id?: string | null }) => void;
  onLightbox: (src: string) => void;
  onToast: (msg: string) => void;
}

export const ItemDrawer: React.FC<Props> = ({
  lang,
  itemId,
  me,
  projectRole,
  members,
  sprints,
  modules,
  labels,
  testsEnabled = true,
  trashRetentionDays = 30,
  onClose,
  onChanged,
  onOpenItem,
  onCreateChild,
  onSubmitForTest,
  onLightbox,
  onToast,
}) => {
  const [detail, setDetail] = useState<WorkItemDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftDesc, setDraftDesc] = useState("");
  const [commentBody, setCommentBody] = useState("");
  const [commentAttIds, setCommentAttIds] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [bugAction, setBugAction] = useState<null | "resolve" | "reopen" | "complete">(null);
  const [actionResolution, setActionResolution] = useState<Resolution>("fixed");
  const [actionAssigneeId, setActionAssigneeId] = useState("");
  const [actionSpent, setActionSpent] = useState("");
  const [actionNote, setActionNote] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [newCaseTitle, setNewCaseTitle] = useState("");
  const [addingCase, setAddingCase] = useState(false);
  const [confirmState, setConfirmState] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    onConfirm: () => void | Promise<void>;
  } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const canEdit = projectRole !== "viewer" || me.role === "admin";

  async function load() {
    setLoading(true);
    setError("");
    try {
      const data = await apiFetch<WorkItemDetail>(`/api/items/${itemId}`);
      setDetail(data);
      setDraftTitle(data.item.title);
      setDraftDesc(data.item.description);
    } catch (err: any) {
      setError(err?.message ?? "Load failed");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setEditing(false);
    setCommentBody("");
    setCommentAttIds([]);
    setBugAction(null);
    setActionNote("");
    void load();
  }, [itemId]);

  async function patchItem(patch: Record<string, unknown>) {
    if (!detail) return;
    setError("");
    try {
      await apiFetch(`/api/items/${detail.item.id}`, { method: "PATCH", body: patch });
      await load();
      onChanged();
    } catch (err: any) {
      setError(err?.message ?? "Update failed");
    }
  }

  function openResolvePanel() {
    if (!detail) return;
    const it = detail.item;
    setActionResolution(it.resolution ?? "fixed");
    setActionAssigneeId(it.reporter_id || it.assignee_id || "");
    setActionSpent("");
    setActionNote("");
    setBugAction("resolve");
  }

  function openCompletePanel() {
    setActionSpent("");
    setActionNote("");
    setBugAction("complete");
  }

  function openReopenPanel() {
    if (!detail) return;
    const it = detail.item;
    // Suggest the member who most recently marked this bug resolved, if still a project member.
    let suggestedFixer = "";
    for (const act of detail.activities) {
      try {
        const d = JSON.parse(act.detail);
        if (Array.isArray(d.status) && d.status[1] === "resolved") {
          if (members.some((m) => m.user_id === act.actor_id)) {
            suggestedFixer = act.actor_id;
          }
          break;
        }
      } catch {}
    }
    if (!suggestedFixer && it.assignee_id && it.assignee_id !== it.reporter_id) {
      suggestedFixer = it.assignee_id;
    }
    setActionAssigneeId(suggestedFixer);
    setActionSpent("");
    setActionNote("");
    setBugAction("reopen");
  }

  async function submitBugAction(e: React.FormEvent) {
    e.preventDefault();
    if (!detail || !bugAction) return;
    setActionBusy(true);
    setError("");
    try {
      const it = detail.item;
      const spentVal = actionSpent.trim() === "" ? null : Number(actionSpent);
      if (bugAction === "resolve") {
        await apiFetch(`/api/items/${it.id}`, {
          method: "PATCH",
          body: {
            status: "resolved",
            resolution: actionResolution,
            assignee_id: actionAssigneeId || null,
          },
        });
      } else if (bugAction === "complete") {
        await apiFetch(`/api/items/${it.id}`, {
          method: "PATCH",
          body: { status: "done" },
        });
      } else {
        await apiFetch(`/api/items/${it.id}`, {
          method: "PATCH",
          body: {
            status: "active",
            assignee_id: actionAssigneeId || null,
          },
        });
      }
      if ((bugAction === "resolve" || bugAction === "complete") && spentVal !== null && Number.isFinite(spentVal) && spentVal > 0) {
        await apiFetch(`/api/items/${it.id}/work-logs`, {
          method: "POST",
          body: {
            work_date: new Date().toISOString().slice(0, 10),
            spent_hours: spentVal,
            remaining_hours: 0,
            note: actionNote.trim(),
          },
        });
      }
      if (actionNote.trim()) {
        await apiFetch(`/api/items/${it.id}/comments`, {
          method: "POST",
          body: { body: actionNote.trim() },
        });
      }
      const mode = bugAction;
      setBugAction(null);
      setActionSpent("");
      setActionNote("");
      await load();
      onChanged();
      onToast(
        t(
          lang,
          mode === "resolve"
            ? "bugResolvedToast"
            : mode === "complete"
              ? "itemCompletedToast"
              : "bugReopenedToast",
        ),
      );
    } catch (err: any) {
      setError(err?.message ?? "Update failed");
    } finally {
      setActionBusy(false);
    }
  }

  async function handleVerifyClose() {
    if (!detail) return;
    setError("");
    try {
      await apiFetch(`/api/items/${detail.item.id}`, { method: "PATCH", body: { status: "closed" } });
      setBugAction(null);
      await load();
      onChanged();
      onToast(t(lang, "bugVerifiedToast"));
    } catch (err: any) {
      setError(err?.message ?? "Update failed");
    }
  }

  async function handleWithdrawResolve() {
    if (!detail) return;
    setError("");
    try {
      await apiFetch(`/api/items/${detail.item.id}`, {
        method: "PATCH",
        body: { status: "in_progress", assignee_id: me.id, resolution: null },
      });
      setBugAction(null);
      await load();
      onChanged();
      onToast(t(lang, "bugWithdrawnToast"));
    } catch (err: any) {
      setError(err?.message ?? "Update failed");
    }
  }

  async function saveTitleDesc() {
    await patchItem({ title: draftTitle, description: draftDesc });
    setEditing(false);
  }

  function handleDeleteItem() {
    if (!detail) return;
    const childCount = detail.children.length;
    const msg =
      childCount > 0
        ? t(lang, "confirmMoveToTrashWithChildren")
            .replace("{count}", String(childCount))
            .replace("{days}", String(trashRetentionDays))
        : t(lang, "confirmMoveToTrash").replace("{days}", String(trashRetentionDays));
    const id = detail.item.id;
    setConfirmState({
      title: t(lang, "delete"),
      message: msg,
      confirmLabel: t(lang, "delete"),
      onConfirm: async () => {
        setConfirmState(null);
        try {
          await apiFetch(`/api/items/${id}`, { method: "DELETE" });
          onToast(t(lang, "itemTrashedToast"));
          onChanged();
          onClose();
        } catch (err: any) {
          setError(err?.message ?? "Delete failed");
        }
      },
    });
  }

  async function handleFileUpload(files: FileList | null) {
    if (!detail || !files || files.length === 0) return;
    setUploading(true);
    setError("");
    try {
      for (const file of Array.from(files)) {
        await uploadAttachmentFile(detail.item.project_id, file, detail.item.id);
      }
      await load();
      onChanged();
    } catch (err: any) {
      setError(err?.message ?? "Upload failed");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function handlePasteTo(target: "desc" | "comment", e: React.ClipboardEvent<HTMLTextAreaElement>) {
    if (!detail) return;
    const fileItem = Array.from(e.clipboardData.items).find((i) => i.kind === "file");
    const file = fileItem?.getAsFile();
    if (!file) return;
    e.preventDefault();
    setUploading(true);
    setError("");
    try {
      const att = await uploadAttachmentFile(detail.item.project_id, file, target === "desc" ? detail.item.id : null);
      const url = att.url ?? `/api/attachments/${att.id}`;
      const snippet = file.type.startsWith("image/") ? `\n![${att.filename}](${url})\n` : `\n[${att.filename}](${url})\n`;
      if (target === "desc") {
        setDraftDesc((prev) => prev + snippet);
        await load();
      } else {
        setCommentAttIds((prev) => [...prev, att.id]);
        setCommentBody((prev) => prev + snippet);
      }
    } catch (err: any) {
      setError(err?.message ?? "Upload failed");
    } finally {
      setUploading(false);
    }
  }

  async function submitComment(e: React.FormEvent) {
    e.preventDefault();
    if (!detail || !commentBody.trim()) return;
    setError("");
    try {
      await apiFetch(`/api/items/${detail.item.id}/comments`, {
        method: "POST",
        body: { body: commentBody.trim(), attachment_ids: commentAttIds },
      });
      setCommentBody("");
      setCommentAttIds([]);
      await load();
      onChanged();
    } catch (err: any) {
      setError(err?.message ?? "Failed");
    }
  }

  function removeComment(commentId: string) {
    setConfirmState({
      title: t(lang, "delete"),
      message: t(lang, "confirmDelete"),
      confirmLabel: t(lang, "delete"),
      onConfirm: async () => {
        setConfirmState(null);
        try {
          await apiFetch(`/api/comments/${commentId}`, { method: "DELETE" });
          await load();
          onChanged();
        } catch (err: any) {
          setError(err?.message ?? "Failed");
        }
      },
    });
  }

  function removeAttachment(attId: string) {
    setConfirmState({
      title: t(lang, "delete"),
      message: t(lang, "confirmDelete"),
      confirmLabel: t(lang, "delete"),
      onConfirm: async () => {
        setConfirmState(null);
        try {
          await apiFetch(`/api/attachments/${attId}`, { method: "DELETE" });
          await load();
          onChanged();
        } catch (err: any) {
          setError(err?.message ?? "Failed");
        }
      },
    });
  }

  function removeWorkLog(logId: string) {
    setConfirmState({
      title: t(lang, "delete"),
      message: t(lang, "confirmDelete"),
      confirmLabel: t(lang, "delete"),
      onConfirm: async () => {
        setConfirmState(null);
        setError("");
        try {
          await apiFetch(`/api/work-logs/${logId}`, { method: "DELETE" });
          await load();
          onChanged();
        } catch (err: any) {
          setError(err?.message ?? "Failed");
        }
      },
    });
  }

  async function quickAddStoryCase(e: React.FormEvent) {
    e.preventDefault();
    if (!detail || !newCaseTitle.trim()) return;
    setAddingCase(true);
    setError("");
    try {
      await apiFetch(`/api/projects/${detail.item.project_id}/test-cases`, {
        method: "POST",
        body: {
          title: newCaseTitle.trim(),
          story_id: detail.item.id,
          module_id: detail.item.module_id,
          priority: detail.item.priority,
        },
      });
      setNewCaseTitle("");
      await load();
      onChanged();
    } catch (err: any) {
      setError(err?.message ?? "Failed");
    } finally {
      setAddingCase(false);
    }
  }

  function renderActivityDetail(act: WorkItemDetail["activities"][number]) {
    try {
      const d = JSON.parse(act.detail);
      if (act.action === "status" && Array.isArray(d.status)) {
        return `${tDynamic(lang, "status", d.status[0])} → ${tDynamic(lang, "status", d.status[1])}`;
      }
      if (act.action === "sprint" && Array.isArray(d.sprint_ids)) {
        const nextIds = Array.isArray(d.sprint_ids[1]) ? (d.sprint_ids[1] as string[]) : [];
        if (nextIds.length === 0) return t(lang, "backlog");
        const nameMap = new Map(sprints.map((s) => [s.id, s.name]));
        return nextIds.map((id) => nameMap.get(id) ?? id).join(", ");
      }
      if (act.action === "worklog" && d.spent_hours) {
        return `+${d.spent_hours}h${d.remaining_hours !== null && d.remaining_hours !== undefined ? ` (→ ${d.remaining_hours}h)` : ""}`;
      }
      if (act.action === "attach" && d.filename) return d.filename;
      if (act.action === "comment" && d.preview) return `"${d.preview}"`;
    } catch {}
    return "";
  }

  const item = detail?.item;
  const isBugLocked = Boolean(item && item.kind === "bug" && (item.status === "resolved" || item.status === "closed"));
  const canEditFields = canEdit && !isBugLocked;
  const verifierId = item ? (item.assignee_id ?? item.reporter_id) : null;
  const isVerifier = Boolean(item && item.kind === "bug" && verifierId === me.id);
  const isManager = me.role === "admin" || projectRole === "owner";
  const canVerifyBug = Boolean(canEdit && item && item.kind === "bug" && item.status === "resolved" && (isVerifier || isManager));
  const canReassignVerifier = Boolean(item && item.kind === "bug" && item.status === "resolved" && isManager);
  let lastResolverId: string | null = null;
  if (detail && item?.kind === "bug" && item.status === "resolved") {
    for (const act of detail.activities) {
      try {
        const d = JSON.parse(act.detail);
        if (Array.isArray(d.status) && d.status[1] === "resolved") {
          lastResolverId = act.actor_id;
          break;
        }
      } catch {}
    }
  }
  const canWithdrawResolve = Boolean(
    canEdit && item && item.kind === "bug" && item.status === "resolved" && !isVerifier && lastResolverId === me.id,
  );
  const verifierName = item
    ? item.assignee_id
      ? item.assignee_name || item.assignee_username
      : item.reporter_name || item.reporter_username
    : "";
  const canDelete = item && (me.role === "admin" || projectRole === "owner" || item.reporter_id === me.id);

  return (
    <>
    <div className="overlay" onClick={onClose}>
      <div className="drawer" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-head">
          <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
            {item && (
              <>
                <span className={`badge badge-${item.kind}`}>{tDynamic(lang, "kind", item.kind)}</span>
                <span className="item-code">{item.project_key}-{item.seq}</span>
              </>
            )}
          </div>
          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
            {item && canEdit && testsEnabled && (item.kind === "story" || item.kind === "task") && onSubmitForTest && (
              <button
                className="btn btn-sm"
                onClick={() =>
                  onSubmitForTest({
                    id: item.id,
                    project_key: item.project_key,
                    seq: item.seq,
                    kind: item.kind as "story" | "task",
                    title: item.title,
                    sprint_id: item.sprint_id,
                  })
                }
              >
                {t(lang, "submitForTestShort")}
              </button>
            )}
            {item && canEdit && item.kind === "bug" && item.status !== "resolved" && item.status !== "closed" && (
              <button className="btn btn-sm btn-primary" onClick={openResolvePanel}>
                {t(lang, "resolveBug")}
              </button>
            )}
            {canVerifyBug && (
              <>
                <button className="btn btn-sm btn-primary" onClick={() => void handleVerifyClose()}>
                  {t(lang, "verifyClose")}
                </button>
                <button className="btn btn-sm" onClick={openReopenPanel}>
                  {t(lang, "reopen")}
                </button>
              </>
            )}
            {canWithdrawResolve && (
              <button className="btn btn-sm" onClick={() => void handleWithdrawResolve()}>
                {t(lang, "withdrawResolve")}
              </button>
            )}
            {item && canEdit && item.kind === "bug" && item.status === "closed" && (
              <button className="btn btn-sm" onClick={openReopenPanel}>
                {t(lang, "reopen")}
              </button>
            )}
            {canDelete && (
              <button className="btn btn-sm btn-danger" onClick={handleDeleteItem}>{t(lang, "delete")}</button>
            )}
            <button className="btn btn-sm btn-ghost" onClick={onClose}>✕</button>
          </div>
        </div>

        {loading && !detail ? (
          <div style={{ padding: 24 }} className="muted">Loading...</div>
        ) : !item ? (
          <div style={{ padding: 24 }}>{error || "Not found"}</div>
        ) : (
          <div className="drawer-body">
            <div className="drawer-main">
              {error && <div className="error-banner">{error}</div>}

              {/* Pending verification banner for resolved bugs */}
              {item.kind === "bug" && item.status === "resolved" && (
                <div className="verify-banner">
                  <div>
                    <div className="verify-banner-title">
                      {t(lang, "awaitingVerifyTitle")}
                      {item.resolution && (
                        <span className="badge badge-review" style={{ marginLeft: 8 }}>
                          {tDynamic(lang, "resolution", item.resolution)}
                        </span>
                      )}
                    </div>
                    <div className="muted" style={{ marginTop: 2 }}>
                      {isVerifier
                        ? t(lang, "awaitingVerifyDesc")
                        : canVerifyBug
                          ? `${t(lang, "verifierLabel")}: ${verifierName} · ${t(lang, "awaitingVerifyManagerHint")}`
                          : `${t(lang, "verifierLabel")}: ${verifierName} · ${t(lang, "awaitingVerifyReadonly")}`}
                    </div>
                  </div>
                  {(canVerifyBug || canWithdrawResolve) && (
                    <div style={{ display: "flex", gap: 6 }}>
                      {canVerifyBug && (
                        <>
                          <button className="btn btn-sm btn-primary" onClick={() => void handleVerifyClose()}>
                            {t(lang, "verifyClose")}
                          </button>
                          <button className="btn btn-sm" onClick={openReopenPanel}>
                            {t(lang, "reopen")}
                          </button>
                        </>
                      )}
                      {canWithdrawResolve && (
                        <button className="btn btn-sm" onClick={() => void handleWithdrawResolve()}>
                          {t(lang, "withdrawResolve")}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {detail.parent && (
                <div style={{ marginBottom: 8 }}>
                  <button className="btn btn-xs btn-ghost" onClick={() => onOpenItem(detail.parent!.id)}>
                    ↑ {detail.parent.kind === "task" ? t(lang, "parentTask") : t(lang, "parentStory")}: {item.project_key}-{detail.parent.seq} {detail.parent.title}
                  </button>
                </div>
              )}

              {detail.source_case && (
                <div style={{ marginBottom: 8 }}>
                  <span className="badge badge-muted">
                    {t(lang, "sourceCase")}: TC-{detail.source_case.seq} {detail.source_case.title}
                  </span>
                </div>
              )}

              {editing && canEditFields ? (
                <div>
                  <div className="field">
                    <input
                      className="input"
                      value={draftTitle}
                      onChange={(e) => setDraftTitle(e.target.value)}
                      style={{ fontWeight: 600, fontSize: 16 }}
                    />
                  </div>
                  <div className="field">
                    <MentionTextarea
                      rows={7}
                      value={draftDesc}
                      onChange={setDraftDesc}
                      members={members}
                      onPaste={(e) => handlePasteTo("desc", e)}
                      placeholder={t(lang, "markdownHint")}
                    />
                    <span className="field-hint">{uploading ? t(lang, "uploading") : t(lang, "markdownHint")}</span>
                  </div>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button className="btn btn-primary btn-sm" onClick={saveTitleDesc}>{t(lang, "save")}</button>
                    <button
                      className="btn btn-sm"
                      onClick={() => {
                        setDraftTitle(item.title);
                        setDraftDesc(item.description);
                        setEditing(false);
                      }}
                    >
                      {t(lang, "cancel")}
                    </button>
                  </div>
                </div>
              ) : (
                <div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
                    <h2 style={{ margin: "0 0 10px", fontSize: 18, lineHeight: 1.35 }}>{item.title}</h2>
                    {canEditFields && (
                      <button className="btn btn-sm" onClick={() => setEditing(true)}>{t(lang, "edit")}</button>
                    )}
                  </div>
                  {item.description ? (
                    <MarkdownView text={item.description} onImageClick={(src) => onLightbox(src)} />
                  ) : (
                    <div className="muted">—</div>
                  )}
                </div>
              )}

              {/* Child items for Stories & Linked Bugs for Tasks */}
              {(item.kind === "story" || item.kind === "task") && (
                <div className="drawer-section">
                  <h3>
                    <span>
                      {item.kind === "story" ? t(lang, "subItems") : t(lang, "linkedBugs")} ({detail.children.length})
                    </span>
                    {canEdit && (
                      <span style={{ display: "flex", gap: 6 }}>
                        {item.kind === "story" && (
                          <button
                            className="btn btn-xs"
                            onClick={() =>
                              onCreateChild("task", {
                                id: item.id,
                                project_key: item.project_key,
                                seq: item.seq,
                                kind: item.kind,
                                title: item.title,
                                status: item.status,
                              })
                            }
                          >
                            + {t(lang, "newTask")}
                          </button>
                        )}
                        <button
                          className="btn btn-xs"
                          onClick={() =>
                            onCreateChild("bug", {
                              id: item.id,
                              project_key: item.project_key,
                              seq: item.seq,
                              kind: item.kind,
                              title: item.title,
                              status: item.status,
                            })
                          }
                        >
                          + {t(lang, "newBug")}
                        </button>
                      </span>
                    )}
                  </h3>
                  {detail.children.length === 0 ? (
                    <div className="muted">{t(lang, "noItems")}</div>
                  ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      {detail.children.map((ch) => (
                        <div
                          key={ch.id}
                          onClick={() => onOpenItem(ch.id)}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            padding: "7px 10px",
                            borderRadius: 8,
                            border: "1px solid var(--border)",
                            cursor: "pointer",
                          }}
                        >
                          <span style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                            <span className={`badge badge-${ch.kind}`}>{tDynamic(lang, "kind", ch.kind)}</span>
                            <span className="item-code">{ch.project_key}-{ch.seq}</span>
                            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{ch.title}</span>
                          </span>
                          <span className="badge badge-open">{tDynamic(lang, "status", ch.status)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Acceptance Test Cases for Stories */}
              {testsEnabled && item.kind === "story" && (
                <div className="drawer-section">
                  <h3>
                    <span>{t(lang, "acceptanceCases")} ({detail.linked_cases?.length ?? 0})</span>
                  </h3>
                  {detail.linked_cases && detail.linked_cases.length > 0 && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: canEdit ? 8 : 0 }}>
                      {detail.linked_cases.map((tc) => (
                        <div
                          key={tc.id}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 8,
                            padding: "6px 10px",
                            borderRadius: 8,
                            border: "1px solid var(--border)",
                            fontSize: 13,
                          }}
                        >
                          <span style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                            <span className="item-code">TC-{tc.seq}</span>
                            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{tc.title}</span>
                          </span>
                          <span style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                            {tc.open_bug_count > 0 && (
                              <span className="badge badge-bug">{tc.open_bug_count} Bug</span>
                            )}
                            <span
                              className={`badge ${
                                tc.latest_run_status === "passed"
                                  ? "badge-done"
                                  : tc.latest_run_status === "failed"
                                    ? "badge-bug"
                                    : tc.latest_run_status === "blocked"
                                      ? "badge-review"
                                      : "badge-muted"
                              }`}
                            >
                              {tDynamic(lang, "tr", tc.latest_run_status ?? "untested")}
                            </span>
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                  {canEdit && (
                    <form onSubmit={quickAddStoryCase} style={{ display: "flex", gap: 6 }}>
                      <input
                        className="input"
                        value={newCaseTitle}
                        onChange={(e) => setNewCaseTitle(e.target.value)}
                        placeholder={`+ ${t(lang, "newTestCase")}...`}
                        maxLength={200}
                      />
                      <button type="submit" className="btn btn-sm" disabled={addingCase || !newCaseTitle.trim()}>
                        +
                      </button>
                    </form>
                  )}
                </div>
              )}

              {/* Work Logs (only shown when records exist; logged smoothly on Resolve / Done) */}
              {detail.work_logs && detail.work_logs.length > 0 && (
                <div className="drawer-section">
                  <h3>
                    <span>
                      {t(lang, "workLogs")} ({detail.work_logs.length})
                      {Number(item.spent_hours ?? 0) > 0 && (
                        <span className="muted" style={{ fontWeight: 500, marginLeft: 6 }}>
                          · {t(lang, "spentHours")}: {item.spent_hours}h
                        </span>
                      )}
                    </span>
                  </h3>
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {detail.work_logs.map((wl) => (
                      <div key={wl.id} className="activity-row">
                        <span style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "baseline" }}>
                          <span className="item-code">{wl.work_date}</span>
                          <strong>{wl.user_name || wl.user_username}</strong>
                          <span className="badge badge-progress">+{wl.spent_hours}h</span>
                          {wl.remaining_hours !== null && (
                            <span className="muted">→ {wl.remaining_hours}h</span>
                          )}
                          {wl.note && <span>{wl.note}</span>}
                        </span>
                        {(me.role === "admin" || projectRole === "owner" || wl.user_id === me.id) && (
                          <button type="button" className="btn btn-xs btn-ghost" onClick={() => void removeWorkLog(wl.id)}>
                            {t(lang, "delete")}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Attachments */}
              <div className="drawer-section">
                <h3>
                  <span>{t(lang, "attachments")} ({detail.attachments.length})</span>
                  {canEditFields && (
                    <>
                      <input
                        ref={fileRef}
                        type="file"
                        multiple
                        style={{ display: "none" }}
                        onChange={(e) => handleFileUpload(e.target.files)}
                      />
                      <button className="btn btn-xs" disabled={uploading} onClick={() => fileRef.current?.click()}>
                        {uploading ? t(lang, "uploading") : `+ ${t(lang, "uploadFile")}`}
                      </button>
                    </>
                  )}
                </h3>
                {detail.attachments.length === 0 ? (
                  <div className="muted">{t(lang, "noItems")}</div>
                ) : (
                  <div className="att-grid">
                    {detail.attachments.map((att) => {
                      const url = `/api/attachments/${att.id}`;
                      const isImg = att.content_type.startsWith("image/") && att.content_type !== "image/svg+xml";
                      return (
                        <div key={att.id} className="att-chip">
                          {isImg && (
                            <img src={url} alt={att.filename} className="att-thumb" onClick={() => onLightbox(url)} />
                          )}
                          <div>
                            <div>
                              <a href={`${url}?download=1`} target="_blank" rel="noopener noreferrer">{att.filename}</a>
                            </div>
                            <div className="muted">{formatBytes(att.size_bytes)}</div>
                          </div>
                          {canEditFields && (me.role === "admin" || projectRole === "owner" || att.uploader_id === me.id) && (
                            <button className="btn btn-xs btn-ghost" onClick={() => removeAttachment(att.id)}>✕</button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Comments */}
              <div className="drawer-section">
                <h3><span>{t(lang, "comments")} ({detail.comments.length})</span></h3>
                {detail.comments.map((cm) => (
                  <div key={cm.id} className="comment-item">
                    <div className="comment-head">
                      <strong>{cm.author_name || cm.author_username}</strong>
                      <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <span className="muted">{formatTime(cm.created_at, lang)}</span>
                        {(me.role === "admin" || projectRole === "owner" || cm.author_id === me.id) && (
                          <button className="btn btn-xs btn-ghost" onClick={() => removeComment(cm.id)}>
                            {t(lang, "delete")}
                          </button>
                        )}
                      </span>
                    </div>
                    <MarkdownView text={cm.body} onImageClick={(src) => onLightbox(src)} />
                  </div>
                ))}
                {canEdit && (
                  <form onSubmit={submitComment}>
                    <MentionTextarea
                      style={{ minHeight: 74 }}
                      value={commentBody}
                      onChange={setCommentBody}
                      members={members}
                      onPaste={(e) => handlePasteTo("comment", e)}
                      placeholder={t(lang, "writeComment")}
                    />
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 8 }}>
                      <span className="field-hint">{uploading ? t(lang, "uploading") : ""}</span>
                      <button type="submit" className="btn btn-primary btn-sm" disabled={!commentBody.trim() || uploading}>
                        {t(lang, "postComment")}
                      </button>
                    </div>
                  </form>
                )}
              </div>

              {/* Activity history */}
              <div className="drawer-section">
                <h3><span>{t(lang, "history")}</span></h3>
                {detail.activities.map((act) => (
                  <div key={act.id} className="activity-row">
                    <span>
                      <strong>{act.actor_name || act.actor_username}</strong>{" "}
                      {tDynamic(lang, "act", act.action)}{" "}
                      <span className="muted">{renderActivityDetail(act)}</span>
                    </span>
                    <span className="muted" style={{ whiteSpace: "nowrap" }}>{formatTime(act.created_at, lang)}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Right metadata column */}
            <div className="drawer-side">
              <div className="field">
                <label>{t(lang, "status")}</label>
                <select
                  className="select"
                  disabled={!canEditFields}
                  value={item.status}
                  onChange={(e) => {
                    const nextStatus = e.target.value;
                    if (item.kind === "bug" && nextStatus === "resolved") {
                      openResolvePanel();
                      return;
                    }
                    if (item.kind !== "bug" && nextStatus === "done" && item.status !== "done" && item.status !== "closed") {
                      openCompletePanel();
                      return;
                    }
                    void patchItem({ status: nextStatus });
                  }}
                >
                  {STATUSES_BY_KIND[item.kind].map((st) => (
                    <option
                      key={st}
                      value={st}
                      disabled={item.kind === "bug" && st === "closed" && !isVerifier && !isManager}
                    >
                      {tDynamic(lang, "status", st)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label>{t(lang, "priority")}</label>
                <select
                  className="select"
                  disabled={!canEditFields}
                  value={item.priority}
                  onChange={(e) => patchItem({ priority: e.target.value as Priority })}
                >
                  {(["p0", "p1", "p2", "p3"] as Priority[]).map((p) => (
                    <option key={p} value={p}>{tDynamic(lang, "priority", p)}</option>
                  ))}
                </select>
              </div>

              {item.kind === "bug" && (
                <div className="field">
                  <label>{t(lang, "severity")}</label>
                  <select
                    className="select"
                    disabled={!canEditFields}
                    value={item.severity ?? "normal"}
                    onChange={(e) => patchItem({ severity: e.target.value as Severity })}
                  >
                    {(["blocker", "critical", "normal", "minor"] as Severity[]).map((sv) => (
                      <option key={sv} value={sv}>{tDynamic(lang, "severity", sv)}</option>
                    ))}
                  </select>
                </div>
              )}

              {(item.kind === "bug" || item.kind === "task") && (
                <div className="field">
                  <label>{t(lang, "resolution")}</label>
                  <select
                    className="select"
                    disabled={!canEditFields}
                    value={item.resolution ?? ""}
                    onChange={(e) => patchItem({ resolution: (e.target.value || null) as Resolution | null })}
                  >
                    <option value="">{t(lang, "none")}</option>
                    {(["fixed", "by_design", "duplicate", "wontfix", "external", "cannot_repro"] as Resolution[]).map((r) => (
                      <option key={r} value={r}>{tDynamic(lang, "resolution", r)}</option>
                    ))}
                  </select>
                </div>
              )}

              <div className="field">
                <label>{item.kind === "bug" && item.status === "resolved" ? t(lang, "verifierLabel") : t(lang, "assignee")}</label>
                <select
                  className="select"
                  disabled={!canEditFields && !canReassignVerifier}
                  value={item.assignee_id ?? ""}
                  onChange={(e) => patchItem({ assignee_id: e.target.value || null })}
                >
                  <option value="">{t(lang, "unassigned")}</option>
                  {item.assignee_id && !members.some((m) => m.user_id === item.assignee_id) && (
                    <option value={item.assignee_id}>{item.assignee_name || item.assignee_username}</option>
                  )}
                  {members.map((m) => (
                    <option key={m.user_id} value={m.user_id}>{m.display_name || m.username}</option>
                  ))}
                </select>
              </div>

              {item.kind !== "bug" ? (
                <div className="field">
                  <label>{t(lang, "sprint")}</label>
                  <SprintPicker
                    lang={lang}
                    sprints={sprints}
                    value={item.sprint_ids ?? []}
                    disabled={!canEditFields}
                    align="right"
                    onChange={(nextIds) => void patchItem({ sprint_ids: nextIds })}
                  />
                </div>
              ) : (
                <div className="field">
                  <label>{t(lang, "sprint")}</label>
                  {item.sprints && item.sprints.length > 0 ? (
                    <div className="sprint-chips">
                      {item.sprints.map((sp) => (
                        <span key={sp.id} className={`sprint-chip ${sp.status === "closed" ? "closed" : ""}`}>
                          {sp.name}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <div className="muted">{t(lang, "backlog")}</div>
                  )}
                  <span className="field-hint">{t(lang, "bugSprintInheritedHint")}</span>
                </div>
              )}

              {item.kind !== "story" && (
                <div className="field">
                  <label>{item.kind === "bug" ? t(lang, "parentStoryOrTask") : t(lang, "parentStory")}</label>
                  <ParentPicker
                    lang={lang}
                    projectId={item.project_id}
                    allowedKinds={item.kind === "bug" ? ["story", "task"] : ["story"]}
                    value={
                      detail.parent
                        ? {
                            id: detail.parent.id,
                            project_key: item.project_key,
                            seq: detail.parent.seq,
                            kind: detail.parent.kind,
                            title: detail.parent.title,
                            status: detail.parent.status,
                          }
                        : null
                    }
                    excludeId={item.id}
                    disabled={!canEditFields}
                    align="right"
                    onChange={(next) => void patchItem({ parent_id: next?.id ?? null })}
                  />
                </div>
              )}

              <div className="field">
                <label>{t(lang, "module")}</label>
                <select
                  className="select"
                  disabled={!canEditFields}
                  value={item.module_id ?? ""}
                  onChange={(e) => patchItem({ module_id: e.target.value || null })}
                >
                  <option value="">{t(lang, "noModule")}</option>
                  {modules.map((m) => (
                    <option key={m.id} value={m.id}>{m.name}</option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label>{t(lang, "labels")}</label>
                <LabelPicker
                  lang={lang}
                  labels={labels}
                  value={item.label_ids ?? []}
                  disabled={!canEditFields}
                  align="right"
                  onChange={(nextIds) => void patchItem({ label_ids: nextIds })}
                />
              </div>

              <div className="field">
                <label>{t(lang, "estimateHours")}</label>
                <input
                  className="input"
                  type="number"
                  min="0"
                  step="0.5"
                  disabled={!canEditFields}
                  defaultValue={item.estimate_hours ?? ""}
                  key={`est-${item.id}-${item.estimate_hours}`}
                  onBlur={(e) => {
                    const next = e.target.value === "" ? null : Number(e.target.value);
                    if (next !== item.estimate_hours) void patchItem({ estimate_hours: next });
                  }}
                />
              </div>

              <div className="row-2" style={{ gap: 8 }}>
                <div className="field">
                  <label>{t(lang, "spentHours")}</label>
                  <div style={{ fontSize: 13.5, fontWeight: 600, padding: "6px 0" }}>
                    {item.spent_hours ?? 0}h
                  </div>
                </div>
                <div className="field">
                  <label>{t(lang, "remainingHours")}</label>
                  <input
                    className="input"
                    type="number"
                    min="0"
                    step="0.5"
                    disabled={!canEditFields}
                    defaultValue={item.remaining_hours ?? ""}
                    key={`rem-${item.id}-${item.remaining_hours}`}
                    onBlur={(e) => {
                      const next = e.target.value === "" ? null : Number(e.target.value);
                      if (next !== (item.remaining_hours ?? null)) void patchItem({ remaining_hours: next });
                    }}
                  />
                </div>
              </div>

              {item.kind !== "bug" && (
                <div className="field">
                  <label>{t(lang, "plannedStartDate")}</label>
                  <input
                    className="input"
                    type="date"
                    disabled={!canEditFields}
                    max={item.due_date ?? undefined}
                    value={item.start_date ?? ""}
                    onChange={(e) => patchItem({ start_date: e.target.value || null })}
                  />
                </div>
              )}

              <div className="field">
                <label>{t(lang, "dueDate")}</label>
                <input
                  className="input"
                  type="date"
                  disabled={!canEditFields}
                  min={item.kind !== "bug" ? item.start_date ?? undefined : undefined}
                  value={item.due_date ?? ""}
                  onChange={(e) => patchItem({ due_date: e.target.value || null })}
                />
              </div>

              <div className="field">
                <label>{t(lang, "reporter")}</label>
                <div style={{ fontSize: 13 }}>{item.reporter_name || item.reporter_username}</div>
              </div>
              <div className="field">
                <label>{t(lang, "updatedAt")}</label>
                <div className="muted">{formatTime(item.updated_at, lang)}</div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>

    {/* Resolve / Reopen / Complete centered modal with backdrop */}
    {bugAction && item && canEdit && (
      <div className="modal-overlay" onClick={() => setBugAction(null)}>
        <div className="modal" onClick={(e) => e.stopPropagation()}>
          <div className="modal-head">
            <h2>
              {t(
                lang,
                bugAction === "resolve"
                  ? "resolveConfirmTitle"
                  : bugAction === "complete"
                    ? "completeConfirmTitle"
                    : "reopenConfirmTitle",
              )}
            </h2>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setBugAction(null)}>✕</button>
          </div>
          <form onSubmit={submitBugAction}>
            {bugAction !== "complete" && (
              <div className={bugAction === "resolve" ? "row-2" : ""}>
                {bugAction === "resolve" && (
                  <div className="field">
                    <label>{t(lang, "resolution")}</label>
                    <select
                      className="select"
                      value={actionResolution}
                      onChange={(e) => setActionResolution(e.target.value as Resolution)}
                    >
                      {(["fixed", "by_design", "duplicate", "wontfix", "external", "cannot_repro"] as Resolution[]).map((r) => (
                        <option key={r} value={r}>{tDynamic(lang, "resolution", r)}</option>
                      ))}
                    </select>
                  </div>
                )}
                <div className="field">
                  <label>{t(lang, bugAction === "resolve" ? "assignVerifier" : "assignFixer")}</label>
                  <select
                    className="select"
                    value={actionAssigneeId}
                    onChange={(e) => setActionAssigneeId(e.target.value)}
                  >
                    <option value="">{t(lang, "unassigned")}</option>
                    {!members.some((m) => m.user_id === item.reporter_id) && (
                      <option value={item.reporter_id}>
                        {item.reporter_name || item.reporter_username} ({t(lang, "reporter")})
                      </option>
                    )}
                    {members.map((m) => (
                      <option key={m.user_id} value={m.user_id}>
                        {m.display_name || m.username}
                        {m.user_id === item.reporter_id ? ` (${t(lang, "reporter")})` : ""}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}
            {(bugAction === "resolve" || bugAction === "complete") && (
              <div className="field">
                <label>{t(lang, "optionalSpentHours")}</label>
                <input
                  className="input"
                  type="number"
                  min="0.01"
                  max="1000"
                  step="any"
                  value={actionSpent}
                  onChange={(e) => setActionSpent(e.target.value)}
                  placeholder={item.estimate_hours ? `${t(lang, "estimateHours")}: ${item.estimate_hours}` : ""}
                />
              </div>
            )}
            <div className="field">
              <MentionTextarea
                style={{ minHeight: 84 }}
                value={actionNote}
                onChange={setActionNote}
                members={members}
                placeholder={t(
                  lang,
                  bugAction === "resolve"
                    ? "resolveNotePlaceholder"
                    : bugAction === "complete"
                      ? "completeNotePlaceholder"
                      : "reopenReasonPlaceholder",
                )}
                autoFocus
              />
            </div>
            <div className="modal-foot">
              <button type="button" className="btn" onClick={() => setBugAction(null)}>
                {t(lang, "cancel")}
              </button>
              <button type="submit" className="btn btn-primary" disabled={actionBusy}>
                {t(
                  lang,
                  bugAction === "resolve"
                    ? "confirmResolve"
                    : bugAction === "complete"
                      ? "confirmComplete"
                      : "confirmReopen",
                )}
              </button>
            </div>
          </form>
        </div>
      </div>
    )}
    <ConfirmDialog
      open={Boolean(confirmState)}
      title={confirmState?.title ?? ""}
      message={confirmState?.message ?? ""}
      confirmLabel={confirmState?.confirmLabel ?? t(lang, "delete")}
      cancelLabel={t(lang, "cancel")}
      danger
      onConfirm={() => confirmState?.onConfirm()}
      onCancel={() => setConfirmState(null)}
    />
    </>
  );
};
