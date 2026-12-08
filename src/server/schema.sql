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
CREATE TABLE IF NOT EXISTS candle_buckets (
  symbol TEXT NOT NULL,
  interval TEXT NOT NULL,
  bucket INTEGER NOT NULL,
  bars TEXT NOT NULL,
  PRIMARY KEY (symbol, interval, bucket)
);
CREATE TABLE IF NOT EXISTS candle_series (
  symbol TEXT NOT NULL,
  interval TEXT NOT NULL,
  first_time INTEGER NOT NULL,
  last_time INTEGER NOT NULL,
  complete_from INTEGER,
  checked_at INTEGER NOT NULL,
  PRIMARY KEY (symbol, interval)
);
CREATE TABLE IF NOT EXISTS backtests (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  symbol TEXT NOT NULL,
  interval TEXT NOT NULL,
  name TEXT NOT NULL,
  strategy TEXT NOT NULL,
  settings TEXT NOT NULL,
  bar TEXT NOT NULL,
  verdict TEXT NOT NULL CHECK (verdict IN ('pass','fail','held_back_fail')),
  checks TEXT NOT NULL,
  development TEXT NOT NULL,
  held_back TEXT,
  equity TEXT NOT NULL,
  trades TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS backtests_chart ON backtests(owner, symbol, interval, created_at);
CREATE INDEX IF NOT EXISTS backtests_recent ON backtests(owner, created_at);
CREATE TABLE IF NOT EXISTS forward_tests (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  backtest_id TEXT NOT NULL REFERENCES backtests(id),
  symbol TEXT NOT NULL,
  interval TEXT NOT NULL,
  name TEXT NOT NULL,
  strategy TEXT NOT NULL,
  settings TEXT NOT NULL,
  bar TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  latest TEXT,
  checked_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS forward_tests_owner ON forward_tests(owner, created_at);
