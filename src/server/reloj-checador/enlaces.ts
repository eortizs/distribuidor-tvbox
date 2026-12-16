import { createHash, randomBytes } from "node:crypto"

import { pool, systemPool, withTransaction } from "@/server/db"
import { runWithTenant } from "@/server/tenant/context"
import { tenantHostForSlug } from "@/server/tenant/hosts"
import { publicSiteUrl } from "@/server/site-url"
import { AppError } from "@/server/umejson/types"
import {
  RELOJ_CAPTURA_TTL_MS,
  RELOJ_ENLACE_RATE_MAX,
  RELOJ_ENLACE_TTL_MS,
  RELOJ_INTERVALO_MIN_MS,
  RELOJ_RETO_TTL_MS,
  RELOJ_TOKEN_USOS_MAX,
  distanciaMetros,
  evaluarAnomalias,
  evaluarGeocerca,
  esTokenEnlace,
  folioCorto,
  paqueteCanonico,
  type MotivoAnomalia,
  type PaqueteCaptura,
} from "@/lib/reloj-checador"
import { insertarRegistroConCadena } from "@/server/reloj-checador/cadena"
import {
  enrolarDispositivo,
  hashHuella,
  huellaDeCaracteristicas,
  obtenerPadronPorUserId,
  registrarConsentimiento,
  verificarFirmaConJwk,
} from "@/server/reloj-checador/trabajadores"
import { crearAlertaReloj } from "@/server/reloj-checador/alertas"

/*
 * ENLACES EFÍMEROS del modo blindado (tercer factor del reloj checador):
 * la foto del QR por WhatsApp ya no registra — entrega un ENLACE de un solo
 * uso (90 s) y el registro se completa en la PWA (3 min de sesión, reto
 * firmado por el dispositivo, GPS del navegador, selfie en vivo).
 *
 * REGLAS:
 *   - El token crudo del enlace JAMÁS se guarda: en BD solo vive su sha256
 *     (`token_sha256`). El crudo viaja una sola vez, en el mensaje de
 *     WhatsApp, y el gateway lo redacta de la bitácora (`<enlace>`).
 *   - UN enlace ACTIVO por teléfono: con la misma foto reenviada devuelve
 *     el MISMO enlace; con un QR distinto ANULA el enlace vivo y emite uno
 *     nuevo (el crudo del enlace anterior es irreconstruible a propósito).
 *   - La emisión RESERVA un uso del QR (`usos + 1` al emitir).
 *   - La sesión de captura queda atada al navegador que abrió el enlace
 *     (sha256 del token de sesión); el reto firma el paquete canónico.
 *   - Los BLOQUEOS (dispositivo no reconocido, velocidad imposible) dejan
 *     fila apéndice-solo en `reloj_intentos` + campana `reloj_alerta` con
 *     throttle de 10 min por trabajador+motivo.
 *   - Las rutas PÚBLICAS resuelven el tenant por el sha256 vía systemPool
 *     (lista blanca) y corren las mutaciones bajo `runWithTenant`.
 */

const TOKEN_BYTES = 32

function sha256Hex(valor: string | Uint8Array): string {
  return createHash("sha256").update(valor).digest("hex")
}

function tokenAleatorio(): string {
  return randomBytes(TOKEN_BYTES).toString("base64url")
}

function iso(valor: unknown): string {
  return new Date(String(valor)).toISOString()
}

/** Origen público del tenant del contexto (legado: sitio público; negocio: subdominio). */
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

/* ------------------------------ emisión ----------------------------------- */

export interface EnlaceEmitido {
  enlaceId: string
  /** Token CRUDO del enlace: solo para el mensaje; jamás en BD ni logs. */
  token: string
  url: string
  expiraAt: string
  puntoNombre: string
  /** El enlace vivo se reutilizó (misma foto reenviada). */
  reutilizado: boolean
}

export type ResultadoEmision =
  | { tipo: "emitido"; enlace: EnlaceEmitido }
  | { tipo: "fuera_padron" }
  | { tipo: "vencido" }
  | { tipo: "agotado" }
  | { tipo: "ya_registrado" }
  | { tipo: "muy_pronto" }
  | { tipo: "invalido"; motivo: "desconocido" | "punto_inactivo" }

/**
 * Buckets en memoria de emisión: RELOJ_ENLACE_RATE_MAX por minuto por
 * teléfono (globalThis para sobrevivir al HMR; evicción de expirados).
 */
const globalForEnlaces = globalThis as typeof globalThis & {
  __relojEnlaceRate?: Map<string, { count: number; resetAt: number }>
}

