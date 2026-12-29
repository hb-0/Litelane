import React, { useEffect, useState } from "react";
import { apiFetch } from "../api";
import { t, tDynamic } from "../i18n";
import { MarkdownView } from "../markdown";
import type {
  Lang,
  ParentRef,
  Priority,
  ProjectMember,
  ProjectModule,
  Sprint,
  TestCase,
  TestRunRow,
  TestRunStatus,
  TestRunsResponse,
} from "../types";
import { ConfirmDialog } from "./ConfirmDialog";
import { ParentPicker } from "./ParentPicker";
import { Select } from "./Select";
import { TestSubmissionsView } from "./TestSubmissionsView";

export interface BugPrefillFromCase {
  title: string;
  description: string;
  parent: ParentRef | null;
  moduleId: string | null;
  caseId: string;
}

interface Props {
  lang: Lang;
  projectId: string;
  members: ProjectMember[];
  sprints: Sprint[];
  modules: ProjectModule[];
  canEdit: boolean;
  canOwner: boolean;
  meId: string;
  trashRetentionDays?: number;
  onFileBug: (prefill: BugPrefillFromCase) => void;
  onOpenItem: (id: string) => void;
  onToast: (msg: string) => void;
  onError: (msg: string) => void;
  refreshKey: number;
}

function runStatusBadge(status: TestRunStatus): string {
  if (status === "passed") return "badge-done";
  if (status === "failed") return "badge-bug";
  if (status === "blocked") return "badge-review";
  if (status === "skipped") return "badge-muted";
  return "badge-open";
}

