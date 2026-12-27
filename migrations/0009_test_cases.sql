-- Phase 4: Lightweight test cases, story acceptance links, sprint test runs, and project toggle.

ALTER TABLE projects ADD COLUMN case_seq INTEGER NOT NULL DEFAULT 0;
ALTER TABLE projects ADD COLUMN tests_enabled INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS test_cases (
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
  UNIQUE (project_id, seq)
);
CREATE INDEX IF NOT EXISTS idx_cases_project_module ON test_cases(project_id, module_id, priority);
CREATE INDEX IF NOT EXISTS idx_cases_story ON test_cases(story_id);

CREATE TABLE IF NOT EXISTS test_runs (
  sprint_id TEXT NOT NULL REFERENCES sprints(id) ON DELETE CASCADE,
  case_id TEXT NOT NULL REFERENCES test_cases(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'untested', -- 'untested' | 'passed' | 'failed' | 'blocked' | 'skipped'
  executed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  executed_at INTEGER,
  note TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (sprint_id, case_id)
);
CREATE INDEX IF NOT EXISTS idx_test_runs_case ON test_runs(case_id);

ALTER TABLE work_items ADD COLUMN case_id TEXT REFERENCES test_cases(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_items_case ON work_items(case_id);
