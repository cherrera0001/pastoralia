-- PastoralIA · esquema PostgreSQL v1 (ver docs/MER.md). Migraciones solo hacia adelante.

CREATE TABLE district (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  slug        text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{3,40}$'),
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  org         text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE congregation (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  district_id integer NOT NULL REFERENCES district(id),
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  color       text NOT NULL DEFAULT '#3979dc' CHECK (color ~* '^#[0-9a-f]{6}$'),
  kind        text NOT NULL CHECK (kind IN ('church','group')),   -- iglesia: ancianos de turno · grupo: director
  archived    boolean NOT NULL DEFAULT false,
  UNIQUE (district_id, name)
);

CREATE TABLE app_user (
  id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  district_id   integer REFERENCES district(id),
  email         text NOT NULL CHECK (email ~ '^\S+@\S+\.\S+$'),
  name          text NOT NULL,
  status        text NOT NULL DEFAULT 'Activo' CHECK (status IN ('Activo','Suspendido','Revocado')),
  is_admin      boolean NOT NULL DEFAULT false,                    -- administra su distrito
  is_super      boolean NOT NULL DEFAULT false,                    -- administra la plataforma
  google_sub    text UNIQUE,                                       -- identificador estable de Google (se enlaza en el primer ingreso)
  last_login_at timestamptz,
  version       integer NOT NULL DEFAULT 1,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (is_super OR district_id IS NOT NULL)
);
CREATE UNIQUE INDEX app_user_email_lower ON app_user (lower(email));

CREATE TABLE membership (
  user_id         integer NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  congregation_id integer NOT NULL REFERENCES congregation(id),
  role            text NOT NULL CHECK (role IN ('coordinador','publicador','pastor')),
  PRIMARY KEY (user_id, congregation_id, role)
);
CREATE INDEX membership_congregation ON membership (congregation_id);

CREATE TABLE session (                                            -- sesiones del servidor; la cookie lleva un token opaco, aquí solo su hash
  token_hash text PRIMARY KEY,
  user_id    integer NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX session_by_user ON session (user_id);

CREATE TABLE oidc_flow (                                          -- estado de un inicio de sesión en curso (state, nonce, PKCE)
  state      text PRIMARY KEY,
  verifier   text NOT NULL,
  nonce      text NOT NULL,
  created_at timestamptz NOT NULL
);

CREATE TABLE agenda_item (                                        -- borrador editable (la vista pública sale de publication)
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  congregation_id  integer NOT NULL REFERENCES congregation(id),
  kind             text NOT NULL CHECK (kind IN ('talk','shift','event','elder','board','reception')),
  date             date,
  end_date         date,
  time             text NOT NULL DEFAULT '' CHECK (time = '' OR time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  title            text NOT NULL DEFAULT '',
  who              text NOT NULL DEFAULT '',
  ref_item_id      uuid REFERENCES agenda_item(id),                -- turno -> anciano
  description      text NOT NULL DEFAULT '',
  ministries       text[] NOT NULL DEFAULT '{}',
  team             jsonb NOT NULL DEFAULT '[]',                    -- recepción: [{role,name,phone}]
  phone            text NOT NULL DEFAULT '',
  photo            text NOT NULL DEFAULT '',
  publish_phone    boolean NOT NULL DEFAULT false,
  publish_photo    boolean NOT NULL DEFAULT false,
  phone_decided_by integer REFERENCES app_user(id),                -- decisión explícita de publicar el contacto
  photo_decided_by integer REFERENCES app_user(id),
  version          integer NOT NULL DEFAULT 1,
  deleted_at       timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date IS NULL OR date IS NULL OR end_date >= date),
  CHECK (kind IN ('elder','board') OR date IS NOT NULL)
);
CREATE INDEX agenda_item_cong_date ON agenda_item (congregation_id, date) WHERE deleted_at IS NULL;

CREATE TABLE publication (                                        -- revisiones publicadas; solo se agregan filas
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  congregation_id integer NOT NULL REFERENCES congregation(id),
  rev             integer NOT NULL,
  action          text NOT NULL CHECK (action IN ('publish','revert','withdraw')),
  of_rev          integer,
  actor_id        integer REFERENCES app_user(id),
  at              timestamptz NOT NULL,
  withdrawn       boolean NOT NULL DEFAULT false,
  snapshot        jsonb NOT NULL,
  UNIQUE (congregation_id, rev)
);

CREATE TABLE replacement_case (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  item_id         uuid NOT NULL REFERENCES agenda_item(id),
  congregation_id integer NOT NULL REFERENCES congregation(id),
  status          text NOT NULL DEFAULT 'abierto' CHECK (status IN ('abierto','resuelto','sin_cobertura')),
  opened_by       integer REFERENCES app_user(id),
  opened_at       timestamptz NOT NULL,
  escalate_at     timestamptz NOT NULL,
  version         integer NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX one_open_case ON replacement_case (item_id) WHERE status = 'abierto';

CREATE TABLE assignment (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  item_id         uuid NOT NULL REFERENCES agenda_item(id),
  congregation_id integer NOT NULL REFERENCES congregation(id),
  assignee_id     integer NOT NULL REFERENCES app_user(id),
  status          text NOT NULL DEFAULT 'propuesta' CHECK (status IN ('propuesta','aceptada','rechazada','vencida')),
  due_at          timestamptz NOT NULL,
  case_id         integer REFERENCES replacement_case(id),
  created_by      integer REFERENCES app_user(id),
  created_at      timestamptz NOT NULL,
  version         integer NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX one_confirmed ON assignment (item_id) WHERE status = 'aceptada';   -- un único responsable confirmado
CREATE UNIQUE INDEX one_pending   ON assignment (item_id) WHERE status = 'propuesta';  -- una sola propuesta viva
CREATE INDEX assignment_assignee ON assignment (assignee_id);

CREATE TABLE exception_alert (                                    -- lo único que llega al pastor
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  case_id         integer NOT NULL UNIQUE REFERENCES replacement_case(id),   -- una sola excepción por caso
  congregation_id integer NOT NULL REFERENCES congregation(id),
  reason          text NOT NULL CHECK (reason IN ('sin_cobertura')),
  status          text NOT NULL DEFAULT 'abierta' CHECK (status IN ('abierta','atendida')),
  created_at      timestamptz NOT NULL,
  resolved_by     integer REFERENCES app_user(id)
);

CREATE TABLE pastoral_commitment (                                -- agenda privada de cada usuario
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner_id        integer NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  category        text NOT NULL,
  title           text NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  date            date NOT NULL,
  end_date        date,
  time            text NOT NULL DEFAULT '',
  finish          text NOT NULL DEFAULT '',
  congregation_id integer REFERENCES congregation(id),
  place           text NOT NULL DEFAULT '',
  notes           text NOT NULL DEFAULT '' CHECK (length(notes) <= 2000),
  done            boolean NOT NULL DEFAULT false,
  version         integer NOT NULL DEFAULT 1
);
CREATE INDEX pastoral_owner ON pastoral_commitment (owner_id, date);

CREATE TABLE audit_event (                                        -- quién hizo qué; sin secretos ni contenido íntimo
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at          timestamptz NOT NULL,
  actor_id    integer REFERENCES app_user(id),
  actor_label text NOT NULL,
  district_id integer REFERENCES district(id),
  action      text NOT NULL,
  label       text NOT NULL DEFAULT ''
);
CREATE INDEX audit_district ON audit_event (district_id, id DESC);
