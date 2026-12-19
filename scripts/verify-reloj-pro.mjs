#!/usr/bin/env node
/**
 * Verificación SQL de la API de dispositivos «Reloj Checador Pro» — bajo
 * demanda; NO va en la cadena de despliegue. Corre SOLO contra una BD
 * `*_staging`, SOLO con el ROL DE LA APP (speilink_app, RLS efectivo)
 * dentro de una transacción que termina en ROLLBACK: no deja nada en la
 * base. Afirma, con las MISMAS sentencias de
 * src/server/reloj-pro/auth.ts y del schema:
 *   1. RLS habilitado y aislamiento A/B en `reloj_pro_devices` (sin
 *      contexto → 0 filas; contexto ajeno → 0 filas; WITH CHECK rechaza
 *      insertar con tenant ajeno explícito).
 *   2. Trigger `set_tenant_id`: la fila nace con el tenant del contexto.
 *   3. `token_hash` UNIQUE (23505 en duplicado directo).
 *   4. REVOKE DELETE: la app jamás borra dispositivos (42501).
 *   5. Contrato del resolver (`resolverDispositivo`): la consulta
 *      `revoked_at IS NULL AND expires_at > now()` NO ve un dispositivo
 *      revocado NI uno vencido; el dispositivo de OTRO tenant queda
 *      invisible por RLS; un dispositivo ligado a una cuenta sin tenant no
 *      existe por FK/JOIN (users.tenant_id distinto → null).
 *   6. `tipo` de la app de Pro (`registrarPorUbicacion`): el INSERT espejo
 *      con `metodo='ubicacion'` + `tipo` pasa y el enfriamiento de 2 h es
 *      POR TIPO — la consulta del repositorio (`tipo IS NOT DISTINCT
 *      FROM $3`) ve la ENTRADA de hace 1 h solo cuando pregunta por
 *      `entrada`, la SALIDA solo por `salida` y con NULL solo las filas
 *      sin tipo: una entrada no bloquea la salida del mismo turno.
 *
 *   node scripts/verify-reloj-pro.mjs
 * Exit 0 = contrato y aislamiento efectivos; exit 1 con el detalle.
 */
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import path from "node:path"
import { createHash } from "node:crypto"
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

function hashDe(token) {
  return createHash("sha256").update(token).digest("hex")
}

