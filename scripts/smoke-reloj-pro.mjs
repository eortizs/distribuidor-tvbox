#!/usr/bin/env node
/**
 * Smoke E2E de la API de dispositivos «Reloj Checador Pro» contra el build
 * desplegado (bajo demanda).
 *
 * Ejercita las RUTAS HTTP reales de /api/reloj-pro/v1/*: 401 sin token y
 * con token basura, login malo y bueno (crea el token de dispositivo),
 * puntos, el POST de registro por QR RETIRADO (405), registro por UBICACIÓN
 * con `tipo` (registrado → enfriamiento del MISMO tipo → el tipo contrario
 * NO consume la ventana de 2 h → tipo inválido 422), registro manual de la
 * app, resumen del dueño, 403 de dueño para una SUCURSAL
 * (resumen/dispositivos/registro manual), revocación (dueño sobre otros →
 * 403; propia → 200) y logout. Al final BORRA todos los fixtures y
 * RE-ENCADESA la cadena (los applies idempotentes cierran los agujeros del
 * DELETE de prueba).
 *
 *   node scripts/smoke-reloj-pro.mjs
 */
import { createHash, randomBytes, randomUUID } from "node:crypto"
import { execSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import path from "node:path"
import { register } from "node:module"
import { Client } from "pg"

// hashPassword REAL del panel (única fuente del formato scrypt:N:r:p): la
// copia local con literales ya derivó una vez (`:16:` vs `p=1`) y rompía
// todo login de fixture con credenciales_invalidas.
register("./lib/ts-resolver.mjs", new URL(".", import.meta.url).href)
const { hashPassword } = await import("../src/server/auth/password.ts")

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

const sufijo = randomBytes(4).toString("hex")
const CLAVE = `ZZSMOKE-Pro-${sufijo}`
const passwordHash = await hashPassword(CLAVE)

const ownerUserId = randomUUID()
const sucursalUserId = randomUUID()
const ownerSessionId = randomUUID()
// SOLO dígitos: el CHECK de reloj_registros.phone rechaza letras (el hex
// de randomBytes mete a-f y el registro manual del fixture reventaba).
const digitos = () =>
  `52${Array.from(randomBytes(6), (b) => b % 10).join("")}`.slice(0, 12)
const ownerPhone = digitos()
const sucursalPhone = digitos()

let ownerCreado = false
let sucursalCreado = false
let ownerSessionCreada = false
let puntoId = null
let registroIds = []

const usuarioToken = randomBytes(32).toString("base64url")
const usuarioTokenHash = createHash("sha256").update(usuarioToken).digest("hex")

const pro = (token) => async (ruta, init = {}) => {
  const response = await fetch(`${BASE}${ruta}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.headers ?? {}),
    },
  })
  const tipo = response.headers.get("content-type") ?? ""
  const body = tipo.includes("application/json")
    ? await response.json().catch(() => null)
    : await response.text().catch(() => "")
  return { status: response.status, body }
}
const panel = async (ruta, init = {}) => {
  const response = await fetch(`${BASE}${ruta}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Cookie: `reseller_session=${usuarioToken}`,
      ...(init.headers ?? {}),
    },
  })
  const body = await response.json().catch(() => null)
  return { status: response.status, body }
}

