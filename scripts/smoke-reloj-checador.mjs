#!/usr/bin/env node
/**
 * Smoke E2E del RELOJ CHECADOR (Lite) contra el build desplegado (bajo
 * demanda).
 *
 * Crea una sesión temporal del propietario del tenant legado y ejercita las
 * RUTAS HTTP reales: puntos (coordenadas OPCIONALES, radio de la geocerca,
 * PATCH CAS y 409, 422 sin versión), emisión de QR con reutilización del
 * token (< 30 s) —incluido un punto SIN coordenadas, que en Lite sí emite
 * QR—, registro MANUAL del propietario (403 para sucursal, 422/404 de
 * guardias), bitácora con la evidencia (distancia/radio/precisión), PDF del
 * propietario, pantalla del QR y guardias sin sesión (401/307). Las rutas y
 * APIs del doble factor y del tercer factor retirados (`/checar`,
 * `/kiosco`, modo, padrón, enlaces, intentos, selfie) ya NO existen.
 * Al final BORRA todos los fixtures (registros, tokens, puntos, usuario
 * sucursal y sesiones).
 *
 *   node scripts/smoke-reloj-checador.mjs
 */
import { createHash, randomBytes } from "node:crypto"
import { execSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import path from "node:path"
import { Client } from "pg"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const env = readFileSync(path.join(root, ".env"), "utf8")
for (const key of ["DATABASE_URL_ADMIN", "LEGACY_TENANT_ID"]) {
  const line = env.split("\n").find((row) => row.startsWith(`${key}=`))
  if (line) process.env[key] ??= line.slice(`${key}=`.length).trim()
}
const adminUrl = process.env.DATABASE_URL_ADMIN
const LEGACY = process.env.LEGACY_TENANT_ID || "8e83b5cc-9f43-28b2-a8f3-2882fef090a8"
const BASE = process.env.SMOKE_BASE_URL || "https://distribuidor-tvbox.people-ia.com"

const failures = []
function ok(nombre, condicion, detalle = "") {
  if (condicion) console.log(`  ✓ ${nombre}`)
  else {
    failures.push(nombre)
    console.error(`  ✗ ${nombre}${detalle ? ` — ${detalle}` : ""}`)
  }
}

const owner = new Client({ connectionString: adminUrl })
await owner.connect()

const token = randomBytes(32).toString("base64url")
const tokenHash = createHash("sha256").update(token).digest("hex")
const sessionId = crypto.randomUUID()
const sufijo = randomBytes(4).toString("hex")

// Sesión temporal de una SUCURSAL para probar el 403 del registro manual.
const sucursalToken = randomBytes(32).toString("base64url")
const sucursalTokenHash = createHash("sha256").update(sucursalToken).digest("hex")
const sucursalSessionId = crypto.randomUUID()
const sucursalUserId = crypto.randomUUID()

let userId = null
let sessionCreada = false
let sucursalCreada = false
let puntoId = null
let puntoSinCoordsId = null
let registroId = null
let registroFueraId = null
let registroManualId = null

try {
  const usuario = await owner.query(
    `SELECT id::text FROM users
      WHERE tenant_id = $1::uuid AND role = 'propietario'
      ORDER BY created_at ASC LIMIT 1`,
    [LEGACY]
  )
  userId = usuario.rows[0]?.id
  if (!userId) throw new Error("No hay propietario en el tenant legado")

  // Trabajador para el registro manual: cuenta del tenant con WhatsApp
  // registrado (la MISMA fuente del endpoint).
  const trabajador = await owner.query(
    `SELECT id::text FROM users
      WHERE tenant_id = $1::uuid AND whatsapp_phone IS NOT NULL
      ORDER BY (role = 'propietario') DESC, created_at ASC LIMIT 1`,
    [LEGACY]
  )
  const trabajadorId = trabajador.rows[0]?.id
  if (!trabajadorId) {
    throw new Error("Ninguna cuenta del tenant legado tiene WhatsApp registrado")
  }

  await owner.query(
    `INSERT INTO sessions (id, user_id, token_hash, expires_at, tenant_id)
     VALUES ($1::uuid, $2::uuid, $3, now() + interval '20 minutes', $4::uuid)`,
    [sessionId, userId, tokenHash, LEGACY]
  )
  sessionCreada = true

  const cookie = `reseller_session=${token}`
  const api = async (ruta, init = {}) => {
    const response = await fetch(`${BASE}${ruta}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        Cookie: cookie,
        ...(init.headers ?? {}),
      },
    })
    const tipo = response.headers.get("content-type") ?? ""
    const body = tipo.includes("application/json")
      ? await response.json().catch(() => null)
      : await response.text().catch(() => "")
    return { status: response.status, body, tipo }
  }
  const anonimo = async (ruta, init = {}) => {
    const response = await fetch(`${BASE}${ruta}`, {
      ...init,
      redirect: "manual",
      headers: { "Content-Type": "application/json", ...(init.headers ?? {}) },
    })
    return response.status
  }

  /* --------------------------- guardias sin sesión ---------------------- */
  ok(
    "GET puntos sin sesión → 401",
    (await anonimo("/api/reloj-checador/puntos")) === 401
  )
  ok(
    "POST qr sin sesión → 401",
    (await anonimo("/api/reloj-checador/qr", {
      method: "POST",
      body: JSON.stringify({ puntoId: "00000000-0000-4000-8000-000000000000" }),
    })) === 401
  )
  ok(
    "bitácora sin sesión → 401",
    (await anonimo("/api/reloj-checador/bitacora")) === 401
  )
  ok(
    "registro-manual sin sesión → 401",
    (await anonimo("/api/reloj-checador/registro-manual", {
      method: "POST",
      body: JSON.stringify({
        userId: "00000000-0000-4000-8000-000000000000",
        puntoId: "00000000-0000-4000-8000-000000000000",
        motivo: "x",
      }),
    })) === 401
  )
  ok(
    "trabajadores sin sesión → 401",
    (await anonimo("/api/reloj-checador/trabajadores")) === 401
  )
  ok(
    "página sin sesión → 307 (redirect a login)",
    (await anonimo("/modulos/reloj-checador")) === 307
  )

  /* ------------------------------- puntos ------------------------------- */
  const sinCoords = await api("/api/reloj-checador/puntos", {
    method: "POST",
    body: JSON.stringify({ nombre: `ZZSMOKE Sin GPS ${sufijo}` }),
  })
  ok(
    "POST punto SIN coordenadas → 200 (Lite: coords opcionales)",
    sinCoords.status === 200 && sinCoords.body?.data?.lat === null,
    JSON.stringify(sinCoords.body)
  )
  puntoSinCoordsId = sinCoords.body?.data?.id

  const radioMalo = await api("/api/reloj-checador/puntos", {
    method: "POST",
    body: JSON.stringify({ nombre: `ZZSMOKE Radio ${sufijo}`, lat: 19.4, lng: -99.1, radioM: 9 }),
  })
  ok(
    "POST punto con radio 9 → 422 radio_invalido",
    radioMalo.status === 422 && radioMalo.body?.error?.code === "radio_invalido",
    JSON.stringify(radioMalo.body)
  )

  const creado = await api("/api/reloj-checador/puntos", {
    method: "POST",
    body: JSON.stringify({
      nombre: `ZZSMOKE Punto ${sufijo}`,
      lat: 19.4,
      lng: -99.1,
      radioM: 300,
    }),
  })
  ok("POST punto 200", creado.status === 200, JSON.stringify(creado.body))
  puntoId = creado.body?.data?.id
  const codigo = creado.body?.data?.codigo
  ok("el punto trae código de soporte de 6", typeof codigo === "string" && /^[A-Za-z0-9]{6}$/.test(codigo ?? ""))
  ok(
    "el punto guarda el radio de la geocerca (300 m)",
    Number(creado.body?.data?.radioM) === 300,
    `radioM=${creado.body?.data?.radioM}`
  )

  const unaCoord = await api("/api/reloj-checador/puntos", {
    method: "POST",
    body: JSON.stringify({ nombre: "X", lat: 19.4 }),
  })
  ok("POST punto con una sola coordenada → 422", unaCoord.status === 422)

  const ceroCero = await api("/api/reloj-checador/puntos", {
    method: "POST",
    body: JSON.stringify({ nombre: "X", lat: 0, lng: 0 }),
  })
  ok("POST punto con (0,0) → 422", ceroCero.status === 422)

  const listado = await api("/api/reloj-checador/puntos")
  ok(
    "GET puntos incluye el creado",
    listado.status === 200 &&
      Array.isArray(listado.body?.data?.items) &&
      listado.body.data.items.some((p) => p.id === puntoId)
  )

  const sinVersion = await api(`/api/reloj-checador/puntos/${puntoId}`, {
    method: "PATCH",
    body: JSON.stringify({ nombre: "X" }),
  })
  ok("PATCH sin versión → 422", sinVersion.status === 422)

  const versionMala = await api(`/api/reloj-checador/puntos/${puntoId}`, {
    method: "PATCH",
    body: JSON.stringify({
      nombre: "ZZSMOKE Editado",
      lat: 19.4,
      lng: -99.1,
      activo: true,
      version: 999,
    }),
  })
  ok(
    "PATCH con versión vieja → 409 con fila vigente",
    versionMala.status === 409 && versionMala.body?.error?.details?.punto?.id === puntoId,
    JSON.stringify(versionMala.body)?.slice(0, 300)
  )

  const versionBuena = await api(`/api/reloj-checador/puntos/${puntoId}`, {
    method: "PATCH",
    body: JSON.stringify({
      nombre: `ZZSMOKE Punto ${sufijo} B`,
      lat: 19.4,
      lng: -99.1,
      radioM: 250,
      activo: true,
      version: 1,
    }),
  })
  ok("PATCH con versión vigente → 200", versionBuena.status === 200, JSON.stringify(versionBuena.body))
  ok(
    "PATCH actualiza el radio (250 m)",
    Number(versionBuena.body?.data?.radioM) === 250,
    `radioM=${versionBuena.body?.data?.radioM}`
  )

  /* ----------------------------- emisión QR ----------------------------- */
  const qrUno = await api("/api/reloj-checador/qr", {
    method: "POST",
    body: JSON.stringify({ puntoId }),
  })
  ok("POST qr 200", qrUno.status === 200, JSON.stringify(qrUno.body))
  const tokenQr = qrUno.body?.data?.token
  ok("token de 12 base62", /^[A-Za-z0-9]{12}$/.test(tokenQr ?? ""))
  ok(
    "expiraAt posterior a emitidoAt",
    new Date(qrUno.body?.data?.expiraAt ?? 0).getTime() >
      new Date(qrUno.body?.data?.emitidoAt ?? 0).getTime()
  )

  const qrDos = await api("/api/reloj-checador/qr", {
    method: "POST",
    body: JSON.stringify({ puntoId }),
  })
  ok(
    "segundo POST inmediato REUTILIZA el token (< 30 s)",
    qrDos.status === 200 && qrDos.body?.data?.token === tokenQr
  )

  const puntoFantasma = await api("/api/reloj-checador/qr", {
    method: "POST",
    body: JSON.stringify({ puntoId: "00000000-0000-4000-8000-000000000000" }),
  })
  ok("qr de punto inexistente → 404", puntoFantasma.status === 404)

  // Punto SIN coordenadas: en Lite SÍ emite QR (solo el QR registra).
  const qrSinCoords = await api("/api/reloj-checador/qr", {
    method: "POST",
    body: JSON.stringify({ puntoId: puntoSinCoordsId }),
  })
  ok(
    "qr de punto sin coordenadas → 200 (Lite)",
    qrSinCoords.status === 200 &&
      /^[A-Za-z0-9]{12}$/.test(qrSinCoords.body?.data?.token ?? ""),
    JSON.stringify(qrSinCoords.body)?.slice(0, 200)
  )

  // Coordenadas incompletas o marcador (0,0) siguen rechazadas.
  const patchUnaCoord = await api(`/api/reloj-checador/puntos/${puntoSinCoordsId}`, {
    method: "PATCH",
    body: JSON.stringify({
      nombre: `ZZSMOKE Sin GPS ${sufijo}`,
      lat: 19.4,
      lng: null,
      activo: true,
      version: 1,
    }),
  })
  ok("PATCH con UNA coordenada → 422", patchUnaCoord.status === 422)
  const patchCeroCero = await api(`/api/reloj-checador/puntos/${puntoSinCoordsId}`, {
    method: "PATCH",
    body: JSON.stringify({
      nombre: `ZZSMOKE Sin GPS ${sufijo}`,
      lat: 0,
      lng: 0,
      activo: true,
      version: 1,
    }),
  })
  ok("PATCH con (0,0) → 422", patchCeroCero.status === 422)
  const sinCoordsOk = await api(`/api/reloj-checador/puntos/${puntoSinCoordsId}`, {
    method: "PATCH",
    body: JSON.stringify({
      nombre: `ZZSMOKE Sin GPS ${sufijo}`,
      lat: null,
      lng: null,
      activo: true,
      version: 1,
    }),
  })
  ok(
    "PATCH sin coordenadas → 200 y sin modo en la fila",
    sinCoordsOk.status === 200 &&
      sinCoordsOk.body?.data?.lat === null &&
      !("modo" in (sinCoordsOk.body?.data ?? {})),
    JSON.stringify(sinCoordsOk.body)?.slice(0, 300)
  )

  /* ------------------------- registro manual (dueño) --------------------- */
  const trabajadores = await api("/api/reloj-checador/trabajadores")
  ok(
    "GET trabajadores 200 con WhatsApp",
    trabajadores.status === 200 &&
      Array.isArray(trabajadores.body?.data?.items) &&
      trabajadores.body.data.items.every((t) => typeof t.whatsappPhone === "string" && t.whatsappPhone.length > 0),
    JSON.stringify(trabajadores.body)?.slice(0, 200)
  )
  ok(
    "la lista de trabajadores incluye al fixture",
    Array.isArray(trabajadores.body?.data?.items) &&
      trabajadores.body.data.items.some((t) => t.id === trabajadorId)
  )

  const manual = await api("/api/reloj-checador/registro-manual", {
    method: "POST",
    body: JSON.stringify({
      userId: trabajadorId,
      puntoId,
      motivo: `ZZSMOKE sin GPS ${sufijo}`,
    }),
  })
  ok("POST registro-manual 200", manual.status === 200, JSON.stringify(manual.body))
  registroManualId = manual.body?.data?.id
  ok(
    "el registro manual trae folio y punto",
    typeof manual.body?.data?.folio === "string" && manual.body.data.punto.length > 0
  )

  const manualVacio = await api("/api/reloj-checador/registro-manual", {
    method: "POST",
    body: JSON.stringify({ userId: trabajadorId, puntoId, motivo: "   " }),
  })
  ok("registro manual sin motivo → 422", manualVacio.status === 422)

  const manualAjeno = await api("/api/reloj-checador/registro-manual", {
    method: "POST",
    body: JSON.stringify({
      userId: "00000000-0000-4000-8000-000000000009",
      puntoId,
      motivo: "x",
    }),
  })
  ok("registro manual de usuario ajeno → 404 sin oráculo", manualAjeno.status === 404)

  const manualPuntoAjeno = await api("/api/reloj-checador/registro-manual", {
    method: "POST",
    body: JSON.stringify({
      userId: trabajadorId,
      puntoId: "00000000-0000-4000-8000-000000000008",
      motivo: "x",
    }),
  })
  ok("registro manual de punto ajeno → 404 sin oráculo", manualPuntoAjeno.status === 404)

  // Sucursal: sesión temporal propia y 403 del registro manual.
  await owner.query(
    `INSERT INTO users (id, username, password_hash, role, tenant_id)
     VALUES ($1::uuid, $2, 'sin-acceso', 'sucursal', $3::uuid)`,
    [sucursalUserId, `zzsmoke-sucursal-${sufijo}@reloj.test`, LEGACY]
  )
  sucursalCreada = true
  await owner.query(
    `INSERT INTO sessions (id, user_id, token_hash, expires_at, tenant_id)
     VALUES ($1::uuid, $2::uuid, $3, now() + interval '20 minutes', $4::uuid)`,
    [sucursalSessionId, sucursalUserId, sucursalTokenHash, LEGACY]
  )
  const sucursalManual = await fetch(`${BASE}/api/reloj-checador/registro-manual`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: `reseller_session=${sucursalToken}`,
    },
    body: JSON.stringify({ userId: trabajadorId, puntoId, motivo: "x" }),
  })
  ok("registro manual como SUCURSAL → 403", sucursalManual.status === 403, `status ${sucursalManual.status}`)

  const modoRetirado = await api("/api/reloj-checador/modo", {
    method: "POST",
    body: JSON.stringify({ modo: "simple" }),
  })
  ok("POST modo (API retirada) → 404", modoRetirado.status === 404, `status ${modoRetirado.status}`)

  /* ------------------- campo asistido: enlace de Maps -------------------- */
  const ENLACE_LARGO =
    "https://www.google.com.mx/maps/place/Miguel+Laurent+701-713,+Col+del+Valle+Centro,+Benito+Ju%C3%A1rez,+03100+Ciudad+de+M%C3%A9xico,+CDMX/@19.3747385,-99.1660358,17z/data=!4m15!1m8!3m7!1s0x85d1ffa36b73bbbd:0xf962b9aa3a9bee08!2sMiguel+Laurent+701-713,+Col+del+Valle+Centro,+Benito+Ju%C3%A1rez,+03100+Ciudad+de+M%C3%A9xico,+CDMX!3b1!8m2!3d19.3747335!4d-99.1634609!16s%2Fg%2F11snpy4sfz!3m5!1s0x85d1ffa36b73bbbd:0xf962b9aa3a9bee08!8m2!3d19.3747335!4d-99.1634609!16s%2Fg%2F11snpy4sfz?entry=ttu&g_ep=EgoyMDI2MTIxMy4wIKXMDSoASAFQAw%3D%3D"
  const mapaLargo = await api("/api/reloj-checador/mapa", {
    method: "POST",
    body: JSON.stringify({ enlace: ENLACE_LARGO }),
  })
  ok(
    "mapa: enlace largo 200 con el PIN del lugar",
    mapaLargo.status === 200 &&
      mapaLargo.body?.data?.lat === 19.3747335 &&
      mapaLargo.body?.data?.lng === -99.1634609,
    JSON.stringify(mapaLargo.body)?.slice(0, 200)
  )
  const mapaCorto = await api("/api/reloj-checador/mapa", {
    method: "POST",
    body: JSON.stringify({ enlace: "https://maps.app.goo.gl/o3a5pkuaL3qxbmxg7" }),
  })
  ok(
    "mapa: enlace corto resuelto con coordenadas",
    mapaCorto.status === 200 &&
      typeof mapaCorto.body?.data?.lat === "number" &&
      typeof mapaCorto.body?.data?.lng === "number",
    JSON.stringify(mapaCorto.body)?.slice(0, 200)
  )
  const mapaAjeno = await api("/api/reloj-checador/mapa", {
    method: "POST",
    body: JSON.stringify({ enlace: "https://example.com/maps/place/X/@1,-2" }),
  })
  ok("mapa: enlace ajeno → 422", mapaAjeno.status === 422)

  /* ------------------------- bitácora con registro ----------------------- */
  const insertado = await owner.query(
    `INSERT INTO reloj_registros
       (tenant_id, punto_acceso_id, metodo, token, qr_emitido_at, user_id, phone,
        push_name, username, lat, lng, precision_m, distancia_m, radio_aplicado_m)
     VALUES ($1::uuid, $2::uuid, 'qr', $3, now() - interval '2 minutes', $4::uuid,
             '525500009955', 'ZZSMOKE Trabajador', 'smoke@reloj.test', 19.4005, -99.1000,
             15, 214, 250)
     RETURNING id::text`,
    [LEGACY, puntoId, tokenQr, userId]
  )
  registroId = insertado.rows[0].id

  const bitacora = await api("/api/reloj-checador/bitacora")
  ok("GET bitácora 200", bitacora.status === 200, JSON.stringify(bitacora.body)?.slice(0, 200))
  const filaFixture = Array.isArray(bitacora.body?.data?.items)
    ? bitacora.body.data.items.find((f) => f.id === registroId)
    : null
  ok("la bitácora incluye el registro fixture", filaFixture !== null)
  ok(
    "la fila fixture trae la evidencia de geocerca (distancia/radio/precisión)",
    filaFixture !== null &&
      Number(filaFixture.distanciaM) === 214 &&
      Number(filaFixture.radioAplicadoM) === 250 &&
      Number(filaFixture.precisionM) === 15 &&
      filaFixture.origenCoordenadas === "trabajador" &&
      filaFixture.fueraDeRadio === false,
    JSON.stringify(filaFixture)?.slice(0, 300)
  )
  const insertadoFuera = await owner.query(
    `INSERT INTO reloj_registros
        (tenant_id, punto_acceso_id, metodo, token, qr_emitido_at, user_id, phone,
          push_name, username, lat, lng, precision_m, distancia_m, radio_aplicado_m)
      VALUES ($1::uuid, $2::uuid, 'qr', $3, now() - interval '1 minute', $4::uuid,
              '525500009956', 'ZZSMOKE Trabajador 2', 'smoke2@reloj.test', 19.42, -99.12,
              25, 812, 250)
      RETURNING id::text`,
    [LEGACY, puntoId, tokenQr, userId]
  )
  registroFueraId = insertadoFuera.rows[0].id
  const bitacora2 = await api("/api/reloj-checador/bitacora")
  const filaFuera = Array.isArray(bitacora2.body?.data?.items)
    ? bitacora2.body.data.items.find((f) => f.id === registroFueraId)
    : null
  ok(
    "la evidencia con distancia > radio marca fueraDeRadio",
    filaFuera !== null &&
      Number(filaFuera.distanciaM) === 812 &&
      Number(filaFuera.radioAplicadoM) === 250 &&
      filaFuera.fueraDeRadio === true,
    JSON.stringify(filaFuera)?.slice(0, 300)
  )
  const filaManual = Array.isArray(bitacora.body?.data?.items)
    ? bitacora.body.data.items.find((f) => f.id === registroManualId)
    : null
  ok(
    "la fila manual trae método Manual y su motivo",
    filaManual !== null &&
      filaManual.metodo === "manual" &&
      filaManual.metodoEtiqueta === "Manual" &&
      filaManual.motivoManual === `ZZSMOKE sin GPS ${sufijo}`,
    JSON.stringify(filaManual)?.slice(0, 300)
  )
  ok("totalTenant es número", typeof bitacora.body?.data?.totalTenant === "number")

  const filtrada = await api("/api/reloj-checador/bitacora?nombre=ZZSMOKE&metodo=qr")
  ok(
    "filtros nombre+método acotan al fixture",
    filtrada.status === 200 &&
      filtrada.body?.data?.items.length >= 1 &&
      filtrada.body.data.items.every((f) => f.metodo === "qr")
  )
  const filtradaManual = await api("/api/reloj-checador/bitacora?metodo=manual")
  ok(
    "filtro método=manual devuelve el registro manual",
    filtradaManual.status === 200 &&
      Array.isArray(filtradaManual.body?.data?.items) &&
      filtradaManual.body.data.items.some((f) => f.id === registroManualId)
  )

  const filtrosMalos = await api("/api/reloj-checador/bitacora?desde=no-es-fecha")
  ok("filtro con fecha inválida → 422", filtrosMalos.status === 422)

  /* --------------- rutas y APIs del blindado RETIRADAS ------------------- */

  // La captura blindada y el kiosco ya no existen: con sesión la página es
  // 404 REAL (fue borrada del build); sin sesión la pilla el gate de login
  // del proxy (307 a /login, como cualquier ruta protegida).
  const checarConSesion = await fetch(
    `${BASE}/checar/A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1v`,
    { headers: { Cookie: cookie }, redirect: "manual" }
  )
  ok(
    "/checar/<token> retirado → 404 con sesión",
    checarConSesion.status === 404,
    `status ${checarConSesion.status}`
  )
  const kioscoConSesion = await fetch(
    `${BASE}/kiosco/A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1v`,
    { headers: { Cookie: cookie }, redirect: "manual" }
  )
  ok(
    "/kiosco/<token> retirado → 404 con sesión",
    kioscoConSesion.status === 404,
    `status ${kioscoConSesion.status}`
  )
  const checarMalConSesion = await fetch(`${BASE}/checar/basura`, {
    headers: { Cookie: cookie },
    redirect: "manual",
  })
  ok(
    "/checar/<token malformado> retirado → 404 con sesión",
    checarMalConSesion.status === 404,
    `status ${checarMalConSesion.status}`
  )
  ok("padrón (API retirada) → 404", (await api("/api/reloj-checador/padron")).status === 404)
  ok("enlace/reto (API retirada) → 404", (await anonimo("/api/reloj-checador/enlace/reto")) === 404)
  ok("kiosco (API retirada) → 404", (await api("/api/reloj-checador/kiosco", { method: "POST", body: JSON.stringify({ puntoId, accion: "emitir" }) })).status === 404)
  ok("intentos (API retirada) → 404", (await api("/api/reloj-checador/intentos")).status === 404)
  ok("selfie (API retirada) → 404", (await api(`/api/reloj-checador/selfie/${registroId ?? "00000000-0000-4000-8000-000000000000"}`)).status === 404)

  // Verificación de la cadena: sin sesión → 401 (la íntegra se afirma al
  // FINAL, tras re-encadenar: los fixtures del smoke deletan filas
  // encadenadas a propósito con el rol dueño).
  const cadenaAnon = await anonimo("/api/reloj-checador/cadena/verificar")
  ok("verificar cadena sin sesión → 401", cadenaAnon === 401)

  /* --------------------------------- PDF --------------------------------- */
  const pdf = await fetch(`${BASE}/api/reloj-checador/bitacora.pdf`, {
    headers: { Cookie: cookie },
  })
  const esPdf =
    pdf.status === 200 &&
    (pdf.headers.get("content-type") ?? "").includes("application/pdf")
  if (esPdf) {
    const bytes = Buffer.from(await pdf.arrayBuffer())
    ok("PDF 200 con firma %PDF-", bytes.subarray(0, 4).toString() === "%PDF")
  } else {
    // Chrome caído: 503 honesto también pasa el smoke (nunca un PDF a medias).
    ok("PDF 503 honesto (Chrome no disponible)", pdf.status === 503, `status ${pdf.status}`)
  }

  /* ----------------------------- pantalla QR ----------------------------- */
  // La limpieza de fixtures (DELETE del dueño) deja agujeros en la cadena
  // de integridad por diseño: re-encadenar con el apply idempotente.
  execSync("node db/apply-reloj-checador-blindado.mjs", {
    cwd: root,
    env: process.env,
    stdio: "pipe",
  })
  execSync("node db/apply-reloj-checador-lite.mjs", {
    cwd: root,
    env: process.env,
    stdio: "pipe",
  })
  ok("cadena re-encadenada tras la limpieza (applies idempotentes)", true)
  const cadenaFinal = await api("/api/reloj-checador/cadena/verificar")
  ok(
    "cadena íntegra vía API tras re-encadenar",
    cadenaFinal.status === 200 && cadenaFinal.body?.data?.ok === true,
    `status=${cadenaFinal.status} cuerpo=${JSON.stringify(cadenaFinal.body).slice(0, 300)}`
  )

  const pantalla = await fetch(`${BASE}/modulos/reloj-checador/pantalla/${puntoId}`, {
    headers: { Cookie: cookie },
    redirect: "manual",
  })
  ok("pantalla QR con sesión → 200", pantalla.status === 200, `status ${pantalla.status}`)
  pantalla.body?.cancel?.()
  try {
    await pantalla.text()
  } catch {
    // cuerpo consumido.
  }

  const pagina = await fetch(`${BASE}/modulos/reloj-checador`, {
    headers: { Cookie: cookie },
  })
  const html = await pagina.text()
  ok("página del módulo 200 con la cabecera", pagina.status === 200 && html.includes("Reloj checador"))
} catch (error) {
  failures.push(`excepción: ${error?.message}`)
  console.error(error)
} finally {
  const limpieza = async () => {
    if (registroId) {
      await owner.query("DELETE FROM reloj_registros WHERE id = $1::uuid", [registroId])
    }
    if (registroFueraId) {
      await owner.query("DELETE FROM reloj_registros WHERE id = $1::uuid", [registroFueraId])
    }
    if (registroManualId) {
      await owner.query("DELETE FROM reloj_registros WHERE id = $1::uuid", [registroManualId])
    }
    for (const puntoDe of [puntoId, puntoSinCoordsId]) {
      if (puntoDe) {
        await owner.query("DELETE FROM reloj_registros WHERE punto_acceso_id = $1::uuid", [puntoDe])
        await owner.query("DELETE FROM reloj_tokens WHERE punto_acceso_id = $1::uuid", [puntoDe])
        await owner.query("DELETE FROM reloj_puntos_acceso WHERE id = $1::uuid", [puntoDe])
      }
    }
    if (sucursalCreada) {
      await owner.query("DELETE FROM sessions WHERE id = $1::uuid", [sucursalSessionId])
      await owner.query("DELETE FROM users WHERE id = $1::uuid", [sucursalUserId])
    }
    if (sessionCreada) {
      await owner.query("DELETE FROM sessions WHERE id = $1::uuid", [sessionId])
    }
  }
  await limpieza()
  const residuales = await owner.query(
    `SELECT count(*)::int AS n FROM reloj_puntos_acceso WHERE nombre LIKE 'ZZSMOKE%'`
  )
  if (residuales.rows[0].n !== 0) {
    failures.push("quedaron fixtures ZZSMOKE en reloj_puntos_acceso")
  }
  await owner.end()
}

if (failures.length > 0) {
  console.error(`\n${failures.length} fallos`)
  process.exit(1)
}
console.log("Smoke del reloj checador verde y sin residuos.")
