CREATE TABLE feedback_replies (
  feedback_id TEXT PRIMARY KEY NOT NULL REFERENCES feedback_submissions(id) ON DELETE CASCADE,
  body TEXT NOT NULL CHECK(length(trim(body)) BETWEEN 1 AND 280),
  created_at INTEGER NOT NULL
);
