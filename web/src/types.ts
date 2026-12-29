export type Lang = "zh" | "en";
export type ItemKind = "story" | "task" | "bug";
export type Priority = "p0" | "p1" | "p2" | "p3";
export type Severity = "blocker" | "critical" | "normal" | "minor";
export type Resolution = "fixed" | "by_design" | "duplicate" | "wontfix" | "external" | "cannot_repro";
export type SystemRole = "admin" | "project_admin" | "member";
export type ProjectRole = "owner" | "member" | "viewer";
export type SprintStatus = "planned" | "active" | "closed";
export type KanbanColumn = "todo" | "in_progress" | "review" | "done";
export type NotificationKind =
  | "assigned"
  | "bug_verify"
  | "bug_reopen"
  | "mention"
  | "comment"
  | "test_submit"
  | "test_reject"
  | "test_pass";
export type WebhookProvider = "feishu" | "wecom" | "dingtalk" | "slack" | "generic";

export interface SystemStatus {
  initialized: boolean;
  signup: "open" | "closed";
  storage_backend: "r2" | "s3" | "do";
  max_attachment_bytes: number;
  max_storage_bytes: number;
  trash_retention_days?: number;
}

export interface User {
  id: string;
  username: string;
  display_name: string;
  email: string;
  phone?: string;
  im_user_id?: string;
  role: SystemRole;
  disabled_at: number | null;
  created_at: number;
}

export interface ProjectSummary {
  id: string;
  key: string;
  name: string;
  description: string;
  status: "active" | "archived";
  item_seq: number;
  tests_enabled?: number | boolean;
  my_role: ProjectRole;
  member_count?: number;
  open_stories?: number;
  open_tasks?: number;
  open_bugs?: number;
  active_sprint_name?: string | null;
  created_at: number;
  updated_at: number;
}

export interface ProjectStats {
  total_stories: number;
  open_stories: number;
  total_tasks: number;
  open_tasks: number;
  total_bugs: number;
  open_bugs: number;
  test_cases_count: number;
}

export interface ProjectMember {
  user_id: string;
  username: string;
  display_name: string;
  role: ProjectRole;
  joined_at: number;
  disabled_at: number | null;
}

export interface ProjectModule {
  id: string;
  project_id: string;
  name: string;
  sort_order: number;
  item_count?: number;
  created_at: number;
}

export interface ProjectLabel {
  id: string;
  project_id: string;
  name: string;
  color: string;
  item_count?: number;
  created_at: number;
}

export interface LabelRef {
  id: string;
  name: string;
  color: string;
}

export interface SprintRef {
  id: string;
  name: string;
  status: SprintStatus;
}

export interface Sprint {
  id: string;
  project_id: string;
  name: string;
  goal: string;
  status: SprintStatus;
  start_date: string | null;
  end_date: string | null;
  total_items?: number;
  done_items?: number;
  story_count?: number;
  task_count?: number;
  bug_count?: number;
  total_hours?: number;
  done_hours?: number;
  spent_hours?: number;
  remaining_hours?: number;
  created_at: number;
  updated_at: number;
}

export interface WorkItem {
  id: string;
  project_id: string;
  project_key: string;
  project_name: string;
  seq: number;
  kind: ItemKind;
  parent_id: string | null;
  sprint_id: string | null;
  sprint_name: string | null;
  sprint_ids: string[];
  sprints: SprintRef[];
  module_id: string | null;
  module_name: string | null;
  case_id?: string | null;
  label_ids: string[];
  labels: LabelRef[];
  title: string;
  description: string;
  status: string;
  priority: Priority;
  severity: Severity | null;
  resolution: Resolution | null;
  assignee_id: string | null;
  assignee_username: string | null;
  assignee_name: string | null;
  reporter_id: string;
  reporter_username: string;
  reporter_name: string;
  estimate_hours: number | null;
  spent_hours?: number;
  remaining_hours?: number | null;
  start_date: string | null;
  due_date: string | null;
  sort_order: number;
  comment_count: number;
  attachment_count: number;
  child_count: number;
  created_at: number;
  updated_at: number;
  closed_at: number | null;
}

export interface Comment {
  id: string;
  item_id: string;
  author_id: string;
  author_username: string;
  author_name: string;
  body: string;
  created_at: number;
  updated_at: number;
}

export interface Attachment {
  id: string;
  project_id: string;
  item_id: string | null;
  uploader_id: string;
  uploader_name: string;
  filename: string;
  content_type: string;
  size_bytes: number;
  created_at: number;
  url?: string;
}

export interface Activity {
  id: number;
  project_id?: string;
  project_key?: string;
  item_id?: string | null;
  item_seq?: number | null;
  item_title?: string | null;
  actor_id: string;
  actor_username: string;
  actor_name: string;
  action: string;
  detail: string;
  created_at: number;
}

export interface ParentRef {
  id: string;
  project_key: string;
  seq: number;
  kind: ItemKind;
  title: string;
  status?: string;
}

