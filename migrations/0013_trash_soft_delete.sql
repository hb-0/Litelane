-- Soft-delete trash bin support for projects and work items, plus retention settings.

ALTER TABLE projects ADD COLUMN deleted_at INTEGER;
ALTER TABLE projects ADD COLUMN deleted_by TEXT REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_projects_deleted_at ON projects(deleted_at);

ALTER TABLE work_items ADD COLUMN deleted_at INTEGER;
ALTER TABLE work_items ADD COLUMN deleted_by TEXT REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_items_project_deleted ON work_items(project_id, deleted_at, updated_at);
CREATE INDEX IF NOT EXISTS idx_items_deleted_at ON work_items(deleted_at);

CREATE TABLE IF NOT EXISTS trash_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  retention_days INTEGER NOT NULL DEFAULT 30,
  updated_at INTEGER NOT NULL
);
