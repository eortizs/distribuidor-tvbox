#!/usr/bin/env node
/**
 * Verificación (BAJO DEMANDA) del catálogo de audio del Storyboard contra la
 * API real de fal: comprueba qué modelos acepta el agente al FIJARLOS por
 * tarea (`generation_settings_overrides.groups[tarea].model`), que es lo que
 * hace `POST /api/videos/storyboard`.
 *
 *   node scripts/verify-storyboard-fal.mjs            # modelos del respaldo + música
 *   node scripts/verify-storyboard-fal.mjs --todos    # además, los 39 de la categoría de voz
 *
 * Cada sonda es una petición `responses.create` con texto inofensivo
 * («Responde únicamente: OK», costo 0): si fal la acepta, la respuesta se
 * CANCELA y la conversación se BORRA; si la rechaza no crea nada. Sale del
 * lote en cuanto un modelo del catálogo recibe 422: el listado del agente
 * NO distingue cuáles se pueden fijar, así que un rechazo significa que fal
 * movió su registro y hay que corregir MODELOS_MUSICA_VERIFICADOS /
 * CATALOGO_AUDIO_RESPALDO en src/lib/video-storyboard.ts (mientras tanto el
 * runner reintenta el turno sin overrides).
 *
 * Exit 0 = catálogo sano; exit 1 = un modelo ofrecido ya no se puede fijar;
 * exit 2 = sin FAL_AGENT.
 */
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import path from "node:path"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const { register } = await import("node:module")
register("./lib/ts-resolver.mjs", import.meta.url)

const envLine = readFileSync(path.join(root, ".env"), "utf8")
  .split("\n")
  .find((row) => row.startsWith("FAL_AGENT="))
const key = envLine?.slice("FAL_AGENT=".length).trim() || process.env.FAL_AGENT?.trim()
if (!key) {
  console.error("FAL_AGENT no está configurada en .env.")
  process.exit(2)
}

const { createFalClient } = await import("@fal-ai/client")
const fal = createFalClient({ credentials: key })
const {
  CATALOGO_AUDIO_RESPALDO,
  MODELOS_MUSICA_VERIFICADOS,
  clasificarModelosDeVoz,
} = await import("../src/lib/video-storyboard.ts")

const todos = process.argv.includes("--todos")

/** Un modelo que fal RECHAZA para voz: si algún día lo acepta, la regla cambió. */
const SONERO_RECHAZADO = "fal-ai/kokoro/spanish"

/** Conversaciones de prueba que fal NO borró: se reportan al final. */
const sinBorrar = []

/** Texto de las sondas: identifica las conversaciones que dejan atrás. */
const TEXTO_SONDA = "Responde únicamente: OK"

async function idsDeConversaciones() {
  const lista = await fal.agent.conversations.list({ limit: 100 }, { timeoutMs: 30_000 })
  return new Set((lista.data ?? []).map((c) => c.id))
}

/**
 * Una sonda RECHAZADA (422) también deja una conversación huérfana en fal:
 * la crea ANTES de validar los overrides. Se borra toda conversación de la
 * sonda que no existiera antes de lanzarla.
 */
async function limpiarHuerfanas(antes) {
  const lista = await fal.agent.conversations.list({ limit: 100 }, { timeoutMs: 30_000 })
  for (const conversacion of lista.data ?? []) {
    if (antes.has(conversacion.id) || conversacion.title !== TEXTO_SONDA) continue
    try {
      await fal.agent.conversations.delete(conversacion.id, { timeoutMs: 30_000 })
    } catch {
      sinBorrar.push(conversacion.id)
    }
  }
}

/**
 * Cancela una respuesta aceptada, espera a que el cancelamiento TERMINE en
 * fal y borra su conversación CONFIRMANDO con el listado. Dos trampas: fal
 * conserva la conversación si se pide borrarla mientras el cancelamiento aún
 * corre, y puede responder `deleted: true` y luego re-crearla al cerrar la
 * respuesta. Un fallo persistente se reporta (nunca se esconde): la prueba no
 * debe dejar basura en la cuenta del dueño.
 */
