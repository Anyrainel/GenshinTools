CREATE TABLE feedback_tickets (
  feedback_id TEXT NOT NULL REFERENCES feedback_submissions(id) ON DELETE CASCADE,
  part INTEGER NOT NULL CHECK(part > 0),
  topic TEXT NOT NULL CHECK(length(topic) BETWEEN 1 AND 80),
  priority INTEGER NOT NULL CHECK(priority BETWEEN 1 AND 3),
  status TEXT NOT NULL CHECK(status IN ('ready','planned','investigate','design','resolved','declined','ignored')),
  next_step TEXT NOT NULL CHECK(length(next_step) BETWEEN 1 AND 400),
  review_on TEXT,
  revision INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (feedback_id, part),
  CHECK ((status IN ('resolved','declined','ignored')) = (review_on IS NULL))
);
