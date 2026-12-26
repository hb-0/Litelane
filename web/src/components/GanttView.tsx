import React, { useEffect, useMemo, useRef, useState } from "react";
import { apiFetch } from "../api";
import { t, tDynamic } from "../i18n";
import type { Lang, Sprint, WorkItem } from "../types";

type GanttScale = "day" | "week";
type DragMode = "move" | "resize-left" | "resize-right";

interface Props {
  lang: Lang;
  items: WorkItem[];
  sprints: Sprint[];
  sprintFilter: string;
  canEdit: boolean;
  onSelectItem: (id: string) => void;
  onUpdated: () => void;
  onError: (msg: string) => void;
  onToast: (msg: string) => void;
}

interface DragState {
  item: WorkItem;
  mode: DragMode;
  startX: number;
  origStart: number;
  origEnd: number;
  hasStart: boolean;
  hasDue: boolean;
  curStart: number;
  curEnd: number;
  moved: boolean;
}

const MS_PER_DAY = 86_400_000;
const LEFT_COL_WIDTH = 300;

function parseIsoDay(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / MS_PER_DAY);
}

function formatIsoDay(day: number): string {
  const d = new Date(day * MS_PER_DAY);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
}

function todayDayIndex(): number {
  const now = new Date();
  return Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / MS_PER_DAY);
}

function utcDayOfWeek(day: number): number {
  return new Date(day * MS_PER_DAY).getUTCDay(); // 0=Sun..6=Sat
}

