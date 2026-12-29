import React, { useCallback, useEffect, useState } from "react";
import { apiFetch, formatTime } from "../api";
import { t, tDynamic } from "../i18n";
import type { Lang, TrashedProject, TrashedWorkItem } from "../types";

interface Props {
  lang: Lang;
  mode: "project" | "system";
  projectId?: string;
  canViewAll?: boolean;
  refreshKey?: number;
  onChanged?: () => void;
  onRetentionChanged?: (days: number) => void;
  onToast: (msg: string) => void;
  onError?: (msg: string) => void;
}

function formatDaysLeft(lang: Lang, expiresAt: number): string {
  const diffMs = expiresAt - Date.now();
  if (diffMs <= 0) return t(lang, "purgeSoon");
  const days = Math.max(1, Math.ceil(diffMs / 86_400_000));
  return t(lang, "daysLeft").replace("{n}", String(days));
}

export const TrashView: React.FC<Props> = ({
  lang,
  mode,
  projectId,
  canViewAll = true,
  refreshKey = 0,
  onChanged,
  onRetentionChanged,
  onToast,
  onError,
}) => {
  const [items, setItems] = useState<TrashedWorkItem[]>([]);
  const [projects, setProjects] = useState<TrashedProject[]>([]);
  const [retentionDays, setRetentionDays] = useState(30);
  const [retentionInput, setRetentionInput] = useState("30");
  const [savingRetention, setSavingRetention] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [localError, setLocalError] = useState("");

  const reportError = useCallback(
    (msg: string) => {
      setLocalError(msg);
      onError?.(msg);
    },
    [onError],
  );

  const load = useCallback(async () => {
    setLoading(true);
    setLocalError("");
    try {
      if (mode === "project" && projectId) {
        const res = await apiFetch<{ retention_days: number; items: TrashedWorkItem[] }>(
          `/api/projects/${projectId}/trash`,
        );
        setItems(res.items);
        setRetentionDays(res.retention_days);
      } else {
        const res = await apiFetch<{ retention_days: number; projects: TrashedProject[] }>(
          "/api/trash/projects",
        );
        setProjects(res.projects);
        setRetentionDays(res.retention_days);
        setRetentionInput(String(res.retention_days));
      }
    } catch (err: any) {
      reportError(err?.message ?? "Load failed");
    } finally {
      setLoading(false);
    }
  }, [mode, projectId, reportError]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  async function saveRetention(e: React.FormEvent) {
    e.preventDefault();
    const days = Number(retentionInput);
    if (!Number.isInteger(days) || days < 1 || days > 365) {
      reportError(t(lang, "trashRetentionHint"));
      return;
    }
    setSavingRetention(true);
    setLocalError("");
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
      reportError(err?.message ?? "Save failed");
    } finally {
      setSavingRetention(false);
    }
  }

  async function restoreItem(id: string) {
    setBusyId(id);
    setLocalError("");
    try {
      const path = mode === "project" ? `/api/items/${id}/restore` : `/api/projects/${id}/restore`;
      await apiFetch(path, { method: "POST" });
      onToast(t(lang, "restoredToast"));
      await load();
      onChanged?.();
    } catch (err: any) {
      reportError(err?.message ?? "Restore failed");
    } finally {
      setBusyId(null);
    }
  }

  async function deleteForever(id: string, confirmMsg: string) {
    if (!confirm(confirmMsg)) return;
    setBusyId(id);
    setLocalError("");
    try {
      const path = mode === "project" ? `/api/items/${id}/permanent` : `/api/projects/${id}/permanent`;
      await apiFetch(path, { method: "DELETE" });
      onToast(t(lang, "permanentlyDeletedToast"));
      await load();
      onChanged?.();
    } catch (err: any) {
      reportError(err?.message ?? "Delete failed");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {localError && <div className="error-banner">{localError}</div>}

      {mode === "system" && (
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

      <div className="muted" style={{ fontSize: 13 }}>
        {mode === "project"
          ? `${t(lang, "trashProjectHint").replace("{days}", String(retentionDays))}${
              canViewAll ? "" : ` ${t(lang, "trashMemberHint")}`
            }`
          : t(lang, "trashSystemHint")}
      </div>

      <div className="table-wrap">
        {mode === "project" ? (
          <table className="table">
            <thead>
              <tr>
                <th>#</th>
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
                <tr>
                  <td colSpan={7} className="muted" style={{ textAlign: "center", padding: 24 }}>
                    Loading...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="muted" style={{ textAlign: "center", padding: 24 }}>
                    {t(lang, "trashEmpty")}
                  </td>
                </tr>
              ) : (
                items.map((it) => (
                  <tr key={it.id}>
                    <td className="item-code">
                      {it.project_key}-{it.seq}
                    </td>
                    <td>
                      <span className={`badge badge-${it.kind}`}>{tDynamic(lang, "kind", it.kind)}</span>
                    </td>
                    <td className="item-title-cell">
                      {it.title}
                      {it.attachment_count > 0 && <span className="muted"> 📎{it.attachment_count}</span>}
                    </td>
                    <td>{it.deleted_by_name || it.deleted_by_username || "—"}</td>
                    <td className="muted">{formatTime(it.deleted_at, lang)}</td>
                    <td className="muted">{formatDaysLeft(lang, it.expires_at)}</td>
                    <td>
                      <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                        <button
                          type="button"
                          className="btn btn-xs btn-primary"
                          disabled={busyId === it.id}
                          onClick={() => void restoreItem(it.id)}
                        >
                          {t(lang, "restore")}
                        </button>
                        <button
                          type="button"
                          className="btn btn-xs btn-danger"
                          disabled={busyId === it.id}
                          onClick={() => void deleteForever(it.id, t(lang, "confirmPermanentDeleteItem"))}
                        >
                          {t(lang, "permanentDelete")}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        ) : (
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
                <tr>
                  <td colSpan={8} className="muted" style={{ textAlign: "center", padding: 24 }}>
                    Loading...
                  </td>
                </tr>
              ) : projects.length === 0 ? (
                <tr>
                  <td colSpan={8} className="muted" style={{ textAlign: "center", padding: 24 }}>
                    {t(lang, "trashEmpty")}
                  </td>
                </tr>
              ) : (
                projects.map((p) => (
                  <tr key={p.id}>
                    <td className="item-code">{p.key}</td>
                    <td className="item-title-cell">{p.name}</td>
                    <td className="muted">{p.item_count}</td>
                    <td className="muted">{p.attachment_count}</td>
                    <td>{p.deleted_by_name || p.deleted_by_username || "—"}</td>
                    <td className="muted">{formatTime(p.deleted_at, lang)}</td>
                    <td className="muted">{formatDaysLeft(lang, p.expires_at)}</td>
                    <td>
                      <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                        <button
                          type="button"
                          className="btn btn-xs btn-primary"
                          disabled={busyId === p.id}
                          onClick={() => void restoreItem(p.id)}
                        >
                          {t(lang, "restore")}
                        </button>
                        <button
                          type="button"
                          className="btn btn-xs btn-danger"
                          disabled={busyId === p.id}
                          onClick={() =>
                            void deleteForever(
                              p.id,
                              t(lang, "confirmPermanentDeleteProject")
                                .replace("{name}", p.name)
                                .replace("{key}", p.key),
                            )
                          }
                        >
                          {t(lang, "permanentDelete")}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
