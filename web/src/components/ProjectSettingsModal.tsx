import React, { useEffect, useState } from "react";
import { apiFetch } from "../api";
import { t, tDynamic } from "../i18n";
import type {
  Lang,
  NotificationKind,
  ProjectMember,
  ProjectRole,
  ProjectSummary,
  ProjectWebhook,
  User,
  WebhookProvider,
} from "../types";

const ALL_WEBHOOK_EVENTS: readonly NotificationKind[] = ["assigned", "bug_verify", "bug_reopen", "mention", "comment"];
const DEFAULT_WEBHOOK_EVENTS: NotificationKind[] = ["assigned", "bug_verify", "bug_reopen", "mention"];

interface Props {
  lang: Lang;
  project: ProjectSummary;
  members: ProjectMember[];
  onClose: () => void;
  onUpdated: () => void;
  onDeleted: () => void;
  onToast?: (msg: string) => void;
}

export const ProjectSettingsModal: React.FC<Props> = ({
  lang,
  project,
  members,
  onClose,
  onUpdated,
  onDeleted,
  onToast,
}) => {
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description);
  const [status, setStatus] = useState<"active" | "archived">(project.status);
  const [allUsers, setAllUsers] = useState<User[]>([]);
  const [addUserId, setAddUserId] = useState("");
  const [addRole, setAddRole] = useState<ProjectRole>("member");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleteKeyInput, setDeleteKeyInput] = useState("");
  const [deleting, setDeleting] = useState(false);

  // Webhooks state
  const [webhooks, setWebhooks] = useState<ProjectWebhook[]>([]);
  const [showWebhookForm, setShowWebhookForm] = useState(false);
  const [editingWebhookId, setEditingWebhookId] = useState<string | null>(null);
  const [whName, setWhName] = useState("");
  const [whUrl, setWhUrl] = useState("");
  const [whProvider, setWhProvider] = useState<WebhookProvider | "auto">("auto");
  const [whSecret, setWhSecret] = useState("");
  const [whEvents, setWhEvents] = useState<NotificationKind[]>(DEFAULT_WEBHOOK_EVENTS);
  const [whBusy, setWhBusy] = useState(false);
  const [testingWhId, setTestingWhId] = useState<string | null>(null);

  async function loadWebhooks() {
    try {
      const res = await apiFetch<{ webhooks: ProjectWebhook[] }>(`/api/projects/${project.id}/webhooks`);
      setWebhooks(res.webhooks);
    } catch {}
  }

  useEffect(() => {
    void apiFetch<{ users: User[] }>("/api/users")
      .then((res) => setAllUsers(res.users.filter((u) => !u.disabled_at)))
      .catch(() => {});
    void loadWebhooks();
  }, [project.id]);

  async function saveProject(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      await apiFetch(`/api/projects/${project.id}`, {
        method: "PATCH",
        body: { name: name.trim(), description: description.trim(), status },
      });
      onUpdated();
      onClose();
    } catch (err: any) {
      setError(err?.message ?? "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function addMember(e: React.FormEvent) {
    e.preventDefault();
    if (!addUserId) return;
    setError("");
    try {
      await apiFetch(`/api/projects/${project.id}/members`, {
        method: "POST",
        body: { user_id: addUserId, role: addRole },
      });
      setAddUserId("");
      onUpdated();
    } catch (err: any) {
      setError(err?.message ?? "Failed");
    }
  }

  async function updateRole(userId: string, role: ProjectRole) {
    setError("");
    try {
      await apiFetch(`/api/projects/${project.id}/members`, {
        method: "POST",
        body: { user_id: userId, role },
      });
      onUpdated();
    } catch (err: any) {
      setError(err?.message ?? "Failed");
    }
  }

  async function removeMember(userId: string) {
    setError("");
    try {
      await apiFetch(`/api/projects/${project.id}/members/${userId}`, { method: "DELETE" });
      onUpdated();
    } catch (err: any) {
      setError(err?.message ?? "Failed");
    }
  }

  async function handleDeleteProject(e: React.FormEvent) {
    e.preventDefault();
    if (deleteKeyInput.trim().toUpperCase() !== project.key) return;
    setDeleting(true);
    setError("");
    try {
      await apiFetch(`/api/projects/${project.id}`, { method: "DELETE" });
      onDeleted();
    } catch (err: any) {
      setError(err?.message ?? "Delete failed");
      setDeleting(false);
    }
  }

  function openNewWebhookForm() {
    setEditingWebhookId(null);
    setWhName("");
    setWhUrl("");
    setWhProvider("auto");
    setWhSecret("");
    setWhEvents(DEFAULT_WEBHOOK_EVENTS);
    setShowWebhookForm(true);
  }

  function openEditWebhookForm(wh: ProjectWebhook) {
    setEditingWebhookId(wh.id);
    setWhName(wh.name);
    setWhUrl("");
    setWhProvider(wh.provider);
    setWhSecret("");
    setWhEvents(wh.events.length > 0 ? wh.events : DEFAULT_WEBHOOK_EVENTS);
    setShowWebhookForm(true);
  }

  function toggleWhEvent(ev: NotificationKind) {
    setWhEvents((prev) => (prev.includes(ev) ? prev.filter((x) => x !== ev) : [...prev, ev]));
  }

  async function saveWebhook(e: React.FormEvent) {
    e.preventDefault();
    if (!whName.trim() || whEvents.length === 0) return;
    setWhBusy(true);
    setError("");
    try {
      if (editingWebhookId) {
        const payload: Record<string, unknown> = {
          name: whName.trim(),
          provider: whProvider,
          events: whEvents,
        };
        if (whUrl.trim()) payload.url = whUrl.trim();
        if (whSecret.trim()) payload.secret = whSecret.trim();
        await apiFetch(`/api/webhooks/${editingWebhookId}`, { method: "PATCH", body: payload });
      } else {
        await apiFetch(`/api/projects/${project.id}/webhooks`, {
          method: "POST",
          body: {
            name: whName.trim(),
            url: whUrl.trim(),
            provider: whProvider,
            secret: whSecret.trim(),
            events: whEvents,
          },
        });
      }
      setShowWebhookForm(false);
      setEditingWebhookId(null);
      await loadWebhooks();
    } catch (err: any) {
      setError(err?.message ?? "Save failed");
    } finally {
      setWhBusy(false);
    }
  }

  async function toggleWebhookEnabled(wh: ProjectWebhook) {
    setError("");
    try {
      await apiFetch(`/api/webhooks/${wh.id}`, { method: "PATCH", body: { enabled: !wh.enabled } });
      await loadWebhooks();
    } catch (err: any) {
      setError(err?.message ?? "Failed");
    }
  }

  async function removeWebhook(wh: ProjectWebhook) {
    if (!confirm(t(lang, "confirmDelete"))) return;
    setError("");
    try {
      await apiFetch(`/api/webhooks/${wh.id}`, { method: "DELETE" });
      await loadWebhooks();
    } catch (err: any) {
      setError(err?.message ?? "Delete failed");
    }
  }

  async function sendTestWebhook(wh: ProjectWebhook) {
    setTestingWhId(wh.id);
    setError("");
    try {
      const res = await apiFetch<{ ok: boolean; status: number; error: string | null; webhook: ProjectWebhook }>(
        `/api/webhooks/${wh.id}/test`,
        { method: "POST" },
      );
      await loadWebhooks();
      if (res.ok) {
        onToast?.(t(lang, "webhookTestOk"));
      } else {
        setError(`${t(lang, "webhookTestFail")}: ${res.error || `HTTP ${res.status}`}`);
      }
    } catch (err: any) {
      setError(err?.message ?? "Test failed");
    } finally {
      setTestingWhId(null);
    }
  }

  const memberSet = new Set(members.map((m) => m.user_id));
  const candidates = allUsers.filter((u) => !memberSet.has(u.id));

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{t(lang, "projectSettings")} ({project.key})</h2>
          <button className="btn btn-ghost btn-sm" onClick={onClose}>✕</button>
        </div>
        {error && <div className="error-banner">{error}</div>}

        <form onSubmit={saveProject}>
          <div className="field">
            <label>{t(lang, "projectName")}</label>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="field">
            <label>{t(lang, "description")}</label>
            <textarea className="textarea" value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div className="field">
            <label>{t(lang, "projectStatus")}</label>
            <select className="select" value={status} onChange={(e) => setStatus(e.target.value as "active" | "archived")}>
              <option value="active">{t(lang, "active")}</option>
              <option value="archived">{t(lang, "archived")}</option>
            </select>
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 18 }}>
            <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>{t(lang, "save")}</button>
          </div>
        </form>

        <div className="drawer-section" style={{ marginTop: 12 }}>
          <h3><span>{t(lang, "members")} ({members.length})</span></h3>
          {candidates.length > 0 && (
            <form onSubmit={addMember} style={{ display: "flex", gap: 8, marginBottom: 12 }}>
              <select className="select" value={addUserId} onChange={(e) => setAddUserId(e.target.value)}>
                <option value="">{t(lang, "addMember")}...</option>
                {candidates.map((u) => (
                  <option key={u.id} value={u.id}>{u.display_name || u.username} (@{u.username})</option>
                ))}
              </select>
              <select className="select select-inline" value={addRole} onChange={(e) => setAddRole(e.target.value as ProjectRole)}>
                <option value="member">{tDynamic(lang, "role", "member")}</option>
                <option value="owner">{tDynamic(lang, "role", "owner")}</option>
                <option value="viewer">{tDynamic(lang, "role", "viewer")}</option>
              </select>
              <button type="submit" className="btn btn-primary btn-sm" disabled={!addUserId}>+</button>
            </form>
          )}
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {members.map((m) => (
              <div
                key={m.user_id}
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
                <div>
                  <strong>{m.display_name || m.username}</strong>{" "}
                  <span className="muted">@{m.username}</span>
                </div>
                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <select
                    className="select select-inline"
                    value={m.role}
                    onChange={(e) => updateRole(m.user_id, e.target.value as ProjectRole)}
                  >
                    <option value="owner">{tDynamic(lang, "role", "owner")}</option>
                    <option value="member">{tDynamic(lang, "role", "member")}</option>
                    <option value="viewer">{tDynamic(lang, "role", "viewer")}</option>
                  </select>
                  <button className="btn btn-xs btn-danger" onClick={() => removeMember(m.user_id)}>
                    {t(lang, "remove")}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Webhooks */}
        <div className="drawer-section" style={{ marginTop: 18 }}>
          <h3>
            <span>{t(lang, "webhooks")} ({webhooks.length})</span>
            {!showWebhookForm && (
              <button type="button" className="btn btn-xs btn-primary" onClick={openNewWebhookForm}>
                + {t(lang, "addWebhook")}
              </button>
            )}
          </h3>
          <p className="muted" style={{ margin: "0 0 10px" }}>{t(lang, "webhookDesc")}</p>

          {showWebhookForm && (
            <form onSubmit={saveWebhook} className="webhook-form">
              <div className="row-2">
                <div className="field">
                  <label>{t(lang, "webhookName")} *</label>
                  <input
                    className="input"
                    value={whName}
                    onChange={(e) => setWhName(e.target.value)}
                    placeholder="飞书研发群"
                    maxLength={60}
                    required
                  />
                </div>
                <div className="field">
                  <label>{t(lang, "webhookProvider")}</label>
                  <select
                    className="select"
                    value={whProvider}
                    onChange={(e) => setWhProvider(e.target.value as WebhookProvider | "auto")}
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
                <label>{t(lang, "webhookUrl")} {editingWebhookId ? "" : "*"}</label>
                <input
                  className="input"
                  type="url"
                  value={whUrl}
                  onChange={(e) => setWhUrl(e.target.value)}
                  placeholder={editingWebhookId ? t(lang, "webhookSecretKeepHint") : "https://open.feishu.cn/open-apis/bot/v2/hook/..."}
                  required={!editingWebhookId}
                />
              </div>
              <div className="field">
                <label>{t(lang, "webhookSecret")}</label>
                <input
                  className="input"
                  type="password"
                  value={whSecret}
                  onChange={(e) => setWhSecret(e.target.value)}
                  placeholder={editingWebhookId ? t(lang, "webhookSecretKeepHint") : ""}
                />
              </div>
              <div className="field">
                <label>{t(lang, "webhookEvents")}</label>
                <div className="webhook-events-grid">
                  {ALL_WEBHOOK_EVENTS.map((ev) => (
                    <label key={ev} className="webhook-event-check">
                      <input
                        type="checkbox"
                        checked={whEvents.includes(ev)}
                        onChange={() => toggleWhEvent(ev)}
                      />
                      <span>{tDynamic(lang, "ev", ev)}</span>
                    </label>
                  ))}
                </div>
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                <button type="button" className="btn btn-xs" onClick={() => setShowWebhookForm(false)}>
                  {t(lang, "cancel")}
                </button>
                <button type="submit" className="btn btn-xs btn-primary" disabled={whBusy || whEvents.length === 0}>
                  {t(lang, "save")}
                </button>
              </div>
            </form>
          )}

          {webhooks.length === 0 ? (
            !showWebhookForm && <div className="muted">{t(lang, "noWebhooks")}</div>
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
                        disabled={testingWhId === wh.id}
                        onClick={() => void sendTestWebhook(wh)}
                      >
                        {testingWhId === wh.id ? t(lang, "webhookTesting") : t(lang, "webhookTest")}
                      </button>
                      <button type="button" className="btn btn-xs" onClick={() => openEditWebhookForm(wh)}>
                        {t(lang, "edit")}
                      </button>
                      <button type="button" className="btn btn-xs" onClick={() => void toggleWebhookEnabled(wh)}>
                        {wh.enabled ? t(lang, "disable") : t(lang, "enable")}
                      </button>
                      <button type="button" className="btn btn-xs btn-danger" onClick={() => void removeWebhook(wh)}>
                        {t(lang, "delete")}
                      </button>
                    </div>
                  </div>
                  <div className="muted" style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 11.5, wordBreak: "break-all" }}>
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
                    <div className="muted" style={{ marginTop: 4, fontSize: 11.5, color: wh.last_error ? "var(--danger)" : "var(--success)" }}>
                      {wh.last_error
                        ? `${t(lang, "webhookLastErr")}: ${wh.last_error}`
                        : `${t(lang, "webhookLastOk")} (HTTP ${wh.last_status})`}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="drawer-section" style={{ marginTop: 18 }}>
          <h3 style={{ color: "var(--danger)" }}><span>{t(lang, "dangerZone")}</span></h3>
          <p className="muted" style={{ margin: "0 0 10px" }}>{t(lang, "deleteProjectHint")}</p>
          {!confirmDeleteOpen ? (
            <button
              type="button"
              className="btn btn-sm btn-danger"
              onClick={() => {
                setConfirmDeleteOpen(true);
                setDeleteKeyInput("");
              }}
            >
              {t(lang, "deleteProject")}
            </button>
          ) : (
            <form onSubmit={handleDeleteProject} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <label className="muted" style={{ fontSize: 12.5 }}>
                {t(lang, "deleteProjectConfirmLabel")} <strong>{project.key}</strong>
              </label>
              <div style={{ display: "flex", gap: 8 }}>
                <input
                  className="input"
                  value={deleteKeyInput}
                  onChange={(e) => setDeleteKeyInput(e.target.value.toUpperCase())}
                  placeholder={project.key}
                  autoFocus
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    setConfirmDeleteOpen(false);
                    setDeleteKeyInput("");
                  }}
                >
                  {t(lang, "cancel")}
                </button>
                <button
                  type="submit"
                  className="btn btn-sm btn-danger"
                  disabled={deleting || deleteKeyInput.trim().toUpperCase() !== project.key}
                >
                  {t(lang, "deleteProject")}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
