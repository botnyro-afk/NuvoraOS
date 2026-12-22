-- NuvoraOS licence database (Cloudflare D1)
-- Apply with:
--   npx wrangler d1 execute nuvoraos-licenses --remote --file=./schema.sql

CREATE TABLE IF NOT EXISTS licenses (
  id TEXT PRIMARY KEY,
  key_hash TEXT NOT NULL UNIQUE,
  key_prefix TEXT NOT NULL,
  product TEXT NOT NULL,
  max_devices INTEGER NOT NULL DEFAULT 1,
  revoked INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  discord_id TEXT,
  discord_name TEXT
);

CREATE TABLE IF NOT EXISTS activations (
  id TEXT PRIMARY KEY,
  license_id TEXT NOT NULL REFERENCES licenses(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  label TEXT,
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  UNIQUE (license_id, device_id)
);

CREATE INDEX IF NOT EXISTS activations_by_license ON activations(license_id);
