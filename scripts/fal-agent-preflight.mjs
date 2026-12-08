#!/usr/bin/env node
/**
 * Pre-vuelo del módulo Videos (bajo demanda): prueba que la clave FAL_AGENT
 * tiene permiso AGENT, lee los topes de costo de la cuenta (preferencias)
 * y ejecuta el flujo completo responses.create + responses.wait con el
 * override `reviewBeforeGenerating` (crea una conversación real en la
 * cuenta de fal; costo despreciable). Si 401/403 → la clave no tiene
 * permiso AGENT y el módulo debe quedar sin habilitar.
 *
 *   node scripts/fal-agent-preflight.mjs
 * Exit 0 = GO; exit 2 = sin clave; exit 1 = fallo de permiso o API.
 */
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import path from "node:path"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

function loadEnv() {
  const envPath = path.join(root, ".env")
  try {
    const env = readFileSync(envPath, "utf8")
    const line = env.split("\n").find((row) => row.startsWith("FAL_AGENT="))
    if (line) process.env.FAL_AGENT ??= line.slice("FAL_AGENT=".length).trim()
  } catch {
    // Sin .env legible: se valida abajo.
  }
}

loadEnv()
const key = process.env.FAL_AGENT?.trim()
if (!key) {
  console.error("FAL_AGENT no está configurada en .env (sin ella no hay módulo).")
  process.exit(2)
}
console.log("FAL_AGENT presente, longitud:", key.length)

const { createFalClient } = await import("@fal-ai/client")
const fal = createFalClient({ credentials: key })
const agent = fal.agent

// 1) Permiso AGENT: listar los modelos del agente.
const models = await agent.models.listAgentModels().catch((error) => {
  console.error(
    "FALLO listAgentModels (¿401/403 = sin permiso AGENT?):",
    error instanceof Error ? error.message : String(error)
  )
  process.exit(1)
})
console.log("PASO 1 OK modelos:", JSON.stringify(models))

// 2) Preferencias de costo de la cuenta (topes que aplican a todos).
const prefs = await agent.preferences.retrieve()
console.log("PASO 2 OK cost:", JSON.stringify(prefs.cost))

// 3) Flujo completo con el override del switch de confirmación.
const creada = await agent.responses.create(
  {
    input: "Responde únicamente: OK",
    fal: { generation_settings_overrides: { reviewBeforeGenerating: true } },
  },
  { timeoutMs: 60_000 }
)
console.log(
  "PASO 3 aceptada id:",
  creada.id,
  "status:",
  creada.status,
  "conversation:",
  creada.fal.conversation_id
)
const terminada = await agent.responses.wait(creada.id, {
  timeoutMs: 120_000,
})
console.log(
  "PASO 3 terminada status:",
  terminada.status,
  "output_text:",
  JSON.stringify(terminada.output_text)
)
console.log("PRE-VUELO OK")
