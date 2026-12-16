import { createHash, randomBytes, randomInt, scryptSync, timingSafeEqual } from "node:crypto"

import { pool, systemPool, withTransaction } from "@/server/db"
import { runWithTenant } from "@/server/tenant/context"
import { tenantHostForSlug } from "@/server/tenant/hosts"
import { publicSiteUrl } from "@/server/site-url"
import { AppError } from "@/server/umejson/types"
import {
  RELOJ_INTERVALO_MIN_MS,
  RELOJ_PIN_BLOQUEO_MS,
  RELOJ_PIN_INTENTOS_MAX,
  distanciaMetros,
  evaluarGeocerca,
  esTokenEnlace,
  folioCorto,
} from "@/lib/reloj-checador"
import { insertarRegistroConCadena } from "@/server/reloj-checador/cadena"
import { enqueueWhatsAppForPhone } from "@/server/whatsapp/service"

/*
 * KIOSCO del reloj checador (modo de respaldo del tercer factor): enlace
 * público atado a un punto (token de 256 bits, revocable), la tableta NO
 * lleva sesión del dueño. El trabajador elige su nombre (padrón ACTIVO),
 * valida su PIN (scrypt; 5 intentos y bloqueo de 15 min; sin PIN lo activa
 * con un código de 6 dígitos que llega por WhatsApp — el dueño jamás lo
 * conoce) y se toma la selfie en vivo con GPS. El registro va `metodo=
 * 'kiosco'`, `nivel='kiosco'`, token NULL, con la MISMA cadena de
 * integridad y geocerca del punto.
 */

const TOKEN_BYTES = 32
const SESION_MS = 180_000
const CODIGO_PIN_MS = 600_000
const CODIGO_RATE_MAX = 3

function sha256Hex(valor: string | Uint8Array): string {
  return createHash("sha256").update(valor).digest("hex")
}

function tokenAleatorio(): string {
  return randomBytes(TOKEN_BYTES).toString("base64url")
}

/* ------------------------------- hash del PIN ------------------------------ */

/** Hash scrypt del PIN: `scrypt$N$r$p$salt$hash` (verificación const-time). */
export function hashPin(pin: string): string {
  const salt = randomBytes(16)
  const N = 16_384
  const r = 8
  const p = 1
  const hash = scryptSync(pin, salt, 32, { N, r, p })
  return `scrypt$${N}$${r}$${p}$${salt.toString("hex")}$${hash.toString("hex")}`
}

export function verificarPinHash(pin: string, guardado: string): boolean {
  const partes = guardado.split("$")
  if (partes.length !== 6 || partes[0] !== "scrypt") return false
  const [, nStr, rStr, pStr, saltHex, hashHex] = partes
  const N = Number(nStr)
  const r = Number(rStr)
  const p = Number(pStr)
  if (!Number.isFinite(N) || !Number.isFinite(r) || !Number.isFinite(p)) return false
  try {
    const esperado = Buffer.from(hashHex, "hex")
    const calculado = scryptSync(pin, Buffer.from(saltHex, "hex"), esperado.length, { N, r, p })
    return timingSafeEqual(calculado, esperado)
  } catch {
    return false
  }
}

/* --------------------------- emisión y revocación -------------------------- */

export interface EnlaceKiosco {
  token: string
  url: string
  puntoNombre: string
}

async function origenPublicoDelTenant(): Promise<string> {
  const fila = await pool.query(
    `SELECT kind, slug FROM tenants WHERE id = (SELECT current_setting('app.tenant_id', true)::uuid) LIMIT 1`
  )
  const row = fila.rows[0] as { kind?: string; slug?: string } | undefined
  if (row?.kind === "business" && typeof row.slug === "string" && row.slug.length > 0) {
    return `https://${tenantHostForSlug(row.slug)}`
  }
  return publicSiteUrl()
}

