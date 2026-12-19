-- Dispositivos de la app Android «Reloj Checador Pro» (plan
-- 1797623144618-reloj-checador-pro-android.md): tokens de dispositivo con
-- los que la app llama a la API aditiva /api/reloj-pro/v1/*. El token de
-- dispositivo vive SOLO como hash (sha256 hex, UNIQUE): el plano jamás se
-- guarda. AL FINAL de la cadena de despliegue: después de
-- apply-reloj-checador-lite.mjs, antes de scripts/verify-tenant-rls.mjs.
-- Idempotente.

CREATE TABLE IF NOT EXISTS reloj_pro_devices (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash    text NOT NULL UNIQUE,
  device_name   text,
  platform      text NOT NULL DEFAULT 'android',
  app_version   text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_used_at  timestamptz,
  expires_at    timestamptz NOT NULL,
  revoked_at    timestamptz,
  CONSTRAINT reloj_pro_devices_name_chk
    CHECK (device_name IS NULL OR char_length(btrim(device_name)) BETWEEN 1 AND 120),
  CONSTRAINT reloj_pro_devices_platform_chk
    CHECK (char_length(btrim(platform)) BETWEEN 1 AND 40)
);

CREATE INDEX IF NOT EXISTS reloj_pro_devices_tenant_user_idx
  ON reloj_pro_devices (tenant_id, user_id);

CREATE INDEX IF NOT EXISTS reloj_pro_devices_user_revoked_idx
  ON reloj_pro_devices (user_id, revoked_at);

DROP TRIGGER IF EXISTS set_tenant_id ON reloj_pro_devices;
CREATE TRIGGER set_tenant_id BEFORE INSERT ON reloj_pro_devices
  FOR EACH ROW EXECUTE FUNCTION app_set_tenant_id();

ALTER TABLE reloj_pro_devices ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON reloj_pro_devices;
CREATE POLICY tenant_isolation ON reloj_pro_devices
  USING (app_tenant_ok(tenant_id))
  WITH CHECK (app_tenant_ok(tenant_id));

GRANT SELECT, INSERT, UPDATE ON reloj_pro_devices TO speilink_app;
GRANT SELECT, INSERT, UPDATE ON reloj_pro_devices TO speilink_system;
REVOKE DELETE ON reloj_pro_devices FROM speilink_app;
REVOKE DELETE ON reloj_pro_devices FROM speilink_system;
