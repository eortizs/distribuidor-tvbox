-- RELOJ CHECADOR: TERCER FACTOR «BLINDADO» (plan
-- .kilo/plans/1797403405743-reloj-checador-tercer-factor-blindado.md).
--
-- Aditiva e idempotente, AL FINAL de la cadena (después de
-- apply-reloj-checador-modo.mjs, antes de verify-tenant-rls.mjs).
--
-- Piezas:
--   reloj_puntos_acceso — el CHECK de modo se recrea con ('doble','simple',
--     'blindado'); los puntos existentes no cambian (nada se debilita).
--   reloj_trabajadores — padrón propio: alta/baja del dueño, dispositivo
--     enrolado (llave pública JWK + huella), consentimiento, PIN del kiosco
--     (scrypt con bloqueo tras reintentos) y CAS por version. Sin DELETE.
--   reloj_enlaces — enlace efímero de un solo uso: SOLO el sha256 del token
--     se guarda (el crudo nunca toca BD), sesión de captura y reto firmado,
--     estados emitido→abierto→confirmado/vencido/anulado. UPDATE permitido
--     (transiciones), DELETE revocado + poda fail-closed.
--   reloj_intentos — bitácora APÉNDICE-SOLO de intentos rechazados (audit).
--   reloj_kioscos — enlace público de kiosco por punto: token sha256 único,
--     revocable (sin DELETE).
--   reloj_selfies — UNA selfie por registro: ruta, sha256, bytes; la purga
--     la hace `podar_reloj_selfies(dias)` (devuelve las filas borradas para
--     que el tick de Node unlink el binario). El registro queda con su
--     selfie_sha256 para siempre: la evidencia hash sobrevive al binario.
--   reloj_cadena — ANCLA de la cadena de integridad (una fila por tenant):
--     ultimo_id/ultimo_hash/total/podados. Sobrevive a la poda de la
--     bitácora: la verificación arranca del ancla y reporta los podados.
--   reloj_registros — evidencia del blindado (nivel, enlace, dispositivo,
--     altitud/IP/anomalías/selfie/firma) + hash/hash_anterior de la cadena,
--     y el CHECK de metodo se recrea con ('qr','ubicacion','manual',
--     'kiosco'). Backfill de la cadena para TODOS los registros existentes
--     (rol dueño, una pasada) y `podar_reloj_registros` recreada para
--     actualizar el ancla dentro de la poda.
--   notifications.kind — nuevo kind `reloj_alerta` (campana de bloqueos).
--
-- FORMATO DE LA CADENA (contrato compartido con
-- src/server/reloj-checador/cadena.ts — cambiarlo rompe la verificación):
--   canon = 'v1|' || tenant_id || registro_id || user_id || phone || metodo
--     || COALESCE(nivel,'') || COALESCE(punto_acceso_id,'') || COALESCE(token,'')
--     || COALESCE(floor(lat*1e6+0.5)::text,'') || COALESCE(floor(lng*1e6+0.5)::text,'')
--     || COALESCE(precision_m::text,'') || COALESCE(floor(altitud_m*100+0.5)::text,'')
--     || COALESCE(distancia_m::text,'') || ISO-UTC-ms(registrado_at)
--     || COALESCE(selfie_sha256,'') || COALESCE(hash_anterior,'')
--   hash = sha256 hex del canon. Los enteros se redondean con
--   floor(x + 0.5) — el ÚNICO redondeo bit-exact idéntico en PG y en
--   TypeScript (`round(float8)` de PG rompe empates a la par y
--   Math.round de JS hacia arriba: ni uno ni otro sirve de puente).
--   registrado_at se guarda SIEMPRE con precisión de milisegundos (el insert
--   de cadena toma now() en TS, lo formatea ISO ms y lo reinserta), de modo
--   que to_char(...MS"Z") y Date.toISOString() producen el mismo string.

ALTER TABLE reloj_puntos_acceso DROP CONSTRAINT IF EXISTS reloj_puntos_modo_chk;
ALTER TABLE reloj_puntos_acceso
  ADD CONSTRAINT reloj_puntos_modo_chk
  CHECK (modo_validacion IN ('doble', 'simple', 'blindado'));

