/**
 * Pruebas de la lógica pura de elección de cuentas del negocio para
 * consultar_saldos del Asistente (src/lib/asistente-saldos.ts): «Ruben
 * Segura» debe calzar con «Rubén Segura Peñaloza» (sin acentos, contains),
 * exactas ganan, ambigüedad jamás elige al azar. Corre con Node directo:
 *
 *   node scripts/test-asistente-saldos.mjs
 */
import assert from "node:assert/strict"

import {
  elegirCuentaDeNegocio,
  normalizarTextoCuenta,
} from "../src/lib/asistente-saldos.ts"

let passed = 0
function check(name, run) {
  run()
  passed += 1
}

const CUENTAS = [
  { id: "1", usuario: "eortizs@gmail.com", nombre: "Enrique Ortiz", rol: "propietario" },
  { id: "2", usuario: "ruben@tvbox.network", nombre: "Rubén Segura Peñaloza", rol: "sucursal" },
  { id: "3", usuario: "msegurapenaloza@gmail.com", nombre: "Marcela Segura Peñaloza", rol: "sucursal" },
  { id: "4", usuario: "david@tvbox.network", nombre: "David Castro", rol: "sucursal" },
  { id: "5", usuario: "dalex301082@gmail.com", nombre: "David Alejandro Castro Bautista", rol: "sucursal" },
  { id: "6", usuario: "dist01@tvbox.network", nombre: null, rol: "sucursal" },
]

// ── Normalizador ────────────────────────────────────────────────────────────

check("normaliza acentos, mayúsculas y espacios", () => {
  assert.equal(normalizarTextoCuenta("  Rubén   Segura  "), "ruben segura")
  assert.equal(normalizarTextoCuenta("Peñaloza"), "penaloza")
})

// ── Caso real: «Ruben Segura» sin acento calza con «Rubén Segura Peñaloza» ──

check("«Ruben Segura» elige a Rubén Segura Peñaloza", () => {
  const r = elegirCuentaDeNegocio(CUENTAS, "Ruben Segura")
  assert.equal(r.tipo, "exacta")
  assert.equal(r.tipo === "exacta" && r.cuenta.id, "2")
})

check("«ruben@tvbox.network» por usuario exacto", () => {
  const r = elegirCuentaDeNegocio(CUENTAS, "RUBEN@TVBOX.NETWORK")
  assert.equal(r.tipo === "exacta" && r.cuenta.id, "2")
})

check("nombre completo con acentos exacto", () => {
  const r = elegirCuentaDeNegocio(CUENTAS, "Rubén Segura Peñaloza")
  assert.equal(r.tipo === "exacta" && r.cuenta.id, "2")
})

check("fragmento del nombre «Segura Peñaloza» de Marcela es ambiguo (Rubén y Marcela contienen)", () => {
  const r = elegirCuentaDeNegocio(CUENTAS, "Segura Penaloza")
  assert.equal(r.tipo, "ambigua")
  assert.deepEqual(
    r.tipo === "ambigua" ? r.coincidencias.map((c) => c.id).sort() : [],
    ["2", "3"]
  )
})

// ── Exactas y desambiguación ────────────────────────────────────────────────

check("exacta por nombre gana aunque el texto también sea substring de otro", () => {
  const r = elegirCuentaDeNegocio(CUENTAS, "David Castro")
  assert.equal(r.tipo === "exacta" && r.cuenta.id, "4")
})

check("dos cuentas con el mismo nombre exacto → ambigua, no al azar", () => {
  const repetidas = [
    { id: "a", usuario: "uno@x.mx", nombre: "Ana López", rol: "sucursal" },
    { id: "b", usuario: "dos@x.mx", nombre: "Ana López", rol: "sucursal" },
  ]
  const r = elegirCuentaDeNegocio(repetidas, "Ana López")
  assert.equal(r.tipo, "ambigua")
  assert.equal(r.tipo === "ambigua" && r.coincidencias.length, 2)
})

check("cuenta sin nombre se encuentra por usuario", () => {
  const r = elegirCuentaDeNegocio(CUENTAS, "dist01")
  assert.equal(r.tipo === "exacta" && r.cuenta.id, "6")
})

check("sin coincidencia con texto vacío o ajeno", () => {
  assert.equal(elegirCuentaDeNegocio(CUENTAS, "").tipo, "sin_coincidencia")
  assert.equal(elegirCuentaDeNegocio(CUENTAS, "zzz inexistente").tipo, "sin_coincidencia")
})

check("lista vacía → sin coincidencia", () => {
  assert.equal(elegirCuentaDeNegocio([], "Ruben Segura").tipo, "sin_coincidencia")
})

console.log(`\n${passed} pruebas OK`)
