-- Phase 3: Work logs (spent / remaining hours) and dual-metric sprint burndown charts.

ALTER TABLE work_items ADD COLUMN spent_hours REAL NOT NULL DEFAULT 0;
ALTER TABLE work_items ADD COLUMN remaining_hours REAL;

-- Backfill remaining_hours for existing items that have estimate_hours.
UPDATE work_items
   SET remaining_hours = CASE WHEN status IN ('done', 'closed') THEN 0 ELSE estimate_hours END
 WHERE estimate_hours IS NOT NULL;

CREATE TABLE IF NOT EXISTS work_logs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  work_date TEXT NOT NULL,          -- YYYY-MM-DD
  spent_hours REAL NOT NULL,        -- > 0
  remaining_hours REAL,             -- snapshot after this log entry
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_work_logs_item ON work_logs(item_id, work_date DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_work_logs_project_date ON work_logs(project_id, work_date);
