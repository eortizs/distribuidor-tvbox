#!/usr/bin/env node
/**
 * Pruebas PURAS de la API de dispositivos «Reloj Checador Pro»
 * (src/server/reloj-pro/forma.ts + rate.ts, sin BD ni red):
 *  - forma del token de dispositivo (base64url de 32 bytes = 43 caracteres);
 *  - extracción del Bearer y de la IP real (cf-connecting-ip → XFF);
 *  - forma del `solicitudId` (UUID) y validación de coordenadas/precisión;
 *  - núcleo puro de los buckets de rate limit (ventana de 60 s, tope);
 *  - forma reducida de fila para el trabajador y folio corto.
 *
 * El registro por QR del panel fue RETIRADO (plan
 * reloj-checador-entrada-salida-ubicacion): los casos de forma/clasificación
 * del token de 12 y los `metodo: "qr"` salieron con él. La app de Pro
 * registra por POST /api/reloj-pro/v1/registros-ubicacion.
 *
 * Corre con Node directo:
 *
 *   node scripts/test-reloj-pro.mjs
 */
import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"

import {
  acotarNombreDispositivo,
  acotarPlataforma,
  acotarVersionApp,
  esSolicitudIdValida,
  esTokenDispositivoForma,
  extraerBearer,
  filaReducidaDe,
  ipRealDeEncabezados,
  TOKEN_DISPOSITIVO_BYTES,
  TOKEN_DISPOSITIVO_LONGITUD,
  validarCoordenadas,
  validarPrecisionM,
} from "../src/server/reloj-pro/forma.ts"
import {
  consumirBucket,
  RELOJ_PRO_LOGIN_EMAIL_MAX,
  RELOJ_PRO_LOGIN_IP_MAX,
  RELOJ_PRO_LECTURA_MAX,
  RELOJ_PRO_MAX_CLAVES,
  RELOJ_PRO_REGISTRO_MAX,
  RELOJ_PRO_VENTANA_MS,
} from "../src/server/reloj-pro/rate.ts"
import { folioCorto } from "../src/lib/reloj-checador.ts"

let ejecutadas = 0
function prueba(nombre, fn) {
  fn()
  ejecutadas += 1
  console.log(`  ✓ ${nombre}`)
}

/* ---------------------------- forma del token ---------------------------- */

prueba("token base64url real de 32 bytes pasa la forma", () => {
  const token = randomBytes(TOKEN_DISPOSITIVO_BYTES).toString("base64url")
  assert.equal(token.length, TOKEN_DISPOSITIVO_LONGITUD)
  assert.equal(esTokenDispositivoForma(token), true)
})

prueba("token con longitud, relleno o caracteres base64 estándar NO pasa", () => {
  assert.equal(esTokenDispositivoForma("a".repeat(42)), false)
  assert.equal(esTokenDispositivoForma("a".repeat(44)), false)
  assert.equal(esTokenDispositivoForma("a+b/c==".padEnd(43, "a")), false)
  assert.equal(esTokenDispositivoForma(null), false)
  assert.equal(esTokenDispositivoForma(123), false)
  assert.equal(esTokenDispositivoForma("A_-".repeat(15).slice(0, 42) + "!"), false)
})

/* ------------------------------- Bearer ---------------------------------- */

prueba("extraerBearer acepta Bearer en cualquier caso y rechaza lo demás", () => {
  assert.equal(extraerBearer("Bearer abc"), "abc")
  assert.equal(extraerBearer("bearer abc"), "abc")
  assert.equal(extraerBearer("BEARER   abc  "), "abc")
  assert.equal(extraerBearer("Token abc"), null)
  assert.equal(extraerBearer("Bearer"), null)
  assert.equal(extraerBearer("Bearer "), null)
  assert.equal(extraerBearer(""), null)
  assert.equal(extraerBearer(null), null)
  assert.equal(extraerBearer(undefined), null)
})

/* --------------------------- IP real (Cloudflare) ------------------------ */

