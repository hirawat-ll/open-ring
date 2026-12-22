CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  verifier TEXT NOT NULL,     -- SHA-256 of a key the browser derives from the password
  wrapped_key TEXT NOT NULL,  -- the key to the readings, encrypted with another key derived from the password
  created INTEGER NOT NULL
);

CREATE TABLE sessions (
  token TEXT PRIMARY KEY,     -- SHA-256 of the cookie
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE INDEX sessions_expires ON sessions(expires);

-- AUTOINCREMENT never reuses an id, so a browser can ask for "everything after id N" even after a delete.
CREATE TABLE batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  size INTEGER NOT NULL,
  data TEXT NOT NULL          -- encrypted readings; the server can't read them
);
CREATE INDEX batches_user ON batches(user_id, id, size);
