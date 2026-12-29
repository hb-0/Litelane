import React, { useEffect, useState } from "react";
import { apiFetch } from "../api";
import { t, tDynamic } from "../i18n";
import type { Lang, NotificationKind, ProjectWebhook, WebhookProvider } from "../types";
import { ConfirmDialog } from "./ConfirmDialog";

const ALL_WEBHOOK_EVENTS: readonly NotificationKind[] = [
  "assigned",
  "bug_verify",
  "bug_reopen",
  "mention",
  "comment",
  "test_submit",
  "test_reject",
  "test_pass",
];
const DEFAULT_WEBHOOK_EVENTS: NotificationKind[] = [
  "assigned",
  "bug_verify",
  "bug_reopen",
  "mention",
  "test_submit",
  "test_reject",
];

interface Props {
  lang: Lang;
  scope: "global" | "project";
  projectId?: string;
  onToast?: (msg: string) => void;
  onError?: (msg: string) => void;
}

export const WebhookManager: React.FC<Props> = ({ lang, scope, projectId, onToast, onError }) => {
  const [webhooks, setWebhooks] = useState<ProjectWebhook[]>([]);
  const [globalEnabledCount, setGlobalEnabledCount] = useState(0);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingWebhook, setDeletingWebhook] = useState<ProjectWebhook | null>(null);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [provider, setProvider] = useState<WebhookProvider | "auto">("auto");
  const [secret, setSecret] = useState("");
  const [events, setEvents] = useState<NotificationKind[]>(DEFAULT_WEBHOOK_EVENTS);
  const [busy, setBusy] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [localError, setLocalError] = useState("");

  const endpoint = scope === "global" ? "/api/admin/webhooks" : `/api/projects/${projectId}/webhooks`;

  function reportError(msg: string) {
    if (onError) onError(msg);
    else setLocalError(msg);
  }

  async function load() {
    try {
      const res = await apiFetch<{ webhooks: ProjectWebhook[]; global_enabled_count?: number }>(endpoint);
      setWebhooks(res.webhooks);
      setGlobalEnabledCount(Number(res.global_enabled_count ?? 0));
    } catch (err: any) {
      reportError(err?.message ?? "Load failed");
    }
  }

  useEffect(() => {
    void load();
  }, [endpoint]);

  function openNewForm() {
    setEditingId(null);
    setName("");
    setUrl("");
    setProvider("auto");
    setSecret("");
    setEvents(DEFAULT_WEBHOOK_EVENTS);
    setShowForm(true);
    reportError("");
  }

  function openEditForm(wh: ProjectWebhook) {
    setEditingId(wh.id);
    setName(wh.name);
    setUrl("");
    setProvider(wh.provider);
    setSecret("");
    setEvents(wh.events.length > 0 ? wh.events : DEFAULT_WEBHOOK_EVENTS);
    setShowForm(true);
    reportError("");
  }

  function toggleEvent(ev: NotificationKind) {
    setEvents((prev) => (prev.includes(ev) ? prev.filter((x) => x !== ev) : [...prev, ev]));
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || events.length === 0) return;
    setBusy(true);
    reportError("");
    try {
      if (editingId) {
        const payload: Record<string, unknown> = {
          name: name.trim(),
          provider,
          events,
        };
        if (url.trim()) payload.url = url.trim();
        if (secret.trim()) payload.secret = secret.trim();
        await apiFetch(`/api/webhooks/${editingId}`, { method: "PATCH", body: payload });
      } else {
        await apiFetch(endpoint, {
          method: "POST",
          body: {
            name: name.trim(),
            url: url.trim(),
            provider,
            secret: secret.trim(),
            events,
          },
        });
      }
      setShowForm(false);
      setEditingId(null);
      await load();
    } catch (err: any) {
      reportError(err?.message ?? "Save failed");
    } finally {
      setBusy(false);
    }
  }

  async function toggleEnabled(wh: ProjectWebhook) {
    reportError("");
    try {
      await apiFetch(`/api/webhooks/${wh.id}`, { method: "PATCH", body: { enabled: !wh.enabled } });
      await load();
    } catch (err: any) {
      reportError(err?.message ?? "Failed");
    }
  }

  function remove(wh: ProjectWebhook) {
    setDeletingWebhook(wh);
  }

  async function confirmRemove() {
    if (!deletingWebhook) return;
    const wh = deletingWebhook;
    setDeletingWebhook(null);
    reportError("");
    try {
      await apiFetch(`/api/webhooks/${wh.id}`, { method: "DELETE" });
      await load();
    } catch (err: any) {
      reportError(err?.message ?? "Delete failed");
    }
  }

  async function sendTest(wh: ProjectWebhook) {
    setTestingId(wh.id);
    reportError("");
    try {
      const res = await apiFetch<{ ok: boolean; status: number; error: string | null }>(`/api/webhooks/${wh.id}/test`, {
        method: "POST",
      });
      await load();
      if (res.ok) {
        onToast?.(t(lang, "webhookTestOk"));
      } else {
        reportError(`${t(lang, "webhookTestFail")}: ${res.error || `HTTP ${res.status}`}`);
      }
    } catch (err: any) {
      reportError(err?.message ?? "Test failed");
    } finally {
      setTestingId(null);
    }
  }

  const content = (
    <>
      {!onError && localError && <div className="error-banner">{localError}</div>}
      <p className="muted" style={{ margin: "0 0 10px" }}>
        {scope === "global" ? t(lang, "globalWebhookDesc") : t(lang, "webhookDesc")}
      </p>
      {scope === "project" && globalEnabledCount > 0 && (
        <div
          className="muted"
          style={{
            marginBottom: 10,
            padding: "7px 10px",
            borderRadius: 8,
            background: "var(--surface-low)",
            border: "1px solid var(--border)",
          }}
        >
          {t(lang, "projectWebhookGlobalHint")} <strong>{globalEnabledCount}</strong> {t(lang, "projectWebhookGlobalUnit")}
        </div>
      )}

      {showForm && (
        <form onSubmit={save} className="webhook-form">
          <div className="row-2">
            <div className="field">
              <label>{t(lang, "webhookName")} *</label>
              <input
                className="input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={lang === "zh" ? "研发大群机器人" : "R&D Group Bot"}
                maxLength={60}
                required
              />
            </div>
            <div className="field">
              <label>{t(lang, "webhookProvider")}</label>
              <select
                className="select"
                value={provider}
                onChange={(e) => setProvider(e.target.value as WebhookProvider | "auto")}
              >
                <option value="auto">{t(lang, "provider_auto")}</option>
                <option value="feishu">{t(lang, "provider_feishu")}</option>
                <option value="wecom">{t(lang, "provider_wecom")}</option>
                <option value="dingtalk">{t(lang, "provider_dingtalk")}</option>
                <option value="slack">{t(lang, "provider_slack")}</option>
                <option value="generic">{t(lang, "provider_generic")}</option>
              </select>
            </div>
          </div>
          <div className="field">
            <label>{t(lang, "webhookUrl")} {editingId ? "" : "*"}</label>
            <input
              className="input"
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder={editingId ? t(lang, "webhookSecretKeepHint") : "https://open.feishu.cn/open-apis/bot/v2/hook/..."}
              required={!editingId}
            />
          </div>
          <div className="field">
            <label>{t(lang, "webhookSecret")}</label>
            <input
              className="input"
              type="password"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              placeholder={editingId ? t(lang, "webhookSecretKeepHint") : ""}
            />
          </div>
          <div className="field">
            <label>{t(lang, "webhookEvents")}</label>
            <div className="webhook-events-grid">
              {ALL_WEBHOOK_EVENTS.map((ev) => (
                <label key={ev} className="webhook-event-check">
                  <input type="checkbox" checked={events.includes(ev)} onChange={() => toggleEvent(ev)} />
                  <span>{tDynamic(lang, "ev", ev)}</span>
                </label>
              ))}
            </div>
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
            <button type="button" className="btn btn-xs" onClick={() => setShowForm(false)}>
              {t(lang, "cancel")}
            </button>
            <button type="submit" className="btn btn-xs btn-primary" disabled={busy || events.length === 0}>
              {t(lang, "save")}
            </button>
          </div>
        </form>
      )}

      {webhooks.length === 0 ? (
        !showForm && <div className="muted">{t(lang, "noWebhooks")}</div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {webhooks.map((wh) => (
            <div key={wh.id} className="webhook-card">
              <div className="webhook-card-head">
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", minWidth: 0 }}>
                  <strong>{wh.name}</strong>
                  <span className="badge badge-muted">{tDynamic(lang, "provider", wh.provider)}</span>
                  <span className={`badge ${wh.enabled ? "badge-done" : "badge-muted"}`}>
                    {wh.enabled ? t(lang, "enabled") : t(lang, "disabled")}
                  </span>
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="btn btn-xs"
                    disabled={testingId === wh.id}
                    onClick={() => void sendTest(wh)}
                  >
                    {testingId === wh.id ? t(lang, "webhookTesting") : t(lang, "webhookTest")}
                  </button>
                  <button type="button" className="btn btn-xs" onClick={() => openEditForm(wh)}>
                    {t(lang, "edit")}
                  </button>
                  <button type="button" className="btn btn-xs" onClick={() => void toggleEnabled(wh)}>
                    {wh.enabled ? t(lang, "disable") : t(lang, "enable")}
                  </button>
                  <button type="button" className="btn btn-xs btn-danger" onClick={() => void remove(wh)}>
                    {t(lang, "delete")}
                  </button>
                </div>
              </div>
              <div
                className="muted"
                style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 11.5, wordBreak: "break-all" }}
              >
                {wh.url_masked}
              </div>
              <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 4 }}>
                {wh.events.map((ev) => (
                  <span key={ev} className="sprint-chip" style={{ fontSize: 11 }}>
                    {tDynamic(lang, "ev", ev)}
                  </span>
                ))}
              </div>
              {wh.last_status !== null && (
                <div
                  className="muted"
                  style={{ marginTop: 4, fontSize: 11.5, color: wh.last_error ? "var(--danger)" : "var(--success)" }}
                >
                  {wh.last_error
                    ? `${t(lang, "webhookLastErr")}: ${wh.last_error}`
                    : `${t(lang, "webhookLastOk")} (HTTP ${wh.last_status})`}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </>
  );

  if (scope === "global") {
    return (
      <div className="panel">
        <div className="panel-head">
          <h2>{t(lang, "webhookAdmin")} ({webhooks.length})</h2>
          {!showForm && (
            <button type="button" className="btn btn-sm btn-primary" onClick={openNewForm}>
              + {t(lang, "addWebhook")}
            </button>
          )}
        </div>
        {content}
        <ConfirmDialog
          open={Boolean(deletingWebhook)}
          title={t(lang, "delete")}
          message={`${t(lang, "confirmDelete")} (${deletingWebhook?.name ?? ""})`}
          confirmLabel={t(lang, "delete")}
          cancelLabel={t(lang, "cancel")}
          danger
          onConfirm={() => void confirmRemove()}
          onCancel={() => setDeletingWebhook(null)}
        />
      </div>
    );
  }

  return (
    <div className="drawer-section" style={{ marginTop: 18 }}>
      <h3>
        <span>{t(lang, "webhooks")} ({webhooks.length})</span>
        {!showForm && (
          <button type="button" className="btn btn-xs btn-primary" onClick={openNewForm}>
            + {t(lang, "addWebhook")}
          </button>
        )}
      </h3>
      {content}
      <ConfirmDialog
        open={Boolean(deletingWebhook)}
        title={t(lang, "delete")}
        message={`${t(lang, "confirmDelete")} (${deletingWebhook?.name ?? ""})`}
        confirmLabel={t(lang, "delete")}
        cancelLabel={t(lang, "cancel")}
        danger
        onConfirm={() => void confirmRemove()}
        onCancel={() => setDeletingWebhook(null)}
      />
    </div>
  );
};