prueba("ipRealDeEncabezados prefiere cf-connecting-ip y luego XFF", () => {
  const con = (entradas) => ({ get: (k) => entradas[k] ?? null })
  assert.equal(
    ipRealDeEncabezados(con({ "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": "1.1.1.1, 2.2.2.2" })),
    "203.0.113.7"
  )
  assert.equal(ipRealDeEncabezados(con({ "x-forwarded-for": "1.1.1.1, 2.2.2.2" })), "1.1.1.1")
  assert.equal(ipRealDeEncabezados(con({ "x-forwarded-for": "  9.9.9.9 " })), "9.9.9.9")
  assert.equal(ipRealDeEncabezados(con({})), null)
  assert.equal(ipRealDeEncabezados(con({ "cf-connecting-ip": "   " })), null)
})

/* ---------------------------- solicitudId UUID --------------------------- */

prueba("esSolicitudIdValida acepta UUID y rechaza lo demás", () => {
  assert.equal(esSolicitudIdValida("7d0e0e9e-8f4a-4c1b-9c3d-1a2b3c4d5e6f"), true)
  assert.equal(esSolicitudIdValida("7D0E0E9E-8F4A-4C1B-9C3D-1A2B3C4D5E6F"), true)
  assert.equal(esSolicitudIdValida("no-es-uuid"), false)
  assert.equal(esSolicitudIdValida(""), false)
  assert.equal(esSolicitudIdValida(undefined), false)
})

/* --------------------- coordenadas y precisión (evidencia) ---------------- */

prueba("coordenadas opcionales: ausentes ok, incompletas rechazadas", () => {
  assert.deepEqual(validarCoordenadas(null, null), { ok: true, lat: null, lng: null })
  assert.equal(validarCoordenadas(19.4, null).ok, false)
  assert.equal(validarCoordenadas(19.4, null).code, "coordenadas_incompletas")
})

prueba("coordenadas fuera de rango rechazadas con código específico", () => {
  assert.equal(validarCoordenadas(95, -99.1).code, "lat_invalida")
  assert.equal(validarCoordenadas(19.4, -200).code, "lng_invalido")
  assert.equal(validarCoordenadas(Number.NaN, 0).ok, false)
  assert.equal(validarCoordenadas("19.4", -99.1).ok, false)
})

prueba("coordenadas requeridas (ubicación sola) exigen ambas", () => {
  const faltan = validarCoordenadas(null, null, { requeridas: true })
  assert.equal(faltan.ok, false)
  assert.equal(faltan.code, "coordenadas_requeridas")
  const buenas = validarCoordenadas(19.4, -99.1, { requeridas: true })
  assert.equal(buenas.ok, true)
  assert.equal(buenas.lat, 19.4)
})

prueba("precisionM opcional, finita y ≥ 0", () => {
  assert.deepEqual(validarPrecisionM(null), { ok: true, precisionM: null })
  assert.deepEqual(validarPrecisionM(undefined), { ok: true, precisionM: null })
  assert.deepEqual(validarPrecisionM(12.5), { ok: true, precisionM: 12.5 })
  assert.deepEqual(validarPrecisionM(0), { ok: true, precisionM: 0 })
  assert.equal(validarPrecisionM(-1).ok, false)
  assert.equal(validarPrecisionM(Number.POSITIVE_INFINITY).ok, false)
  assert.equal(validarPrecisionM("15").ok, false)
})

/* --------------------------- acotadores de login ------------------------- */

prueba("acotadores de dispositivo recortan y degradan a defaults", () => {
  assert.equal(acotarNombreDispositivo("  Pixel 8 Pro  "), "Pixel 8 Pro")
  assert.equal(acotarNombreDispositivo("x".repeat(200)).length, 120)
  assert.equal(acotarNombreDispositivo("   "), null)
  assert.equal(acotarNombreDispositivo(42), null)
  assert.equal(acotarPlataforma("android"), "android")
  assert.equal(acotarPlataforma(undefined), "android")
  assert.equal(acotarPlataforma("ios".padEnd(60, "x")).length, 40)
  assert.equal(acotarVersionApp("1.2.3"), "1.2.3")
  assert.equal(acotarVersionApp(1), null)
})

/* ------------------------------- rate limit ------------------------------ */

