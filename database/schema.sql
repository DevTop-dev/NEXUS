-- NEXUS CHESS AI schema (PostgreSQL 14+). Safe to run repeatedly.

CREATE TABLE IF NOT EXISTS analyses (
  id          uuid PRIMARY KEY,
  created_at  timestamptz NOT NULL,
  source      text NOT NULL CHECK (source IN ('webapp', 'userscript')),
  fen         text NOT NULL,
  result      jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS analyses_created_idx ON analyses (created_at DESC);

CREATE TABLE IF NOT EXISTS games (
  id          uuid PRIMARY KEY,
  created_at  timestamptz NOT NULL,
  summary     jsonb NOT NULL,
  moves       jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS games_created_idx ON games (created_at DESC);

CREATE TABLE IF NOT EXISTS settings (
  id          smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  data        jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Only a SHA-256 hash of each pairing token is stored.
CREATE TABLE IF NOT EXISTS devices (
  id            uuid PRIMARY KEY,
  name          text NOT NULL,
  token_hash    text NOT NULL UNIQUE,
  created_at    timestamptz NOT NULL,
  last_seen_at  timestamptz
);
