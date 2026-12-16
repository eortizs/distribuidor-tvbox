-- RELOJ CHECADOR (/modulos/reloj-checador): puntos de acceso con QR de token
-- opaco y bitácora de registros de acceso por QR y por ubicación de WhatsApp.
--
-- Tres tablas:
--   reloj_puntos_acceso — punto físico con nombre, coordenadas opcionales,
--     código de soporte (6 base62, único GLOBAL) y compare-and-swap por
--     `version`. Sin DELETE: se desactiva con `activo = false`.
--   reloj_tokens — QR emitido por punto: token opaco de 12 base62 (único
--     GLOBAL), vigencia 10 min y `usos` (tope 20 trabajadores por código).
--     El repositorio reutiliza el token vigente emitido hace < 30 s y poda
--     los expirados con `podar_reloj_tokens` (DELETE revocado a la app).
--   reloj_registros — bitácora APÉNDICE-SOLO: cada acceso con fecha/hora,
--     método (qr | ubicacion), identidad (user_id + phone + push_name +
--     username) y coordenadas. Por QR guarda las coords del punto de acceso;
--     por ubicación las del trabajador (punto_acceso_id NULL = «Ubicación
--     libre»). Únicos parciales: UN registro por teléfono por código y dedupe
--     de redelivery por `message_id`. Tope de 250 000 filas por tenant con
--     poda de las más viejas vía `podar_reloj_registros` (UPDATE/DELETE
--     revocados a la app).
--
-- Patrón de la casa: tenant_id + trigger `app_set_tenant_id` + RLS
-- `tenant_isolation` + grants explícitos. Aditivo e idempotente. AL FINAL de
-- la cadena de despliegue (después de apply-wa-ubicaciones, antes de
-- verify-tenant-rls): `app_set_tenant_id` y `app_tenant_ok` existen porque
-- apply-tenants corre antes.

