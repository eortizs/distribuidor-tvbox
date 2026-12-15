#!/usr/bin/env node
/**
 * Verificación SQL de las UBICACIONES ENVIADAS POR WHATSAPP — bajo demanda;
 * NO va en la cadena de despliegue. Corre SOLO con el ROL DE LA APP
 * (speilink_app, RLS efectivo) dentro de una transacción que termina en
 * ROLLBACK: no deja nada en la base. Afirma, con las MISMAS sentencias de
 * src/server/whatsapp/ubicaciones.ts y del gateway:
 *   1. RLS habilitado y aislamiento A/B (sin contexto y contexto ajeno → 0;
 *      WITH CHECK rechaza tenant ajeno).
 *   2. REVOKE DELETE (42501) a la app.
 *   3. Índices únicos parciales: una sola fila viva por usuario y dedupe por
 *      `message_id` en ubicaciones fijas (ON CONFLICT DO NOTHING → 0 filas).
 *   4. Upsert en vivo: primera inserta (xmax = 0), las siguientes actualizan
 *      la MISMA fila, conservan metadatos con COALESCE y suben
 *      `actualizaciones`.
 *   5. Poda fail-closed sin contexto (devuelve 0 y no borra) y poda por
 *      antigüedad/tope en contexto de tenant y de plataforma.
 *
 *   node scripts/verify-wa-ubicaciones.mjs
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
const AJENO = "11111111-2222-4333-8444-555555555555"
const PHONE = "525500009987"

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
  await app.query("BEGIN")
  await app.query("SELECT set_config('app.tenant_id', $1, true)", [LEGACY])

  const rel = await app.query(
    "SELECT relrowsecurity FROM pg_class WHERE relnamespace='public'::regnamespace AND relname='wa_ubicaciones'"
  )
  if (rel.rows[0]?.relrowsecurity !== true) fail("wa_ubicaciones no tiene RLS habilitado")
  else ok("RLS habilitado en wa_ubicaciones")

  const usuario = await app.query(
    "SELECT id::text AS id FROM users WHERE tenant_id = $1::uuid LIMIT 1",
    [LEGACY]
  )
  if (!usuario.rows[0]) throw new Error("No hay usuario en el tenant legado para la aserción")
  const userId = usuario.rows[0].id

  const insertarEstatica = (messageId) =>
    app.query(
      `INSERT INTO wa_ubicaciones
         (user_id, phone, push_name, message_id, lat, lng, nombre, direccion,
          comentario, precision_m, velocidad_mps, en_vivo)
       VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, false)
       ON CONFLICT (tenant_id, message_id)
         WHERE message_id IS NOT NULL AND NOT en_vivo
         DO NOTHING
       RETURNING id, tenant_id::text AS tenant_id`,
      [
        userId,
        PHONE,
        "Prueba",
        messageId,
        19.432608,
        -99.133209,
        "Casa",
        "Calle 1",
        "nota",
        10,
        1.5,
      ]
    )

  const upsertVivo = (input) =>
    app.query(
      `INSERT INTO wa_ubicaciones
         (user_id, phone, push_name, message_id, lat, lng, nombre, direccion,
          comentario, precision_m, velocidad_mps, en_vivo, actualizaciones)
       VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, true, 0)
       ON CONFLICT (tenant_id, user_id) WHERE en_vivo DO UPDATE
          SET phone = EXCLUDED.phone,
              push_name = COALESCE(EXCLUDED.push_name, wa_ubicaciones.push_name),
              message_id = EXCLUDED.message_id,
              lat = EXCLUDED.lat,
              lng = EXCLUDED.lng,
              nombre = COALESCE(EXCLUDED.nombre, wa_ubicaciones.nombre),
              direccion = COALESCE(EXCLUDED.direccion, wa_ubicaciones.direccion),
              comentario = COALESCE(EXCLUDED.comentario, wa_ubicaciones.comentario),
              precision_m = EXCLUDED.precision_m,
              velocidad_mps = EXCLUDED.velocidad_mps,
              actualizaciones = wa_ubicaciones.actualizaciones + 1,
              updated_at = now()
       RETURNING id, (xmax = 0) AS insertada, actualizaciones, lat, lng, nombre,
                 tenant_id::text AS tenant_id`,
      [
        userId,
        PHONE,
        "Prueba",
        input.messageId,
        input.lat,
        input.lng,
        input.nombre,
        input.direccion ?? null,
        input.comentario ?? null,
        input.precision ?? null,
        input.velocidad ?? null,
      ]
    )

  const contar = () =>
    app.query("SELECT count(*)::int AS n FROM wa_ubicaciones")
  const podar = (dias, max) =>
    app.query("SELECT podar_wa_ubicaciones($1, $2)::int AS n", [dias, max])

  // 1-3. Estática + trigger + dedupe.
  const estatica = await insertarEstatica("verify-msg-1")
  if (estatica.rowCount !== 1) fail("la primera ubicación fija no se insertó")
  else ok("la primera ubicación fija se inserta")
  if (estatica.rows[0]?.tenant_id !== LEGACY) fail("el trigger no rellenó tenant_id con el contexto")
  else ok("el trigger rellena tenant_id con el contexto")

  const repetida = await insertarEstatica("verify-msg-1")
  if (repetida.rowCount !== 0) fail("el dedupe por message_id no descartó la repetida")
  else ok("el dedupe por message_id descarta la repetida (0 filas)")

  await expectError(
    "el índice único parcial rechaza un message_id fijo duplicado",
    () =>
      app.query(
        `INSERT INTO wa_ubicaciones
           (user_id, phone, message_id, lat, lng, en_vivo)
         VALUES ($1::uuid, $2, $3, 19.4, -99.1, false)`,
        [userId, PHONE, "verify-msg-1"]
      ),
    "23505"
  )

  // 4. Upsert en vivo.
  const viva1 = await upsertVivo({
    messageId: "vivo-1",
    lat: 19.5,
    lng: -99.2,
    nombre: "Casa viva",
    direccion: "Calle Viva 1",
    precision: 8,
    velocidad: 2,
  })
  if (viva1.rows[0]?.insertada !== true) fail("la primera ubicación viva no se reportó insertada")
  else ok("la primera ubicación viva se inserta (insertada = true)")
  if (Number(viva1.rows[0]?.actualizaciones) !== 0) fail("la fila viva nace con actualizaciones != 0")
  else ok("la fila viva nace con actualizaciones = 0")

  const viva2 = await upsertVivo({
    messageId: "vivo-2",
    lat: 19.6,
    lng: -99.3,
    nombre: null,
    direccion: null,
    comentario: null,
    precision: null,
    velocidad: null,
  })
  if (viva2.rows[0]?.insertada !== false) fail("la actualización viva se reportó como inserción")
  else ok("la actualización viva reutiliza la fila (insertada = false)")
  if (String(viva2.rows[0]?.id) !== String(viva1.rows[0]?.id)) fail("la actualización viva creó otra fila")
  else ok("la actualización viva conserva el id de la fila viva")
  if (Number(viva2.rows[0]?.actualizaciones) !== 1) fail("actualizaciones no subió a 1")
  else ok("actualizaciones sube con cada actualización")
  if (Number(viva2.rows[0]?.lat) !== 19.6 || Number(viva2.rows[0]?.lng) !== -99.3) {
    fail("lat/lng no se actualizaron")
  } else ok("lat/lng se actualizan a la última posición")
  if (viva2.rows[0]?.nombre !== "Casa viva") fail("COALESCE no conservó el nombre previo")
  else ok("COALESCE conserva el nombre cuando la actualización no trae texto")

  await expectError(
    "el índice único parcial solo permite una fila viva por usuario",
    () =>
      app.query(
        `INSERT INTO wa_ubicaciones
           (user_id, phone, message_id, lat, lng, en_vivo)
         VALUES ($1::uuid, $2, 'vivo-3', 19.7, -99.4, true)`,
        [userId, PHONE]
      ),
    "23505"
  )

  // 1. RLS A/B + WITH CHECK.
  const totalLegacy = (await contar()).rows[0].n
  if (totalLegacy < 2) fail(`el contexto legado ve ${totalLegacy} filas (mínimo 2)`)

  await app.query("SELECT set_config('app.tenant_id', $1, true)", [""])
  const anonima = await contar()
  if (anonima.rows[0].n !== 0) fail(`sin contexto se ven ${anonima.rows[0].n} filas (debe ser 0)`)
  else ok("sin contexto no se ve ninguna ubicación")

  await app.query("SELECT set_config('app.tenant_id', $1, true)", [AJENO])
  const ajena = await contar()
  if (ajena.rows[0].n !== 0) fail(`un tenant ajeno ve ${ajena.rows[0].n} filas (FUGA)`)
  else ok("un tenant ajeno no ve ubicaciones del legado")

  await app.query("SELECT set_config('app.tenant_id', $1, true)", [LEGACY])
  await expectError(
    "insertar una ubicación con tenant ajeno falla (WITH CHECK)",
    () =>
      app.query(
        `INSERT INTO wa_ubicaciones
           (user_id, phone, message_id, lat, lng, en_vivo, tenant_id)
         VALUES ($1::uuid, $2, 'verify-cruzada', 19.4, -99.1, false, $3::uuid)`,
        [userId, PHONE, AJENO]
      ),
    "42501"
  )

  // 2. DELETE revocado.
  await expectError(
    "DELETE está revocado a la app",
    () => app.query("DELETE FROM wa_ubicaciones"),
    "42501"
  )

  // 5. Poda fail-closed.
  await app.query(
    "SELECT set_config('app.platform', '', true), set_config('app.tenant_id', '', true)"
  )
  const sinContexto = await podar(90, 100000)
  if (sinContexto.rows[0].n !== 0) fail("la poda sin contexto devolvió filas borradas")
  else ok("la poda sin contexto devuelve 0 (fail-closed)")
  await app.query(
    "SELECT set_config('app.tenant_id', $1, true), set_config('app.platform', '', true)",
    [LEGACY]
  )
  const trasFailClosed = await contar()
  if (trasFailClosed.rows[0].n !== totalLegacy) fail("la poda sin contexto borró filas")
  else ok("la poda sin contexto no borra nada")

  // 5a. Poda por antigüedad en contexto de tenant.
  await app.query(
    "UPDATE wa_ubicaciones SET updated_at = now() - interval '100 days' WHERE message_id = 'verify-msg-1'"
  )
  const podaVieja = await podar(90, 100000)
  if (podaVieja.rows[0].n < 1) fail("la poda por antigüedad no borró la fila de 100 días")
  else ok("la poda por antigüedad borra las filas de más de 90 días del tenant")
  const viejaRestante = await app.query(
    "SELECT count(*)::int AS n FROM wa_ubicaciones WHERE message_id = 'verify-msg-1'"
  )
  if (viejaRestante.rows[0].n !== 0) fail("la fila de 100 días sobrevivió a la poda")
  else ok("la fila de 100 días ya no existe")

  // 5b. Poda por tope de filas por tenant.
  await insertarEstatica("max-1")
  await insertarEstatica("max-2")
  await insertarEstatica("max-3")
  await app.query(
    "UPDATE wa_ubicaciones SET updated_at = now() - interval '3 minutes' WHERE message_id = 'max-1'"
  )
  await app.query(
    "UPDATE wa_ubicaciones SET updated_at = now() - interval '2 minutes' WHERE message_id = 'max-2'"
  )
  await app.query(
    "UPDATE wa_ubicaciones SET updated_at = now() - interval '1 minute' WHERE message_id = 'max-3'"
  )
  const podaTope = await podar(90, 1)
  if (podaTope.rows[0].n < 1) fail("la poda por tope no borró filas")
  else ok("la poda por tope borra las filas más viejas")
  const trasTope = await contar()
  if (trasTope.rows[0].n !== 1) fail(`tras la poda con tope 1 quedan ${trasTope.rows[0].n} filas`)
  else ok("tras la poda con tope 1 queda una sola fila del tenant")
  const sobreviviente = await app.query(
    "SELECT message_id FROM wa_ubicaciones LIMIT 1"
  )
  if (sobreviviente.rows[0]?.message_id !== "vivo-2") {
    fail(`sobrevivió ${sobreviviente.rows[0]?.message_id} en vez de la más reciente`)
  } else {
    ok("sobrevive la fila con updated_at más reciente")
  }

  // 5c. Poda en contexto de plataforma (antigüedad y tope por tenant).
  await app.query(
    "UPDATE wa_ubicaciones SET updated_at = now() - interval '120 days' WHERE message_id = 'vivo-2'"
  )
  await app.query(
    "SELECT set_config('app.platform', 'on', true), set_config('app.tenant_id', '', true)"
  )
  const podaPlataforma = await podar(90, 100000)
  if (podaPlataforma.rows[0].n < 1) fail("la poda de plataforma no borró la fila vieja")
  else ok("la poda de plataforma borra filas viejas de los tenants")
  const legacyTrasPlataforma = await app.query(
    "SELECT count(*)::int AS n FROM wa_ubicaciones WHERE tenant_id = $1::uuid",
    [LEGACY]
  )
  if (legacyTrasPlataforma.rows[0].n !== 0) fail("la fila vieja del legado sobrevivió a la poda de plataforma")
  else ok("la poda de plataforma alcanza al tenant legado")

  await app.query(
    "SELECT set_config('app.platform', '', true), set_config('app.tenant_id', $1, true)",
    [LEGACY]
  )
  await insertarEstatica("plat-max-1")
  await insertarEstatica("plat-max-2")
  await app.query("SELECT set_config('app.platform', 'on', true), set_config('app.tenant_id', '', true)")
  const podaPlataformaTope = await podar(90, 1)
  if (podaPlataformaTope.rows[0].n < 1) fail("la poda de plataforma por tope no borró filas")
  else ok("la poda de plataforma por tope borra las filas excedentes")
  const legacyTrasTopePlataforma = await app.query(
    "SELECT count(*)::int AS n FROM wa_ubicaciones WHERE tenant_id = $1::uuid",
    [LEGACY]
  )
  if (legacyTrasTopePlataforma.rows[0].n !== 1) {
    fail(`tras la poda de plataforma con tope 1 quedan ${legacyTrasTopePlataforma.rows[0].n} filas del legado`)
  } else {
    ok("la poda de plataforma con tope conserva una sola fila por tenant")
  }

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
console.log("Ubicaciones por WhatsApp verificadas: contrato y aislamiento efectivos (sin cambios persistentes).")