/**
 * Emite (o re-emite) el enlace público del kiosco de UN punto: revoca el
 * activo previo (su crudo es irreconstruible) y crea uno nuevo. SOLO
 * dueño; el punto debe estar activo.
 */
export async function emitirEnlaceKiosco(
  puntoId: string,
  autorId: string
): Promise<EnlaceKiosco> {
  return withTransaction(async (client) => {
    const punto = await client.query(
      `SELECT nombre, activo FROM reloj_puntos_acceso WHERE id = $1::uuid LIMIT 1`,
      [puntoId]
    )
    const puntoFila = punto.rows[0] as
      | { nombre: string; activo: boolean }
      | undefined
    if (!puntoFila) {
      throw new AppError(404, "not_found", "El punto de acceso no existe.")
    }
    if (!puntoFila.activo) {
      throw new AppError(
        422,
        "punto_inactivo",
        "El punto está desactivado; actívalo para abrir su kiosco."
      )
    }
    await client.query(
      `UPDATE reloj_kioscos
          SET activo = false, revocado_at = now()
        WHERE punto_acceso_id = $1::uuid AND activo`,
      [puntoId]
    )
    const token = tokenAleatorio()
    await client.query(
      `INSERT INTO reloj_kioscos (punto_acceso_id, token_sha256, activo, creado_por)
       VALUES ($1::uuid, $2, true, $3::uuid)`,
      [puntoId, sha256Hex(token), autorId]
    )
    const origen = await origenPublicoDelTenant()
    return {
      token,
      url: `${origen}/kiosco/${token}`,
      puntoNombre: puntoFila.nombre,
    }
  })
}

/** Revoca el enlace del kiosco del punto (la tableta deja de funcionar). */
export async function revocarEnlaceKiosco(puntoId: string): Promise<void> {
  const resultado = await pool.query(
    `UPDATE reloj_kioscos
        SET activo = false, revocado_at = now()
      WHERE punto_acceso_id = $1::uuid AND activo
      RETURNING id`,
    [puntoId]
  )
  void resultado
}

/** Estado del kiosco por punto (panel): hay enlace activo. */
export async function kioscosActivos(): Promise<Map<string, { id: string; ultimoUsoAt: string | null }>> {
  const fila = await pool.query(
    `SELECT punto_acceso_id::text AS punto_id, id::text AS id, ultimo_uso_at
       FROM reloj_kioscos
      WHERE activo`
  )
  const mapa = new Map<string, { id: string; ultimoUsoAt: string | null }>()
  for (const row of fila.rows) {
    const r = row as { punto_id: string; id: string; ultimo_uso_at: Date | string | null }
    mapa.set(r.punto_id, {
      id: r.id,
      ultimoUsoAt:
        r.ultimo_uso_at === null ? null : new Date(r.ultimo_uso_at).toISOString(),
    })
  }
  return mapa
}

/* --------------------------- lectura pública ------------------------------- */

export interface TrabajadorKiosco {
  id: string
  nombre: string
  tienePin: boolean
}

export type LecturaKiosco =
  | {
      estado: "ok"
      puntoNombre: string
      puntoId: string
      tenantId: string
      trabajadores: TrabajadorKiosco[]
    }
  | { estado: "no_disponible" }

/**
 * Lectura pública del kiosco por token: punto activo, kiosco activo y
 * padrón ACTIVO del tenant (solo nombre visible + si ya tiene PIN).
 */
