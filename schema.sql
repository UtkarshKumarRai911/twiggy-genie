CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text UNIQUE,
  password_hash text,
  profile jsonb NOT NULL,
  CHECK ((email IS NULL) = (password_hash IS NULL))
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '24 hours'
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

-- Day 2
ALTER TABLE users ADD COLUMN IF NOT EXISTS cart jsonb NOT NULL DEFAULT '{}',
 ADD COLUMN IF NOT EXISTS revision bigint NOT NULL DEFAULT 0,
 ADD COLUMN IF NOT EXISTS preview jsonb;
CREATE TABLE IF NOT EXISTS orders (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES users(id),
 receipt jsonb NOT NULL,
 placed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 cancelled_at timestamptz
);
CREATE INDEX IF NOT EXISTS orders_owner ON orders(user_id,placed_at DESC);

-- Day 4: conversations are scoped to a login, not shared across devices.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS genie jsonb NOT NULL DEFAULT '{}',
 ADD COLUMN IF NOT EXISTS turn_id uuid,
 ADD COLUMN IF NOT EXISTS busy_until timestamptz;

-- A single revocable invitation per host. Only a digest of the link is stored.
CREATE TABLE IF NOT EXISTS cart_shares (
  owner_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  key_hash text UNIQUE NOT NULL,
  revision bigint NOT NULL,
  restrictions jsonb NOT NULL,
  expires_at timestamptz NOT NULL
);