export interface WorkLog {
  id: string;
  item_id: string;
  user_id: string;
  user_username: string;
  user_name: string;
  work_date: string;
  spent_hours: number;
  remaining_hours: number | null;
  note: string;
  created_at: number;
}

export interface BurndownPoint {
  date: string;
  is_weekend: boolean;
  ideal_items: number;
  actual_items: number | null;
  ideal_hours: number;
  actual_hours: number | null;
  daily_spent: number;
}

export interface BurndownData {
  sprint_id: string;
  sprint_name: string;
  summary: {
    start_date: string;
    end_date: string;
    has_explicit_dates: boolean;
    today: string;
    total_items: number;
    done_items: number;
    remaining_items: number;
    total_hours: number;
    spent_hours: number;
    remaining_hours: number;
    days_count: number;
  };
  points: BurndownPoint[];
}

export type TestRunStatus = "untested" | "passed" | "failed" | "blocked" | "skipped";

export interface TestCase {
  id: string;
  project_id: string;
  project_key: string;
  seq: number;
  module_id: string | null;
  module_name: string | null;
  story_id: string | null;
  story_seq: number | null;
  story_title: string | null;
  story_status: string | null;
  title: string;
  precondition: string;
  steps: string;
  expected: string;
  priority: Priority;
  created_by: string;
  created_by_name: string;
  created_by_username: string;
  updated_by_name: string;
  bug_count: number;
  open_bug_count: number;
  created_at: number;
  updated_at: number;
}

export interface TestRunRow {
  sprint_id: string;
  case_id: string;
  run_status: TestRunStatus;
  executed_by: string | null;
  executed_by_name: string | null;
  executed_by_username: string | null;
  executed_at: number | null;
  note: string;
  seq: number;
  title: string;
  precondition: string;
  steps: string;
  expected: string;
  priority: Priority;
  module_id: string | null;
  module_name: string | null;
  story_id: string | null;
  story_seq: number | null;
  story_title: string | null;
  project_key: string;
  bug_count: number;
  open_bug_count: number;
}

export interface TestRunsResponse {
  sprint_id: string;
  sprint_name: string;
  summary: {
    total: number;
    untested: number;
    passed: number;
    failed: number;
    blocked: number;
    skipped: number;
    pass_rate: number;
  };
  runs: TestRunRow[];
}

export type SubmissionStatus = "pending" | "testing" | "rejected" | "passed";

export interface SubmissionItemRef {
  id: string;
  seq: number;
  kind: "story" | "task";
  title: string;
  status: string;
  parent_id: string | null;
  module_id: string | null;
}

export interface TestSubmission {
  id: string;
  project_id: string;
  project_key: string;
  project_name: string;
  seq: number;
  sprint_id: string | null;
  sprint_name: string | null;
  title: string;
  env_version: string;
  notes: string;
  status: SubmissionStatus;
  submitter_id: string;
  submitter_username: string;
  submitter_name: string;
  assignee_id: string | null;
  assignee_username: string | null;
  assignee_name: string | null;
  reject_reason: string;
  items: SubmissionItemRef[];
  created_at: number;
  updated_at: number;
}

export interface TestSubmissionDetail {
  submission: TestSubmission;
  cases: Array<{
    id: string;
    seq: number;
    title: string;
    priority: Priority;
    story_id: string | null;
    module_id: string | null;
    module_name: string | null;
    precondition: string;
    steps: string;
    expected: string;
    open_bug_count: number;
  }>;
  bugs: Array<{
    id: string;
    seq: number;
    title: string;
    status: string;
    priority: Priority;
    severity: Severity | null;
    parent_id: string | null;
    project_key: string;
  }>;
}

export interface WorkItemDetail {
  item: WorkItem;
  parent: { id: string; seq: number; kind: ItemKind; title: string; status: string; priority: Priority } | null;
  children: WorkItem[];
  comments: Comment[];
  attachments: Attachment[];
  work_logs?: WorkLog[];
  activities: Activity[];
  source_case?: { id: string; seq: number; title: string; priority: Priority } | null;
  linked_cases?: Array<{
    id: string;
    seq: number;
    title: string;
    priority: Priority;
    latest_run_status: TestRunStatus | null;
    open_bug_count: number;
  }>;
}

export interface DashboardData {
  counts: {
    open_stories: number;
    open_tasks: number;
    open_bugs: number;
    pending_verify_bugs: number;
    total_open: number;
    unread_notifications?: number;
  };
  assigned_to_me: WorkItem[];
  pending_verify_bugs: WorkItem[];
  reported_by_me: WorkItem[];
  recent_activities: Activity[];
}

export interface StorageBackendSummary {
  id: string;
  kind: "r2" | "do" | "s3";
  label: string;
  available: boolean;
  active: boolean;
}

export interface StorageProfileMasked {
  id: string;
  name: string;
  endpoint: string;
  bucket: string;
  region: string;
  access_key_id: string;
  has_secret: boolean;
  force_path_style: boolean;
  from_env: boolean;
}