function permitirEnlace(phone: string): boolean {
  const mapa = (globalForEnlaces.__relojEnlaceRate ??= new Map())
  const ahora = Date.now()
  if (mapa.size > 5_000) {
    for (const [clave, bucket] of mapa) {
      if (bucket.resetAt <= ahora) mapa.delete(clave)
    }
  }
  const bucket = mapa.get(phone)
  if (!bucket || bucket.resetAt <= ahora) {
    mapa.set(phone, { count: 1, resetAt: ahora + 60_000 })
    return true
  }
  bucket.count += 1
  return bucket.count <= RELOJ_ENLACE_RATE_MAX
}

export interface EmisionInput {
  token: string
  userId: string
  phone: string
  pushName: string | null
  username: string | null
}

/**
 * Emite (o reutiliza) el enlace efímero para un token de QR PREVALIDADO y
 * punto BLINDADO (el gateway corrió `prevalidarToken` y el padrón). Corre
 * bajo el contexto del tenant del gateway.
 */
export async function emitirEnlace(input: EmisionInput): Promise<ResultadoEmision> {
  const token = typeof input.token === "string" ? input.token.trim() : ""
  if (!/^[A-Za-z0-9]{12}$/.test(token)) {
    return { tipo: "invalido", motivo: "desconocido" }
  }
  if (!permitirEnlace(input.phone)) {
    // Tope de emisión: el mismo camino que «muy pronto» (sin revelar si el
    // número está en el padrón).
    return { tipo: "muy_pronto" }
  }

  return withTransaction(async (client): Promise<ResultadoEmision> => {
    const qr = await client.query(
      `SELECT t.id AS token_id, t.expira_at, t.usos,
              p.id AS punto_id, p.nombre AS punto_nombre, p.activo AS punto_activo
         FROM reloj_tokens t
         JOIN reloj_puntos_acceso p ON p.id = t.punto_acceso_id
        WHERE t.token = $1
        LIMIT 1
        FOR UPDATE OF t`,
      [token]
    )
    const qrFila = qr.rows[0] as
      | {
          token_id: string
          expira_at: Date | string
          usos: number | string
          punto_id: string
          punto_nombre: string
          punto_activo: boolean
        }
      | undefined
    if (!qrFila) return { tipo: "invalido", motivo: "desconocido" }
    if (qrFila.punto_activo !== true) {
      return { tipo: "invalido", motivo: "punto_inactivo" }
    }
    if (new Date(String(qrFila.expira_at)).getTime() <= Date.now()) {
      return { tipo: "vencido" }
    }
    if (Number(qrFila.usos) >= RELOJ_TOKEN_USOS_MAX) {
      return { tipo: "agotado" }
    }

    const repetido = await client.query(
      `SELECT 1 FROM reloj_registros WHERE token = $1 AND phone = $2 LIMIT 1`,
      [token, input.phone]
    )
    if (repetido.rows.length > 0) return { tipo: "ya_registrado" }

    const padron = await client.query(
      `SELECT 1 FROM reloj_trabajadores WHERE user_id = $1::uuid AND activo LIMIT 1`,
      [input.userId]
    )
    if (padron.rows.length === 0) return { tipo: "fuera_padron" }

    const segundos = await client.query(
      `SELECT EXTRACT(EPOCH FROM (now() - max(registrado_at))) AS segundos
         FROM reloj_registros WHERE phone = $1`,
      [input.phone]
    )
    const valor = (segundos.rows[0] as { segundos?: string | null } | undefined)?.segundos
    if (valor !== null && valor !== undefined && Number(valor) * 1000 < RELOJ_INTERVALO_MIN_MS) {
      return { tipo: "muy_pronto" }
    }

    // UN enlace ACTIVO por teléfono: la MISMA foto reenviada devuelve el
    // mismo enlace; un QR distinto anula el vivo (su crudo es
    // irreconstruible) y emite uno nuevo.
    const vivo = await client.query(
      `SELECT id::text AS id, token_sha256, expira_at
         FROM reloj_enlaces
        WHERE phone = $1
          AND estado IN ('emitido', 'abierto')
          AND expira_at > now()
        ORDER BY emitido_at DESC
        LIMIT 1`,
      [input.phone]
    )
    const vivoFila = vivo.rows[0] as
      | { id: string; token_sha256: string; expira_at: Date | string }
      | undefined
    if (vivoFila && vivoFila.token_sha256 === sha256Hex(token)) {
      return {
        tipo: "emitido",
        enlace: {
          enlaceId: vivoFila.id,
          token,
          url: await urlDeEnlace(token),
          expiraAt: iso(vivoFila.expira_at),
          puntoNombre: String(qrFila.punto_nombre),
          reutilizado: true,
        },
      }
    }
    if (vivoFila) {
      await client.query(
        `UPDATE reloj_enlaces SET estado = 'anulado' WHERE id = $1::uuid`,
        [vivoFila.id]
      )
    }

    const nuevoToken = tokenAleatorio()
    const emitido = await client.query(
      `INSERT INTO reloj_enlaces
         (token_sha256, user_id, phone, punto_acceso_id, qr_token, qr_emitido_at,
          expira_at)
       VALUES ($1, $2::uuid, $3, $4::uuid, $5, $6, now() + ($7 || ' seconds')::interval)
       RETURNING id::text AS id, expira_at`,
      [
        sha256Hex(nuevoToken),
        input.userId,
        input.phone,
        String(qrFila.punto_id),
        token,
        new Date(String(qrFila.expira_at)).toISOString(),
        String(Math.round(RELOJ_ENLACE_TTL_MS / 1000)),
      ]
    )
    const filaNueva = emitido.rows[0] as { id: string; expira_at: Date | string }
    // Reserva de un uso del QR: la foto consumió la ranura aunque el
    // registro se complete después en la PWA.
    await client.query(
      "UPDATE reloj_tokens SET usos = usos + 1 WHERE id = $1::uuid",
      [String(qrFila.token_id)]
    )
    return {
      tipo: "emitido",
      enlace: {
        enlaceId: String(filaNueva.id),
        token: nuevoToken,
        url: await urlDeEnlace(nuevoToken),
        expiraAt: iso(filaNueva.expira_at),
        puntoNombre: String(qrFila.punto_nombre),
        reutilizado: false,
      },
    }
  })
}

