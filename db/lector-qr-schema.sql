-- LECTOR DE QR POR WHATSAPP (/modulos/generador-qr): registro APÉNDICE-SOLO
-- de cada lectura exitosa del QR del generador.
--
-- Una fila por lectura, SIN deduplicación: guarda el teléfono canónico
-- (dígitos), el nombre visible del remitente (pushName de WhatsApp → perfil
-- → «Sin nombre»; el repositorio lo acota a 80), el código leído (contrato
-- del generador: 8 caracteres [A-Za-z0-9] con al menos una mayúscula y una
-- minúscula) y la fecha. El propietario del tenant la ve en el módulo.
--
-- Tope de 5 000 filas por tenant: el repositorio inserta bajo advisory lock
-- por tenant y poda las más viejas en la misma transacción llamando a
-- `podar_qr_lecturas(max_filas)`. Como UPDATE y DELETE están revocados a los
-- roles de la app (apéndice-solo), la poda vive en una función
-- SECURITY DEFINER que solo borra filas del tenant del contexto
-- (`app.tenant_id`) más allá del tope: la app no puede editar ni borrar
-- lecturas a mano.
--
-- Aditivo e idempotente. AL FINAL de la cadena de despliegue (después de
-- apply-renewal-stuck, antes de verify-tenant-rls): `app_set_tenant_id` y
-- `app_tenant_ok` existen porque apply-tenants corre antes.

CREATE TABLE IF NOT EXISTS qr_lecturas (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id    uuid REFERENCES users(id),
  phone      text NOT NULL CHECK (phone ~ '^[0-9]{8,15}$'),
  push_name  text
             CHECK (push_name IS NULL OR (char_length(push_name) BETWEEN 1 AND 80 AND push_name = btrim(push_name))),
  codigo     text NOT NULL
             CHECK (codigo ~ '^[A-Za-z0-9]{8}$' AND codigo ~ '[A-Z]' AND codigo ~ '[a-z]'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS qr_lecturas_tenant_created_idx
  ON qr_lecturas (tenant_id, created_at DESC);

DROP TRIGGER IF EXISTS set_tenant_id ON qr_lecturas;
CREATE TRIGGER set_tenant_id BEFORE INSERT ON qr_lecturas
  FOR EACH ROW EXECUTE FUNCTION app_set_tenant_id();

ALTER TABLE qr_lecturas ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON qr_lecturas;
CREATE POLICY tenant_isolation ON qr_lecturas
  USING (app_tenant_ok(tenant_id))
  WITH CHECK (app_tenant_ok(tenant_id));

GRANT SELECT, INSERT ON qr_lecturas TO speilink_app;
GRANT SELECT, INSERT ON qr_lecturas TO speilink_system;
-- Apéndice-solo: una lectura no se edita ni se borra desde la app. La poda
-- por tope corre por la función SECURITY DEFINER de abajo.
REVOKE UPDATE, DELETE ON qr_lecturas FROM speilink_app;
REVOKE UPDATE, DELETE ON qr_lecturas FROM speilink_system;

-- Poda de las lecturas más viejas del tenant del contexto (más allá de
-- `max_filas`), ejecutada por el dueño de la tabla porque DELETE está
-- revocado a la app. Filtra SIEMPRE por `app.tenant_id`: nunca cruza tenants.
CREATE OR REPLACE FUNCTION podar_qr_lecturas(max_filas integer)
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
  DELETE FROM qr_lecturas
   WHERE tenant_id = tenant_actual
     AND id IN (
       SELECT id
         FROM qr_lecturas
        WHERE tenant_id = tenant_actual
        ORDER BY created_at DESC, id DESC
        OFFSET max_filas
     );
  GET DIAGNOSTICS borradas = ROW_COUNT;
  RETURN borradas;
END;
$$;

REVOKE ALL ON FUNCTION podar_qr_lecturas(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION podar_qr_lecturas(integer) TO speilink_app;
GRANT EXECUTE ON FUNCTION podar_qr_lecturas(integer) TO speilink_system;
