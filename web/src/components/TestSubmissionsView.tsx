import React, { useEffect, useState } from "react";
import { apiFetch, formatTime } from "../api";
import { t, tDynamic } from "../i18n";
import { MarkdownView } from "../markdown";
import type {
  Lang,
  ParentRef,
  ProjectMember,
  Sprint,
  SubmissionStatus,
  TestSubmission,
  TestSubmissionDetail,
} from "../types";
import { ConfirmDialog } from "./ConfirmDialog";
import { CreateSubmissionModal } from "./CreateSubmissionModal";
import type { BugPrefillFromCase } from "./TestsView";

interface Props {
  lang: Lang;
  projectId: string;
  members: ProjectMember[];
  sprints: Sprint[];
  canEdit: boolean;
  canOwner: boolean;
  meId: string;
  trashRetentionDays?: number;
  refreshKey: number;
  onOpenItem: (id: string) => void;
  onFileBug: (prefill: BugPrefillFromCase) => void;
  onToast: (msg: string) => void;
  onError: (msg: string) => void;
}

function subBadgeClass(status: SubmissionStatus): string {
  if (status === "passed") return "badge-done";
  if (status === "testing") return "badge-progress";
  if (status === "rejected") return "badge-bug";
  return "badge-review";
}

export const TestSubmissionsView: React.FC<Props> = ({
  lang,
  projectId,
  members,
  sprints,
  canEdit,
  canOwner,
  meId,
  trashRetentionDays = 30,
  refreshKey,
  onOpenItem,
  onFileBug,
  onToast,
  onError,
}) => {
  const [submissions, setSubmissions] = useState<TestSubmission[]>([]);
  const [statusFilter, setStatusFilter] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<TestSubmissionDetail | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [deletingSub, setDeletingSub] = useState<TestSubmission | null>(null);

  async function loadList() {
    const qs = statusFilter ? `?status=${statusFilter}` : "";
    try {
      const res = await apiFetch<{ submissions: TestSubmission[] }>(`/api/projects/${projectId}/test-submissions${qs}`);
      setSubmissions(res.submissions);
    } catch (err: any) {
      onError(err?.message ?? "Load failed");
    }
  }

  async function loadDetail(id: string) {
    try {
      const res = await apiFetch<TestSubmissionDetail>(`/api/test-submissions/${id}`);
      setDetail(res);
    } catch (err: any) {
      onError(err?.message ?? "Load failed");
    }
  }

  useEffect(() => {
    void loadList();
  }, [projectId, statusFilter, refreshKey]);

  useEffect(() => {
    if (expandedId) void loadDetail(expandedId);
    else setDetail(null);
  }, [expandedId, refreshKey]);

  async function updateStatus(sub: TestSubmission, nextStatus: SubmissionStatus) {
    let rejectReason = "";
    if (nextStatus === "rejected") {
      const r = prompt(t(lang, "rejectReasonPrompt"));
      if (r === null) return;
      rejectReason = r;
    }
    onError("");
    try {
      const res = await apiFetch<{ submission: TestSubmission; synced_cases: number }>(`/api/test-submissions/${sub.id}`, {
        method: "PATCH",
        body: {
          status: nextStatus,
          reject_reason: rejectReason,
          sync_cases: nextStatus === "testing",
        },
      });
      if (nextStatus === "testing" && res.synced_cases > 0) {
        onToast(`${t(lang, "acceptedSyncedToast")} · ${t(lang, "syncedCasesToast")} ${res.synced_cases}`);
      } else if (nextStatus === "testing") {
        onToast(t(lang, "acceptedSyncedToast"));
      }
      await loadList();
      if (expandedId === sub.id) await loadDetail(sub.id);
    } catch (err: any) {
      onError(err?.message ?? "Update failed");
    }
  }

  function removeSubmission(sub: TestSubmission) {
    setDeletingSub(sub);
  }

  async function confirmRemoveSubmission() {
    if (!deletingSub) return;
    const sub = deletingSub;
    setDeletingSub(null);
    onError("");
    try {
      await apiFetch(`/api/test-submissions/${sub.id}`, { method: "DELETE" });
      onToast(t(lang, "itemTrashedToast"));
      if (expandedId === sub.id) setExpandedId(null);
      await loadList();
    } catch (err: any) {
      onError(err?.message ?? "Delete failed");
    }
  }

  function fileBugForSubmission(sub: TestSubmission, item?: TestSubmission["items"][number], caseRow?: TestSubmissionDetail["cases"][number]) {
    const targetItem = item ?? sub.items[0];
    const parent: ParentRef | null = targetItem
      ? {
          id: targetItem.id,
          project_key: sub.project_key,
          seq: targetItem.seq,
          kind: targetItem.kind,
          title: targetItem.title,
        }
      : null;

    if (caseRow) {
      const parts: string[] = [];
      if (caseRow.precondition.trim()) parts.push(`### ${t(lang, "caseBugPrecondLabel")}\n${caseRow.precondition.trim()}`);
      if (caseRow.steps.trim()) parts.push(`### ${t(lang, "caseBugStepsLabel")}\n${caseRow.steps.trim()}`);
      if (caseRow.expected.trim()) parts.push(`### ${t(lang, "caseBugExpectedLabel")}\n${caseRow.expected.trim()}`);
      parts.push(`### ${t(lang, "caseBugActualLabel")}\n`);
      onFileBug({
        title: `${t(lang, "caseBugTitlePrefix")} TC-${caseRow.seq} ${caseRow.title}`.slice(0, 200),
        description: parts.join("\n\n"),
        parent,
        moduleId: caseRow.module_id,
        caseId: caseRow.id,
      });
      return;
    }

    onFileBug({
      title: `[TR-${sub.seq}] `,
      description: sub.env_version ? `${t(lang, "submissionEnv")}: ${sub.env_version}\n\n` : "",
      parent,
      moduleId: targetItem?.module_id ?? null,
      caseId: "",
    });
  }

  return (
    <div>
      <div className="filter-bar" style={{ justifyContent: "space-between" }}>
        <div className="pill-tabs">
          {(["", "pending", "testing", "rejected", "passed"] as const).map((st) => (
            <button
              key={st || "all"}
              type="button"
              className={`pill-tab ${statusFilter === st ? "active" : ""}`}
              onClick={() => setStatusFilter(st)}
            >
              {st ? tDynamic(lang, "sub", st) : t(lang, "all")}
            </button>
          ))}
        </div>

        {canEdit && (
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowCreate(true)}>
            + {t(lang, "newSubmission")}
          </button>
        )}
      </div>

      {submissions.length === 0 ? (
        <div className="panel muted" style={{ textAlign: "center", padding: 24 }}>{t(lang, "noItems")}</div>
      ) : (
        submissions.map((sub) => {
          const isOpen = expandedId === sub.id;
          const activeDetail = isOpen && detail?.submission.id === sub.id ? detail : null;
          return (
            <div key={sub.id} className="sprint-card">
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 10,
                  flexWrap: "wrap",
                  cursor: "pointer",
                }}
                onClick={() => setExpandedId((cur) => (cur === sub.id ? null : sub.id))}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", minWidth: 0 }}>
                  <span className="item-code">TR-{sub.seq}</span>
                  <strong style={{ fontSize: 14.5 }}>{sub.title}</strong>
                  <span className={`badge ${subBadgeClass(sub.status)}`}>{tDynamic(lang, "sub", sub.status)}</span>
                  {sub.env_version && <span className="module-chip">{sub.env_version}</span>}
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }} onClick={(e) => e.stopPropagation()}>
                  {canEdit && (sub.status === "pending" || sub.status === "rejected") && (
                    <button type="button" className="btn btn-xs btn-primary" onClick={() => void updateStatus(sub, "testing")}>
                      {t(lang, "acceptTest")}
                    </button>
                  )}
                  {canEdit && sub.status === "testing" && (
                    <>
                      <button type="button" className="btn btn-xs btn-primary" onClick={() => void updateStatus(sub, "passed")}>
                        {t(lang, "passTest")}
                      </button>
                      <button type="button" className="btn btn-xs btn-danger" onClick={() => void updateStatus(sub, "rejected")}>
                        {t(lang, "rejectTest")}
                      </button>
                    </>
                  )}
                  {canEdit && sub.status === "pending" && (
                    <button type="button" className="btn btn-xs btn-danger" onClick={() => void updateStatus(sub, "rejected")}>
                      {t(lang, "rejectTest")}
                    </button>
                  )}
                  {canEdit && (
                    <button type="button" className="btn btn-xs" onClick={() => fileBugForSubmission(sub)}>
                      + {t(lang, "fileBugFromCase")}
                    </button>
                  )}
                  {canEdit && (canOwner || sub.submitter_id === meId) && (
                    <button type="button" className="btn btn-xs btn-danger" onClick={() => void removeSubmission(sub)}>
                      {t(lang, "delete")}
                    </button>
                  )}
                </div>
              </div>

              <div className="muted" style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 6 }}>
                <span>{sub.submitter_name || sub.submitter_username} → {sub.assignee_name || sub.assignee_username || t(lang, "unassigned")}</span>
                {sub.sprint_name && <span>{t(lang, "sprint")}: {sub.sprint_name}</span>}
                <span>{sub.items.length} {t(lang, "batchSelectedSuffix")}</span>
                <span>{formatTime(sub.created_at, lang)}</span>
              </div>

              {sub.reject_reason && sub.status === "rejected" && (
                <div className="error-banner" style={{ marginTop: 8, marginBottom: 0 }}>
                  {sub.reject_reason}
                </div>
              )}

              {isOpen && (
                <div className="drawer-section" style={{ marginTop: 12, paddingTop: 12 }}>
                  {sub.notes && (
                    <div style={{ marginBottom: 10 }}>
                      <MarkdownView text={sub.notes} />
                    </div>
                  )}

                  {/* Submitted Stories & Tasks */}
                  <div style={{ marginBottom: 12 }}>
                    <div className="muted" style={{ fontWeight: 600, marginBottom: 6 }}>
                      {t(lang, "submissionItems")} ({sub.items.length})
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                      {sub.items.map((it) => (
                        <div
                          key={it.id}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 8,
                            padding: "6px 10px",
                            borderRadius: 8,
                            border: "1px solid var(--border)",
                            cursor: "pointer",
                          }}
                          onClick={() => onOpenItem(it.id)}
                        >
                          <span style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                            <span className={`badge badge-${it.kind}`}>{tDynamic(lang, "kind", it.kind)}</span>
                            <span className="item-code">{sub.project_key}-{it.seq}</span>
                            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{it.title}</span>
                          </span>
                          <span className="badge badge-open">{tDynamic(lang, "status", it.status)}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Related test cases (optional) */}
                  {activeDetail && (
                    <>
                      <div style={{ marginBottom: 12 }}>
                        <div className="muted" style={{ fontWeight: 600, marginBottom: 6 }}>
                          {t(lang, "submissionRelatedCases")} ({activeDetail.cases.length})
                        </div>
                        {activeDetail.cases.length === 0 ? (
                          <div className="muted">{t(lang, "submissionNoCasesHint")}</div>
                        ) : (
                          <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                            {activeDetail.cases.map((tc) => (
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
                                }}
                              >
                                <span style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                                  <span className="item-code">TC-{tc.seq}</span>
                                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{tc.title}</span>
                                  {tc.open_bug_count > 0 && <span className="badge badge-bug">{tc.open_bug_count} Bug</span>}
                                </span>
                                {canEdit && (
                                  <button
                                    type="button"
                                    className="btn btn-xs"
                                    onClick={() => fileBugForSubmission(sub, undefined, tc)}
                                  >
                                    {t(lang, "fileBugFromCase")}
                                  </button>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {activeDetail.bugs.length > 0 && (
                        <div>
                          <div className="muted" style={{ fontWeight: 600, marginBottom: 6 }}>
                            {t(lang, "submissionRelatedBugs")} ({activeDetail.bugs.length})
                          </div>
                          <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                            {activeDetail.bugs.map((b) => (
                              <div
                                key={b.id}
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  justifyContent: "space-between",
                                  gap: 8,
                                  padding: "6px 10px",
                                  borderRadius: 8,
                                  border: "1px solid var(--border)",
                                  cursor: "pointer",
                                }}
                                onClick={() => onOpenItem(b.id)}
                              >
                                <span style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                                  <span className="item-code">{b.project_key}-{b.seq}</span>
                                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{b.title}</span>
                                </span>
                                <span className="badge badge-open">{tDynamic(lang, "status", b.status)}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          );
        })
      )}

      {showCreate && (
        <CreateSubmissionModal
          lang={lang}
          projectId={projectId}
          members={members}
          sprints={sprints}
          onClose={() => setShowCreate(false)}
          onCreated={() => {
            setShowCreate(false);
            void loadList();
          }}
          onToast={onToast}
        />
      )}
      <ConfirmDialog
        open={Boolean(deletingSub)}
        title={t(lang, "delete")}
        message={t(lang, "confirmMoveSubmissionToTrash").replace("{days}", String(trashRetentionDays))}
        confirmLabel={t(lang, "delete")}
        cancelLabel={t(lang, "cancel")}
        danger
        onConfirm={() => void confirmRemoveSubmission()}
        onCancel={() => setDeletingSub(null)}
      />
    </div>
  );
};