/** URL pública del enlace `/checar/<token>` en el origen del tenant. */
async function urlDeEnlace(token: string): Promise<string> {
  const origen = await origenPublicoDelTenant()
  return `${origen}/checar/${token}`
}

/* -------------------------------- apertura -------------------------------- */

export interface SesionCaptura {
  enlaceId: string
  puntoNombre: string
  sesionToken: string
  sesionExpiraAt: string
  reto: string
  retoExpiraAt: string
  consentimientoPendiente: boolean
  dispositivoEnrolado: boolean
}

export type ResultadoApertura =
  | { estado: "ok"; sesion: SesionCaptura }
  | { estado: "vencido" }
  | { estado: "invalido" }

/**
 * Abre el enlace (UN solo uso) y prepara la sesión de captura: marca
 * `abierto_at`, crea el token de sesión (sha256 en BD) y el RETO que el
 * dispositivo firma. Re-abrir el mismo enlace mientras la sesión viva
 * devuelve la MISMA sesión (recarga de la página) con el reto renovado si
 * venció. La sesión vive RELOJ_CAPTURA_TTL_MS desde la apertura aunque el
 * TTL de emisión del enlace ya haya pasado.
 */
export async function abrirEnlace(
  token: string,
  sesionToken?: string,
  tenantEsperado?: string
): Promise<ResultadoApertura> {
  if (!esTokenEnlace(token)) return { estado: "invalido" }
  const hash = sha256Hex(token)
  const fila = await systemPool.query(
    `SELECT tenant_id::text AS tenant_id FROM reloj_enlaces WHERE token_sha256 = $1 LIMIT 1`,
    [hash]
  )
  const base = fila.rows[0] as { tenant_id: string } | undefined
  if (!base) return { estado: "invalido" }
  // El enlace SOLO se abre en el host del PROPIO tenant (la URL que llega
  // por WhatsApp apunta a él; otro host es reenvío filtrado).
  if (tenantEsperado !== undefined && base.tenant_id !== tenantEsperado) {
    return { estado: "invalido" }
  }
  return runWithTenant(base.tenant_id, () =>
    abrirEnlaceTenant(
      hash,
      typeof sesionToken === "string" && sesionToken.length > 0
        ? sha256Hex(sesionToken)
        : null
    )
  )
}

