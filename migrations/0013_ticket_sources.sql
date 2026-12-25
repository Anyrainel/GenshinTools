-- 0012 used the pair (website post, part) as the entire ticket identity.
-- Preserve the pre-migration snapshot. The old name becomes a live read-only
-- projection so even an older reply check sees the current per-post state.
ALTER TABLE feedback_tickets RENAME TO feedback_tickets_0012;

CREATE TABLE maintenance_origins (
  id TEXT PRIMARY KEY CHECK(id GLOB 'origin_*'),
  channel TEXT NOT NULL CHECK(channel IN ('qq','discord','video','github-issue','github-pr','internal','other')),
  game TEXT NOT NULL CHECK(game IN ('GI','HSR')),
  created_at INTEGER NOT NULL,
  summary TEXT NOT NULL CHECK(length(summary) BETWEEN 1 AND 160)
);

CREATE TABLE maintenance_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game TEXT NOT NULL CHECK(game IN ('GI','HSR')),
  topic TEXT NOT NULL CHECK(length(topic) BETWEEN 1 AND 80),
  priority INTEGER NOT NULL CHECK(priority BETWEEN 1 AND 3),
  status TEXT NOT NULL CHECK(status IN ('ready','planned','investigate','design','resolved','declined','ignored')),
  next_step TEXT NOT NULL CHECK(length(next_step) BETWEEN 1 AND 400),
  review_on TEXT,
  revision INTEGER NOT NULL CHECK(revision > 0),
  updated_at INTEGER NOT NULL,
  CHECK ((status IN ('resolved','declined','ignored')) = (review_on IS NULL))
);

CREATE TABLE maintenance_links (
  feedback_id TEXT REFERENCES feedback_submissions(id) ON DELETE CASCADE,
  origin_id TEXT REFERENCES maintenance_origins(id) ON DELETE CASCADE,
  part INTEGER NOT NULL CHECK(part > 0),
  work_id INTEGER NOT NULL REFERENCES maintenance_items(id),
  CHECK ((feedback_id IS NULL) <> (origin_id IS NULL)),
  UNIQUE(feedback_id, part),
  UNIQUE(origin_id, part),
  UNIQUE(feedback_id, work_id),
  UNIQUE(origin_id, work_id)
);
CREATE INDEX maintenance_links_by_work ON maintenance_links(work_id);

-- If the last post disappears, retain the sanitized work in the internal
-- queue without retaining a link to the deleted post or a reply target.
CREATE VIEW maintenance_unlinked AS
  SELECT 'unlinked_' || i.id AS source_id, i.id AS work_id, i.game, i.updated_at
  FROM maintenance_items i
  WHERE NOT EXISTS (SELECT 1 FROM maintenance_links l WHERE l.work_id=i.id);

-- Website submissions appear even before the first maintenance run.
CREATE VIEW maintenance_sources AS
  SELECT id, 'site' AS channel, game, created_at, NULL AS summary FROM feedback_submissions
  UNION ALL SELECT id, channel, game, created_at, summary FROM maintenance_origins
  UNION ALL SELECT source_id, 'internal', game, updated_at, NULL FROM maintenance_unlinked;

-- Preserve each historical decision individually, including split requests.
INSERT INTO maintenance_items (id,game,topic,priority,status,next_step,review_on,revision,updated_at)
  SELECT t.rowid,f.game,t.topic,t.priority,t.status,t.next_step,t.review_on,t.revision,t.updated_at
  FROM feedback_tickets_0012 t JOIN feedback_submissions f ON f.id=t.feedback_id;
INSERT INTO maintenance_links (feedback_id,part,work_id)
  SELECT feedback_id,part,rowid FROM feedback_tickets_0012;

CREATE VIEW maintenance_plan AS
  SELECT l.source_id,l.part,l.work_id,
    i.game,i.topic,i.priority,i.status,i.next_step,i.review_on,i.revision,i.updated_at
  FROM (
    SELECT COALESCE(feedback_id,origin_id) AS source_id,part,work_id FROM maintenance_links
    UNION ALL SELECT source_id,1,work_id FROM maintenance_unlinked
  ) l JOIN maintenance_items i ON i.id=l.work_id;

CREATE VIEW feedback_tickets AS
  SELECT p.source_id AS feedback_id,p.part,p.topic,p.priority,p.status,
    p.next_step,p.review_on,p.revision,p.updated_at
  FROM maintenance_plan p JOIN feedback_submissions f ON f.id=p.source_id;

-- One CLI statement can create multiple work items and edit shared items.
-- The caller checks every expected revision before any of these writes.
CREATE TRIGGER maintenance_save INSTEAD OF INSERT ON maintenance_plan
BEGIN
  INSERT INTO maintenance_items(id,game,topic,priority,status,next_step,review_on,revision,updated_at)
    VALUES(NEW.work_id,NEW.game,NEW.topic,NEW.priority,NEW.status,NEW.next_step,
      NEW.review_on,NEW.revision,NEW.updated_at)
    ON CONFLICT(id) DO UPDATE SET topic=excluded.topic,priority=excluded.priority,
      status=excluded.status,next_step=excluded.next_step,review_on=excluded.review_on,
      revision=excluded.revision,updated_at=excluded.updated_at;
  INSERT INTO maintenance_links(feedback_id,origin_id,part,work_id)
    SELECT CASE WHEN channel='site' THEN id END, CASE WHEN channel<>'site' THEN id END,
      NEW.part,last_insert_rowid()
    FROM maintenance_sources WHERE id=NEW.source_id AND NEW.work_id IS NULL;
END;