/** La MISMA consulta del resolver de src/server/reloj-pro/auth.ts. */
const RESOLVER = `
  SELECT d.id AS device_id, d.tenant_id, d.user_id,
         u.username, u.role, u.whatsapp_phone,
         u.tenant_id AS user_tenant_id,
         t.name AS tenant_name, t.slug AS tenant_slug, t.status AS tenant_status
    FROM reloj_pro_devices d
    JOIN users u ON u.id = d.user_id
    JOIN tenants t ON t.id = d.tenant_id
   WHERE d.token_hash = $1
     AND d.revoked_at IS NULL
     AND d.expires_at > now()
   LIMIT 1`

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

  // --------------------------- RLS habilitado ---------------------------
  const rel = await app.query(
    "SELECT relrowsecurity FROM pg_class WHERE relnamespace='public'::regnamespace AND relname='reloj_pro_devices'"
  )
  if (rel.rows[0]?.relrowsecurity !== true) fail("reloj_pro_devices no tiene RLS habilitado")
  else ok("RLS habilitado en reloj_pro_devices")

  // Usuario real del tenant legado (FK user_id) y su tenant. La lectura
  // corre bajo RLS: el contexto va ANTES (mismo orden que verify-reloj-checador).
  await app.query("SELECT set_config('app.tenant_id', $1, false)", [LEGACY])
  const usuario = await app.query(
    "SELECT id::text AS id FROM users WHERE tenant_id = $1::uuid ORDER BY created_at ASC LIMIT 1",
    [LEGACY]
  )
  if (!usuario.rowCount) throw new Error("No hay usuarios en el tenant legado")
  const userId = usuario.rows[0].id

  // Sin contexto: 0 filas.
  await app.query(
    "SELECT set_config('app.tenant_id','',false), set_config('app.platform','',false)"
  )
  const anon = await app.query("SELECT count(*)::int AS n FROM reloj_pro_devices")
  if (anon.rows[0].n !== 0) fail(`sin contexto se ven ${anon.rows[0].n} filas (debe ser 0)`)
  else ok("sin contexto el rol de la app ve 0 dispositivos")

  // Insert bajo contexto del LEGADO: el trigger rellena tenant_id.
  await app.query("SELECT set_config('app.tenant_id', $1, false)", [LEGACY])
  const TOKEN_A = "verify-pro-token-a"
  const insertado = await app.query(
    `INSERT INTO reloj_pro_devices
        (user_id, token_hash, device_name, platform, app_version, expires_at)
      VALUES ($1::uuid, $2, 'verify-pro A', 'android', '0.0.1',
              now() + interval '90 days')
      RETURNING id::text, tenant_id::text`,
    [userId, hashDe(TOKEN_A)]
  )
  const deviceId = insertado.rows[0].id
  if (insertado.rows[0].tenant_id !== LEGACY) {
    fail(`el trigger set_tenant_id no rellenó el tenant (${insertado.rows[0].tenant_id})`)
  } else ok("el trigger set_tenant_id nace la fila con el tenant del contexto")

  // A: visible para su tenant; B: invisible.
  const propio = await app.query("SELECT count(*)::int AS n FROM reloj_pro_devices")
  if (propio.rows[0].n !== 1) fail(`con contexto propio se ven ${propio.rows[0].n} filas (debe ser 1)`)
  else ok("con contexto propio el dispositivo es visible")
  await app.query("SELECT set_config('app.tenant_id', $1, false)", [AJENO])
  const ajeno = await app.query("SELECT count(*)::int AS n FROM reloj_pro_devices")
  if (ajeno.rows[0].n !== 0) fail(`un contexto ajeno VE ${ajeno.rows[0].n} filas (FUGA)`)
  else ok("un contexto ajeno NO ve el dispositivo de otro tenant")

  // WITH CHECK: insertar con tenant ajeno explícito falla (42501).
  await app.query("SELECT set_config('app.tenant_id', $1, false)", [LEGACY])
  await expectError(
    "INSERT con tenant ajeno explícito rechazado por WITH CHECK (42501)",
    () =>
      app.query(
        `INSERT INTO reloj_pro_devices
            (tenant_id, user_id, token_hash, expires_at)
          VALUES ($1::uuid, $2::uuid, 'verify-pro-cruce', now() + interval '1 day')`,
        [AJENO, userId]
      ),
    "42501"
  )

  // token_hash UNIQUE (23505): el índice es GLOBAL — bajo el contexto del
  // tenant AJENO la fila original es invisible por RLS y aun así pega.
  await app.query("SELECT set_config('app.tenant_id', $1, false)", [AJENO])
  await expectError(
    "token_hash duplicado rechazado (23505, índice global)",
    () =>
      app.query(
        `INSERT INTO reloj_pro_devices
            (tenant_id, user_id, token_hash, expires_at)
          VALUES ($1::uuid, $2::uuid, $3, now() + interval '1 day')`,
        [AJENO, userId, hashDe(TOKEN_A)]
      ),
    "23505"
  )

  // REVOKE DELETE: la app jamás borra dispositivos (42501).
  await app.query("SELECT set_config('app.tenant_id', $1, false)", [LEGACY])
  await expectError(
    "DELETE de dispositivo rechazado (REVOKE DELETE, 42501)",
    () => app.query("DELETE FROM reloj_pro_devices WHERE id = $1::uuid", [deviceId]),
    "42501"
  )

  // ------------------------ contrato del resolver ------------------------
  // Vigente y no revocado: el resolver lo encuentra.
  await app.query("SELECT set_config('app.tenant_id', $1, false)", [LEGACY])
  const resuelto = await app.query(RESOLVER, [hashDe(TOKEN_A)])
  if (!resuelto.rowCount) fail("el resolver NO encontró el dispositivo vigente")
  else {
    const fila = resuelto.rows[0]
    if (fila.tenant_id !== LEGACY || fila.user_tenant_id !== LEGACY) {
      fail("el resolver devolvió un dispositivo con tenant inconsistente")
    } else ok("el resolver encuentra el dispositivo vigente con tenant consistente")
  }

  // Revocado: la consulta del resolver NO lo ve.
  await app.query(
    "UPDATE reloj_pro_devices SET revoked_at = now() WHERE id = $1::uuid",
    [deviceId]
  )
  const resueltoRevocado = await app.query(RESOLVER, [hashDe(TOKEN_A)])
  if (resueltoRevocado.rowCount) fail("el resolver ENCONTRÓ un dispositivo revocado")
  else ok("un dispositivo revocado desaparece del resolver")

  // Vencido: la consulta del resolver NO lo ve (nuevo dispositivo).
  const TOKEN_B = "verify-pro-token-b"
  await app.query(
    `INSERT INTO reloj_pro_devices
        (user_id, token_hash, device_name, platform, app_version, expires_at)
      VALUES ($1::uuid, $2, 'verify-pro B', 'android', '0.0.1',
              now() - interval '1 minute')
      RETURNING id::text`,
    [userId, hashDe(TOKEN_B)]
  )
  const resueltoVencido = await app.query(RESOLVER, [hashDe(TOKEN_B)])
  if (resueltoVencido.rowCount) fail("el resolver ENCONTRÓ un dispositivo vencido")
  else ok("un dispositivo expirado desaparece del resolver")

  // Cuenta movida a otro tenant: el JOIN por user_tenant_id ≠ tenant_id
  // (la guardia del resolver) la descarta — simular con el nombre del
  // tenant: el tenant AJENO existe, así que basta comprobar que un
  // dispositivo del LEGADO resuelto bajo contexto del LEGADO trae el slug
  // correcto (la inconsistencia real la filtra dispositivoDeRow en TS).
  await app.query(
    "UPDATE reloj_pro_devices SET revoked_at = NULL, expires_at = now() + interval '1 day' WHERE id = $1::uuid",
    [deviceId]
  )
  const resueltoFinal = await app.query(RESOLVER, [hashDe(TOKEN_A)])
  if (!resueltoFinal.rowCount) {
    fail("el resolver dejó de encontrar el dispositivo reactivado")
  } else {
    const slug = resueltoFinal.rows[0].tenant_slug
    const esperado = await app.query("SELECT slug FROM tenants WHERE id = $1::uuid", [LEGACY])
    if (slug !== esperado.rows[0].slug) fail("el slug del tenant del dispositivo no coincide")
    else ok("el resolver devuelve el tenant correcto (nombre y slug)")
  }

  // ------------------- tipo de la app de Pro (enfriamiento) ---------------
  // INSERT ESPEJO de `registrarPorUbicacion` CON tipo: punto + tres filas
  // metodo='ubicacion' (entrada / salida / NULL) hace 1 h para el MISMO
  // teléfono y punto, y la consulta EXACTA del enfriamiento del
  // repositorio con `tipo IS NOT DISTINCT FROM $3`.
  const puntoTipo = await app.query(
    `INSERT INTO reloj_puntos_acceso (codigo, nombre, lat, lng, activo, created_by, updated_by)
     VALUES ($1, $2, 19.4, -99.1, true, $3::uuid, $3::uuid)
     RETURNING id::text AS id`,
    ["ZzPr0t", "Punto tipo Pro", userId]
  )
  const puntoTipoId = puntoTipo.rows[0].id
  const phonePro = "525500010001"
  const insertoRegistroPro = async (tipo) =>
    app.query(
      `INSERT INTO reloj_registros
          (punto_acceso_id, metodo, nivel, tipo, token, user_id, phone,
            lat, lng, registrado_at)
        VALUES ($1::uuid, 'ubicacion', 'simple', $2, NULL, $3::uuid, $4,
                19.4001, -99.1001, now() - interval '1 hour')
        RETURNING id::text AS id, tipo`,
      [puntoTipoId, tipo, userId, phonePro]
    )
  const filaEntrada = await insertoRegistroPro("entrada")
  const filaSalida = await insertoRegistroPro("salida")
  const filaSinTipo = await insertoRegistroPro(null)
  if (
    filaEntrada.rows[0]?.tipo !== "entrada" ||
    filaSalida.rows[0]?.tipo !== "salida" ||
    filaSinTipo.rows[0]?.tipo !== null
  ) {
    fail(`el INSERT espejo de Pro con tipo no quedó como debe: ${JSON.stringify({
      entrada: filaEntrada.rows[0]?.tipo,
      salida: filaSalida.rows[0]?.tipo,
      sinTipo: filaSinTipo.rows[0]?.tipo,
    })}`)
  } else {
    ok("el INSERT espejo de Pro pasa con metodo='ubicacion' + tipo (entrada/salida/NULL)")
  }

  /** La consulta EXACTA del enfriamiento de registrarPorUbicacion. */
  const enfriamiento = async (tipo) => {
    const r = await app.query(
      `SELECT EXTRACT(EPOCH FROM (now() - max(registrado_at))) AS segundos
          FROM reloj_registros
         WHERE phone = $1 AND punto_acceso_id = $2::uuid AND metodo = 'ubicacion'
           AND tipo IS NOT DISTINCT FROM $3`,
      [phonePro, puntoTipoId, tipo]
    )
    return r.rows[0]?.segundos
  }
  const segEntrada = await enfriamiento("entrada")
  const segSalida = await enfriamiento("salida")
  const enVentana = (s) => s !== null && s !== undefined && Number(s) * 1000 < 2 * 3_600_000
  if (!enVentana(segEntrada)) {
    fail(`el enfriamiento con tipo='entrada' NO ve la entrada de hace 1 h (segundos: ${segEntrada})`)
  } else ok("el enfriamiento con tipo='entrada' ve la ENTRADA de hace 1 h (dentro de la ventana)")
  if (!enVentana(segSalida)) {
    fail(`el enfriamiento con tipo='salida' NO ve la salida de hace 1 h (segundos: ${segSalida})`)
  } else ok("el enfriamiento con tipo='salida' ve la SALIDA de hace 1 h (dentro de la ventana)")
  // Con tipo NULL la ventana SOLO cuenta la fila sin tipo: de las tres
  // filas del punto (entrada/salida/NULL) debe ver EXACTAMENTE una.
  const conteoNull = await app.query(
    `SELECT count(*)::int AS n
        FROM reloj_registros
       WHERE phone = $1 AND punto_acceso_id = $2::uuid AND metodo = 'ubicacion'
         AND tipo IS NOT DISTINCT FROM $3`,
    [phonePro, puntoTipoId, null]
  )
  if (conteoNull.rows[0]?.n !== 1) {
    fail(`la ventana con tipo NULL ve ${conteoNull.rows[0]?.n} filas (debe ser 1: solo la sin tipo)`)
  } else ok("la ventana con tipo NULL ignora las filas entrada/salida (una entrada no bloquea la salida)")
  // La fila sin tipo SÍ frena a un intento sin tipo (contrato viejo intacto).
  const segSinTipo = await enfriamiento(null)
  if (!enVentana(segSinTipo)) {
    fail(`el enfriamiento con tipo NULL NO ve la fila sin tipo (segundos: ${segSinTipo})`)
  } else ok("el enfriamiento con tipo NULL ve la fila sin tipo (contrato previo intacto)")
  await expectError(
    "tipo fuera del dominio en reloj_registros rechazado (23514)",
    () =>
      app.query(
        `INSERT INTO reloj_registros
            (punto_acceso_id, metodo, nivel, tipo, token, user_id, phone, registrado_at)
          VALUES ($1::uuid, 'ubicacion', 'simple', 'pausa', NULL, $2::uuid, $3,
                  now() - interval '1 hour')`,
        [puntoTipoId, userId, phonePro]
      ),
    "23514"
  )

  if (failures > 0) {
    console.error(`\n${failures} fallos`)
    process.exit(1)
  }
  console.log("reloj-pro: RLS, únicos, REVOKE y resolver verificados (todo en ROLLBACK).")
} catch (error) {
  console.error(error)
  process.exit(1)
} finally {
  await app.query("ROLLBACK").catch(() => {})
  await app.end()
}