prueba("consumirBucket: tope dentro de la ventana, reset al vencer", () => {
  const mapa = new Map()
  const t0 = 1_000_000
  for (let i = 0; i < RELOJ_PRO_LOGIN_IP_MAX; i++) {
    assert.equal(consumirBucket(mapa, "login-ip:1.2.3.4", RELOJ_PRO_LOGIN_IP_MAX, t0), true)
  }
  assert.equal(
    consumirBucket(mapa, "login-ip:1.2.3.4", RELOJ_PRO_LOGIN_IP_MAX, t0 + 1),
    false,
    "la petición que excede el tope se rechaza"
  )
  assert.equal(
    consumirBucket(mapa, "login-ip:1.2.3.4", RELOJ_PRO_LOGIN_IP_MAX, t0 + RELOJ_PRO_VENTANA_MS + 1),
    true,
    "pasada la ventana el bucket se reinicia"
  )
})

prueba("consumirBucket: claves independientes por familia y valor", () => {
  const mapa = new Map()
  assert.equal(consumirBucket(mapa, "login-email:a@x.test", RELOJ_PRO_LOGIN_EMAIL_MAX, 1000), true)
  assert.equal(consumirBucket(mapa, "login-email:b@x.test", RELOJ_PRO_LOGIN_EMAIL_MAX, 1000), true)
  assert.equal(mapa.size, 2)
})

prueba("consumirBucket: recicla claves vencidas al superar el tope de claves", () => {
  const mapa = new Map()
  const t0 = 5_000_000
  for (let i = 0; i < RELOJ_PRO_MAX_CLAVES; i++) {
    mapa.set(`login-ip:${i}`, { count: 1, resetAt: t0 - 1 })
  }
  assert.equal(mapa.size, RELOJ_PRO_MAX_CLAVES)
  // La primera consume inserta en 5001; la SIGUIENTE supera el tope y
  // recicla las vencidas (mismo contrato que los buckets del reloj Lite).
  assert.equal(consumirBucket(mapa, "login-ip:nueva", RELOJ_PRO_REGISTRO_MAX, t0), true)
  assert.equal(consumirBucket(mapa, "login-ip:otra", RELOJ_PRO_REGISTRO_MAX, t0), true)
  assert.ok(mapa.size <= RELOJ_PRO_MAX_CLAVES, "el reciclaje mantiene el tope de claves")
})

prueba("los topes documentados no cambian por accidente", () => {
  assert.equal(RELOJ_PRO_LOGIN_IP_MAX, 10)
  assert.equal(RELOJ_PRO_LOGIN_EMAIL_MAX, 5)
  assert.equal(RELOJ_PRO_REGISTRO_MAX, 30)
  assert.equal(RELOJ_PRO_LECTURA_MAX, 60)
})

/* ---------------------- forma reducida y folio ---------------------------- */

prueba("filaReducidaDe expone lo justo y NUNCA datos sensibles", () => {
  const reducida = filaReducidaDe({
    id: "5f0c1d2e-3a4b-4c5d-8e9f-0a1b2c3d4e5f",
    folio: "5F0C1D2E",
    puntoNombre: "Entrada principal",
    fechaCdmx: "18 dic 2026",
    horaCdmx: "08:15:03 a.m.",
    metodo: "ubicacion",
    distanciaM: 42,
    fueraDeRadio: false,
  })
  assert.deepEqual(reducida, {
    id: "5f0c1d2e-3a4b-4c5d-8e9f-0a1b2c3d4e5f",
    folio: "5F0C1D2E",
    punto: "Entrada principal",
    fechaCdmx: "18 dic 2026",
    horaCdmx: "08:15:03 a.m.",
    metodo: "ubicacion",
    distanciaM: 42,
    fueraDeRadio: false,
  })
  assert.ok(!("telefono" in reducida))
  assert.ok(!("hash" in reducida))
  assert.ok(!("ipPais" in reducida))
})

prueba("folioCorto: 8 caracteres del id sin guiones", () => {
  assert.equal(folioCorto("5f0c1d2e-3a4b-4c5d-8e9f-0a1b2c3d4e5f"), "5F0C1D2E")
  assert.equal(folioCorto(""), "--------")
})

console.log(`\ntest-reloj-pro: ${ejecutadas} pruebas verdes.`)
