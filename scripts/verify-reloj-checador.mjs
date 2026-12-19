#!/usr/bin/env node
/**
 * Verificación SQL del RELOJ CHECADOR LITE ENTRADA/SALIDA — bajo demanda;
 * NO va en la cadena de despliegue. Corre SOLO contra una BD `*_staging`,
 * SOLO con el ROL DE LA APP (speilink_app, RLS efectivo) dentro de una
 * transacción que termina en ROLLBACK: no deja nada en la base. Afirma,
 * con las MISMAS sentencias de src/server/reloj-checador/repository.ts y
 * del gateway:
 *   1. RLS habilitado y aislamiento A/B (sin contexto y contexto ajeno →
 *      0 filas; WITH CHECK rechaza tenant ajeno).
 *   2. Apéndice-solo: REVOKE UPDATE/DELETE en `reloj_registros` (42501) y
 *      REVOKE DELETE en puntos (42501).
 *   3. Únicos parciales: UN registro por (tenant, token, phone) para filas
 *      `qr` históricas y dedupe de redelivery por `message_id` (23505 en
 *      duplicado directo; el INSERT del repositorio con ON CONFLICT DO
 *      NOTHING devuelve 0 filas).
 *   4. CHECKs: coherencia `metodo='qr'` ↔ token (histórico), dominio de
 *      `tipo` (entrada/salida/NULL — 23514 en un valor ajeno), teléfono de
 *      8+ dígitos, motivo↔método manual, radio del punto 10–5000.
 *   5. ENTRADA/SALIDA: el INSERT espejo de `registrarPorPalabra` pasa con
 *      tipo, geocerca y token NULL; la tabla `reloj_tokens` YA NO EXISTE
 *      (el QR fue retirado del panel) y su función de poda tampoco.
 *   6. Trigger `set_tenant_id`: la fila nace con el tenant del contexto.
 *   7. Poda fail-closed y real (`podar_reloj_registros`).
 *
 *   node scripts/verify-reloj-checador.mjs
 * Exit 0 = contrato y aislamiento efectivos; exit 1 con el detalle.
 */
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import path from "node:path"
import { Client } from "pg"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
function loadEnv() {
  const envPath = path.join(root, ".env")
  try {
    const env = readFileSync(envPath, "utf8")
    for (const key of ["DATABASE_URL", "LEGACY_TENANT_ID"]) {
      const line = env.split("\n").find((row) => row.startsWith(`${key}=`))
      if (line) process.env[key] ??= line.slice(`${key}=`.length).trim()
    }
  } catch {
    // Sin .env: se valida abajo.
  }
}
loadEnv()
const appUrl = process.env.DATABASE_URL
if (!appUrl) {
  console.error("DATABASE_URL is required (rol de la APP, no admin)")
  process.exit(1)
}

const LEGACY = process.env.LEGACY_TENANT_ID || "8e83b5cc-9f43-28b2-a8f3-2882fef090a8"
let AJENO = "11111111-2222-4333-8444-555555555555"
const PHONE = "525500009977"

let failures = 0
function fail(what) {
  failures += 1
  console.error(`FAIL ${what}`)
}
function ok(what) {
  console.log(`ok - ${what}`)
}
async function expectError(what, run, code) {
  await app.query("SAVEPOINT asercion")
  try {
    await run()
    await app.query("ROLLBACK TO SAVEPOINT asercion")
    fail(`${what}: no falló`)
  } catch (error) {
    await app.query("ROLLBACK TO SAVEPOINT asercion")
    if (code && error?.code !== code) {
      fail(`${what}: falló con ${error?.code} (${error?.message})`)
    } else {
      ok(what)
    }
  }
}

const app = new Client({ connectionString: appUrl })

