/**
 * Pruebas del listado de clientes del panel (`normalizarListadoClientes`):
 *
 * 1. Una fila REPETIDA (mismo usuario y mismo dato del panel) es el mismo
 *    cliente: se conserva la primera aparición y se descartan las copias.
 *    El panel llegó a repetir los últimos 30 usuarios (360 filas, 330
 *    únicos): cada consumidor los contaba dos veces y /clientes renderizaba
 *    filas con la misma key de React, que deja filas huérfanas en el DOM al
 *    filtrar.
 * 2. El total reportado descuenta las repetidas y nunca baja del listado.
 * 3. Un mismo usuario con dato DISTINTO no se colapsa.
 *
 * Corre con Node directo:
 *
 *   node scripts/test-flujotv-clientes.mjs
 */
import assert from "node:assert/strict"
import { register } from "node:module"

register("./lib/ts-resolver.mjs", new URL(".", import.meta.url).href)

// El módulo importa src/server/db.ts, que exige DATABASE_URL al crearse el
// Pool. La prueba es pura (sin consultas): un valor de forma válida que
// jamás se conecta.
process.env.DATABASE_URL ??= "postgres://localhost:5432/flujotv-test"

const { normalizarListadoClientes } = await import(
  "../src/server/flujotv/service.ts"
)

let passed = 0
function check(name, run) {
  run()
  passed += 1
}

const fila = (username, extra = {}) => ({
  username,
  reseller: "tvortiztv",
  start_date: "2025-12-20 00:14:32",
  end_date: "2026-12-20 18:47:34",
  credit: "12",
  country: "MX",
  status: "Válido",
  ...extra,
})

// ── Filas repetidas ────────────────────────────────────────────────────────

check("sin repetidos entrega todas las filas y el total del panel intacto", () => {
  const a = fila("tv3a")
  const b = fila("tv3b")
  const c = fila("tv3c")
  const { clients, total } = normalizarListadoClientes([a, b, c], 3)
  assert.deepEqual(
    clients.map((client) => client.userName),
    ["tv3a", "tv3b", "tv3c"]
  )
  assert.equal(total, 3)
})

check("una copia idéntica se descarta y gana la primera aparición", () => {
  const a = fila("tv3a")
  const b = fila("tv3b")
  const c = fila("tv3c")
  const { clients, total } = normalizarListadoClientes(
    [a, b, fila("tv3a"), c, fila("tv3a")],
    5
  )
  assert.equal(clients.length, 3)
  assert.equal(clients[0].raw, a)
  assert.deepEqual(
    clients.map((client) => client.userName),
    ["tv3a", "tv3b", "tv3c"]
  )
  assert.equal(total, 3)
})

check("caso real: los últimos 30 usuarios repetidos (360 filas → 330 clientes)", () => {
  const unicas = Array.from({ length: 300 }, (_, i) => fila(`tv3u${i}`))
  const repetidas = Array.from({ length: 30 }, (_, i) => fila(`tv3r${i}`))
  const { clients, total } = normalizarListadoClientes(
    [...unicas, ...repetidas, ...repetidas.map((row) => ({ ...row }))],
    360
  )
  assert.equal(clients.length, 330)
  assert.equal(new Set(clients.map((client) => client.id)).size, 330)
  assert.equal(total, 330)
})

check("la misma fila con las llaves del panel en otro orden cuenta como repetida", () => {
  const a = fila("tv3a")
  const sameBytes = Object.fromEntries(Object.entries(a).reverse())
  const { clients, total } = normalizarListadoClientes([a, sameBytes], 2)
  assert.equal(clients.length, 1)
  assert.equal(total, 1)
})

check("un valor anidado igual en distinto orden también cuenta como repetido", () => {
  const a = fila("tv3a", { extra: { z: 1, a: [1, { y: 2, b: 3 }] } })
  const b = fila("tv3a", { extra: { a: [1, { b: 3, y: 2 }], z: 1 } })
  assert.equal(normalizarListadoClientes([a, b], 2).clients.length, 1)
})

// ── Lo que NO se colapsa ───────────────────────────────────────────────────

check("un mismo usuario con dato distinto se conserva dos veces", () => {
  const a = fila("tv3a", { end_date: "2026-12-20 18:47:34" })
  const b = fila("tv3a", { end_date: "2027-01-05 10:00:00" })
  const { clients, total } = normalizarListadoClientes([a, b], 2)
  assert.equal(clients.length, 2)
  assert.equal(total, 2)
})

check("dos filas sin nombre de usuario no se confunden entre sí", () => {
  const a = { status: "Válido", end_date: "2026-12-20 18:47:34" }
  const b = { status: "Vencido", end_date: "2026-01-20 18:47:34" }
  const { clients } = normalizarListadoClientes([a, b], 2)
  assert.deepEqual(
    clients.map((client) => client.userName),
    ["#1", "#2"]
  )
})

// ── Total y tolerancia del listado ─────────────────────────────────────────

check("el total nunca baja del listado entregado", () => {
  const { total } = normalizarListadoClientes(
    [fila("tv3a"), fila("tv3b"), fila("tv3c")],
    1
  )
  assert.equal(total, 3)
})

check("sin total del panel el total sigue en null", () => {
  const { total } = normalizarListadoClientes([fila("tv3a")], null)
  assert.equal(total, null)
})

check("las filas que no son objeto se ignoran sin alterar el total", () => {
  const a = fila("tv3a")
  const { clients, total } = normalizarListadoClientes(
    [null, "basura", 42, a, undefined],
    1
  )
  assert.equal(clients.length, 1)
  assert.equal(clients[0].raw, a)
  assert.equal(total, 1)
})

check("el nombre provisional por índice sigue la numeración del listado válido", () => {
  const { clients } = normalizarListadoClientes(
    ["basura", { status: "Válido" }, fila("tv3b")],
    null
  )
  assert.deepEqual(
    clients.map((client) => client.userName),
    ["#1", "tv3b"]
  )
})

check("lista vacía entrega ningún cliente", () => {
  assert.deepEqual(normalizarListadoClientes([], 0), {
    clients: [],
    total: 0,
  })
  assert.deepEqual(normalizarListadoClientes([], null), {
    clients: [],
    total: null,
  })
})

console.log(`flujotv-clientes: ${passed} pruebas OK`)
