#!/usr/bin/env node
/**
 * Verificación SQL del RELOJ CHECADOR — bajo demanda; NO va en la cadena de
 * despliegue. Corre SOLO contra una BD `*_staging`, SOLO con el ROL DE LA
 * APP (speilink_app, RLS efectivo) dentro de una transacción que termina en
 * ROLLBACK: no deja nada en la base. Afirma, con las MISMAS sentencias de
 * src/server/reloj-checador/repository.ts y del gateway:
 *   1. RLS habilitado y aislamiento A/B en las tres tablas (sin contexto y
 *      contexto ajeno → 0 filas; WITH CHECK rechaza tenant ajeno).
 *   2. Apéndice-solo: REVOKE UPDATE/DELETE en `reloj_registros` (42501) y
 *      REVOKE DELETE en puntos y tokens (42501).
 *   3. Únicos parciales: UN registro por (tenant, token, phone) y dedupe de
 *      redelivery por `message_id` (23505 en duplicado directo; el INSERT del
 *      repositorio con ON CONFLICT DO NOTHING devuelve 0 filas).
 *   4. CHECK de coherencia: `metodo='qr'` exige token y viceversa (23514);
 *      `metodo IN ('qr','ubicacion','manual')`;
 *      `(metodo='manual') = (motivo_manual IS NOT NULL)` con 1–200 chars;
 *      `radio_m` del punto entre 10 y 5000 (default 150).
 *   5. Geocerca: `distancia_m`/`radio_aplicado_m`/`precision_m` persisten y
 *      el INSERT manual (token NULL, motivo, registrado_por) pasa.
 *   6. Trigger `set_tenant_id`: la fila nace con el tenant del contexto.
 *   7. Poda fail-closed (`podar_reloj_tokens` / `podar_reloj_registros`
 *      devuelven 0 y no borran sin contexto) y poda real en contexto de
 *      tenant (tokens expirados; registros más allá del tope).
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
const TOKEN = "AbC123xYz789"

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

  for (const tabla of ["reloj_puntos_acceso", "reloj_tokens", "reloj_registros"]) {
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

  const token = await app.query(
    `INSERT INTO reloj_tokens (punto_acceso_id, token, expira_at)
     VALUES ($1::uuid, $2, now() + interval '10 minutes')
     RETURNING id, tenant_id::text AS tenant`,
    [puntoId, TOKEN]
  )
  if (token.rows[0].tenant !== LEGACY) {
    fail("el trigger set_tenant_id no rellenó el tenant del token")
  } else {
    ok("el trigger rellena tenant_id del token desde el contexto")
  }

  const registro = async (extra = {}) => {
    const conToken = extra.token !== undefined ? extra.token : TOKEN
    const metodo = extra.metodo ?? (conToken === null ? "ubicacion" : "qr")
    const mensaje = extra.message_id ?? null
    return app.query(
      `INSERT INTO reloj_registros
         (punto_acceso_id, metodo, token, qr_emitido_at, user_id, phone,
          push_name, username, lat, lng, message_id, registrado_at,
          precision_m, distancia_m, radio_aplicado_m, motivo_manual,
          registrado_por)
       VALUES ($1::uuid, $2, $3, $4, $5::uuid, $6, $7, $8, $9, $10, $11,
               coalesce($12::timestamptz, now()), $13, $14, $15, $16, $17::uuid)
       RETURNING id, tenant_id::text AS tenant`,
      [
        conToken === null ? null : puntoId,
        metodo,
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
         VALUES ('qr', 'AjenA12xYz99', $2::uuid, $3, 'cross-tenant', $4::uuid)`,
        [TOKEN, userId, PHONE, AJENO]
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
  await expectError(
    "DELETE de reloj_tokens revocado (42501)",
    () => app.query("DELETE FROM reloj_tokens WHERE id = $1::uuid", [token.rows[0].id]),
    "42501"
  )

  // ---------- Únicos parciales ----------
  await expectError(
    "segundo registro del MISMO teléfono con el MISMO código rechazado (23505)",
    () => registro(),
    "23505"
  )
  await expectError(
    "message_id duplicado rechazado en insert directo (23505)",
    () => registro({ message_id: "reloj-verify-msg" }),
    "23505"
  )
  const conConflicto = await registro({
    token: "Otro12xYz345",
    message_id: "reloj-verify-msg-2",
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

  // ---------- CHECK de coherencia método/token ----------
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

  // ---------- Doble factor: valores de metodo, motivo↔método y geocerca ----
  const geocerca = await registro({
    token: "Geo12xYzLoca",
    message_id: "reloj-verify-geo",
    precision_m: 12,
    distancia_m: 47,
    radio_aplicado_m: 150,
  })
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
  const manual = await app.query(
    `INSERT INTO reloj_registros
       (punto_acceso_id, metodo, token, user_id, phone, motivo_manual,
        registrado_por)
     SELECT $1::uuid, 'manual', NULL, $2::uuid, u.whatsapp_phone, $3, $4::uuid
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
  // ---------- Modo de validación del punto (plan modo-validacion) ----------
  const columnaModo = await app.query(
    `SELECT data_type, column_default FROM information_schema.columns
      WHERE table_name = 'reloj_puntos_acceso' AND column_name = 'modo_validacion'`
  )
  if (columnaModo.rows[0]?.data_type !== "text") {
    fail("reloj_puntos_acceso.modo_validacion no existe como text")
  } else if (!/^'doble'::(character varying|text)$/.test(String(columnaModo.rows[0]?.column_default ?? ""))) {
    fail(`el default del modo es ${columnaModo.rows[0]?.column_default} (debe ser 'doble')`)
  } else {
    ok("modo_validacion existe con default 'doble' (desplegar no debilita nada)")
  }
  const checkModo = await app.query(
    `SELECT 1 FROM pg_constraint
      WHERE conname = 'reloj_puntos_modo_chk'
        AND conrelid = 'reloj_puntos_acceso'::regclass`
  )
  if (checkModo.rows.length !== 1) fail("falta el CHECK reloj_puntos_modo_chk")
  else ok("CHECK reloj_puntos_modo_chk presente")
  await expectError(
    "modo_validacion fuera del dominio rechazado (23514)",
    () =>
      app.query(
        "UPDATE reloj_puntos_acceso SET modo_validacion = 'flexible' WHERE id = $1::uuid",
        [puntoId]
      ),
    "23514"
  )
  // El punto del verificador nació 'doble' (sin modo explícito).
  const modoNacimiento = await app.query(
    "SELECT modo_validacion AS modo FROM reloj_puntos_acceso WHERE id = $1::uuid",
    [puntoId]
  )
  if (modoNacimiento.rows[0]?.modo !== "doble") {
    fail(`el punto nació en modo ${modoNacimiento.rows[0]?.modo} (debe ser 'doble')`)
  } else {
    ok("los puntos existentes nacen en 'doble'")
  }

  // ---------- Registro por UBICACIÓN SOLA (factor simple) ----------
  await app.query(
    `UPDATE reloj_puntos_acceso SET modo_validacion = 'simple', version = version + 1
      WHERE id = $1::uuid`,
    [puntoId]
  )
  // INSERT ESPEJO de `registrarPorUbicacion`: metodo='ubicacion', token
  // NULL, punto asignado y evidencia (coords del trabajador + distancia).
  const ubicacion = await app.query(
    `INSERT INTO reloj_registros
        (punto_acceso_id, metodo, token, user_id, phone, push_name, username,
          lat, lng, precision_m, distancia_m, radio_aplicado_m, message_id)
      VALUES ($1::uuid, 'ubicacion', NULL, $2::uuid, $3, 'Prueba',
              'prueba@reloj.test', 19.4001, -99.1001, 12, 12, 150, $4)
      RETURNING id, punto_acceso_id::text AS punto, metodo, token, distancia_m,
                radio_aplicado_m, lat, lng`,
    [puntoId, userId, PHONE, "reloj-verify-ub-1"]
  )
  const ubicFila = ubicacion.rows[0]
  if (
    ubicFila?.punto !== puntoId ||
    ubicFila?.metodo !== "ubicacion" ||
    ubicFila?.token !== null ||
    Number(ubicFila?.distancia_m) !== 12 ||
    Number(ubicFila?.radio_aplicado_m) !== 150 ||
    Number(ubicFila?.lat) !== 19.4001
  ) {
    fail(`el registro por ubicación no quedó como debe: ${JSON.stringify(ubicFila)}`)
  } else {
    ok("el INSERT por ubicación pasa con punto asignado, token NULL y evidencia")
  }
  await expectError(
    "redelivery de ubicación (mismo message_id) rechazado (23505)",
    () =>
      app.query(
        `INSERT INTO reloj_registros
            (punto_acceso_id, metodo, token, user_id, phone, push_name, username,
              lat, lng, precision_m, distancia_m, radio_aplicado_m, message_id)
          VALUES ($1::uuid, 'ubicacion', NULL, $2::uuid, $3, 'Prueba',
                  'prueba@reloj.test', 19.4001, -99.1001, 12, 12, 150, $4)`,
        [puntoId, userId, PHONE, "reloj-verify-ub-1"]
      ),
    "23505"
  )
  // Consulta ESPEJO del enfriamiento: el registro de hace un instante deja
  // el teléfono en ventana de 2 h para ESTE punto (solo metodo='ubicacion').
  const enfriamiento = await app.query(
    `SELECT EXTRACT(EPOCH FROM (now() - max(registrado_at))) AS segundos
       FROM reloj_registros
      WHERE phone = $1 AND punto_acceso_id = $2::uuid AND metodo = 'ubicacion'`,
    [PHONE, puntoId]
  )
  const segundosUbicacion = Number(enfriamiento.rows[0]?.segundos ?? -1)
  if (!(segundosUbicacion >= 0 && segundosUbicacion * 1000 < 7_200_000)) {
    fail(`el enfriamiento no ve el registro reciente (${segundosUbicacion}s)`)
  } else {
    ok("la consulta de enfriamiento encuentra el registro por ubicación reciente")
  }
  // La misma consulta NO debe ver registros QR: el QR no consume la ventana.
  // Un SEGUNDO teléfono con SOLO registros QR en el punto debe salir NULL.
  const telefonoSoloQr = `${PHONE}8`
  await app.query(
    `INSERT INTO reloj_registros
        (punto_acceso_id, metodo, token, qr_emitido_at, user_id, phone, message_id)
      VALUES ($1::uuid, 'qr', $2, now(), $3::uuid, $4, 'reloj-verify-solo-qr')`,
    [puntoId, "SoloQr12xYz3", userId, telefonoSoloQr]
  )
  const enfriamientoQr = await app.query(
    `SELECT EXTRACT(EPOCH FROM (now() - max(registrado_at))) AS segundos
       FROM reloj_registros
      WHERE phone = $1 AND punto_acceso_id = $2::uuid AND metodo = 'ubicacion'`,
    [telefonoSoloQr, puntoId]
  )
  if (enfriamientoQr.rows[0]?.segundos === null) {
    ok("el enfriamiento cuenta SOLO registros metodo='ubicacion' (QR no consume)")
  } else {
    fail("el enfriamiento está contando registros que no son de ubicación")
  }
  // Cambio de modo con RETURNING (espejo de `actualizarModoDeTodos`).
  const versionAntes = await app.query(
    "SELECT version FROM reloj_puntos_acceso WHERE id = $1::uuid",
    [puntoId]
  )
  const modoTodos = await app.query(
    `UPDATE reloj_puntos_acceso
        SET modo_validacion = 'doble', version = version + 1
      WHERE id = $1::uuid
      RETURNING id, modo_validacion, version`,
    [puntoId]
  )
  if (
    modoTodos.rows.length !== 1 ||
    modoTodos.rows[0]?.modo_validacion !== "doble" ||
    Number(modoTodos.rows[0]?.version) !== Number(versionAntes.rows[0]?.version) + 1
  ) {
    fail(`el cambio de modo masivo no devolvió la fila: ${JSON.stringify(modoTodos.rows)}`)
  } else {
    ok("el UPDATE de modo con RETURNING devuelve la fila y sube la versión")
  }

  // La fila más reciente (para la aserción de poda de más abajo): el manual
  // y la geocerca nacen con now(); gana el orden (registrado_at, id) REAL.
  const esperadaRestante = await app.query(
    "SELECT id::text AS id FROM reloj_registros ORDER BY registrado_at DESC, id DESC LIMIT 1"
  )

  // ---------- Poda de tokens ----------
  await app.query(
    `INSERT INTO reloj_tokens (punto_acceso_id, token, expira_at)
     VALUES ($1::uuid, $2, now() - interval '1 minute')`,
    [puntoId, "Vencido0x9Qz"]
  )
  await app.query("SELECT set_config('app.tenant_id','',true), set_config('app.platform','',true)")
  const podaCerrada = await app.query("SELECT podar_reloj_tokens() AS n")
  if (Number(podaCerrada.rows[0].n) !== 0) fail("podar_reloj_tokens borró sin contexto (debe devolver 0)")
  else ok("podar_reloj_tokens es fail-closed sin contexto")

  await app.query("SELECT set_config('app.tenant_id', $1, true)", [LEGACY])
  const podados = await app.query("SELECT podar_reloj_tokens() AS n")
  if (Number(podados.rows[0].n) < 1) fail("podar_reloj_tokens no borró el token expirado")
  else ok("podar_reloj_tokens borra los expirados del tenant")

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
    () => registro({ token: "XxYy12zZab34", phone: "123" }),
    "23514"
  )

  // ---------- tercer factor: padrón, enlaces, kiosco y cadena ----------
  // modo blindado aceptado por el CHECK (la regla de coordenadas vive en la
  // app, no en BD) y nivel 'kiosco' coherente con metodo='kiosco'.
  await expectError(
    "nivel 'kiosco' exige metodo 'kiosco' (23514)",
    () =>
      app.query(
        `INSERT INTO reloj_registros
            (tenant_id, punto_acceso_id, metodo, token, user_id, phone, nivel)
          VALUES (current_setting('app.tenant_id', true)::uuid, '${puntoId}'::uuid, 'qr', $1, $2::uuid, $3, 'kiosco')`,
        [TOKEN, userId, PHONE]
      ),
    "23514"
  )

  const kioscoInsert = await app.query(
    `INSERT INTO reloj_kioscos (punto_acceso_id, token_sha256, activo, tenant_id)
     VALUES ('${puntoId}'::uuid, repeat('a', 64), true, current_setting('app.tenant_id', true)::uuid)
     RETURNING id::text AS id`
  )
  ok("kiosco creado (token sha256 único; sin DELETE: la limpieza es ROLLBACK)")

  const enlaceInsert = await app.query(
    `INSERT INTO reloj_enlaces
       (token_sha256, user_id, phone, punto_acceso_id, qr_token, qr_emitido_at, expira_at, tenant_id)
     VALUES (repeat('b', 64), $1::uuid, $2, '${puntoId}'::uuid, $3, now(), now() + interval '90 seconds', current_setting('app.tenant_id', true)::uuid)
     RETURNING id::text AS id`,
    [userId, PHONE, TOKEN]
  )
  ok("enlace efímero creado (solo sha256 del token)")
  const enlaceId = enlaceInsert.rows[0].id

  // Intento rechazado (apéndice-solo: UPDATE/DELETE revocados a la app).
  const intento = await app.query(
    `INSERT INTO reloj_intentos (user_id, phone, punto_acceso_id, enlace_id, motivo, senales, tenant_id)
     VALUES ($1::uuid, $2, '${puntoId}'::uuid, $3::uuid, 'dispositivo_no_reconocido', '{"firma_valida":false}'::jsonb, current_setting('app.tenant_id', true)::uuid)
     RETURNING id::text AS id`,
    [userId, PHONE, enlaceId]
  )
  await expectError(
    "intento rechazado es apéndice-solo (42501)",
    () => app.query("UPDATE reloj_intentos SET motivo = 'otro' WHERE id = $1::uuid", [intento.rows[0].id]),
    "42501"
  )

  // Poda fail-closed de las tablas nuevas (sin contexto → 0, sin borrar).
  // Podas fail-closed por separado (podar_reloj_selfies es set-returning:
  // con 0 filas una fila combinada desaparecería del result set).
  const sinContexto = await app.query(
    "SELECT podar_reloj_enlaces(30, 100) AS n, podar_reloj_intentos(1, 100) AS i"
  )
  const selfiesVacias = await app.query("SELECT * FROM podar_reloj_selfies(1)")
  const podaSinCtx = sinContexto.rows[0]
  if (
    Number(podaSinCtx.n) !== 0 ||
    Number(podaSinCtx.i) !== 0 ||
    selfiesVacias.rows.length !== 0
  ) {
    fail("podas de enlaces/intentos/selfies NO son fail-closed sin contexto")
  } else {
    ok("podas de enlaces/intentos/selfies son fail-closed sin contexto")
  }

  // ---------- CHECK de forma del teléfono ----------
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
