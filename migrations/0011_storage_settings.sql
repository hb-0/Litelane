-- Dynamic object storage backend configuration and saved S3 profiles.

CREATE TABLE IF NOT EXISTS storage_profiles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  endpoint TEXT NOT NULL,
  bucket TEXT NOT NULL,
  region TEXT NOT NULL DEFAULT 'auto',
  access_key_id TEXT NOT NULL,
  secret_access_key TEXT NOT NULL,
  force_path_style INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS storage_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  active_backend TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