async function abrirEnlaceTenant(
  hash: string,
  sesionHash: string | null
): Promise<ResultadoApertura> {
  return withTransaction(async (client): Promise<ResultadoApertura> => {
    const enlace = await client.query(
      `SELECT id::text AS id, user_id::text AS user_id, estado, expira_at,
              punto_acceso_id, sesion_sha256, sesion_expira_at, reto, reto_expira_at
         FROM reloj_enlaces
        WHERE token_sha256 = $1
        LIMIT 1
        FOR UPDATE`,
      [hash]
    )
    const fila = enlace.rows[0] as
      | {
          id: string
          user_id: string
          estado: string
          expira_at: Date | string
          punto_acceso_id: string
          sesion_sha256: string | null
          sesion_expira_at: Date | string | null
          reto: string | null
          reto_expira_at: Date | string | null
        }
      | undefined
    if (!fila) return { estado: "invalido" }
    if (fila.estado === "confirmado" || fila.estado === "anulado") {
      return { estado: "vencido" }
    }
    const ahora = Date.now()

    const punto = await client.query(
      `SELECT nombre FROM reloj_puntos_acceso WHERE id = $1::uuid LIMIT 1`,
      [fila.punto_acceso_id]
    )
    const puntoNombre = String(
      (punto.rows[0] as { nombre?: string } | undefined)?.nombre ?? ""
    )
    if (!puntoNombre) return { estado: "invalido" }

    // Sesión ya abierta: SOLO el navegador que abrió el enlace la retoma
    // (el token de sesión vive en su sessionStorage; en BD queda su sha256).
    // Sin el token, un enlace reabierto responde vencido (un solo uso).
    const sesionViva =
      fila.sesion_expira_at !== null &&
      new Date(String(fila.sesion_expira_at)).getTime() > ahora
    if (fila.estado === "abierto" && fila.sesion_sha256 !== null && sesionViva) {
      if (sesionHash !== fila.sesion_sha256) return { estado: "vencido" }
      const sesionExpiraAt = iso(fila.sesion_expira_at)
      const retoVivo =
        fila.reto !== null &&
        fila.reto_expira_at !== null &&
        new Date(String(fila.reto_expira_at)).getTime() > ahora
      if (retoVivo) {
        return responderOk(
          fila,
          puntoNombre,
          null,
          sesionExpiraAt,
          String(fila.reto),
          iso(fila.reto_expira_at)
        )
      }
      const reto = tokenAleatorio().slice(0, 64)
      const retoExpiraAt = new Date(ahora + RELOJ_RETO_TTL_MS).toISOString()
      await client.query(
        `UPDATE reloj_enlaces SET reto = $2, reto_expira_at = $3 WHERE id = $1::uuid`,
        [fila.id, reto, retoExpiraAt]
      )
      return responderOk(fila, puntoNombre, null, sesionExpiraAt, reto, retoExpiraAt)
    }

    if (fila.estado !== "emitido") return { estado: "vencido" }
    if (new Date(String(fila.expira_at)).getTime() <= ahora) {
      return { estado: "vencido" }
    }

    const sesionToken = tokenAleatorio()
    const sesionExpiraAt = new Date(ahora + RELOJ_CAPTURA_TTL_MS).toISOString()
    const reto = tokenAleatorio().slice(0, 64)
    const retoExpiraAt = new Date(ahora + RELOJ_RETO_TTL_MS).toISOString()
    const abierto = await client.query(
      `UPDATE reloj_enlaces
          SET estado = 'abierto',
              abierto_at = now(),
              sesion_sha256 = $2,
              sesion_expira_at = $3,
              reto = $4,
              reto_expira_at = $5
        WHERE id = $1::uuid AND estado = 'emitido'
        RETURNING id`,
      [fila.id, sha256Hex(sesionToken), sesionExpiraAt, reto, retoExpiraAt]
    )
    if (abierto.rows.length === 0) return { estado: "vencido" }
    return responderOk(fila, puntoNombre, sesionToken, sesionExpiraAt, reto, retoExpiraAt)
  })
}

async function responderOk(
  fila: { id: string; user_id: string },
  puntoNombre: string,
  sesionToken: string | null,
  sesionExpiraAt: string,
  reto: string,
  retoExpiraAt: string
): Promise<ResultadoApertura> {
  const padron = await obtenerPadronPorUserId(fila.user_id)
  return {
    estado: "ok",
    sesion: {
      enlaceId: fila.id,
      puntoNombre,
      sesionToken: sesionToken ?? "",
      sesionExpiraAt,
      reto,
      retoExpiraAt,
      consentimientoPendiente:
        padron?.consentimiento_at === null || padron?.consentimiento_at === undefined,
      dispositivoEnrolado:
        padron?.dispositivo_llave_publica !== null &&
        padron?.dispositivo_llave_publica !== undefined,
    },
  }
}

/* ------------------------------ confirmación ------------------------------- */

export interface ConfirmacionInput {
  tokenEnlace: string
  sesionToken: string
  paquete: PaqueteCaptura
  /** Firma base64url RAW del paquete canónico (llave del dispositivo). */
  firma: string
  /** JWK pública del dispositivo (obligatoria SOLO al enrolar, TOCU). */
  jwk: { kty: string; crv: string; x: string; y: string } | null
  /** Bytes del JPEG de la selfie (forma validada por la ruta). */
  selfie: { bytes: Buffer; mime: string }
  /** Huella de características cruda (se hashea al guardar). */
  huella: string | null
  /** Coordenadas inferidas de las cabeceras de Cloudflare (null sin ellas). */
  ip: { lat: number; lng: number; pais: string | null } | null
  ipRemota: string | null
  consentimientoAceptado: boolean
}

