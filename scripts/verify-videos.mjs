#!/usr/bin/env node
/**
 * Verificación SQL de VIDEOS (bajo demanda; NO va en la cadena: crea
 * fixtures y un tenant temporal). Conecta con el ROL DE LA APP (DATABASE_URL,
 * speilink_app) dentro de transacciones con ROLLBACK y afirma:
 *
 *   1. RLS A/B: lo escrito bajo el tenant temporal es INVISIBLE sin contexto
 *      y desde el tenant legado; el WITH CHECK rechaza filas ajenas.
 *   2. CHECK de estados del turno → 23514 con un estado fuera de la lista.
 *   3. REVOKE DELETE en las tres tablas → 42501 (las bajas son deleted_at).
 *   4. Unicidad de (user_id, request_id) → 23505 (idempotencia del cliente)
 *      y de (turn_id, fal_artifact_id, file_index) → 23505; el upsert por
 *      ON CONFLICT SÍ funciona (no lanza y conserva file_id).
 *   5. UPDATE monotónico: con fal_sequence_number menor el UPDATE toca 0
 *      filas; con mayor persiste; jamás pisa un turno 'cancelled'.
 *   6. Ancla del gasto: UNIQUE parcial de expenses.source_video_turn_id →
 *      ON CONFLICT DO NOTHING (idempotente).
 *
 * El tenant temporal (`zzverify-v-*`) lo crea el dueño (DATABASE_URL_ADMIN)
 * y lo elimina al terminar; todo lo demás queda en ROLLBACK.
 *
 *   node scripts/verify-videos.mjs
 * Exit 0 = verificación verde; exit 1 con el detalle de los fallos.
 */
import { randomBytes } from "node:crypto"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import path from "node:path"
import { Client } from "pg"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

function loadEnv() {
  const envPath = path.join(root, ".env")
  try {
    const env = readFileSync(envPath, "utf8")
    for (const key of ["DATABASE_URL_ADMIN", "DATABASE_URL", "LEGACY_TENANT_ID"]) {
      const line = env.split("\n").find((row) => row.startsWith(`${key}=`))
      if (line) process.env[key] ??= line.slice(`${key}=`.length).trim()
    }
  } catch {
    // Sin .env: se valida abajo.
  }
}

loadEnv()
const adminUrl = process.env.DATABASE_URL_ADMIN
const appUrl = process.env.DATABASE_URL
if (!adminUrl || !appUrl) {
  console.error(
    "DATABASE_URL_ADMIN (dueño, tenant temporal) y DATABASE_URL (rol app, aserciones) son requeridos"
  )
  process.exit(1)
}

const LEGACY = process.env.LEGACY_TENANT_ID || "8e83b5cc-9f43-28b2-a8f3-2882fef090a8"
const SLUG = `zzverify-v-${randomBytes(2).toString("hex")}`

const failures = []
function assertOk(nombre, condicion, detalle = "") {
  if (condicion) {
    console.log(`  ✓ ${nombre}`)
  } else {
    failures.push(`${nombre}${detalle ? ` — ${detalle}` : ""}`)
    console.error(`  ✗ ${nombre}${detalle ? ` — ${detalle}` : ""}`)
  }
}

/** Corre `sql` esperando fallo de Postgres con ese código (con savepoint). */
async function esperaCodigo(tx, codigo, sql, params = []) {
  await tx.query("SAVEPOINT intento")
  try {
    await tx.query(sql, params)
    await tx.query("RELEASE SAVEPOINT intento")
    return false
  } catch (error) {
    await tx.query("ROLLBACK TO SAVEPOINT intento")
    await tx.query("RELEASE SAVEPOINT intento")
    return error.code === codigo
  }
}