-- ---------------------------------------------------------------- padrón --
CREATE TABLE IF NOT EXISTS reloj_trabajadores (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id               uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id                 uuid NOT NULL REFERENCES users(id),
  phone                   text NOT NULL CHECK (phone ~ '^[0-9]{8,15}$'),
  activo                  boolean NOT NULL DEFAULT true,
  pin_hash                text CHECK (pin_hash IS NULL OR char_length(pin_hash) BETWEEN 20 AND 400),
  pin_intentos            integer NOT NULL DEFAULT 0 CHECK (pin_intentos >= 0),
  pin_bloqueado_hasta     timestamptz,
  dispositivo_llave_publica jsonb CHECK (dispositivo_llave_publica IS NULL OR dispositivo_llave_publica ? 'kty'),
  dispositivo_huella      text CHECK (dispositivo_huella IS NULL OR char_length(dispositivo_huella) BETWEEN 16 AND 128),
  dispositivo_enrolado_at timestamptz,
  consentimiento_at       timestamptz,
  consentimiento_version  text CHECK (consentimiento_version IS NULL OR char_length(consentimiento_version) BETWEEN 1 AND 20),
  consentimiento_ip       text CHECK (consentimiento_ip IS NULL OR char_length(consentimiento_ip) BETWEEN 7 AND 64),
  version                 bigint NOT NULL DEFAULT 1,
  created_by              uuid REFERENCES users(id),
  updated_by              uuid REFERENCES users(id),
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now()
);

-- UNA fila de padrón por trabajador (por tenant).
CREATE UNIQUE INDEX IF NOT EXISTS reloj_trabajadores_user_uidx
  ON reloj_trabajadores (tenant_id, user_id);

CREATE INDEX IF NOT EXISTS reloj_trabajadores_tenant_activo_idx
  ON reloj_trabajadores (tenant_id, activo, created_at DESC);

DROP TRIGGER IF EXISTS set_tenant_id ON reloj_trabajadores;
CREATE TRIGGER set_tenant_id BEFORE INSERT ON reloj_trabajadores
  FOR EACH ROW EXECUTE FUNCTION app_set_tenant_id();

ALTER TABLE reloj_trabajadores ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON reloj_trabajadores;
CREATE POLICY tenant_isolation ON reloj_trabajadores
  USING (app_tenant_ok(tenant_id))
  WITH CHECK (app_tenant_ok(tenant_id));

GRANT SELECT, INSERT, UPDATE ON reloj_trabajadores TO speilink_app;
GRANT SELECT, INSERT, UPDATE ON reloj_trabajadores TO speilink_system;
-- Un trabajador no se borra: se desactiva (activo = false) y su historial
-- de bitácora sigue referenciándolo.
REVOKE DELETE ON reloj_trabajadores FROM speilink_app;
REVOKE DELETE ON reloj_trabajadores FROM speilink_system;