export type ResultadoConfirmacion =
  | {
      tipo: "registrado"
      folio: string
      registradoAt: string
      puntoNombre: string
      /** Se enroló un dispositivo NUEVO en esta confirmación (TOCU). */
      dispositivoNuevo: boolean
      /** Interno (no sale al navegador): para la confirmación por WhatsApp. */
      userId: string
      phone: string
      registroId: string
      selfieRuta: string
      tenantId: string
    }
  | { tipo: "vencido" }
  | { tipo: "sesion_invalida" }
  | { tipo: "fuera_de_rango"; distanciaM: number; radioM: number; punto: string }
  | { tipo: "bloqueado"; motivos: MotivoAnomalia[] }
  | { tipo: "muy_pronto" }
  | { tipo: "ya_registrado" }

/**
 * Confirma el registro blindado en UNA transacción: enlace FOR UPDATE →
 * sesión + reto válidos → padrón activo → consentimiento (primer uso) →
 * dispositivo (firma contra la llave enrolada, o TOCU contra la JWK del
 * cliente) → geocerca → anomalías (bloqueo ⇒ `reloj_intentos` + campana y
 * fin) → cadena → INSERT → selfie → enlace `confirmado`. Tras el COMMIT:
 * realtime, selfie en disco (best-effort) y WhatsApp al trabajador.
 */
export async function confirmarRegistroBlindado(
  input: ConfirmacionInput
): Promise<ResultadoConfirmacion> {
  if (!esTokenEnlace(input.tokenEnlace) || input.sesionToken.length === 0) {
    return { tipo: "sesion_invalida" }
  }
  const hash = sha256Hex(input.tokenEnlace)
  const sesionHash = sha256Hex(input.sesionToken)

  const fila = await systemPool.query(
    `SELECT tenant_id::text AS tenant_id FROM reloj_enlaces WHERE token_sha256 = $1 LIMIT 1`,
    [hash]
  )
  const base = fila.rows[0] as { tenant_id: string } | undefined
  if (!base) return { tipo: "sesion_invalida" }

  const tenantId = base.tenant_id
  return runWithTenant(tenantId, () => confirmarEnTenant(input, hash, sesionHash, tenantId))
}

