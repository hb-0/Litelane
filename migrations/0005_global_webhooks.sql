-- Allow global webhooks (project_id IS NULL) alongside project-scoped webhooks.

CREATE TABLE project_webhooks_new (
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
);

INSERT INTO project_webhooks_new (
  id, project_id, name, url, provider, secret, events, enabled, last_status, last_error, created_at, updated_at
)
SELECT
  id, project_id, name, url, provider, secret, events, enabled, last_status, last_error, created_at, updated_at
FROM project_webhooks;

DROP TABLE project_webhooks;
ALTER TABLE project_webhooks_new RENAME TO project_webhooks;
CREATE INDEX IF NOT EXISTS idx_webhooks_project ON project_webhooks(project_id, enabled);
