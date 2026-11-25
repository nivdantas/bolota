import type { Database } from "bun:sqlite";

const migrations = [
  `
  CREATE TABLE products (
    sku TEXT PRIMARY KEY,
    description TEXT NOT NULL,
    search_key TEXT NOT NULL,
    price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
    stock INTEGER NOT NULL CHECK (stock >= 0),
    category TEXT,
    species TEXT,
    weight_range TEXT,
    prescription_required INTEGER CHECK (prescription_required IS NULL OR prescription_required IN (0,1)),
    active_ingredient TEXT,
    updated_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE staff_users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('owner','attendant','vet')),
    token_version INTEGER NOT NULL DEFAULT 0
  ) STRICT;

  CREATE TABLE shop_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    contents TEXT NOT NULL
  ) STRICT;

  CREATE TABLE staff_inbox (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('handoff','emergency','flag')),
    summary TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','ok','problem')),
    created_at TEXT NOT NULL,
    reviewed_at TEXT
  ) STRICT;
  CREATE INDEX staff_inbox_session ON staff_inbox(session_id);
  CREATE INDEX staff_inbox_created ON staff_inbox(created_at);

  CREATE TABLE audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    subject TEXT NOT NULL,
    details TEXT NOT NULL,
    created_at TEXT NOT NULL,
    session_id TEXT
  ) STRICT;
  CREATE INDEX audit_session ON audit(session_id);

  CREATE TABLE unmatched_queries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    query TEXT NOT NULL,
    search_key TEXT NOT NULL,
    created_at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX unmatched_session ON unmatched_queries(session_id);
  CREATE INDEX unmatched_created ON unmatched_queries(created_at);

  CREATE TABLE catalogue_previews (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
    changes TEXT NOT NULL,
    expires_at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX catalogue_previews_expiry ON catalogue_previews(expires_at);
  `,
  `
  CREATE TABLE IF NOT EXISTS helpful_feedback (
    session_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY(session_id, message_id)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS helpful_feedback_created ON helpful_feedback(created_at);
  `,
];

export function migrate(db: Database, populate: () => void): void {
  db.transaction(() => {
    const { user_version: version } = db.query<{ user_version: number }, []>("PRAGMA user_version").get()!;
    if (version > migrations.length) throw new Error("Database schema is newer than this application");
    for (let index = version; index < migrations.length; index++) {
      db.exec(migrations[index]);
      if (index === 0) populate();
      db.exec("PRAGMA user_version = " + (index + 1));
    }
  }).immediate();
}