async function confirmarEnTenant(
  input: ConfirmacionInput,
  hash: string,
  sesionHash: string,
  tenantId: string
): Promise<ResultadoConfirmacion> {
  const canonico = paqueteCanonico(input.paquete)
  const selfieSha = sha256Hex(input.selfie.bytes)
  const huellaNormalizada = huellaDeCaracteristicas(input.huella)

  return withTransaction(async (client): Promise<ResultadoConfirmacion> => {
    const enlace = await client.query(
      `SELECT e.id::text AS id, e.user_id::text AS user_id, e.phone, e.estado,
              e.punto_acceso_id, e.qr_token, e.qr_emitido_at,
              e.sesion_sha256, e.sesion_expira_at, e.reto, e.reto_expira_at,
              p.nombre AS punto_nombre, p.lat AS punto_lat, p.lng AS punto_lng,
              p.radio_m AS punto_radio_m
         FROM reloj_enlaces e
         JOIN reloj_puntos_acceso p ON p.id = e.punto_acceso_id
        WHERE e.token_sha256 = $1
        LIMIT 1
        FOR UPDATE OF e`,
      [hash]
    )
    const fila = enlace.rows[0] as
      | {
          id: string
          user_id: string
          phone: string
          estado: string
          punto_acceso_id: string
          qr_token: string
          qr_emitido_at: Date | string
          sesion_sha256: string | null
          sesion_expira_at: Date | string | null
          reto: string | null
          reto_expira_at: Date | string | null
          punto_nombre: string
          punto_lat: number | string | null
          punto_lng: number | string | null
          punto_radio_m: number | string
        }
      | undefined
    if (!fila) return { tipo: "sesion_invalida" }
    if (fila.estado !== "abierto") return { tipo: "vencido" }
    if (fila.sesion_sha256 !== sesionHash) return { tipo: "sesion_invalida" }
    const ahora = Date.now()
    const sesionViva =
      fila.sesion_expira_at !== null &&
      new Date(String(fila.sesion_expira_at)).getTime() > ahora
    const retoValido =
      fila.reto !== null &&
      fila.reto === input.paquete.reto &&
      fila.reto_expira_at !== null &&
      new Date(String(fila.reto_expira_at)).getTime() > ahora
    if (!sesionViva) return { tipo: "vencido" }
    if (!retoValido) return { tipo: "sesion_invalida" }

    const padron = await obtenerPadronPorUserId(fila.user_id)
    if (!padron || padron.activo !== true) return { tipo: "sesion_invalida" }

    // Consentimiento (primer uso): obligatorio ANTES de guardar nada.
    if (
      padron.consentimiento_at === null ||
      padron.consentimiento_at === undefined
    ) {
      if (!input.consentimientoAceptado) return { tipo: "sesion_invalida" }
      await registrarConsentimiento(fila.user_id, input.ipRemota)
    }

    // Dispositivo: enrolado → firma contra la llave GUARDADA; sin enrolar →
    // TOCU contra la JWK que el cliente envió (la firma prueba posesión) y
    // aviso al dueño (best-effort).
    const tieneLlave =
      padron.dispositivo_llave_publica !== null &&
      padron.dispositivo_llave_publica !== undefined
    let dispositivoNuevo = false
    if (tieneLlave) {
      const firmaOk = await verificarFirmaConJwk(
        padron.dispositivo_llave_publica as { kty: string; crv: string; x: string; y: string },
        canonico,
        input.firma
      )
      if (!firmaOk) {
        await registrarIntentoBloqueado({
          tenantId,
          userId: fila.user_id,
          phone: fila.phone,
          puntoId: fila.punto_acceso_id,
          enlaceId: fila.id,
          motivo: "dispositivo_no_reconocido",
          senales: { firma_valida: false },
        })
        return { tipo: "bloqueado", motivos: ["huella_distinta"] }
      }
    } else {
      if (
        input.jwk === null ||
        input.jwk.kty !== "EC" ||
        input.jwk.crv !== "P-256" ||
        typeof input.jwk.x !== "string" ||
        typeof input.jwk.y !== "string" ||
        input.jwk.x.length === 0 ||
        input.jwk.y.length === 0 ||
        !(await verificarFirmaConJwk(input.jwk, canonico, input.firma))
      ) {
        await registrarIntentoBloqueado({
          tenantId,
          userId: fila.user_id,
          phone: fila.phone,
          puntoId: fila.punto_acceso_id,
          enlaceId: fila.id,
          motivo: "dispositivo_no_reconocido",
          senales: { sin_llave: true },
        })
        return { tipo: "bloqueado", motivos: ["huella_distinta"] }
      }
      await enrolarDispositivo(fila.user_id, input.jwk, huellaNormalizada)
      dispositivoNuevo = true
      void crearAlertaRelojThrottled({
        tenantId,
        userId: fila.user_id,
        phone: fila.phone,
        motivo: "dispositivo_enrolado",
        detalle: `Se enroló un dispositivo nuevo para registrar accesos blindados en ${fila.punto_nombre}. Si no reconoces el equipo, restáuralo desde Reloj checador → Trabajadores.`,
      })
    }

    const latPunto = fila.punto_lat === null ? null : Number(fila.punto_lat)
    const lngPunto = fila.punto_lng === null ? null : Number(fila.punto_lng)
    const precision =
      input.paquete.accuracy !== null && Number.isFinite(input.paquete.accuracy)
        ? input.paquete.accuracy
        : null

    // Geocerca con las coords de la PWA. Fuera → rechazo determinista (el
    // trabajador se acerca y vuelve a fotografiar el QR).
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
        radioM: Number(fila.punto_radio_m ?? 150),
        precisionM: precision,
      })
      if (!geo.ok) {
        return {
          tipo: "fuera_de_rango",
          distanciaM,
          radioM: Number(fila.punto_radio_m ?? 150),
          punto: fila.punto_nombre,
        }
      }
    }

    // Anomalías: bloquea solo lo inequívoco (velocidad imposible); el resto
    // viaja como bandera en el registro.
    const previo = await client.query(
      `SELECT lat, lng, registrado_at
         FROM reloj_registros
        WHERE user_id = $1::uuid AND lat IS NOT NULL AND lng IS NOT NULL
        ORDER BY registrado_at DESC
        LIMIT 1`,
      [fila.user_id]
    )
    const previoFila = (previo.rows[0] ?? null) as
      | { lat: number | string; lng: number | string; registrado_at: Date | string }
      | null
    const paisPrevio = await client.query(
      `SELECT ip_pais FROM reloj_registros
        WHERE user_id = $1::uuid AND ip_pais IS NOT NULL
        ORDER BY registrado_at DESC
        LIMIT 1`,
      [fila.user_id]
    )
    const huellaEnrolada =
      typeof padron.dispositivo_huella === "string" ? padron.dispositivo_huella : null
    const huellaActual =
      huellaNormalizada === null ? null : hashHuella(huellaNormalizada)
    const anomalias = evaluarAnomalias({
      accuracyM: precision,
      altitudeM: input.paquete.altitude,
      ip: input.ip,
      ipPaisPrevia:
        typeof (paisPrevio.rows[0] as { ip_pais?: unknown } | undefined)?.ip_pais === "string"
          ? String((paisPrevio.rows[0] as { ip_pais: string }).ip_pais)
          : null,
      gps: { lat: input.paquete.lat, lng: input.paquete.lng },
      previo:
        previoFila === null
          ? null
          : {
              lat: Number(previoFila.lat),
              lng: Number(previoFila.lng),
              registradoAt: new Date(previoFila.registrado_at).toISOString(),
            },
      huellaDistinta:
        huellaEnrolada !== null &&
        huellaActual !== null &&
        huellaEnrolada !== huellaActual,
      ahora,
    })
    if (anomalias.bloquea) {
      await registrarIntentoBloqueado({
        tenantId,
        userId: fila.user_id,
        phone: fila.phone,
        puntoId: fila.punto_acceso_id,
        enlaceId: fila.id,
        motivo: "velocidad_imposible",
        senales: { motivos: anomalias.motivos },
      })
      return { tipo: "bloqueado", motivos: anomalias.motivos }
    }

    // Reglas de la casa: un registro por teléfono por código + 60 s.
    const repetido = await client.query(
      `SELECT 1 FROM reloj_registros WHERE token = $1 AND phone = $2 LIMIT 1`,
      [fila.qr_token, fila.phone]
    )
    if (repetido.rows.length > 0) return { tipo: "ya_registrado" }
    const ultimo = await client.query(
      `SELECT EXTRACT(EPOCH FROM (now() - max(registrado_at))) AS segundos
         FROM reloj_registros WHERE phone = $1`,
      [fila.phone]
    )
    const segundos = (ultimo.rows[0] as { segundos?: string | null } | undefined)?.segundos
    if (
      segundos !== null &&
      segundos !== undefined &&
      Number(segundos) * 1000 < RELOJ_INTERVALO_MIN_MS
    ) {
      return { tipo: "muy_pronto" }
    }

    const ipDistancia =
      input.ip !== null
        ? distanciaMetros(input.paquete.lat, input.paquete.lng, input.ip.lat, input.ip.lng)
        : null

    const insertado = await insertarRegistroConCadena(client, {
      puntoId: fila.punto_acceso_id,
      metodo: "qr",
      nivel: "blindado",
      token: fila.qr_token,
      qrEmitidoAt: fila.qr_emitido_at,
      userId: fila.user_id,
      phone: fila.phone,
      pushName: null,
      username: null,
      lat: input.paquete.lat,
      lng: input.paquete.lng,
      precisionM: precision,
      altitudM: input.paquete.altitude,
      distanciaM,
      radioAplicadoM: Number(fila.punto_radio_m ?? 150),
      messageId: null,
      motivoManual: null,
      registradoPor: null,
      enlaceId: fila.id,
      dispositivoVerificado: true,
      ipPais: input.ip?.pais ?? null,
      ipLat: input.ip?.lat ?? null,
      ipLng: input.ip?.lng ?? null,
      ipDistanciaM: ipDistancia,
      anomalias: anomalias.motivos,
      selfieSha256: selfieSha,
      firmaDispositivo: input.firma.slice(0, 2000),
    })

    // Selfie: fila apéndice (REVOKE UPDATE/DELETE) con ruta, sha y bytes.
    // El binario se escribe tras el COMMIT (el hash queda aunque falle).
    const ruta = `storage/reloj-selfies/${tenantId}/${insertado.id}.jpg`
    await client.query(
      `INSERT INTO reloj_selfies (registro_id, ruta, sha256, bytes)
       VALUES ($1::uuid, $2, $3, $4)`,
      [insertado.id, ruta, selfieSha, input.selfie.bytes.length]
    )

    // Enlace confirmado: transición única (carrera → reversa total).
    const confirmado = await client.query(
      `UPDATE reloj_enlaces SET estado = 'confirmado'
        WHERE id = $1::uuid AND estado = 'abierto'
        RETURNING id`,
      [fila.id]
    )
    if (confirmado.rows.length === 0) {
      throw new AppError(409, "enlace_ya_confirmado", "El enlace ya fue usado.")
    }

    return {
      tipo: "registrado",
      folio: folioCorto(insertado.id),
      registradoAt: insertado.registradoAt,
      puntoNombre: fila.punto_nombre,
      dispositivoNuevo,
      userId: fila.user_id,
      phone: fila.phone,
      registroId: insertado.id,
      selfieRuta: ruta,
      tenantId,
    }
  }).then(async (resultado) => {
    if (resultado.tipo === "registrado") {
      await guardarSelfieEnDisco(resultado.selfieRuta, input.selfie.bytes).catch(
        (error: unknown) => logReloj("reloj.selfie_binario_fallido", error)
      )
      notificarRelojCambiado()
      void enviarConfirmacionWhatsApp(resultado)
    }
    return resultado
  })
}

