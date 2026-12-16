#!/usr/bin/env node
/**
 * Smoke E2E del RELOJ CHECADOR contra el build desplegado (bajo demanda).
 *
 * Crea una sesión temporal del propietario del tenant legado y ejercita las
 * RUTAS HTTP reales: puntos (crear, PATCH CAS y 409, 422 sin versión),
 * emisión de QR con reutilización del token (< 30 s), bitácora con filtros,
 * PDF del propietario, pantalla del QR y guardias sin sesión (401/307).
 * Al final BORRA todos los fixtures (registros, tokens, punto y sesión).
 *
 *   node scripts/smoke-reloj-checador.mjs
 */
import { createHash, randomBytes } from "node:crypto"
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

let userId = null
let sessionCreada = false
let puntoId = null
let registroId = null

try {
  const usuario = await owner.query(
    `SELECT id::text FROM users
      WHERE tenant_id = $1::uuid AND role = 'propietario'
      ORDER BY created_at ASC LIMIT 1`,
    [LEGACY]
  )
  userId = usuario.rows[0]?.id
  if (!userId) throw new Error("No hay propietario en el tenant legado")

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
    "página sin sesión → 307 (redirect a login)",
    (await anonimo("/modulos/reloj-checador")) === 307
  )

  /* ------------------------------- puntos ------------------------------- */
  const creado = await api("/api/reloj-checador/puntos", {
    method: "POST",
    body: JSON.stringify({ nombre: `ZZSMOKE Punto ${sufijo}`, lat: 19.4, lng: -99.1 }),
  })
  ok("POST punto 200", creado.status === 200, JSON.stringify(creado.body))
  puntoId = creado.body?.data?.id
  const codigo = creado.body?.data?.codigo
  ok("el punto trae código de soporte de 6", typeof codigo === "string" && /^[A-Za-z0-9]{6}$/.test(codigo ?? ""))

  const invalido = await api("/api/reloj-checador/puntos", {
    method: "POST",
    body: JSON.stringify({ nombre: "X", lat: 19.4 }),
  })
  ok("POST punto con una sola coordenada → 422", invalido.status === 422)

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
    body: JSON.stringify({ nombre: "ZZSMOKE Editado", activo: true, version: 999 }),
  })
  ok("PATCH con versión vieja → 409 con fila vigente", versionMala.status === 409 && versionMala.body?.error?.details?.punto?.id === puntoId)

  const versionBuena = await api(`/api/reloj-checador/puntos/${puntoId}`, {
    method: "PATCH",
    body: JSON.stringify({ nombre: `ZZSMOKE Punto ${sufijo} B`, activo: true, version: 1 }),
  })
  ok("PATCH con versión vigente → 200", versionBuena.status === 200, JSON.stringify(versionBuena.body))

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
        push_name, username, lat, lng)
     VALUES ($1::uuid, $2::uuid, 'qr', $3, now() - interval '2 minutes', $4::uuid,
             '525500009955', 'ZZSMOKE Trabajador', 'smoke@reloj.test', 19.4, -99.1)
     RETURNING id::text`,
    [LEGACY, puntoId, tokenQr, userId]
  )
  registroId = insertado.rows[0].id

  const bitacora = await api("/api/reloj-checador/bitacora")
  ok("GET bitácora 200", bitacora.status === 200, JSON.stringify(bitacora.body)?.slice(0, 200))
  ok(
    "la bitácora incluye el registro fixture",
    Array.isArray(bitacora.body?.data?.items) &&
      bitacora.body.data.items.some((f) => f.id === registroId)
  )
  ok("totalTenant es número", typeof bitacora.body?.data?.totalTenant === "number")

  const filtrada = await api("/api/reloj-checador/bitacora?nombre=ZZSMOKE&metodo=qr")
  ok(
    "filtros nombre+método acotan al fixture",
    filtrada.status === 200 &&
      filtrada.body?.data?.items.length >= 1 &&
      filtrada.body.data.items.every((f) => f.metodo === "qr")
  )

  const filtrosMalos = await api("/api/reloj-checador/bitacora?desde=no-es-fecha")
  ok("filtro con fecha inválida → 422", filtrosMalos.status === 422)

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
    if (puntoId) {
      await owner.query("DELETE FROM reloj_tokens WHERE punto_acceso_id = $1::uuid", [puntoId])
      await owner.query("DELETE FROM reloj_puntos_acceso WHERE id = $1::uuid", [puntoId])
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