export async function leerKiosco(token: string): Promise<LecturaKiosco> {
  if (!esTokenEnlace(token)) return { estado: "no_disponible" }
  const fila = await systemPool.query(
    `SELECT k.tenant_id::text AS tenant_id, k.id::text AS kiosco_id,
            p.nombre AS punto_nombre, p.id::text AS punto_id, p.activo AS punto_activo
       FROM reloj_kioscos k
       JOIN reloj_puntos_acceso p ON p.id = k.punto_acceso_id
      WHERE k.token_sha256 = $1
      LIMIT 1`,
    [sha256Hex(token)]
  )
  const base = fila.rows[0] as
    | {
        tenant_id: string
        kiosco_id: string
        punto_nombre: string
        punto_id: string
        punto_activo: boolean
      }
    | undefined
  if (!base || base.punto_activo !== true) return { estado: "no_disponible" }
  return runWithTenant(base.tenant_id, async () => {
    const padron = await pool.query(
      `SELECT t.id::text AS id, t.pin_hash IS NOT NULL AS tiene_pin,
              u.username,
              max(acc.doc->'dynamicProperties'->>'fullName') AS nombre
         FROM reloj_trabajadores t
         JOIN users u ON u.id = t.user_id
         LEFT JOIN entities acc
           ON acc.deleted_at IS NULL
          AND acc.entity_name = 'Account'
          AND acc.doc->'dynamicProperties'->>'userId' = u.id::text
          AND acc.doc->'dynamicProperties'->>'distribuidorId' = u.id::text
        WHERE t.activo
        GROUP BY t.id, u.username
        ORDER BY u.username`
    )
    const trabajadores: TrabajadorKiosco[] = padron.rows.map((row) => {
      const r = row as Record<string, unknown>
      const nombre =
        typeof r.nombre === "string" && r.nombre.length > 0
          ? r.nombre
          : String(r.username)
      return {
        id: String(r.id),
        nombre: nombre.slice(0, 80),
        tienePin: r.tiene_pin === true,
      }
    })
    return {
      estado: "ok",
      puntoNombre: base.punto_nombre,
      puntoId: base.punto_id,
      tenantId: base.tenant_id,
      trabajadores,
    }
  })
}

/* ------------------------- sesión del kiosco (memoria) --------------------- */

interface SesionKiosco {
  tenantId: string
  padronId: string
  userId: string
  phone: string
  puntoId: string
  puntoNombre: string
  puntoLat: number | null
  puntoLng: number | null
  puntoRadio: number
  expiraAt: number
}

const globalForKiosco = globalThis as typeof globalThis & {
  __relojKioscoSesiones?: Map<string, SesionKiosco>
  __relojKioscoCodigos?: Map<string, { hash: string; expiraAt: number; intentos: number }>
  __relojKioscoRate?: Map<string, { count: number; resetAt: number }>
}

function sesiones(): Map<string, SesionKiosco> {
  return (globalForKiosco.__relojKioscoSesiones ??= new Map())
}

function codigos(): Map<string, { hash: string; expiraAt: number; intentos: number }> {
  return (globalForKiosco.__relojKioscoCodigos ??= new Map())
}

function rate(): Map<string, { count: number; resetAt: number }> {
  return (globalForKiosco.__relojKioscoRate ??= new Map())
}

function permitir(clave: string, max: number): boolean {
  const mapa = rate()
  const ahora = Date.now()
  if (mapa.size > 5_000) {
    for (const [k, bucket] of mapa) if (bucket.resetAt <= ahora) mapa.delete(k)
  }
  const bucket = mapa.get(clave)
  if (!bucket || bucket.resetAt <= ahora) {
    mapa.set(clave, { count: 1, resetAt: ahora + 60_000 })
    return true
  }
  bucket.count += 1
  return bucket.count <= max
}

function podarSesiones(): void {
  const mapa = sesiones()
  const ahora = Date.now()
  for (const [clave, sesion] of mapa) {
    if (sesion.expiraAt <= ahora) mapa.delete(clave)
  }
}

export type ResultadoPin =
  | { tipo: "ok"; sesionToken: string; expiraAt: number; nombre: string }
  | { tipo: "incorrecto"; restantes: number }
  | { tipo: "bloqueado"; minutos: number }
  | { tipo: "codigo_requerido" }
  | { tipo: "no_disponible" }

/**
 * Verifica el PIN del trabajador y abre la sesión de captura del kiosco
 * (3 min, en memoria: un `pm2 reload` la pierde — degradación honesta).
 */
