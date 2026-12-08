/**
 * Guardián del SDK de fal Agent: la versión instalada debe ser EXACTAMENTE
 * 1.11.0-alpha.4 (la ÚNICA publicada con `fal.agent`; `^` resolvería a la
 * 1.11.0 estable SIN agente) y las funciones del ciclo de vida que usa el
 * runner deben existir. Sin red.
 *
 *   node scripts/test-videos-fal-sdk.mjs
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import path from "node:path"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const pkg = JSON.parse(
  readFileSync(
    path.join(root, "node_modules", "@fal-ai", "client", "package.json"),
    "utf8"
  )
)

let passed = 0
function check(nombre, run) {
  run()
  passed += 1
}

check("versión instalada EXACTA 1.11.0-alpha.4 (sin ^ en package.json)", () => {
  assert.equal(pkg.version, "1.11.0-alpha.4")
  const appPkg = JSON.parse(
    readFileSync(path.join(root, "package.json"), "utf8")
  )
  assert.equal(
    appPkg.dependencies["@fal-ai/client"],
    "1.11.0-alpha.4",
    "package.json debe fijar la versión exacta (npm la pone con ^ por defecto)"
  )
})

check("createFalClient expone agent.responses.{create,stream,answer,cancel,retrieve}", async () => {
  const { createFalClient } = await import("@fal-ai/client")
  const fal = createFalClient({ credentials: "prueba:sin-red" })
  const agent = fal.agent
  for (const name of ["create", "stream", "answer", "cancel", "retrieve", "wait"]) {
    assert.equal(typeof agent.responses[name], "function", `responses.${name}`)
  }
  assert.equal(typeof fal.storage.upload, "function")
  assert.equal(typeof agent.conversations.delete, "function")
  assert.equal(typeof agent.models.listAgentModels, "function")
  assert.equal(typeof agent.preferences.retrieve, "function")
})

check("errores del SDK y helpers de estado exportados", async () => {
  const sdk = await import("@fal-ai/client")
  assert.equal(typeof sdk.AgentRequestError, "function")
  assert.equal(typeof sdk.AgentProtocolError, "function")
  assert.equal(typeof sdk.ApiError, "function")
  assert.equal(typeof sdk.isAgentTerminal, "function")
  assert.equal(typeof sdk.isAgentStopped, "function")
})

console.log(`\nOK: ${passed} pruebas del SDK de fal Agent (${pkg.version})`)
