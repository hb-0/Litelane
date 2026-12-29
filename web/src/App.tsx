import React, { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch, formatTime, getCachedApi, invalidateApiCache } from "./api";
import { AdminStorageView } from "./components/AdminStorageView";
import { AdminUsersView } from "./components/AdminUsersView";
import { ApiTokensPanel } from "./components/ApiTokensPanel";
import { BugStatsView } from "./components/BugStatsView";
import { CreateItemModal } from "./components/CreateItemModal";
import { CreateSubmissionModal } from "./components/CreateSubmissionModal";
import { GanttView } from "./components/GanttView";
import { ItemDrawer } from "./components/ItemDrawer";
import { KanbanView } from "./components/KanbanView";
import { labelChipStyle } from "./components/LabelPicker";
import { NotificationBell } from "./components/NotificationBell";
import { ProjectSettingsModal } from "./components/ProjectSettingsModal";
import { Select } from "./components/Select";
import { SprintsView } from "./components/SprintsView";
import { TestsView } from "./components/TestsView";
import { TrashView } from "./components/TrashView";
import { WebhookManager } from "./components/WebhookManager";
import { getInitialLang, persistLang, t, tDynamic } from "./i18n";
import {
  STATUSES_BY_KIND,
  type DashboardData,
  type ItemKind,
  type Lang,
  type NotificationItem,
  type ParentRef,
  type Priority,
  type ProjectLabel,
  type ProjectMember,
  type ProjectModule,
  type ProjectStats,
  type ProjectSummary,
  type Sprint,
  type SystemStatus,
  type User,
  type WorkItem,
} from "./types";

type NavPage =
  | { type: "dashboard" }
  | { type: "trash" }
  | { type: "settings" }
  | { type: "project"; projectId: string };
type SettingsTab = "users" | "storage" | "webhooks";
type ProjectTab = "sprints" | "stories" | "tasks" | "bugs" | "kanban" | "tests";
const NAV_CHEVRON = (
  <svg className="nav-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m9 18 6-6-6-6" />
  </svg>
);

