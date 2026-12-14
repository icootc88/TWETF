DROP TABLE entries;
--> statement-breakpoint
DROP TABLE entry_details;
--> statement-breakpoint
CREATE TABLE quotes (
  symbol TEXT PRIMARY KEY,
  price REAL,
  change_pct REAL,
  as_of TEXT,
  history TEXT NOT NULL DEFAULT '[]',
  fetched_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE zone_overrides (
  symbol TEXT PRIMARY KEY,
  z1_lo REAL NOT NULL,
  z1_hi REAL NOT NULL,
  z2_lo REAL NOT NULL,
  z2_hi REAL NOT NULL,
  z3_lo REAL NOT NULL,
  z3_hi REAL NOT NULL,
  trend REAL NOT NULL,
  updated_at INTEGER NOT NULL
);
