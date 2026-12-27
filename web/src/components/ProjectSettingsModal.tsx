import React, { useEffect, useState } from "react";
import { apiFetch } from "../api";
import { t, tDynamic } from "../i18n";
import type { Lang, ProjectLabel, ProjectMember, ProjectModule, ProjectRole, ProjectSummary, User } from "../types";
import { TaxonomyManager } from "./TaxonomyManager";
import { WebhookManager } from "./WebhookManager";

interface Props {
  lang: Lang;
  project: ProjectSummary;
  members: ProjectMember[];
  modules: ProjectModule[];
  labels: ProjectLabel[];
  onClose: () => void;
  onUpdated: () => void;
  onDeleted: () => void;
  onToast?: (msg: string) => void;
}

export const ProjectSettingsModal: React.FC<Props> = ({
  lang,
  project,
  members,
  modules,
  labels,
  onClose,
  onUpdated,
  onDeleted,
  onToast,
}) => {
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description);
  const [status, setStatus] = useState<"active" | "archived">(project.status);
  const [testsEnabled, setTestsEnabled] = useState(
    project.tests_enabled === undefined ? true : Boolean(project.tests_enabled),
  );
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
        body: { name: name.trim(), description: description.trim(), status, tests_enabled: testsEnabled },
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
          <div className="field">
            <label style={{ display: "inline-flex", alignItems: "center", gap: 8, cursor: "pointer", fontWeight: 500 }}>
              <input
                type="checkbox"
                className="row-check"
                checked={testsEnabled}
                onChange={(e) => setTestsEnabled(e.target.checked)}
              />
              <span>{t(lang, "enableTestsSetting")}</span>
            </label>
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

        {/* Modules & Labels */}
        <TaxonomyManager
          lang={lang}
          projectId={project.id}
          modules={modules}
          labels={labels}
          onChanged={onUpdated}
          onError={setError}
        />

        {/* Project-scoped Webhooks */}
        <WebhookManager
          lang={lang}
          scope="project"
          projectId={project.id}
          onToast={onToast}
          onError={setError}
        />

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