const PROJECT_TAB_ICONS: Record<ProjectTab, React.ReactNode> = {
  sprints: (
    <svg className="seg-tab-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  ),
  stories: (
    <svg className="seg-tab-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="4" y="4" width="16" height="16" rx="2" />
      <path d="M8 9h8M8 13h8M8 17h5" />
    </svg>
  ),
  tasks: (
    <svg className="seg-tab-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="m8.5 12 2.5 2.5 4.5-5" />
    </svg>
  ),
  bugs: (
    <svg className="seg-tab-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 9V7a3 3 0 0 1 6 0v2" />
      <rect x="7" y="9" width="10" height="10" rx="5" />
      <path d="M3 13h4M17 13h4M5 9l2.5 1.5M19 9l-2.5 1.5M5 17l2.5-1.5M19 17l-2.5-1.5" />
    </svg>
  ),
  kanban: (
    <svg className="seg-tab-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="4" y="4" width="16" height="16" rx="2" />
      <path d="M9 4v16M15 4v16" />
    </svg>
  ),
  tests: (
    <svg className="seg-tab-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 3h6M10 3v6l-5 8a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-8V3" />
      <path d="M8 14h8" />
    </svg>
  ),
};

const SETTINGS_TAB_ICONS: Record<SettingsTab, React.ReactNode> = {
  users: (
    <svg className="seg-tab-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="9" cy="8" r="3.5" />
      <path d="M3 20c0-3.2 2.7-5.5 6-5.5s6 2.3 6 5.5" />
      <path d="M16 5.5a3 3 0 0 1 0 5M17.5 14.5c2 .5 3.5 2.2 3.5 4.5" />
    </svg>
  ),
  storage: (
    <svg className="seg-tab-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <ellipse cx="12" cy="6" rx="8" ry="3" />
      <path d="M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6" />
      <path d="M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" />
    </svg>
  ),
  webhooks: (
    <svg className="seg-tab-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 16.5a3.5 3.5 0 1 0-3-5.3L12 16" />
      <path d="M6 16.5a3.5 3.5 0 1 0 3.5 3.5H15" />
      <path d="M12 7.5a3.5 3.5 0 1 0-3 5.3L6 16.5" />
    </svg>
  ),
};

type AssignedKindTab = "all" | ItemKind | "bug_fix" | "bug_verify";

function statusBadgeClass(status: string): string {
  if (status === "in_progress") return "badge-progress";
  if (status === "in_review" || status === "resolved") return "badge-review";
  if (status === "done" || status === "closed") return "badge-done";
  return "badge-open";
}

function getInitialTheme(): "light" | "dark" {
  try {
    const saved = localStorage.getItem("litelane_theme");
    if (saved === "light" || saved === "dark") return saved;
  } catch {}
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export const App: React.FC = () => {
  const [lang, setLang] = useState<Lang>(() => {
    const l = getInitialLang();
    persistLang(l);
    return l;
  });
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    const th = getInitialTheme();
    document.documentElement.dataset.theme = th;
    return th;
  });

  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [me, setMe] = useState<User | null>(null);
  const [booting, setBooting] = useState(true);

  // Auth form
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [authUser, setAuthUser] = useState("");
  const [authName, setAuthName] = useState("");
  const [authPass, setAuthPass] = useState("");
  const [authError, setAuthError] = useState("");
  const [authBusy, setAuthBusy] = useState(false);

  // App state
  const [page, setPage] = useState<NavPage>({ type: "dashboard" });
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("users");
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [unreadNotifs, setUnreadNotifs] = useState(0);
  const [assignedKindTab, setAssignedKindTab] = useState<AssignedKindTab>("all");
  const [activeStatCard, setActiveStatCard] = useState<"fix" | "verify" | "task" | "story" | "all">("all");
  const [reportedKindTab, setReportedKindTab] = useState<"all" | ItemKind>("all");

  // Project view state
  const [tab, setTab] = useState<ProjectTab>("sprints");
  const [listViewMode, setListViewMode] = useState<"list" | "gantt">("list");
  const [bugViewMode, setBugViewMode] = useState<"list" | "stats">("list");
  const [statsRefreshKey, setStatsRefreshKey] = useState(0);
  const [projectDetail, setProjectDetail] = useState<ProjectSummary | null>(null);
  const [projectStats, setProjectStats] = useState<ProjectStats | null>(null);
  const [members, setMembers] = useState<ProjectMember[]>([]);
  const [sprints, setSprints] = useState<Sprint[]>([]);
  const [modules, setModules] = useState<ProjectModule[]>([]);
  const [labels, setLabels] = useState<ProjectLabel[]>([]);
  const [items, setItems] = useState<WorkItem[]>([]);
  const [itemsLoading, setItemsLoading] = useState(false);
  const itemsReqIdRef = useRef(0);

  // Filters
  const [searchQ, setSearchQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("open");
  const [priorityFilter, setPriorityFilter] = useState("");
  const [sprintFilter, setSprintFilter] = useState("");
  const [moduleFilter, setModuleFilter] = useState("");
  const [labelFilter, setLabelFilter] = useState("");
  const [assigneeFilter, setAssigneeFilter] = useState("");
  const [reporterFilter, setReporterFilter] = useState("");

  // Batch selection state
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [lastClickedIdx, setLastClickedIdx] = useState<number | null>(null);
  const [batchStatus, setBatchStatus] = useState("");
  const [batchAssignee, setBatchAssignee] = useState("");
  const [batchPriority, setBatchPriority] = useState("");
  const [batchModule, setBatchModule] = useState("");
  const [batchAddLabel, setBatchAddLabel] = useState("");
  const [batchRemoveLabel, setBatchRemoveLabel] = useState("");
  const [batchAddSprint, setBatchAddSprint] = useState("");
  const [batchBusy, setBatchBusy] = useState(false);

  // Modals & Drawers
  const [activeItemId, setActiveItemId] = useState<string | null>(null);
  const [createModal, setCreateModal] = useState<{
    kind: ItemKind;
    parent?: ParentRef | null;
    title?: string;
    description?: string;
    moduleId?: string | null;
    caseId?: string | null;
  } | null>(null);
  const [submissionModalItems, setSubmissionModalItems] = useState<Array<{
    id: string;
    project_key: string;
    seq: number;
    kind: "story" | "task";
    title: string;
    sprint_id?: string | null;
  }> | null>(null);
  const [showNewProject, setShowNewProject] = useState(false);
  const [newProjKey, setNewProjKey] = useState("");
  const [newProjName, setNewProjName] = useState("");
  const [newProjDesc, setNewProjDesc] = useState("");
  const [showProjectSettings, setShowProjectSettings] = useState(false);
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [oldPw, setOldPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [profName, setProfName] = useState("");
  const [profEmail, setProfEmail] = useState("");
  const [profPhone, setProfPhone] = useState("");
  const [profImId, setProfImId] = useState("");
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);
  const [toast, setToast] = useState("");
  const [globalError, setGlobalError] = useState("");

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? "" : cur)), 2600);
  }, []);

  function toggleLang() {
    const next: Lang = lang === "zh" ? "en" : "zh";
    setLang(next);
    persistLang(next);
  }

  function toggleTheme() {
    const next = theme === "light" ? "dark" : "light";
    setTheme(next);
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("litelane_theme", next);
    } catch {}
  }

  // Global Cmd/Ctrl+K shortcut to jump to search input
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        const el = document.querySelector<HTMLInputElement>(".filter-search");
        if (el) {
          e.preventDefault();
          el.focus();
          el.select();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Boot: parallelize system status & session lookup to cut initial RTT in half
  useEffect(() => {
    async function boot() {
      try {
        const [st, meRes] = await Promise.all([
          apiFetch<SystemStatus>("/api/status"),
          apiFetch<{ user: User }>("/api/auth/me").catch(() => null),
        ]);
        setStatus(st);
        if (!st.initialized) setAuthMode("register");
        setMe(meRes?.user ?? null);
      } catch (err: any) {
        setAuthError(err?.message ?? "Failed to connect");
      } finally {
        setBooting(false);
      }
    }
    void boot();
  }, []);

  const loadProjects = useCallback(async () => {
    const res = await apiFetch<{ projects: ProjectSummary[] }>("/api/projects");
    setProjects(res.projects);
  }, []);

  const loadDashboard = useCallback(async () => {
    const [d] = await Promise.all([apiFetch<DashboardData>("/api/dashboard"), loadProjects()]);
    setDashboard(d);
    if (typeof d.counts.unread_notifications === "number") {
      setUnreadNotifs(d.counts.unread_notifications);
    }
  }, [loadProjects]);

  const refreshUnreadCount = useCallback(async () => {
    try {
      const res = await apiFetch<{ unread_count: number }>("/api/notifications?unread_only=1&limit=1");
      setUnreadNotifs(res.unread_count);
    } catch {}
  }, []);

  const loadProjectContext = useCallback(async (projectId: string) => {
    const [pRes, sRes, mRes, lRes] = await Promise.all([
      apiFetch<{ project: ProjectSummary; members: ProjectMember[]; stats: ProjectStats }>(`/api/projects/${projectId}`),
      apiFetch<{ sprints: Sprint[] }>(`/api/projects/${projectId}/sprints`),
      apiFetch<{ modules: ProjectModule[] }>(`/api/projects/${projectId}/modules`),
      apiFetch<{ labels: ProjectLabel[] }>(`/api/projects/${projectId}/labels`),
    ]);
    setProjectDetail(pRes.project);
    setProjectStats(pRes.stats);
    setMembers(pRes.members);
    setSprints(sRes.sprints);
    setModules(mRes.modules);
    setLabels(lRes.labels);
  }, []);

  const buildListParams = useCallback(
    (currentTab: ProjectTab) => {
      const params = new URLSearchParams();
      if (currentTab === "stories") params.set("kind", "story");
      else if (currentTab === "tasks") params.set("kind", "task");
      else if (currentTab === "bugs") params.set("kind", "bug");

      if (currentTab !== "kanban") {
        if (statusFilter) params.set("status", statusFilter);
        if (priorityFilter) params.set("priority", priorityFilter);
        if (moduleFilter) params.set("module_id", moduleFilter);
        if (labelFilter) params.set("label_id", labelFilter);
        if (assigneeFilter) params.set("assignee_id", assigneeFilter);
        if (reporterFilter) params.set("reporter_id", reporterFilter);
        if (searchQ.trim()) params.set("q", searchQ.trim());
      }
      if (sprintFilter) params.set("sprint_id", sprintFilter);
      return params;
    },
    [statusFilter, priorityFilter, sprintFilter, moduleFilter, labelFilter, assigneeFilter, reporterFilter, searchQ],
  );

  const itemsAbortRef = React.useRef<AbortController | null>(null);

  const loadProjectItems = useCallback(
    async (projectId: string, currentTab: ProjectTab, options?: { silent?: boolean }) => {
      if (currentTab === "sprints" || currentTab === "tests") {
        itemsAbortRef.current?.abort();
        itemsAbortRef.current = null;
        itemsReqIdRef.current += 1;
        setItemsLoading(false);
        return;
      }
      itemsAbortRef.current?.abort();
      const ac = new AbortController();
      itemsAbortRef.current = ac;
      const reqId = ++itemsReqIdRef.current;

      const params = buildListParams(currentTab);
      params.set("limit", "200");
      const url = `/api/projects/${projectId}/items?${params.toString()}`;

      // SWR: render cached items immediately on tab/filter switch while revalidating silently
      const cached = !options?.silent ? getCachedApi<{ items: WorkItem[] }>(url) : null;
      if (cached) {
        setItems(cached.items);
        setSelectedIds([]);
        setLastClickedIdx(null);
        setItemsLoading(false);
      } else if (!options?.silent) {
        setItemsLoading(true);
      }

      try {
        const res = await apiFetch<{ items: WorkItem[] }>(url, { signal: ac.signal, cache: true });
        if (reqId !== itemsReqIdRef.current) return;
        setItems(res.items);
        setSelectedIds([]);
        setLastClickedIdx(null);
      } catch (err: any) {
        if (err?.name === "AbortError" || reqId !== itemsReqIdRef.current) return;
        throw err;
      } finally {
        if (reqId === itemsReqIdRef.current) {
          if (itemsAbortRef.current === ac) itemsAbortRef.current = null;
          setItemsLoading(false);
        }
      }
    },
    [buildListParams],
  );

  async function handleExportCsv() {
    if (page.type !== "project") return;
    setGlobalError("");
    const params = buildListParams(tab);
    const url = `/api/projects/${page.projectId}/items/export.csv?${params.toString()}`;
    try {
      const resp = await fetch(url, { credentials: "same-origin" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const blob = await resp.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objUrl;
      const projKey = projectDetail?.key ?? "items";
      a.download = `${projKey}-${tab}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(objUrl);
    } catch (err: any) {
      setGlobalError(err?.message ?? "Export failed");
    }
  }

  function toggleRowSelection(id: string, idx: number, shiftKey: boolean) {
    setSelectedIds((prev) => {
      const set = new Set(prev);
      if (shiftKey && lastClickedIdx !== null && lastClickedIdx !== idx) {
        const start = Math.min(lastClickedIdx, idx);
        const end = Math.max(lastClickedIdx, idx);
        const shouldSelect = !set.has(id);
        for (let i = start; i <= end; i++) {
          const rowId = items[i]?.id;
          if (!rowId) continue;
          if (shouldSelect) set.add(rowId);
          else set.delete(rowId);
        }
      } else if (set.has(id)) {
        set.delete(id);
      } else {
        set.add(id);
      }
      return Array.from(set);
    });
    setLastClickedIdx(idx);
  }

  async function applyBatchUpdate() {
    if (page.type !== "project" || selectedIds.length === 0) return;
    const payload: Record<string, unknown> = { item_ids: selectedIds };
    if (batchStatus) payload.status = batchStatus;
    if (batchAssignee) payload.assignee_id = batchAssignee === "__unassigned" ? null : batchAssignee;
    if (batchPriority) payload.priority = batchPriority;
    if (batchModule) payload.module_id = batchModule === "__none" ? null : batchModule;
    if (batchAddLabel) payload.add_label_ids = [batchAddLabel];
    if (batchRemoveLabel) payload.remove_label_ids = [batchRemoveLabel];
    if (batchAddSprint) payload.add_sprint_id = batchAddSprint;

    if (Object.keys(payload).length <= 1) {
      showToast(t(lang, "batchSkipSelect"));
      return;
    }

    setBatchBusy(true);
    setGlobalError("");
    try {
      const res = await apiFetch<{ updated_count: number; skipped: Array<{ id: string; seq: number; reason: string }> }>(
        `/api/projects/${page.projectId}/items/batch`,
        { method: "POST", body: payload },
      );
      const parts = [`${t(lang, "batchUpdatedToast")} ${res.updated_count} ${t(lang, "batchSelectedSuffix")}`];
      if (res.skipped.length > 0) {
        parts.push(`${res.skipped.length} ${t(lang, "batchSkippedToast")}`);
      }
      showToast(parts.join(" · "));
      setBatchStatus("");
      setBatchAssignee("");
      setBatchPriority("");
      setBatchModule("");
      setBatchAddLabel("");
      setBatchRemoveLabel("");
      setBatchAddSprint("");
      setSelectedIds([]);
      setLastClickedIdx(null);
      await refreshCurrent();
    } catch (err: any) {
      setGlobalError(err?.message ?? "Batch update failed");
    } finally {
      setBatchBusy(false);
    }
  }

  // Load data when logged in / navigation changes
  useEffect(() => {
    if (!me) return;
    setGlobalError("");
    if (page.type === "dashboard") {
      void loadDashboard().catch((e) => setGlobalError(e.message));
    } else if (page.type === "project") {
      void Promise.all([loadProjects(), loadProjectContext(page.projectId)]).catch((e) => setGlobalError(e.message));
    } else {
      void loadProjects().catch((e) => setGlobalError(e.message));
    }
  }, [me, page, loadDashboard, loadProjects, loadProjectContext]);

  useEffect(() => {
    if (!me || page.type !== "project") return;
    void loadProjectItems(page.projectId, tab).catch((e) => setGlobalError(e.message));
  }, [me, page, tab, loadProjectItems]);

  // If tests module is disabled in project settings while viewing the Tests tab, switch back to Sprints.
  useEffect(() => {
    if (
      page.type === "project" &&
      projectDetail &&
      projectDetail.id === page.projectId &&
      projectDetail.tests_enabled !== undefined &&
      !projectDetail.tests_enabled &&
      tab === "tests"
    ) {
      setTab("sprints");
    }
  }, [page, projectDetail, tab]);

  // Deep link support (?project=...&item=...) from webhook cards
  useEffect(() => {
    if (!me) return;
    const params = new URLSearchParams(window.location.search);
    const pId = params.get("project");
    const iId = params.get("item");
    if (!pId || !iId) return;
    window.history.replaceState({}, "", window.location.pathname);
    void (async () => {
      try {
        await loadProjectContext(pId);
        setPage({ type: "project", projectId: pId });
        setActiveItemId(iId);
      } catch (e: any) {
        setGlobalError(e?.message ?? "Load failed");
      }
    })();
  }, [me, loadProjectContext]);

  // ponytail: lightweight focus + 60s visible-tab polling for unread notification count (sufficient for <=50-user teams without WebSockets)
  useEffect(() => {
    if (!me) return;
    void refreshUnreadCount();
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshUnreadCount();
    };
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshUnreadCount();
    }, 60_000);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [me, refreshUnreadCount]);

  async function refreshCurrent() {
    if (!me) return;
    if (page.type === "dashboard") {
      await loadDashboard();
    } else if (page.type === "project") {
      setStatsRefreshKey((k) => k + 1);
      await Promise.all([
        loadDashboard(),
        loadProjectContext(page.projectId),
        loadProjectItems(page.projectId, tab, { silent: true }),
      ]);
    }
  }

  async function quickVerifyClose(it: WorkItem) {
    setGlobalError("");
    try {
      await apiFetch(`/api/items/${it.id}`, { method: "PATCH", body: { status: "closed" } });
      showToast(t(lang, "bugVerifiedToast"));
      await refreshCurrent();
    } catch (err: any) {
      setGlobalError(err?.message ?? "Update failed");
    }
  }

  async function submitAuth(e: React.FormEvent) {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError("");
    try {
      const endpoint = authMode === "register" ? "/api/auth/register" : "/api/auth/login";
      const res = await apiFetch<{ user: User }>(endpoint, {
        method: "POST",
        body:
          authMode === "register"
            ? { username: authUser, password: authPass, display_name: authName }
            : { username: authUser, password: authPass },
      });
      setMe(res.user);
      setStatus((prev) => (prev ? { ...prev, initialized: true } : prev));
      setAuthPass("");
    } catch (err: any) {
      setAuthError(err?.message ?? "Authentication failed");
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleLogout() {
    itemsAbortRef.current?.abort();
    itemsAbortRef.current = null;
    itemsReqIdRef.current += 1;
    invalidateApiCache();
    await apiFetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    invalidateApiCache();
    setMe(null);
    setPage({ type: "dashboard" });
    setActiveItemId(null);
  }

  async function submitNewProject(e: React.FormEvent) {
    e.preventDefault();
    setGlobalError("");
    try {
      const res = await apiFetch<{ project: ProjectSummary }>("/api/projects", {
        method: "POST",
        body: { key: newProjKey.trim().toUpperCase(), name: newProjName.trim(), description: newProjDesc.trim() },
      });
      setNewProjKey("");
      setNewProjName("");
      setNewProjDesc("");
      setShowNewProject(false);
      await loadProjects();
      setPage({ type: "project", projectId: res.project.id });
      setTab("sprints");
    } catch (err: any) {
      setGlobalError(err?.message ?? "Create failed");
    }
  }

  async function submitPasswordChange(e: React.FormEvent) {
    e.preventDefault();
    setGlobalError("");
    try {
      await apiFetch("/api/auth/password", {
        method: "POST",
        body: { old_password: oldPw, new_password: newPw },
      });
      setOldPw("");
      setNewPw("");
      setShowChangePassword(false);
      showToast(t(lang, "passwordChanged"));
    } catch (err: any) {
      setGlobalError(err?.message ?? "Failed");
    }
  }

  function openProfileModal() {
    if (!me) return;
    setProfName(me.display_name || "");
    setProfEmail(me.email || "");
    setProfPhone(me.phone || "");
    setProfImId(me.im_user_id || "");
    setGlobalError("");
    setShowProfileModal(true);
  }

  async function submitProfileUpdate(e: React.FormEvent) {
    e.preventDefault();
    setGlobalError("");
    try {
      const res = await apiFetch<{ user: User }>("/api/auth/me", {
        method: "PATCH",
        body: {
          display_name: profName,
          email: profEmail,
          phone: profPhone,
          im_user_id: profImId,
        },
      });
      setMe(res.user);
      setShowProfileModal(false);
      showToast(t(lang, "profileSaved"));
    } catch (err: any) {
      setGlobalError(err?.message ?? "Failed");
    }
  }

  async function openItemFromAnywhere(it: WorkItem) {
    if (page.type !== "project" || page.projectId !== it.project_id) {
      await loadProjectContext(it.project_id);
    }
    setActiveItemId(it.id);
  }

  async function openNotificationTarget(n: NotificationItem) {
    setGlobalError("");
    try {
      if (page.type !== "project" || page.projectId !== n.project_id) {
        await loadProjectContext(n.project_id);
        setPage({ type: "project", projectId: n.project_id });
      }
      setActiveItemId(n.item_id);
    } catch (err: any) {
      setGlobalError(err?.message ?? "Load failed");
    }
  }

  if (booting) {
    return <div className="auth-wrap muted">Loading Litelane...</div>;
  }

  if (!me) {
    const isInit = status && !status.initialized;
    const canSignup = isInit || status?.signup === "open";
    return (
      <div className="auth-wrap">
        <div className="auth-utils">
          <button type="button" className="btn btn-xs" onClick={toggleLang}>{lang === "zh" ? "EN" : "中文"}</button>
          <button type="button" className="btn btn-xs" onClick={toggleTheme}>
            {theme === "light" ? t(lang, "themeDark") : t(lang, "themeLight")}
          </button>
        </div>

        <div className="auth-split">
          <div className="auth-hero">
            <div className="brand" style={{ fontSize: 18 }}>
              <span className="brand-dot">L</span>
              <span>Litelane</span>
              {status && <span className="badge badge-muted">{status.storage_backend.toUpperCase()}</span>}
            </div>
            <h1 className="auth-hero-title">
              {lang === "zh" ? "面向研发团队的轻量级项目管理工作台" : "Lightweight Project Management for Engineering Teams"}
            </h1>
            <p className="auth-hero-sub">
              {isInit ? t(lang, "initAdminHint") : t(lang, "appTagline")}
            </p>
            <div className="auth-highlights">
              <div className="auth-highlight-item">
                <span className="auth-highlight-dot">1</span>
                <span>{lang === "zh" ? "需求 · 迭代 · 看板 · 测试全流程研发闭环" : "Stories, Sprints, Kanban & Test Runs end to end"}</span>
              </div>
              <div className="auth-highlight-item">
                <span className="auth-highlight-dot">2</span>
                <span>{lang === "zh" ? "R2 / 外部 S3 / DO Blobs 三存储动态切换" : "Dynamic R2 / S3 / DO Blobs storage backends"}</span>
              </div>
              <div className="auth-highlight-item">
                <span className="auth-highlight-dot">3</span>
                <span>{lang === "zh" ? "内置 MCP 接口与中英亮暗双主题" : "Built-in MCP endpoint with bilingual dual themes"}</span>
              </div>
            </div>
          </div>

          <div className="auth-card">
            {isInit ? (
              <>
                <h2 className="auth-title">{t(lang, "initAdminTitle")}</h2>
                <p className="auth-sub">{t(lang, "initAdminHint")}</p>
              </>
            ) : canSignup ? (
              <div className="auth-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={authMode === "login"}
                  className={`auth-tab ${authMode === "login" ? "active" : ""}`}
                  onClick={() => {
                    setAuthError("");
                    setAuthMode("login");
                  }}
                >
                  {t(lang, "signIn")}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={authMode === "register"}
                  className={`auth-tab ${authMode === "register" ? "active" : ""}`}
                  onClick={() => {
                    setAuthError("");
                    setAuthMode("register");
                  }}
                >
                  {t(lang, "signUp")}
                </button>
              </div>
            ) : (
              <h2 className="auth-title" style={{ marginBottom: 16 }}>{t(lang, "signIn")}</h2>
            )}

            {authError && <div className="error-banner" role="alert">{authError}</div>}

            <form onSubmit={submitAuth}>
              <div className="field">
                <label>{t(lang, "username")}</label>
                <input className="input" value={authUser} onChange={(e) => setAuthUser(e.target.value)} required autoFocus />
              </div>
              {(isInit || authMode === "register") && (
                <div className="field">
                  <label>{t(lang, "displayName")}</label>
                  <input className="input" value={authName} onChange={(e) => setAuthName(e.target.value)} />
                </div>
              )}
              <div className="field">
                <label>{t(lang, "password")}</label>
                <input
                  className="input"
                  type="password"
                  value={authPass}
                  onChange={(e) => setAuthPass(e.target.value)}
                  required
                  minLength={6}
                />
              </div>
              <button type="submit" className="btn btn-primary" style={{ width: "100%", marginTop: 6 }} disabled={authBusy}>
                {isInit ? t(lang, "createAdmin") : authMode === "register" ? t(lang, "signUp") : t(lang, "signIn")}
              </button>
            </form>

            {!isInit && canSignup && (
              <div style={{ marginTop: 14, textAlign: "center" }}>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    setAuthError("");
                    setAuthMode((m) => (m === "login" ? "register" : "login"));
                  }}
                >
                  {authMode === "login" ? t(lang, "switchToRegister") : t(lang, "switchToLogin")}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  const canCreateProject = me.role === "admin" || me.role === "project_admin";
  const currentProject = page.type === "project" ? projectDetail : null;
  const canEditProject = currentProject ? currentProject.my_role !== "viewer" || me.role === "admin" : false;
  const testsEnabled = currentProject
    ? currentProject.tests_enabled === undefined
      ? true
      : Boolean(currentProject.tests_enabled)
    : false;
  const canOwnerProject = currentProject ? currentProject.my_role === "owner" || me.role === "admin" : false;
  const listKind: ItemKind | null = tab === "stories" ? "story" : tab === "tasks" ? "task" : tab === "bugs" ? "bug" : null;
  const storageTip = status
    ? `${t(lang, "storageMode")}\n${t(
        lang,
        status.storage_backend === "r2"
          ? "storageR2"
          : status.storage_backend === "s3"
            ? "storageS3"
            : "storageDo",
      )}`
    : "";
  const langThemeControls = (
    <>
      <button type="button" className="btn btn-sm" onClick={toggleLang}>{lang === "zh" ? "EN" : "中文"}</button>
      <button type="button" className="btn btn-sm" onClick={toggleTheme}>
        {theme === "light" ? t(lang, "themeDark") : t(lang, "themeLight")}
      </button>
    </>
  );

  return (
    <div className="shell">
      {/* Sidebar */}
      <aside className="sidebar">
        <div className="sidebar-head">
          <div className="brand">
            <span className="brand-dot">L</span>
            <span>Litelane</span>
          </div>
          {status && (
            me.role === "admin" ? (
              <button
                type="button"
                className="badge badge-muted tooltip-end"
                style={{ border: "none", cursor: "pointer" }}
                data-tooltip={`${storageTip}\n${lang === "zh" ? "点击管理存储与迁移" : "Click to manage storage & migration"}`}
                aria-label={`${storageTip.replace("\n", lang === "zh" ? "：" : ": ")} (${t(lang, "storageAdmin")})`}
                onClick={() => {
                  setPage({ type: "settings" });
                  setSettingsTab("storage");
                }}
              >
                {status.storage_backend.toUpperCase()}
              </button>
            ) : (
              <span
                className="badge badge-muted tooltip-end"
                data-tooltip={storageTip}
                aria-label={storageTip.replace("\n", lang === "zh" ? "：" : ": ")}
                role="note"
                tabIndex={0}
              >
                {status.storage_backend.toUpperCase()}
              </span>
            )
          )}
        </div>

        <button
          type="button"
          className={`nav-item ${page.type === "dashboard" ? "active" : ""}`}
          aria-current={page.type === "dashboard" ? "page" : undefined}
          onClick={() => setPage({ type: "dashboard" })}
        >
          <span className="nav-item-label">
            <svg className="nav-ico nav-ico-primary" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="3" width="7" height="7" rx="1.5" />
              <rect x="14" y="3" width="7" height="7" rx="1.5" />
              <rect x="3" y="14" width="7" height="7" rx="1.5" />
              <rect x="14" y="14" width="7" height="7" rx="1.5" />
            </svg>
            <span>{t(lang, "dashboard")}</span>
          </span>
          <span className="nav-item-tail">
            {(dashboard?.counts.pending_verify_bugs ?? 0) > 0 && (
              <span className="nav-badge-warn" title={t(lang, "myPendingVerifyBugs")}>
                {dashboard!.counts.pending_verify_bugs}
              </span>
            )}
            {NAV_CHEVRON}
          </span>
        </button>

        <div className="nav-section">
          <span>{t(lang, "projects")}</span>
          {canCreateProject && <button className="btn btn-xs" onClick={() => setShowNewProject(true)}>+</button>}
        </div>

        <div className="sidebar-projects">
        {projects.map((p) => (
          <button
            key={p.id}
            className={`nav-item ${page.type === "project" && page.projectId === p.id ? "active" : ""}`}
            aria-current={page.type === "project" && page.projectId === p.id ? "page" : undefined}
            onClick={() => {
              if (page.type !== "project" || page.projectId !== p.id) {
                itemsReqIdRef.current += 1;
                setItems([]);
                setItemsLoading(false);
                setLastClickedIdx(null);
              }
              setPage({ type: "project", projectId: p.id });
              setTab("sprints");
              setSprintFilter("");
              setModuleFilter("");
              setLabelFilter("");
              setStatusFilter("open");
              setPriorityFilter("");
              setAssigneeFilter("");
              setReporterFilter("");
              setSearchQ("");
              setSelectedIds([]);
            }}
          >
            <span className="nav-item-label">
              <span className="nav-proj-dot" aria-hidden="true" />
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.name}</span>
            </span>
            <span className="nav-item-tail">
              <span className="nav-key">{p.key}</span>
              {NAV_CHEVRON}
            </span>
          </button>
        ))}
        </div>

        <div className="sidebar-foot">
          <div className="sidebar-nav-group">
            <button
              type="button"
              className={`nav-item ${page.type === "trash" ? "active" : ""}`}
              aria-current={page.type === "trash" ? "page" : undefined}
              onClick={() => setPage({ type: "trash" })}
            >
              <span className="nav-item-label">
                <svg className="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M3 6h18" />
                  <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
                  <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                </svg>
                <span>{t(lang, "trash")}</span>
              </span>
              {NAV_CHEVRON}
            </button>
            {me.role === "admin" && (
              <button
                type="button"
                className={`nav-item ${page.type === "settings" ? "active" : ""}`}
                aria-current={page.type === "settings" ? "page" : undefined}
                onClick={() => setPage({ type: "settings" })}
              >
                <span className="nav-item-label">
                  <svg className="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <circle cx="12" cy="12" r="3" />
                    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.09a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                  </svg>
                  <span>{t(lang, "systemSettings")}</span>
                </span>
                {NAV_CHEVRON}
              </button>
            )}
          </div>
          <div className="sidebar-user-block">
            <div className="sidebar-user">
              <span style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {me.display_name || me.username}
              </span>
              <span className="badge badge-muted">{tDynamic(lang, "role", me.role)}</span>
            </div>
            <div className="sidebar-controls">
              <button className="btn btn-xs" onClick={openProfileModal}>{t(lang, "profile")}</button>
              <button className="btn btn-xs" onClick={() => setShowChangePassword(true)}>{t(lang, "changePassword")}</button>
              <button className="btn btn-xs btn-danger" onClick={handleLogout}>{t(lang, "signOut")}</button>
            </div>
          </div>
        </div>
      </aside>

      {/* Main workspace */}
      <main className="main">
        {page.type === "dashboard" && (
          <>
            <div className="topbar">
              <div className="topbar-title">
                <h1>{t(lang, "dashboard")}</h1>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                {langThemeControls}
                <NotificationBell
                  lang={lang}
                  unreadCount={unreadNotifs}
                  onUnreadCountChange={setUnreadNotifs}
                  onOpenNotification={(n) => void openNotificationTarget(n)}
                />
                {canCreateProject && (
                  <button className="btn btn-primary btn-sm" onClick={() => setShowNewProject(true)}>
                    + {t(lang, "newProject")}
                  </button>
                )}
              </div>
            </div>
            <div className="content">
              {globalError && <div className="error-banner">{globalError}</div>}

              {dashboard && (
                <div className="stat-grid">
                  <div
                    className={`stat-card stat-compact ${activeStatCard === "story" ? "stat-active" : ""}`}
                    style={{ cursor: "pointer" }}
                    onClick={() => {
                      setActiveStatCard("story");
                      setAssignedKindTab("story");
                      document.getElementById("assigned-to-me-panel")?.scrollIntoView({ behavior: "smooth" });
                    }}
                  >
                    <div className="stat-label">{t(lang, "myOpenStories")}</div>
                    <div className="stat-value" style={{ color: "var(--purple)" }}>{dashboard.counts.open_stories}</div>
                  </div>
                  <div
                    className={`stat-card stat-compact ${activeStatCard === "task" ? "stat-active" : ""}`}
                    style={{ cursor: "pointer" }}
                    onClick={() => {
                      setActiveStatCard("task");
                      setAssignedKindTab("task");
                      document.getElementById("assigned-to-me-panel")?.scrollIntoView({ behavior: "smooth" });
                    }}
                  >
                    <div className="stat-label">{t(lang, "myOpenTasks")}</div>
                    <div className="stat-value" style={{ color: "var(--primary)" }}>{dashboard.counts.open_tasks}</div>
                  </div>
                  <div
                    className={`stat-card stat-compact ${activeStatCard === "fix" ? "stat-active" : dashboard.counts.open_bugs > 0 ? "stat-danger" : ""}`}
                    style={{ cursor: "pointer" }}
                    onClick={() => {
                      setActiveStatCard("fix");
                      setAssignedKindTab("bug_fix");
                      document.getElementById("assigned-to-me-panel")?.scrollIntoView({ behavior: "smooth" });
                    }}
                  >
                    <div className="stat-label">{t(lang, "myOpenBugs")}</div>
                    <div className="stat-value" style={{ color: "var(--danger)" }}>{dashboard.counts.open_bugs}</div>
                  </div>
                  <div
                    className={`stat-card stat-compact ${activeStatCard === "verify" ? "stat-active" : dashboard.counts.pending_verify_bugs > 0 ? "stat-warn" : ""}`}
                    style={{ cursor: "pointer" }}
                    onClick={() => {
                      setActiveStatCard("verify");
                      setAssignedKindTab("bug_verify");
                      document.getElementById("assigned-to-me-panel")?.scrollIntoView({ behavior: "smooth" });
                    }}
                  >
                    <div className="stat-label">{t(lang, "myPendingVerifyBugs")}</div>
                    <div className="stat-value" style={{ color: "var(--warn)" }}>{dashboard.counts.pending_verify_bugs}</div>
                  </div>
                  <div
                    className={`stat-card stat-compact ${activeStatCard === "all" ? "stat-active" : ""}`}
                    style={{ cursor: "pointer" }}
                    onClick={() => {
                      setActiveStatCard("all");
                      setAssignedKindTab("all");
                      document.getElementById("assigned-to-me-panel")?.scrollIntoView({ behavior: "smooth" });
                    }}
                  >
                    <div className="stat-label">{t(lang, "myTotalOpen")}</div>
                    <div className="stat-value">{dashboard.counts.total_open}</div>
                  </div>
                </div>
              )}

              <div className="dashboard-split">
              <div className="dashboard-main-col">
              {/* Assigned to me */}
              {dashboard && (() => {
                const allAssigned = dashboard.assigned_to_me;
                const verifyBugs = dashboard.pending_verify_bugs;
                const assignedIds = new Set(allAssigned.map((x) => x.id));
                const mergedAssigned = [...allAssigned, ...verifyBugs.filter((x) => !assignedIds.has(x.id))];
                const fixBugs = allAssigned.filter(
                  (it) => it.kind === "bug" && (it.status === "active" || it.status === "in_progress"),
                );
                const filteredAssigned =
                  assignedKindTab === "all"
                    ? mergedAssigned
                    : assignedKindTab === "bug_fix"
                      ? fixBugs
                      : assignedKindTab === "bug_verify"
                        ? verifyBugs
                        : allAssigned.filter((it) => it.kind === assignedKindTab);
                const isVerifyTab = assignedKindTab === "bug_verify";
                const kindTabs: { key: AssignedKindTab; label: string; count: number }[] = [
                  { key: "all", label: t(lang, "all"), count: mergedAssigned.length },
                  { key: "story", label: t(lang, "stories"), count: allAssigned.filter((x) => x.kind === "story").length },
                  { key: "task", label: t(lang, "tasks"), count: allAssigned.filter((x) => x.kind === "task").length },
                  { key: "bug_fix", label: t(lang, "bugFixTab"), count: fixBugs.length },
                  { key: "bug_verify", label: t(lang, "bugVerifyTab"), count: verifyBugs.length },
                ];
                const statForTab: Record<AssignedKindTab, typeof activeStatCard> = {
                  all: "all",
                  story: "story",
                  task: "task",
                  bug_fix: "fix",
                  bug_verify: "verify",
                  bug: "fix",
                };
                return (
                  <div id="assigned-to-me-panel" className="panel">
                    <div className="panel-head" style={{ flexWrap: "wrap" }}>
                      <h2>{t(lang, "assignedToMe")} ({mergedAssigned.length})</h2>
                      <div className="pill-tabs">
                        {kindTabs.map((kt) => (
                          <button
                            key={kt.key}
                            type="button"
                            className={`pill-tab ${assignedKindTab === kt.key ? "active" : ""}`}
                            onClick={() => {
                              setAssignedKindTab(kt.key);
                              setActiveStatCard(statForTab[kt.key]);
                            }}
                          >
                            {kt.label} ({kt.count})
                          </button>
                        ))}
                      </div>
                    </div>
                    {filteredAssigned.length === 0 ? (
                      <div className="muted">{t(lang, "noItems")}</div>
                    ) : (
                      <div className="table-wrap">
                        <table className="table">
                          <thead>
                            <tr>
                              <th>#</th>
                              <th>{t(lang, "type")}</th>
                              <th>{t(lang, "title")}</th>
                              {isVerifyTab && <th>{t(lang, "resolution")}</th>}
                              <th>{t(lang, "priority")}</th>
                              <th>{t(lang, "status")}</th>
                              <th>{t(lang, "updatedAt")}</th>
                              {isVerifyTab && <th>{t(lang, "actions")}</th>}
                            </tr>
                          </thead>
                          <tbody>
                            {filteredAssigned.map((it) => (
                              <tr key={it.id} className="clickable" onClick={() => void openItemFromAnywhere(it)}>
                                <td className="item-code">{it.project_key}-{it.seq}</td>
                                <td><span className={`badge badge-${it.kind}`}>{tDynamic(lang, "kind", it.kind)}</span></td>
                                <td className="item-title-cell">{it.title}</td>
                                {isVerifyTab && (
                                  <td>
                                    <span className="badge badge-review">
                                      {tDynamic(lang, "resolution", it.resolution ?? "fixed")}
                                    </span>
                                  </td>
                                )}
                                <td><span className={`badge badge-${it.priority}`}>{it.priority.toUpperCase()}</span></td>
                                <td><span className={`badge ${statusBadgeClass(it.status)}`}>{tDynamic(lang, "status", it.status)}</span></td>
                                <td className="muted">{formatTime(it.updated_at, lang)}</td>
                                {isVerifyTab && (
                                  <td onClick={(e) => e.stopPropagation()} style={{ whiteSpace: "nowrap" }}>
                                    <div style={{ display: "flex", gap: 6 }}>
                                      <button className="btn btn-xs" onClick={() => void openItemFromAnywhere(it)}>
                                        {t(lang, "goVerify")}
                                      </button>
                                      {((it.assignee_id ?? it.reporter_id) === me.id ||
                                        me.role === "admin" ||
                                        projects.find((p) => p.id === it.project_id)?.my_role === "owner") &&
                                        (me.role === "admin" || projects.find((p) => p.id === it.project_id)?.my_role !== "viewer") && (
                                        <button className="btn btn-xs btn-primary" onClick={() => void quickVerifyClose(it)}>
                                          {t(lang, "verifyClose")}
                                        </button>
                                      )}
                                    </div>
                                  </td>
                                )}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Reported by me */}
              {dashboard && dashboard.reported_by_me.length > 0 && (() => {
                const allReported = dashboard.reported_by_me;
                const filteredReported =
                  reportedKindTab === "all" ? allReported : allReported.filter((it) => it.kind === reportedKindTab);
                const kindTabs: { key: "all" | ItemKind; label: string; count: number }[] = [
                  { key: "all", label: t(lang, "all"), count: allReported.length },
                  { key: "story", label: t(lang, "stories"), count: allReported.filter((x) => x.kind === "story").length },
                  { key: "task", label: t(lang, "tasks"), count: allReported.filter((x) => x.kind === "task").length },
                  { key: "bug", label: t(lang, "bugs"), count: allReported.filter((x) => x.kind === "bug").length },
                ];
                return (
                  <div className="panel">
                    <div className="panel-head" style={{ flexWrap: "wrap" }}>
                      <h2>{t(lang, "reportedByMe")} ({allReported.length})</h2>
                      <div className="pill-tabs">
                        {kindTabs.map((kt) => (
                          <button
                            key={kt.key}
                            type="button"
                            className={`pill-tab ${reportedKindTab === kt.key ? "active" : ""}`}
                            onClick={() => setReportedKindTab(kt.key)}
                          >
                            {kt.label} ({kt.count})
                          </button>
                        ))}
                      </div>
                    </div>
                    {filteredReported.length === 0 ? (
                      <div className="muted">{t(lang, "noItems")}</div>
                    ) : (
                      <div className="table-wrap">
                        <table className="table">
                          <thead>
                            <tr>
                              <th>#</th>
                              <th>{t(lang, "type")}</th>
                              <th>{t(lang, "title")}</th>
                              <th>{t(lang, "status")}</th>
                              <th>{t(lang, "assignee")}</th>
                              <th>{t(lang, "updatedAt")}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {filteredReported.map((it) => (
                              <tr key={it.id} className="clickable" onClick={() => void openItemFromAnywhere(it)}>
                                <td className="item-code">{it.project_key}-{it.seq}</td>
                                <td><span className={`badge badge-${it.kind}`}>{tDynamic(lang, "kind", it.kind)}</span></td>
                                <td className="item-title-cell">{it.title}</td>
                                <td><span className={`badge ${statusBadgeClass(it.status)}`}>{tDynamic(lang, "status", it.status)}</span></td>
                                <td>{it.assignee_name || it.assignee_username || <span className="muted">{t(lang, "unassigned")}</span>}</td>
                                <td className="muted">{formatTime(it.updated_at, lang)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })()}

              </div>
              <div className="dashboard-side-col">
              {/* Projects overview */}
              <div className="panel">
                <div className="panel-head">
                  <h2>{t(lang, "projects")} ({projects.length})</h2>
                </div>
                {projects.length === 0 ? (
                  <div className="empty-state">{canCreateProject ? t(lang, "noProjects") : t(lang, "noProjectsMember")}</div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {projects.map((p) => (
                      <div
                        key={p.id}
                        className="stat-card"
                        style={{ cursor: "pointer" }}
                        onClick={() => {
                          itemsReqIdRef.current += 1;
                          setItems([]);
                          setItemsLoading(false);
                          setSelectedIds([]);
                          setLastClickedIdx(null);
                          setPage({ type: "project", projectId: p.id });
                          setTab("sprints");
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                          <strong>{p.name}</strong>
                          <span className="nav-key">{p.key}</span>
                        </div>
                        <div className="muted" style={{ marginTop: 6, display: "flex", gap: 10, flexWrap: "wrap" }}>
                          <span>{t(lang, "kind_story")}: {p.open_stories ?? 0}</span>
                          <span>{t(lang, "kind_task")}: {p.open_tasks ?? 0}</span>
                          <span>{t(lang, "kind_bug")}: {p.open_bugs ?? 0}</span>
                        </div>
                        {p.active_sprint_name && (
                          <div className="muted" style={{ marginTop: 4 }}>{t(lang, "sprint")}: {p.active_sprint_name}</div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Recent activity */}
              {dashboard && dashboard.recent_activities.length > 0 && (
                <div className="panel">
                  <div className="panel-head">
                    <h2>{t(lang, "recentActivity")}</h2>
                  </div>
                  {dashboard.recent_activities.map((a) => (
                    <div key={a.id} className="activity-feed-item">
                      <div className="activity-feed-top">
                        <span className="activity-feed-actor">
                          <strong>{a.actor_name || a.actor_username}</strong>{" "}
                          {tDynamic(lang, "act", a.action)}
                        </span>
                        <span className="muted activity-feed-time">{formatTime(a.created_at, lang)}</span>
                      </div>
                      {a.item_seq && (
                        <div className="activity-feed-target">
                          <span className="item-code">{a.project_key}-{a.item_seq}</span>
                          <span className="activity-feed-title" title={a.item_title ?? undefined}>{a.item_title}</span>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
              </div>
              </div>
            </div>
          </>
        )}

        {page.type === "trash" && (
          <>
            <div className="topbar">
              <div className="topbar-title"><h1>{t(lang, "trash")}</h1></div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                {langThemeControls}
                <NotificationBell
                  lang={lang}
                  unreadCount={unreadNotifs}
                  onUnreadCountChange={setUnreadNotifs}
                  onOpenNotification={(n) => void openNotificationTarget(n)}
                />
              </div>
            </div>
            <TrashView
              lang={lang}
              isAdmin={me.role === "admin"}
              projects={projects}
              initialRetentionDays={status?.trash_retention_days ?? 30}
              onChanged={() => void loadProjects()}
              onRetentionChanged={(days) =>
                setStatus((prev) => (prev ? { ...prev, trash_retention_days: days } : prev))
              }
              onToast={showToast}
            />
          </>
        )}

        {page.type === "settings" && me.role === "admin" && (
          <>
            <div className="topbar">
              <div className="topbar-title"><h1>{t(lang, "systemSettings")}</h1></div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                {langThemeControls}
                <NotificationBell
                  lang={lang}
                  unreadCount={unreadNotifs}
                  onUnreadCountChange={setUnreadNotifs}
                  onOpenNotification={(n) => void openNotificationTarget(n)}
                />
              </div>
            </div>
            <nav className="seg-tabs-bar" aria-label={t(lang, "systemSettings")}>
              <div className="seg-tabs" role="tablist">
                {([
                  { key: "users", label: t(lang, "memberAdmin") },
                  { key: "storage", label: t(lang, "storageAdmin") },
                  { key: "webhooks", label: t(lang, "webhookAdmin") },
                ] as { key: SettingsTab; label: string }[]).map((tb) => (
                  <button
                    key={tb.key}
                    type="button"
                    role="tab"
                    aria-selected={settingsTab === tb.key}
                    className={`seg-tab ${settingsTab === tb.key ? "active" : ""}`}
                    onClick={() => setSettingsTab(tb.key)}
                  >
                    {SETTINGS_TAB_ICONS[tb.key]}
                    <span>{tb.label}</span>
                  </button>
                ))}
              </div>
            </nav>
            <div className="content">
              {settingsTab === "users" && <AdminUsersView lang={lang} me={me} onToast={showToast} />}
              {settingsTab === "storage" && (
                <AdminStorageView
                  lang={lang}
                  onToast={showToast}
                  onStorageChanged={() => {
                    void apiFetch<SystemStatus>("/api/status").then(setStatus).catch(() => {});
                  }}
                />
              )}
              {settingsTab === "webhooks" && <WebhookManager lang={lang} scope="global" onToast={showToast} />}
            </div>
          </>
        )}

        {page.type === "project" && currentProject && (
          <>
            <div className="topbar">
              <div className="topbar-title">
                <span className="nav-key">{currentProject.key}</span>
                <h1>{currentProject.name}</h1>
                {currentProject.status === "archived" && (
                  <span className="badge badge-muted">{t(lang, "archived")}</span>
                )}
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                {listKind && !(listKind === "bug" && bugViewMode === "stats") && (
                  <button
                    type="button"
                    className="topbar-cmd"
                    onClick={() => document.querySelector<HTMLInputElement>(".filter-search")?.focus()}
                  >
                    <span>{lang === "zh" ? "筛选 #ID 或标题..." : "Filter #ID or title..."}</span>
                    <span className="kbd-hint">⌘K</span>
                  </button>
                )}
                {langThemeControls}
                <NotificationBell
                  lang={lang}
                  unreadCount={unreadNotifs}
                  onUnreadCountChange={setUnreadNotifs}
                  onOpenNotification={(n) => void openNotificationTarget(n)}
                />
                {canOwnerProject && (
                  <button className="btn btn-sm" onClick={() => setShowProjectSettings(true)}>
                    {t(lang, "projectSettings")}
                  </button>
                )}
                {canEditProject && (
                  <button
                    className="btn btn-primary btn-sm"
                    onClick={() =>
                      setCreateModal({
                        kind: tab === "bugs" ? "bug" : tab === "tasks" ? "task" : "story",
                      })
                    }
                  >
                    + {tab === "bugs" ? t(lang, "newBug") : tab === "tasks" ? t(lang, "newTask") : tab === "stories" ? t(lang, "newStory") : t(lang, "newItem")}
                  </button>
                )}
              </div>
            </div>

            <nav className="seg-tabs-bar" aria-label={lang === "zh" ? "项目视图" : "Project views"}>
              <div className="seg-tabs" role="tablist">
                {([
                  "sprints",
                  "stories",
                  "tasks",
                  "bugs",
                  "kanban",
                  ...(testsEnabled ? (["tests"] as ProjectTab[]) : []),
                ] as ProjectTab[]).map((tb) => {
                  const badge =
                    tb === "sprints"
                      ? sprints.length
                      : tb === "stories"
                        ? projectStats?.open_stories
                        : tb === "tasks"
                          ? projectStats?.open_tasks
                          : tb === "bugs"
                            ? projectStats?.open_bugs
                            : tb === "tests"
                              ? projectStats?.test_cases_count
                              : undefined;
                  const isDangerBadge = tb === "bugs" && typeof badge === "number" && badge > 0;
                  return (
                    <button
                      key={tb}
                      type="button"
                      role="tab"
                      aria-selected={tab === tb}
                      className={`seg-tab ${tab === tb ? "active" : ""}`}
                      onClick={() => {
                        if (tb === tab) return;
                        itemsReqIdRef.current += 1;
                        const needsItems = tb !== "sprints" && tb !== "tests";
                        setTab(tb);
                        setReporterFilter("");
                        if (needsItems) {
                          setItems([]);
                          setSelectedIds([]);
                          setLastClickedIdx(null);
                          setItemsLoading(true);
                        } else {
                          setItemsLoading(false);
                        }
                        if (tb !== "kanban" && tb !== "sprints" && tb !== "tests") setStatusFilter("open");
                      }}
                    >
                      {PROJECT_TAB_ICONS[tb]}
                      <span>{t(lang, tb)}</span>
                      {badge !== undefined && (
                        <span className={`seg-tab-badge${isDangerBadge ? " seg-tab-badge-danger" : ""}`}>
                          {badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              {(() => {
                const activeSprint = sprints.find((s) => s.status === "active");
                if (!activeSprint) return null;
                let remainText = "";
                if (activeSprint.end_date) {
                  const [y, m, d] = activeSprint.end_date.split("-").map(Number);
                  if (y && m && d) {
                    const today = new Date();
                    const todayMs = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
                    const endMs = Date.UTC(y, m - 1, d);
                    const days = Math.round((endMs - todayMs) / 86_400_000);
                    remainText =
                      days > 0
                        ? lang === "zh"
                          ? ` · 剩余 ${days} 天`
                          : ` · ${days}d left`
                        : days === 0
                          ? lang === "zh"
                            ? " · 今日到期"
                            : " · Due today"
                          : lang === "zh"
                            ? ` · 逾期 ${Math.abs(days)} 天`
                            : ` · Overdue ${Math.abs(days)}d`;
                  }
                }
                return (
                  <div className="seg-tabs-meta">
                    <span className="seg-tabs-meta-dot" aria-hidden="true" />
                    <span>
                      {lang === "zh" ? "当前迭代：" : "Active sprint: "}
                      <strong>{activeSprint.name}</strong>
                      {remainText}
                    </span>
                  </div>
                );
              })()}
            </nav>

            <div className="content">
              {globalError && <div className="error-banner">{globalError}</div>}

              {tab === "sprints" && (
                <SprintsView
                  lang={lang}
                  projectId={currentProject.id}
                  sprints={sprints}
                  canEdit={canEditProject}
                  canOwner={canOwnerProject}
                  trashRetentionDays={status?.trash_retention_days ?? 30}
                  onRefresh={() => void refreshCurrent()}
                  onOpenBoard={(spId) => {
                    itemsReqIdRef.current += 1;
                    setItems([]);
                    setSelectedIds([]);
                    setLastClickedIdx(null);
                    setItemsLoading(true);
                    setSprintFilter(spId);
                    setTab("kanban");
                  }}
                  onToast={showToast}
                />
              )}

              {tab === "tests" && testsEnabled && (
                <TestsView
                  lang={lang}
                  projectId={currentProject.id}
                  members={members}
                  sprints={sprints}
                  modules={modules}
                  canEdit={canEditProject}
                  canOwner={canOwnerProject}
                  meId={me.id}
                  trashRetentionDays={status?.trash_retention_days ?? 30}
                  refreshKey={statsRefreshKey}
                  onFileBug={(prefill) =>
                    setCreateModal({
                      kind: "bug",
                      parent: prefill.parent,
                      title: prefill.title,
                      description: prefill.description,
                      moduleId: prefill.moduleId,
                      caseId: prefill.caseId,
                    })
                  }
                  onOpenItem={(id) => setActiveItemId(id)}
                  onToast={showToast}
                  onError={setGlobalError}
                />
              )}

              {tab === "kanban" && (
                <div className={`loading-container kanban-container ${itemsLoading ? "is-loading" : ""}`} aria-busy={itemsLoading}>
                  <KanbanView
                    lang={lang}
                    items={items}
                    sprints={sprints}
                    members={members}
                    sprintFilter={sprintFilter}
                    onSprintFilterChange={setSprintFilter}
                    canEdit={canEditProject}
                    onSelectItem={(id) => setActiveItemId(id)}
                    onMoved={() => void refreshCurrent()}
                    onError={setGlobalError}
                  />
                  {itemsLoading && items.length > 0 && (
                    <div className="loading-mask" role="status" aria-live="polite">
                      <span className="loading-spinner" />
                      <span>{t(lang, "loading")}</span>
                    </div>
                  )}
                </div>
              )}

              {listKind && (() => {
                const bugQuickTab =
                  listKind === "bug"
                    ? statusFilter === "resolved" && assigneeFilter === me.id && !reporterFilter
                      ? "verify"
                      : statusFilter === "open" && assigneeFilter === me.id && !reporterFilter
                        ? "assigned"
                        : statusFilter === "" && !assigneeFilter && reporterFilter === me.id
                          ? "reported"
                          : statusFilter === "open" && !assigneeFilter && !reporterFilter
                            ? "all"
                            : null
                    : null;

                return (
                <>
                  {listKind === "bug" && (
                    <div className="filter-bar" style={{ justifyContent: "space-between", marginBottom: 10 }}>
                      {bugViewMode === "list" ? (
                        <div className="pill-tabs">
                          <button
                            type="button"
                            className={`pill-tab ${bugQuickTab === "all" ? "active" : ""}`}
                            onClick={() => {
                              setStatusFilter("open");
                              setAssigneeFilter("");
                              setReporterFilter("");
                            }}
                          >
                            {t(lang, "all")}
                          </button>
                          <button
                            type="button"
                            className={`pill-tab ${bugQuickTab === "assigned" ? "active" : ""}`}
                            onClick={() => {
                              setStatusFilter("open");
                              setAssigneeFilter(me.id);
                              setReporterFilter("");
                            }}
                          >
                            {t(lang, "onlyAssignedToMe")}
                          </button>
                          <button
                            type="button"
                            className={`pill-tab ${bugQuickTab === "verify" ? "active" : ""}`}
                            onClick={() => {
                              setStatusFilter("resolved");
                              setAssigneeFilter(me.id);
                              setReporterFilter("");
                            }}
                          >
                            {t(lang, "pendingMyVerify")}
                          </button>
                          <button
                            type="button"
                            className={`pill-tab ${bugQuickTab === "reported" ? "active" : ""}`}
                            onClick={() => {
                              setStatusFilter("");
                              setAssigneeFilter("");
                              setReporterFilter(me.id);
                            }}
                          >
                            {t(lang, "onlyMyReported")}
                          </button>
                        </div>
                      ) : (
                        <Select
                          variant="inline"
                          clearable
                          value={sprintFilter}
                          onChange={setSprintFilter}
                          options={[
                            { value: "", label: t(lang, "allSprints") },
                            { value: "backlog", label: t(lang, "backlog") },
                            ...sprints.map((s) => ({
                              value: s.id,
                              label: s.name,
                              dot: s.status === "active" ? "var(--success)" : s.status === "planned" ? "var(--primary)" : "var(--muted)",
                              meta: tDynamic(lang, "sprint", s.status),
                            })),
                          ]}
                        />
                      )}
                      <div className="pill-tabs">
                        <button
                          type="button"
                          className={`pill-tab ${bugViewMode === "list" ? "active" : ""}`}
                          onClick={() => setBugViewMode("list")}
                        >
                          {t(lang, "viewList")}
                        </button>
                        <button
                          type="button"
                          className={`pill-tab ${bugViewMode === "stats" ? "active" : ""}`}
                          onClick={() => setBugViewMode("stats")}
                        >
                          {t(lang, "viewStats")}
                        </button>
                      </div>
                    </div>
                  )}

                  {!(listKind === "bug" && bugViewMode === "stats") && (
                    <div className="filter-bar">
                      <input
                        className="input filter-search"
                        value={searchQ}
                        onChange={(e) => setSearchQ(e.target.value)}
                        placeholder={t(lang, "searchPlaceholder")}
                      />
                      <Select
                        variant="inline"
                        clearable
                        defaultValue="open"
                        value={statusFilter}
                        onChange={setStatusFilter}
                        icon={
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <circle cx="12" cy="12" r="9" />
                            <circle cx="12" cy="12" r="3" />
                          </svg>
                        }
                        options={[
                          { value: "", label: t(lang, "allStatuses") },
                          { value: "open", label: t(lang, "status_open") },
                          { value: "closed_all", label: t(lang, "status_closed_all") },
                          ...STATUSES_BY_KIND[listKind].map((st) => ({
                            value: st,
                            label: tDynamic(lang, "status", st),
                            dot:
                              st === "done" || st === "closed" || st === "resolved"
                                ? "var(--success)"
                                : st === "in_progress"
                                  ? "var(--primary)"
                                  : st === "in_review"
                                    ? "var(--warn)"
                                    : "var(--muted)",
                          })),
                        ]}
                      />
                      <Select
                        variant="inline"
                        clearable
                        filterLabel={t(lang, "priority")}
                        value={priorityFilter}
                        onChange={setPriorityFilter}
                        icon={
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" />
                            <line x1="4" y1="22" x2="4" y2="15" />
                          </svg>
                        }
                        options={[
                          { value: "", label: t(lang, "allPriorities") },
                          ...(["p0", "p1", "p2", "p3"] as Priority[]).map((p) => ({
                            value: p,
                            label: tDynamic(lang, "priority", p),
                            dot: p === "p0" ? "var(--danger)" : p === "p1" ? "var(--warn)" : p === "p2" ? "var(--primary)" : "var(--muted)",
                          })),
                        ]}
                      />
                      <Select
                        variant="inline"
                        clearable
                        value={sprintFilter}
                        onChange={setSprintFilter}
                        searchPlaceholder={lang === "zh" ? "搜索迭代名称..." : "Search sprints..."}
                        icon={
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <circle cx="12" cy="12" r="9" />
                            <path d="M12 7v5l3 2" />
                          </svg>
                        }
                        options={[
                          { value: "", label: t(lang, "allSprints") },
                          { value: "backlog", label: t(lang, "backlog") },
                          ...sprints.map((s) => ({
                            value: s.id,
                            label: s.name,
                            dot: s.status === "active" ? "var(--success)" : s.status === "planned" ? "var(--primary)" : "var(--muted)",
                            meta: tDynamic(lang, "sprint", s.status),
                          })),
                        ]}
                      />
                      {modules.length > 0 && (
                        <Select
                          variant="inline"
                          clearable
                          value={moduleFilter}
                          onChange={setModuleFilter}
                          options={[
                            { value: "", label: t(lang, "allModules") },
                            { value: "none", label: t(lang, "noModule") },
                            ...modules.map((m) => ({ value: m.id, label: m.name })),
                          ]}
                        />
                      )}
                      {labels.length > 0 && (
                        <Select
                          variant="inline"
                          clearable
                          value={labelFilter}
                          onChange={setLabelFilter}
                          options={[
                            { value: "", label: t(lang, "allLabels") },
                            ...labels.map((l) => ({ value: l.id, label: l.name, dot: l.color })),
                          ]}
                        />
                      )}
                      <Select
                        variant="inline"
                        clearable
                        value={assigneeFilter}
                        onChange={setAssigneeFilter}
                        icon={
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <circle cx="12" cy="8" r="4" />
                            <path d="M4 20c0-3.8 3.6-6 8-6s8 2.2 8 6" />
                          </svg>
                        }
                        options={[
                          { value: "", label: t(lang, "allAssignees") },
                          { value: me.id, label: t(lang, "onlyAssignedToMe") },
                          { value: "unassigned", label: t(lang, "unassigned") },
                          ...members
                            .filter((m) => m.user_id !== me.id)
                            .map((m) => ({ value: m.user_id, label: m.display_name || m.username })),
                        ]}
                      />
                      <Select
                        variant="inline"
                        clearable
                        value={reporterFilter}
                        onChange={setReporterFilter}
                        icon={
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M12 20h9" />
                            <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
                          </svg>
                        }
                        options={[
                          { value: "", label: t(lang, "allReporters") },
                          { value: me.id, label: t(lang, "onlyMyReported") },
                          ...members
                            .filter((m) => m.user_id !== me.id)
                            .map((m) => ({ value: m.user_id, label: m.display_name || m.username })),
                        ]}
                      />
                      <div style={{ display: "flex", alignItems: "center", gap: 6, marginLeft: "auto" }}>
                        <button type="button" className="btn btn-sm" onClick={() => void handleExportCsv()}>
                          {t(lang, "exportCsv")}
                        </button>
                        {(listKind === "story" || listKind === "task") && (
                          <div className="pill-tabs">
                            <button
                              type="button"
                              className={`pill-tab ${listViewMode === "list" ? "active" : ""}`}
                              onClick={() => setListViewMode("list")}
                            >
                              {t(lang, "viewList")}
                            </button>
                            <button
                              type="button"
                              className={`pill-tab ${listViewMode === "gantt" ? "active" : ""}`}
                              onClick={() => setListViewMode("gantt")}
                            >
                              {t(lang, "viewGantt")}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {listKind === "bug" && bugViewMode === "stats" ? (
                    <BugStatsView
                      lang={lang}
                      projectId={currentProject.id}
                      sprintFilter={sprintFilter}
                      refreshKey={statsRefreshKey}
                      onFilterByAssignee={(uid) => {
                        if (assigneeFilter !== uid || reporterFilter !== "" || statusFilter !== "open") {
                          setItemsLoading(true);
                        }
                        setAssigneeFilter(uid);
                        setReporterFilter("");
                        setStatusFilter("open");
                        setBugViewMode("list");
                      }}
                      onFilterByReporter={(uid) => {
                        if (reporterFilter !== uid || assigneeFilter !== "" || statusFilter !== "") {
                          setItemsLoading(true);
                        }
                        setReporterFilter(uid);
                        setAssigneeFilter("");
                        setStatusFilter("");
                        setBugViewMode("list");
                      }}
                    />
                  ) : (listKind === "story" || listKind === "task") && listViewMode === "gantt" ? (
                    <div className={`loading-container ${itemsLoading ? "is-loading" : ""}`} aria-busy={itemsLoading}>
                      <GanttView
                        lang={lang}
                        items={items}
                        sprints={sprints}
                        sprintFilter={sprintFilter}
                        canEdit={canEditProject}
                        onSelectItem={(id) => setActiveItemId(id)}
                        onUpdated={() => void refreshCurrent()}
                        onError={setGlobalError}
                        onToast={showToast}
                      />
                      {itemsLoading && (
                        <div className="loading-mask" role="status" aria-live="polite">
                          <span className="loading-spinner" />
                          <span>{t(lang, "loading")}</span>
                        </div>
                      )}
                    </div>
                  ) : (
                  <div className={`loading-container ${itemsLoading ? "is-loading" : ""}`} aria-busy={itemsLoading}>
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          {canEditProject && (
                            <th style={{ width: 34, paddingRight: 4 }}>
                              <input
                                type="checkbox"
                                className="row-check"
                                ref={(el) => {
                                  if (el) el.indeterminate = selectedIds.length > 0 && selectedIds.length < items.length;
                                }}
                                checked={items.length > 0 && selectedIds.length === items.length}
                                onChange={(e) => {
                                  if (e.target.checked) setSelectedIds(items.map((it) => it.id));
                                  else setSelectedIds([]);
                                  setLastClickedIdx(null);
                                }}
                              />
                            </th>
                          )}
                          <th>#</th>
                          <th>{t(lang, "title")}</th>
                          <th>{t(lang, "status")}</th>
                          <th>{t(lang, "priority")}</th>
                          {listKind === "bug" && <th>{t(lang, "severity")}</th>}
                          <th>{t(lang, "assignee")}</th>
                          {listKind === "bug" && <th>{t(lang, "reporter")}</th>}
                          <th>{t(lang, "sprint")}</th>
                          <th>{t(lang, "updatedAt")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {items.length === 0 ? (
                          itemsLoading ? (
                            [0, 1, 2, 3].map((sk) => (
                              <tr key={`sk-${sk}`}>
                                <td colSpan={(listKind === "bug" ? 9 : 7) + (canEditProject ? 1 : 0)} style={{ padding: 0 }}>
                                  <div className="skeleton-row">
                                    <div className="skeleton-bar" style={{ width: 58 }} />
                                    <div className="skeleton-bar" style={{ width: `${38 + sk * 8}%` }} />
                                    <div className="skeleton-bar" style={{ width: 64, marginLeft: "auto" }} />
                                  </div>
                                </td>
                              </tr>
                            ))
                          ) : (
                          <tr>
                            <td colSpan={(listKind === "bug" ? 9 : 7) + (canEditProject ? 1 : 0)}>
                              <div className="empty-state">
                                <span>{t(lang, "noItems")}</span>
                                {(searchQ || statusFilter !== "open" || priorityFilter || sprintFilter || moduleFilter || labelFilter || assigneeFilter || reporterFilter) && (
                                  <button
                                    type="button"
                                    className="btn btn-xs"
                                    onClick={() => {
                                      setSearchQ("");
                                      setStatusFilter("open");
                                      setPriorityFilter("");
                                      setSprintFilter("");
                                      setModuleFilter("");
                                      setLabelFilter("");
                                      setAssigneeFilter("");
                                      setReporterFilter("");
                                    }}
                                  >
                                    {lang === "zh" ? "重置筛选条件" : "Reset filters"}
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                          )
                        ) : (
                          items.map((it, idx) => {
                            const isSelected = selectedIds.includes(it.id);
                            return (
                            <tr
                              key={it.id}
                              className={`clickable ${isSelected ? "row-selected" : ""}`}
                              onClick={() => setActiveItemId(it.id)}
                            >
                              {canEditProject && (
                                <td
                                  style={{ width: 34, paddingRight: 4 }}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleRowSelection(it.id, idx, e.shiftKey);
                                  }}
                                >
                                  <input
                                    type="checkbox"
                                    className="row-check"
                                    checked={isSelected}
                                    onChange={() => {}}
                                  />
                                </td>
                              )}
                              <td className="item-code">{it.project_key}-{it.seq}</td>
                              <td className="item-title-cell">
                                <div>
                                  {it.title}
                                  {it.child_count > 0 && <span className="muted"> ({it.child_count})</span>}
                                  {it.attachment_count > 0 && <span className="muted"> 📎{it.attachment_count}</span>}
                                  {it.comment_count > 0 && <span className="muted"> 💬{it.comment_count}</span>}
                                </div>
                                {(it.module_name || (it.labels && it.labels.length > 0)) && (
                                  <div className="sprint-chips" style={{ marginTop: 4 }}>
                                    {it.module_name && <span className="module-chip">{it.module_name}</span>}
                                    {it.labels?.map((lbl) => (
                                      <span key={lbl.id} className="label-chip" style={labelChipStyle(lbl.color)}>
                                        {lbl.name}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </td>
                              <td>
                                <span className={`badge ${statusBadgeClass(it.status)}`}>{tDynamic(lang, "status", it.status)}</span>
                                {listKind === "bug" && it.status === "resolved" && it.resolution && (
                                  <span className="muted" style={{ marginLeft: 5 }}>
                                    {tDynamic(lang, "resolution", it.resolution)}
                                  </span>
                                )}
                              </td>
                              <td><span className={`badge badge-${it.priority}`}>{it.priority.toUpperCase()}</span></td>
                              {listKind === "bug" && (
                                <td className="muted">{tDynamic(lang, "severity", it.severity)}</td>
                              )}
                              <td>{it.assignee_name || it.assignee_username || <span className="muted">{t(lang, "unassigned")}</span>}</td>
                              {listKind === "bug" && (
                                <td className="muted">{it.reporter_name || it.reporter_username}</td>
                              )}
                              <td>
                                {it.sprints && it.sprints.length > 0 ? (
                                  <div className="sprint-chips">
                                    {it.sprints.map((sp) => (
                                      <span
                                        key={sp.id}
                                        className={`sprint-chip ${sp.status === "closed" ? "closed" : ""}`}
                                      >
                                        {sp.name}
                                      </span>
                                    ))}
                                  </div>
                                ) : (
                                  <span className="muted">{t(lang, "backlog")}</span>
                                )}
                              </td>
                              <td className="muted">{formatTime(it.updated_at, lang)}</td>
                            </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                  {itemsLoading && items.length > 0 && (
                    <div className="loading-mask" role="status" aria-live="polite">
                      <span className="loading-spinner" />
                      <span>{t(lang, "loading")}</span>
                    </div>
                  )}
                  </div>
                  )}

                  {canEditProject && selectedIds.length > 0 && !(listKind === "bug" && bugViewMode === "stats") && (
                    <div className="batch-bar">
                      <strong style={{ whiteSpace: "nowrap" }}>
                        {t(lang, "batchSelectedPrefix")} {selectedIds.length} {t(lang, "batchSelectedSuffix")}
                      </strong>
                      <Select
                        variant="inline"
                        size="sm"
                        value={batchStatus}
                        onChange={setBatchStatus}
                        options={[
                          { value: "", label: t(lang, "batchSetStatus") },
                          ...STATUSES_BY_KIND[listKind].map((st) => ({
                            value: st,
                            label: tDynamic(lang, "status", st),
                          })),
                        ]}
                      />
                      <Select
                        variant="inline"
                        size="sm"
                        value={batchAssignee}
                        onChange={setBatchAssignee}
                        options={[
                          { value: "", label: t(lang, "batchSetAssignee") },
                          { value: "__unassigned", label: t(lang, "unassigned") },
                          ...members.map((m) => ({ value: m.user_id, label: m.display_name || m.username })),
                        ]}
                      />
                      <Select
                        variant="inline"
                        size="sm"
                        value={batchPriority}
                        onChange={setBatchPriority}
                        options={[
                          { value: "", label: t(lang, "batchSetPriority") },
                          ...(["p0", "p1", "p2", "p3"] as Priority[]).map((p) => ({
                            value: p,
                            label: tDynamic(lang, "priority", p),
                            dot: p === "p0" ? "var(--danger)" : p === "p1" ? "var(--warn)" : p === "p2" ? "var(--primary)" : "var(--muted)",
                          })),
                        ]}
                      />
                      {modules.length > 0 && (
                        <Select
                          variant="inline"
                          size="sm"
                          value={batchModule}
                          onChange={setBatchModule}
                          options={[
                            { value: "", label: t(lang, "batchSetModule") },
                            { value: "__none", label: t(lang, "noModule") },
                            ...modules.map((m) => ({ value: m.id, label: m.name })),
                          ]}
                        />
                      )}
                      {labels.length > 0 && (
                        <>
                          <Select
                            variant="inline"
                            size="sm"
                            value={batchAddLabel}
                            onChange={setBatchAddLabel}
                            options={[
                              { value: "", label: t(lang, "batchAddLabel") },
                              ...labels.map((l) => ({ value: l.id, label: l.name, dot: l.color })),
                            ]}
                          />
                          <Select
                            variant="inline"
                            size="sm"
                            value={batchRemoveLabel}
                            onChange={setBatchRemoveLabel}
                            options={[
                              { value: "", label: t(lang, "batchRemoveLabel") },
                              ...labels.map((l) => ({ value: l.id, label: l.name, dot: l.color })),
                            ]}
                          />
                        </>
                      )}
                      {listKind !== "bug" && sprints.length > 0 && (
                        <Select
                          variant="inline"
                          size="sm"
                          value={batchAddSprint}
                          onChange={setBatchAddSprint}
                          options={[
                            { value: "", label: t(lang, "batchAddSprint") },
                            ...sprints.filter((s) => s.status !== "closed").map((s) => ({
                              value: s.id,
                              label: s.name,
                            })),
                          ]}
                        />
                      )}
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={batchBusy}
                        onClick={() => void applyBatchUpdate()}
                      >
                        {t(lang, "batchApply")}
                      </button>
                      {testsEnabled && (listKind === "story" || listKind === "task") && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            const picked = items
                              .filter((it) => selectedIds.includes(it.id) && (it.kind === "story" || it.kind === "task"))
                              .map((it) => ({
                                id: it.id,
                                project_key: it.project_key,
                                seq: it.seq,
                                kind: it.kind as "story" | "task",
                                title: it.title,
                                sprint_id: it.sprint_id,
                              }));
                            if (picked.length > 0) setSubmissionModalItems(picked);
                          }}
                        >
                          {t(lang, "newSubmission")}
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => {
                          setSelectedIds([]);
                          setLastClickedIdx(null);
                        }}
                      >
                        {t(lang, "batchClear")}
                      </button>
                    </div>
                  )}
                </>
                );
              })()}
            </div>
          </>
        )}
      </main>

      {/* Modals & Drawers */}
      {activeItemId && projectDetail && (
        <ItemDrawer
          lang={lang}
          itemId={activeItemId}
          me={me}
          projectRole={projectDetail.my_role}
          members={members}
          sprints={sprints}
          modules={modules}
          labels={labels}
          testsEnabled={testsEnabled}
          trashRetentionDays={status?.trash_retention_days ?? 30}
          onClose={() => setActiveItemId(null)}
          onChanged={() => void refreshCurrent()}
          onOpenItem={(id) => setActiveItemId(id)}
          onCreateChild={(kind, parent) => setCreateModal({ kind, parent })}
          onSubmitForTest={(subItem) => setSubmissionModalItems([subItem])}
          onLightbox={(src) => setLightboxSrc(src)}
          onToast={showToast}
        />
      )}

      {submissionModalItems && projectDetail && (
        <CreateSubmissionModal
          lang={lang}
          projectId={projectDetail.id}
          members={members}
          sprints={sprints}
          initialItems={submissionModalItems}
          onClose={() => setSubmissionModalItems(null)}
          onCreated={() => {
            setSubmissionModalItems(null);
            setSelectedIds([]);
            void refreshCurrent();
          }}
          onToast={showToast}
        />
      )}

      {createModal && projectDetail && (
        <CreateItemModal
          lang={lang}
          projectId={projectDetail.id}
          initialKind={createModal.kind}
          initialParent={createModal.parent}
          initialSprintId={sprintFilter && sprintFilter !== "backlog" ? sprintFilter : null}
          initialTitle={createModal.title}
          initialDescription={createModal.description}
          initialModuleId={createModal.moduleId}
          initialCaseId={createModal.caseId}
          members={members}
          sprints={sprints}
          modules={modules}
          labels={labels}
          onClose={() => setCreateModal(null)}
          onCreated={() => {
            setCreateModal(null);
            void refreshCurrent();
          }}
          onToast={showToast}
        />
      )}

      {showProjectSettings && currentProject && (
        <ProjectSettingsModal
          lang={lang}
          project={currentProject}
          members={members}
          modules={modules}
          labels={labels}
          trashRetentionDays={status?.trash_retention_days ?? 30}
          onClose={() => setShowProjectSettings(false)}
          onUpdated={() => void refreshCurrent()}
          onToast={showToast}
          onDeleted={() => {
            setShowProjectSettings(false);
            setActiveItemId(null);
            setCreateModal(null);
            setProjectDetail(null);
            setProjectStats(null);
            setMembers([]);
            setSprints([]);
            setModules([]);
            setLabels([]);
            setItems([]);
            setPage({ type: "dashboard" });
            showToast(t(lang, "projectDeleted"));
          }}
        />
      )}

      {showNewProject && canCreateProject && (
        <div className="modal-overlay" onClick={() => setShowNewProject(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h2>{t(lang, "newProject")}</h2>
              <button className="btn btn-ghost btn-sm" onClick={() => setShowNewProject(false)}>✕</button>
            </div>
            <form onSubmit={submitNewProject}>
              <div className="row-2">
                <div className="field">
                  <label>{t(lang, "projectName")} *</label>
                  <input className="input" value={newProjName} onChange={(e) => setNewProjName(e.target.value)} required autoFocus />
                </div>
                <div className="field">
                  <label>{t(lang, "projectKey")} *</label>
                  <input
                    className="input"
                    value={newProjKey}
                    onChange={(e) => setNewProjKey(e.target.value.toUpperCase())}
                    placeholder="APP"
                    maxLength={12}
                    required
                  />
                  <span className="field-hint">{t(lang, "projectKeyHint")}</span>
                </div>
              </div>
              <div className="field">
                <label>{t(lang, "description")}</label>
                <textarea className="textarea" value={newProjDesc} onChange={(e) => setNewProjDesc(e.target.value)} />
              </div>
              <div className="modal-foot">
                <button type="button" className="btn" onClick={() => setShowNewProject(false)}>{t(lang, "cancel")}</button>
                <button type="submit" className="btn btn-primary">{t(lang, "create")}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showProfileModal && (
        <div className="modal-overlay" onClick={() => setShowProfileModal(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h2>{t(lang, "profile")} (@{me.username})</h2>
              <button className="btn btn-ghost btn-sm" onClick={() => setShowProfileModal(false)}>✕</button>
            </div>
            {globalError && <div className="error-banner">{globalError}</div>}
            <form onSubmit={submitProfileUpdate}>
              <div className="row-2">
                <div className="field">
                  <label>{t(lang, "displayName")}</label>
                  <input className="input" value={profName} onChange={(e) => setProfName(e.target.value)} />
                </div>
                <div className="field">
                  <label>{t(lang, "email")}</label>
                  <input className="input" type="email" value={profEmail} onChange={(e) => setProfEmail(e.target.value)} />
                </div>
              </div>
              <div className="field">
                <label>{t(lang, "phone")}</label>
                <input className="input" value={profPhone} onChange={(e) => setProfPhone(e.target.value)} placeholder="13800138000" />
                <span className="field-hint">{t(lang, "phoneHint")}</span>
              </div>
              <div className="field">
                <label>{t(lang, "imUserId")}</label>
                <input className="input" value={profImId} onChange={(e) => setProfImId(e.target.value)} placeholder="ou_xxx / userid" />
                <span className="field-hint">{t(lang, "imUserIdHint")}</span>
              </div>
              <div className="modal-foot">
                <button type="button" className="btn" onClick={() => setShowProfileModal(false)}>{t(lang, "cancel")}</button>
                <button type="submit" className="btn btn-primary">{t(lang, "save")}</button>
              </div>
            </form>
            <ApiTokensPanel lang={lang} />
          </div>
        </div>
      )}

      {showChangePassword && (
        <div className="modal-overlay" onClick={() => setShowChangePassword(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h2>{t(lang, "changePassword")}</h2>
              <button className="btn btn-ghost btn-sm" onClick={() => setShowChangePassword(false)}>✕</button>
            </div>
            <form onSubmit={submitPasswordChange}>
              <div className="field">
                <label>{t(lang, "oldPassword")}</label>
                <input className="input" type="password" value={oldPw} onChange={(e) => setOldPw(e.target.value)} required />
              </div>
              <div className="field">
                <label>{t(lang, "newPassword")}</label>
                <input className="input" type="password" value={newPw} onChange={(e) => setNewPw(e.target.value)} required minLength={6} />
              </div>
              <div className="modal-foot">
                <button type="button" className="btn" onClick={() => setShowChangePassword(false)}>{t(lang, "cancel")}</button>
                <button type="submit" className="btn btn-primary">{t(lang, "save")}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {lightboxSrc && (
        <div className="lightbox" onClick={() => setLightboxSrc(null)}>
          <img src={lightboxSrc} alt="preview" />
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
};
