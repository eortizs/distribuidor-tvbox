-- RELOJ CHECADOR → VERSIÓN LITE (plan .kilo/plans/1797441854668-reloj-checador-lite.md).
--
-- Retiro del DOBLE FACTOR y del TERCER FACTOR (blindado + kiosco): queda el
-- modo «simple» (QR o ubicación en vivo de WhatsApp), la bitácora con su
-- evidencia legible, la CADENA DE INTEGRIDAD y el registro manual.
--
-- Aditiva/retirante e IDEMPOTENTE, AL FINAL de la cadena: DESPUÉS de
-- apply-reloj-checador-blindado.mjs (que crea `nivel`, `hash`, `reloj_cadena`
-- y las columnas compartidas — NO sale de la cadena) y ANTES de
-- scripts/verify-tenant-rls.mjs. Sin CASCADE: se retiran primero las columnas
-- y tablas que referencian a las que se borran.
--
-- SE CONSERVA:
--   reloj_registros — TODAS las filas con su evidencia legible (metodo,
--     nivel, distancia_m, radio_aplicado_m, precision_m, altitud_m, ip_*,
--     anomalias, selfie_sha256, hash/hash_anterior); solo caen las columnas
--     que SOLO apuntan a piezas del blindado (enlace_id,
--     dispositivo_verificado, firma_dispositivo). Los CHECK históricos de
--     metodo (qr/ubicacion/manual/kiosco) y nivel (simple/doble/blindado/
--     kiosco) y el de coherencia kiosco↔nivel quedan intactos: ninguna fila
--     histórica pierde su forma.
--   reloj_cadena (ancla) + podar_reloj_registros (con ancla) +
--     podar_reloj_tokens — la cadena de integridad no cambia de formato.
--   reloj_puntos_acceso.modo_validacion — columna conservada (evita una
--     migración destructiva y deja la puerta abierta a Pro) con UN solo
--     valor escribible: DEFAULT 'simple' y CHECK (modo_validacion = 'simple').
--
-- SE RETIRA:
--   reloj_trabajadores, reloj_enlaces, reloj_intentos, reloj_kioscos,
--   reloj_selfies y sus funciones de poda (podar_reloj_enlaces,
--   podar_reloj_intentos, podar_reloj_selfies).
--   reloj_registros.enlace_id (FK a reloj_enlaces),
--     dispositivo_verificado y firma_dispositivo.
--   El modo «doble»/«blindado» de los puntos: migran a 'simple'.

-- ------------------------------------------------------------- guardia ----
-- Captura en vuelo: un enlace emitido/abierto significa que un trabajador
-- está a mitad de su registro blindado. Vencen en 90 s: reintentar.
DO $$
BEGIN
  IF to_regclass('public.reloj_enlaces') IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM reloj_enlaces WHERE estado IN ('emitido', 'abierto')
    ) THEN
      RAISE EXCEPTION
        'reloj_lite: hay capturas blindadas en vuelo (reloj_enlaces emitido/abierto). Espera unos segundos y reintenta.';
    END IF;
  END IF;
END $$;

-- --------------------------------------------------- modo de los puntos ----
-- Migración de los puntos existentes a Lite (fail-closed ya no aplica: en
-- Lite las coordenadas son opcionales y la ubicación sola respeta el radio
-- del punto). Este UPDATE es la ÚNICA copia del paso (el apply solo lee el
-- conteo antes de aplicar este archivo).
UPDATE reloj_puntos_acceso
   SET modo_validacion = 'simple'
 WHERE modo_validacion <> 'simple';

ALTER TABLE reloj_puntos_acceso
  ALTER COLUMN modo_validacion SET DEFAULT 'simple';

ALTER TABLE reloj_puntos_acceso DROP CONSTRAINT IF EXISTS reloj_puntos_modo_chk;
ALTER TABLE reloj_puntos_acceso
  ADD CONSTRAINT reloj_puntos_modo_chk
  CHECK (modo_validacion = 'simple');

-- ------------------------------------------- columnas de reloj_registros ---
-- Solo las que apuntan a piezas retiradas (enlace_id tiene FK a
-- reloj_enlaces: cae ANTES de la tabla). La evidencia legible y el hash
-- quedan: la bitácora, el PDF y «Verificar cadena» siguen mostrándolos.
ALTER TABLE reloj_registros
  DROP COLUMN IF EXISTS enlace_id,
  DROP COLUMN IF EXISTS dispositivo_verificado,
  DROP COLUMN IF EXISTS firma_dispositivo;

-- ------------------------------------------------- tablas del blindado -----
-- Orden SIN CASCADE: primero las que referencian a otras de la lista
-- (reloj_intentos → reloj_enlaces; reloj_selfies → reloj_registros queda
-- sin referencia al caer la tabla hija).
DROP TABLE IF EXISTS reloj_intentos;
DROP TABLE IF EXISTS reloj_selfies;
DROP TABLE IF EXISTS reloj_kioscos;
DROP TABLE IF EXISTS reloj_enlaces;
DROP TABLE IF EXISTS reloj_trabajadores;

DROP FUNCTION IF EXISTS podar_reloj_enlaces(integer, integer);
DROP FUNCTION IF EXISTS podar_reloj_intentos(integer, integer);
DROP FUNCTION IF EXISTS podar_reloj_selfies(integer);
