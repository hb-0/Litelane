import React, { useCallback, useEffect, useState } from "react";
import { apiFetch, formatTime } from "../api";
import { t, tDynamic } from "../i18n";
import { ConfirmDialog } from "./ConfirmDialog";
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
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    setRetentionDays(initialRetentionDays);
    setRetentionInput(String(initialRetentionDays));
  }, [initialRetentionDays]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    const qs = projectFilter ? `?project_id=${encodeURIComponent(projectFilter)}` : "";
    try {
      if (tab === "items") {
        const res = await apiFetch<{ retention_days: number; items: TrashedWorkItem[] }>(`/api/trash/items${qs}`);
        setItems(res.items);
        setRetentionDays(res.retention_days);
        setRetentionInput(String(res.retention_days));
      } else if (tab === "sprints") {
        const res = await apiFetch<{ retention_days: number; sprints: TrashedSprint[] }>(`/api/trash/sprints${qs}`);
        setSprints(res.sprints);
        setRetentionDays(res.retention_days);
        setRetentionInput(String(res.retention_days));
      } else if (tab === "cases") {
        const res = await apiFetch<{ retention_days: number; test_cases: TrashedTestCase[] }>(`/api/trash/test-cases${qs}`);
        setCases(res.test_cases);
        setRetentionDays(res.retention_days);
        setRetentionInput(String(res.retention_days));
      } else if (tab === "submissions") {
        const res = await apiFetch<{ retention_days: number; submissions: TrashedTestSubmission[] }>(`/api/trash/test-submissions${qs}`);
        setSubmissions(res.submissions);
        setRetentionDays(res.retention_days);
        setRetentionInput(String(res.retention_days));
      } else {
        const res = await apiFetch<{ retention_days: number; projects: TrashedProject[] }>("/api/trash/projects");
        setTrashedProjects(res.projects);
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
      await load();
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
      await load();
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

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div className="pill-tabs">
          {(
            [
              { key: "items", label: t(lang, "itemCountLabel") },
              { key: "sprints", label: t(lang, "sprints") },
              { key: "cases", label: t(lang, "testCases") },
              { key: "submissions", label: t(lang, "testSubmissions") },
              { key: "projects", label: t(lang, "projects") },
            ] as { key: TrashTab; label: string }[]
          ).map((tb) => (
            <button
              key={tb.key}
              type="button"
              className={`pill-tab ${tab === tb.key ? "active" : ""}`}
              onClick={() => {
                setTab(tb.key);
                setProjectFilter("");
              }}
            >
              {tb.label}
            </button>
          ))}
        </div>

        {tab !== "projects" && filterableProjects.length > 0 && (
          <select
            className="select select-inline"
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
          >
            <option value="">{t(lang, "allProjects")}</option>
            {filterableProjects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.key})
              </option>
            ))}
          </select>
        )}
      </div>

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
  );
};
