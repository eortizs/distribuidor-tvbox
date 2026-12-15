-- UBICACIONES ENVIADAS POR WHATSAPP (usuarios registrados, sesiones legado y
-- negocios): registro de la última ubicación conocida por usuario.
--
-- Una fila por ubicación FIJA (dedupe por `message_id`) y UNA SOLA fila VIVA
-- por usuario (índice único parcial sobre `en_vivo`): las actualizaciones de
-- una ubicación en tiempo real actualizan esa fila (lat/lng y metadatos, con
-- `actualizaciones` incrementado) en lugar de acumular historial de migas.
-- Retención de 90 días y tope de 5 000 filas por tenant; la poda corre en la
-- función SECURITY DEFINER `podar_wa_ubicaciones` porque DELETE está
-- revocado a los roles de la app.
--
-- Aditivo e idempotente. AL FINAL de la cadena de despliegue (después de
-- apply-lector-qr, antes de verify-tenant-rls): `app_set_tenant_id` y
-- `app_tenant_ok` existen porque apply-tenants corre antes.

CREATE TABLE IF NOT EXISTS wa_ubicaciones (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id        uuid NOT NULL REFERENCES users(id),
  phone          text NOT NULL CHECK (phone ~ '^[0-9]{8,15}$'),
  push_name      text
                 CHECK (push_name IS NULL OR (char_length(push_name) BETWEEN 1 AND 80 AND push_name = btrim(push_name))),
  message_id     text,
  lat            double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng            double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  nombre         text CHECK (nombre IS NULL OR char_length(nombre) BETWEEN 1 AND 120),
  direccion      text CHECK (direccion IS NULL OR char_length(direccion) BETWEEN 1 AND 240),
  comentario     text CHECK (comentario IS NULL OR char_length(comentario) BETWEEN 1 AND 240),
  precision_m    integer CHECK (precision_m IS NULL OR precision_m >= 0),
  velocidad_mps  real CHECK (velocidad_mps IS NULL OR velocidad_mps >= 0),
  en_vivo        boolean NOT NULL DEFAULT false,
  actualizaciones integer NOT NULL DEFAULT 0 CHECK (actualizaciones >= 0),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS wa_ubicaciones_tenant_updated_idx
  ON wa_ubicaciones (tenant_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS wa_ubicaciones_tenant_user_updated_idx
  ON wa_ubicaciones (tenant_id, user_id, updated_at DESC);

-- Una sola fila viva (tiempo real) por usuario y tenant.
CREATE UNIQUE INDEX IF NOT EXISTS wa_ubicaciones_viva_uidx
  ON wa_ubicaciones (tenant_id, user_id)
  WHERE en_vivo;

-- Dedupe de redelivery de Baileys en ubicaciones fijas.
CREATE UNIQUE INDEX IF NOT EXISTS wa_ubicaciones_mensaje_uidx
  ON wa_ubicaciones (tenant_id, message_id)
  WHERE message_id IS NOT NULL AND NOT en_vivo;

DROP TRIGGER IF EXISTS set_tenant_id ON wa_ubicaciones;
CREATE TRIGGER set_tenant_id BEFORE INSERT ON wa_ubicaciones
  FOR EACH ROW EXECUTE FUNCTION app_set_tenant_id();

ALTER TABLE wa_ubicaciones ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON wa_ubicaciones;
CREATE POLICY tenant_isolation ON wa_ubicaciones
  USING (app_tenant_ok(tenant_id))
  WITH CHECK (app_tenant_ok(tenant_id));

GRANT SELECT, INSERT, UPDATE ON wa_ubicaciones TO speilink_app;
GRANT SELECT, INSERT, UPDATE ON wa_ubicaciones TO speilink_system;
-- El borrado solo ocurre por la poda (función SECURITY DEFINER de abajo).
REVOKE DELETE ON wa_ubicaciones FROM speilink_app;
REVOKE DELETE ON wa_ubicaciones FROM speilink_system;

-- Poda de ubicaciones: por antigüedad (`dias` sobre `updated_at`) y por tope
-- de filas por tenant (`max_filas`, conservando las más recientes). Falla
-- cerrado: sin `app.platform = 'on'` y sin `app.tenant_id` devuelve 0 y no
-- borra nada. En contexto de plataforma alcanza a todos los tenants; con
-- contexto de tenant, solo al suyo.
CREATE OR REPLACE FUNCTION podar_wa_ubicaciones(dias integer, max_filas integer)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  plataforma boolean := COALESCE(NULLIF(current_setting('app.platform', true), ''), 'off') = 'on';
  tenant_actual uuid := NULLIF(current_setting('app.tenant_id', true), '')::uuid;
  borradas integer := 0;
  filas integer := 0;
BEGIN
  IF NOT plataforma AND tenant_actual IS NULL THEN
    RETURN 0;
  END IF;

  IF dias IS NOT NULL AND dias >= 1 THEN
    IF plataforma THEN
      DELETE FROM wa_ubicaciones
       WHERE updated_at < now() - (dias * interval '1 day');
    ELSIF tenant_actual IS NOT NULL THEN
      DELETE FROM wa_ubicaciones
       WHERE tenant_id = tenant_actual
         AND updated_at < now() - (dias * interval '1 day');
    END IF;
    GET DIAGNOSTICS filas = ROW_COUNT;
    borradas := borradas + filas;
  END IF;

  IF max_filas IS NULL OR max_filas < 1 THEN
    RETURN borradas;
  END IF;

  IF plataforma THEN
    DELETE FROM wa_ubicaciones
     WHERE id IN (
       SELECT id
         FROM (
           SELECT id,
                  row_number() OVER (
                    PARTITION BY tenant_id
                    ORDER BY updated_at DESC, id DESC
                  ) AS rn
             FROM wa_ubicaciones
         ) clasificadas
        WHERE rn > max_filas
     );
  ELSIF tenant_actual IS NOT NULL THEN
    DELETE FROM wa_ubicaciones
     WHERE tenant_id = tenant_actual
       AND id IN (
         SELECT id
           FROM wa_ubicaciones
          WHERE tenant_id = tenant_actual
          ORDER BY updated_at DESC, id DESC
          OFFSET max_filas
       );
  END IF;
  GET DIAGNOSTICS filas = ROW_COUNT;
  RETURN borradas + filas;
END;
$$;

REVOKE ALL ON FUNCTION podar_wa_ubicaciones(integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION podar_wa_ubicaciones(integer, integer) TO speilink_app;
GRANT EXECUTE ON FUNCTION podar_wa_ubicaciones(integer, integer) TO speilink_system;
