-- Notion-style rows: a row is a task, a heading or a plain note, and can be
-- indented under the row above (0 to 3 levels). Existing rows become tasks.
ALTER TABLE tasks ADD COLUMN kind text NOT NULL DEFAULT 'task' CHECK (kind IN ('task','heading','note'));
ALTER TABLE tasks ADD COLUMN indent integer NOT NULL DEFAULT 0 CHECK (indent BETWEEN 0 AND 3);
