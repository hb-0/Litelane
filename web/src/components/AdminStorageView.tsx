import React, { useEffect, useState } from "react";
import { apiFetch, formatBytes } from "../api";
import { t } from "../i18n";
import type { Lang, StorageInfo, StorageMigrationResult, StorageProfileMasked } from "../types";
import { ConfirmDialog } from "./ConfirmDialog";

interface Props {
  lang: Lang;
  onToast?: (msg: string) => void;
  onStorageChanged?: () => void;
}

interface S3Draft {
  name: string;
  endpoint: string;
  bucket: string;
  region: string;
  access_key_id: string;
  secret_access_key: string;
  force_path_style: boolean;
}

const EMPTY_DRAFT: S3Draft = {
  name: "",
  endpoint: "",
  bucket: "",
  region: "auto",
  access_key_id: "",
  secret_access_key: "",
  force_path_style: true,
};

const MIGRATE_BATCH_SIZE = 10;

export const AdminStorageView: React.FC<Props> = ({ lang, onToast, onStorageChanged }) => {
  const [storage, setStorage] = useState<StorageInfo | null>(null);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  // S3 Profile modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingProfile, setEditingProfile] = useState<StorageProfileMasked | null>(null);
  const [draft, setDraft] = useState<S3Draft>(EMPTY_DRAFT);
  const [modalError, setModalError] = useState("");
  const [modalBusy, setModalBusy] = useState(false);
  const [confirmState, setConfirmState] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    danger?: boolean;
    onConfirm: () => void | Promise<void>;
  } | null>(null);

  // Simplified migration
  const [sourceId, setSourceId] = useState("");
  const [targetId, setTargetId] = useState("");
  const [clearTarget, setClearTarget] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [progressText, setProgressText] = useState("");
  const [progressPct, setProgressPct] = useState(0);
  const [migrateSummary, setMigrateSummary] = useState<{
    cleared: number;
    copied: number;
    total: number;
    bytes: number;
    missing: number;
    errors: string[];
  } | null>(null);

  async function load() {
    try {
      const info = await apiFetch<StorageInfo>("/api/admin/storage");
      setStorage(info);
      setError("");
      const avail = info.backends.filter((b) => b.available);
      setTargetId((prev) => (avail.some((b) => b.id === prev) ? prev : info.active_backend));
      setSourceId((prev) => {
        if (avail.some((b) => b.id === prev)) return prev;
        const other = avail.find((b) => b.id !== info.active_backend);
        return other?.id ?? info.active_backend;
      });
    } catch (err: any) {
      setError(err?.message ?? "Failed to load");
    }
  }

  useEffect(() => {
    void load();
  }, []);

  const notify = (msg: string) => {
    if (onToast) onToast(msg);
  };

  function openAddProfile() {
    setEditingProfile(null);
    setDraft(EMPTY_DRAFT);
    setModalError("");
    setModalOpen(true);
  }

  function openEditProfile(prof: StorageProfileMasked) {
    setEditingProfile(prof);
    setDraft({
      name: prof.name,
      endpoint: prof.endpoint,
      bucket: prof.bucket,
      region: prof.region,
      access_key_id: prof.access_key_id,
      secret_access_key: "",
      force_path_style: prof.force_path_style,
    });
    setModalError("");
    setModalOpen(true);
  }

  async function testDraft() {
    setModalError("");
    setModalBusy(true);
    try {
      const res = await apiFetch<{ ok: boolean; latency_ms: number }>("/api/admin/storage/test", {
        method: "POST",
        body: draft,
      });
      notify(`${t(lang, "storageTestOk")} (${res.latency_ms} ms)`);
    } catch (err: any) {
      setModalError(err?.message ?? "Failed");
    } finally {
      setModalBusy(false);
    }
  }

  async function saveDraft(e: React.FormEvent) {
    e.preventDefault();
    setModalError("");
    setModalBusy(true);
    try {
      await apiFetch("/api/admin/storage/profiles", {
        method: "POST",
        body: draft,
      });
      setModalOpen(false);
      notify(t(lang, "storageProfileSaved"));
      await load();
    } catch (err: any) {
      setModalError(err?.message ?? "Failed");
    } finally {
      setModalBusy(false);
    }
  }

  async function testBackend(backendId: string) {
    setBusyId(backendId);
    setError("");
    try {
      const res = await apiFetch<{ ok: boolean; latency_ms: number }>("/api/admin/storage/test", {
        method: "POST",
        body: { backend_id: backendId },
      });
      notify(`${t(lang, "storageTestOk")} (${res.latency_ms} ms)`);
    } catch (err: any) {
      setError(err?.message ?? "Failed");
    } finally {
      setBusyId(null);
    }
  }

  function switchBackend(backendId: string, label: string) {
    const msg = t(lang, "storageConfirmSwitch").replace("{name}", label);
    setConfirmState({
      title: lang === "zh" ? "切换存储后端" : "Switch Storage Backend",
      message: msg,
      confirmLabel: lang === "zh" ? "确认切换" : "Switch",
      onConfirm: async () => {
        setConfirmState(null);
        setBusyId(backendId);
        setError("");
        try {
          await apiFetch("/api/admin/storage/switch", {
            method: "POST",
            body: { backend_id: backendId },
          });
          notify(t(lang, "storageSwitched"));
          await load();
          onStorageChanged?.();
        } catch (err: any) {
          setError(err?.message ?? "Failed");
        } finally {
          setBusyId(null);
        }
      },
    });
  }

  function deleteProfile(prof: StorageProfileMasked) {
    const msg = t(lang, "storageConfirmDeleteProfile").replace("{name}", prof.name || prof.bucket);
    setConfirmState({
      title: lang === "zh" ? "删除 S3 配置" : "Delete S3 Profile",
      message: msg,
      confirmLabel: t(lang, "delete"),
      danger: true,
      onConfirm: async () => {
        setConfirmState(null);
        setBusyId(prof.id);
        setError("");
        try {
          await apiFetch(`/api/admin/storage/profiles/${encodeURIComponent(prof.id)}`, {
            method: "DELETE",
          });
          notify(t(lang, "storageProfileDeleted"));
          await load();
        } catch (err: any) {
          setError(err?.message ?? "Failed");
        } finally {
          setBusyId(null);
        }
      },
    });
  }

  function startMigration() {
    if (!storage || !sourceId || !targetId || sourceId === targetId) return;
    const srcLabel = storage.backends.find((b) => b.id === sourceId)?.label ?? sourceId;
    const dstLabel = storage.backends.find((b) => b.id === targetId)?.label ?? targetId;
    const confirmMsg = t(lang, clearTarget ? "storageMigrateClearConfirm" : "storageMigrateConfirm")
      .replace("{src}", srcLabel)
      .replace("{dst}", dstLabel);
    setConfirmState({
      title: clearTarget
        ? (lang === "zh" ? "清空目标并迁移" : "Clear Target & Migrate")
        : t(lang, "storageMigrateTitle"),
      message: confirmMsg,
      confirmLabel: t(lang, "storageStartMigrate"),
      danger: clearTarget,
      onConfirm: () => {
        setConfirmState(null);
        void runMigration();
      },
    });
  }

  async function runMigration() {
    if (!storage || !sourceId || !targetId || sourceId === targetId) return;

    setError("");
    setMigrating(true);
    setMigrateSummary(null);
    setProgressPct(0);

    let clearedTotal = 0;
    let copiedTotal = 0;
    let bytesTotal = 0;
    let missingTotal = 0;
    let totalCount = storage.file_count;
    const errors: string[] = [];

    try {
      let phase: "clear" | "copy" = clearTarget ? "clear" : "copy";
      let cursor: string | null = null;
      let done = false;

      while (!done) {
        setProgressText(phase === "clear" ? t(lang, "storagePhaseClear") : t(lang, "storagePhaseCopy"));
        const res: StorageMigrationResult = await apiFetch<StorageMigrationResult>("/api/admin/storage/migrate", {
          method: "POST",
          body: {
            source_backend: sourceId,
            target_backend: targetId,
            clear_target: clearTarget,
            phase,
            cursor,
            batch_size: MIGRATE_BATCH_SIZE,
          },
        });
        clearedTotal += res.cleared;
        copiedTotal += res.copied;
        bytesTotal += res.bytes_copied;
        missingTotal += res.missing;
        totalCount = res.total;
        for (const e of res.errors) {
          if (errors.length < 20) errors.push(e);
        }
        if (res.phase === "clear") {
          phase = "clear";
          cursor = null;
        } else if (res.phase === "copy" && !res.done) {
          phase = "copy";
          cursor = res.next_cursor;
          const processed = copiedTotal + missingTotal;
          setProgressPct(totalCount > 0 ? Math.min(99, Math.round((processed / totalCount) * 100)) : 0);
        } else {
          done = true;
          setProgressPct(100);
        }
      }

      setProgressText(t(lang, "storageMigrateDone"));
      setMigrateSummary({
        cleared: clearedTotal,
        copied: copiedTotal,
        total: totalCount,
        bytes: bytesTotal,
        missing: missingTotal,
        errors,
      });
      notify(`${t(lang, "storageMigrateDone")} (${copiedTotal}/${totalCount})`);
    } catch (err: any) {
      setError(err?.message ?? "Migration failed");
      setProgressText("");
    } finally {
      setMigrating(false);
    }
  }

  const pct =
    storage && storage.max_storage_bytes > 0
      ? Math.min(100, Math.round((storage.used_bytes / storage.max_storage_bytes) * 100))
      : 0;

  const backendLabelKey = storage?.backend === "r2" ? "storageR2" : storage?.backend === "s3" ? "storageS3" : "storageDo";
  const badgeClass = storage?.backend === "r2" ? "badge-done" : storage?.backend === "s3" ? "badge-task" : "badge-review";
  const availableBackends = storage?.backends.filter((b) => b.available) ?? [];
  const profileMap = new Map((storage?.profiles ?? []).map((p) => [p.id, p]));

  return (
    <div>
      {error && <div className="error-banner">{error}</div>}

      {storage && (
        <>
          {/* Current usage */}
          <div className="panel">
            <div className="panel-head">
              <h2>{t(lang, "storageMode")}</h2>
              <span className={`badge ${badgeClass}`}>{t(lang, backendLabelKey)}</span>
            </div>
            <div className="progress-bar">
              <div className="progress-fill" style={{ width: `${pct}%` }} />
            </div>
            <div style={{ display: "flex", gap: 18, flexWrap: "wrap" }} className="muted">
              <span>
                {t(lang, "storageUsed")}: {formatBytes(storage.used_bytes)} / {formatBytes(storage.max_storage_bytes)} ({pct}%)
              </span>
              <span>
                {t(lang, "storageFiles")}: {storage.file_count}
              </span>
              <span>
                {t(lang, "singleFileLimit")}: {formatBytes(storage.max_attachment_bytes)}
              </span>
            </div>
          </div>

          {/* Backends & S3 Profiles */}
          <div className="panel">
            <div className="panel-head">
              <h2>{t(lang, "storageBackends")}</h2>
              <button className="btn btn-primary btn-sm" onClick={openAddProfile} disabled={migrating}>
                + {t(lang, "storageAddS3")}
              </button>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {storage.backends.map((bk) => {
                const prof = profileMap.get(bk.id);
                const isBusy = busyId === bk.id;
                return (
                  <div
                    key={bk.id}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 12,
                      flexWrap: "wrap",
                      padding: "12px 14px",
                      border: "1px solid var(--border)",
                      borderRadius: 10,
                      background: "var(--surface-low)",
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <strong>{bk.label}</strong>
                        <span className="badge badge-muted">{bk.kind.toUpperCase()}</span>
                        {bk.active && <span className="badge badge-done">{t(lang, "storageActive")}</span>}
                        {!bk.available && <span className="badge badge-bug">{t(lang, "storageUnavailable")}</span>}
                        {prof?.from_env && <span className="badge badge-task">{t(lang, "storageFromEnv")}</span>}
                      </div>
                      <div className="muted" style={{ fontSize: 12, marginTop: 3, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace" }}>
                        {prof ? `${prof.endpoint} / ${prof.bucket} (${prof.region})` : bk.id}
                      </div>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      <button
                        className="btn btn-xs"
                        disabled={!bk.available || isBusy || migrating}
                        onClick={() => void testBackend(bk.id)}
                      >
                        {t(lang, "storageTest")}
                      </button>
                      {!bk.active && (
                        <button
                          className="btn btn-xs btn-primary"
                          disabled={!bk.available || isBusy || migrating}
                          onClick={() => void switchBackend(bk.id, bk.label)}
                        >
                          {t(lang, "storageSetActive")}
                        </button>
                      )}
                      {prof && !prof.from_env && (
                        <>
                          <button
                            className="btn btn-xs"
                            disabled={isBusy || migrating}
                            onClick={() => openEditProfile(prof)}
                          >
                            {t(lang, "edit")}
                          </button>
                          <button
                            className="btn btn-xs btn-danger"
                            disabled={bk.active || isBusy || migrating}
                            onClick={() => void deleteProfile(prof)}
                          >
                            {t(lang, "delete")}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Simplified Full Migration */}
          <div className="panel">
            <div className="panel-head">
              <h2>{t(lang, "storageMigrateTitle")}</h2>
            </div>
            <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
              {t(lang, "storageMigrateDesc")}
            </p>
            {availableBackends.length < 2 ? (
              <div className="muted" style={{ fontSize: 13 }}>
                {t(lang, "storageNeedTwoBackends")}
              </div>
            ) : (
              <>
                <div className="migrate-row">
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label>{t(lang, "storageSource")}</label>
                    <select
                      className="select"
                      value={sourceId}
                      onChange={(e) => setSourceId(e.target.value)}
                      disabled={migrating}
                    >
                      {availableBackends.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.label} ({b.kind.toUpperCase()})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="migrate-arrow" aria-hidden="true">→</div>
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label>{t(lang, "storageTarget")}</label>
                    <select
                      className="select"
                      value={targetId}
                      onChange={(e) => setTargetId(e.target.value)}
                      disabled={migrating}
                    >
                      {availableBackends.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.label} ({b.kind.toUpperCase()}){b.active ? ` · ${t(lang, "storageActive")}` : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <label
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    gap: 8,
                    fontSize: 13,
                    marginBottom: 10,
                    cursor: migrating ? "not-allowed" : "pointer",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={clearTarget}
                    onChange={(e) => setClearTarget(e.target.checked)}
                    disabled={migrating}
                    style={{ marginTop: 3 }}
                  />
                  <span>{t(lang, "storageClearTarget")}</span>
                </label>

                {clearTarget && (
                  <div
                    style={{
                      fontSize: 12.5,
                      color: "var(--danger)",
                      background: "var(--danger-c)",
                      padding: "8px 12px",
                      borderRadius: 8,
                      marginBottom: 12,
                    }}
                  >
                    {t(lang, "storageClearWarn")}
                  </div>
                )}

                <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                  <button
                    className={`btn btn-sm ${clearTarget ? "btn-danger" : "btn-primary"}`}
                    disabled={migrating || !sourceId || !targetId || sourceId === targetId}
                    onClick={() => void startMigration()}
                  >
                    {migrating ? t(lang, "storageMigrating") : t(lang, "storageStartMigrate")}
                  </button>
                  {progressText && (
                    <span className="muted" style={{ fontSize: 12.5 }}>
                      {progressText} {migrating ? `${progressPct}%` : ""}
                    </span>
                  )}
                </div>

                {migrating && (
                  <div className="progress-bar" style={{ marginTop: 12 }}>
                    <div className="progress-fill" style={{ width: `${progressPct}%` }} />
                  </div>
                )}

                {migrateSummary && (
                  <div
                    style={{
                      marginTop: 12,
                      padding: "10px 12px",
                      borderRadius: 8,
                      border: "1px solid var(--border)",
                      background: "var(--surface-low)",
                      fontSize: 12.5,
                    }}
                  >
                    <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
                      {migrateSummary.cleared > 0 && (
                        <span>
                          {lang === "zh" ? "已清空目标对象" : "Cleared"}: <strong>{migrateSummary.cleared}</strong>
                        </span>
                      )}
                      <span>
                        {lang === "zh" ? "已复制附件" : "Copied"}:{" "}
                        <strong>
                          {migrateSummary.copied} / {migrateSummary.total}
                        </strong>
                      </span>
                      <span>
                        {lang === "zh" ? "复制体积" : "Bytes"}: <strong>{formatBytes(migrateSummary.bytes)}</strong>
                      </span>
                      {migrateSummary.missing > 0 && (
                        <span style={{ color: "var(--warn)" }}>
                          {lang === "zh" ? "源端缺失" : "Missing"}: <strong>{migrateSummary.missing}</strong>
                        </span>
                      )}
                    </div>
                    {migrateSummary.errors.length > 0 && (
                      <ul style={{ margin: "8px 0 0", paddingLeft: 18, color: "var(--danger)" }}>
                        {migrateSummary.errors.map((err, i) => (
                          <li key={i} style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 11.5 }}>
                            {err}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </>
      )}

      {modalOpen && (
        <div className="modal-overlay" onClick={() => !modalBusy && setModalOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h2>{editingProfile ? t(lang, "storageEditS3") : t(lang, "storageAddS3")}</h2>
              <button className="btn btn-ghost btn-sm" onClick={() => !modalBusy && setModalOpen(false)}>
                ✕
              </button>
            </div>
            {modalError && <div className="error-banner">{modalError}</div>}
            <form onSubmit={saveDraft} autoComplete="off">
              <div className="row-2">
                <div className="field">
                  <label>{t(lang, "storageProfileName")}</label>
                  <input
                    className="input"
                    value={draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                    placeholder="Backblaze B2 / MinIO"
                    autoComplete="off"
                    data-1p-ignore=""
                    data-lpignore="true"
                  />
                </div>
                <div className="field">
                  <label>{t(lang, "storageRegion")}</label>
                  <input
                    className="input"
                    value={draft.region}
                    onChange={(e) => setDraft({ ...draft, region: e.target.value })}
                    placeholder="auto / us-west-004"
                    autoComplete="off"
                    data-1p-ignore=""
                    data-lpignore="true"
                  />
                </div>
              </div>
              <div className="field">
                <label>{t(lang, "storageEndpoint")} *</label>
                <input
                  className="input"
                  value={draft.endpoint}
                  onChange={(e) => setDraft({ ...draft, endpoint: e.target.value })}
                  placeholder="https://s3.us-west-004.backblazeb2.com"
                  required
                  autoComplete="off"
                  data-1p-ignore=""
                  data-lpignore="true"
                />
              </div>
              <div className="field">
                <label>{t(lang, "storageBucket")} *</label>
                <input
                  className="input"
                  value={draft.bucket}
                  onChange={(e) => setDraft({ ...draft, bucket: e.target.value })}
                  placeholder="litelane-attachments"
                  required
                  autoComplete="off"
                  data-1p-ignore=""
                  data-lpignore="true"
                />
              </div>
              <div className="field">
                <label>{t(lang, "storageAccessKey")} *</label>
                <input
                  className="input"
                  value={draft.access_key_id}
                  onChange={(e) => setDraft({ ...draft, access_key_id: e.target.value })}
                  required
                  autoComplete="off"
                  data-1p-ignore=""
                  data-lpignore="true"
                />
              </div>
              <div className="field">
                <label>
                  {t(lang, "storageSecretKey")} {!editingProfile ? "*" : ""}
                </label>
                <input
                  className="input"
                  type="password"
                  value={draft.secret_access_key}
                  onChange={(e) => setDraft({ ...draft, secret_access_key: e.target.value })}
                  required={!editingProfile}
                  autoComplete="new-password"
                  data-1p-ignore=""
                  data-lpignore="true"
                  placeholder={editingProfile ? t(lang, "storageSecretKeepHint") : ""}
                />
              </div>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, marginBottom: 14 }}>
                <input
                  type="checkbox"
                  checked={draft.force_path_style}
                  onChange={(e) => setDraft({ ...draft, force_path_style: e.target.checked })}
                />
                <span>{t(lang, "storagePathStyle")}</span>
              </label>
              <div className="modal-foot" style={{ justifyContent: "space-between" }}>
                <button type="button" className="btn" disabled={modalBusy} onClick={() => void testDraft()}>
                  {t(lang, "storageTest")}
                </button>
                <div style={{ display: "flex", gap: 8 }}>
                  <button type="button" className="btn" disabled={modalBusy} onClick={() => setModalOpen(false)}>
                    {t(lang, "cancel")}
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={modalBusy}>
                    {t(lang, "save")}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
      <ConfirmDialog
        open={Boolean(confirmState)}
        title={confirmState?.title ?? ""}
        message={confirmState?.message ?? ""}
        confirmLabel={confirmState?.confirmLabel ?? t(lang, "save")}
        cancelLabel={t(lang, "cancel")}
        danger={confirmState?.danger}
        onConfirm={() => confirmState?.onConfirm()}
        onCancel={() => setConfirmState(null)}
      />
    </div>
  );
};
