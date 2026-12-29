-- Soft-delete trash bin support for sprints, test_cases, and test_submissions.

ALTER TABLE sprints ADD COLUMN deleted_at INTEGER;
ALTER TABLE sprints ADD COLUMN deleted_by TEXT REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_sprints_project_deleted ON sprints(project_id, deleted_at, status, created_at);
CREATE INDEX IF NOT EXISTS idx_sprints_deleted_at ON sprints(deleted_at);

ALTER TABLE test_cases ADD COLUMN deleted_at INTEGER;
ALTER TABLE test_cases ADD COLUMN deleted_by TEXT REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_cases_project_deleted ON test_cases(project_id, deleted_at, module_id, priority);
CREATE INDEX IF NOT EXISTS idx_cases_deleted_at ON test_cases(deleted_at);

ALTER TABLE test_submissions ADD COLUMN deleted_at INTEGER;
ALTER TABLE test_submissions ADD COLUMN deleted_by TEXT REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_submissions_project_deleted ON test_submissions(project_id, deleted_at, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_submissions_deleted_at ON test_submissions(deleted_at);
