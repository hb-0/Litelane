-- Lightweight test submissions (supports stories, tasks, or mixed batches; works with zero test cases).

ALTER TABLE projects ADD COLUMN submission_seq INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS test_submissions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  sprint_id TEXT REFERENCES sprints(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  env_version TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'testing' | 'rejected' | 'passed'
  submitter_id TEXT NOT NULL REFERENCES users(id),
  assignee_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  reject_reason TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (project_id, seq)
);
CREATE INDEX IF NOT EXISTS idx_submissions_project ON test_submissions(project_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS test_submission_items (
  submission_id TEXT NOT NULL REFERENCES test_submissions(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
  PRIMARY KEY (submission_id, item_id)
);
CREATE INDEX IF NOT EXISTS idx_submission_items_item ON test_submission_items(item_id);