export async function verificarPinKiosco(
  token: string,
  padronId: string,
  pin: string
): Promise<ResultadoPin> {
  if (!esTokenEnlace(token) || !/^[0-9a-f-]{36}$/i.test(padronId)) {
    return { tipo: "no_disponible" }
  }
  const fila = await systemPool.query(
    `SELECT tenant_id::text AS tenant_id FROM reloj_kioscos WHERE token_sha256 = $1 LIMIT 1`,
    [sha256Hex(token)]
  )
  const base = fila.rows[0] as { tenant_id: string } | undefined
  if (!base) return { tipo: "no_disponible" }
  return runWithTenant(base.tenant_id, async (): Promise<ResultadoPin> => {
    const padron = await pool.query(
      `SELECT t.id::text AS id, t.user_id::text AS user_id, t.phone, t.activo,
              t.pin_hash, t.pin_intentos, t.pin_bloqueado_hasta,
              p.id::text AS punto_id, p.nombre AS punto_nombre,
              p.lat AS punto_lat, p.lng AS punto_lng, p.radio_m AS punto_radio_m,
              u.username
         FROM reloj_trabajadores t
         JOIN users u ON u.id = t.user_id
         JOIN reloj_puntos_acceso p ON p.id = (SELECT punto_acceso_id FROM reloj_kioscos WHERE token_sha256 = $2 AND activo LIMIT 1)
        WHERE t.id = $1::uuid
        LIMIT 1`,
      [padronId, sha256Hex(token)]
    )
    const filaTrabajador = padron.rows[0] as
      | {
          id: string
          user_id: string
          phone: string
          activo: boolean
          pin_hash: string | null
          pin_intentos: number
          pin_bloqueado_hasta: Date | string | null
          punto_id: string
          punto_nombre: string
          punto_lat: number | string | null
          punto_lng: number | string | null
          punto_radio_m: number | string
          username: string
        }
      | undefined
    if (!filaTrabajador || filaTrabajador.activo !== true) {
      return { tipo: "no_disponible" }
    }
    const nombre = String(filaTrabajador.username)

    if (filaTrabajador.pin_hash === null) {
      return { tipo: "codigo_requerido" }
    }
    const bloqueadoHasta =
      filaTrabajador.pin_bloqueado_hasta === null
        ? null
        : new Date(String(filaTrabajador.pin_bloqueado_hasta)).getTime()
    const ahora = Date.now()
    if (bloqueadoHasta !== null && bloqueadoHasta > ahora) {
      return { tipo: "bloqueado", minutos: Math.max(1, Math.ceil((bloqueadoHasta - ahora) / 60_000)) }
    }
    if (!/^[0-9]{4,8}$/.test(pin)) {
      return { tipo: "incorrecto", restantes: Math.max(0, RELOJ_PIN_INTENTOS_MAX - Number(filaTrabajador.pin_intentos)) }
    }
    const coincide = verificarPinHash(pin, String(filaTrabajador.pin_hash))
    if (!coincide) {
      const intentos = Number(filaTrabajador.pin_intentos) + 1
      if (intentos >= RELOJ_PIN_INTENTOS_MAX) {
        await pool.query(
          `UPDATE reloj_trabajadores
              SET pin_intentos = 0,
                  pin_bloqueado_hasta = now() + ($2 || ' seconds')::interval
            WHERE id = $1::uuid`,
          [padronId, String(Math.round(RELOJ_PIN_BLOQUEO_MS / 1000))]
        )
        return { tipo: "bloqueado", minutos: Math.round(RELOJ_PIN_BLOQUEO_MS / 60_000) }
      }
      await pool.query(
        "UPDATE reloj_trabajadores SET pin_intentos = $2 WHERE id = $1::uuid",
        [padronId, intentos]
      )
      return { tipo: "incorrecto", restantes: RELOJ_PIN_INTENTOS_MAX - intentos }
    }
    await pool.query(
      "UPDATE reloj_trabajadores SET pin_intentos = 0, pin_bloqueado_hasta = NULL WHERE id = $1::uuid",
      [padronId]
    )

    podarSesiones()
    const sesionToken = tokenAleatorio()
    sesiones().set(sesionToken, {
      tenantId: base.tenant_id,
      padronId: filaTrabajador.id,
      userId: filaTrabajador.user_id,
      phone: filaTrabajador.phone,
      puntoId: filaTrabajador.punto_id,
      puntoNombre: filaTrabajador.punto_nombre,
      puntoLat:
        filaTrabajador.punto_lat === null ? null : Number(filaTrabajador.punto_lat),
      puntoLng:
        filaTrabajador.punto_lng === null ? null : Number(filaTrabajador.punto_lng),
      puntoRadio: Number(filaTrabajador.punto_radio_m ?? 150),
      expiraAt: ahora + SESION_MS,
    })
    return { tipo: "ok", sesionToken, expiraAt: ahora + SESION_MS, nombre }
  })
}

