CREATE TABLE IF NOT EXISTS drawings (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  symbol TEXT NOT NULL,
  interval TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('level','trend')),
  time1 INTEGER NOT NULL,
  price1 REAL NOT NULL,
  time2 INTEGER,
  price2 REAL
);
CREATE INDEX IF NOT EXISTS drawings_chart ON drawings(owner, symbol, interval);
