import React, { useEffect, useState } from "react";
import { apiFetch } from "../api";
import { t, tDynamic } from "../i18n";
import type { BugStatsData, Lang } from "../types";

interface Props {
  lang: Lang;
  projectId: string;
  sprintFilter: string;
  refreshKey: number;
  onFilterByAssignee: (assigneeId: string) => void;
  onFilterByReporter: (reporterId: string) => void;
}

function statusColor(status: string): string {
  if (status === "in_progress") return "var(--primary)";
  if (status === "resolved") return "var(--warn)";
  if (status === "closed") return "var(--success)";
  return "var(--danger)";
}

function severityColor(sev: string): string {
  if (sev === "blocker") return "var(--danger)";
  if (sev === "critical") return "var(--warn)";
  if (sev === "normal") return "var(--primary)";
  return "var(--muted)";
}

function priorityColor(prio: string): string {
  if (prio === "p0") return "var(--danger)";
  if (prio === "p1") return "var(--warn)";
  if (prio === "p2") return "var(--primary)";
  return "var(--muted)";
}

export const BugStatsView: React.FC<Props> = ({
  lang,
  projectId,
  sprintFilter,
  refreshKey,
  onFilterByAssignee,
  onFilterByReporter,
}) => {
  const [data, setData] = useState<BugStatsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [memberTab, setMemberTab] = useState<"assignee" | "reporter">("assignee");

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError("");
      try {
        const params = new URLSearchParams();
        if (sprintFilter) params.set("sprint_id", sprintFilter);
        const qs = params.toString();
        const res = await apiFetch<BugStatsData>(
          `/api/projects/${projectId}/bug-stats${qs ? `?${qs}` : ""}`,
        );
        if (!cancelled) setData(res);
      } catch (err: any) {
        if (!cancelled) setError(err?.message ?? "Load failed");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [projectId, sprintFilter, refreshKey]);

  if (error) return <div className="error-banner">{error}</div>;
  if (loading && !data) return <div className="muted" style={{ padding: 24 }}>Loading...</div>;
  if (!data) return null;

  const { summary } = data;
  const maxAssigneeOpen = Math.max(1, ...data.by_assignee.map((a) => a.open));
  const maxReporterTotal = Math.max(1, ...data.by_reporter.map((r) => r.total));
  const totalResolutions = data.by_resolution.reduce((sum, x) => sum + x.count, 0);

  return (
    <div>
      {/* Overview cards */}
      <div className="stat-grid">
        <div className="stat-card">
          <div className="stat-label">{t(lang, "bugStatsTotal")}</div>
          <div className="stat-value">{summary.total}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">{t(lang, "bugStatsOpen")}</div>
          <div className="stat-value" style={{ color: "var(--danger)" }}>{summary.open}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">{t(lang, "bugStatsActiveFix")}</div>
          <div className="stat-value" style={{ color: "var(--primary)" }}>{summary.active_fix}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">{t(lang, "bugStatsPendingVerify")}</div>
          <div className="stat-value" style={{ color: "var(--warn)" }}>{summary.pending_verify}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">{t(lang, "bugStatsClosed")} ({t(lang, "bugStatsCloseRate")} {summary.close_rate}%)</div>
          <div className="stat-value" style={{ color: "var(--success)" }}>{summary.closed}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">{t(lang, "bugStatsHighSev")}</div>
          <div className="stat-value" style={{ color: summary.open_high_severity > 0 ? "var(--danger)" : "var(--muted)" }}>
            {summary.open_high_severity}
          </div>
        </div>
      </div>

      {/* By member panel */}
      <div className="panel">
        <div className="panel-head" style={{ flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <h2>{t(lang, "bugStatsByMember")}</h2>
            <span className="muted">{t(lang, "bugStatsClickHint")}</span>
          </div>
          <div className="pill-tabs">
            <button
              type="button"
              className={`pill-tab ${memberTab === "assignee" ? "active" : ""}`}
              onClick={() => setMemberTab("assignee")}
            >
              {t(lang, "bugStatsTabAssignee")}
            </button>
            <button
              type="button"
              className={`pill-tab ${memberTab === "reporter" ? "active" : ""}`}
              onClick={() => setMemberTab("reporter")}
            >
              {t(lang, "bugStatsTabReporter")}
            </button>
          </div>
        </div>

        {memberTab === "assignee" ? (
          data.by_assignee.length === 0 ? (
            <div className="muted">{t(lang, "noItems")}</div>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>{t(lang, "bugStatsMember")}</th>
                    <th>{t(lang, "bugStatsOpen")}</th>
                    <th>{t(lang, "bugStatsCurrentLoad")}</th>
                    <th>{t(lang, "bugStatsActiveFix")}</th>
                    <th>{t(lang, "bugStatsPendingVerify")}</th>
                    <th>{t(lang, "bugStatsHighSev")}</th>
                    <th>{t(lang, "bugStatsClosed")}</th>
                    <th>{t(lang, "bugStatsTotal")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.by_assignee.map((row) => {
                    const pct = summary.open > 0 ? Math.round((row.open / summary.open) * 100) : 0;
                    const barW = row.open > 0 ? Math.round((row.open / maxAssigneeOpen) * 100) : 0;
                    const name = row.user_id ? row.display_name || row.username : t(lang, "unassigned");
                    return (
                      <tr
                        key={row.user_id ?? "__unassigned__"}
                        className="clickable"
                        onClick={() => onFilterByAssignee(row.user_id ?? "unassigned")}
                      >
                        <td style={{ fontWeight: 500 }}>
                          {row.user_id ? name : <span className="muted">{name}</span>}
                        </td>
                        <td>
                          <strong style={{ color: row.open > 0 ? "var(--danger)" : "var(--muted)" }}>{row.open}</strong>
                        </td>
                        <td>
                          <div className="mini-bar-wrap">
                            <div className="bar-track">
                              <div
                                className="bar-fill"
                                style={{
                                  width: `${barW}%`,
                                  background: row.open_high_severity > 0 ? "var(--danger)" : "var(--primary)",
                                }}
                              />
                            </div>
                            <span className="muted" style={{ width: 34, textAlign: "right" }}>{pct}%</span>
                          </div>
                        </td>
                        <td>{row.active_fix}</td>
                        <td style={{ color: row.pending_verify > 0 ? "var(--warn)" : undefined }}>{row.pending_verify}</td>
                        <td>
                          {row.open_high_severity > 0 ? (
                            <span className="badge badge-p0">{row.open_high_severity}</span>
                          ) : (
                            <span className="muted">0</span>
                          )}
                        </td>
                        <td className="muted">{row.closed}</td>
                        <td className="muted">{row.total}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : data.by_reporter.length === 0 ? (
          <div className="muted">{t(lang, "noItems")}</div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t(lang, "bugStatsMember")}</th>
                  <th>{t(lang, "bugStatsReportedTotal")}</th>
                  <th>{t(lang, "bugStatsCurrentLoad")}</th>
                  <th>{t(lang, "bugStatsOpen")}</th>
                  <th>{t(lang, "bugStatsPendingVerify")}</th>
                  <th>{t(lang, "bugStatsClosed")}</th>
                </tr>
              </thead>
              <tbody>
                {data.by_reporter.map((row) => {
                  const pct = summary.total > 0 ? Math.round((row.total / summary.total) * 100) : 0;
                  const barW = Math.round((row.total / maxReporterTotal) * 100);
                  return (
                    <tr key={row.user_id} className="clickable" onClick={() => onFilterByReporter(row.user_id)}>
                      <td style={{ fontWeight: 500 }}>{row.display_name || row.username}</td>
                      <td><strong>{row.total}</strong></td>
                      <td>
                        <div className="mini-bar-wrap">
                          <div className="bar-track">
                            <div className="bar-fill" style={{ width: `${barW}%`, background: "var(--purple)" }} />
                          </div>
                          <span className="muted" style={{ width: 34, textAlign: "right" }}>{pct}%</span>
                        </div>
                      </td>
                      <td style={{ color: row.open > 0 ? "var(--danger)" : undefined }}>{row.open}</td>
                      <td style={{ color: row.pending_verify > 0 ? "var(--warn)" : undefined }}>{row.pending_verify}</td>
                      <td className="muted">{row.closed}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Multi-dimensional distributions */}
      <div className="stats-grid-2">
        <div className="panel" style={{ marginBottom: 0 }}>
          <div className="panel-head">
            <h2>{t(lang, "bugStatsByStatus")}</h2>
          </div>
          {summary.total === 0 ? (
            <div className="muted">{t(lang, "noItems")}</div>
          ) : (
            data.by_status.map((row) => {
              const pct = Math.round((row.count / summary.total) * 100);
              return (
                <div key={row.key} className="bar-row">
                  <div className="bar-row-head">
                    <span>{tDynamic(lang, "status", row.key)}</span>
                    <span className="muted">{row.count} ({pct}%)</span>
                  </div>
                  <div className="bar-track">
                    <div className="bar-fill" style={{ width: `${pct}%`, background: statusColor(row.key) }} />
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="panel" style={{ marginBottom: 0 }}>
          <div className="panel-head">
            <h2>{t(lang, "bugStatsBySeverity")}</h2>
            <span className="muted">{t(lang, "bugStatsOpenOfTotal")}</span>
          </div>
          {summary.total === 0 ? (
            <div className="muted">{t(lang, "noItems")}</div>
          ) : (
            data.by_severity.map((row) => {
              const pct = Math.round((row.total / summary.total) * 100);
              return (
                <div key={row.key} className="bar-row">
                  <div className="bar-row-head">
                    <span>{tDynamic(lang, "severity", row.key)}</span>
                    <span className="muted">
                      <strong style={{ color: row.open > 0 ? severityColor(row.key) : undefined }}>{row.open}</strong> / {row.total}
                    </span>
                  </div>
                  <div className="bar-track">
                    <div className="bar-fill" style={{ width: `${pct}%`, background: severityColor(row.key) }} />
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="panel" style={{ marginBottom: 0 }}>
          <div className="panel-head">
            <h2>{t(lang, "bugStatsByPriority")}</h2>
            <span className="muted">{t(lang, "bugStatsOpenOfTotal")}</span>
          </div>
          {summary.total === 0 ? (
            <div className="muted">{t(lang, "noItems")}</div>
          ) : (
            data.by_priority.map((row) => {
              const pct = Math.round((row.total / summary.total) * 100);
              return (
                <div key={row.key} className="bar-row">
                  <div className="bar-row-head">
                    <span>{tDynamic(lang, "priority", row.key)}</span>
                    <span className="muted">
                      <strong style={{ color: row.open > 0 ? priorityColor(row.key) : undefined }}>{row.open}</strong> / {row.total}
                    </span>
                  </div>
                  <div className="bar-track">
                    <div className="bar-fill" style={{ width: `${pct}%`, background: priorityColor(row.key) }} />
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="panel" style={{ marginBottom: 0 }}>
          <div className="panel-head">
            <h2>{t(lang, "bugStatsByResolution")}</h2>
          </div>
          {data.by_resolution.length === 0 ? (
            <div className="muted">{t(lang, "noItems")}</div>
          ) : (
            data.by_resolution.map((row) => {
              const pct = totalResolutions > 0 ? Math.round((row.count / totalResolutions) * 100) : 0;
              return (
                <div key={row.key} className="bar-row">
                  <div className="bar-row-head">
                    <span>{tDynamic(lang, "resolution", row.key)}</span>
                    <span className="muted">{row.count} ({pct}%)</span>
                  </div>
                  <div className="bar-track">
                    <div className="bar-fill" style={{ width: `${pct}%`, background: "var(--success)" }} />
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {data.by_module && data.by_module.some((m) => m.module_id !== null) && (
        <div className="panel" style={{ marginTop: 14 }}>
          <div className="panel-head">
            <h2>{t(lang, "bugStatsByModule")}</h2>
            <span className="muted">{t(lang, "bugStatsOpenOfTotal")}</span>
          </div>
          {data.by_module.map((row) => {
            const pct = summary.total > 0 ? Math.round((row.total / summary.total) * 100) : 0;
            return (
              <div key={row.module_id ?? "__none"} className="bar-row">
                <div className="bar-row-head">
                  <span>{row.name || t(lang, "noModule")}</span>
                  <span className="muted">
                    <strong style={{ color: row.open > 0 ? "var(--danger)" : undefined }}>{row.open}</strong> / {row.total}
                  </span>
                </div>
                <div className="bar-track">
                  <div className="bar-fill" style={{ width: `${pct}%`, background: "var(--primary)" }} />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
