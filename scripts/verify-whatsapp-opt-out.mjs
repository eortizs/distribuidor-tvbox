#!/usr/bin/env node
/**
 * Verificación SQL de la BAJA por WhatsApp (CANCELAR) — bajo demanda; NO va
 * en la cadena de despliegue. Corre SOLO con el ROL DE LA APP (speilink_app,
 * RLS efectivo) dentro de una transacción que termina en ROLLBACK: no deja
 * nada en la base. Afirma, con las MISMAS sentencias de
 * src/server/whatsapp/service.ts:
 *   1. El alta de la baja es un upsert: la primera vez `insertado = true`,
 *      la repetida `false` (y reactiva una baja levantada).
 *   2. El trigger rellena `tenant_id` con el contexto.
 *   3. RLS: sin contexto y con tenant ajeno la fila no existe; insertar con
 *      tenant ajeno falla (WITH CHECK); DELETE está revocado.
 *   4. La consulta de baja reconoce las dos formas del teléfono.
 *   5. La reactivación apaga la baja y guarda quién la levantó.
 *   6. El listado del panel devuelve la baja con su fecha.
 *
 *   node scripts/verify-whatsapp-opt-out.mjs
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
/** Canónica (52+10) y la forma legacy (52+1+10) del mismo teléfono de prueba. */
const CANONICA = "525500009987"
const LEGACY_FORMA = "5215500009987"

let failures = 0
function fail(what) {
  failures += 1
  console.error(`FAIL ${what}`)
}
function ok(what) {
  console.log(`ok - ${what}`)
}
/** Un fallo esperado aborta la transacción: cada aserción va en su savepoint. */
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
    "SELECT relrowsecurity FROM pg_class WHERE relnamespace='public'::regnamespace AND relname='wa_opt_outs'"
  )
  if (rel.rows[0]?.relrowsecurity !== true) fail("wa_opt_outs no tiene RLS habilitado")
  else ok("RLS habilitado en wa_opt_outs")

  const registrar = () =>
    app.query(
      `INSERT INTO wa_opt_outs (phone)
       VALUES ($1)
       ON CONFLICT (tenant_id, phone) DO UPDATE
          SET active = true,
              opted_out_at = now(),
              reactivated_at = NULL,
              reactivated_by = NULL,
              updated_at = now()
       RETURNING (xmax = 0) AS insertado, tenant_id::text AS tenant_id`,
      [CANONICA]
    )
  const esBaja = (phone) =>
    app.query(
      `SELECT 1 FROM wa_opt_outs
        WHERE active AND phone = ANY($1)
        LIMIT 1`,
      [phone]
    )

  // 1-2. Alta de la baja y tenant del trigger.
  const primera = await registrar()
  if (primera.rows[0]?.insertado !== true) fail("la primera baja no se reportó como nueva")
  else ok("la primera baja es nueva (insertado = true)")
  if (primera.rows[0]?.tenant_id !== LEGACY) fail("el trigger no rellenó tenant_id con el contexto")
  else ok("el trigger rellena tenant_id con el contexto")

  const repetida = await registrar()
  if (repetida.rows[0]?.insertado !== false) fail("la baja repetida se reportó como nueva")
  else ok("la baja repetida reutiliza la fila (insertado = false)")

  // 3. RLS.
  await app.query("SELECT set_config('app.tenant_id', $1, true)", [""])
  const anonima = await app.query(
    "SELECT count(*)::int AS n FROM wa_opt_outs WHERE phone = $1",
    [CANONICA]
  )
  if (anonima.rows[0].n !== 0) fail(`sin contexto se ven ${anonima.rows[0].n} filas (debe ser 0)`)
  else ok("sin contexto la baja no se ve")
  await app.query("SELECT set_config('app.tenant_id', $1, true)", [AJENO])
  const ajena = await app.query(
    "SELECT count(*)::int AS n FROM wa_opt_outs WHERE phone = $1",
    [CANONICA]
  )
  if (ajena.rows[0].n !== 0) fail(`un tenant ajeno ve ${ajena.rows[0].n} filas (FUGA)`)
  else ok("un tenant ajeno no ve la baja")
  await app.query("SELECT set_config('app.tenant_id', $1, true)", [LEGACY])
  await expectError(
    "insertar una baja con tenant ajeno falla (WITH CHECK)",
    () =>
      app.query(
        `INSERT INTO wa_opt_outs (phone, tenant_id) VALUES ($1, $2::uuid)`,
        ["525500009988", AJENO]
      ),
    "42501"
  )
  await expectError(
    "DELETE está revocado a la app",
    () => app.query(`DELETE FROM wa_opt_outs WHERE phone = $1`, [CANONICA]),
    "42501"
  )

  // 4. Las dos formas del teléfono.
  for (const [forma, esperado] of [
    [[CANONICA], 1],
    [[LEGACY_FORMA, CANONICA], 1],
    [[LEGACY_FORMA], 0],
    [["525500009999"], 0],
  ]) {
    const r = await esBaja(forma)
    const n = r.rowCount ?? 0
    if (n !== esperado) fail(`forma [${forma.join(", ")}]: ${n} filas (se esperaba ${esperado})`)
    else ok(`baja consultada con [${forma.join(", ")}] → ${esperado}`)
  }

  // 5. Reactivación.
  const usuario = await app.query(
    "SELECT id::text FROM users WHERE tenant_id = $1::uuid LIMIT 1",
    [LEGACY]
  )
  if (!usuario.rows[0]) throw new Error("No hay usuario en el tenant legado para la aserción")
  const reactivada = await app.query(
    `UPDATE wa_opt_outs
        SET active = false,
            reactivated_at = now(),
            reactivated_by = $2::uuid,
            updated_at = now()
      WHERE active AND phone = ANY($1)
      RETURNING reactivated_by::text AS por`,
    [[LEGACY_FORMA, CANONICA], usuario.rows[0].id]
  )
  if (reactivada.rowCount !== 1) fail("la reactivación no tocó la baja")
  else if (reactivada.rows[0].por !== usuario.rows[0].id) fail("la reactivación no guardó quién la hizo")
  else ok("la reactivación apaga la baja y guarda quién la levantó")
  const trasReactivar = await esBaja([CANONICA])
  if ((trasReactivar.rowCount ?? 0) !== 0) fail("tras reactivar el teléfono sigue dado de baja")
  else ok("tras reactivar el teléfono ya no está dado de baja")
  const segundaVez = await registrar()
  if (segundaVez.rows[0]?.insertado !== false || (await esBaja([CANONICA])).rowCount !== 1) {
    fail("re-registrar sobre una baja reactivada no la vuelve a activar")
  } else ok("re-registrar vuelve a activar la baja reactivada")

  // 6. Listado del panel.
  const listado = await app.query(
    `SELECT o.id, o.phone, o.opted_out_at, c.push_name, u.username
       FROM wa_opt_outs o
       LEFT JOIN wa_contacts c
         ON c.tenant_id = o.tenant_id AND c.phone = o.phone
       LEFT JOIN users u ON u.whatsapp_phone = o.phone
      WHERE o.active
      ORDER BY o.opted_out_at DESC
      LIMIT 500`
  )
  const fila = listado.rows.find((row) => row.phone === CANONICA)
  if (!fila || !(fila.opted_out_at instanceof Date)) fail("el listado no devuelve la baja con su fecha")
  else ok("el listado del panel devuelve la baja con su fecha")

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
console.log("Baja por WhatsApp verificada: contrato y aislamiento efectivos (sin cambios persistentes).")