/* ---------------------------- activación del PIN --------------------------- */

export type ResultadoCodigo =
  | { tipo: "enviado" }
  | { tipo: "no_disponible" }
  | { tipo: "espera" }

/**
 * Envía el código de activación de 6 dígitos al WhatsApp del trabajador
 * (la PRIMERA vez, cuando no tiene PIN). El código vive hasheado en
 * memoria 10 min; el dueño jamás lo conoce.
 */
export async function solicitarCodigoPin(
  token: string,
  padronId: string
): Promise<ResultadoCodigo> {
  if (!esTokenEnlace(token) || !/^[0-9a-f-]{36}$/i.test(padronId)) {
    return { tipo: "no_disponible" }
  }
  const fila = await systemPool.query(
    `SELECT tenant_id::text AS tenant_id FROM reloj_kioscos WHERE token_sha256 = $1 LIMIT 1`,
    [sha256Hex(token)]
  )
  const base = fila.rows[0] as { tenant_id: string } | undefined
  if (!base) return { tipo: "no_disponible" }
  return runWithTenant(base.tenant_id, async (): Promise<ResultadoCodigo> => {
    if (!permitir(`codigo:${padronId}`, CODIGO_RATE_MAX)) return { tipo: "espera" }
    const padron = await pool.query(
      `SELECT phone, pin_hash, user_id::text AS user_id FROM reloj_trabajadores
        WHERE id = $1::uuid AND activo AND pin_hash IS NULL
        LIMIT 1`,
      [padronId]
    )
    const filaTrabajador = padron.rows[0] as
      | { phone: string; pin_hash: string | null; user_id: string }
      | undefined
    if (!filaTrabajador) return { tipo: "no_disponible" }
    const codigo = String(randomInt(0, 1_000_000)).padStart(6, "0")
    codigos().set(`${base.tenant_id}:${padronId}`, {
      hash: sha256Hex(codigo),
      expiraAt: Date.now() + CODIGO_PIN_MS,
      intentos: 0,
    })
    await enqueueWhatsAppForPhone({
      userId: filaTrabajador.user_id,
      phone: filaTrabajador.phone,
      kind: "reloj_confirmacion",
      title: "Código para tu PIN del kiosco",
      body: `Tu código para crear el PIN del kiosco es: ${codigo}. Escríbelo en la pantalla del kiosco (vence en 10 minutos). Con tu PIN ya podrás registrar tu acceso; nadie más lo conoce.`,
      attachment: null,
    }).catch(() => undefined)
    return { tipo: "enviado" }
  })
}

export type ResultadoActivarPin =
  | { tipo: "ok" }
  | { tipo: "codigo_incorrecto" }
  | { tipo: "espera" }
  | { tipo: "no_disponible" }