function formatMonthLabel(year: number, monthIndex: number, lang: Lang): string {
  if (lang === "zh") return `${year}年${monthIndex + 1}月`;
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${names[monthIndex]} ${year}`;
}

function formatShortMd(day: number): string {
  const d = new Date(day * MS_PER_DAY);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
}

function barColorClass(it: WorkItem, dueDay: number | null, today: number): string {
  if (it.status === "done" || it.status === "closed") return "gantt-bar-done";
  if (dueDay !== null && dueDay < today) return "gantt-bar-overdue";
  if (it.status === "in_progress") return "gantt-bar-progress";
  if (it.status === "in_review") return "gantt-bar-review";
  return "gantt-bar-todo";
}

function statusBadgeClass(status: string): string {
  if (status === "in_progress") return "badge-progress";
  if (status === "in_review" || status === "resolved") return "badge-review";
  if (status === "done" || status === "closed") return "badge-done";
  return "badge-open";
}

export const GanttView: React.FC<Props> = ({
  lang,
  items,
  sprints,
  sprintFilter,
  canEdit,
  onSelectItem,
  onUpdated,
  onError,
  onToast,
}) => {
  const [scale, setScale] = useState<GanttScale>("day");
  const [drag, setDrag] = useState<DragState | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const suppressClickRef = useRef(false);

  const today = todayDayIndex();
  const pxPerDay = scale === "day" ? 34 : 14;

  // Compute timeline range from visible items, selected sprint, and today
  const { rangeStart, totalDays } = useMemo(() => {
    const days: number[] = [];
    for (const it of items) {
      const s = parseIsoDay(it.start_date);
      const e = parseIsoDay(it.due_date);
      if (s !== null) days.push(s);
      if (e !== null) days.push(e);
    }
    if (sprintFilter && sprintFilter !== "backlog") {
      const sp = sprints.find((s) => s.id === sprintFilter);
      const s = parseIsoDay(sp?.start_date);
      const e = parseIsoDay(sp?.end_date);
      if (s !== null) days.push(s);
      if (e !== null) days.push(e);
    }

    let minD: number;
    let maxD: number;
    if (days.length === 0) {
      minD = today - 7;
      maxD = today + 21;
    } else {
      minD = Math.min(...days, today);
      maxD = Math.max(...days, today);
    }

    const padBefore = scale === "day" ? 5 : 7;
    const padAfter = scale === "day" ? 10 : 14;
    let start = minD - padBefore;
    let end = maxD + padAfter;

    if (scale === "week") {
      // Align start to Monday
      const dow = utcDayOfWeek(start);
      const shift = dow === 0 ? 6 : dow - 1;
      start -= shift;
      const minSpan = 84;
      if (end - start + 1 < minSpan) end = start + minSpan - 1;
    } else {
      const minSpan = 30;
      if (end - start + 1 < minSpan) end = start + minSpan - 1;
    }

    return { rangeStart: start, totalDays: end - start + 1 };
  }, [items, sprints, sprintFilter, scale, today]);

  const timelineWidth = totalDays * pxPerDay;

  // Build month groups & lower ticks
  const months = useMemo(() => {
    const out: { key: string; label: string; days: number }[] = [];
    for (let i = 0; i < totalDays; i++) {
      const d = new Date((rangeStart + i) * MS_PER_DAY);
      const y = d.getUTCFullYear();
      const m = d.getUTCMonth();
      const key = `${y}-${m}`;
      const last = out[out.length - 1];
      if (last && last.key === key) {
        last.days += 1;
      } else {
        out.push({ key, label: formatMonthLabel(y, m, lang), days: 1 });
      }
    }
    return out;
  }, [rangeStart, totalDays, lang]);

  const ticks = useMemo(() => {
    if (scale === "day") {
      return Array.from({ length: totalDays }, (_, i) => {
        const day = rangeStart + i;
        const dow = utcDayOfWeek(day);
        const dateNum = new Date(day * MS_PER_DAY).getUTCDate();
        return {
          key: String(day),
          label: String(dateNum),
          width: pxPerDay,
          isWeekend: dow === 0 || dow === 6,
          isToday: day === today,
        };
      });
    }
    // Week scale: 7-day blocks
    const out: { key: string; label: string; width: number; isWeekend: boolean; isToday: boolean }[] = [];
    for (let i = 0; i < totalDays; i += 7) {
      const span = Math.min(7, totalDays - i);
      const startDay = rangeStart + i;
      const hasToday = today >= startDay && today < startDay + span;
      out.push({
        key: String(startDay),
        label: formatShortMd(startDay),
        width: span * pxPerDay,
        isWeekend: false,
        isToday: hasToday,
      });
    }
    return out;
  }, [scale, totalDays, rangeStart, pxPerDay, today]);

  function scrollToToday(smooth = true) {
    const el = scrollRef.current;
    if (!el) return;
    const todayOffset = (today - rangeStart) * pxPerDay;
    const viewW = Math.max(200, el.clientWidth - LEFT_COL_WIDTH);
    const target = Math.max(0, todayOffset - viewW * 0.35);
    el.scrollTo({ left: target, behavior: smooth ? "smooth" : "auto" });
  }

  useEffect(() => {
    scrollToToday(false);
  }, [scale]);

  // Pointer drag handling for move / resize
  useEffect(() => {
    if (!drag) return;
    dragRef.current = drag;

    function onPointerMove(e: PointerEvent) {
      const cur = dragRef.current;
      if (!cur) return;
      const dx = e.clientX - cur.startX;
      if (!cur.moved && Math.abs(dx) < 4) return;
      const deltaDays = Math.round(dx / pxPerDay);

      let nextStart = cur.origStart;
      let nextEnd = cur.origEnd;
      if (cur.mode === "move") {
        nextStart = cur.origStart + deltaDays;
        nextEnd = cur.origEnd + deltaDays;
      } else if (cur.mode === "resize-left") {
        nextStart = Math.min(cur.origEnd, cur.origStart + deltaDays);
      } else {
        nextEnd = Math.max(cur.origStart, cur.origEnd + deltaDays);
      }

      const next: DragState = { ...cur, curStart: nextStart, curEnd: nextEnd, moved: true };
      dragRef.current = next;
      setDrag(next);
    }

    async function onPointerUp() {
      const cur = dragRef.current;
      dragRef.current = null;
      setDrag(null);
      if (!cur || !cur.moved) return;

      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 100);

      if (cur.curStart === cur.origStart && cur.curEnd === cur.origEnd) return;

      let patch: { start_date?: string | null; due_date?: string | null };
      if (cur.mode === "move" && cur.hasStart && !cur.hasDue) {
        patch = { start_date: formatIsoDay(cur.curStart) };
      } else if (cur.mode === "move" && !cur.hasStart && cur.hasDue) {
        patch = { due_date: formatIsoDay(cur.curEnd) };
      } else {
        patch = { start_date: formatIsoDay(cur.curStart), due_date: formatIsoDay(cur.curEnd) };
      }

      try {
        await apiFetch(`/api/items/${cur.item.id}`, { method: "PATCH", body: patch });
        onToast(t(lang, "ganttScheduleUpdated"));
        onUpdated();
      } catch (err: any) {
        onError(err?.message ?? "Update failed");
      }
    }

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    };
  }, [Boolean(drag), pxPerDay, lang, onUpdated, onError, onToast]);

  function beginDrag(
    e: React.PointerEvent,
    it: WorkItem,
    mode: DragMode,
    origStart: number,
    origEnd: number,
    hasStart: boolean,
    hasDue: boolean,
  ) {
    if (!canEdit || e.button !== 0) return;
    e.stopPropagation();
    const initial: DragState = {
      item: it,
      mode,
      startX: e.clientX,
      origStart,
      origEnd,
      hasStart,
      hasDue,
      curStart: origStart,
      curEnd: origEnd,
      moved: false,
    };
    dragRef.current = initial;
    setDrag(initial);
  }

  const todayLeft = (today - rangeStart) * pxPerDay + Math.floor(pxPerDay / 2);

  return (
    <div>
      <div className="gantt-toolbar">
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <div className="pill-tabs">
            <button
              type="button"
              className={`pill-tab ${scale === "day" ? "active" : ""}`}
              onClick={() => setScale("day")}
            >
              {t(lang, "ganttScaleDay")}
            </button>
            <button
              type="button"
              className={`pill-tab ${scale === "week" ? "active" : ""}`}
              onClick={() => setScale("week")}
            >
              {t(lang, "ganttScaleWeek")}
            </button>
          </div>
          <button type="button" className="btn btn-sm" onClick={() => scrollToToday(true)}>
            {t(lang, "ganttToday")}
          </button>
          {canEdit && <span className="muted">{t(lang, "ganttDragHint")}</span>}
        </div>

        <div className="gantt-legend">
          <span className="gantt-legend-item">
            <span className="gantt-legend-dot" style={{ background: "var(--purple)" }} />
            {t(lang, "status_todo")}
          </span>
          <span className="gantt-legend-item">
            <span className="gantt-legend-dot" style={{ background: "var(--primary)" }} />
            {t(lang, "status_in_progress")}
          </span>
          <span className="gantt-legend-item">
            <span
              className="gantt-legend-dot"
              style={{
                background: "var(--warn-c)",
                border: "1px solid color-mix(in srgb, var(--warn) 55%, transparent)",
              }}
            />
            {t(lang, "status_in_review")}
          </span>
          <span className="gantt-legend-item">
            <span className="gantt-legend-dot" style={{ background: "var(--success)" }} />
            {t(lang, "status_done")}
          </span>
          <span className="gantt-legend-item">
            <span className="gantt-legend-dot" style={{ background: "var(--danger)" }} />
            {t(lang, "ganttOverdue")}
          </span>
        </div>
      </div>

      <div className="gantt-wrap">
        {items.length === 0 ? (
          <div className="muted" style={{ textAlign: "center", padding: 32 }}>
            {t(lang, "noItems")}
          </div>
        ) : (
          <div ref={scrollRef} className="gantt-scroll">
            <div className="gantt-canvas" style={{ width: LEFT_COL_WIDTH + timelineWidth }}>
              {/* Sticky header */}
              <div className="gantt-header">
                <div className="gantt-corner">
                  <span>{t(lang, "title")} ({items.length})</span>
                  <span>{t(lang, "status")}</span>
                </div>
                <div className="gantt-timeline-head" style={{ width: timelineWidth }}>
                  <div className="gantt-months">
                    {months.map((m) => (
                      <div key={m.key} className="gantt-month-cell" style={{ width: m.days * pxPerDay }}>
                        {m.label}
                      </div>
                    ))}
                  </div>
                  <div className="gantt-ticks">
                    {ticks.map((tk) => (
                      <div
                        key={tk.key}
                        className={`gantt-tick ${tk.isWeekend ? "weekend" : ""} ${tk.isToday ? "today" : ""}`}
                        style={{ width: tk.width }}
                      >
                        {tk.label}
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Rows */}
              {items.map((it) => {
                const parsedStart = parseIsoDay(it.start_date);
                const parsedDue = parseIsoDay(it.due_date);
                const hasStart = parsedStart !== null;
                const hasDue = parsedDue !== null;
                const hasSchedule = hasStart || hasDue;
                const isDraggingThis = drag?.item.id === it.id;

                let barStart = parsedStart ?? parsedDue ?? today;
                let barEnd = parsedDue ?? parsedStart ?? today;
                if (barEnd < barStart) barEnd = barStart;
                if (isDraggingThis && drag) {
                  barStart = drag.curStart;
                  barEnd = drag.curEnd;
                }

                const barLeft = (barStart - rangeStart) * pxPerDay + 2;
                const barWidth = Math.max((barEnd - barStart + 1) * pxPerDay - 4, 24);
                const durationDays = barEnd - barStart + 1;
                const isPartial = hasStart !== hasDue && !(isDraggingThis && drag && drag.mode !== "move");
                const colorCls = barColorClass(it, hasDue ? barEnd : null, today);
                const tooltip = hasSchedule
                  ? `${it.project_key}-${it.seq} ${it.title}\n${formatIsoDay(barStart)} → ${formatIsoDay(barEnd)} (${durationDays}${t(lang, "ganttDaysUnit")})${it.assignee_name ? ` · ${it.assignee_name}` : ""}`
                  : `${it.project_key}-${it.seq} ${it.title} (${t(lang, "ganttUnscheduled")})`;

                return (
                  <div key={it.id} className="gantt-row">
                    <div className="gantt-left" onClick={() => onSelectItem(it.id)} title={it.title}>
                      <div className="gantt-left-main">
                        <span className="item-code">{it.project_key}-{it.seq}</span>
                        <span className="gantt-left-title">{it.title}</span>
                      </div>
                      <span className={`badge ${statusBadgeClass(it.status)}`}>
                        {tDynamic(lang, "status", it.status)}
                      </span>
                    </div>

                    <div className="gantt-track" style={{ width: timelineWidth }}>
                      <div className="gantt-grid-bg">
                        {ticks.map((tk) => (
                          <div
                            key={tk.key}
                            className={`gantt-grid-cell ${tk.isWeekend ? "weekend" : ""}`}
                            style={{ width: tk.width }}
                          />
                        ))}
                      </div>

                      {today >= rangeStart && today < rangeStart + totalDays && (
                        <div className="gantt-today-line" style={{ left: todayLeft }} />
                      )}

                      {hasSchedule ? (
                        <div
                          className={`gantt-bar ${colorCls} ${isPartial ? "gantt-bar-partial" : ""} ${canEdit ? "editable" : ""} ${isDraggingThis && drag?.moved ? "dragging" : ""}`}
                          style={{ left: barLeft, width: barWidth }}
                          title={tooltip}
                          onPointerDown={(e) => beginDrag(e, it, "move", barStart, barEnd, hasStart, hasDue)}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (!suppressClickRef.current) onSelectItem(it.id);
                          }}
                        >
                          {canEdit && (
                            <div
                              className="gantt-handle gantt-handle-l"
                              onPointerDown={(e) => beginDrag(e, it, "resize-left", barStart, barEnd, hasStart, hasDue)}
                              onClick={(e) => e.stopPropagation()}
                            />
                          )}
                          <span className="gantt-bar-label">
                            {it.title}
                            {it.assignee_name ? ` · ${it.assignee_name}` : ""}
                          </span>
                          {canEdit && (
                            <div
                              className="gantt-handle gantt-handle-r"
                              onPointerDown={(e) => beginDrag(e, it, "resize-right", barStart, barEnd, hasStart, hasDue)}
                              onClick={(e) => e.stopPropagation()}
                            />
                          )}
                          {isDraggingThis && drag?.moved && (
                            <div className="gantt-drag-tip">
                              {formatIsoDay(barStart)} → {formatIsoDay(barEnd)} ({durationDays}
                              {t(lang, "ganttDaysUnit")})
                            </div>
                          )}
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="gantt-unscheduled"
                          onClick={() => onSelectItem(it.id)}
                        >
                          {t(lang, "ganttSetScheduleHint")}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
