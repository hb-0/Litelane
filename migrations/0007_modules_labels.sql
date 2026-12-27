-- Phase 2: Single-level project modules and colored labels for work items (and future test cases).

CREATE TABLE IF NOT EXISTS project_modules (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  UNIQUE (project_id, name COLLATE NOCASE)
);
CREATE INDEX IF NOT EXISTS idx_modules_project ON project_modules(project_id, sort_order, created_at);

CREATE TABLE IF NOT EXISTS project_labels (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#3b82f6',
  created_at INTEGER NOT NULL,
  UNIQUE (project_id, name COLLATE NOCASE)
);
CREATE INDEX IF NOT EXISTS idx_labels_project ON project_labels(project_id, created_at);

CREATE TABLE IF NOT EXISTS work_item_labels (
  item_id TEXT NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
  label_id TEXT NOT NULL REFERENCES project_labels(id) ON DELETE CASCADE,
  PRIMARY KEY (item_id, label_id)
);
CREATE INDEX IF NOT EXISTS idx_item_labels_label ON work_item_labels(label_id, item_id);

ALTER TABLE work_items ADD COLUMN module_id TEXT REFERENCES project_modules(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_items_project_module ON work_items(project_id, module_id);