/* ------------------------- utilidades internas ----------------------------- */

async function guardarSelfieEnDisco(
  rutaRelativa: string,
  bytes: Buffer
): Promise<void> {
  const { writeFile, mkdir } = await import("node:fs/promises")
  const path = await import("node:path")
  const destino = path.join(process.cwd(), rutaRelativa)
  await mkdir(path.dirname(destino), { recursive: true })
  await writeFile(destino, bytes)
}

/** Cambio en la bitácora: realtime kind `reloj_checador` (tras el COMMIT). */
function notificarRelojCambiado(): void {
  import("@/server/realtime/bus")
    .then(({ publishRealtimeDetached }) =>
      publishRealtimeDetached({ kind: "reloj_checador" })
    )
    .catch(() => undefined)
}

function logReloj(evento: string, error: unknown): void {
  console.error(
    JSON.stringify({
      ts: new Date().toISOString(),
      event: evento,
      error: error instanceof Error ? error.message : String(error),
    })
  )
}

/* ------------------------- intentos rechazados ----------------------------- */

const globalForAlertas = globalThis as typeof globalThis & {
  __relojAlertaThrottle?: Map<string, number>
}

const THROTTLE_ALERTA_MS = 600_000

/**
 * Fila apéndice-solo de un intento BLOQUEADO + campana `reloj_alerta` a los
 * propietarios con throttle de 10 min por trabajador+motivo (best-effort:
 * un fallo no rompe la respuesta al trabajador).
 */
