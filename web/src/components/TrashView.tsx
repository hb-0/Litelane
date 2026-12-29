import React, { useCallback, useEffect, useState } from "react";
import { apiFetch, formatTime } from "../api";
import { t, tDynamic } from "../i18n";
import { ConfirmDialog } from "./ConfirmDialog";
import { Select } from "./Select";
import type {
  Lang,
  ProjectSummary,
  TrashedProject,
  TrashedSprint,
  TrashedTestCase,
  TrashedTestSubmission,
  TrashedWorkItem,
} from "../types";

interface Props {
  lang: Lang;
  isAdmin: boolean;
  projects: ProjectSummary[];
  initialRetentionDays: number;
  onChanged?: () => void;
  onRetentionChanged?: (days: number) => void;
  onToast: (msg: string) => void;
}

type TrashTab = "items" | "sprints" | "cases" | "submissions" | "projects";
type TrashCounts = Partial<Record<TrashTab, number>>;

const TRASH_TAB_ICONS: Record<TrashTab, React.ReactNode> = {
  items: (
    <svg className="seg-tab-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="4" y="4" width="16" height="16" rx="2" />
      <path d="M8 9h8M8 13h8M8 17h5" />
    </svg>
  ),
  sprints: (
    <svg className="seg-tab-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  ),
  cases: (
    <svg className="seg-tab-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 3h6M10 3v6l-5 8a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-8V3" />
      <path d="M8 14h8" />
    </svg>
  ),
  submissions: (
    <svg className="seg-tab-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 19V5M5 12l7-7 7 7" />
      <path d="M5 19h14" />
    </svg>
  ),
  projects: (
    <svg className="seg-tab-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
    </svg>
  ),
};

function formatDaysLeft(lang: Lang, expiresAt: number): string {
  const diffMs = expiresAt - Date.now();
  if (diffMs <= 0) return t(lang, "purgeSoon");
  const days = Math.max(1, Math.ceil(diffMs / 86_400_000));
  return t(lang, "daysLeft").replace("{n}", String(days));
}

export const TrashView: React.FC<Props> = ({
  lang,
  isAdmin,
  projects,
  initialRetentionDays,
  onChanged,
  onRetentionChanged,
  onToast,
}) => {
  const [tab, setTab] = useState<TrashTab>("items");
  const [projectFilter, setProjectFilter] = useState("");
  const [items, setItems] = useState<TrashedWorkItem[]>([]);
  const [sprints, setSprints] = useState<TrashedSprint[]>([]);
  const [pendingDelete, setPendingDelete] = useState<{ id: string; msg: string } | null>(null);
  const [cases, setCases] = useState<TrashedTestCase[]>([]);
  const [submissions, setSubmissions] = useState<TrashedTestSubmission[]>([]);
  const [trashedProjects, setTrashedProjects] = useState<TrashedProject[]>([]);
  const [retentionDays, setRetentionDays] = useState(initialRetentionDays);
  const [retentionInput, setRetentionInput] = useState(String(initialRetentionDays));
  const [savingRetention, setSavingRetention] = useState(false);
  const [loading, setLoading] = useState(true);
  const [counts, setCounts] = useState<TrashCounts>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    setRetentionDays(initialRetentionDays);
    setRetentionInput(String(initialRetentionDays));
  }, [initialRetentionDays]);

  // ponytail: 复用现有 5 个回收站列表接口并行汇总计数（单类上限 LIMIT 200，显示为 200+）。
  // 若未来回收站条目长期超过 200，可在 src/routes/trash.ts 新增聚合接口 GET /api/trash/counts。
  const loadCounts = useCallback(async () => {
    const qs = projectFilter ? `?project_id=${encodeURIComponent(projectFilter)}` : "";
    const results = await Promise.allSettled([
      apiFetch<{ items: TrashedWorkItem[] }>(`/api/trash/items${qs}`),
      apiFetch<{ sprints: TrashedSprint[] }>(`/api/trash/sprints${qs}`),
      apiFetch<{ test_cases: TrashedTestCase[] }>(`/api/trash/test-cases${qs}`),
      apiFetch<{ submissions: TrashedTestSubmission[] }>(`/api/trash/test-submissions${qs}`),
      apiFetch<{ projects: TrashedProject[] }>("/api/trash/projects"),
    ]);
    const next: TrashCounts = {};
    if (results[0].status === "fulfilled") next.items = results[0].value.items.length;
    if (results[1].status === "fulfilled") next.sprints = results[1].value.sprints.length;
    if (results[2].status === "fulfilled") next.cases = results[2].value.test_cases.length;
    if (results[3].status === "fulfilled") next.submissions = results[3].value.submissions.length;
    if (results[4].status === "fulfilled") next.projects = results[4].value.projects.length;
    setCounts(next);
  }, [projectFilter]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    const qs = projectFilter ? `?project_id=${encodeURIComponent(projectFilter)}` : "";
    try {
      if (tab === "items") {
        const res = await apiFetch<{ retention_days: number; items: TrashedWorkItem[] }>(`/api/trash/items${qs}`);
        setItems(res.items);
        setCounts((prev) => ({ ...prev, items: res.items.length }));
        setRetentionDays(res.retention_days);
        setRetentionInput(String(res.retention_days));
      } else if (tab === "sprints") {
        const res = await apiFetch<{ retention_days: number; sprints: TrashedSprint[] }>(`/api/trash/sprints${qs}`);
        setSprints(res.sprints);
        setCounts((prev) => ({ ...prev, sprints: res.sprints.length }));
        setRetentionDays(res.retention_days);
        setRetentionInput(String(res.retention_days));
      } else if (tab === "cases") {
        const res = await apiFetch<{ retention_days: number; test_cases: TrashedTestCase[] }>(`/api/trash/test-cases${qs}`);
        setCases(res.test_cases);
        setCounts((prev) => ({ ...prev, cases: res.test_cases.length }));
        setRetentionDays(res.retention_days);
        setRetentionInput(String(res.retention_days));
      } else if (tab === "submissions") {
        const res = await apiFetch<{ retention_days: number; submissions: TrashedTestSubmission[] }>(`/api/trash/test-submissions${qs}`);
        setSubmissions(res.submissions);
        setCounts((prev) => ({ ...prev, submissions: res.submissions.length }));
        setRetentionDays(res.retention_days);
        setRetentionInput(String(res.retention_days));
      } else {
        const res = await apiFetch<{ retention_days: number; projects: TrashedProject[] }>("/api/trash/projects");
        setTrashedProjects(res.projects);
        setCounts((prev) => ({ ...prev, projects: res.projects.length }));
        setRetentionDays(res.retention_days);
        setRetentionInput(String(res.retention_days));
      }
    } catch (err: any) {
      setError(err?.message ?? "Load failed");
    } finally {
      setLoading(false);
    }
  }, [tab, projectFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void loadCounts();
  }, [loadCounts]);

  async function saveRetention(e: React.FormEvent) {
    e.preventDefault();
    const days = Number(retentionInput);
    if (!Number.isInteger(days) || days < 1 || days > 365) {
      setError(t(lang, "trashRetentionHint"));
      return;
    }
    setSavingRetention(true);
    setError("");
    try {
      const res = await apiFetch<{ retention_days: number }>("/api/admin/trash/settings", {
        method: "PATCH",
        body: { retention_days: days },
      });
      setRetentionDays(res.retention_days);
      setRetentionInput(String(res.retention_days));
      onRetentionChanged?.(res.retention_days);
      onToast(t(lang, "trashRetentionSaved"));
      await load();
    } catch (err: any) {
      setError(err?.message ?? "Save failed");
    } finally {
      setSavingRetention(false);
    }
  }

  function apiBaseFor(kind: TrashTab, id: string): string {
    if (kind === "items") return `/api/items/${id}`;
    if (kind === "sprints") return `/api/sprints/${id}`;
    if (kind === "cases") return `/api/test-cases/${id}`;
    if (kind === "submissions") return `/api/test-submissions/${id}`;
    return `/api/projects/${id}`;
  }

  async function restoreEntry(id: string) {
    setBusyId(id);
    setError("");
    try {
      await apiFetch(`${apiBaseFor(tab, id)}/restore`, { method: "POST" });
      onToast(t(lang, "restoredToast"));
      await Promise.all([load(), loadCounts()]);
      onChanged?.();
    } catch (err: any) {
      setError(err?.message ?? "Restore failed");
    } finally {
      setBusyId(null);
    }
  }

  function deleteForever(id: string, confirmMsg: string) {
    setPendingDelete({ id, msg: confirmMsg });
  }

  async function confirmDeleteForever() {
    if (!pendingDelete) return;
    const { id } = pendingDelete;
    setPendingDelete(null);
    setBusyId(id);
    setError("");
    try {
      await apiFetch(`${apiBaseFor(tab, id)}/permanent`, { method: "DELETE" });
      onToast(t(lang, "permanentlyDeletedToast"));
      await Promise.all([load(), loadCounts()]);
      onChanged?.();
    } catch (err: any) {
      setError(err?.message ?? "Delete failed");
    } finally {
      setBusyId(null);
    }
  }

  const filterableProjects = projects.filter((p) => {
    if (isAdmin) return true;
    if (tab === "sprints") return p.my_role === "owner";
    return p.my_role !== "viewer";
  });

  const hintText =
    tab === "items"
      ? `${t(lang, "trashProjectHint").replace("{days}", String(retentionDays))}${
          isAdmin ? "" : ` ${t(lang, "trashMemberHint")}`
        }`
      : tab === "sprints"
        ? t(lang, "trashSprintsHint").replace("{days}", String(retentionDays))
        : tab === "cases"
          ? t(lang, "trashCasesHint").replace("{days}", String(retentionDays))
          : tab === "submissions"
            ? t(lang, "trashSubmissionsHint").replace("{days}", String(retentionDays))
            : t(lang, "trashSystemHint").replace("{days}", String(retentionDays));

  function renderActions(id: string, confirmMsg: string) {
    return (
      <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
        <button
          type="button"
          className="btn btn-xs btn-primary"
          disabled={busyId === id}
          onClick={() => void restoreEntry(id)}
        >
          {t(lang, "restore")}
        </button>
        <button
          type="button"
          className="btn btn-xs btn-danger"
          disabled={busyId === id}
          onClick={() => void deleteForever(id, confirmMsg)}
        >
          {t(lang, "permanentDelete")}
        </button>
      </div>
    );
  }

  return (
    <>
      <nav className="seg-tabs-bar" aria-label={t(lang, "trash")}>
        <div className="seg-tabs" role="tablist">
          {(
            [
              { key: "items", label: t(lang, "itemCountLabel") },
              { key: "sprints", label: t(lang, "sprints") },
              { key: "cases", label: t(lang, "testCases") },
              { key: "submissions", label: t(lang, "testSubmissions") },
              { key: "projects", label: t(lang, "projects") },
            ] as { key: TrashTab; label: string }[]
          ).map((tb) => {
            const count = counts[tb.key];
            return (
              <button
                key={tb.key}
                type="button"
                role="tab"
                aria-selected={tab === tb.key}
                className={`seg-tab ${tab === tb.key ? "active" : ""}`}
                onClick={() => {
                  setTab(tb.key);
                  setProjectFilter("");
                }}
              >
                {TRASH_TAB_ICONS[tb.key]}
                <span>{tb.label}</span>
                {count !== undefined && (
                  <span className="seg-tab-badge">{count >= 200 ? "200+" : count}</span>
                )}
              </button>
            );
          })}
        </div>

        {tab !== "projects" && filterableProjects.length > 0 && (
          <Select
            variant="inline"
            clearable
            value={projectFilter}
            onChange={setProjectFilter}
            options={[
              { value: "", label: t(lang, "allProjects") },
              ...filterableProjects.map((p) => ({
                value: p.id,
                label: `${p.name} (${p.key})`,
              })),
            ]}
          />
        )}
      </nav>

      <div className="content">
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {error && <div className="error-banner">{error}</div>}

          {isAdmin && (
            <div className="panel">
              <form onSubmit={saveRetention} style={{ display: "flex", alignItems: "flex-end", gap: 12, flexWrap: "wrap" }}>
                <div className="field" style={{ marginBottom: 0, width: 140 }}>
                  <label>{t(lang, "trashRetentionLabel")}</label>
                  <input
                    className="input"
                    type="number"
                    min={1}
                    max={365}
                    step={1}
                    value={retentionInput}
                    onChange={(e) => setRetentionInput(e.target.value)}
                    required
                  />
                </div>
                <button type="submit" className="btn btn-primary btn-sm" disabled={savingRetention}>
                  {t(lang, "save")}
                </button>
                <span className="muted" style={{ fontSize: 12.5, paddingBottom: 6 }}>
                  {t(lang, "trashRetentionHint")}
                </span>
              </form>
            </div>
          )}

          <div className="muted" style={{ fontSize: 13 }}>{hintText}</div>

      <div className="table-wrap">
        {tab === "items" && (
          <table className="table">
            <thead>
              <tr>
                <th>#</th>
                <th>{t(lang, "projectColumn")}</th>
                <th>{t(lang, "type")}</th>
                <th>{t(lang, "title")}</th>
                <th>{t(lang, "deletedBy")}</th>
                <th>{t(lang, "deletedAt")}</th>
                <th>{t(lang, "autoDeleteIn")}</th>
                <th style={{ width: 190 }}></th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8} className="muted" style={{ textAlign: "center", padding: 24 }}>Loading...</td></tr>
              ) : items.length === 0 ? (
                <tr><td colSpan={8} className="muted" style={{ textAlign: "center", padding: 24 }}>{t(lang, "trashEmpty")}</td></tr>
              ) : (
                items.map((it) => (
                  <tr key={it.id}>
                    <td className="item-code">{it.project_key}-{it.seq}</td>
                    <td className="muted">{it.project_name}</td>
                    <td><span className={`badge badge-${it.kind}`}>{tDynamic(lang, "kind", it.kind)}</span></td>
                    <td className="item-title-cell">
                      {it.title}
                      {it.attachment_count > 0 && <span className="muted"> 📎{it.attachment_count}</span>}
                    </td>
                    <td>{it.deleted_by_name || it.deleted_by_username || "—"}</td>
                    <td className="muted">{formatTime(it.deleted_at, lang)}</td>
                    <td className="muted">{formatDaysLeft(lang, it.expires_at)}</td>
                    <td>{renderActions(it.id, t(lang, "confirmPermanentDeleteItem"))}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}

        {tab === "sprints" && (
          <table className="table">
            <thead>
              <tr>
                <th>{t(lang, "projectColumn")}</th>
                <th>{t(lang, "sprintName")}</th>
                <th>{t(lang, "status")}</th>
                <th>{t(lang, "itemCountLabel")}</th>
                <th>{t(lang, "deletedBy")}</th>
                <th>{t(lang, "deletedAt")}</th>
                <th>{t(lang, "autoDeleteIn")}</th>
                <th style={{ width: 190 }}></th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8} className="muted" style={{ textAlign: "center", padding: 24 }}>Loading...</td></tr>
              ) : sprints.length === 0 ? (
                <tr><td colSpan={8} className="muted" style={{ textAlign: "center", padding: 24 }}>{t(lang, "trashEmpty")}</td></tr>
              ) : (
                sprints.map((sp) => (
                  <tr key={sp.id}>
                    <td className="muted">{sp.project_name}</td>
                    <td className="item-title-cell">{sp.name}</td>
                    <td><span className="badge badge-muted">{tDynamic(lang, "sprint", sp.status)}</span></td>
                    <td className="muted">{sp.item_count}</td>
                    <td>{sp.deleted_by_name || sp.deleted_by_username || "—"}</td>
                    <td className="muted">{formatTime(sp.deleted_at, lang)}</td>
                    <td className="muted">{formatDaysLeft(lang, sp.expires_at)}</td>
                    <td>{renderActions(sp.id, t(lang, "confirmPermanentDeleteSprint").replace("{name}", sp.name))}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}

        {tab === "cases" && (
          <table className="table">
            <thead>
              <tr>
                <th>#</th>
                <th>{t(lang, "projectColumn")}</th>
                <th>{t(lang, "title")}</th>
                <th>{t(lang, "priority")}</th>
                <th>{t(lang, "deletedBy")}</th>
                <th>{t(lang, "deletedAt")}</th>
                <th>{t(lang, "autoDeleteIn")}</th>
                <th style={{ width: 190 }}></th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8} className="muted" style={{ textAlign: "center", padding: 24 }}>Loading...</td></tr>
              ) : cases.length === 0 ? (
                <tr><td colSpan={8} className="muted" style={{ textAlign: "center", padding: 24 }}>{t(lang, "trashEmpty")}</td></tr>
              ) : (
                cases.map((tc) => (
                  <tr key={tc.id}>
                    <td className="item-code">TC-{tc.seq}</td>
                    <td className="muted">{tc.project_name}</td>
                    <td className="item-title-cell">{tc.title}</td>
                    <td><span className={`badge badge-${tc.priority}`}>{tc.priority.toUpperCase()}</span></td>
                    <td>{tc.deleted_by_name || tc.deleted_by_username || "—"}</td>
                    <td className="muted">{formatTime(tc.deleted_at, lang)}</td>
                    <td className="muted">{formatDaysLeft(lang, tc.expires_at)}</td>
                    <td>{renderActions(tc.id, t(lang, "confirmPermanentDeleteCase"))}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}

        {tab === "submissions" && (
          <table className="table">
            <thead>
              <tr>
                <th>#</th>
                <th>{t(lang, "projectColumn")}</th>
                <th>{t(lang, "title")}</th>
                <th>{t(lang, "status")}</th>
                <th>{t(lang, "deletedBy")}</th>
                <th>{t(lang, "deletedAt")}</th>
                <th>{t(lang, "autoDeleteIn")}</th>
                <th style={{ width: 190 }}></th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8} className="muted" style={{ textAlign: "center", padding: 24 }}>Loading...</td></tr>
              ) : submissions.length === 0 ? (
                <tr><td colSpan={8} className="muted" style={{ textAlign: "center", padding: 24 }}>{t(lang, "trashEmpty")}</td></tr>
              ) : (
                submissions.map((sub) => (
                  <tr key={sub.id}>
                    <td className="item-code">TR-{sub.seq}</td>
                    <td className="muted">{sub.project_name}</td>
                    <td className="item-title-cell">
                      {sub.title}
                      {sub.env_version && <span className="muted"> · {sub.env_version}</span>}
                    </td>
                    <td><span className="badge badge-muted">{tDynamic(lang, "sub", sub.status)}</span></td>
                    <td>{sub.deleted_by_name || sub.deleted_by_username || "—"}</td>
                    <td className="muted">{formatTime(sub.deleted_at, lang)}</td>
                    <td className="muted">{formatDaysLeft(lang, sub.expires_at)}</td>
                    <td>{renderActions(sub.id, t(lang, "confirmPermanentDeleteSubmission"))}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}

        {tab === "projects" && (
          <table className="table">
            <thead>
              <tr>
                <th>{t(lang, "projectKey")}</th>
                <th>{t(lang, "projectName")}</th>
                <th>{t(lang, "itemCountLabel")}</th>
                <th>{t(lang, "attachmentsCountLabel")}</th>
                <th>{t(lang, "deletedBy")}</th>
                <th>{t(lang, "deletedAt")}</th>
                <th>{t(lang, "autoDeleteIn")}</th>
                <th style={{ width: 190 }}></th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8} className="muted" style={{ textAlign: "center", padding: 24 }}>Loading...</td></tr>
              ) : trashedProjects.length === 0 ? (
                <tr><td colSpan={8} className="muted" style={{ textAlign: "center", padding: 24 }}>{t(lang, "trashEmpty")}</td></tr>
              ) : (
                trashedProjects.map((p) => (
                  <tr key={p.id}>
                    <td className="item-code">{p.key}</td>
                    <td className="item-title-cell">{p.name}</td>
                    <td className="muted">{p.item_count}</td>
                    <td className="muted">{p.attachment_count}</td>
                    <td>{p.deleted_by_name || p.deleted_by_username || "—"}</td>
                    <td className="muted">{formatTime(p.deleted_at, lang)}</td>
                    <td className="muted">{formatDaysLeft(lang, p.expires_at)}</td>
                    <td>
                      {renderActions(
                        p.id,
                        t(lang, "confirmPermanentDeleteProject")
                          .replace("{name}", p.name)
                          .replace("{key}", p.key),
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}
      </div>
      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={t(lang, "permanentDelete")}
        message={pendingDelete?.msg ?? ""}
        confirmLabel={t(lang, "permanentDelete")}
        cancelLabel={t(lang, "cancel")}
        danger
        onConfirm={() => void confirmDeleteForever()}
        onCancel={() => setPendingDelete(null)}
      />
        </div>
      </div>
    </>
  );
};