CREATE TABLE IF NOT EXISTS reloj_puntos_acceso (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  codigo      text NOT NULL CHECK (codigo ~ '^[A-Za-z0-9]{6}$'),
  nombre      text NOT NULL CHECK (char_length(nombre) BETWEEN 1 AND 80),
  lat         double precision CHECK (lat IS NULL OR lat BETWEEN -90 AND 90),
  lng         double precision CHECK (lng IS NULL OR lng BETWEEN -180 AND 180),
  CONSTRAINT reloj_puntos_coords_par_chk CHECK ((lat IS NULL) = (lng IS NULL)),
  activo      boolean NOT NULL DEFAULT true,
  version     bigint NOT NULL DEFAULT 1,
  created_by  uuid REFERENCES users(id),
  updated_by  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Código de soporte único GLOBAL (identifica el punto ante soporte aunque
-- cambie de tenant nunca: los puntos no migran).
CREATE UNIQUE INDEX IF NOT EXISTS reloj_puntos_codigo_uidx
  ON reloj_puntos_acceso (codigo);

CREATE INDEX IF NOT EXISTS reloj_puntos_tenant_nombre_idx
  ON reloj_puntos_acceso (tenant_id, activo, nombre);

DROP TRIGGER IF EXISTS set_tenant_id ON reloj_puntos_acceso;
CREATE TRIGGER set_tenant_id BEFORE INSERT ON reloj_puntos_acceso
  FOR EACH ROW EXECUTE FUNCTION app_set_tenant_id();

ALTER TABLE reloj_puntos_acceso ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON reloj_puntos_acceso;
CREATE POLICY tenant_isolation ON reloj_puntos_acceso
  USING (app_tenant_ok(tenant_id))
  WITH CHECK (app_tenant_ok(tenant_id));

GRANT SELECT, INSERT, UPDATE ON reloj_puntos_acceso TO speilink_app;
GRANT SELECT, INSERT, UPDATE ON reloj_puntos_acceso TO speilink_system;
-- Un punto no se borra: se desactiva (activo = false).
REVOKE DELETE ON reloj_puntos_acceso FROM speilink_app;
REVOKE DELETE ON reloj_puntos_acceso FROM speilink_system;

CREATE TABLE IF NOT EXISTS reloj_tokens (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  punto_acceso_id uuid NOT NULL REFERENCES reloj_puntos_acceso(id) ON DELETE CASCADE,
  token           text NOT NULL UNIQUE CHECK (token ~ '^[A-Za-z0-9]{12}$'),
  emitido_at      timestamptz NOT NULL DEFAULT now(),
  expira_at       timestamptz NOT NULL,
  usos            integer NOT NULL DEFAULT 0 CHECK (usos >= 0)
);

CREATE INDEX IF NOT EXISTS reloj_tokens_punto_emitido_idx
  ON reloj_tokens (tenant_id, punto_acceso_id, emitido_at DESC);

CREATE INDEX IF NOT EXISTS reloj_tokens_expira_idx
  ON reloj_tokens (expira_at);

DROP TRIGGER IF EXISTS set_tenant_id ON reloj_tokens;
CREATE TRIGGER set_tenant_id BEFORE INSERT ON reloj_tokens
  FOR EACH ROW EXECUTE FUNCTION app_set_tenant_id();

ALTER TABLE reloj_tokens ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON reloj_tokens;
CREATE POLICY tenant_isolation ON reloj_tokens
  USING (app_tenant_ok(tenant_id))
  WITH CHECK (app_tenant_ok(tenant_id));

GRANT SELECT, INSERT, UPDATE ON reloj_tokens TO speilink_app;
GRANT SELECT, INSERT, UPDATE ON reloj_tokens TO speilink_system;
-- Los tokens vencidos los poda `podar_reloj_tokens` (SECURITY DEFINER).
REVOKE DELETE ON reloj_tokens FROM speilink_app;
REVOKE DELETE ON reloj_tokens FROM speilink_system;

-- Poda de tokens EXPIRADOS del tenant del contexto; con `app.platform='on'`,
-- de todos los tenants. Fail-closed: sin contexto devuelve 0 y no borra nada.
CREATE OR REPLACE FUNCTION podar_reloj_tokens()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  plataforma boolean := COALESCE(NULLIF(current_setting('app.platform', true), ''), 'off') = 'on';
  tenant_actual uuid := NULLIF(current_setting('app.tenant_id', true), '')::uuid;
  borradas integer := 0;
BEGIN
  IF NOT plataforma AND tenant_actual IS NULL THEN
    RETURN 0;
  END IF;

  IF plataforma THEN
    DELETE FROM reloj_tokens WHERE expira_at < now();
  ELSE
    DELETE FROM reloj_tokens
     WHERE tenant_id = tenant_actual
       AND expira_at < now();
  END IF;
  GET DIAGNOSTICS borradas = ROW_COUNT;
  RETURN borradas;
END;
$$;

REVOKE ALL ON FUNCTION podar_reloj_tokens() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION podar_reloj_tokens() TO speilink_app;
GRANT EXECUTE ON FUNCTION podar_reloj_tokens() TO speilink_system;

CREATE TABLE IF NOT EXISTS reloj_registros (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  punto_acceso_id uuid REFERENCES reloj_puntos_acceso(id) ON DELETE SET NULL,
  metodo          text NOT NULL CHECK (metodo IN ('qr', 'ubicacion')),
  token           text CHECK (token IS NULL OR token ~ '^[A-Za-z0-9]{12}$'),
  qr_emitido_at   timestamptz,
  user_id         uuid NOT NULL REFERENCES users(id),
  phone           text NOT NULL CHECK (phone ~ '^[0-9]{8,15}$'),
  push_name       text
                  CHECK (push_name IS NULL OR (char_length(push_name) BETWEEN 1 AND 80 AND push_name = btrim(push_name))),
  username        text CHECK (username IS NULL OR char_length(username) BETWEEN 1 AND 200),
  lat             double precision CHECK (lat IS NULL OR lat BETWEEN -90 AND 90),
  lng             double precision CHECK (lng IS NULL OR lng BETWEEN -180 AND 180),
  precision_m     integer CHECK (precision_m IS NULL OR precision_m >= 0),
  message_id      text,
  registrado_at   timestamptz NOT NULL DEFAULT now(),
  -- El token SOLO viaja en registros por QR; por ubicación es NULL.
  CONSTRAINT reloj_registros_metodo_token_chk
    CHECK ((metodo = 'qr') = (token IS NOT NULL))
);

-- UN registro por teléfono por código emitido (decision 3 del plan).
CREATE UNIQUE INDEX IF NOT EXISTS reloj_registros_token_phone_uidx
  ON reloj_registros (tenant_id, token, phone)
  WHERE token IS NOT NULL;

-- Dedupe de redelivery de Baileys (ubicación reenviada con el mismo stanza id).
CREATE UNIQUE INDEX IF NOT EXISTS reloj_registros_mensaje_uidx
  ON reloj_registros (tenant_id, message_id)
  WHERE message_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS reloj_registros_tenant_fecha_idx
  ON reloj_registros (tenant_id, registrado_at DESC);

CREATE INDEX IF NOT EXISTS reloj_registros_tenant_phone_idx
  ON reloj_registros (tenant_id, phone, registrado_at DESC);

CREATE INDEX IF NOT EXISTS reloj_registros_tenant_punto_idx
  ON reloj_registros (tenant_id, punto_acceso_id, registrado_at DESC);

DROP TRIGGER IF EXISTS set_tenant_id ON reloj_registros;
CREATE TRIGGER set_tenant_id BEFORE INSERT ON reloj_registros
  FOR EACH ROW EXECUTE FUNCTION app_set_tenant_id();

ALTER TABLE reloj_registros ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON reloj_registros;
CREATE POLICY tenant_isolation ON reloj_registros
  USING (app_tenant_ok(tenant_id))
  WITH CHECK (app_tenant_ok(tenant_id));

GRANT SELECT, INSERT ON reloj_registros TO speilink_app;
GRANT SELECT, INSERT ON reloj_registros TO speilink_system;
-- Apéndice-solo: un registro no se edita ni se borra desde la app. La poda
-- por tope corre por la función SECURITY DEFINER de abajo.
REVOKE UPDATE, DELETE ON reloj_registros FROM speilink_app;
REVOKE UPDATE, DELETE ON reloj_registros FROM speilink_system;

-- Poda de los registros más viejos del tenant del contexto (más allá de
-- `max_filas`, conservando los recientes por `registrado_at`), ejecutada por
-- el dueño de la tabla porque DELETE está revocado a la app. Filtra SIEMPRE
-- por `app.tenant_id`: nunca cruza tenants. Fail-closed sin contexto.
CREATE OR REPLACE FUNCTION podar_reloj_registros(max_filas integer)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  tenant_actual uuid := NULLIF(current_setting('app.tenant_id', true), '')::uuid;
  borradas integer := 0;
BEGIN
  IF tenant_actual IS NULL OR max_filas IS NULL OR max_filas < 1 THEN
    RETURN 0;
  END IF;
  DELETE FROM reloj_registros
   WHERE tenant_id = tenant_actual
     AND id IN (
       SELECT id
         FROM reloj_registros
        WHERE tenant_id = tenant_actual
        ORDER BY registrado_at DESC, id DESC
        OFFSET max_filas
     );
  GET DIAGNOSTICS borradas = ROW_COUNT;
  RETURN borradas;
END;
$$;

REVOKE ALL ON FUNCTION podar_reloj_registros(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION podar_reloj_registros(integer) TO speilink_app;
GRANT EXECUTE ON FUNCTION podar_reloj_registros(integer) TO speilink_system;