async function registrarIntentoBloqueado(input: {
  tenantId: string
  userId: string
  phone: string
  puntoId: string
  enlaceId: string
  motivo: string
  senales: Record<string, unknown>
}): Promise<void> {
  await runWithTenant(input.tenantId, async () => {
    await pool.query(
      `INSERT INTO reloj_intentos
         (user_id, phone, punto_acceso_id, enlace_id, motivo, senales)
       VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5, $6::jsonb)`,
      [input.userId, input.phone, input.puntoId, input.enlaceId, input.motivo, input.senales]
    )
  }).catch((error: unknown) => logReloj("reloj.intento_fallido", error))
  void crearAlertaRelojThrottled({
    tenantId: input.tenantId,
    userId: input.userId,
    phone: input.phone,
    motivo: input.motivo,
    detalle:
      input.motivo === "velocidad_imposible"
        ? "Se bloqueó un intento de registro: la distancia entre sus registros es imposible de recorrer en el tiempo transcurrido."
        : "Se bloqueó un intento de registro con un dispositivo no autorizado para este trabajador.",
  })
}

/** Campana a los propietarios con throttle de 10 min por trabajador+motivo. */
async function crearAlertaRelojThrottled(input: {
  tenantId: string
  userId: string
  phone: string
  motivo: string
  detalle: string
}): Promise<void> {
  const clave = `${input.userId}:${input.motivo}`
  const mapa = (globalForAlertas.__relojAlertaThrottle ??= new Map())
  const ahora = Date.now()
  const previa = mapa.get(clave) ?? 0
  if (ahora - previa < THROTTLE_ALERTA_MS) return
  mapa.set(clave, ahora)
  await crearAlertaReloj(input).catch((error: unknown) =>
    logReloj("reloj.alerta_fallida", error)
  )
}

/* --------------------------- WhatsApp al trabajador ------------------------ */

const WHATSAPP_KIND_RELOJ_CONFIRMACION = "reloj_confirmacion"

/**
 * Confirmación al trabajador por la cola (kind `reloj_confirmacion`, sin
 * link al panel): el dispatcher la entrega con el aviso CANCELAR y respeta
 * la baja. Best-effort: un fallo no afecta el registro ya confirmado.
 */
async function enviarConfirmacionWhatsApp(
  resultado: Extract<ResultadoConfirmacion, { tipo: "registrado" }>
): Promise<void> {
  const { enqueueWhatsAppForPhone } = await import("@/server/whatsapp/service")
  const { horaCdmx } = await import("@/lib/reloj-checador")
  await enqueueWhatsAppForPhone({
    userId: resultado.userId,
    phone: resultado.phone,
    kind: WHATSAPP_KIND_RELOJ_CONFIRMACION,
    title: "Registro de acceso confirmado",
    body: `Tu registro blindado en ${resultado.puntoNombre} quedó confirmado a las ${horaCdmx(resultado.registradoAt)} (folio ${resultado.folio}).`,
    attachment: null,
  })
}