try {
  // ------------------------------- fixtures -------------------------------
  await owner.query(
    `INSERT INTO users (id, username, password_hash, role, tenant_id, whatsapp_phone)
     VALUES ($1::uuid, $2, $3, 'propietario', $4::uuid, $5)`,
    [ownerUserId, `zzsmoke-pro-owner-${sufijo}@reloj.test`, passwordHash, LEGACY, ownerPhone]
  )
  ownerCreado = true
  await owner.query(
    `INSERT INTO users (id, username, password_hash, role, tenant_id, whatsapp_phone)
     VALUES ($1::uuid, $2, $3, 'sucursal', $4::uuid, $5)`,
    [sucursalUserId, `zzsmoke-pro-sucursal-${sufijo}@reloj.test`, passwordHash, LEGACY, sucursalPhone]
  )
  sucursalCreado = true
  await owner.query(
    `INSERT INTO sessions (id, user_id, token_hash, expires_at, tenant_id)
     VALUES ($1::uuid, $2::uuid, $3, now() + interval '20 minutes', $4::uuid)`,
    [ownerSessionId, ownerUserId, usuarioTokenHash, LEGACY]
  )
  ownerSessionCreada = true

  // Punto con coordenadas (los registros de Pro caen en puntos con
  // geocerca; el QR del panel fue retirado junto con `reloj_tokens`).
  const punto = await panel("/api/reloj-checador/puntos", {
    method: "POST",
    body: JSON.stringify({
      nombre: `ZZSMOKE Pro ${sufijo}`,
      lat: 19.4,
      lng: -99.1,
      radioM: 300,
    }),
  })
  ok("POST punto (panel) 200", punto.status === 200, JSON.stringify(punto.body)?.slice(0, 200))
  puntoId = punto.body?.data?.id

  /* ---------------------- guardias sin/ con token malo ------------------- */
  const sinToken = await pro(null)("/api/reloj-pro/v1/puntos")
  ok("GET puntos SIN token → 401", sinToken.status === 401, `status ${sinToken.status}`)
  const tokenBasura = await pro("no-es-un-token-de-dispositivo")("/api/reloj-pro/v1/puntos")
  ok("GET puntos con token basura → 401", tokenBasura.status === 401, `status ${tokenBasura.status}`)

  /* --------------------------------- login -------------------------------- */
  const loginMalo = await pro(null)("/api/reloj-pro/v1/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: `zzsmoke-pro-owner-${sufijo}@reloj.test`, password: "no-es-la-clave", deviceName: "ZZSMOKE" }),
  })
  ok(
    "login malo → 401 credenciales_invalidas",
    loginMalo.status === 401 && loginMalo.body?.error?.code === "credenciales_invalidas",
    JSON.stringify(loginMalo.body)?.slice(0, 200)
  )

  const login = await pro(null)("/api/reloj-pro/v1/auth/login", {
    method: "POST",
    body: JSON.stringify({
      email: `zzsmoke-pro-owner-${sufijo}@reloj.test`,
      password: CLAVE,
      deviceName: "ZZSMOKE device",
      platform: "android",
      appVersion: "0.1.0",
    }),
  })
  ok("login bueno → 200", login.status === 200, JSON.stringify(login.body)?.slice(0, 300))
  const tokenDispositivo = login.body?.data?.token
  ok(
    "el token de dispositivo es base64url de 43",
    /^[A-Za-z0-9_-]{43}$/.test(tokenDispositivo ?? "")
  )
  ok(
    "el login devuelve user (con WhatsApp) y tenant",
    login.body?.data?.user?.id === ownerUserId &&
      typeof login.body?.data?.user?.phone === "string" &&
      login.body?.data?.tenant?.id === LEGACY,
    JSON.stringify(login.body)?.slice(0, 300)
  )
  ok(
    "expiresAt a ~90 días",
    new Date(login.body?.data?.expiresAt ?? 0).getTime() > Date.now() + 80 * 86_400_000
  )

  const dispositivo = pro(tokenDispositivo)

  /* -------------------------------- puntos -------------------------------- */
  const puntos = await dispositivo("/api/reloj-pro/v1/puntos")
  ok(
    "GET puntos (dispositivo) 200 con el fixture",
    puntos.status === 200 &&
      Array.isArray(puntos.body?.data) &&
      puntos.body.data.some((p) => p.id === puntoId),
    JSON.stringify(puntos.body)?.slice(0, 200)
  )

  /* ------------------------------- registros ------------------------------ */
  // El POST de registro por QR fue RETIRADO con el QR del panel: la app de
  // Pro debe dejar de escanear (405 Method Not Allowed).
  const registroQrRetirado = await dispositivo("/api/reloj-pro/v1/registros", {
    method: "POST",
    body: JSON.stringify({ token: "AbC123xYz789", solicitudId: randomUUID() }),
  })
  ok(
    "POST registros (QR retirado) → 405",
    registroQrRetirado.status === 405,
    `status ${registroQrRetirado.status}`
  )

  const listado = await dispositivo("/api/reloj-pro/v1/registros?limit=20")
  ok(
    "GET registros (dueño) 200 con la forma completa de fila",
    listado.status === 200 &&
      Array.isArray(listado.body?.data?.items) &&
      listado.body.data.items.every((f) => typeof f.folio === "string" && typeof f.metodoEtiqueta === "string"),
    JSON.stringify(listado.body)?.slice(0, 300)
  )

  const solicitudResuelta = await dispositivo(
    `/api/reloj-pro/v1/registros?solicitudId=${randomUUID()}`
  )
  ok(
    "GET registros?solicitudId= sin coincidencia → total 0",
    solicitudResuelta.status === 200 && solicitudResuelta.body?.data?.total === 0,
    JSON.stringify(solicitudResuelta.body)?.slice(0, 200)
  )

  const solicitudMala = await dispositivo(
    "/api/reloj-pro/v1/registros?solicitudId=no-uuid"
  )
  ok("solicitudId malformado → 422", solicitudMala.status === 422)

  /* ------------------- registros-ubicacion con `tipo` -------------------- */
  // El punto fixture vive en 19.4,-99.1 con radio 300: la ubicación EXACTA
  // cae dentro. La ENTRADA registra; el MISMO tipo en la misma hora cae en
  // el enfriamiento de 2 h; el tipo contrario NO consume esa ventana (solo
  // lo frena el intervalo de 60 s por teléfono — `muy_pronto`, jamás
  // `enfriamiento`); un tipo inválido es 422 fail-closed.
  const ubicEntrada = await dispositivo("/api/reloj-pro/v1/registros-ubicacion", {
    method: "POST",
    body: JSON.stringify({
      lat: 19.4,
      lng: -99.1,
      precisionM: 10,
      solicitudId: randomUUID(),
      tipo: "entrada",
    }),
  })
  ok(
    "POST registros-ubicacion tipo='entrada' → 200 registrado",
    ubicEntrada.status === 200 && ubicEntrada.body?.data?.tipo === "registrado",
    JSON.stringify(ubicEntrada.body)?.slice(0, 300)
  )
  registroIds.push(ubicEntrada.body?.data?.id)
  const ubicReenvio = await dispositivo("/api/reloj-pro/v1/registros-ubicacion", {
    method: "POST",
    body: JSON.stringify({
      lat: 19.4,
      lng: -99.1,
      precisionM: 10,
      solicitudId: randomUUID(),
      tipo: "entrada",
    }),
  })
  ok(
    "POST registros-ubicacion nuevo solicitudId mismo tipo → enfriamiento",
    ubicReenvio.status === 200 && ubicReenvio.body?.data?.tipo === "enfriamiento",
    JSON.stringify(ubicReenvio.body)?.slice(0, 300)
  )
  const ubicSalida = await dispositivo("/api/reloj-pro/v1/registros-ubicacion", {
    method: "POST",
    body: JSON.stringify({
      lat: 19.4,
      lng: -99.1,
      precisionM: 10,
      solicitudId: randomUUID(),
      tipo: "salida",
    }),
  })
  ok(
    "POST registros-ubicacion tipo='salida' NO consume el enfriamiento de la entrada",
    ubicSalida.status === 200 &&
      ubicSalida.body?.data?.tipo !== "enfriamiento" &&
      ubicSalida.body?.data?.tipo === "muy_pronto",
    JSON.stringify(ubicSalida.body)?.slice(0, 300)
  )
  const ubicTipoMalo = await dispositivo("/api/reloj-pro/v1/registros-ubicacion", {
    method: "POST",
    body: JSON.stringify({
      lat: 19.4,
      lng: -99.1,
      precisionM: 10,
      solicitudId: randomUUID(),
      tipo: "pausa",
    }),
  })
  ok(
    "POST registros-ubicacion tipo inválido → 422 tipo_invalido",
    ubicTipoMalo.status === 422 && ubicTipoMalo.body?.error?.code === "tipo_invalido",
    JSON.stringify(ubicTipoMalo.body)?.slice(0, 300)
  )

  /* --------------------------- solo propietario --------------------------- */
  const loginSucursal = await pro(null)("/api/reloj-pro/v1/auth/login", {
    method: "POST",
    body: JSON.stringify({
      email: `zzsmoke-pro-sucursal-${sufijo}@reloj.test`,
      password: CLAVE,
      deviceName: "ZZSMOKE sucursal",
      platform: "android",
    }),
  })
  const tokenSucursal = loginSucursal.body?.data?.token
  const sucursal = pro(tokenSucursal)
  const resumenSucursal = await sucursal("/api/reloj-pro/v1/resumen")
  ok("GET resumen como SUCURSAL → 403", resumenSucursal.status === 403, `status ${resumenSucursal.status}`)
  const dispositivosSucursal = await sucursal("/api/reloj-pro/v1/dispositivos")
  ok("GET dispositivos como SUCURSAL → 403", dispositivosSucursal.status === 403, `status ${dispositivosSucursal.status}`)
  const manualSucursal = await sucursal("/api/reloj-pro/v1/registros-manuales", {
    method: "POST",
    body: JSON.stringify({ userId: ownerUserId, puntoId, motivo: "x" }),
  })
  ok("POST registros-manuales como SUCURSAL → 403", manualSucursal.status === 403, `status ${manualSucursal.status}`)

  // Resumen y registro manual COMO DUEÑO (con el fixture de sucursal visible).
  const resumen = await dispositivo("/api/reloj-pro/v1/resumen")
  ok(
    "GET resumen (dueño) 200 con hoy/sinRegistrar/ultimos",
    resumen.status === 200 &&
      typeof resumen.body?.data?.hoy?.dia === "string" &&
      Array.isArray(resumen.body?.data?.sinRegistrar) &&
      Array.isArray(resumen.body?.data?.ultimos),
    JSON.stringify(resumen.body)?.slice(0, 300)
  )
  ok(
    "el resumen del dueño: el registro Pro de ubicación cuenta como «registró hoy» y la sucursal sin registro queda pendiente",
    Array.isArray(resumen.body?.data?.sinRegistrar) &&
      !resumen.body.data.sinRegistrar.some((t) => t.id === ownerUserId) &&
      resumen.body.data.sinRegistrar.some((t) => t.id === sucursalUserId),
    JSON.stringify(resumen.body?.data?.sinRegistrar)?.slice(0, 200)
  )
  const trabajadores = await dispositivo("/api/reloj-pro/v1/trabajadores")
  ok(
    "GET trabajadores incluye los fixtures con WhatsApp",
    trabajadores.status === 200 &&
      trabajadores.body?.data?.some((t) => t.id === ownerUserId) &&
      trabajadores.body?.data?.some((t) => t.id === sucursalUserId)
  )
  const manual = await dispositivo("/api/reloj-pro/v1/registros-manuales", {
    method: "POST",
    body: JSON.stringify({ userId: sucursalUserId, puntoId, motivo: `ZZSMOKE sin GPS ${sufijo}` }),
  })
  ok(
    "POST registros-manuales (dueño) → 200 con folio",
    manual.status === 200 && typeof manual.body?.data?.folio === "string",
    JSON.stringify(manual.body)?.slice(0, 300)
  )
  registroIds.push(manual.body?.data?.id)

  /* ------------------------------ dispositivos ---------------------------- */
  const listadoDispositivos = await dispositivo("/api/reloj-pro/v1/dispositivos")
  const dispositivoOwner = Array.isArray(listadoDispositivos.body?.data?.items)
    ? listadoDispositivos.body.data.items.find((d) => d.deviceName === "ZZSMOKE device")
    : null
  ok(
    "GET dispositivos (dueño) 200 SIN token_hash",
    listadoDispositivos.status === 200 &&
      dispositivoOwner &&
      listadoDispositivos.body.data.items.every((d) => !("token_hash" in d) && !("tokenHash" in d)),
    JSON.stringify(listadoDispositivos.body)?.slice(0, 300)
  )
  const revocaAjeno = await sucursal(`/api/reloj-pro/v1/dispositivos/${dispositivoOwner?.id}`, {
    method: "DELETE",
  })
  ok("DELETE dispositivo de OTRO como sucursal → 403", revocaAjeno.status === 403, `status ${revocaAjeno.status}`)
  const dispositivoSucursalId = Array.isArray(listadoDispositivos.body?.data?.items)
    ? listadoDispositivos.body.data.items.find((d) => d.deviceName === "ZZSMOKE sucursal")?.id
    : null
  const revocaPropio = await sucursal(`/api/reloj-pro/v1/dispositivos/${dispositivoSucursalId}`, {
    method: "DELETE",
  })
  ok("DELETE dispositivo PROPIO como sucursal → 200 revocado", revocaPropio.status === 200 && revocaPropio.body?.data?.revocado === true, JSON.stringify(revocaPropio.body)?.slice(0, 200))
  const trasRevocar = await sucursal("/api/reloj-pro/v1/puntos")
  ok("GET puntos con token REVOCADO → 401", trasRevocar.status === 401, `status ${trasRevocar.status}`)

  /* --------------------------------- logout -------------------------------- */
  const logout = await dispositivo("/api/reloj-pro/v1/auth/logout", { method: "POST" })
  ok("logout → revocado: true", logout.status === 200 && logout.body?.data?.revocado === true, JSON.stringify(logout.body)?.slice(0, 200))
  const trasLogout = await dispositivo("/api/reloj-pro/v1/puntos")
  ok("GET puntos tras logout → 401", trasLogout.status === 401, `status ${trasLogout.status}`)
} catch (error) {
  failures.push(`excepción: ${error?.message}`)
  console.error(error)
} finally {
  const limpieza = async () => {
    for (const id of registroIds.filter(Boolean)) {
      await owner.query("DELETE FROM reloj_registros WHERE id = $1::uuid", [id]).catch(() => {})
    }
    if (puntoId) {
      await owner.query("DELETE FROM reloj_registros WHERE punto_acceso_id = $1::uuid", [puntoId])
      await owner.query("DELETE FROM reloj_puntos_acceso WHERE id = $1::uuid", [puntoId])
    }
    await owner.query("DELETE FROM reloj_pro_devices WHERE user_id = ANY($1::uuid[])", [
      [ownerUserId, sucursalUserId],
    ])
    if (ownerSessionCreada) {
      await owner.query("DELETE FROM sessions WHERE id = $1::uuid", [ownerSessionId])
    }
    if (sucursalCreado) {
      await owner.query("DELETE FROM users WHERE id = $1::uuid", [sucursalUserId])
    }
    if (ownerCreado) {
      await owner.query("DELETE FROM users WHERE id = $1::uuid", [ownerUserId])
    }
  }
  await limpieza()
  // Los DELETE del dueño dejan agujeros en la cadena por diseño: los
  // applies idempotentes re-encadenan y la verificación via API cierra.
  try {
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
  } catch (error) {
    failures.push(`re-encadenado: ${error?.message}`)
  }
  const residuales = await owner.query(
    `SELECT count(*)::int AS n FROM reloj_puntos_acceso WHERE nombre LIKE 'ZZSMOKE Pro%'`
  )
  if (residuales.rows[0].n !== 0) {
    failures.push("quedaron fixtures ZZSMOKE Pro en reloj_puntos_acceso")
  }
  await owner.end()
}

if (failures.length > 0) {
  console.error(`\n${failures.length} fallos`)
  process.exit(1)
}
console.log("Smoke de reloj-pro verde y sin residuos.")