export interface StorageInfo {
  backend: "r2" | "s3" | "do";
  used_bytes: number;
  file_count: number;
  max_storage_bytes: number;
  max_attachment_bytes: number;
  active_backend: string;
  default_backend: string;
  capabilities: { has_r2: boolean; has_do: boolean; env_s3_id: string | null };
  backends: StorageBackendSummary[];
  profiles: StorageProfileMasked[];
}

export interface StorageMigrationResult {
  ok: boolean;
  source_backend: string;
  target_backend: string;
  clear_target: boolean;
  phase: "clear" | "copy" | "done";
  done: boolean;
  cleared: number;
  copied: number;
  total: number;
  bytes_copied: number;
  missing: number;
  errors: string[];
  next_cursor: string | null;
}

export interface NotificationItem {
  id: number;
  project_id: string;
  project_key: string;
  project_name: string;
  item_id: string;
  item_seq: number;
  item_kind: ItemKind;
  item_title: string;
  actor_id: string;
  actor_username: string;
  actor_name: string;
  kind: NotificationKind;
  snippet: string;
  read_at: number | null;
  created_at: number;
}

export interface ProjectWebhook {
  id: string;
  project_id: string | null;
  name: string;
  url_masked: string;
  provider: WebhookProvider;
  has_secret: boolean;
  events: NotificationKind[];
  enabled: boolean;
  last_status: number | null;
  last_error: string | null;
  created_at: number;
  updated_at: number;
}

export interface BugStatsAssignee {
  user_id: string | null;
  username: string | null;
  display_name: string | null;
  total: number;
  open: number;
  active_fix: number;
  pending_verify: number;
  closed: number;
  open_high_severity: number;
}

export interface BugStatsReporter {
  user_id: string;
  username: string;
  display_name: string;
  total: number;
  open: number;
  pending_verify: number;
  closed: number;
}

export interface BugStatsData {
  summary: {
    total: number;
    open: number;
    active_fix: number;
    pending_verify: number;
    closed: number;
    open_high_severity: number;
    close_rate: number;
  };
  by_assignee: BugStatsAssignee[];
  by_reporter: BugStatsReporter[];
  by_status: { key: string; count: number }[];
  by_severity: { key: string; total: number; open: number }[];
  by_priority: { key: string; total: number; open: number }[];
  by_resolution: { key: string; count: number }[];
  by_module?: { module_id: string | null; name: string | null; total: number; open: number; closed: number }[];
}

export interface TrashedWorkItem {
  id: string;
  project_id: string;
  project_key: string;
  project_name: string;
  seq: number;
  kind: ItemKind;
  title: string;
  status: string;
  priority: Priority;
  parent_id: string | null;
  reporter_id: string;
  reporter_username: string;
  reporter_name: string;
  deleted_at: number;
  deleted_by: string | null;
  deleted_by_username: string | null;
  deleted_by_name: string | null;
  attachment_count: number;
  expires_at: number;
}

export interface TrashedProject {
  id: string;
  key: string;
  name: string;
  description: string;
  status: "active" | "archived";
  deleted_at: number;
  deleted_by: string | null;
  deleted_by_username: string | null;
  deleted_by_name: string | null;
  item_count: number;
  attachment_count: number;
  expires_at: number;
}

export interface TrashedSprint {
  id: string;
  project_id: string;
  project_key: string;
  project_name: string;
  name: string;
  status: SprintStatus;
  start_date: string | null;
  end_date: string | null;
  item_count: number;
  deleted_at: number;
  deleted_by: string | null;
  deleted_by_username: string | null;
  deleted_by_name: string | null;
  expires_at: number;
}

export interface TrashedTestCase {
  id: string;
  project_id: string;
  project_key: string;
  project_name: string;
  seq: number;
  title: string;
  priority: Priority;
  created_by: string;
  created_by_username: string;
  created_by_name: string;
  deleted_at: number;
  deleted_by: string | null;
  deleted_by_username: string | null;
  deleted_by_name: string | null;
  expires_at: number;
}

export interface TrashedTestSubmission {
  id: string;
  project_id: string;
  project_key: string;
  project_name: string;
  seq: number;
  title: string;
  status: SubmissionStatus;
  env_version: string;
  submitter_id: string;
  submitter_username: string;
  submitter_name: string;
  deleted_at: number;
  deleted_by: string | null;
  deleted_by_username: string | null;
  deleted_by_name: string | null;
  expires_at: number;
}

export const STATUSES_BY_KIND: Record<ItemKind, readonly string[]> = {
  story: ["draft", "active", "in_progress", "done", "closed"],
  task: ["todo", "in_progress", "in_review", "done", "closed"],
  bug: ["active", "in_progress", "resolved", "closed"],
};

export function statusToKanbanColumn(status: string): KanbanColumn {
  if (status === "in_progress") return "in_progress";
  if (status === "in_review" || status === "resolved") return "review";
  if (status === "done" || status === "closed") return "done";
  return "todo";
}