async function cancelarYBorrar(respuesta) {
  const id = respuesta.fal.conversation_id
  try {
    await fal.agent.responses.cancel(respuesta.id, { timeoutMs: 30_000 })
  } catch {
    // Ya cerrada.
  }
  for (let intento = 0; intento < 12; intento += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1000))
    try {
      const estado = await fal.agent.responses.retrieve(respuesta.id, { timeoutMs: 30_000 })
      if (["cancelled", "completed", "failed", "incomplete"].includes(estado.status)) break
    } catch {
      break
    }
  }
  for (let intento = 0; intento < 6; intento += 1) {
    try {
      await fal.agent.conversations.delete(id, { timeoutMs: 30_000 })
    } catch {
      // Se reintenta.
    }
    await new Promise((resolve) => setTimeout(resolve, 2000))
    try {
      const lista = await fal.agent.conversations.list({ limit: 100 }, { timeoutMs: 30_000 })
      if (!(lista.data ?? []).some((c) => c.id === id)) return
    } catch {
      // Se reintenta.
    }
  }
  sinBorrar.push(id)
}

async function sonar(tarea, modelo) {
  const antes = await idsDeConversaciones()
  try {
    const respuesta = await fal.agent.responses.create(
      {
        input: TEXTO_SONDA,
        fal: {
          generation_settings_overrides: {
            reviewBeforeGenerating: true,
            groups: { [tarea]: { model: modelo } },
          },
        },
      },
      { timeoutMs: 60_000 }
    )
    // Aceptada: nada se genera (se cancela) y la conversación desaparece.
    await cancelarYBorrar(respuesta)
    return { acepta: true }
  } catch (error) {
    const causa = error?.cause?.cause ?? error?.cause ?? error
    await limpiarHuerfanas(antes)
    return {
      acepta: false,
      estado: causa?.status ?? null,
      mensaje: String(causa?.body?.error?.message ?? causa?.message ?? error?.message).slice(0, 160),
    }
  }
}

let fallas = 0
function reportar(tarea, modelo, r) {
  if (r.acepta) {
    console.log(`  OK      ${tarea}: ${modelo}`)
    return
  }
  console.log(`  RECHAZO ${tarea}: ${modelo} (HTTP ${r.estado ?? "?"}) ${r.mensaje}`)
  fallas += 1
}

console.log("Preferencia de formato (aspect_ratio):")
{
  try {
    const respuesta = await fal.agent.responses.create(
      {
        input: TEXTO_SONDA,
        fal: { generation_settings_overrides: { reviewBeforeGenerating: true, preferences: { aspect_ratio: "9:16" } } },
      },
      { timeoutMs: 60_000 }
    )
    await cancelarYBorrar(respuesta)
    console.log("  OK      preferences.aspect_ratio aceptada")
  } catch (error) {
    const causa = error?.cause?.cause ?? error?.cause ?? error
    console.log(`  RECHAZO preferences.aspect_ratio (HTTP ${causa?.status})`)
    fallas += 1
  }
}

console.log("Modelos de música que se ofrecen (tarea music):")
for (const modelo of MODELOS_MUSICA_VERIFICADOS) {
  const r = await sonar("music", modelo.id)
  reportar("music", modelo.id, r)
  if (!r.acepta) break
}

console.log("Modelos de voz que se ofrecen (tarea text-to-speech):")
const voces = [...CATALOGO_AUDIO_RESPALDO.voz]
if (todos) {
  const listado = await fal.agent.models.list({ categories: ["text-to-speech"], limit: 100 }, { timeoutMs: 30_000 })
  const ids = new Set(clasificarModelosDeVoz(listado.items ?? []).map((m) => m.id))
  for (const id of ids) if (!voces.some((m) => m.id === id)) voces.push({ id })
}
for (const modelo of voces) {
  const r = await sonar("text-to-speech", modelo.id)
  reportar("text-to-speech", modelo.id, r)
  if (!r.acepta) break
}

console.log("Control (debe seguir RECHAZANDO):")
{
  const r = await sonar("text-to-speech", SONERO_RECHAZADO)
  if (r.acepta) {
    console.log(`  ATENCIÓN: fal ahora acepta ${SONERO_RECHAZADO}; revisa el clasificador de voz.`)
    fallas += 1
  } else {
    console.log(`  OK      ${SONERO_RECHAZADO} sigue rechazado (${r.mensaje})`)
  }
}

if (sinBorrar.length > 0) {
  console.error(`\nATENCIÓN: ${sinBorrar.length} conversaciones de prueba sin borrar en fal: ${sinBorrar.join(", ")}`)
  fallas += 1
}
if (fallas > 0) {
  console.error(`\nCATÁLOGO DESACTUALIZADO: ${fallas} problema(s); revisa las líneas de arriba.`)
  process.exit(1)
}
console.log("\nCATÁLOGO SANO")