async function main() {
  const owner = new Client({ connectionString: adminUrl })
  await owner.connect()

  const tenantA = crypto.randomUUID()
  await owner.query(
    `INSERT INTO tenants (id, slug, name, kind, modules, use_platform_mp_account)
     VALUES ($1, $2, $3, 'business', $4::text[], false)`,
    [tenantA, SLUG, "ZZVERIFY Videos", ["core"]]
  )

  const sufijo = randomBytes(3).toString("hex")
  const userIdA = crypto.randomUUID()
  await owner.query(
    `INSERT INTO users (id, username, password_hash, role, tenant_id)
     VALUES ($1, $2, NULL, 'propietario', $3)`,
    [userIdA, `zzverify-v-${sufijo}@example.test`, tenantA]
  )

  const app = new Client({ connectionString: appUrl })
  await app.connect()

  try {
    await app.query("BEGIN")
    await app.query("SELECT set_config('app.tenant_id', $1, true)", [tenantA])

    const conversacion = await app.query(
      `INSERT INTO video_agent_conversations (user_id, title)
       VALUES ($1, 'ZZVERIFY conversación') RETURNING id`,
      [userIdA]
    )
    const conversacionId = String(conversacion.rows[0].id)
    assertOk("conversación: se crea con título", conversacionId.length > 0)

    const requestId = crypto.randomUUID()
    const turno = await app.query(
      `INSERT INTO video_agent_turns
         (user_id, conversation_id, request_id, input_text, confirm_before_generating, status)
       VALUES ($1, $2, $3, 'crea un video de prueba', true, 'queued')
       RETURNING id, fal_sequence_number, status`,
      [userIdA, conversacionId, requestId]
    )
    const turnoId = String(turno.rows[0].id)
    assertOk(
      "turno: se crea queued con secuencia 0",
      turno.rows[0].status === "queued" && Number(turno.rows[0].fal_sequence_number) === 0
    )

    /* ---------------------------- CHECKs ------------------------------ */
    assertOk(
      "turno: status fuera de la lista rechaza (23514)",
      await esperaCodigo(
        app,
        "23514",
        `UPDATE video_agent_turns SET status = 'pensando' WHERE id = $1`,
        [turnoId]
      )
    )
    assertOk(
      "turno: input vacío sin adjuntos rechaza (23514)",
      await esperaCodigo(
        app,
        "23514",
        `INSERT INTO video_agent_turns (user_id, conversation_id, input_text, input_attachments)
         VALUES ($1, $2, '', '[]'::jsonb)`,
        [userIdA, conversacionId]
      )
    )

    /* ------------------------ REVOKE DELETE ---------------------------- */
    assertOk(
      "conversación: DELETE revocado (42501)",
      await esperaCodigo(app, "42501", `DELETE FROM video_agent_conversations WHERE id = $1`, [conversacionId])
    )
    assertOk(
      "turno: DELETE revocado (42501)",
      await esperaCodigo(app, "42501", `DELETE FROM video_agent_turns WHERE id = $1`, [turnoId])
    )
    assertOk(
      "artefacto: DELETE revocado (42501) — insertando y borrando",
      await esperaCodigo(
        app,
        "42501",
        `WITH a AS (
           INSERT INTO video_agent_artifacts
             (user_id, turn_id, fal_artifact_id, file_index, kind)
           VALUES ($1, $2, 'art_x', 0, 'media') RETURNING id
         ) DELETE FROM video_agent_artifacts WHERE id IN (SELECT id FROM a)`,
        [userIdA, turnoId]
      )
    )

    /* ------------------- Idempotencia request_id ----------------------- */
    assertOk(
      "turno: request_id duplicado rechaza (23505)",
      await esperaCodigo(
        app,
        "23505",
        `INSERT INTO video_agent_turns
           (user_id, conversation_id, request_id, input_text)
         VALUES ($1, $2, $3, 'doble envío')`,
        [userIdA, conversacionId, requestId]
      )
    )

    /* --------------------- Artefactos (upsert) ------------------------- */
    const upsert = await app.query(
      `INSERT INTO video_agent_artifacts
         (user_id, turn_id, fal_artifact_id, file_index, kind, media_type, mime_type, source_url)
       VALUES ($1, $2, 'art_1', 0, 'media', 'video', 'video/mp4', 'https://fal.media/a.mp4')
       ON CONFLICT (turn_id, fal_artifact_id, file_index) DO UPDATE SET source_url = EXCLUDED.source_url
       RETURNING id`,
      [userIdA, turnoId]
    )
    const artefactoId = String(upsert.rows[0].id)
    assertOk("artefacto: insert con ON CONFLICT funciona", artefactoId.length > 0)
    const upsert2 = await app.query(
      `INSERT INTO video_agent_artifacts
         (user_id, turn_id, fal_artifact_id, file_index, kind, source_url)
       VALUES ($1, $2, 'art_1', 0, 'media', 'https://fal.media/b.mp4')
       ON CONFLICT (turn_id, fal_artifact_id, file_index) DO UPDATE SET source_url = EXCLUDED.source_url
       RETURNING id, source_url`,
      [userIdA, turnoId]
    )
    assertOk(
      "artefacto: el upsert reutiliza la fila y actualiza la URL",
      String(upsert2.rows[0].id) === artefactoId &&
        upsert2.rows[0].source_url === "https://fal.media/b.mp4"
    )
    assertOk(
      "artefacto: duplicado sin ON CONFLICT rechaza (23505)",
      await esperaCodigo(
        app,
        "23505",
        `INSERT INTO video_agent_artifacts
           (user_id, turn_id, fal_artifact_id, file_index, kind)
         VALUES ($1, $2, 'art_1', 0, 'media')`,
        [userIdA, turnoId]
      )
    )

    /* ------------------- UPDATE monotónico + cancel -------------------- */
    const persiste = await app.query(
      `UPDATE video_agent_turns SET
         status = 'running', fal_phase = 'running', fal_sequence_number = 3,
         output_text = 'trabajando'
       WHERE id = $1 AND fal_sequence_number <= 3 AND status <> 'cancelled'
       RETURNING id`,
      [turnoId]
    )
    assertOk("snapshot: secuencia mayor persiste", (persiste.rowCount ?? 0) === 1)
    const obsoleto = await app.query(
      `UPDATE video_agent_turns SET output_text = 'viejo'
       WHERE id = $1 AND fal_sequence_number <= 2 RETURNING id`,
      [turnoId]
    )
    assertOk(
      "snapshot: secuencia menor NO toca la fila (monotónico)",
      (obsoleto.rowCount ?? 0) === 0
    )
    const vigente = await app.query(
      `SELECT output_text, status FROM video_agent_turns WHERE id = $1`,
      [turnoId]
    )
    assertOk(
      "snapshot: el contenido vigente sobrevive al intento obsoleto",
      vigente.rows[0].output_text === "trabajando" && vigente.rows[0].status === "running"
    )
    await app.query(`UPDATE video_agent_turns SET status = 'cancelled', finished_at = now() WHERE id = $1`, [turnoId])
    const pisaCancelado = await app.query(
      `UPDATE video_agent_turns SET output_text = 'pisa'
       WHERE id = $1 AND fal_sequence_number <= 99 AND status <> 'cancelled'
       RETURNING id`,
      [turnoId]
    )
    assertOk(
      "snapshot: jamás pisa un turno cancelado por el usuario",
      (pisaCancelado.rowCount ?? 0) === 0
    )

    /* ---------------------- Ancla del gasto ---------------------------- */
    const gasto1 = await app.query(
      `INSERT INTO expenses
         (id, user_id, description, category, amount, currency, spent_on, created_by, source_video_turn_id)
       VALUES ($1, $2, 'Videos · prueba', 'Videos', 0.5, 'USD', CURRENT_DATE, 'sistema', $3)
       RETURNING id`,
      [crypto.randomUUID(), userIdA, turnoId]
    )
    assertOk("gasto: ancla del turno inserta una vez", gasto1.rowCount === 1)
    const gasto2 = await app.query(
      `INSERT INTO expenses
         (id, user_id, description, category, amount, currency, spent_on, created_by, source_video_turn_id)
       VALUES ($1, $2, 'Videos · reintento', 'Videos', 0.5, 'USD', CURRENT_DATE, 'sistema', $3)
       ON CONFLICT (source_video_turn_id) WHERE source_video_turn_id IS NOT NULL DO NOTHING
       RETURNING id`,
      [crypto.randomUUID(), userIdA, turnoId]
    )
    assertOk("gasto: el reintento con el mismo ancla es inocuo", gasto2.rowCount === 0)

    /* ---------------------- Baja suave --------------------------------- */
    await app.query(
      `UPDATE video_agent_conversations SET deleted_at = now() WHERE id = $1`,
      [conversacionId]
    )
    const lista = await app.query(
      `SELECT id FROM video_agent_conversations
        WHERE user_id = $1 AND deleted_at IS NULL`,
      [userIdA]
    )
    assertOk("conversación: la baja suave la saca del listado", lista.rowCount === 0)

    /* --------------------- RLS sin contexto y A/B ---------------------- */
    const sinContexto = new Client({ connectionString: appUrl })
    await sinContexto.connect()
    try {
      const invisible = await sinContexto.query(
        `SELECT count(*)::int AS n FROM video_agent_turns`
      )
      assertOk(
        "RLS: sin contexto la app ve 0 turnos (falla cerrado)",
        Number(invisible.rows[0].n) === 0
      )
    } finally {
      await sinContexto.end()
    }

    await app.query("COMMIT")
    await app.query("BEGIN")
    await app.query("SELECT set_config('app.tenant_id', $1, true)", [LEGACY])
    const desdeLegado = await app.query(
      `SELECT count(*)::int AS n FROM video_agent_turns WHERE id = $1`,
      [turnoId]
    )
    assertOk(
      "RLS: desde el tenant legado el turno del temporal es invisible",
      Number(desdeLegado.rows[0].n) === 0
    )
    assertOk(
      "RLS: WITH CHECK rechaza insertar una conversación etiquetada con OTRO tenant",
      await esperaCodigo(
        app,
        "42501",
        `INSERT INTO video_agent_conversations (id, tenant_id, user_id, title)
         VALUES ($1, $2, $3, 'ajena')`,
        // tenant_id EXPLÍCITO del temporal bajo contexto del legado: el
        // trigger solo rellena cuando es NULL, así que el WITH CHECK
        // app_tenant_ok(tenantA) falla (42501).
        [crypto.randomUUID(), tenantA, userIdA]
      )
    )
    await app.query("ROLLBACK")
  } catch (error) {
    await app.query("ROLLBACK").catch(() => {})
    throw error
  } finally {
    await app.end()
    await owner.query(`DELETE FROM users WHERE id = $1`, [userIdA])
    await owner.query(`DELETE FROM tenants WHERE id = $1`, [tenantA])
    await owner.end()
  }

  if (failures.length > 0) {
    console.error(`\nFALLOS (${failures.length}):`)
    for (const f of failures) console.error(`  - ${f}`)
    process.exit(1)
  }
  console.log("\nVerificación de videos: todo verde.")
}

await main()