-- ----------------------------------------------------------- enlaces ------
CREATE TABLE IF NOT EXISTS reloj_enlaces (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  token_sha256    text NOT NULL UNIQUE CHECK (token_sha256 ~ '^[0-9a-f]{64}$'),
  user_id         uuid NOT NULL REFERENCES users(id),
  phone           text NOT NULL CHECK (phone ~ '^[0-9]{8,15}$'),
  punto_acceso_id uuid NOT NULL REFERENCES reloj_puntos_acceso(id) ON DELETE CASCADE,
  qr_token        text NOT NULL CHECK (qr_token ~ '^[A-Za-z0-9]{12}$'),
  qr_emitido_at   timestamptz NOT NULL,
  emitido_at      timestamptz NOT NULL DEFAULT now(),
  expira_at       timestamptz NOT NULL,
  abierto_at      timestamptz,
  sesion_sha256   text CHECK (sesion_sha256 IS NULL OR sesion_sha256 ~ '^[0-9a-f]{64}$'),
  sesion_expira_at timestamptz,
  reto            text CHECK (reto IS NULL OR char_length(reto) BETWEEN 16 AND 128),
  reto_expira_at  timestamptz,
  estado          text NOT NULL DEFAULT 'emitido'
                  CHECK (estado IN ('emitido', 'abierto', 'confirmado', 'vencido', 'anulado')),
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS reloj_enlaces_tenant_phone_idx
  ON reloj_enlaces (tenant_id, phone, emitido_at DESC);

CREATE INDEX IF NOT EXISTS reloj_enlaces_estado_idx
  ON reloj_enlaces (tenant_id, estado, expira_at);

DROP TRIGGER IF EXISTS set_tenant_id ON reloj_enlaces;
CREATE TRIGGER set_tenant_id BEFORE INSERT ON reloj_enlaces
  FOR EACH ROW EXECUTE FUNCTION app_set_tenant_id();

ALTER TABLE reloj_enlaces ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON reloj_enlaces;
CREATE POLICY tenant_isolation ON reloj_enlaces
  USING (app_tenant_ok(tenant_id))
  WITH CHECK (app_tenant_ok(tenant_id));

GRANT SELECT, INSERT, UPDATE ON reloj_enlaces TO speilink_app;
GRANT SELECT, INSERT, UPDATE ON reloj_enlaces TO speilink_system;
-- Las transiciones son UPDATE; la poda de vencidos/anulados corre por la
-- función SECURITY DEFINER.
REVOKE DELETE ON reloj_enlaces FROM speilink_app;
REVOKE DELETE ON reloj_enlaces FROM speilink_system;

-- Poda de enlaces terminales VIEJOS del tenant del contexto (confirmados
--/vencidos/anulados más allá de `dias` y con tope `max_filas`). Los activos
-- (emitido/abierto) jamás se borran. Fail-closed sin contexto.
CREATE OR REPLACE FUNCTION podar_reloj_enlaces(dias integer, max_filas integer)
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
  IF (NOT plataforma AND tenant_actual IS NULL) OR dias IS NULL OR dias < 1
     OR max_filas IS NULL OR max_filas < 1 THEN
    RETURN 0;
  END IF;

  DELETE FROM reloj_enlaces
   WHERE id IN (
     SELECT id FROM reloj_enlaces
      WHERE estado IN ('confirmado', 'vencido', 'anulado')
        AND emitido_at < now() - (dias || ' days')::interval
        AND (plataforma OR tenant_id = tenant_actual)
      ORDER BY emitido_at ASC
      LIMIT max_filas
   );
  GET DIAGNOSTICS borradas = ROW_COUNT;
  RETURN borradas;
END;
$$;

REVOKE ALL ON FUNCTION podar_reloj_enlaces(integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION podar_reloj_enlaces(integer, integer) TO speilink_app;
GRANT EXECUTE ON FUNCTION podar_reloj_enlaces(integer, integer) TO speilink_system;

-- ----------------------------------------------------------- intentos ------
CREATE TABLE IF NOT EXISTS reloj_intentos (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id         uuid REFERENCES users(id),
  phone           text CHECK (phone IS NULL OR phone ~ '^[0-9]{8,15}$'),
  punto_acceso_id uuid REFERENCES reloj_puntos_acceso(id) ON DELETE SET NULL,
  enlace_id       uuid REFERENCES reloj_enlaces(id) ON DELETE SET NULL,
  motivo          text NOT NULL CHECK (char_length(motivo) BETWEEN 1 AND 60),
  senales         jsonb,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS reloj_intentos_tenant_fecha_idx
  ON reloj_intentos (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS reloj_intentos_tenant_phone_idx
  ON reloj_intentos (tenant_id, phone, created_at DESC);

DROP TRIGGER IF EXISTS set_tenant_id ON reloj_intentos;
CREATE TRIGGER set_tenant_id BEFORE INSERT ON reloj_intentos
  FOR EACH ROW EXECUTE FUNCTION app_set_tenant_id();

ALTER TABLE reloj_intentos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON reloj_intentos;
CREATE POLICY tenant_isolation ON reloj_intentos
  USING (app_tenant_ok(tenant_id))
  WITH CHECK (app_tenant_ok(tenant_id));

GRANT SELECT, INSERT ON reloj_intentos TO speilink_app;
GRANT SELECT, INSERT ON reloj_intentos TO speilink_system;
-- Apéndice-solo: un intento rechazado no se edita ni se borra desde la app.
REVOKE UPDATE, DELETE ON reloj_intentos FROM speilink_app;
REVOKE UPDATE, DELETE ON reloj_intentos FROM speilink_system;

-- Poda por antigüedad y tope (el dueño de la tabla ejecuta el DELETE).
CREATE OR REPLACE FUNCTION podar_reloj_intentos(dias integer, max_filas integer)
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
  IF (NOT plataforma AND tenant_actual IS NULL) OR dias IS NULL OR dias < 1
     OR max_filas IS NULL OR max_filas < 1 THEN
    RETURN 0;
  END IF;

  DELETE FROM reloj_intentos
   WHERE id IN (
     SELECT id FROM reloj_intentos
      WHERE (plataforma OR tenant_id = tenant_actual)
        AND (
          created_at < now() - (dias || ' days')::interval
          OR id IN (
            SELECT id FROM reloj_intentos
             WHERE (plataforma OR tenant_id = tenant_actual)
             ORDER BY created_at DESC, id DESC
             OFFSET max_filas
          )
        )
   );
  GET DIAGNOSTICS borradas = ROW_COUNT;
  RETURN borradas;
END;
$$;

REVOKE ALL ON FUNCTION podar_reloj_intentos(integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION podar_reloj_intentos(integer, integer) TO speilink_app;
GRANT EXECUTE ON FUNCTION podar_reloj_intentos(integer, integer) TO speilink_system;

-- ------------------------------------------------------------ kioscos ------
CREATE TABLE IF NOT EXISTS reloj_kioscos (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  punto_acceso_id uuid NOT NULL REFERENCES reloj_puntos_acceso(id) ON DELETE CASCADE,
  token_sha256    text NOT NULL UNIQUE CHECK (token_sha256 ~ '^[0-9a-f]{64}$'),
  activo          boolean NOT NULL DEFAULT true,
  creado_por      uuid REFERENCES users(id),
  revocado_at     timestamptz,
  ultimo_uso_at   timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS reloj_kioscos_tenant_punto_idx
  ON reloj_kioscos (tenant_id, punto_acceso_id);

DROP TRIGGER IF EXISTS set_tenant_id ON reloj_kioscos;
CREATE TRIGGER set_tenant_id BEFORE INSERT ON reloj_kioscos
  FOR EACH ROW EXECUTE FUNCTION app_set_tenant_id();

ALTER TABLE reloj_kioscos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON reloj_kioscos;
CREATE POLICY tenant_isolation ON reloj_kioscos
  USING (app_tenant_ok(tenant_id))
  WITH CHECK (app_tenant_ok(tenant_id));

GRANT SELECT, INSERT, UPDATE ON reloj_kioscos TO speilink_app;
GRANT SELECT, INSERT, UPDATE ON reloj_kioscos TO speilink_system;
-- Un kiosco no se borra: se revoca (activo = false + revocado_at).
REVOKE DELETE ON reloj_kioscos FROM speilink_app;
REVOKE DELETE ON reloj_kioscos FROM speilink_system;

-- ------------------------------------------------------------- selfies -----
CREATE TABLE IF NOT EXISTS reloj_selfies (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  registro_id uuid NOT NULL UNIQUE REFERENCES reloj_registros(id) ON DELETE CASCADE,
  ruta        text NOT NULL CHECK (char_length(ruta) BETWEEN 1 AND 300),
  sha256      text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  bytes       integer NOT NULL CHECK (bytes > 0),
  created_at  timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS set_tenant_id ON reloj_selfies;
CREATE TRIGGER set_tenant_id BEFORE INSERT ON reloj_selfies
  FOR EACH ROW EXECUTE FUNCTION app_set_tenant_id();

ALTER TABLE reloj_selfies ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON reloj_selfies;
CREATE POLICY tenant_isolation ON reloj_selfies
  USING (app_tenant_ok(tenant_id))
  WITH CHECK (app_tenant_ok(tenant_id));

GRANT SELECT, INSERT ON reloj_selfies TO speilink_app;
GRANT SELECT, INSERT ON reloj_selfies TO speilink_system;
-- La purga (fila + binario) corre por `podar_reloj_selfies` y el tick de
-- Node; ni UPDATE ni DELETE desde la app.
REVOKE UPDATE, DELETE ON reloj_selfies FROM speilink_app;
REVOKE UPDATE, DELETE ON reloj_selfies FROM speilink_system;

-- Purga de selfies VENCIDAS: borra las filas y DEVUELVE (registro_id, ruta)
-- de las borradas para que el tick de Node unlink el binario del disco. La
-- columna `selfie_sha256` del registro sobrevive: la evidencia hash queda.
CREATE OR REPLACE FUNCTION podar_reloj_selfies(dias integer)
RETURNS TABLE(registro_id uuid, ruta_archivo text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  plataforma boolean := COALESCE(NULLIF(current_setting('app.platform', true), ''), 'off') = 'on';
  tenant_actual uuid := NULLIF(current_setting('app.tenant_id', true), '')::uuid;
BEGIN
  IF (NOT plataforma AND tenant_actual IS NULL) OR dias IS NULL OR dias < 1 THEN
    RETURN;
  END IF;

  RETURN QUERY
  DELETE FROM reloj_selfies s
   WHERE (plataforma OR s.tenant_id = tenant_actual)
     AND s.created_at < now() - (dias || ' days')::interval
  RETURNING s.registro_id, s.ruta;
END;
$$;

REVOKE ALL ON FUNCTION podar_reloj_selfies(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION podar_reloj_selfies(integer) TO speilink_app;
GRANT EXECUTE ON FUNCTION podar_reloj_selfies(integer) TO speilink_system;

-- -------------------------------------------------------------- cadena -----
-- ANCLA de la cadena de integridad: una fila por tenant. `ultimo_hash` es
-- el hash del último registro (o de la última fila PODADA, tras una poda);
-- `total` cuenta registros encadenados y `podados` los retirados. La
-- verificación arranca del ancla y reporta los podados sin tratarlos como
-- rotura.
CREATE TABLE IF NOT EXISTS reloj_cadena (
  tenant_id   uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  ultimo_id   uuid,
  ultimo_hash text CHECK (ultimo_hash IS NULL OR ultimo_hash ~ '^[0-9a-f]{64}$'),
  total       bigint NOT NULL DEFAULT 0 CHECK (total >= 0),
  podados     bigint NOT NULL DEFAULT 0 CHECK (podados >= 0),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS set_tenant_id ON reloj_cadena;
CREATE TRIGGER set_tenant_id BEFORE INSERT ON reloj_cadena
  FOR EACH ROW EXECUTE FUNCTION app_set_tenant_id();

ALTER TABLE reloj_cadena ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON reloj_cadena;
CREATE POLICY tenant_isolation ON reloj_cadena
  USING (app_tenant_ok(tenant_id))
  WITH CHECK (app_tenant_ok(tenant_id));

GRANT SELECT, INSERT, UPDATE ON reloj_cadena TO speilink_app;
GRANT SELECT, INSERT, UPDATE ON reloj_cadena TO speilink_system;
REVOKE DELETE ON reloj_cadena FROM speilink_app;
REVOKE DELETE ON reloj_cadena FROM speilink_system;

-- ------------------------------------------------ registros: evidencia -----
ALTER TABLE reloj_registros
  ADD COLUMN IF NOT EXISTS nivel text
    CHECK (nivel IS NULL OR nivel IN ('simple', 'doble', 'blindado', 'kiosco'));

ALTER TABLE reloj_registros
  ADD COLUMN IF NOT EXISTS enlace_id uuid REFERENCES reloj_enlaces(id) ON DELETE SET NULL;

ALTER TABLE reloj_registros
  ADD COLUMN IF NOT EXISTS dispositivo_verificado boolean;

ALTER TABLE reloj_registros
  ADD COLUMN IF NOT EXISTS altitud_m double precision;

ALTER TABLE reloj_registros
  ADD COLUMN IF NOT EXISTS ip_pais text
    CHECK (ip_pais IS NULL OR char_length(ip_pais) BETWEEN 2 AND 8);

ALTER TABLE reloj_registros
  ADD COLUMN IF NOT EXISTS ip_lat double precision
    CHECK (ip_lat IS NULL OR ip_lat BETWEEN -90 AND 90);

ALTER TABLE reloj_registros
  ADD COLUMN IF NOT EXISTS ip_lng double precision
    CHECK (ip_lng IS NULL OR ip_lng BETWEEN -180 AND 180);

ALTER TABLE reloj_registros
  ADD COLUMN IF NOT EXISTS ip_distancia_m integer
    CHECK (ip_distancia_m IS NULL OR ip_distancia_m >= 0);

ALTER TABLE reloj_registros
  ADD COLUMN IF NOT EXISTS anomalias text[] NOT NULL DEFAULT '{}';

ALTER TABLE reloj_registros
  ADD COLUMN IF NOT EXISTS selfie_sha256 text
    CHECK (selfie_sha256 IS NULL OR selfie_sha256 ~ '^[0-9a-f]{64}$');

ALTER TABLE reloj_registros
  ADD COLUMN IF NOT EXISTS firma_dispositivo text
    CHECK (firma_dispositivo IS NULL OR char_length(firma_dispositivo) BETWEEN 1 AND 2000);

ALTER TABLE reloj_registros
  ADD COLUMN IF NOT EXISTS hash text
    CHECK (hash IS NULL OR hash ~ '^[0-9a-f]{64}$');

ALTER TABLE reloj_registros
  ADD COLUMN IF NOT EXISTS hash_anterior text
    CHECK (hash_anterior IS NULL OR hash_anterior ~ '^[0-9a-f]{64}$');

-- Recreación del CHECK de valores de `metodo` con el SUPERSET de 4. El
-- nombrado `reloj_registros_metodo_valores_chk` se suelta y se recrea (los
-- valores solo se AMPLÍAN: recrear es seguro con datos). Los CHECK de
-- coherencia (`metodo_token`, `manual_motivo`) contienen «metodo» en su
-- definición pero se conservan por nombre: kiosco lleva token NULL y sin
-- motivo, igual que ubicacion.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'reloj_registros_metodo_valores_chk'
       AND conrelid = 'reloj_registros'::regclass
  ) THEN
    ALTER TABLE reloj_registros
      DROP CONSTRAINT reloj_registros_metodo_valores_chk;
  END IF;
  ALTER TABLE reloj_registros
    ADD CONSTRAINT reloj_registros_metodo_valores_chk
    CHECK (metodo IN ('qr', 'ubicacion', 'manual', 'kiosco'));
END $$;

-- Coherencia kiosco↔nivel: el método kiosco SIEMPRE lleva nivel 'kiosco'
-- y ningún otro método lo lleva.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'reloj_registros_kiosco_nivel_chk'
       AND conrelid = 'reloj_registros'::regclass
  ) THEN
    ALTER TABLE reloj_registros
      ADD CONSTRAINT reloj_registros_kiosco_nivel_chk
      CHECK ((metodo = 'kiosco') = (nivel = 'kiosco'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS reloj_registros_tenant_nivel_idx
  ON reloj_registros (tenant_id, nivel, registrado_at DESC);

-- ------------------------------------------------- backfill de la cadena ---
-- Una pasada con el rol dueño: encadena TODOS los registros existentes por
-- tenant en orden (registrado_at, id) y siembra el ancla. `insertarRegistro
-- ConCadena` (cadena.ts) usa EXACTAMENTE este formato para los registros
-- nuevos, así que la verificación del repo pasa desde el primer día.
DO $$
DECLARE
  t uuid;
  fila record;
  hash_prev text;
  canon text;
  total bigint := 0;
BEGIN
  FOR t IN SELECT DISTINCT tenant_id FROM reloj_registros ORDER BY tenant_id
  LOOP
    hash_prev := '';
    total := 0;
    FOR fila IN
      SELECT id, user_id, phone, metodo, nivel, punto_acceso_id, token, lat,
             lng, precision_m, altitud_m, distancia_m, registrado_at,
             selfie_sha256
        FROM reloj_registros
       WHERE tenant_id = t
       ORDER BY registrado_at, id
       FOR UPDATE
    LOOP
      canon :=
        'v1|' || t::text || '|' || fila.id::text || '|' || fila.user_id::text
        || '|' || fila.phone
        || '|' || fila.metodo
        || '|' || COALESCE(fila.nivel, '')
        || '|' || COALESCE(fila.punto_acceso_id::text, '')
        || '|' || COALESCE(fila.token, '')
        || '|' || COALESCE(floor(fila.lat * 1000000 + 0.5)::bigint::text, '')
        || '|' || COALESCE(floor(fila.lng * 1000000 + 0.5)::bigint::text, '')
        || '|' || COALESCE(fila.precision_m::text, '')
        || '|' || COALESCE(floor(fila.altitud_m * 100 + 0.5)::bigint::text, '')
        || '|' || COALESCE(fila.distancia_m::text, '')
        || '|' || to_char(fila.registrado_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        || '|' || COALESCE(fila.selfie_sha256, '')
        || '|' || hash_prev;
      UPDATE reloj_registros
         SET hash_anterior = NULLIF(hash_prev, ''),
             hash = encode(sha256(convert_to(canon, 'UTF8')), 'hex')
       WHERE id = fila.id;
      hash_prev := encode(sha256(convert_to(canon, 'UTF8')), 'hex');
      total := total + 1;
    END LOOP;

    INSERT INTO reloj_cadena (tenant_id, ultimo_id, ultimo_hash, total, podados)
    SELECT t,
           r.id,
           NULLIF(hash_prev, ''),
           total,
           0
      FROM reloj_registros r
     WHERE r.tenant_id = t
     ORDER BY r.registrado_at DESC, r.id DESC
     LIMIT 1
    ON CONFLICT (tenant_id) DO UPDATE
      SET ultimo_id = EXCLUDED.ultimo_id,
          ultimo_hash = EXCLUDED.ultimo_hash,
          total = EXCLUDED.total,
          podados = 0,
          updated_at = now();
  END LOOP;
END $$;

-- ---------------------------------------------------------- poda con ancla -
-- `podar_reloj_registros` se RECREA: ahora actualiza el ANCLA con la fila
-- más nueva que se borra (OFFSET max_filas del orden vigente) e incrementa
-- `podados`, de modo que la verificación arranca del ancla y nunca reporta
-- rotura por la poda. El lock del ancla excluye la poda de los inserts
-- (`insertarRegistroConCadena` bloquea la misma fila): sin él, un insert
-- concurrente movería el OFFSET y el ancla quedaría desalineada.
CREATE OR REPLACE FUNCTION podar_reloj_registros(max_filas integer)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  tenant_actual uuid := NULLIF(current_setting('app.tenant_id', true), '')::uuid;
  fila_nueva record;
  borradas integer := 0;
BEGIN
  IF tenant_actual IS NULL OR max_filas IS NULL OR max_filas < 1 THEN
    RETURN 0;
  END IF;

  -- Exclusión mutua con los escritores de la cadena (misma fila de ancla).
  PERFORM 1 FROM reloj_cadena WHERE tenant_id = tenant_actual FOR UPDATE;

  -- La fila MÁS NUEVA entre las que se van a borrar (posición max_filas+1
  -- del orden descendente). Se necesitan id, hash Y registrado_at: la
  -- comparación de la DELETE usa el orden (registrado_at, id).
  SELECT id, hash, registrado_at
    INTO fila_nueva
    FROM reloj_registros
   WHERE tenant_id = tenant_actual
   ORDER BY registrado_at DESC, id DESC
   OFFSET max_filas
   LIMIT 1;
  IF fila_nueva.id IS NULL THEN
    RETURN 0;
  END IF;

  DELETE FROM reloj_registros
   WHERE tenant_id = tenant_actual
     AND (registrado_at, id) <= (fila_nueva.registrado_at, fila_nueva.id);
  GET DIAGNOSTICS borradas = ROW_COUNT;

  UPDATE reloj_cadena
     SET ultimo_id = fila_nueva.id,
         ultimo_hash = COALESCE(fila_nueva.hash, ultimo_hash),
         podados = podados + borradas,
         updated_at = now()
   WHERE tenant_id = tenant_actual;

  RETURN borradas;
END;
$$;

REVOKE ALL ON FUNCTION podar_reloj_registros(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION podar_reloj_registros(integer) TO speilink_app;
GRANT EXECUTE ON FUNCTION podar_reloj_registros(integer) TO speilink_system;

-- ------------------------------------------------------ kind de campana ----
-- `reloj_alerta`: aviso al propietario cuando el modo blindado BLOQUEA un
-- intento (dispositivo no reconocido, velocidad imposible). Patrón idempotente:
-- el CHECK se suelta y se recrea con el SUPERSET en los archivos que lo
-- recrean (notifications, alertas, client-renewal, payment-orders,
-- renewal-stuck).
DO $$
BEGIN
  IF to_regclass('public.notifications') IS NOT NULL THEN
    ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_kind_check;
    ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
      CHECK (kind IN (
        'renewal_success', 'renewal_failed', 'transfer_rejected',
        'alert_hit', 'reminder', 'client_renewal_notice', 'payment_order',
        'renewal_stuck', 'reloj_alerta'
      ));
  END IF;
END $$;
