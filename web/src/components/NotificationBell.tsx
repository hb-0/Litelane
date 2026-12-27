import React, { useEffect, useRef, useState } from "react";
import { apiFetch, formatTime } from "../api";
import { t, tDynamic } from "../i18n";
import type { Lang, NotificationItem } from "../types";

interface Props {
  lang: Lang;
  unreadCount: number;
  onUnreadCountChange: (count: number) => void;
  onOpenNotification: (n: NotificationItem) => void;
}

export const NotificationBell: React.FC<Props> = ({
  lang,
  unreadCount,
  onUnreadCountChange,
  onOpenNotification,
}) => {
  const [open, setOpen] = useState(false);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  async function load(onlyUnread = unreadOnly) {
    setLoading(true);
    try {
      const qs = onlyUnread ? "?unread_only=1&limit=30" : "?limit=30";
      const res = await apiFetch<{ notifications: NotificationItem[]; unread_count: number }>(
        `/api/notifications${qs}`,
      );
      setItems(res.notifications);
      onUnreadCountChange(res.unread_count);
    } catch {
      // Ignore transient errors inside popover
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!open) return;
    void load(unreadOnly);
  }, [open, unreadOnly]);

  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);

  async function markAllRead() {
    try {
      const res = await apiFetch<{ unread_count: number }>("/api/notifications/read", {
        method: "POST",
        body: { all: true },
      });
      onUnreadCountChange(res.unread_count);
      setItems((prev) =>
        unreadOnly ? [] : prev.map((n) => ({ ...n, read_at: n.read_at ?? Math.floor(Date.now() / 1000) })),
      );
    } catch {}
  }

  async function handleClickItem(n: NotificationItem) {
    setOpen(false);
    if (!n.read_at) {
      try {
        const res = await apiFetch<{ unread_count: number }>("/api/notifications/read", {
          method: "POST",
          body: { id: n.id },
        });
        onUnreadCountChange(res.unread_count);
      } catch {}
    }
    onOpenNotification(n);
  }

  return (
    <div className="notif-wrap" ref={wrapRef}>
      <button
        type="button"
        className="btn btn-sm notif-bell-btn"
        title={t(lang, "notifications")}
        aria-label={t(lang, "notifications")}
        onClick={() => setOpen((v) => !v)}
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
        {unreadCount > 0 && (
          <span className="notif-badge">{unreadCount > 99 ? "99+" : unreadCount}</span>
        )}
      </button>

      {open && (
        <div className="notif-popover">
          <div className="notif-head">
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <strong>{t(lang, "notifications")}</strong>
              <div className="pill-tabs">
                <button
                  type="button"
                  className={`pill-tab ${!unreadOnly ? "active" : ""}`}
                  onClick={() => setUnreadOnly(false)}
                >
                  {t(lang, "all")}
                </button>
                <button
                  type="button"
                  className={`pill-tab ${unreadOnly ? "active" : ""}`}
                  onClick={() => setUnreadOnly(true)}
                >
                  {t(lang, "unreadOnly")}
                </button>
              </div>
            </div>
            {unreadCount > 0 && (
              <button type="button" className="btn btn-xs btn-ghost" onClick={() => void markAllRead()}>
                {t(lang, "markAllRead")}
              </button>
            )}
          </div>

          <div className="notif-list">
            {loading && items.length === 0 ? (
              <div className="muted" style={{ padding: 20, textAlign: "center" }}>Loading...</div>
            ) : items.length === 0 ? (
              <div className="muted" style={{ padding: 20, textAlign: "center" }}>{t(lang, "noNotifications")}</div>
            ) : (
              items.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  className={`notif-item ${!n.read_at ? "unread" : ""}`}
                  onClick={() => void handleClickItem(n)}
                >
                  <div className="notif-item-top">
                    <span className="notif-item-actor">
                      {!n.read_at && <span className="notif-dot" />}
                      <strong>{n.actor_name || n.actor_username}</strong>{" "}
                      <span className="muted">{tDynamic(lang, "notif", n.kind)}</span>
                    </span>
                    <span className="muted" style={{ whiteSpace: "nowrap" }}>
                      {formatTime(n.created_at, lang)}
                    </span>
                  </div>
                  <div className="notif-item-target">
                    <span className="item-code">{n.project_key}-{n.item_seq}</span>{" "}
                    <span>{n.item_title}</span>
                  </div>
                  {n.snippet && <div className="notif-item-snippet">{n.snippet}</div>}
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
