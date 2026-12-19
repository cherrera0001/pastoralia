-- HU-ACCESOS: invitaciones con vencimiento, trazabilidad de quién otorgó/revocó, y reautenticación para acciones críticas.
ALTER TABLE app_user DROP CONSTRAINT app_user_status_check;
ALTER TABLE app_user ADD CONSTRAINT app_user_status_check CHECK (status IN ('Pendiente','Activo','Suspendido','Revocado'));
ALTER TABLE app_user
  ADD COLUMN invited_by         integer REFERENCES app_user(id),
  ADD COLUMN invited_at         timestamptz,
  ADD COLUMN invite_expires_at  timestamptz,
  ADD COLUMN accepted_at        timestamptz,
  ADD COLUMN revoked_by         integer REFERENCES app_user(id),
  ADD COLUMN revoked_at         timestamptz;
ALTER TABLE session ADD COLUMN auth_at timestamptz;          -- momento de la última autenticación real con Google
UPDATE session SET auth_at = created_at;
ALTER TABLE oidc_flow ADD COLUMN reauth boolean NOT NULL DEFAULT false;   -- ingreso forzado (prompt=login) para acciones críticas
