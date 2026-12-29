import React, { useEffect, useState } from "react";
import { apiFetch } from "../api";
import { t, tDynamic } from "../i18n";
import type { Lang, SystemRole, User } from "../types";
import { Select } from "./Select";

interface Props {
  lang: Lang;
  me: User;
  onToast: (msg: string) => void;
}

export const AdminUsersView: React.FC<Props> = ({ lang, me, onToast }) => {
  const [users, setUsers] = useState<User[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [imUserId, setImUserId] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<SystemRole>("member");
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [editDisplayName, setEditDisplayName] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editImUserId, setEditImUserId] = useState("");
  const [error, setError] = useState("");

  async function load() {
    try {
      const uRes = await apiFetch<{ users: User[] }>("/api/users");
      setUsers(uRes.users);
    } catch (err: any) {
      setError(err?.message ?? "Failed to load");
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function createUser(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await apiFetch("/api/users", {
        method: "POST",
        body: {
          username,
          display_name: displayName,
          email,
          phone,
          im_user_id: imUserId,
          password,
          role,
        },
      });
      setUsername("");
      setDisplayName("");
      setEmail("");
      setPhone("");
      setImUserId("");
      setPassword("");
      setRole("member");
      setShowCreate(false);
      await load();
    } catch (err: any) {
      setError(err?.message ?? "Failed");
    }
  }

  function openEditUser(u: User) {
    setEditingUser(u);
    setEditDisplayName(u.display_name);
    setEditEmail(u.email);
    setEditPhone(u.phone ?? "");
    setEditImUserId(u.im_user_id ?? "");
    setError("");
  }

  async function saveEditUser(e: React.FormEvent) {
    e.preventDefault();
    if (!editingUser) return;
    setError("");
    try {
      await apiFetch(`/api/users/${editingUser.id}`, {
        method: "PATCH",
        body: {
          display_name: editDisplayName,
          email: editEmail,
          phone: editPhone,
          im_user_id: editImUserId,
        },
      });
      setEditingUser(null);
      onToast(t(lang, "profileSaved"));
      await load();
    } catch (err: any) {
      setError(err?.message ?? "Failed");
    }
  }

  async function toggleDisable(u: User) {
    setError("");
    try {
      await apiFetch(`/api/users/${u.id}`, { method: "PATCH", body: { disabled: !u.disabled_at } });
      await load();
    } catch (err: any) {
      setError(err?.message ?? "Failed");
    }
  }

  async function changeRole(u: User, nextRole: SystemRole) {
    if (u.role === nextRole) return;
    setError("");
    try {
      await apiFetch(`/api/users/${u.id}`, {
        method: "PATCH",
        body: { role: nextRole },
      });
      await load();
    } catch (err: any) {
      setError(err?.message ?? "Failed");
    }
  }

  async function resetPassword(u: User) {
    const pw = prompt(t(lang, "resetPasswordPrompt"));
    if (!pw) return;
    setError("");
    try {
      await apiFetch(`/api/users/${u.id}`, { method: "PATCH", body: { password: pw } });
      onToast(t(lang, "passwordChanged"));
    } catch (err: any) {
      setError(err?.message ?? "Failed");
    }
  }

  return (
    <div>
      {error && <div className="error-banner">{error}</div>}

      <div className="panel">
        <div className="panel-head">
          <h2>{t(lang, "memberAdmin")} ({users.length})</h2>
          <button className="btn btn-primary btn-sm" onClick={() => setShowCreate(true)}>
            + {t(lang, "createUser")}
          </button>
        </div>

        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{t(lang, "username")}</th>
                <th>{t(lang, "displayName")}</th>
                <th>{t(lang, "imContact")}</th>
                <th>{t(lang, "type")}</th>
                <th>{t(lang, "status")}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id}>
                  <td><strong>{u.username}</strong></td>
                  <td>
                    <div>{u.display_name}</div>
                    {u.email && <div className="muted">{u.email}</div>}
                  </td>
                  <td className="muted">
                    {u.phone && <div>📱 {u.phone}</div>}
                    {u.im_user_id && <div style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 11.5 }}>ID: {u.im_user_id}</div>}
                    {!u.phone && !u.im_user_id && "—"}
                  </td>
                  <td>
                    {u.id === me.id ? (
                      <span className="badge badge-story">{tDynamic(lang, "role", u.role)}</span>
                    ) : (
                      <Select
                        variant="inline"
                        size="sm"
                        value={u.role}
                        onChange={(v) => void changeRole(u, v as SystemRole)}
                        options={[
                          { value: "member", label: tDynamic(lang, "role", "member") },
                          { value: "project_admin", label: tDynamic(lang, "role", "project_admin") },
                          { value: "admin", label: tDynamic(lang, "role", "admin") },
                        ]}
                      />
                    )}
                  </td>
                  <td>
                    <span className={`badge ${u.disabled_at ? "badge-bug" : "badge-done"}`}>
                      {u.disabled_at ? t(lang, "disabled") : t(lang, "enabled")}
                    </span>
                  </td>
                  <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                    <button className="btn btn-xs" onClick={() => openEditUser(u)}>{t(lang, "edit")}</button>{" "}
                    <button className="btn btn-xs" onClick={() => resetPassword(u)}>{t(lang, "resetPassword")}</button>{" "}
                    {u.id !== me.id && (
                      <button className="btn btn-xs btn-danger" onClick={() => toggleDisable(u)}>
                        {u.disabled_at ? t(lang, "enable") : t(lang, "disable")}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {showCreate && (
        <div className="modal-overlay" onClick={() => setShowCreate(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h2>{t(lang, "createUser")}</h2>
              <button className="btn btn-ghost btn-sm" onClick={() => setShowCreate(false)}>✕</button>
            </div>
            <form onSubmit={createUser}>
              <div className="row-2">
                <div className="field">
                  <label>{t(lang, "username")} *</label>
                  <input className="input" value={username} onChange={(e) => setUsername(e.target.value)} required autoFocus />
                </div>
                <div className="field">
                  <label>{t(lang, "displayName")}</label>
                  <input className="input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
                </div>
              </div>
              <div className="row-2">
                <div className="field">
                  <label>{t(lang, "email")}</label>
                  <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
                </div>
                <div className="field">
                  <label>{t(lang, "type")}</label>
                  <Select
                    value={role}
                    onChange={(v) => setRole(v as SystemRole)}
                    options={[
                      { value: "member", label: tDynamic(lang, "role", "member") },
                      { value: "project_admin", label: tDynamic(lang, "role", "project_admin") },
                      { value: "admin", label: tDynamic(lang, "role", "admin") },
                    ]}
                  />
                </div>
              </div>
              <div className="row-2">
                <div className="field">
                  <label>{t(lang, "phone")}</label>
                  <input className="input" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="13800138000" />
                  <span className="field-hint">{t(lang, "phoneHint")}</span>
                </div>
                <div className="field">
                  <label>{t(lang, "imUserId")}</label>
                  <input className="input" value={imUserId} onChange={(e) => setImUserId(e.target.value)} placeholder="ou_xxx / userid" />
                  <span className="field-hint">{t(lang, "imUserIdHint")}</span>
                </div>
              </div>
              <div className="field">
                <label>{t(lang, "password")} *</label>
                <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={6} />
              </div>
              <div className="modal-foot">
                <button type="button" className="btn" onClick={() => setShowCreate(false)}>{t(lang, "cancel")}</button>
                <button type="submit" className="btn btn-primary">{t(lang, "create")}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {editingUser && (
        <div className="modal-overlay" onClick={() => setEditingUser(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h2>{t(lang, "editUser")} (@{editingUser.username})</h2>
              <button className="btn btn-ghost btn-sm" onClick={() => setEditingUser(null)}>✕</button>
            </div>
            <form onSubmit={saveEditUser}>
              <div className="row-2">
                <div className="field">
                  <label>{t(lang, "displayName")}</label>
                  <input className="input" value={editDisplayName} onChange={(e) => setEditDisplayName(e.target.value)} />
                </div>
                <div className="field">
                  <label>{t(lang, "email")}</label>
                  <input className="input" type="email" value={editEmail} onChange={(e) => setEditEmail(e.target.value)} />
                </div>
              </div>
              <div className="field">
                <label>{t(lang, "phone")}</label>
                <input className="input" value={editPhone} onChange={(e) => setEditPhone(e.target.value)} placeholder="13800138000" />
                <span className="field-hint">{t(lang, "phoneHint")}</span>
              </div>
              <div className="field">
                <label>{t(lang, "imUserId")}</label>
                <input className="input" value={editImUserId} onChange={(e) => setEditImUserId(e.target.value)} placeholder="ou_xxx / userid" />
                <span className="field-hint">{t(lang, "imUserIdHint")}</span>
              </div>
              <div className="modal-foot">
                <button type="button" className="btn" onClick={() => setEditingUser(null)}>{t(lang, "cancel")}</button>
                <button type="submit" className="btn btn-primary">{t(lang, "save")}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