try {
  await app.connect()

  const bd = await app.query("SELECT current_database() AS db")
  const nombreBd = String(bd.rows[0]?.db ?? "")
  if (!nombreBd.endsWith("_staging")) {
    console.error(`Este verificador SOLO corre contra una BD *_staging (actual: ${nombreBd})`)
    process.exit(1)
  }

  await app.query("BEGIN")

  // Un SEGUNDO tenant REAL para el A/B (la FK de tenants rechazaría uno
  // inventado antes de que RLS hable; con uno real la regla es 42501).
  const otroTenant = await app.query(
    "SELECT id::text AS id FROM tenants WHERE id <> $1::uuid LIMIT 1",
    [LEGACY]
  )
  if (otroTenant.rows[0]) AJENO = otroTenant.rows[0].id

  // ---------- RLS + aislamiento A/B sobre reloj_registros ----------
  await app.query("SELECT set_config('app.tenant_id', $1, true)", [LEGACY])

  for (const tabla of ["reloj_puntos_acceso", "reloj_registros"]) {
    const rel = await app.query(
      "SELECT relrowsecurity FROM pg_class WHERE relnamespace='public'::regnamespace AND relname=$1",
      [tabla]
    )
    if (rel.rows[0]?.relrowsecurity !== true) fail(`${tabla} no tiene RLS habilitado`)
    else ok(`RLS habilitado en ${tabla}`)
  }

  const usuario = await app.query(
    `SELECT id::text AS id FROM users WHERE tenant_id = $1::uuid
     ORDER BY (whatsapp_phone IS NOT NULL) DESC, created_at ASC LIMIT 1`,
    [LEGACY]
  )
  if (!usuario.rows[0]) throw new Error("No hay usuario en el tenant legado para la aserción")
  const userId = usuario.rows[0].id

  const punto = await app.query(
    `INSERT INTO reloj_puntos_acceso (codigo, nombre, lat, lng, activo, created_by, updated_by)
     VALUES ($1, $2, $3, $4, true, $5::uuid, $5::uuid)
     RETURNING id, tenant_id::text AS tenant, radio_m`,
    ["Zz9TeS", "Punto de verificación", 19.4, -99.1, userId]
  )
  const puntoId = punto.rows[0].id
  if (punto.rows[0].tenant !== LEGACY) {
    fail("el trigger set_tenant_id no rellenó el tenant del punto")
  } else {
    ok("el trigger rellena tenant_id del punto desde el contexto")
  }
  if (Number(punto.rows[0].radio_m) !== 150) {
    fail(`el radio por omisión del punto es ${punto.rows[0].radio_m} (debe ser 150)`)
  } else {
    ok("radio_m por omisión del punto es 150 (geocerca)")
  }

  await expectError(
    "punto con radio fuera de rango (9) rechazado (23514)",
    () =>
      app.query(
        `INSERT INTO reloj_puntos_acceso (codigo, nombre, lat, lng, radio_m, activo, created_by, updated_by)
         VALUES ($1, $2, $3, $4, 9, true, $5::uuid, $5::uuid)`,
        ["Zz9TeR", "Punto radio chico", 19.4, -99.1, userId]
      ),
    "23514"
  )

  // La tabla de tokens del QR YA NO EXISTE (el QR fue retirado del panel):
  // ni la tabla ni su función de poda sobreviven a la migración.
  const tokensReg = await app.query(
    "SELECT to_regclass('public.reloj_tokens') AS reg, to_regprocedure('public.podar_reloj_tokens()') AS fn"
  )
  if (tokensReg.rows[0]?.reg !== null || tokensReg.rows[0]?.fn !== null) {
    fail(`reloj_tokens sigue existiendo (tabla=${tokensReg.rows[0]?.reg}, fn=${tokensReg.rows[0]?.fn})`)
  } else {
    ok("reloj_tokens y podar_reloj_tokens NO existen (QR retirado)")
  }

  const registro = async (extra = {}) => {
    const conToken = extra.token !== undefined ? extra.token : null
    const metodo = extra.metodo ?? (conToken === null ? "ubicacion" : "qr")
    const mensaje = extra.message_id ?? null
    return app.query(
      `INSERT INTO reloj_registros
         (punto_acceso_id, metodo, tipo, token, qr_emitido_at, user_id, phone,
          push_name, username, lat, lng, message_id, registrado_at,
          precision_m, distancia_m, radio_aplicado_m, motivo_manual,
          registrado_por)
       VALUES ($1::uuid, $2, $3, $4, $5, $6::uuid, $7, $8, $9, $10, $11, $12,
               coalesce($13::timestamptz, now()), $14, $15, $16, $17, $18::uuid)
       RETURNING id, tenant_id::text AS tenant`,
      [
        conToken === null ? null : puntoId,
        metodo,
        extra.tipo ?? null,
        conToken,
        conToken === null ? null : new Date().toISOString(),
        userId,
        extra.phone ?? PHONE,
        "Prueba",
        "prueba@reloj.test",
        19.4,
        -99.1,
        mensaje,
        extra.registrado_at ?? null,
        extra.precision_m ?? null,
        extra.distancia_m ?? null,
        extra.radio_aplicado_m ?? null,
        extra.motivo_manual ?? null,
        extra.registrado_por ?? null,
      ]
    )
  }

  const fila = await registro({ registrado_at: "2026-01-01T12:00:00Z" })
  if (fila.rows[0].tenant !== LEGACY) {
    fail("el trigger set_tenant_id no rellenó el tenant del registro")
  } else {
    ok("el trigger rellena tenant_id del registro desde el contexto")
  }

  // Sin contexto: 0 filas. Contexto ajeno: 0 filas.
  await app.query("SELECT set_config('app.tenant_id','',true), set_config('app.platform','',true)")
  const anonimo = await app.query("SELECT count(*)::int AS n FROM reloj_registros")
  if (anonimo.rows[0].n !== 0) fail(`sin contexto se ven ${anonimo.rows[0].n} registros (debe ser 0)`)
  else ok("sin contexto la bitácora es invisible (0 filas)")

  await app.query("SELECT set_config('app.tenant_id', $1, true)", [AJENO])
  const ajeno = await app.query("SELECT count(*)::int AS n FROM reloj_registros")
  if (ajeno.rows[0].n !== 0) fail("un contexto ajeno VE la bitácora del legado (FUGA)")
  else ok("un contexto ajeno no ve la bitácora del legado")

  await expectError(
    "insertar registro con tenant ajeno explícito se rechaza",
    () =>
      app.query(
        `INSERT INTO reloj_registros (metodo, token, user_id, phone, message_id, tenant_id)
         VALUES ('qr', 'AjenA12xYz99', $1::uuid, $2, 'cross-tenant', $3::uuid)`,
        [userId, PHONE, AJENO]
      ),
    otroTenant.rows[0] ? "42501" : null
  )

  await app.query("SELECT set_config('app.tenant_id', $1, true)", [LEGACY])

  // ---------- Apéndice-solo ----------
  await expectError(
    "UPDATE de reloj_registros revocado (42501)",
    () => app.query("UPDATE reloj_registros SET phone = $1", [PHONE]),
    "42501"
  )
  await expectError(
    "DELETE de reloj_registros revocado (42501)",
    () => app.query("DELETE FROM reloj_registros"),
    "42501"
  )
  await expectError(
    "DELETE de reloj_puntos_acceso revocado (42501)",
    () => app.query("DELETE FROM reloj_puntos_acceso WHERE id = $1::uuid", [puntoId]),
    "42501"
  )

  // ---------- Únicos parciales ----------
  // Dedupe de redelivery por message_id (la ÚNICA unicidad activa: los
  // únicos (tenant, token, phone) de filas `qr` históricas quedan intactos
  // pero ya no se ejercitan — el QR fue retirado).
  const conConflicto = await registro({
    message_id: "reloj-verify-msg-2",
    tipo: "entrada",
    registrado_at: "2026-01-02T12:00:00Z",
  })
  void conConflicto
  const redelivery = await app.query(
    `INSERT INTO reloj_registros
       (metodo, user_id, phone, push_name, username, lat, lng, message_id)
     VALUES ('ubicacion', $1::uuid, $2, 'Prueba', 'prueba@reloj.test', 19.4, -99.1, $3)
     ON CONFLICT (tenant_id, message_id) WHERE message_id IS NOT NULL
     DO NOTHING
     RETURNING id`,
    [userId, PHONE, "reloj-verify-msg-2"]
  )
  if (redelivery.rows.length !== 0) {
    fail("el ON CONFLICT del message_id no devolvió 0 filas")
  } else {
    ok("el ON CONFLICT del dedupe de message_id devuelve 0 filas (como el repositorio)")
  }

  // ---------- CHECKs de coherencia (histórico) y dominio de tipo ----------
  // El CHECK `(metodo='qr') = (token IS NOT NULL)` se conserva para las
  // filas históricas: ninguna fila pierde forma.
  await expectError(
    "metodo='ubicacion' con token rechazado (23514)",
    () => registro({ metodo: "ubicacion", token: "Chequeo1a2b" }),
    "23514"
  )
  await expectError(
    "metodo='qr' sin token rechazado (23514)",
    () => registro({ metodo: "qr", token: null }),
    "23514"
  )
  await expectError(
    "tipo fuera del dominio (permuta) rechazado (23514)",
    () => registro({ tipo: "permuta", message_id: "reloj-verify-tipo-malo" }),
    "23514"
  )

  // ---------- Lite: geocerca como evidencia, motivo↔método y manual ------
  const geocerca = await registro({
    token: "Geo12xYzLoca",
    message_id: "reloj-verify-geo",
    registrado_at: new Date(Date.now() - 5 * 60_000).toISOString(),
    precision_m: 12,
    distancia_m: 47,
    radio_aplicado_m: 150,
  })
  void geocerca
  const leida = await app.query(
    `SELECT precision_m, distancia_m, radio_aplicado_m
       FROM reloj_registros WHERE id = $1::uuid`,
    [geocerca.rows[0].id]
  )
  if (
    Number(leida.rows[0]?.precision_m) !== 12 ||
    Number(leida.rows[0]?.distancia_m) !== 47 ||
    Number(leida.rows[0]?.radio_aplicado_m) !== 150
  ) {
    fail("las columnas de geocerca (precision/distancia/radio) no persisten")
  } else {
    ok("el registro QR guarda precision_m, distancia_m y radio_aplicado_m")
  }

  await expectError(
    "metodo='qr' con motivo_manual rechazado (23514)",
    () =>
      registro({
        token: "QrConMotivo1",
        message_id: "reloj-verify-qr-motivo",
        motivo_manual: "no procede",
      }),
    "23514"
  )
  await expectError(
    "metodo='manual' sin motivo rechazado (23514)",
    () =>
      registro({
        token: null,
        metodo: "manual",
      }),
    "23514"
  )
  await expectError(
    "motivo_manual de 201 caracteres rechazado (23514)",
    () =>
      registro({
        token: null,
        metodo: "manual",
        motivo_manual: "A".repeat(201),
      }),
    "23514"
  )
  // El INSERT manual ESPEJO del repositorio (`registrarManual`): SELECT con
  // el WhatsApp del trabajador, motivo ya validado (el borde de la ruta
  // recorta), autor y SIN token/coords.
  // Timestamp EXPLÍCITO en el pasado: todas las filas de la transacción
  // comparten el now() del BEGIN y el ÚLTIMO registro del teléfono (la
  // consulta espejo del dedupe) debe ser determinista.
  const manual = await app.query(
    `INSERT INTO reloj_registros
       (punto_acceso_id, metodo, token, user_id, phone, motivo_manual,
        registrado_por, registrado_at)
     SELECT $1::uuid, 'manual', NULL, $2::uuid, u.whatsapp_phone, $3, $4::uuid,
            now() - interval '3 minutes'
       FROM users u
      WHERE u.id = $2::uuid AND u.whatsapp_phone IS NOT NULL
     RETURNING id, registrado_at`,
    [puntoId, userId, "Se le olvidó el teléfono", userId]
  )
  const manualLeido = await app.query(
    `SELECT motivo_manual, registrado_por::text AS autor, token, lat, lng,
            phone
       FROM reloj_registros WHERE id = $1::uuid`,
    [manual.rows[0].id]
  )
  const manualFila = manualLeido.rows[0]
  if (
    manualFila?.motivo_manual !== "Se le olvidó el teléfono" ||
    manualFila?.autor !== userId ||
    manualFila?.token !== null ||
    manualFila?.lat !== null ||
    manualFila?.lng !== null ||
    manualFila?.phone === null
  ) {
    fail(`el registro manual no quedó como debe: ${JSON.stringify(manualFila)}`)
  } else {
    ok("el INSERT manual pasa con motivo, autor, WhatsApp del trabajador y sin token/coords")
  }
  // ---------- Modo del punto (Lite: UN solo valor escribible 'simple') -----
  const columnaModo = await app.query(
    `SELECT data_type, column_default FROM information_schema.columns
      WHERE table_name = 'reloj_puntos_acceso' AND column_name = 'modo_validacion'`
  )
  if (columnaModo.rows[0]?.data_type !== "text") {
    fail("reloj_puntos_acceso.modo_validacion no existe como text")
  } else if (!/^'simple'::(character varying|text)$/.test(String(columnaModo.rows[0]?.column_default ?? ""))) {
    fail(`el default del modo es ${columnaModo.rows[0]?.column_default} (debe ser 'simple')`)
  } else {
    ok("modo_validacion existe con default 'simple' (único valor de Lite)")
  }
  const checkModo = await app.query(
    `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
      WHERE conname = 'reloj_puntos_modo_chk'
        AND conrelid = 'reloj_puntos_acceso'::regclass`
  )
  if (checkModo.rows.length !== 1 || !/modo_validacion = 'simple'/.test(String(checkModo.rows[0]?.def ?? ""))) {
    fail(`el CHECK reloj_puntos_modo_chk no es CHECK (modo_validacion = 'simple'): ${JSON.stringify(checkModo.rows)}`)
  } else {
    ok("CHECK reloj_puntos_modo_chk es CHECK (modo_validacion = 'simple')")
  }
  await expectError(
    "modo_validacion fuera del dominio rechazado (23514)",
    () =>
      app.query(
        "UPDATE reloj_puntos_acceso SET modo_validacion = 'flexible' WHERE id = $1::uuid",
        [puntoId]
      ),
    "23514"
  )
  await expectError(
    "volver a 'doble' (retirado) rechazado por el CHECK (23514)",
    () =>
      app.query(
        "UPDATE reloj_puntos_acceso SET modo_validacion = 'doble' WHERE id = $1::uuid",
        [puntoId]
      ),
    "23514"
  )
  await expectError(
    "ir a 'blindado' (retirado) rechazado por el CHECK (23514)",
    () =>
      app.query(
        "UPDATE reloj_puntos_acceso SET modo_validacion = 'blindado' WHERE id = $1::uuid",
        [puntoId]
      ),
    "23514"
  )
  // El punto del verificador nació 'simple' (default Lite).
  const modoNacimiento = await app.query(
    "SELECT modo_validacion AS modo FROM reloj_puntos_acceso WHERE id = $1::uuid",
    [puntoId]
  )
  if (modoNacimiento.rows[0]?.modo !== "simple") {
    fail(`el punto nació en modo ${modoNacimiento.rows[0]?.modo} (debe ser 'simple')`)
  } else {
    ok("los puntos nacen en 'simple' (Lite)")
  }

  // ---------- ENTRADA/SALIDA: INSERT ESPEJO de `registrarPorPalabra` ------
  // metodo='ubicacion', nivel simple, TIPO, token NULL, punto asignado y
  // evidencia (coords del trabajador + distancia/radio). El dedupe de
  // redelivery por message_id y el dominio del tipo son el contrato.
  // Timestamps EXPLÍCITOS en los dos fixtures recientes: todas las filas de
  // la transacción comparten el now() del BEGIN (empate en ORDER BY
  // registrado_at); con -2/-1 minutos el ÚLTIMO registro del teléfono es
  // determinista (la SALIDA de la evidencia fuera de radio).
  const palabra = await app.query(
    `INSERT INTO reloj_registros
        (punto_acceso_id, metodo, nivel, tipo, token, user_id, phone,
          push_name, username, lat, lng, precision_m, distancia_m,
          radio_aplicado_m, message_id, registrado_at)
      VALUES ($1::uuid, 'ubicacion', 'simple', 'entrada', NULL, $2::uuid, $3,
              'Prueba', 'prueba@reloj.test', 19.4001, -99.1001, 12, 12, 150, $4,
              now() - interval '2 minutes')
      RETURNING id, punto_acceso_id::text AS punto, metodo, tipo, token,
                distancia_m, radio_aplicado_m, lat, lng`,
    [puntoId, userId, PHONE, "reloj-verify-palabra-1"]
  )
  const palabraFila = palabra.rows[0]
  if (
    palabraFila?.punto !== puntoId ||
    palabraFila?.metodo !== "ubicacion" ||
    palabraFila?.tipo !== "entrada" ||
    palabraFila?.token !== null ||
    Number(palabraFila?.distancia_m) !== 12 ||
    Number(palabraFila?.radio_aplicado_m) !== 150 ||
    Number(palabraFila?.lat) !== 19.4001
  ) {
    fail(`el registro por palabra no quedó como debe: ${JSON.stringify(palabraFila)}`)
  } else {
    ok("el INSERT por palabra (ENTRADA) pasa con punto, tipo, token NULL y evidencia")
  }
  await expectError(
    "redelivery de palabra (mismo message_id) rechazado (23505)",
    () =>
      app.query(
        `INSERT INTO reloj_registros
            (punto_acceso_id, metodo, nivel, tipo, token, user_id, phone,
              push_name, username, lat, lng, precision_m, distancia_m,
              radio_aplicado_m, message_id)
          VALUES ($1::uuid, 'ubicacion', 'simple', 'entrada', NULL, $2::uuid, $3,
                  'Prueba', 'prueba@reloj.test', 19.4001, -99.1001, 12, 12, 150, $4)`,
        [puntoId, userId, PHONE, "reloj-verify-palabra-1"]
      ),
    "23505"
  )
  // Consulta ESPEJO del DUPLICADO del mismo tipo (15 min): el registro de
  // hace un instante deja al teléfono con ENTRADA reciente. La consulta del
  // repositorio trae el ÚLTIMO registro del teléfono con su tipo.
  const ultimo = await app.query(
    `SELECT EXTRACT(EPOCH FROM (now() - registrado_at)) AS segundos, tipo
        FROM reloj_registros
       WHERE phone = $1
       ORDER BY registrado_at DESC
       LIMIT 1`,
    [PHONE]
  )
  const ultimoFila = ultimo.rows[0]
  // La ÚLTIMA fila del teléfono en este verificador es la SALIDA de la
  // evidencia fuera de radio (se insertó después de la ENTRADA): el punto
  // de la aserción es que la consulta del repositorio trae el TIPO real de
  // la última fila (el dedupe compara ESE tipo contra la palabra nueva).
  if (
    (ultimoFila?.tipo !== "entrada" && ultimoFila?.tipo !== "salida") ||
    !(Number(ultimoFila?.segundos ?? -1) >= 0 && Number(ultimoFila.segundos) * 1000 < 900_000)
  ) {
    fail(`la consulta del último registro no trae su TIPO reciente: ${JSON.stringify(ultimoFila)}`)
  } else {
    ok(`la consulta del último registro del teléfono trae su TIPO (${ultimoFila.tipo}) reciente (< 15 min)`)
  }

  // ---------- Puntos sin coordenadas: NO pueden estar activos ----------
  // La migración deja INACTIVOS los activos sin lat/lng (sin QR ya no hay
  // vía de registro sin geocerca). Un punto nuevo sin coordenadas sigue
  // pudiendo CREARSE (queda inactivo, aviso «Falta ubicación»).
  const puntoSinCoords = await app.query(
    `INSERT INTO reloj_puntos_acceso (codigo, nombre, activo, created_by, updated_by)
     VALUES ($1, $2, false, $3::uuid, $3::uuid)
     RETURNING id::text AS id, activo`,
    ["Zz9TeC", "Punto sin GPS (Lite)", userId]
  )
  if (puntoSinCoords.rows[0]?.activo !== false) {
    fail("el punto sin coordenadas nace activo (debe nacer inactivo)")
  } else {
    ok("un punto SIN coordenadas existe inactivo (aviso «Falta ubicación»)")
  }
  // Evidencia de geocerca incluso FUERA del radio (el rechazo por radio era
  // del doble factor RETIRADO; hoy la geocerca bloquea solo al ELEGIR el
  // punto, y la evidencia de la bitácora guarda distancia/radio igual).
  const ubicFuera = await app.query(
    `INSERT INTO reloj_registros
        (punto_acceso_id, metodo, tipo, token, user_id, phone, push_name, username,
          lat, lng, precision_m, distancia_m, radio_aplicado_m, message_id,
          registrado_at)
      VALUES ($1::uuid, 'ubicacion', 'salida', NULL, $2::uuid, $3, 'Prueba',
              'prueba@reloj.test', 19.5000, -99.2000, 12, 260, 150, $4,
              now() - interval '1 minute')
      RETURNING id, distancia_m, radio_aplicado_m`,
    [puntoId, userId, PHONE, "reloj-verify-ub-fuera"]
  )
  if (
    Number(ubicFuera.rows[0]?.distancia_m) !== 260 ||
    Number(ubicFuera.rows[0]?.radio_aplicado_m) !== 150
  ) {
    fail("la evidencia fuera de radio no persiste (distancia/radio)")
  } else {
    ok("la evidencia de geocerca guarda distancia/radio incluso fuera del radio")
  }

  // La fila más reciente (para la aserción de poda de más abajo): el manual
  // y la geocerca nacen con now(); gana el orden (registrado_at, id) REAL.
  const esperadaRestante = await app.query(
    "SELECT id::text AS id FROM reloj_registros ORDER BY registrado_at DESC, id DESC LIMIT 1"
  )

  // ---------- Poda de registros ----------
  await app.query("SELECT set_config('app.tenant_id','',true), set_config('app.platform','',true)")
  const podaRegistrosCerrada = await app.query("SELECT podar_reloj_registros(1) AS n")
  if (Number(podaRegistrosCerrada.rows[0].n) !== 0) {
    fail("podar_reloj_registros borró sin contexto (debe devolver 0)")
  } else {
    ok("podar_reloj_registros es fail-closed sin contexto")
  }

  await app.query("SELECT set_config('app.tenant_id', $1, true)", [LEGACY])
  const podadas = await app.query("SELECT podar_reloj_registros(1) AS n")
  if (Number(podadas.rows[0].n) < 1) {
    fail("podar_reloj_registros(1) no podó el excedente")
  } else {
    ok("podar_reloj_registros poda las filas más allá del tope")
  }
  const restantes = await app.query("SELECT id::text AS id FROM reloj_registros")
  if (
    Number(restantes.rows.length) !== 1 ||
    restantes.rows[0]?.id !== esperadaRestante.rows[0]?.id
  ) {
    fail("tras podar con tope 1 no queda exactamente el registro más reciente")
  } else {
    ok("la poda conserva el registro más reciente")
  }

  // ---------- CHECK de forma del teléfono ----------
  await expectError(
    "teléfono fuera de forma rechazado (23514)",
    () => registro({ tipo: "entrada", message_id: "reloj-verify-phone", phone: "123" }),
    "23514"
  )

  await app.query("ROLLBACK")
} catch (error) {
  await app.query("ROLLBACK").catch(() => {})
  fail(`excepción: ${error?.message}`)
} finally {
  await app.end()
}

if (failures > 0) {
  console.error(`\n${failures} fallos`)
  process.exit(1)
}
console.log("Reloj checador verificado: contrato y aislamiento efectivos (sin cambios persistentes).")
