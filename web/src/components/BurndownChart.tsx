import React, { useEffect, useMemo, useState } from "react";
import { apiFetch } from "../api";
import { t } from "../i18n";
import type { BurndownData, Lang } from "../types";

interface Props {
  lang: Lang;
  sprintId: string;
}

export const BurndownChart: React.FC<Props> = ({ lang, sprintId }) => {
  const [data, setData] = useState<BurndownData | null>(null);
  const [mode, setMode] = useState<"hours" | "items">("items");
  const [modeInitialized, setModeInitialized] = useState(false);
  const [skipWeekends, setSkipWeekends] = useState(true);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    apiFetch<BurndownData>(`/api/sprints/${sprintId}/burndown`)
      .then((res) => {
        if (cancelled) return;
        setData(res);
        if (!modeInitialized) {
          setMode(res.summary.total_hours > 0 ? "hours" : "items");
          setModeInitialized(true);
        }
      })
      .catch((err: any) => {
        if (!cancelled) setError(err?.message ?? "Load failed");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sprintId]);

  const series = useMemo(() => {
    if (!data || data.points.length === 0) return null;
    const pts = data.points;
    const totalStart = mode === "hours" ? data.summary.total_hours : data.summary.total_items;

    // Build ideal series (optionally flat across weekends)
    const workingIndices = pts.reduce((acc, p) => acc + (p.is_weekend ? 0 : 1), 0);
    const totalSteps = skipWeekends && workingIndices > 1 ? workingIndices - 1 : Math.max(1, pts.length - 1);
    let passedWorking = 0;

    const computed = pts.map((p, idx) => {
      let ideal = 0;
      if (skipWeekends && workingIndices > 1) {
        if (idx === 0) {
          ideal = totalStart;
        } else {
          if (!p.is_weekend) passedWorking++;
          ideal = Math.max(0, totalStart * (1 - passedWorking / totalSteps));
        }
      } else {
        ideal = mode === "hours" ? p.ideal_hours : p.ideal_items;
      }
      const actual = mode === "hours" ? p.actual_hours : p.actual_items;
      return {
        ...p,
        ideal: Math.round(ideal * 100) / 100,
        actual,
      };
    });

    const maxActual = Math.max(0, ...computed.map((c) => c.actual ?? 0));
    const maxY = Math.max(1, totalStart, maxActual);
    const maxSpent = Math.max(0.5, ...computed.map((c) => c.daily_spent));

    let lastActualIdx = -1;
    for (let i = computed.length - 1; i >= 0; i--) {
      if (computed[i].actual !== null) {
        lastActualIdx = i;
        break;
      }
    }
    const isBehind =
      lastActualIdx >= 0 &&
      computed[lastActualIdx].actual !== null &&
      computed[lastActualIdx].actual! > computed[lastActualIdx].ideal + 0.05;

    return { computed, maxY, maxSpent, isBehind };
  }, [data, mode, skipWeekends]);

  if (loading && !data) return <div className="muted" style={{ padding: "12px 0" }}>Loading...</div>;
  if (error) return <div className="error-banner" style={{ marginTop: 10 }}>{error}</div>;
  if (!data || !series) return null;

  const { summary } = data;
  const W = 720;
  const H = 220;
  const padL = 44;
  const padR = 18;
  const padT = 16;
  const padB = 28;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;
  const n = series.computed.length;

  const xOf = (idx: number) => (n <= 1 ? padL + innerW / 2 : padL + (idx / (n - 1)) * innerW);
  const yOf = (val: number) => padT + innerH - (val / series.maxY) * innerH;

  const idealPath = series.computed
    .map((p, i) => `${i === 0 ? "M" : "L"}${xOf(i).toFixed(1)},${yOf(p.ideal).toFixed(1)}`)
    .join(" ");

  const actualPts = series.computed
    .map((p, i) => ({ x: xOf(i), y: p.actual !== null ? yOf(p.actual) : null, val: p.actual, idx: i }))
    .filter((p): p is { x: number; y: number; val: number; idx: number } => p.y !== null);

  const actualPath = actualPts
    .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(" ");

  const todayIdx = series.computed.findIndex((p) => p.date === summary.today);
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((r) => Math.round(series.maxY * r * 10) / 10);
  const labelStep = Math.max(1, Math.ceil(n / 8));
  const unit = mode === "hours" ? "h" : "";
  const hovered = hoverIdx !== null ? series.computed[hoverIdx] : null;
  const barWidth = Math.max(4, Math.min(18, (innerW / Math.max(1, n)) * 0.55));

  return (
    <div className="burndown-box">
      <div className="burndown-head">
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <div className="pill-tabs">
            <button
              type="button"
              className={`pill-tab ${mode === "hours" ? "active" : ""}`}
              onClick={() => setMode("hours")}
            >
              {t(lang, "burndownByHours")}
            </button>
            <button
              type="button"
              className={`pill-tab ${mode === "items" ? "active" : ""}`}
              onClick={() => setMode("items")}
            >
              {t(lang, "burndownByItems")}
            </button>
          </div>
          <label className="webhook-event-check muted">
            <input
              type="checkbox"
              checked={skipWeekends}
              onChange={(e) => setSkipWeekends(e.target.checked)}
            />
            <span>{t(lang, "burndownSkipWeekends")}</span>
          </label>
        </div>

        <div className="gantt-legend">
          <span className="gantt-legend-item">
            <span className="burndown-line-swatch ideal" />
            {t(lang, "burndownIdeal")}
          </span>
          <span className="gantt-legend-item">
            <span className="burndown-line-swatch" style={{ background: series.isBehind ? "var(--danger)" : "var(--primary)" }} />
            {t(lang, "burndownActual")}
          </span>
          {mode === "hours" && (
            <span className="gantt-legend-item">
              <span className="gantt-legend-dot" style={{ background: "color-mix(in srgb, var(--success) 55%, transparent)" }} />
              {t(lang, "burndownDailySpent")}
            </span>
          )}
        </div>
      </div>

      {summary.total_items === 0 ? (
        <div className="muted" style={{ padding: "18px 0", textAlign: "center" }}>{t(lang, "burndownEmpty")}</div>
      ) : (
        <div style={{ position: "relative" }}>
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="burndown-svg"
            onMouseLeave={() => setHoverIdx(null)}
          >
            {/* Horizontal gridlines & Y labels */}
            {yTicks.map((val) => {
              const y = yOf(val);
              return (
                <g key={val}>
                  <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="var(--border)" strokeWidth="1" />
                  <text x={padL - 6} y={y + 4} textAnchor="end" fontSize="10.5" fill="var(--muted)">
                    {val}{unit}
                  </text>
                </g>
              );
            })}

            {/* Today vertical line */}
            {todayIdx >= 0 && (
              <line
                x1={xOf(todayIdx)}
                y1={padT}
                x2={xOf(todayIdx)}
                y2={padT + innerH}
                stroke="var(--warn)"
                strokeWidth="1.2"
                strokeDasharray="3 3"
              />
            )}

            {/* Daily spent bars (bottom 35% max height) */}
            {mode === "hours" &&
              series.computed.map((p, i) => {
                if (p.daily_spent <= 0) return null;
                const bh = Math.max(2, (p.daily_spent / series.maxSpent) * innerH * 0.35);
                return (
                  <rect
                    key={`bar-${p.date}`}
                    x={xOf(i) - barWidth / 2}
                    y={padT + innerH - bh}
                    width={barWidth}
                    height={bh}
                    rx="2"
                    fill="color-mix(in srgb, var(--success) 42%, transparent)"
                  />
                );
              })}

            {/* Ideal dashed line */}
            <path
              d={idealPath}
              fill="none"
              stroke="var(--muted)"
              strokeWidth="1.75"
              strokeDasharray="5 4"
            />

            {/* Actual remaining line */}
            {actualPath && (
              <path
                d={actualPath}
                fill="none"
                stroke={series.isBehind ? "var(--danger)" : "var(--primary)"}
                strokeWidth="2.4"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            )}

            {/* Actual data dots */}
            {actualPts.map((p) => (
              <circle
                key={`dot-${p.idx}`}
                cx={p.x}
                cy={p.y}
                r={hoverIdx === p.idx ? 4.5 : 2.8}
                fill={series.isBehind ? "var(--danger)" : "var(--primary)"}
                stroke="var(--surface)"
                strokeWidth="1.2"
              />
            ))}

            {/* X axis date ticks */}
            {series.computed.map((p, i) => {
              if (i % labelStep !== 0 && i !== n - 1) return null;
              return (
                <text
                  key={`xl-${p.date}`}
                  x={xOf(i)}
                  y={H - 8}
                  textAnchor="middle"
                  fontSize="10.5"
                  fill="var(--muted)"
                >
                  {p.date.slice(5)}
                </text>
              );
            })}

            {/* Invisible hover columns */}
            {series.computed.map((p, i) => {
              const colW = innerW / Math.max(1, n);
              return (
                <rect
                  key={`hv-${p.date}`}
                  x={xOf(i) - colW / 2}
                  y={padT}
                  width={colW}
                  height={innerH}
                  fill="transparent"
                  onMouseEnter={() => setHoverIdx(i)}
                />
              );
            })}
          </svg>

          {hovered && (
            <div className="burndown-tip">
              <strong>{hovered.date}</strong>
              <span>{t(lang, "burndownIdeal")}: {hovered.ideal}{unit}</span>
              <span>
                {t(lang, "burndownActual")}: {hovered.actual !== null ? `${hovered.actual}${unit}` : "—"}
              </span>
              {mode === "hours" && (
                <span>{t(lang, "burndownDailySpent")}: {hovered.daily_spent}h</span>
              )}
            </div>
          )}
        </div>
      )}

      <div className="muted" style={{ display: "flex", gap: 14, flexWrap: "wrap", marginTop: 6, fontSize: 12 }}>
        <span>{t(lang, "remainingHours")}: <strong>{summary.remaining_hours}h</strong></span>
        <span>{t(lang, "spentHours")}: <strong>{summary.spent_hours}h</strong></span>
        <span>{summary.done_items} / {summary.total_items} {t(lang, "status_done")}</span>
        {!summary.has_explicit_dates && <span>· {t(lang, "burndownInferredHint")}</span>}
      </div>
    </div>
  );
};