/** Activa el PIN con el código enviado por WhatsApp (una sola vez). */
export async function activarPin(
  token: string,
  padronId: string,
  codigo: string,
  pinNuevo: string
): Promise<ResultadoActivarPin> {
  if (!esTokenEnlace(token) || !/^[0-9a-f-]{36}$/i.test(padronId)) {
    return { tipo: "no_disponible" }
  }
  if (!/^[0-9]{4,8}$/.test(pinNuevo)) return { tipo: "no_disponible" }
  const fila = await systemPool.query(
    `SELECT tenant_id::text AS tenant_id FROM reloj_kioscos WHERE token_sha256 = $1 LIMIT 1`,
    [sha256Hex(token)]
  )
  const base = fila.rows[0] as { tenant_id: string } | undefined
  if (!base) return { tipo: "no_disponible" }
  const clave = `${base.tenant_id}:${padronId}`
  const pendiente = codigos().get(clave)
  if (!pendiente || pendiente.expiraAt <= Date.now()) {
    codigos().delete(clave)
    return { tipo: "espera" }
  }
  if (pendiente.intentos >= 5) {
    codigos().delete(clave)
    return { tipo: "espera" }
  }
  if (sha256Hex(codigo) !== pendiente.hash) {
    pendiente.intentos += 1
    return { tipo: "codigo_incorrecto" }
  }
  codigos().delete(clave)
  return runWithTenant(base.tenant_id, async () => {
    const actualizado = await pool.query(
      `UPDATE reloj_trabajadores
          SET pin_hash = $2, pin_intentos = 0, pin_bloqueado_hasta = NULL,
              version = version + 1
        WHERE id = $1::uuid AND activo AND pin_hash IS NULL
        RETURNING id`,
      [padronId, hashPin(pinNuevo)]
    )
    if (actualizado.rows.length === 0) return { tipo: "no_disponible" }
    return { tipo: "ok" }
  })
}

/* ------------------------------- registro ---------------------------------- */

export interface RegistroKioscoInput {
  token: string
  sesionToken: string
  paquete: { ts: number; lat: number; lng: number; accuracy: number | null; altitude: number | null }
  selfie: { bytes: Buffer; mime: string }
  huella: string | null
  ip: { lat: number; lng: number; pais: string | null } | null
  ipRemota: string | null
}

export type ResultadoRegistroKiosco =
  | {
      tipo: "registrado"
      folio: string
      registradoAt: string
      puntoNombre: string
      registroId: string
      selfieRuta: string
      tenantId: string
      userId: string
      phone: string
    }
  | { tipo: "sesion_invalida" }
  | { tipo: "fuera_de_rango"; distanciaM: number; radioM: number; punto: string }
  | { tipo: "muy_pronto" }

/**
 * Registra el acceso por kiosco con la sesión del PIN: geocerca del punto,
 * intervalo de 60 s, cadena de integridad y selfie (apéndice). Sin
 * dispositivo ni enlace: la identidad la da el PIN.
 */
