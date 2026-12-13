CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL,
  name          text NOT NULL,
  password_hash text NOT NULL,
  role          text NOT NULL CHECK (role IN ('admin', 'operator', 'viewer')),
  is_active     boolean NOT NULL DEFAULT true,
  token_version integer NOT NULL DEFAULT 0,
  last_login_at timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_lower_idx ON users (lower(email));

CREATE TABLE servers (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name           text NOT NULL UNIQUE,
  description    text NOT NULL DEFAULT '',
  -- 'tls': remote engine over TCP with mutual TLS. 'local': the socket mounted into this container.
  kind           text NOT NULL DEFAULT 'tls' CHECK (kind IN ('tls', 'local')),
  host           text,
  port           integer CHECK (port BETWEEN 1 AND 65535),
  tls_ca         text,          -- encrypted
  tls_cert       text,          -- encrypted
  tls_key        text,          -- encrypted
  last_status    text NOT NULL DEFAULT 'unknown' CHECK (last_status IN ('unknown', 'online', 'offline')),
  last_error     text,
  last_seen_at   timestamptz,
  engine_version text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (kind = 'local' OR (host IS NOT NULL AND port IS NOT NULL AND tls_ca IS NOT NULL
                            AND tls_cert IS NOT NULL AND tls_key IS NOT NULL))
);
CREATE UNIQUE INDEX servers_single_local_idx ON servers (kind) WHERE kind = 'local';

-- Which servers a non-admin user may see. Admins see every server.
CREATE TABLE user_servers (
  user_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  server_id uuid NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, server_id)
);

CREATE TABLE audit_log (
  id          bigserial PRIMARY KEY,
  at          timestamptz NOT NULL DEFAULT now(),
  user_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  user_email  text,
  action      text NOT NULL,
  server_id   uuid REFERENCES servers(id) ON DELETE SET NULL,
  target      text,
  details     jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip          text
);
CREATE INDEX audit_log_at_idx ON audit_log (at DESC);
