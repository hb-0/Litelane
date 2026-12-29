// Idempotent D1 schema bootstrap executed once per isolate on first request.
// Keeps self-hosted `cloudflare/workerd` containers and Wrangler deploys that skip
// `wrangler d1 migrations apply` working out of the box.
// Keep statements in sync with `migrations/0001_*.sql` through `migrations/0014_*.sql`.

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    im_user_id TEXT NOT NULL DEFAULT '',
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member',
    disabled_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    last_seen INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    revoked_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)`,
  `CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    key TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active',
    item_seq INTEGER NOT NULL DEFAULT 0,
    case_seq INTEGER NOT NULL DEFAULT 0,
    tests_enabled INTEGER NOT NULL DEFAULT 1,
    submission_seq INTEGER NOT NULL DEFAULT 0,
    created_by TEXT NOT NULL REFERENCES users(id),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    deleted_by TEXT REFERENCES users(id) ON DELETE SET NULL
  )`,
  `CREATE TABLE IF NOT EXISTS project_members (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL DEFAULT 'member',
    joined_at INTEGER NOT NULL,
    PRIMARY KEY (project_id, user_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_project_members_user ON project_members(user_id)`,
  `CREATE TABLE IF NOT EXISTS sprints (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    goal TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'planned',
    start_date TEXT,
    end_date TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    deleted_by TEXT REFERENCES users(id) ON DELETE SET NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_sprints_project ON sprints(project_id, status, created_at)`,
  `CREATE TABLE IF NOT EXISTS project_modules (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    UNIQUE (project_id, name COLLATE NOCASE)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_modules_project ON project_modules(project_id, sort_order, created_at)`,
  `CREATE TABLE IF NOT EXISTS project_labels (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT '#3b82f6',
    created_at INTEGER NOT NULL,
    UNIQUE (project_id, name COLLATE NOCASE)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_labels_project ON project_labels(project_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS work_items (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    kind TEXT NOT NULL,
    parent_id TEXT REFERENCES work_items(id) ON DELETE SET NULL,
    sprint_id TEXT REFERENCES sprints(id) ON DELETE SET NULL,
    module_id TEXT REFERENCES project_modules(id) ON DELETE SET NULL,
    case_id TEXT REFERENCES test_cases(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,
    priority TEXT NOT NULL DEFAULT 'p2',
    severity TEXT,
    resolution TEXT,
    assignee_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    reporter_id TEXT NOT NULL REFERENCES users(id),
    estimate_hours REAL,
    spent_hours REAL NOT NULL DEFAULT 0,
    remaining_hours REAL,
    start_date TEXT,
    due_date TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    closed_at INTEGER,
    deleted_at INTEGER,
    deleted_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    UNIQUE (project_id, seq)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_items_project_kind_status ON work_items(project_id, kind, status, updated_at)`,
  `CREATE INDEX IF NOT EXISTS idx_items_project_sprint ON work_items(project_id, sprint_id, status, sort_order)`,
  `CREATE INDEX IF NOT EXISTS idx_items_assignee ON work_items(assignee_id, status, updated_at)`,
  `CREATE INDEX IF NOT EXISTS idx_items_reporter ON work_items(reporter_id, updated_at)`,
  `CREATE INDEX IF NOT EXISTS idx_items_parent ON work_items(parent_id)`,
  `CREATE INDEX IF NOT EXISTS idx_items_project_module ON work_items(project_id, module_id)`,
  `CREATE INDEX IF NOT EXISTS idx_items_case ON work_items(case_id)`,
  `CREATE TABLE IF NOT EXISTS work_item_sprints (
    item_id TEXT NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
    sprint_id TEXT NOT NULL REFERENCES sprints(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (item_id, sprint_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_item_sprints_sprint ON work_item_sprints(sprint_id, item_id)`,
  `CREATE TABLE IF NOT EXISTS work_item_labels (
    item_id TEXT NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
    label_id TEXT NOT NULL REFERENCES project_labels(id) ON DELETE CASCADE,
    PRIMARY KEY (item_id, label_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_item_labels_label ON work_item_labels(label_id, item_id)`,
  `CREATE TABLE IF NOT EXISTS comments (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
    author_id TEXT NOT NULL REFERENCES users(id),
    body TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS idx_comments_item ON comments(item_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS attachments (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    item_id TEXT REFERENCES work_items(id) ON DELETE SET NULL,
    uploader_id TEXT NOT NULL REFERENCES users(id),
    filename TEXT NOT NULL,
    content_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    storage_key TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS idx_attachments_item ON attachments(item_id)`,
  `CREATE INDEX IF NOT EXISTS idx_attachments_project ON attachments(project_id, deleted_at)`,
  `CREATE TABLE IF NOT EXISTS activities (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    item_id TEXT REFERENCES work_items(id) ON DELETE CASCADE,
    actor_id TEXT NOT NULL REFERENCES users(id),
    action TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_activities_item ON activities(item_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_activities_project ON activities(project_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    item_id TEXT NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
    actor_id TEXT NOT NULL REFERENCES users(id),
    kind TEXT NOT NULL,
    snippet TEXT NOT NULL DEFAULT '',
    read_at INTEGER,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_notif_user_read ON notifications(user_id, read_at, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_notif_created ON notifications(created_at)`,
  `CREATE TABLE IF NOT EXISTS project_webhooks (
    id TEXT PRIMARY KEY,
    project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    provider TEXT NOT NULL DEFAULT 'generic',
    secret TEXT NOT NULL DEFAULT '',
    events TEXT NOT NULL DEFAULT 'assigned,bug_verify,bug_reopen,mention',
    enabled INTEGER NOT NULL DEFAULT 1,
    last_status INTEGER,
    last_error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_webhooks_project ON project_webhooks(project_id, enabled)`,
  `CREATE TABLE IF NOT EXISTS work_logs (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    item_id TEXT NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id),
    work_date TEXT NOT NULL,
    spent_hours REAL NOT NULL,
    remaining_hours REAL,
    note TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_work_logs_item ON work_logs(item_id, work_date DESC, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_work_logs_project_date ON work_logs(project_id, work_date)`,
  `CREATE TABLE IF NOT EXISTS test_cases (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    module_id TEXT REFERENCES project_modules(id) ON DELETE SET NULL,
    story_id TEXT REFERENCES work_items(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    precondition TEXT NOT NULL DEFAULT '',
    steps TEXT NOT NULL DEFAULT '',
    expected TEXT NOT NULL DEFAULT '',
    priority TEXT NOT NULL DEFAULT 'p2',
    created_by TEXT NOT NULL REFERENCES users(id),
    updated_by TEXT NOT NULL REFERENCES users(id),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    deleted_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    UNIQUE (project_id, seq)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_cases_project_module ON test_cases(project_id, module_id, priority)`,
  `CREATE INDEX IF NOT EXISTS idx_cases_story ON test_cases(story_id)`,
  `CREATE TABLE IF NOT EXISTS test_runs (
    sprint_id TEXT NOT NULL REFERENCES sprints(id) ON DELETE CASCADE,
    case_id TEXT NOT NULL REFERENCES test_cases(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'untested',
    executed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    executed_at INTEGER,
    note TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (sprint_id, case_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_test_runs_case ON test_runs(case_id)`,
  `CREATE TABLE IF NOT EXISTS test_submissions (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    sprint_id TEXT REFERENCES sprints(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    env_version TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    submitter_id TEXT NOT NULL REFERENCES users(id),
    assignee_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    reject_reason TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    deleted_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    UNIQUE (project_id, seq)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_submissions_project ON test_submissions(project_id, status, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS test_submission_items (
    submission_id TEXT NOT NULL REFERENCES test_submissions(id) ON DELETE CASCADE,
    item_id TEXT NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
    PRIMARY KEY (submission_id, item_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_submission_items_item ON test_submission_items(item_id)`,
  `CREATE TABLE IF NOT EXISTS storage_profiles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT '',
    endpoint TEXT NOT NULL,
    bucket TEXT NOT NULL,
    region TEXT NOT NULL DEFAULT 'auto',
    access_key_id TEXT NOT NULL,
    secret_access_key TEXT NOT NULL,
    force_path_style INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS storage_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    active_backend TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS api_tokens (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    token_prefix TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    last_used_at INTEGER,
    expires_at INTEGER,
    revoked_at INTEGER,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_api_tokens_user ON api_tokens(user_id, revoked_at, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS trash_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    retention_days INTEGER NOT NULL DEFAULT 30,
    updated_at INTEGER NOT NULL
  )`,
];

async function ensureTrashColumns(db: D1Database): Promise<void> {
  for (const table of ["projects", "work_items", "sprints", "test_cases", "test_submissions"] as const) {
    const info = await db.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>();
    const cols = new Set(info.results.map((r) => r.name));
    if (!cols.has("deleted_at")) {
      await db.prepare(`ALTER TABLE ${table} ADD COLUMN deleted_at INTEGER`).run();
    }
    if (!cols.has("deleted_by")) {
      await db.prepare(`ALTER TABLE ${table} ADD COLUMN deleted_by TEXT REFERENCES users(id) ON DELETE SET NULL`).run();
    }
  }
  await db.batch([
    db.prepare("CREATE INDEX IF NOT EXISTS idx_projects_deleted_at ON projects(deleted_at)"),
    db.prepare("CREATE INDEX IF NOT EXISTS idx_items_project_deleted ON work_items(project_id, deleted_at, updated_at)"),
    db.prepare("CREATE INDEX IF NOT EXISTS idx_items_deleted_at ON work_items(deleted_at)"),
    db.prepare("CREATE INDEX IF NOT EXISTS idx_sprints_project_deleted ON sprints(project_id, deleted_at, status, created_at)"),
    db.prepare("CREATE INDEX IF NOT EXISTS idx_sprints_deleted_at ON sprints(deleted_at)"),
    db.prepare("CREATE INDEX IF NOT EXISTS idx_cases_project_deleted ON test_cases(project_id, deleted_at, module_id, priority)"),
    db.prepare("CREATE INDEX IF NOT EXISTS idx_cases_deleted_at ON test_cases(deleted_at)"),
    db.prepare("CREATE INDEX IF NOT EXISTS idx_submissions_project_deleted ON test_submissions(project_id, deleted_at, status, created_at DESC)"),
    db.prepare("CREATE INDEX IF NOT EXISTS idx_submissions_deleted_at ON test_submissions(deleted_at)"),
  ]);
}

let schemaReady: Promise<void> | null = null;

export function ensureSchema(db: D1Database): Promise<void> {
  if (!schemaReady) {
    schemaReady = db
      .batch(SCHEMA_STATEMENTS.map((sql) => db.prepare(sql)))
      .then(() => ensureTrashColumns(db))
      .catch((err) => {
        schemaReady = null;
        throw err;
      });
  }
  return schemaReady;
}