export async function registrarPorKiosco(
  input: RegistroKioscoInput
): Promise<ResultadoRegistroKiosco> {
  podarSesiones()
  const sesion = sesiones().get(input.sesionToken)
  if (!sesion || sesion.expiraAt <= Date.now()) {
    sesiones().delete(input.sesionToken)
    return { tipo: "sesion_invalida" }
  }
  // Consumir la sesión (un solo registro por sesión).
  sesiones().delete(input.sesionToken)

  return runWithTenant(sesion.tenantId, async (): Promise<ResultadoRegistroKiosco> => {
    // Re-lee el punto VIGENTE (un cambio en caliente no rompe el registro).
    const punto = await pool.query(
      `SELECT id::text AS id, nombre, lat, lng, radio_m, activo
         FROM reloj_puntos_acceso
        WHERE id = $1::uuid
        LIMIT 1`,
      [sesion.puntoId]
    )
    const puntoFila = punto.rows[0] as
      | { id: string; nombre: string; lat: number | string | null; lng: number | string | null; radio_m: number | string; activo: boolean }
      | undefined
    if (!puntoFila || puntoFila.activo !== true) {
      return { tipo: "sesion_invalida" }
    }
    const radio = Number(puntoFila.radio_m ?? 150)
    const latPunto = puntoFila.lat === null ? null : Number(puntoFila.lat)
    const lngPunto = puntoFila.lng === null ? null : Number(puntoFila.lng)
    let distanciaM: number | null = null
    if (latPunto !== null && lngPunto !== null) {
      distanciaM = distanciaMetros(
        input.paquete.lat,
        input.paquete.lng,
        latPunto,
        lngPunto
      )
      const geo = evaluarGeocerca({
        distanciaM,
        radioM: radio,
        precisionM: input.paquete.accuracy,
      })
      if (!geo.ok) {
        return {
          tipo: "fuera_de_rango",
          distanciaM,
          radioM: radio,
          punto: puntoFila.nombre,
        }
      }
    }

    const segundos = await pool.query(
      `SELECT EXTRACT(EPOCH FROM (now() - max(registrado_at))) AS segundos
         FROM reloj_registros WHERE phone = $1`,
      [sesion.phone]
    )
    const valor = (segundos.rows[0] as { segundos?: string | null } | undefined)?.segundos
    if (valor !== null && valor !== undefined && Number(valor) * 1000 < RELOJ_INTERVALO_MIN_MS) {
      return { tipo: "muy_pronto" }
    }

    const selfieSha = sha256Hex(input.selfie.bytes)
    const ipDistancia =
      input.ip !== null
        ? distanciaMetros(input.paquete.lat, input.paquete.lng, input.ip.lat, input.ip.lng)
        : null

    return withTransaction(async (client): Promise<ResultadoRegistroKiosco> => {
      const insertado = await insertarRegistroConCadena(client, {
        puntoId: puntoFila.id,
        metodo: "kiosco",
        nivel: "kiosco",
        token: null,
        qrEmitidoAt: null,
        userId: sesion.userId,
        phone: sesion.phone,
        pushName: null,
        username: null,
        lat: input.paquete.lat,
        lng: input.paquete.lng,
        precisionM: input.paquete.accuracy,
        altitudM: input.paquete.altitude,
        distanciaM,
        radioAplicadoM: radio,
        messageId: null,
        motivoManual: null,
        registradoPor: null,
        enlaceId: null,
        dispositivoVerificado: null,
        ipPais: input.ip?.pais ?? null,
        ipLat: input.ip?.lat ?? null,
        ipLng: input.ip?.lng ?? null,
        ipDistanciaM: ipDistancia,
        anomalias: [],
        selfieSha256: selfieSha,
        firmaDispositivo: null,
      })
      const ruta = `storage/reloj-selfies/${sesion.tenantId}/${insertado.id}.jpg`
      await client.query(
        `INSERT INTO reloj_selfies (registro_id, ruta, sha256, bytes)
         VALUES ($1::uuid, $2, $3, $4)`,
        [insertado.id, ruta, selfieSha, input.selfie.bytes.length]
      )
      await pool
        .query(
          `UPDATE reloj_kioscos SET ultimo_uso_at = now() WHERE punto_acceso_id = $1::uuid AND activo`,
          [puntoFila.id]
        )
        .catch(() => undefined)
      return {
        tipo: "registrado",
        folio: folioCorto(insertado.id),
        registradoAt: insertado.registradoAt,
        puntoNombre: puntoFila.nombre,
        registroId: insertado.id,
        selfieRuta: ruta,
        tenantId: sesion.tenantId,
        userId: sesion.userId,
        phone: sesion.phone,
      }
    })
  })
}

/** Guarda el binario de la selfie tras el COMMIT (best-effort). */
export async function guardarSelfieKiosco(
  rutaRelativa: string,
  bytes: Buffer
): Promise<void> {
  const { writeFile, mkdir } = await import("node:fs/promises")
  const path = await import("node:path")
  const destino = path.join(process.cwd(), rutaRelativa)
  await mkdir(path.dirname(destino), { recursive: true })
  await writeFile(destino, bytes)
}
