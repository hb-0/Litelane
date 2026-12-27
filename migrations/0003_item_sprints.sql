-- Support multiple sprints per Story/Task via work_item_sprints join table.
-- Bugs inherit sprints dynamically from their linked parent Story/Task (parent_id).

CREATE TABLE IF NOT EXISTS work_item_sprints (
  item_id TEXT NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
  sprint_id TEXT NOT NULL REFERENCES sprints(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (item_id, sprint_id)
);

CREATE INDEX IF NOT EXISTS idx_item_sprints_sprint ON work_item_sprints(sprint_id, item_id);

-- Backfill existing Story/Task sprint assignments from legacy work_items.sprint_id.
INSERT OR IGNORE INTO work_item_sprints (item_id, sprint_id, created_at)
SELECT id, sprint_id, updated_at
  FROM work_items
 WHERE sprint_id IS NOT NULL AND kind != 'bug';

-- Bugs do not own direct sprint assignments; clear legacy column for consistency.
UPDATE work_items SET sprint_id = NULL WHERE kind = 'bug' AND sprint_id IS NOT NULL;