export const TestsView: React.FC<Props> = ({
  lang,
  projectId,
  members,
  sprints,
  modules,
  canEdit,
  canOwner,
  meId,
  trashRetentionDays = 30,
  onFileBug,
  onOpenItem,
  onToast,
  onError,
  refreshKey,
}) => {
  const [subTab, setSubTab] = useState<"submissions" | "library" | "runs">("submissions");
  const [cases, setCases] = useState<TestCase[]>([]);
  const [moduleFilter, setModuleFilter] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("");
  const [searchQ, setSearchQ] = useState("");

  // Sprint execution state
  const [selectedSprintId, setSelectedSprintId] = useState<string>(() => {
    return sprints.find((s) => s.status === "active")?.id ?? sprints[0]?.id ?? "";
  });
  const [runsData, setRunsData] = useState<TestRunsResponse | null>(null);
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});

  // Case create/edit modal
  const [showCaseModal, setShowCaseModal] = useState(false);
  const [editingCase, setEditingCase] = useState<TestCase | null>(null);
  const [cTitle, setCTitle] = useState("");
  const [cModuleId, setCModuleId] = useState("");
  const [cPriority, setCPriority] = useState<Priority>("p2");
  const [cStory, setCStory] = useState<ParentRef | null>(null);
  const [cPrecond, setCPrecond] = useState("");
  const [cSteps, setCSteps] = useState("");
  const [cExpected, setCExpected] = useState("");
  const [saving, setSaving] = useState(false);
  const [deletingCase, setDeletingCase] = useState<TestCase | null>(null);

  // Add cases to sprint modal
  const [showAddPicker, setShowAddPicker] = useState(false);
  const [pickedCaseIds, setPickedCaseIds] = useState<string[]>([]);

  useEffect(() => {
    if (!selectedSprintId && sprints.length > 0) {
      setSelectedSprintId(sprints.find((s) => s.status === "active")?.id ?? sprints[0].id);
    }
  }, [sprints, selectedSprintId]);

  async function loadCases() {
    const params = new URLSearchParams();
    if (moduleFilter) params.set("module_id", moduleFilter);
    if (priorityFilter) params.set("priority", priorityFilter);
    if (searchQ.trim()) params.set("q", searchQ.trim());
    const qs = params.toString();
    try {
      const res = await apiFetch<{ test_cases: TestCase[] }>(
        `/api/projects/${projectId}/test-cases${qs ? `?${qs}` : ""}`,
      );
      setCases(res.test_cases);
    } catch (err: any) {
      onError(err?.message ?? "Load failed");
    }
  }

  async function loadRuns(spId: string) {
    if (!spId) {
      setRunsData(null);
      return;
    }
    try {
      const res = await apiFetch<TestRunsResponse>(`/api/sprints/${spId}/test-runs`);
      setRunsData(res);
    } catch (err: any) {
      onError(err?.message ?? "Load failed");
    }
  }

  useEffect(() => {
    void loadCases();
  }, [projectId, moduleFilter, priorityFilter, searchQ, refreshKey]);

  useEffect(() => {
    if (subTab === "runs" && selectedSprintId) {
      void loadRuns(selectedSprintId);
    }
  }, [subTab, selectedSprintId, refreshKey]);

  function openNewCase() {
    setEditingCase(null);
    setCTitle("");
    setCModuleId(moduleFilter && moduleFilter !== "none" ? moduleFilter : "");
    setCPriority("p2");
    setCStory(null);
    setCPrecond("");
    setCSteps("");
    setCExpected("");
    setShowCaseModal(true);
  }

  function openEditCase(tc: TestCase) {
    setEditingCase(tc);
    setCTitle(tc.title);
    setCModuleId(tc.module_id ?? "");
    setCPriority(tc.priority);
    setCStory(
      tc.story_id && tc.story_seq && tc.story_title
        ? {
            id: tc.story_id,
            project_key: tc.project_key,
            seq: tc.story_seq,
            kind: "story",
            title: tc.story_title,
            status: tc.story_status ?? undefined,
          }
        : null,
    );
    setCPrecond(tc.precondition);
    setCSteps(tc.steps);
    setCExpected(tc.expected);
    setShowCaseModal(true);
  }

  async function saveCase(e: React.FormEvent) {
    e.preventDefault();
    if (!cTitle.trim()) return;
    setSaving(true);
    onError("");
    const payload = {
      title: cTitle.trim(),
      module_id: cModuleId || null,
      priority: cPriority,
      story_id: cStory?.id ?? null,
      precondition: cPrecond,
      steps: cSteps,
      expected: cExpected,
    };
    try {
      if (editingCase) {
        await apiFetch(`/api/test-cases/${editingCase.id}`, { method: "PATCH", body: payload });
      } else {
        await apiFetch(`/api/projects/${projectId}/test-cases`, { method: "POST", body: payload });
      }
      setShowCaseModal(false);
      await loadCases();
      if (subTab === "runs" && selectedSprintId) await loadRuns(selectedSprintId);
    } catch (err: any) {
      onError(err?.message ?? "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function handleDuplicate(tc: TestCase) {
    onError("");
    try {
      await apiFetch(`/api/test-cases/${tc.id}/duplicate`, { method: "POST" });
      await loadCases();
    } catch (err: any) {
      onError(err?.message ?? "Failed");
    }
  }

  function handleDeleteCase(tc: TestCase) {
    setDeletingCase(tc);
  }

  async function confirmDeleteCase() {
    if (!deletingCase) return;
    const tc = deletingCase;
    setDeletingCase(null);
    onError("");
    try {
      await apiFetch(`/api/test-cases/${tc.id}`, { method: "DELETE" });
      onToast(t(lang, "itemTrashedToast"));
      await loadCases();
      if (subTab === "runs" && selectedSprintId) await loadRuns(selectedSprintId);
    } catch (err: any) {
      onError(err?.message ?? "Failed");
    }
  }

  async function handleSyncSprint() {
    if (!selectedSprintId) return;
    onError("");
    try {
      const res = await apiFetch<{ added: number }>(`/api/sprints/${selectedSprintId}/test-runs/sync`, {
        method: "POST",
      });
      onToast(`${t(lang, "syncedCasesToast")} ${res.added}`);
      await loadRuns(selectedSprintId);
    } catch (err: any) {
      onError(err?.message ?? "Failed");
    }
  }

  async function handleAddSelectedCases() {
    if (!selectedSprintId || pickedCaseIds.length === 0) return;
    onError("");
    try {
      const res = await apiFetch<{ added: number }>(`/api/sprints/${selectedSprintId}/test-runs`, {
        method: "POST",
        body: { case_ids: pickedCaseIds },
      });
      setShowAddPicker(false);
      setPickedCaseIds([]);
      onToast(`${t(lang, "syncedCasesToast")} ${res.added}`);
      await loadRuns(selectedSprintId);
    } catch (err: any) {
      onError(err?.message ?? "Failed");
    }
  }

  async function setRunStatus(row: TestRunRow, nextStatus: TestRunStatus, customNote?: string) {
    if (!selectedSprintId) return;
    onError("");
    try {
      await apiFetch(`/api/sprints/${selectedSprintId}/test-runs/${row.case_id}`, {
        method: "PATCH",
        body: { status: nextStatus, note: customNote ?? noteDrafts[row.case_id] ?? row.note },
      });
      await loadRuns(selectedSprintId);
    } catch (err: any) {
      onError(err?.message ?? "Failed");
    }
  }

  async function removeRun(caseId: string) {
    if (!selectedSprintId) return;
    onError("");
    try {
      await apiFetch(`/api/sprints/${selectedSprintId}/test-runs/${caseId}`, { method: "DELETE" });
      await loadRuns(selectedSprintId);
    } catch (err: any) {
      onError(err?.message ?? "Failed");
    }
  }

  function triggerFileBug(row: TestRunRow) {
    const sections: string[] = [];
    if (row.precondition.trim()) {
      sections.push(`### ${t(lang, "caseBugPrecondLabel")}\n${row.precondition.trim()}`);
    }
    if (row.steps.trim()) {
      sections.push(`### ${t(lang, "caseBugStepsLabel")}\n${row.steps.trim()}`);
    }
    if (row.expected.trim()) {
      sections.push(`### ${t(lang, "caseBugExpectedLabel")}\n${row.expected.trim()}`);
    }
    const failNote = (noteDrafts[row.case_id] ?? row.note).trim();
    if (failNote) {
      sections.push(`### ${t(lang, "caseBugNoteLabel")}\n${failNote}`);
    }
    sections.push(`### ${t(lang, "caseBugActualLabel")}\n`);

    onFileBug({
      title: `${t(lang, "caseBugTitlePrefix")} TC-${row.seq} ${row.title}`.slice(0, 200),
      description: sections.join("\n\n"),
      parent:
        row.story_id && row.story_seq && row.story_title
          ? {
              id: row.story_id,
              project_key: row.project_key,
              seq: row.story_seq,
              kind: "story",
              title: row.story_title,
            }
          : null,
      moduleId: row.module_id,
      caseId: row.case_id,
    });
  }

  const existingRunSet = new Set((runsData?.runs ?? []).map((r) => r.case_id));
  const libraryCandidates = cases.filter((c) => !existingRunSet.has(c.id));

  return (
    <div>
      {/* Sub-navigation */}
      <div className="filter-bar" style={{ justifyContent: "space-between", marginBottom: 12 }}>
        <div className="pill-tabs">
          <button
            type="button"
            className={`pill-tab ${subTab === "submissions" ? "active" : ""}`}
            onClick={() => setSubTab("submissions")}
          >
            {t(lang, "testSubmissions")}
          </button>
          <button
            type="button"
            className={`pill-tab ${subTab === "library" ? "active" : ""}`}
            onClick={() => setSubTab("library")}
          >
            {t(lang, "testLibrary")} ({cases.length})
          </button>
          <button
            type="button"
            className={`pill-tab ${subTab === "runs" ? "active" : ""}`}
            onClick={() => setSubTab("runs")}
          >
            {t(lang, "testRuns")}
          </button>
        </div>

        {subTab === "library" && canEdit && (
          <button type="button" className="btn btn-primary btn-sm" onClick={openNewCase}>
            + {t(lang, "newTestCase")}
          </button>
        )}
      </div>

      {/* Test Submissions */}
      {subTab === "submissions" && (
        <TestSubmissionsView
          lang={lang}
          projectId={projectId}
          members={members}
          sprints={sprints}
          canEdit={canEdit}
          canOwner={canOwner}
          meId={meId}
          trashRetentionDays={trashRetentionDays}
          refreshKey={refreshKey}
          onOpenItem={onOpenItem}
          onFileBug={onFileBug}
          onToast={onToast}
          onError={onError}
        />
      )}

      {/* Case Library */}
      {subTab === "library" && (
        <>
          <div className="filter-bar">
            <input
              className="input filter-search"
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              placeholder={t(lang, "caseSearchPlaceholder")}
            />
            {modules.length > 0 && (
              <Select
                variant="inline"
                clearable
                value={moduleFilter}
                onChange={setModuleFilter}
                options={[
                  { value: "", label: t(lang, "allModules") },
                  { value: "none", label: t(lang, "noModule") },
                  ...modules.map((m) => ({ value: m.id, label: m.name })),
                ]}
              />
            )}
            <Select
              variant="inline"
              clearable
              value={priorityFilter}
              onChange={setPriorityFilter}
              options={[
                { value: "", label: t(lang, "allPriorities") },
                ...(["p0", "p1", "p2", "p3"] as Priority[]).map((p) => ({
                  value: p,
                  label: tDynamic(lang, "priority", p),
                  dot: p === "p0" ? "var(--danger)" : p === "p1" ? "var(--warn)" : p === "p2" ? "var(--primary)" : "var(--muted)",
                })),
              ]}
            />
          </div>

          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>{t(lang, "title")}</th>
                  <th>{t(lang, "priority")}</th>
                  <th>{t(lang, "module")}</th>
                  <th>{t(lang, "parentStory")}</th>
                  <th>{t(lang, "bugs")}</th>
                  <th style={{ textAlign: "right" }}>{t(lang, "actions")}</th>
                </tr>
              </thead>
              <tbody>
                {cases.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="muted" style={{ textAlign: "center", padding: 24 }}>
                      {t(lang, "noItems")}
                    </td>
                  </tr>
                ) : (
                  cases.map((tc) => (
                    <tr key={tc.id} className="clickable" onClick={() => (canEdit ? openEditCase(tc) : undefined)}>
                      <td className="item-code">TC-{tc.seq}</td>
                      <td className="item-title-cell">{tc.title}</td>
                      <td><span className={`badge badge-${tc.priority}`}>{tc.priority.toUpperCase()}</span></td>
                      <td>{tc.module_name ? <span className="module-chip">{tc.module_name}</span> : <span className="muted">—</span>}</td>
                      <td onClick={(e) => e.stopPropagation()}>
                        {tc.story_id && tc.story_seq ? (
                          <button type="button" className="btn btn-xs btn-ghost" onClick={() => onOpenItem(tc.story_id!)}>
                            {tc.project_key}-{tc.story_seq} {tc.story_title}
                          </button>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td>
                        {tc.open_bug_count > 0 ? (
                          <span className="badge badge-bug">{tc.open_bug_count} / {tc.bug_count}</span>
                        ) : tc.bug_count > 0 ? (
                          <span className="muted">{tc.bug_count}</span>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td style={{ textAlign: "right", whiteSpace: "nowrap" }} onClick={(e) => e.stopPropagation()}>
                        {canEdit && (
                          <div style={{ display: "inline-flex", gap: 6 }}>
                            <button type="button" className="btn btn-xs" onClick={() => openEditCase(tc)}>
                              {t(lang, "edit")}
                            </button>
                            <button type="button" className="btn btn-xs" onClick={() => void handleDuplicate(tc)}>
                              {t(lang, "duplicateCase")}
                            </button>
                            {(canOwner || tc.created_by === meId) && (
                              <button type="button" className="btn btn-xs btn-danger" onClick={() => void handleDeleteCase(tc)}>
                                {t(lang, "delete")}
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* Sprint Test Execution */}
      {subTab === "runs" && (
        <>
          <div className="filter-bar" style={{ justifyContent: "space-between" }}>
            <Select
              variant="inline"
              value={selectedSprintId}
              onChange={setSelectedSprintId}
              options={[
                { value: "", label: t(lang, "noSprintSelected") },
                ...sprints.map((s) => ({
                  value: s.id,
                  label: s.name,
                  dot: s.status === "active" ? "var(--success)" : s.status === "planned" ? "var(--primary)" : "var(--muted)",
                  meta: tDynamic(lang, "sprint", s.status),
                })),
              ]}
            />

            {canEdit && selectedSprintId && (
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button type="button" className="btn btn-sm" onClick={() => void handleSyncSprint()}>
                  {t(lang, "syncSprintCases")}
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    setPickedCaseIds([]);
                    setShowAddPicker(true);
                  }}
                >
                  + {t(lang, "addFromLibrary")}
                </button>
              </div>
            )}
          </div>

          {!selectedSprintId ? (
            <div className="panel muted">{t(lang, "noSprintSelected")}</div>
          ) : runsData && (
            <>
              {/* Summary metrics bar */}
              <div className="stat-grid" style={{ marginBottom: 12 }}>
                <div className="stat-card">
                  <div className="stat-label">{t(lang, "all")}</div>
                  <div className="stat-value">{runsData.summary.total}</div>
                </div>
                <div className="stat-card">
                  <div className="stat-label">{t(lang, "tr_passed")} ({t(lang, "passRate")} {runsData.summary.pass_rate}%)</div>
                  <div className="stat-value" style={{ color: "var(--success)" }}>{runsData.summary.passed}</div>
                </div>
                <div className="stat-card">
                  <div className="stat-label">{t(lang, "tr_failed")}</div>
                  <div className="stat-value" style={{ color: "var(--danger)" }}>{runsData.summary.failed}</div>
                </div>
                <div className="stat-card">
                  <div className="stat-label">{t(lang, "tr_blocked")}</div>
                  <div className="stat-value" style={{ color: "var(--warn)" }}>{runsData.summary.blocked}</div>
                </div>
                <div className="stat-card">
                  <div className="stat-label">{t(lang, "tr_untested")}</div>
                  <div className="stat-value" style={{ color: "var(--muted)" }}>{runsData.summary.untested}</div>
                </div>
              </div>

              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>{t(lang, "title")}</th>
                      <th>{t(lang, "status")}</th>
                      <th>{t(lang, "bugs")}</th>
                      <th style={{ textAlign: "right" }}>{t(lang, "actions")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {runsData.runs.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="muted" style={{ textAlign: "center", padding: 24 }}>
                          {t(lang, "noItems")}
                        </td>
                      </tr>
                    ) : (
                      runsData.runs.map((row) => {
                        const expanded = expandedRunId === row.case_id;
                        return (
                          <React.Fragment key={row.case_id}>
                            <tr
                              className="clickable"
                              onClick={() => setExpandedRunId((cur) => (cur === row.case_id ? null : row.case_id))}
                            >
                              <td className="item-code">TC-{row.seq}</td>
                              <td className="item-title-cell">
                                <div>{row.title}</div>
                                <div className="muted" style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 2 }}>
                                  {row.module_name && <span className="module-chip">{row.module_name}</span>}
                                  {row.story_seq && <span>{row.project_key}-{row.story_seq}</span>}
                                  {row.note && <span>· {row.note}</span>}
                                </div>
                              </td>
                              <td>
                                <span className={`badge ${runStatusBadge(row.run_status)}`}>
                                  {tDynamic(lang, "tr", row.run_status)}
                                </span>
                              </td>
                              <td>
                                {row.open_bug_count > 0 ? (
                                  <span className="badge badge-bug">{row.open_bug_count} / {row.bug_count}</span>
                                ) : row.bug_count > 0 ? (
                                  <span className="muted">{row.bug_count}</span>
                                ) : (
                                  <span className="muted">—</span>
                                )}
                              </td>
                              <td style={{ textAlign: "right", whiteSpace: "nowrap" }} onClick={(e) => e.stopPropagation()}>
                                {canEdit && (
                                  <div style={{ display: "inline-flex", gap: 4, flexWrap: "wrap" }}>
                                    <button
                                      type="button"
                                      className={`btn btn-xs ${row.run_status === "passed" ? "btn-primary" : ""}`}
                                      onClick={() => void setRunStatus(row, "passed")}
                                    >
                                      ✓ {t(lang, "tr_passed")}
                                    </button>
                                    <button
                                      type="button"
                                      className={`btn btn-xs ${row.run_status === "failed" ? "btn-danger" : ""}`}
                                      onClick={() => void setRunStatus(row, "failed")}
                                    >
                                      ✕ {t(lang, "tr_failed")}
                                    </button>
                                    <button
                                      type="button"
                                      className="btn btn-xs"
                                      onClick={() => void setRunStatus(row, "blocked")}
                                    >
                                      ! {t(lang, "tr_blocked")}
                                    </button>
                                    {row.run_status === "failed" && (
                                      <button
                                        type="button"
                                        className="btn btn-xs btn-danger"
                                        onClick={() => triggerFileBug(row)}
                                      >
                                        {t(lang, "fileBugFromCase")}
                                      </button>
                                    )}
                                  </div>
                                )}
                              </td>
                            </tr>
                            {expanded && (
                              <tr>
                                <td colSpan={5} style={{ background: "var(--surface-low)" }}>
                                  <div style={{ display: "flex", flexDirection: "column", gap: 8, padding: "4px 6px" }}>
                                    {row.precondition && (
                                      <div>
                                        <strong className="muted">{t(lang, "casePrecondition")}:</strong>
                                        <MarkdownView text={row.precondition} />
                                      </div>
                                    )}
                                    {row.steps && (
                                      <div>
                                        <strong className="muted">{t(lang, "caseSteps")}:</strong>
                                        <MarkdownView text={row.steps} />
                                      </div>
                                    )}
                                    {row.expected && (
                                      <div>
                                        <strong className="muted">{t(lang, "caseExpected")}:</strong>
                                        <MarkdownView text={row.expected} />
                                      </div>
                                    )}
                                    {canEdit && (
                                      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginTop: 4 }}>
                                        <input
                                          className="input"
                                          style={{ flex: 1, minWidth: 200 }}
                                          value={noteDrafts[row.case_id] ?? row.note}
                                          onChange={(e) =>
                                            setNoteDrafts((prev) => ({ ...prev, [row.case_id]: e.target.value }))
                                          }
                                          placeholder={t(lang, "runNotePlaceholder")}
                                        />
                                        <button
                                          type="button"
                                          className="btn btn-xs"
                                          onClick={() => void setRunStatus(row, row.run_status)}
                                        >
                                          {t(lang, "save")}
                                        </button>
                                        <button
                                          type="button"
                                          className="btn btn-xs"
                                          onClick={() => triggerFileBug(row)}
                                        >
                                          {t(lang, "fileBugFromCase")}
                                        </button>
                                        <button
                                          type="button"
                                          className="btn btn-xs btn-danger"
                                          onClick={() => void removeRun(row.case_id)}
                                        >
                                          {t(lang, "remove")}
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}

      {/* Create / Edit Test Case Modal */}
      {showCaseModal && (
        <div className="modal-overlay" onClick={() => setShowCaseModal(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h2>{editingCase ? `${t(lang, "editTestCase")} (TC-${editingCase.seq})` : t(lang, "newTestCase")}</h2>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowCaseModal(false)}>✕</button>
            </div>
            <form onSubmit={saveCase}>
              <div className="field">
                <label>{t(lang, "title")} *</label>
                <input
                  className="input"
                  value={cTitle}
                  onChange={(e) => setCTitle(e.target.value)}
                  maxLength={200}
                  required
                  autoFocus
                />
              </div>
              <div className="row-2">
                <div className="field">
                  <label>{t(lang, "priority")}</label>
                  <Select
                    value={cPriority}
                    onChange={(v) => setCPriority(v as Priority)}
                    options={(["p0", "p1", "p2", "p3"] as Priority[]).map((p) => ({
                      value: p,
                      label: tDynamic(lang, "priority", p),
                      dot: p === "p0" ? "var(--danger)" : p === "p1" ? "var(--warn)" : p === "p2" ? "var(--primary)" : "var(--muted)",
                    }))}
                  />
                </div>
                <div className="field">
                  <label>{t(lang, "module")}</label>
                  <Select
                    value={cModuleId}
                    onChange={setCModuleId}
                    options={[
                      { value: "", label: t(lang, "noModule") },
                      ...modules.map((m) => ({ value: m.id, label: m.name })),
                    ]}
                  />
                </div>
              </div>
              <div className="field">
                <label>{t(lang, "parentStory")}</label>
                <ParentPicker
                  lang={lang}
                  projectId={projectId}
                  allowedKinds={["story"]}
                  value={cStory}
                  onChange={setCStory}
                />
              </div>
              <div className="field">
                <label>{t(lang, "casePrecondition")}</label>
                <textarea className="textarea" rows={2} value={cPrecond} onChange={(e) => setCPrecond(e.target.value)} />
              </div>
              <div className="field">
                <label>{t(lang, "caseSteps")}</label>
                <textarea className="textarea" rows={4} value={cSteps} onChange={(e) => setCSteps(e.target.value)} />
              </div>
              <div className="field">
                <label>{t(lang, "caseExpected")}</label>
                <textarea className="textarea" rows={3} value={cExpected} onChange={(e) => setCExpected(e.target.value)} />
              </div>
              <div className="modal-foot">
                <button type="button" className="btn" onClick={() => setShowCaseModal(false)}>{t(lang, "cancel")}</button>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {t(lang, "save")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Manual add cases from library to sprint */}
      {showAddPicker && (
        <div className="modal-overlay" onClick={() => setShowAddPicker(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h2>{t(lang, "addFromLibrary")}</h2>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowAddPicker(false)}>✕</button>
            </div>
            {libraryCandidates.length === 0 ? (
              <div className="muted" style={{ padding: "12px 0" }}>{t(lang, "noItems")}</div>
            ) : (
              <div style={{ maxHeight: 340, overflowY: "auto", display: "flex", flexDirection: "column", gap: 6 }}>
                {libraryCandidates.map((tc) => {
                  const checked = pickedCaseIds.includes(tc.id);
                  return (
                    <label
                      key={tc.id}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        padding: "7px 10px",
                        borderRadius: 8,
                        border: "1px solid var(--border)",
                        cursor: "pointer",
                      }}
                    >
                      <input
                        type="checkbox"
                        className="row-check"
                        checked={checked}
                        onChange={() =>
                          setPickedCaseIds((prev) =>
                            prev.includes(tc.id) ? prev.filter((x) => x !== tc.id) : [...prev, tc.id],
                          )
                        }
                      />
                      <span className="item-code">TC-{tc.seq}</span>
                      <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {tc.title}
                      </span>
                      {tc.module_name && <span className="module-chip">{tc.module_name}</span>}
                    </label>
                  );
                })}
              </div>
            )}
            <div className="modal-foot">
              <button type="button" className="btn" onClick={() => setShowAddPicker(false)}>{t(lang, "cancel")}</button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={pickedCaseIds.length === 0}
                onClick={() => void handleAddSelectedCases()}
              >
                {t(lang, "addSelectedCases")} ({pickedCaseIds.length})
              </button>
            </div>
          </div>
        </div>
      )}
      <ConfirmDialog
        open={Boolean(deletingCase)}
        title={t(lang, "delete")}
        message={t(lang, "confirmMoveCaseToTrash").replace("{days}", String(trashRetentionDays))}
        confirmLabel={t(lang, "delete")}
        cancelLabel={t(lang, "cancel")}
        danger
        onConfirm={() => void confirmDeleteCase()}
        onCancel={() => setDeletingCase(null)}
      />
    </div>
  );
};
