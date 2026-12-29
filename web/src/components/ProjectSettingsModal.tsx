import React, { useEffect, useState } from "react";
import { apiFetch } from "../api";
import { t, tDynamic } from "../i18n";
import type { Lang, ProjectLabel, ProjectMember, ProjectModule, ProjectRole, ProjectSummary, User } from "../types";
import { TaxonomyManager } from "./TaxonomyManager";
import { Select } from "./Select";
import { WebhookManager } from "./WebhookManager";

interface Props {
  lang: Lang;
  project: ProjectSummary;
  members: ProjectMember[];
  modules: ProjectModule[];
  labels: ProjectLabel[];
  trashRetentionDays?: number;
  onClose: () => void;
  onUpdated: () => void;
  onDeleted: () => void;
  onToast?: (msg: string) => void;
}

type SettingsSection = "general" | "members" | "taxonomy" | "testing" | "webhooks" | "danger";

export const ProjectSettingsModal: React.FC<Props> = ({
  lang,
  project,
  members,
  modules,
  labels,
  trashRetentionDays = 30,
  onClose,
  onUpdated,
  onDeleted,
  onToast,
}) => {
  const [section, setSection] = useState<SettingsSection>("general");
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description);
  const [status, setStatus] = useState<"active" | "archived">(project.status);
  const [testsEnabled, setTestsEnabled] = useState(
    project.tests_enabled === undefined ? true : Boolean(project.tests_enabled),
  );
  const [togglingTests, setTogglingTests] = useState(false);
  const [allUsers, setAllUsers] = useState<User[]>([]);
  const [addUserId, setAddUserId] = useState("");
  const [addRole, setAddRole] = useState<ProjectRole>("member");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleteKeyInput, setDeleteKeyInput] = useState("");
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    void apiFetch<{ users: User[] }>("/api/users")
      .then((res) => setAllUsers(res.users.filter((u) => !u.disabled_at)))
      .catch(() => {});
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
      onToast?.(t(lang, "save"));
    } catch (err: any) {
      setError(err?.message ?? "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function toggleTestsEnabled(nextVal: boolean) {
    setTogglingTests(true);
    setError("");
    try {
      await apiFetch(`/api/projects/${project.id}`, {
        method: "PATCH",
        body: { tests_enabled: nextVal },
      });
      setTestsEnabled(nextVal);
      onUpdated();
    } catch (err: any) {
      setError(err?.message ?? "Save failed");
    } finally {
      setTogglingTests(false);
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

  const memberSet = new Set(members.map((m) => m.user_id));
  const candidates = allUsers.filter((u) => !memberSet.has(u.id));

  const navItems: Array<{ key: SettingsSection; label: string; danger?: boolean }> = [
    { key: "general", label: t(lang, "settingsTabGeneral") },
    { key: "members", label: `${t(lang, "members")} (${members.length})` },
    { key: "taxonomy", label: t(lang, "manageTaxonomy") },
    { key: "testing", label: t(lang, "settingsTabTests") },
    { key: "webhooks", label: "Webhook" },
    { key: "danger", label: t(lang, "dangerZone"), danger: true },
  ];

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal modal-settings" onClick={(e) => e.stopPropagation()}>
        <div className="modal-settings-head">
          <h2>{t(lang, "projectSettings")} ({project.key})</h2>
          <button className="btn btn-ghost btn-sm" onClick={onClose}>✕</button>
        </div>

        <div className="modal-settings-body">
          <nav className="modal-settings-nav">
            {navItems.map((it) => (
              <React.Fragment key={it.key}>
                {it.danger && <div className="modal-settings-sep" />}
                <button
                  type="button"
                  className={`modal-settings-item ${section === it.key ? "active" : ""} ${it.danger ? "danger" : ""}`}
                  onClick={() => {
                    setSection(it.key);
                    setError("");
                  }}
                >
                  {it.label}
                </button>
              </React.Fragment>
            ))}
          </nav>

          <div className="modal-settings-pane">
            {error && <div className="error-banner">{error}</div>}

            {section === "general" && (
              <form onSubmit={saveProject}>
                <h3 className="settings-pane-title">{t(lang, "settingsTabGeneral")}</h3>
                <div className="field">
                  <label>{t(lang, "projectName")}</label>
                  <input className="input" value={name} onChange={(e) => setName(e.target.value)} required />
                </div>
                <div className="field">
                  <label>{t(lang, "description")}</label>
                  <textarea className="textarea" rows={4} value={description} onChange={(e) => setDescription(e.target.value)} />
                </div>
                <div className="field">
                  <label>{t(lang, "projectStatus")}</label>
                  <Select
                    value={status}
                    onChange={(v) => setStatus(v as "active" | "archived")}
                    options={[
                      { value: "active", label: t(lang, "active"), dot: "var(--success)" },
                      { value: "archived", label: t(lang, "archived"), dot: "var(--muted)" },
                    ]}
                  />
                </div>
                <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 14 }}>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>
                    {t(lang, "save")}
                  </button>
                </div>
              </form>
            )}

            {section === "members" && (
              <div>
                <h3 className="settings-pane-title">{t(lang, "members")} ({members.length})</h3>
                {candidates.length > 0 && (
                  <form onSubmit={addMember} style={{ display: "flex", gap: 8, marginBottom: 12 }}>
                    <Select
                      value={addUserId}
                      onChange={setAddUserId}
                      options={[
                        { value: "", label: `${t(lang, "addMember")}...` },
                        ...candidates.map((u) => ({
                          value: u.id,
                          label: `${u.display_name || u.username} (@${u.username})`,
                        })),
                      ]}
                    />
                    <Select
                      variant="inline"
                      value={addRole}
                      onChange={(v) => setAddRole(v as ProjectRole)}
                      options={[
                        { value: "member", label: tDynamic(lang, "role", "member") },
                        { value: "owner", label: tDynamic(lang, "role", "owner") },
                        { value: "viewer", label: tDynamic(lang, "role", "viewer") },
                      ]}
                    />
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
                        padding: "7px 10px",
                        borderRadius: 8,
                        border: "1px solid var(--border)",
                      }}
                    >
                      <div>
                        <strong>{m.display_name || m.username}</strong>{" "}
                        <span className="muted">@{m.username}</span>
                      </div>
                      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                        <Select
                          variant="inline"
                          size="sm"
                          value={m.role}
                          onChange={(v) => updateRole(m.user_id, v as ProjectRole)}
                          options={[
                            { value: "owner", label: tDynamic(lang, "role", "owner") },
                            { value: "member", label: tDynamic(lang, "role", "member") },
                            { value: "viewer", label: tDynamic(lang, "role", "viewer") },
                          ]}
                        />
                        <button className="btn btn-xs btn-danger" onClick={() => removeMember(m.user_id)}>
                          {t(lang, "remove")}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {section === "taxonomy" && (
              <div className="settings-embed">
                <TaxonomyManager
                  lang={lang}
                  projectId={project.id}
                  modules={modules}
                  labels={labels}
                  onChanged={onUpdated}
                  onError={setError}
                />
              </div>
            )}

            {section === "testing" && (
              <div>
                <h3 className="settings-pane-title">{t(lang, "settingsTabTests")}</h3>
                <div
                  style={{
                    padding: "14px 16px",
                    borderRadius: 10,
                    border: "1px solid var(--border)",
                    background: "var(--surface-low)",
                  }}
                >
                  <label style={{ display: "flex", alignItems: "center", gap: 10, cursor: togglingTests ? "wait" : "pointer", fontWeight: 600 }}>
                    <input
                      type="checkbox"
                      className="row-check"
                      checked={testsEnabled}
                      disabled={togglingTests}
                      onChange={(e) => void toggleTestsEnabled(e.target.checked)}
                    />
                    <span>{t(lang, "enableTestsSetting")}</span>
                  </label>
                  <p className="muted" style={{ margin: "8px 0 0 25px", lineHeight: 1.55 }}>
                    {t(lang, "testsSettingDesc")}
                  </p>
                </div>
              </div>
            )}

            {section === "webhooks" && (
              <div className="settings-embed">
                <WebhookManager
                  lang={lang}
                  scope="project"
                  projectId={project.id}
                  onToast={onToast}
                  onError={setError}
                />
              </div>
            )}

            {section === "danger" && (
              <div>
                <h3 className="settings-pane-title" style={{ color: "var(--danger)" }}>
                  {t(lang, "dangerZone")}
                </h3>
                <p className="muted" style={{ margin: "0 0 12px" }}>
                  {t(lang, "deleteProjectHint")}{" "}
                  {t(lang, "trashProjectHint").replace("{days}", String(trashRetentionDays))}
                </p>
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
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
