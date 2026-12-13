-- Compose stacks managed by Docker Manager. The compose project name is the stack name.
CREATE TABLE stacks (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  server_id    uuid NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (name ~ '^[a-z0-9][a-z0-9_-]*$'),
  compose_yaml text NOT NULL,
  env          text,                  -- encrypted .env content, may hold secrets
  last_status  text NOT NULL DEFAULT 'never' CHECK (last_status IN ('never', 'running', 'success', 'failed')),
  last_action  text,
  created_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (server_id, name)
);

CREATE TABLE stack_operations (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  stack_id     uuid NOT NULL REFERENCES stacks(id) ON DELETE CASCADE,
  action       text NOT NULL,
  status       text NOT NULL CHECK (status IN ('running', 'success', 'failed')),
  output       text NOT NULL DEFAULT '',
  exit_code    integer,
  compose_yaml text NOT NULL,         -- definition deployed, for history and rollback
  user_email   text,
  started_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz
);
CREATE INDEX stack_operations_stack_idx ON stack_operations (stack_id, started_at DESC);
