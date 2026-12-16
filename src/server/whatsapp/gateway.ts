import { Boom } from "@hapi/boom"
import { rm, stat } from "node:fs/promises"
import QRCode from "qrcode"
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  isJidBroadcast,
  isJidGroup,
  isJidNewsletter,
  makeCacheableSignalKeyStore,
  useMultiFileAuthState,
  type WAMessage,
} from "@whiskeysockets/baileys"

import {
  MESSAGE_STORE_MAX,
  STALE_MESSAGE_MS,
  SUPPORTED_MEDIA_TYPES,
  MAX_ATTACHMENT_BYTES,
  cleanReplyText,
  defaultMediaFileName,
  downloadIncomingMedia,
  extractCaption,
  extractLocationInfo,
  extractMediaInfo,
  extractText,
  log,
  logInfo,
  logger,
} from "./message-utils"
import {
  allowInbound,
  courtesyAllowed,
  createWhatsAppSession,
  jidForPhone,
  maskNumber,
  phoneFromJid,
  sendTextToJid,
  withClientComposing,
  sendImageToJid,
  type WhatsAppImagenSaliente,
  type WhatsAppSession,
  type WhatsAppStatus,
} from "./session"
import { LEGACY_TENANT_ID } from "@/server/tenant/identity"
import { findTenantById, listActiveTenants, runWithTenant } from "@/server/tenant/context"
import { whatsappAgentNumber } from "./config"
import {
  isAgentSender,
  ownAccountMismatch,
  routeBusinessUserTurn,
  shouldStartPairingSocket,
} from "./tenant-routing"
import { createPairingLink, sealPairingLinks, type PairingLink } from "./pairing-link"
import { parseRespuestaLealtad } from "@/lib/lealtad"
import { parseConsultaRecompensas } from "@/lib/recompensas"
import { parseSolicitudAfiliacion } from "@/lib/recompensas-afiliacion"
import {
  conAvisoOptOutEnPrimera,
  esSolicitudDeBaja,
  textoBajaConfirmada,
} from "@/lib/whatsapp-opt-out"
import {
  QR_LECTURAS_RATE_MAX,
  QR_LECTURAS_RATE_WINDOW_MS,
  esCadenaDelGenerador,
  nombreVisible,
  pareceSolicitudDeQr,
  TEXTO_QR_NO_LEIDO,
  textoLecturaQr,
} from "@/lib/lector-qr"
import {
  parseUbicacion,
  TEXTO_UBICACION_ERROR_REGISTRO,
  TEXTO_UBICACION_ILEGIBLE,
  textoConfirmacionUbicacion,
  textoTurnoUbicacion,
} from "@/lib/wa-ubicacion"
import {
  clasificarContenidoQr,
  nombreVisibleReloj,
  RELOJ_ENLACE_TTL_MS,
  RELOJ_NOMBRE_SIN_RESERVA,
  RELOJ_PENDIENTE_MS,
  RELOJ_PENDIENTES_MAX,
  RELOJ_UBICACION_VIGENCIA_MS,
  TEXTO_ERROR_REGISTRO,
  TEXTO_MUY_PRONTO,
  TEXTO_NO_EN_PADRON,
  TEXTO_PUNTO_INACTIVO,
  TEXTO_PUNTO_SIN_COORDENADAS,
  TEXTO_QR_AJENO,
  TEXTO_TOKEN_AGOTADO,
  TEXTO_TOKEN_VENCIDO,
  TEXTO_UBICACION_REQUERIDA,
  TEXTO_YA_REGISTRADO,
  textoEnfriamiento,
  textoEnlaceReloj,
  textoFueraDeRango,
  textoPistaRegistro,
  textoRegistroQr,
  textoSinPuntoCercano,
  textoUbicacionEstatica,
  type ModoValidacion,
} from "@/lib/reloj-checador"
import type { ResultadoRegistroUbicacion } from "@/server/reloj-checador/repository"

/*
 * Gateway WhatsApp POR TENANT (§4.5 2A del plan): registro `Map<tenantId,
 * Session>` en globalThis, ciclo de vida del socket (arranque, QR, código de
 * emparejamiento, reconexión y reset) y enrutado del entrante por sesión.
 *
 * El LEGADO conserva su carpeta (`storage/whatsapp-session`), su número del
 * env y TODO su comportamiento; los negocios (2B) arrancan por número
 * declarado en `tenants.whatsapp_number` con SU carpeta y un enrutado de
 * solo cobros (intercepción de solicitud de link para usuarios del tenant,
 * flujo de pagadores para el resto, silencio en lugar de cortesía).
 */

const RECONNECT_BASE_MS = 3_000
const RECONNECT_MAX_MS = 60_000
/** Espera del primer QR tras arrancar el socket (QR y código de emparejamiento). */
const QR_WAIT_MS = 20_000

type SessionRegistry = Map<string, WhatsAppSession>

const globalForWhatsApp = globalThis as typeof globalThis & {
  __umeWhatsappSessions?: SessionRegistry
}

function sessions(): SessionRegistry {
  const existing = globalForWhatsApp.__umeWhatsappSessions
  if (existing) return existing
  const created: SessionRegistry = new Map()
  globalForWhatsApp.__umeWhatsappSessions = created
  return created
}

/** Sesión viva del tenant (null = sin sesión arrancada). */
export function sessionForTenant(tenantId: string): WhatsAppSession | null {
  return sessions().get(tenantId) ?? null
}

/** Sesión viva del LEGADO (el único socket de 2A). */
export function legacySession(): WhatsAppSession | null {
  return sessionForTenant(LEGACY_TENANT_ID)
}

/**
 * Número declarado del tenant para la UI y el arranque: el LEGADO usa el del
 * env (sembrado en tenants.whatsapp_number al arrancar); un negocio usa el
 * que declaró en el asistente (systemPool, cache 30 s).
 */
async function declaredAgentNumber(tenantId: string): Promise<string | null> {
  if (tenantId === LEGACY_TENANT_ID) return null // resuelto por env en el arranque
  const tenant = await findTenantById(tenantId).catch(() => null)
  return tenant?.whatsappNumber ?? null
}

/**
 * Crea y registra la sesión del tenant si aún no existe (idempotente).
 * No abre el socket: eso lo hace `ensureWhatsAppSocket`.
 */
export function ensureSessionRegistered(tenantId: string, kind: "legacy" | "business"): WhatsAppSession {
  const registry = sessions()
  const existing = registry.get(tenantId)
  if (existing) return existing
  const created = createWhatsAppSession({
    tenantId,
    kind,
    agentNumber: null,
  })
  registry.set(tenantId, created)
  return created
}

// ---------------------------------------------------------------------------
// Ciclo de vida del socket de UNA sesión
// ---------------------------------------------------------------------------

/** Crea el socket Baileys de la sesión (una sola vez); no reconecta solo. */
async function ensureWhatsAppSocket(session: WhatsAppSession): Promise<void> {
  if (session.socket || session.status === "revoked") return
  if (session.restarting) return
  session.restarting = true

  try {
    // `useMultiFileAuthState` es una utilidad de Baileys (no un hook de
    // React): el nombre coincide y el linter de hooks marca falso positivo.
    // eslint-disable-next-line react-hooks/rules-of-hooks
    const { state: auth, saveCreds } = await useMultiFileAuthState(session.authFolder)
    // Versión del protocolo UNA vez por proceso y compartida entre sesiones:
    // sin ella un GitHub colgado retrasaría el arranque hasta el timeout.
    const { version } = await fetchLatestBaileysVersion({
      signal: AbortSignal.timeout(10_000),
    })

    const socket = makeWASocket({
      version,
      logger,
      auth: {
        creds: auth.creds,
        keys: makeCacheableSignalKeyStore(auth.keys, logger),
      },
      browser: Browsers.macOS("Chrome"),
      // El teléfono del agente sigue recibiendo sus notificaciones propias.
      markOnlineOnConnect: false,
      // El bot no necesita historial: arranque rápido y menos tráfico.
      syncFullHistory: false,
      shouldIgnoreJid: (jid: string) =>
        isJidBroadcast(jid) || isJidNewsletter(jid),
      msgRetryCounterCache: session.msgRetryCounterCache,
      getMessage: async (key) => {
        return session.messageStore.get(`${key.remoteJid}:${key.id}`)
      },
    })

    // Las credenciales en disco mandan: `registered` distingue una sesión de
    // vinculación en curso (sin teléfono que la haya confirmado) de una viva.
    session.registered = auth.creds.registered
    session.socket = socket
    session.status = "connecting"
    if (!session.startedAt) session.startedAt = new Date().toISOString()

    socket.ev.on("creds.update", (creds) => {
      session.registered = creds.registered === true
      return saveCreds()
    })

    socket.ev.on("connection.update", (update) => {
      void handleConnectionUpdate(session, socket, update).catch((error: unknown) =>
        log("connection_update", error)
      )
    })

    socket.ev.on("messages.upsert", (event) => {
      if (event.type !== "notify") return
      for (const message of event.messages) {
        // Tenancy (§4.2, caso explícito): el entrante corre SIEMPRE bajo el
        // tenant de SU sesión — sus lecturas/escrituras pasan RLS.
        void runWithTenant(session.tenantId, () =>
          handleIncomingMessage(session, message)
        ).catch((error: unknown) => log("incoming", error))
      }
    })

    logInfo("whatsapp.socket_created", {
      tenant: session.tenantId,
      kind: session.kind,
      registered: auth.creds.registered,
    })
  } catch (error) {
    // Creación fallida (auth corrupta, disco, red): registrar, marcar estado
    // y reagendar en vez de propagar — el servidor nunca depende del gateway.
    session.socket = null
    session.status = "close"
    session.lastDisconnectReason = error instanceof Error ? error.message : String(error)
    session.lastDisconnectAt = new Date().toISOString()
    log("socket_create", error)
    scheduleReconnect(session)
  } finally {
    session.restarting = false
  }
}

async function handleConnectionUpdate(
  session: WhatsAppSession,
  socket: NonNullable<WhatsAppSession["socket"]>,
  update: {
    connection?: string
    qr?: string
    lastDisconnect?: { error?: unknown }
  }
): Promise<void> {
  // Solo manda el socket del que la sesión es dueña: `socket.end()` emite
  // síncronamente un `close`, y un socket ya soltado (descarte, cambio de
  // número) no debe agendar una reconexión huérfana sobre su carpeta.
  if (session.socket !== socket) return

  if (update.qr) {
    session.qr = update.qr
    logInfo("whatsapp.qr_issued", { tenant: session.tenantId })
  }

  if (update.connection === "open") {
    // Guardia de identidad: en un negocio la cuenta recién vinculada debe
    // ser el número declarado (el QR no verifica quién escanea).
    const ownJid = session.socket?.user?.id ?? null
    const linkedDigits = ownJid
      ? await phoneFromJid(session, ownJid).catch(() => null)
      : null
    // La sesión pudo soltarse del socket mientras se resolvía la cuenta.
    if (session.socket !== socket) return
    if (
      ownAccountMismatch({
        kind: session.kind,
        declared: session.agentNumber,
        linked: linkedDigits,
      })
    ) {
      logInfo("whatsapp.account_mismatch", {
        tenant: session.tenantId,
        declared: maskNumber(session.agentNumber ?? ""),
        linked: maskNumber(linkedDigits ?? ""),
      })
      await discardSession(session, "account_mismatch", null)
      return
    }
    session.qr = null
    session.status = "open"
    session.pairedAt = session.pairedAt ?? new Date().toISOString()
    session.reconnectDelayMs = RECONNECT_BASE_MS
    logInfo("whatsapp.connected", { tenant: session.tenantId })
    await markTenantWhatsappLinked(session.tenantId)
    sealPairingLinks(session.tenantId, "linked")
    return
  }

  if (update.connection === "close") {
    session.socket = null
    const boom = update.lastDisconnect?.error as Boom | undefined
    const statusCode = boom?.output?.statusCode ?? null
    session.lastDisconnectCode = statusCode
    session.lastDisconnectAt = new Date().toISOString()
    session.lastDisconnectReason = boom?.output?.payload?.message ?? null
    // DIAGNÓSTICO TEMPORAL (recompensas deploy 2026-12-05): bucle de cierre
    // sin motivo visible tras el reload — quitar tras la causa raíz.
    logInfo("whatsapp.close_diag", {
      tenant: session.tenantId,
      status_code: statusCode,
      reason: session.lastDisconnectReason,
    })

    if (statusCode === DisconnectReason.loggedOut) {
      session.qr = null
      if (session.kind === "business" && !session.registered) {
        // La sesión NUNCA llegó a vincularse: no hay vínculo que revocar. Caso
        // real (esmeralda, 2026-12-02): un código de emparejamiento que el
        // teléfono no confirmó deja `pairingCode`/`me` en creds.json y el
        // siguiente reconnect recibe 401. Se descarta la carpeta y se vuelve
        // a «sin vincular» para que el QR arranque limpio (sin «revocada»).
        await discardSession(session, "pairing_abandoned", statusCode)
        return
      }
      // Desvinculado desde el teléfono: no reconecta en bucle; el propietario
      // re-vincula desde el módulo (borrando la sesión vieja).
      session.status = "revoked"
      logInfo("whatsapp.revoked", { tenant: session.tenantId, status_code: statusCode })
      await markTenantWhatsappSeen(session.tenantId)
      sealPairingLinks(session.tenantId, "revoked")
      return
    }

    session.status = "close"
    await markTenantWhatsappSeen(session.tenantId)
    scheduleReconnect(session)
    return
  }
}

/**
 * Descarta la sesión de un NEGOCIO (solo negocios: la carpeta del legado
 * jamás se borra por aquí): cierra el socket, borra la carpeta de
 * credenciales y la deja en «sin vincular». La usan el vínculo de una cuenta
 * ajena al número declarado y el abandono de una vinculación en curso.
 */
async function discardSession(
  session: WhatsAppSession,
  reason: "account_mismatch" | "pairing_abandoned",
  statusCode: number | null
): Promise<void> {
  if (session.kind !== "business") return
  if (session.reconnectTimer) {
    clearTimeout(session.reconnectTimer)
    session.reconnectTimer = null
  }
  const socket = session.socket
  // Se suelta el socket ANTES de cerrarlo: el `close` que emite `end()`
  // llega de un socket que la sesión ya no es dueña y el handler lo ignora.
  session.socket = null
  try {
    await socket?.end(undefined)
  } catch {
    // El socket ya estaba caído.
  }
  session.qr = null
  session.pairedAt = null
  session.registered = false
  session.lastDisconnectCode = statusCode
  session.lastDisconnectAt = new Date().toISOString()
  session.reconnectDelayMs = RECONNECT_BASE_MS
  if (session.authFolder.includes("..")) {
    session.status = "close"
  } else {
    await rm(session.authFolder, { recursive: true, force: true })
    session.status = "disabled"
  }
  sealPairingLinks(session.tenantId, "revoked")
  logInfo("whatsapp.session_discarded", {
    tenant: session.tenantId,
    reason,
    status_code: statusCode,
  })
}

/** Reconexión con backoff (deploy, corte de red, reinicio del servidor). */
function scheduleReconnect(session: WhatsAppSession): void {
  if (session.reconnectTimer) return
  const delay = session.reconnectDelayMs
  session.reconnectDelayMs = Math.min(delay * 2, RECONNECT_MAX_MS)
  const timer = setTimeout(() => {
    session.reconnectTimer = null
    void ensureWhatsAppSocket(session).catch((error: unknown) => {
      log("reconnect", error)
      scheduleReconnect(session)
    })
  }, delay)
  timer.unref?.()
  session.reconnectTimer = timer
}

/** Cierra el socket de la sesión SIN borrar su carpeta (suspensión). */
export async function stopTenantSession(tenantId: string): Promise<void> {
  const session = sessions().get(tenantId)
  if (!session) return
  if (session.reconnectTimer) {
    clearTimeout(session.reconnectTimer)
    session.reconnectTimer = null
  }
  const socket = session.socket
  // Se suelta el socket ANTES de cerrarlo: el `close` que emite `end()` no
  // debe agendar una reconexión huérfana (la sesión sale del registro abajo).
  session.socket = null
  try {
    await socket?.end(undefined)
  } catch {
    // El socket ya estaba caído.
  }
  session.status = "disabled"
  sessions().delete(tenantId)
}

// Marcas de sesión en `tenants` (2B las consume para el estado del módulo):
// best-effort y detached — jamás rompen el flujo del socket.

async function markTenantWhatsappLinked(tenantId: string): Promise<void> {
  if (tenantId === LEGACY_TENANT_ID) return
  try {
    const { systemPool } = await import("@/server/db")
    await systemPool.query(
      `UPDATE tenants SET whatsapp_linked_at = now(), whatsapp_last_seen_at = now(), updated_at = now()
        WHERE id = $1 AND kind = 'business'`,
      [tenantId]
    )
  } catch (error) {
    log("tenant_link_mark", error)
  }
}

async function markTenantWhatsappSeen(tenantId: string): Promise<void> {
  if (tenantId === LEGACY_TENANT_ID) return
  try {
    const { systemPool } = await import("@/server/db")
    await systemPool.query(
      `UPDATE tenants SET whatsapp_last_seen_at = now(), updated_at = now()
        WHERE id = $1 AND kind = 'business'`,
      [tenantId]
    )
  } catch (error) {
    log("tenant_seen_mark", error)
  }
}

// ---------------------------------------------------------------------------
// Enrutado del entrante POR sesión
// ---------------------------------------------------------------------------

/** Respuesta silenciosa: turno manejado sin responder (tope de ráfagas). */
const SILENT_CLIENT_REPLY = {
  text: "",
  buyerUserId: null,
  cliente: null,
  silent: true,
}

const SILENT_CLIENT_RESULT = (inboundText: string, mediaMime: string | null) => ({
  reply: SILENT_CLIENT_REPLY,
  inboundText,
  mediaMime,
})

/**
 * Turno de orden de pago manejado SIN responder (tope de ráfagas o aviso
 * ya gastado): la rama se apropia del mensaje y responde silencio.
 */
const SILENT_PAYMENT_ORDER_RESULT = (inboundText: string, mediaMime: string | null) => ({
  text: "",
  orderId: null,
  inboundText,
  mediaMime,
})

/**
 * Rama de ÓRDENES DE PAGO (números que no son usuarios ni clientes): el
 * pagador externo de links paga aquí con el código de concepto de su link
 * corto y manda el comprobante por el mismo chat. Null = el turno no apunta
 * a ninguna orden de pago → silencio (el contacto ya quedó registrado).
 */
async function handlePaymentOrderIncomingMessage(
  session: WhatsAppSession,
  input: { jid: string; phone: string; m: WAMessage }
): Promise<
  (import("@/server/links-pago/whatsapp").PaymentOrderTurnResult) | null
> {
  const { maybeHandlePaymentOrderReceipt, maybeHandlePaymentOrderText } =
    await import("@/server/links-pago/whatsapp")

  const text = extractText(input.m.message)
  const caption = extractCaption(input.m.message)
  const mediaInfo = extractMediaInfo(input.m.message)
  const messageText = (text || caption).trim()

  // Solo texto (el link wa.me llega con la SOLICITUD prellenada del monto;
  // el código puede venir pegado o reenviado a mano).
  if (!mediaInfo) {
    if (messageText.length === 0) return null
    if (!allowInbound(session, input.phone)) {
      // Apropiarse el turno en silencio (como la pata de medios y la rama de
      // clientes): devolver null dejaría el mensaje fuera de la bitácora para
      // un pagador con orden pendiente.
      return SILENT_PAYMENT_ORDER_RESULT(messageText, null)
    }
    return withClientComposing(session, input.jid, () =>
      maybeHandlePaymentOrderText({
        phone: input.phone,
        text: messageText,
        payerName: input.m.pushName,
      })
    )
  }

  // Tipos fuera del catálogo (video, audio, stickers…): aviso de cortesía.
  if (!SUPPORTED_MEDIA_TYPES.includes(mediaInfo.mimeType)) {
    if (!courtesyAllowed(session, input.phone)) {
      return SILENT_PAYMENT_ORDER_RESULT(messageText, mediaInfo.mimeType)
    }
    return {
      text: "Por ahora solo puedo recibir la FOTO o el PDF del comprobante de pago.",
      orderId: null,
      inboundText: messageText,
      mediaMime: mediaInfo.mimeType,
    }
  }

  if (!allowInbound(session, input.phone)) {
    return SILENT_PAYMENT_ORDER_RESULT(messageText, mediaInfo.mimeType)
  }

  return withClientComposing(session, input.jid, async () => {
    const socket = session.socket
    if (!socket) return null
    let bytes: Buffer
    try {
      bytes = await downloadIncomingMedia(input.m, socket)
    } catch (error) {
      log("media_download", error)
      return {
        text: "No pude leer el archivo que enviaste (pudo expirar o pesar demasiado). Inténtalo de nuevo.",
        orderId: null,
        inboundText: messageText,
        mediaMime: mediaInfo.mimeType,
      }
    }
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_ATTACHMENT_BYTES) {
      return {
        text: `El archivo supera el límite de ${Math.round(MAX_ATTACHMENT_BYTES / (1024 * 1024))} MB. Envía un comprobante más ligero.`,
        orderId: null,
        inboundText: messageText,
        mediaMime: mediaInfo.mimeType,
      }
    }
    return maybeHandlePaymentOrderReceipt({
      phone: input.phone,
      text: messageText,
      payerName: input.m.pushName,
      media: {
        mimeType: mediaInfo.mimeType,
        fileName: mediaInfo.fileName,
        bytes,
      },
    })
  })
}

/**
 * Rama de CLIENTES FlujoTV SOLO DEL LEGADO (números sin cuenta de usuario):
 * renuevan por aquí con su teléfono como identidad — `/renovar` entrega
 * concepto + importe + datos bancarios del distribuidor y el comprobante
 * entra como archivo sin mensaje. Null = el teléfono no tiene licencias.
 */
async function handleClientIncomingMessage(
  session: WhatsAppSession,
  input: { jid: string; phone: string; m: WAMessage }
): Promise<{
  reply: import("@/server/asistente/renovacion-cliente").ClientWhatsappReply
  inboundText: string
  mediaMime: string | null
} | null> {
  const {
    CLIENT_CONCEPT_GUIDE_TEXT,
    CLIENT_RENEWAL_GUIDE_TEXT,
    findClientsByWhatsAppPhone,
    handleClientRenovarCommand,
    isClientConceptCodeText,
    maybeHandleClientRenewalReceipt,
    parseClientRenovarCommand,
  } = await import("@/server/asistente/renovacion-cliente")

  const clients = await findClientsByWhatsAppPhone(input.phone).catch(
    () => []
  )
  if (clients.length === 0) return null

  const text = extractText(input.m.message)
  const caption = extractCaption(input.m.message)
  const mediaInfo = extractMediaInfo(input.m.message)
  const messageText = (text || caption).trim()

  // QR FIJO de cobro (pago libre): su solicitud —o un ARCHIVO enviado por un
  // teléfono con una solicitud vigente— va a la rama de pagos: un cliente
  // del distribuidor también puede comprar algo con su QR, y aquí lo
  // atendería la guía de renovación. Null = este cliente no está en ese caso
  // y la rama de clientes sigue.
  const { claimsQrPaymentTurn, hasOpenQrRequest } = await import(
    "@/server/links-pago/qr-fijo"
  )
  if (claimsQrPaymentTurn(messageText)) return null
  if (mediaInfo && (await hasOpenQrRequest(input.phone).catch(() => false))) {
    return null
  }

  // /renovar [usuario]: comando del cliente (fuera de SLASH_COMMANDS a
  // propósito; los distribuidores conservan /tv3<usuario>).
  const renovar = parseClientRenovarCommand(messageText)
  if (renovar) {
    if (!allowInbound(session, input.phone)) {
      return SILENT_CLIENT_RESULT(messageText, null)
    }
    const reply = await withClientComposing(session, input.jid, () =>
      handleClientRenovarCommand({ phone: input.phone, arg: renovar.arg })
    )
    if (reply === null) {
      // El comando no resolvió licencias (p. ej. la re-lectura interna falló):
      // guía fija con cortesía, nunca «no registrado» para un cliente conocido.
      if (!courtesyAllowed(session, input.phone)) {
        return SILENT_CLIENT_RESULT(messageText, null)
      }
      return {
        reply: {
          text: CLIENT_RENEWAL_GUIDE_TEXT,
          buyerUserId: null,
          cliente: null,
        },
        inboundText: messageText,
        mediaMime: null,
      }
    }
    return { reply, inboundText: messageText, mediaMime: null }
  }

  if (mediaInfo) {
    // Tipos fuera del catálogo (video, audio, stickers…): aviso de cortesía.
    if (!SUPPORTED_MEDIA_TYPES.includes(mediaInfo.mimeType)) {
      if (!courtesyAllowed(session, input.phone)) {
        return SILENT_CLIENT_RESULT(messageText, mediaInfo.mimeType)
      }
      return {
        reply: {
          text: "Por ahora solo puedo recibir la FOTO o el PDF del comprobante de tu transferencia. Para renovar, envía /renovar.",
          buyerUserId: null,
          cliente: null,
        },
        inboundText: messageText,
        mediaMime: mediaInfo.mimeType,
      }
    }
    if (!allowInbound(session, input.phone)) {
      return SILENT_CLIENT_RESULT(messageText, mediaInfo.mimeType)
    }
    const reply = await withClientComposing(session, input.jid, async () => {
      const socket = session.socket
      if (!socket) return null
      let bytes: Buffer
      try {
        bytes = await downloadIncomingMedia(input.m, socket)
      } catch (error) {
        log("media_download", error)
        return {
          text: "No pude leer el archivo que enviaste (pudo expirar o pesar demasiado). Inténtalo de nuevo.",
          buyerUserId: null,
          cliente: null,
        }
      }
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_ATTACHMENT_BYTES) {
        return {
          text: `El archivo supera el límite de ${Math.round(MAX_ATTACHMENT_BYTES / (1024 * 1024))} MB. Envía un comprobante más ligero.`,
          buyerUserId: null,
          cliente: null,
        }
      }
      return maybeHandleClientRenewalReceipt({
        phone: input.phone,
        message: messageText,
        media: {
          mimeType: mediaInfo.mimeType,
          fileName: mediaInfo.fileName,
          bytes,
        },
      })
    })
    if (reply === null) {
      // Cliente CON licencias cuyo adjunto no es un envío de renovación:
      // guía fija del flujo (con cortesía), nunca la cortesía de «no
      // registrado» que le diría algo falso sobre su número.
      if (!courtesyAllowed(session, input.phone)) {
        return SILENT_CLIENT_RESULT(messageText, mediaInfo.mimeType)
      }
      return {
        reply: {
          text: CLIENT_RENEWAL_GUIDE_TEXT,
          buyerUserId: null,
          cliente: null,
        },
        inboundText: messageText,
        mediaMime: mediaInfo.mimeType,
      }
    }
    return { reply, inboundText: messageText, mediaMime: mediaInfo.mimeType }
  }

  // Texto con forma de código de 4 caracteres: guía del paso 3.
  if (messageText.length > 0 && isClientConceptCodeText(messageText)) {
    if (!allowInbound(session, input.phone)) {
      return SILENT_CLIENT_RESULT(messageText, null)
    }
    return {
      reply: {
        text: CLIENT_CONCEPT_GUIDE_TEXT,
        buyerUserId: null,
        cliente: null,
      },
      inboundText: messageText,
      mediaMime: null,
    }
  }

  // Resto de mensajes del cliente: guía fija del flujo, limitada a 1/24 h
  // (la misma cortesía que raciona los avisos del canal).
  if (!courtesyAllowed(session, input.phone)) {
    return SILENT_CLIENT_RESULT(messageText, null)
  }
  return {
    reply: {
      text: CLIENT_RENEWAL_GUIDE_TEXT,
      buyerUserId: null,
      cliente: null,
    },
    inboundText: messageText,
    mediaMime: null,
  }
}

/**
 * BAJA por WhatsApp (opt-out con la palabra CANCELAR): en el cuello ÚNICO,
 * justo después de la guarda de agentes — cubre los cuatro caminos
 * (legacy/negocio × usuario/pagador). Solo TEXTO con la frase cerrada. El
 * teléfono deja de recibir los envíos encolados de este negocio; los envíos
 * directos siguen siendo respuesta a lo que él mismo pida. Un CANCELAR del
 * comprador con un canje de cupón pendiente NO da de baja: esa palabra
 * aborta el canje (maybeHandleCouponRedemption) y el turno sigue su curso.
 */
async function handleOptOut(
  session: WhatsAppSession,
  input: { jid: string; phone: string; text: string }
): Promise<void> {
  const [
    { findUserByWhatsAppPhone, logWhatsAppMessageDetached, registerWhatsAppOptOut },
    { hasPendingCouponPrompt },
  ] = await Promise.all([
    import("./service"),
    import("@/server/asistente/cupon"),
  ])
  const user = await findUserByWhatsAppPhone(input.phone)
  if (user && (await hasPendingCouponPrompt(user.id))) return

  const result = await registerWhatsAppOptOut(input.phone)
  const tenant = await findTenantById(session.tenantId).catch(() => null)
  logInfo("whatsapp.opt_out", {
    tenant: session.tenantId,
    phone: maskNumber(input.phone),
    nueva: result.created,
  })
  logWhatsAppMessageDetached({
    direction: "in",
    userId: user?.id ?? null,
    phone: input.phone,
    text: input.text,
    meta: { jid: input.jid, rama: "baja_cancelar", tenant: session.tenantId },
  })
  // La baja siempre se registra; la confirmación de una baja repetida cede
  // al mismo tope de ráfagas del resto de las respuestas.
  if (!result.created && !allowInbound(session, input.phone)) return
  const respuesta = textoBajaConfirmada({
    negocio: tenant?.name ?? null,
    yaEstaba: !result.created,
  })
  await sendTextToJid(session, input.jid, respuesta, {
    sinAvisoOptOut: true,
  }).catch((error: unknown) => log("opt_out_reply_send", error))
  logWhatsAppMessageDetached({
    direction: "out",
    userId: user?.id ?? null,
    phone: input.phone,
    text: respuesta,
    meta: { jid: input.jid, source: "opt_out", tenant: session.tenantId },
  })
}

/* -------------------------------------------------------------------------- */
/*                    LECTOR DE QR DEL GENERADOR POR WHATSAPP                 */
/* -------------------------------------------------------------------------- */

/**
 * Bucket propio de lecturas QR (en memoria, por sesión+teléfono): acota el
 * CPU del decodificador a `QR_LECTURAS_RATE_MAX` fotos por minuto. Vive en
 * globalThis para no multiplicarse con el hot reload de desarrollo.
 */
const globalForQrReads = globalThis as typeof globalThis & {
  __umeWhatsappQrBuckets?: Map<string, { count: number; resetAt: number }>
}

function allowQrRead(tenantId: string, phone: string): boolean {
  const buckets =
    globalForQrReads.__umeWhatsappQrBuckets ??
    (globalForQrReads.__umeWhatsappQrBuckets = new Map())
  const now = Date.now()
  if (buckets.size > 1000) {
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(key)
    }
  }
  const key = `${tenantId}:${phone}`
  const bucket = buckets.get(key)
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + QR_LECTURAS_RATE_WINDOW_MS })
    return true
  }
  bucket.count += 1
  return bucket.count <= QR_LECTURAS_RATE_MAX
}

/**
 * Interceptor del LECTOR DE QR (solo USUARIOS REGISTRADOS, sesiones legado
 * y negocio): una foto enviada al chat se intenta decodificar de forma
 * determinista (jsQR+sharp, SIN visión/LLM) antes de cualquier gate del
 * asistente o del silencio de negocio. Si el contenido cumple el contrato
 * del generador se registra la lectura (BD; si falla, igual se responde),
 * se contesta la línea acordada SIN aviso CANCELAR (excepción explícita) y
 * el turno termina aquí. Si no es un QR del generador:
 *  - el texto/caption pide explícitamente un QR (frase cerrada) → guía
 *    `TEXTO_QR_NO_LEIDO` con el aviso de baja normal y termina el turno;
 *  - cualquier otro caso → `false`: el flujo actual sigue intacto (los bytes
 *    ya descargados quedan cacheados por el llamador).
 */
async function maybeHandleQrPhoto(input: {
  session: WhatsAppSession
  jid: string
  phone: string
  user: { id: string; username: string }
  m: WAMessage
  text: string
  caption: string
  mediaInfo: { mimeType: string; fileName: string | null } | null
  descargar: () => Promise<Buffer>
  permitirEntrante: () => boolean
}): Promise<boolean> {
  const {
    session,
    jid,
    phone,
    user,
    m,
    text,
    caption,
    mediaInfo,
    descargar,
    permitirEntrante,
  } = input
  if (!mediaInfo || !mediaInfo.mimeType.toLowerCase().startsWith("image/")) {
    return false
  }
  if (!session.socket) return false

  const messageText = (text || caption).trim()
  const pideQr = pareceSolicitudDeQr(messageText)

  // El tope general de 20/min sigue aplicando (una sola vez por turno vía
  // el llamador: si luego sigue el flujo normal, no se cuenta dos veces).
  if (!permitirEntrante()) return true
  if (!allowQrRead(session.tenantId, phone)) {
    logInfo("whatsapp.qr_rate_limited", {
      tenant: session.tenantId,
      phone: maskNumber(phone),
    })
    return true
  }

  let bytes: Buffer | null = null
  let motivoSinBytes: "descarga" | "vacio" | "tamano" | null = null
  try {
    bytes = await descargar()
  } catch {
    bytes = null
    motivoSinBytes = "descarga"
  }
  if (
    bytes !== null &&
    (bytes.byteLength === 0 || bytes.byteLength > MAX_ATTACHMENT_BYTES)
  ) {
    motivoSinBytes = bytes.byteLength === 0 ? "vacio" : "tamano"
    bytes = null
  }

  let contenido: string | null = null
  if (bytes !== null) {
    try {
      const { leerQrDeImagen } = await import(
        "@/server/generador-qr/leer-qr"
      )
      contenido = await leerQrDeImagen(bytes, mediaInfo.mimeType)
    } catch (error) {
      log("qr_decode", error)
      contenido = null
    }
  }

  // Diagnóstico para próximos reportes «mandé un QR y no lo leyó»: deja
  // constancia de si falló la descarga, si no hubo QR o si el contenido no
  // cumplió ningún contrato (sin registrar el contenido ajeno en claro).
  // La clasificación por LONGITUD separa los contratos: 12 base62 = reloj
  // checador, 8 con mayúscula y minúscula = generador; el CHECK de
  // `qr_lecturas.codigo` sigue siendo de 8 y nunca guarda tokens de 12.
  const clasificacion = clasificarContenidoQr(contenido)
  if (contenido === null || clasificacion === "ajeno") {
    logInfo("whatsapp.qr_no_leido", {
      tenant: session.tenantId,
      phone: maskNumber(phone),
      media: mediaInfo.mimeType,
      bytes: bytes === null ? null : bytes.byteLength,
      pideQr,
      motivo:
        motivoSinBytes ??
        (contenido === null ? "sin_qr" : "contenido_invalido"),
      largoContenido: contenido === null ? null : contenido.length,
    })
  }

  const { logWhatsAppMessageDetached } = await import("./service")

  if (clasificacion === "reloj" && contenido !== null) {
    return await manejarQrReloj({
      session,
      jid,
      phone,
      user,
      m,
      messageText,
      mediaMime: mediaInfo.mimeType,
      token: contenido,
    })
  }

  if (contenido !== null && esCadenaDelGenerador(contenido)) {
    const pushNameCrudo =
      typeof m.pushName === "string" ? m.pushName.trim() : ""
    const {
      nombreDePerfil,
      registrarLecturaQr,
    } = await import("@/server/generador-qr/repository")
    const nombrePerfil =
      pushNameCrudo.length === 0
        ? await nombreDePerfil(user.id).catch(() => null)
        : null
    const nombre = nombreVisible({
      pushName: pushNameCrudo,
      nombrePerfil,
    })
    const respuesta = textoLecturaQr({
      nombre,
      telefono: phone,
      codigo: contenido,
    })

    let registrada = true
    try {
      await registrarLecturaQr({
        userId: user.id,
        phone,
        pushName: nombre,
        codigo: contenido,
      })
    } catch (error) {
      registrada = false
      // La lectura se responde igual: la BD caída nunca deja silencio.
      logInfo("whatsapp.qr_registro_fallido", {
        tenant: session.tenantId,
        phone: maskNumber(phone),
        error: error instanceof Error ? error.message : String(error),
      })
    }

    logWhatsAppMessageDetached({
      direction: "in",
      userId: user.id,
      phone,
      text: messageText || `[archivo: ${mediaInfo.mimeType}]`,
      meta: {
        jid,
        rama: "lector_qr",
        tenant: session.tenantId,
        media: mediaInfo.mimeType,
      },
    })
    await sendTextToJid(session, jid, respuesta, {
      sinAvisoOptOut: true,
    }).catch((error: unknown) => log("qr_reply_send", error))
    logWhatsAppMessageDetached({
      direction: "out",
      userId: user.id,
      phone,
      text: respuesta,
      meta: { jid, source: "lector_qr", tenant: session.tenantId },
    })
    logInfo("whatsapp.qr_leido", {
      tenant: session.tenantId,
      phone: maskNumber(phone),
      codigo: contenido,
      registrada,
    })
    return true
  }

  if (!pideQr) return false

  // Pidió un QR y no se pudo leer (o no cumplió el contrato): guía con el
  // aviso de baja NORMAL del canal (sendTextToJid lo añade por omisión).
  logWhatsAppMessageDetached({
    direction: "in",
    userId: user.id,
    phone,
    text: messageText || `[archivo: ${mediaInfo.mimeType}]`,
    meta: {
      jid,
      rama: "lector_qr_no_leido",
      tenant: session.tenantId,
      media: mediaInfo.mimeType,
    },
  })
  await sendTextToJid(session, jid, TEXTO_QR_NO_LEIDO).catch(
    (error: unknown) => log("qr_guide_send", error)
  )
  logWhatsAppMessageDetached({
    direction: "out",
    userId: user.id,
    phone,
    text: TEXTO_QR_NO_LEIDO,
    meta: { jid, source: "lector_qr_guia", tenant: session.tenantId },
  })
  return true
}

/* -------------------------------------------------------------------------- */
/*              RELOJ CHECADOR: registro de acceso por QR (usuarios)          */
/* -------------------------------------------------------------------------- */

/**
 * Pendientes «foto del QR enviada, falta la ubicación en vivo» EN MEMORIA:
 * un pendiente por teléfono (`tenantId:phone`), TTL RELOJ_PENDIENTE_MS y
 * tope de RELOJ_PENDIENTES_MAX claves con evicción del más viejo. El
 * pendiente se pierde con `pm2 reload`: degradación honesta — la ubicación
 * queda guardada en `wa_ubicaciones`, así que la siguiente foto del QR
 * registra sin volver a pedirla.
 */
interface PendienteRelojQr {
  token: string
  /** Modo del punto al crear el pendiente (los pendientes nacen en doble). */
  modo: ModoValidacion
  createdAt: number
}

const globalForRelojPendientes = globalThis as typeof globalThis & {
  __relojPendientesQr?: Map<string, PendienteRelojQr>
}

function pendientesReloj(): Map<string, PendienteRelojQr> {
  return (globalForRelojPendientes.__relojPendientesQr ??= new Map())
}

function clavePendienteReloj(tenantId: string, phone: string): string {
  return `${tenantId}:${phone}`
}

/** Guarda o renueva el pendiente del teléfono (uno por teléfono). */
function guardarPendienteReloj(
  tenantId: string,
  phone: string,
  token: string,
  modo: ModoValidacion
): void {
  const mapa = pendientesReloj()
  const ahora = Date.now()
  for (const [clave, pendiente] of mapa) {
    if (ahora - pendiente.createdAt > RELOJ_PENDIENTE_MS) mapa.delete(clave)
  }
  while (mapa.size >= RELOJ_PENDIENTES_MAX) {
    const masVieja = mapa.keys().next().value
    if (masVieja === undefined) break
    mapa.delete(masVieja)
  }
  mapa.set(clavePendienteReloj(tenantId, phone), { token, modo, createdAt: ahora })
}

/** Lee el pendiente VIGENTE sin consumirlo (null si no hay o ya venció). */
function verPendienteReloj(
  tenantId: string,
  phone: string
): PendienteRelojQr | null {
  const mapa = pendientesReloj()
  const clave = clavePendienteReloj(tenantId, phone)
  const pendiente = mapa.get(clave)
  if (!pendiente) return null
  if (Date.now() - pendiente.createdAt > RELOJ_PENDIENTE_MS) {
    mapa.delete(clave)
    return null
  }
  return pendiente
}

function limpiarPendienteReloj(tenantId: string, phone: string): void {
  pendientesReloj().delete(clavePendienteReloj(tenantId, phone))
}

/** Nombre visible del trabajador: pushName → perfil de la cuenta → reserva. */
async function nombreTrabajadorReloj(
  user: { id: string },
  m: WAMessage
): Promise<string> {
  const pushNameCrudo = typeof m.pushName === "string" ? m.pushName.trim() : ""
  let nombre = nombreVisibleReloj({ pushName: pushNameCrudo })
  if (pushNameCrudo.length === 0) {
    const { nombreDePerfil } = await import("@/server/generador-qr/repository")
    const perfil = await nombreDePerfil(user.id).catch(() => null)
    nombre = nombreVisibleReloj({ pushName: pushNameCrudo, nombrePerfil: perfil })
  }
  return nombre
}

/** Texto y etiqueta de log para CADA resultado de los registros del reloj. */
function respuestaDeResultadoQr(
  resultado: ResultadoRegistroUbicacion,
  nombre: string
): { texto: string; etiqueta: string; distancia: number | null } {
  switch (resultado.tipo) {
    case "registrado":
      return {
        texto: textoRegistroQr({
          nombre,
          punto: resultado.punto,
          fechaIso: resultado.registradoAt,
          folio: resultado.folio,
          distanciaM: resultado.distanciaM,
        }),
        etiqueta: "registrado",
        distancia: resultado.distanciaM,
      }
    case "fuera_de_rango":
      return {
        texto: textoFueraDeRango(
          resultado.distanciaM,
          resultado.punto,
          resultado.radioM
        ),
        etiqueta: "fuera_de_rango",
        distancia: resultado.distanciaM,
      }
    case "ubicacion_requerida":
      return {
        texto: TEXTO_UBICACION_REQUERIDA,
        etiqueta: "ubicacion_requerida",
        distancia: null,
      }
    case "sin_punto":
      return {
        texto: textoSinPuntoCercano(resultado.cercano),
        etiqueta: "sin_punto",
        distancia: resultado.cercano?.distanciaM ?? null,
      }
    case "enfriamiento":
      return {
        texto: textoEnfriamiento(resultado.minutos, resultado.punto),
        etiqueta: "enfriamiento",
        distancia: null,
      }
    case "ya_registrado":
      return { texto: TEXTO_YA_REGISTRADO, etiqueta: "ya_registrado", distancia: null }
    case "vencido":
      return { texto: TEXTO_TOKEN_VENCIDO, etiqueta: "vencido", distancia: null }
    case "agotado":
      return { texto: TEXTO_TOKEN_AGOTADO, etiqueta: "agotado", distancia: null }
    case "muy_pronto":
      return { texto: TEXTO_MUY_PRONTO, etiqueta: "muy_pronto", distancia: null }
    case "invalido":
      return {
        texto:
          resultado.motivo === "punto_inactivo"
            ? TEXTO_PUNTO_INACTIVO
            : resultado.motivo === "punto_sin_coordenadas"
              ? TEXTO_PUNTO_SIN_COORDENADAS
              : TEXTO_QR_AJENO,
        etiqueta: `invalido:${resultado.motivo}`,
        distancia: null,
      }
  }
}

/** Envía la respuesta del reloj con bitácora in/out y log de resultado. */
async function responderRegistroReloj(input: {
  session: WhatsAppSession
  jid: string
  phone: string
  userId: string
  textoEntrante: string
  respuesta: string
  resultadoLog: string
  distanciaLog: number | null
  ramaEntrante: string
  metodo: "qr" | "ubicacion"
  /**
   * Versión REDACTADA de la respuesta para la bitácora (`wa_message_log`):
   * el enlace efímero del modo blindado va como `<enlace>` — el crudo solo
   * vive en el mensaje de WhatsApp, jamás en logs ni BD.
   */
  respuestaLog?: string
}): Promise<void> {
  const { session, jid, phone, userId } = input
  const aLog = input.respuestaLog ?? input.respuesta
  const { logWhatsAppMessageDetached } = await import("./service")
  logWhatsAppMessageDetached({
    direction: "in",
    userId,
    phone,
    text: input.textoEntrante,
    meta: {
      jid,
      rama: input.ramaEntrante,
      tenant: session.tenantId,
    },
  })
  await sendTextToJid(session, jid, input.respuesta, {
    sinAvisoOptOut: true,
  }).catch((error: unknown) => log("reloj_qr_reply_send", error))
  logWhatsAppMessageDetached({
    direction: "out",
    userId,
    phone,
    text: aLog,
    meta: {
      jid,
      source: "reloj_checador",
      tenant: session.tenantId,
    },
  })
  logInfo("whatsapp.reloj_registro", {
    tenant: session.tenantId,
    phone: maskNumber(phone),
    metodo: input.metodo,
    resultado: input.resultadoLog,
    ...(input.distanciaLog !== null ? { distancia_m: input.distanciaLog } : {}),
  })
}

/**
 * Completa el registro pendiente del trabajador con la UBICACIÓN EN VIVO
 * que acaba de llegar (sin repetir la foto): corre `registrarPorQr` con las
 * coordenadas del mensaje y responde el resultado determinista.
 */
async function completarRegistroReloj(input: {
  session: WhatsAppSession
  jid: string
  phone: string
  user: { id: string; username: string }
  m: WAMessage
  token: string
  ubicacion: { lat: number; lng: number; precisionM: number | null }
  textoTurno: string
}): Promise<void> {
  const { session, phone, user, m } = input
  const nombre = await nombreTrabajadorReloj(user, m)
  let respuesta: string
  let resultadoLog: string
  let distanciaLog: number | null = null
  try {
    const { registrarPorQr } = await import("@/server/reloj-checador/repository")
    const resultado = await registrarPorQr({
      token: input.token,
      phone,
      userId: user.id,
      lat: input.ubicacion.lat,
      lng: input.ubicacion.lng,
      precisionM: input.ubicacion.precisionM,
      pushName: nombre === RELOJ_NOMBRE_SIN_RESERVA ? null : nombre,
      username: user.username,
      messageId: m.key?.id ?? null,
    })
    ;({ texto: respuesta, etiqueta: resultadoLog, distancia: distanciaLog } =
      respuestaDeResultadoQr(resultado, nombre))
  } catch (error) {
    // Fallo de infraestructura: aviso honesto, jamás afirmar que quedó.
    logInfo("whatsapp.reloj_registro_fallido", {
      tenant: session.tenantId,
      phone: maskNumber(phone),
      metodo: "qr",
      error: error instanceof Error ? error.message : String(error),
    })
    respuesta = TEXTO_ERROR_REGISTRO
    resultadoLog = "error"
  }
  await responderRegistroReloj({
    session,
    jid: input.jid,
    phone,
    userId: user.id,
    textoEntrante: input.textoTurno,
    respuesta,
    resultadoLog,
    distanciaLog,
    ramaEntrante: "reloj_ubicacion",
    metodo: "qr",
  })
}

/**
 * Rama del RELOJ CHECADOR dentro del lector de QR: el contenido decodificado
 * es un token opaco de 12 caracteres y el servidor prevalida el token y
 * registra según el MODO del punto. DOBLE: exige la UBICACIÓN EN VIVO
 * vigente del teléfono y valida la geocerca del punto — sin ubicación
 * fresca deja un pendiente y completa el registro al recibirla (sin repetir
 * la foto). SIMPLE: registra con la foto sola; la ubicación viva fresca del
 * teléfono se guarda como evidencia y NUNCA rechaza. Respuesta
 * determinista SIN aviso CANCELAR. Los logs nunca llevan el token ni
 * coordenadas. Cualquier fallo de BD se avisa honesto y consume el turno.
 */
async function manejarQrReloj(input: {
  session: WhatsAppSession
  jid: string
  phone: string
  user: { id: string; username: string }
  m: WAMessage
  messageText: string
  mediaMime: string
  token: string
}): Promise<boolean> {
  const { session, jid, phone, user, m, messageText, mediaMime, token } = input
  const nombre = await nombreTrabajadorReloj(user, m)

  let respuesta: string
  let resultadoLog: string
  let distanciaLog: number | null = null
  /** Respuesta REDACTADA para la bitácora (el enlace va como `<enlace>`). */
  let respuestaLog: string | undefined
  try {
    const { prevalidarToken, registrarPorQr } = await import(
      "@/server/reloj-checador/repository"
    )
    // Sin pedir ubicación por un QR que ya no sirve (vencido, agotado,
    // punto inactivo/sin coordenadas en doble, ya registrado o muy pronto).
    const pre = await prevalidarToken(token, phone)
    if (pre.tipo !== "ok") {
      switch (pre.tipo) {
        case "vencido":
          respuesta = TEXTO_TOKEN_VENCIDO
          resultadoLog = "vencido"
          break
        case "agotado":
          respuesta = TEXTO_TOKEN_AGOTADO
          resultadoLog = "agotado"
          break
        case "ya_registrado":
          respuesta = TEXTO_YA_REGISTRADO
          resultadoLog = "ya_registrado"
          break
        case "muy_pronto":
          respuesta = TEXTO_MUY_PRONTO
          resultadoLog = "muy_pronto"
          break
        case "invalido":
          respuesta =
            pre.motivo === "punto_inactivo"
              ? TEXTO_PUNTO_INACTIVO
              : pre.motivo === "punto_sin_coordenadas"
                ? TEXTO_PUNTO_SIN_COORDENADAS
                : TEXTO_QR_AJENO
          resultadoLog = `invalido:${pre.motivo}`
          break
      }
    } else if (pre.punto.modo === "blindado") {
      // TERCER FACTOR (plan reloj-checador-tercer-factor-blindado): la foto
      // del QR ya no registra — entrega el ENLACE efímero de un solo uso y
      // el registro se completa en la PWA. Sin pendiente en memoria y sin
      // ubicación en vivo de WhatsApp (el GPS del navegador la sustituye).
      const { emitirEnlace } = await import("@/server/reloj-checador/enlaces")
      const emision = await emitirEnlace({
        token,
        userId: user.id,
        phone,
        pushName: nombre === RELOJ_NOMBRE_SIN_RESERVA ? null : nombre,
        username: user.username,
      })
      if (emision.tipo === "emitido") {
        respuesta = textoEnlaceReloj({
          punto: emision.enlace.puntoNombre,
          url: emision.enlace.url,
          segundos: Math.round(RELOJ_ENLACE_TTL_MS / 1000),
        })
        resultadoLog = emision.enlace.reutilizado
          ? "enlace_reutilizado"
          : "enlace_emitido"
        // La bitácora lleva el enlace REDACTADO: `<enlace>` (el crudo solo
        // vive en el mensaje; jamás en wa_message_log ni logs).
        respuestaLog = respuesta.replace(emision.enlace.url, "<enlace>")
        logInfo("whatsapp.reloj_enlace_emitido", {
          tenant: session.tenantId,
          phone: maskNumber(phone),
          punto: emision.enlace.puntoNombre,
          reutilizado: emision.enlace.reutilizado,
        })
      } else if (emision.tipo === "fuera_padron") {
        respuesta = TEXTO_NO_EN_PADRON
        resultadoLog = "fuera_padron"
      } else {
        ;({ texto: respuesta, etiqueta: resultadoLog } = respuestaDeResultadoQr(
          emision.tipo === "vencido"
            ? { tipo: "vencido" }
            : emision.tipo === "agotado"
              ? { tipo: "agotado" }
              : emision.tipo === "ya_registrado"
                ? { tipo: "ya_registrado" }
                : emision.tipo === "muy_pronto"
                  ? { tipo: "muy_pronto" }
                  : { tipo: "invalido", motivo: "desconocido" },
          nombre
        ))
      }
    } else {
      // Ubicación EN VIVO vigente (≤ RELOJ_UBICACION_VIGENCIA_MS): en doble
      // es el factor de sesión; en simple es EVIDENCIA opcional.
      const { ubicacionVivaReciente } = await import("./ubicaciones")
      const viva = await ubicacionVivaReciente(
        user.id,
        RELOJ_UBICACION_VIGENCIA_MS
      )
      if (pre.punto.modo === "doble" && !viva) {
        guardarPendienteReloj(session.tenantId, phone, token, pre.punto.modo)
        respuesta = TEXTO_UBICACION_REQUERIDA
        resultadoLog = "ubicacion_requerida"
      } else {
        const resultado = await registrarPorQr({
          token,
          phone,
          userId: user.id,
          lat: viva?.lat ?? null,
          lng: viva?.lng ?? null,
          precisionM: viva?.precisionM ?? null,
          pushName: nombre === RELOJ_NOMBRE_SIN_RESERVA ? null : nombre,
          username: user.username,
          messageId: m.key?.id ?? null,
        })
        ;({ texto: respuesta, etiqueta: resultadoLog, distancia: distanciaLog } =
          respuestaDeResultadoQr(resultado, nombre))
      }
    }
  } catch (error) {
    // Fallo de infraestructura: aviso honesto, jamás afirmar que quedó.
    logInfo("whatsapp.reloj_registro_fallido", {
      tenant: session.tenantId,
      phone: maskNumber(phone),
      metodo: "qr",
      error: error instanceof Error ? error.message : String(error),
    })
    respuesta = TEXTO_ERROR_REGISTRO
    resultadoLog = "error"
  }

  await responderRegistroReloj({
    session,
    jid,
    phone,
    userId: user.id,
    textoEntrante: messageText || `[archivo: ${mediaMime}]`,
    respuesta,
    respuestaLog,
    resultadoLog,
    distanciaLog,
    ramaEntrante: "reloj_qr",
    metodo: "qr",
  })
  return true
}

/* -------------------------------------------------------------------------- */
/*                 UBICACIÓN ENVIADA POR WhatsApp (usuarios)                  */
/* -------------------------------------------------------------------------- */

/**
 * Interceptor de UBICACIÓN (solo USUARIOS REGISTRADOS, sesiones legado y de
 * negocio): una ubicación fija o en tiempo real se registra en
 * `wa_ubicaciones` y se confirma con un texto fijo del servidor (sin LLM);
 * el turno queda persistido en la conversación del asistente. Las
 * actualizaciones posteriores de una ubicación en vivo solo actualizan la
 * fila viva: sin respuesta, sin turno de conversación ni bitácora.
 *
 * Doble factor del reloj checador: si el teléfono tiene un pendiente «foto
 * del QR enviada», una ubicación EN VIVO completa el registro (sin repetir
 * la foto) y una ESTÁTICA responde la guía — el pendiente sigue vivo. Sin
 * pendiente, una ubicación suelta solo guarda evidencia: ya NO crea
 * asistencia (pista del reloj si el tenant lo usa).
 */
async function handleLocationMessage(input: {
  session: WhatsAppSession
  jid: string
  phone: string
  user: { id: string; username: string }
  m: WAMessage
  info: {
    tipo: "locationMessage" | "liveLocationMessage"
    campos: Record<string, unknown>
  }
}): Promise<void> {
  const { session, jid, phone, user, m, info } = input

  // Tope general de ráfagas por teléfono (20/min): consumir el turno en
  // silencio (no caer a la cortesía de «solo texto»).
  if (!allowInbound(session, phone)) return

  const ubicacion = parseUbicacion({ mensaje: info.tipo, ...info.campos })
  if (!ubicacion) {
    logInfo("whatsapp.ubicacion_ilegible", {
      tenant: session.tenantId,
      phone: maskNumber(phone),
      tipo: info.tipo,
    })
    if (!courtesyAllowed(session, phone)) return
    await sendTextToJid(session, jid, TEXTO_UBICACION_ILEGIBLE).catch(
      (error: unknown) => log("ubicacion_ilegible_send", error)
    )
    return
  }

  /*
   * Factor de sesión por ubicación en vivo: leer la fila viva ANTES de
   * registrar (este mismo mensaje la actualizaría y ya no se distinguiría
   * un inicio de sesión de una actualización en curso).
   */
  let iniciaSesionUbicacion = false
  if (ubicacion.enVivo) {
    const { ubicacionVivaReciente } = await import("./ubicaciones")
    const vivaPrevia = await ubicacionVivaReciente(
      user.id,
      RELOJ_UBICACION_VIGENCIA_MS
    )
    iniciaSesionUbicacion = vivaPrevia === null
  }

  const { registrarUbicacion } = await import("./ubicaciones")
  let registro: { id: string; insertada: boolean; duplicada: boolean }
  try {
    registro = await registrarUbicacion({
      userId: user.id,
      phone,
      pushName: m.pushName,
      messageId: m.key?.id ?? null,
      ubicacion,
    })
  } catch (error) {
    // Jamás afirmar que quedó registrada si la BD falló.
    logInfo("whatsapp.ubicacion_registro_fallido", {
      tenant: session.tenantId,
      phone: maskNumber(phone),
      tipo: info.tipo,
      error: error instanceof Error ? error.message : String(error),
    })
    if (!courtesyAllowed(session, phone)) return
    await sendTextToJid(session, jid, TEXTO_UBICACION_ERROR_REGISTRO).catch(
      (errorEnvio: unknown) => log("ubicacion_error_send", errorEnvio)
    )
    return
  }

  logInfo("whatsapp.ubicacion_registrada", {
    tenant: session.tenantId,
    phone: maskNumber(phone),
    tipo: info.tipo,
    insertada: registro.insertada,
    duplicada: registro.duplicada,
  })

  /*
   * RELOJ CHECADOR — doble factor: ¿espera la UBICACIÓN este teléfono?
   * La foto del QR llegó y falta el factor de sesión. Antes de los retornos
   * de redelivery/actualización en vivo, porque ESTA ubicación es la que
   * completa (o rechaza) el registro pendiente.
   */
  const pendienteReloj = verPendienteReloj(session.tenantId, phone)
  if (pendienteReloj) {
    const textoTurno = textoTurnoUbicacion(ubicacion, new Date().toISOString())
    if (ubicacion.enVivo) {
      // Ubicación en vivo: completa el registro con esta misma foto.
      limpiarPendienteReloj(session.tenantId, phone)
      await completarRegistroReloj({
        session,
        jid,
        phone,
        user: { id: user.id, username: user.username },
        m,
        token: pendienteReloj.token,
        ubicacion: {
          lat: ubicacion.lat,
          lng: ubicacion.lng,
          precisionM: ubicacion.precisionM,
        },
        textoTurno,
      })
      return
    }
    // Ubicación estática (pin elegido en el mapa): no cuenta como prueba;
    // el pendiente SIGUE vivo para la siguiente ubicación en tiempo real.
    await responderRegistroReloj({
      session,
      jid,
      phone,
      userId: user.id,
      textoEntrante: textoTurno,
      respuesta: textoUbicacionEstatica(pendienteReloj.modo),
      resultadoLog: "ubicacion_estatica",
      distanciaLog: null,
      ramaEntrante: "reloj_ubicacion",
      metodo: "qr",
    })
    return
  }

  // Redelivery de una ubicación fija ya registrada: no se vuelve a confirmar.
  if (registro.duplicada) return

  const primeraVezEnVivo = ubicacion.enVivo && registro.insertada
  // Actualización en vivo posterior: solo el UPDATE de la fila; sin
  // respuesta, sin turno de conversación y sin entrada en wa_message_log.
  if (ubicacion.enVivo && !primeraVezEnVivo) return

  /*
   * RELOJ CHECADOR — UBICACIÓN SOLA (factor simple): al INICIO de una sesión
   * de ubicación en vivo, si el tenant tiene puntos SIMPLE activos, el
   * servidor registra en el punto más cercano dentro de su radio (1 vez por
   * sesión y 1 vez cada 2 h por punto) y responde el resultado
   * determinista, consumiendo el turno sin la confirmación genérica. Si no
   * hay punto cerca se lo dice (con el más cercano como referencia); jamás
   * silencio al inicio de una sesión con puntos simples activos.
   */
  if (ubicacion.enVivo && iniciaSesionUbicacion) {
    let resumen: { total: number; simple: number } | null = null
    try {
      const { resumenPuntosActivos } = await import(
        "@/server/reloj-checador/repository"
      )
      resumen = await resumenPuntosActivos()
    } catch (error) {
      log("ubicacion_reloj_resumen", error)
    }
    if (resumen && resumen.simple >= 1) {
      let respuesta: string
      let resultadoLog: string
      let distanciaLog: number | null = null
      try {
        const { registrarPorUbicacion } = await import(
          "@/server/reloj-checador/repository"
        )
        const nombre = await nombreTrabajadorReloj(user, m)
        const resultado = await registrarPorUbicacion({
          phone,
          userId: user.id,
          lat: ubicacion.lat,
          lng: ubicacion.lng,
          precisionM: ubicacion.precisionM,
          pushName: nombre === RELOJ_NOMBRE_SIN_RESERVA ? null : nombre,
          username: user.username,
          messageId: m.key?.id ?? null,
        })
        ;({ texto: respuesta, etiqueta: resultadoLog, distancia: distanciaLog } =
          respuestaDeResultadoQr(resultado, nombre))
      } catch (error) {
        // Fallo de infraestructura: aviso honesto, jamás afirmar que quedó.
        logInfo("whatsapp.reloj_registro_fallido", {
          tenant: session.tenantId,
          phone: maskNumber(phone),
          metodo: "ubicacion",
          error: error instanceof Error ? error.message : String(error),
        })
        respuesta = TEXTO_ERROR_REGISTRO
        resultadoLog = "error"
      }
      await responderRegistroReloj({
        session,
        jid,
        phone,
        userId: user.id,
        textoEntrante: textoTurnoUbicacion(ubicacion, new Date().toISOString()),
        respuesta,
        resultadoLog,
        distanciaLog,
        ramaEntrante: "reloj_ubicacion",
        metodo: "ubicacion",
      })
      return
    }
  }

  const fechaIso = new Date().toISOString()
  const textoTurno = textoTurnoUbicacion(ubicacion, fechaIso)
  const respuesta = textoConfirmacionUbicacion(ubicacion, fechaIso, {
    primeraVezEnVivo,
  })

  /*
   * Pista del reloj checador para una ubicación SUELTA (estática): ya no
   * crea asistencia — solo si el tenant usa el módulo (≥ 1 punto activo),
   * con la guía del modo vigente (simple: QR o ubicación; doble: foto +
   * ubicación en vivo).
   */
  let pistaReloj: string | null = null
  if (!ubicacion.enVivo) {
    try {
      const { resumenPuntosActivos } = await import(
        "@/server/reloj-checador/repository"
      )
      const resumen = await resumenPuntosActivos()
      if (resumen.total >= 1) {
        pistaReloj = textoPistaRegistro(resumen.simple >= 1 ? "simple" : "doble")
      }
    } catch (error) {
      log("ubicacion_pista_reloj", error)
    }
  }

  // El turno queda en la conversación compartida (PWA/WhatsApp) para que el
  // LLM tenga la ubicación de contexto en turnos posteriores.
  try {
    const { appendConversationMessage } = await import(
      "@/server/asistente/conversations"
    )
    await appendConversationMessage({
      userId: user.id,
      role: "user",
      content: textoTurno,
      channel: "whatsapp",
    })
    await appendConversationMessage({
      userId: user.id,
      role: "assistant",
      content: respuesta,
      channel: "whatsapp",
    })
  } catch (error) {
    log("ubicacion_turno_persistir", error)
  }

  const { logWhatsAppMessageDetached } = await import("./service")
  logWhatsAppMessageDetached({
    direction: "in",
    userId: user.id,
    phone,
    text: textoTurno,
    meta: {
      jid,
      rama: "ubicacion",
      tenant: session.tenantId,
      tipo: info.tipo,
    },
  })
  // Respuesta a lo que el usuario pidió: lleva el aviso CANCELAR solo en el
  // primer mensaje (la pista es continuación del mismo envío).
  const textosSalida = conAvisoOptOutEnPrimera(
    [respuesta, ...(pistaReloj ? [pistaReloj] : [])].filter(
      (texto) => texto.length > 0
    )
  )
  for (const texto of textosSalida) {
    await sendTextToJid(session, jid, texto, {
      sinAvisoOptOut: true,
    }).catch((error: unknown) => log("ubicacion_reply_send", error))
    logWhatsAppMessageDetached({
      direction: "out",
      userId: user.id,
      phone,
      text: texto,
      meta: {
        jid,
        source: "ubicacion",
        tenant: session.tenantId,
        tipo: info.tipo,
      },
    })
  }
}

async function handleIncomingMessage(
  session: WhatsAppSession,
  m: WAMessage
): Promise<void> {
  if (!m.key || m.key.fromMe || !m.message) return
  const jid = m.key.remoteJid
  if (!jid) return
  if (isJidGroup(jid) || isJidBroadcast(jid) || isJidNewsletter(jid)) return

  // Guarda el plano para reintentos de descifrado (getMessage), con tope.
  if (m.key.id) {
    if (session.messageStore.size > MESSAGE_STORE_MAX) {
      const firstKey = session.messageStore.keys().next().value
      if (firstKey) session.messageStore.delete(firstKey)
    }
    session.messageStore.set(`${jid}:${m.key.id}`, m.message)
  }

  // Backfill antiguo (colas de días) no se responde.
  const tsSeconds = m.messageTimestamp
    ? typeof m.messageTimestamp === "number"
      ? m.messageTimestamp
      : Number(m.messageTimestamp)
    : 0
  if (tsSeconds > 0 && Date.now() - tsSeconds * 1000 > STALE_MESSAGE_MS) return

  const phone = await phoneFromJid(session, jid)
  if (!phone) {
    log(`incoming_unresolvable_jid ${jid}`)
    return
  }

  // Número AGENTE de cualquier tenant (el propio incluido): jamás es un
  // turno de pagador ni de usuario. Es el ÚNICO cuello por donde entra todo
  // mensaje, así que la guarda cubre todas las ramas — sin ella dos sesiones
  // del panel se hablan entre sí y una respuesta que cita el código de una
  // orden (el menú de la nota) dispara la rama del código en la otra sesión:
  // bucle infinito bot↔bot (2026-12-04, ver isAgentSender).
  if (isAgentSender(phone, [...sessions().values()].map((s) => s.agentNumber))) {
    log(`incoming_agent_ignored phone=${phone}`)
    return
  }

  // BAJA (opt-out con CANCELAR): antes que cualquier otro interceptor.
  const bajaText = extractText(m.message).trim()
  if (!extractMediaInfo(m.message) && esSolicitudDeBaja(bajaText)) {
    await handleOptOut(session, { jid, phone, text: bajaText })
    return
  }

  /*
   * Plan de LEALTAD (respuesta a la invitación o BAJA): cuello ÚNICO tras la
   * guarda de agentes y ANTES de resolver usuario — en el legado un pagador
   * que además es cliente FlujoTV jamás llega a la rama de pagos (la rama de
   * clientes se queda el turno) y un usuario registrado pasa por el agente;
   * solo aquí cubren los cuatro caminos (legacy/negocio × usuario/pagador).
   * Solo TEXTO con forma de respuesta aislada: con medios o texto libre el
   * turno sigue su curso normal (el interceptor jamás secuestra adjuntos ni
   * consultas). El servicio deferred (dígito con nota activa → rama de
   * pagos; sin fila de miembro → turno normal) decide si responde, consume
   * en silencio o deja pasar.
   */
  const loyaltyText = extractText(m.message).trim()
  const loyaltyRespuesta = parseRespuestaLealtad(loyaltyText)
  if (!extractMediaInfo(m.message) && loyaltyRespuesta && allowInbound(session, phone)) {
    const [{ logWhatsAppMessageDetached }, { maybeHandleLoyaltyReply }] =
      await Promise.all([
        import("./service"),
        import("@/server/lealtad/service"),
      ])
    const loyalty = await maybeHandleLoyaltyReply({
      phone,
      text: loyaltyText,
      respuesta: loyaltyRespuesta,
      pushName: m.pushName,
    }).catch((error: unknown) => {
      log("loyalty_reply", error)
      return { handled: false, texts: [] as string[] }
    })
    if (loyalty.handled) {
      logWhatsAppMessageDetached({
        direction: "in",
        userId: null,
        phone,
        text: loyaltyText,
        meta: { jid, rama: "lealtad", tenant: session.tenantId },
      })
      for (const [indice, respuesta] of loyalty.texts.entries()) {
        await sendTextToJid(session, jid, respuesta, {
          sinAvisoOptOut: indice > 0,
        }).catch((error: unknown) => log("loyalty_reply_send", error))
        logWhatsAppMessageDetached({
          direction: "out",
          userId: null,
          phone,
          text: respuesta,
          meta: { jid, source: "loyalty", tenant: session.tenantId },
        })
      }
      return
    }
  }

  /*
   * RECOMPENSAS (consulta de saldo/catálogo): el mismo cuello ÚNICO, después
   * de la respuesta de lealtad. Solo TEXTO con frase cerrada («puntos»,
   * «recompensas», «saldo»…): con medios o texto libre el turno sigue su
   * curso. El servicio falla cerrado — programa apagado o teléfono sin
   * monedero ni fila de lealtad → handled:false, jamás secuestra la frase de
   * un desconocido ni interpreta dígitos del menú de pago.
   */
  const recompensasText = extractText(m.message).trim()
  if (
    !extractMediaInfo(m.message) &&
    parseConsultaRecompensas(recompensasText) &&
    allowInbound(session, phone)
  ) {
    const [{ logWhatsAppMessageDetached }, { maybeHandleRecompensasQuery }] =
      await Promise.all([
        import("./service"),
        import("@/server/recompensas/service"),
      ])
    const recompensas = await maybeHandleRecompensasQuery({
      phone,
      text: recompensasText,
    }).catch((error: unknown) => {
      log("recompensas_query", error)
      return { handled: false, texts: [] as string[] }
    })
    if (recompensas.handled) {
      logWhatsAppMessageDetached({
        direction: "in",
        userId: null,
        phone,
        text: recompensasText,
        meta: { jid, rama: "recompensas", tenant: session.tenantId },
      })
      for (const [indice, respuesta] of recompensas.texts.entries()) {
        await sendTextToJid(session, jid, respuesta, {
          sinAvisoOptOut: indice > 0,
        }).catch((error: unknown) => log("recompensas_query_send", error))
        logWhatsAppMessageDetached({
          direction: "out",
          userId: null,
          phone,
          text: respuesta,
          meta: { jid, source: "recompensas", tenant: session.tenantId },
        })
      }
      return
    }
  }

  /*
   * AFILIACIÓN VOLUNTARIA por QR (`<negocio>.recompensas.club`): el mismo
   * cuello ÚNICO, después de los interceptores de lealtad y recompensas y
   * antes de resolver usuario — cubre los cuatro caminos (legacy/negocio ×
   * usuario/pagador). Solo TEXTO con la frase CERRADA («Hola, quiero
   * unirme al programa de recompensas de …»): con medios o cualquier otro
   * texto el turno sigue su curso (jamás secuestra adjuntos ni la frase de
   * un desconocido que no pidió afiliarse). Corre bajo runWithTenant de la
   * sesión: la fila es del negocio cuyo QR se escaneó.
   */
  const afiliacionText = extractText(m.message).trim()
  const solicitudAfiliacion = parseSolicitudAfiliacion(afiliacionText)
  if (solicitudAfiliacion && !extractMediaInfo(m.message) && allowInbound(session, phone)) {
    const [{ logWhatsAppMessageDetached }, { maybeHandleAfiliacion }] =
      await Promise.all([
        import("./service"),
        import("@/server/lealtad/afiliacion"),
      ])
    const afiliacion = await maybeHandleAfiliacion({
      phone,
      text: solicitudAfiliacion,
      pushName: m.pushName,
    }).catch((error: unknown) => {
      log("afiliacion_qr", error)
      return { handled: false, texts: [] as string[] }
    })
    if (afiliacion.handled) {
      logWhatsAppMessageDetached({
        direction: "in",
        userId: null,
        phone,
        text: solicitudAfiliacion,
        meta: { jid, rama: "afiliacion_qr", tenant: session.tenantId },
      })
      for (const [indice, respuesta] of afiliacion.texts.entries()) {
        await sendTextToJid(session, jid, respuesta, {
          sinAvisoOptOut: indice > 0,
        }).catch((error: unknown) => log("afiliacion_qr_send", error))
        logWhatsAppMessageDetached({
          direction: "out",
          userId: null,
          phone,
          text: respuesta,
          meta: { jid, source: "afiliacion_qr", tenant: session.tenantId },
        })
      }
      return
    }
  }

  const {
    findUserByWhatsAppPhone,
    logWhatsAppMessageDetached,
    registerWhatsAppContactDetached,
  } = await import("./service")
  const user = await findUserByWhatsAppPhone(phone)
  if (!user) {
    registerWhatsAppContactDetached({ phone, pushName: m.pushName })
    if (session.kind === "business") {
      // NEGOCIO (§4.5 2B): solo pagadores. Sin usuario → rama de órdenes de
      // pago; sin orden → SILENCIO (sin cortesía, sin agente).
      const paymentHandled = await handlePaymentOrderIncomingMessage(session, {
        jid,
        phone,
        m,
      }).catch((error: unknown) => {
        log("payment_order_branch", error)
        return null
      })
      if (paymentHandled === null) {
        // Sin orden: silencio (routeBusinessUnknownTurn: es el número del
        // negocio, sin cortesía de «no registrado»). Diagnóstico en log.
        log(`incoming_business_silent phone=${phone} jid=${jid}`)
        return
      }
      logWhatsAppMessageDetached({
        direction: "in",
        userId: null,
        phone,
        text:
          paymentHandled.inboundText ||
          (paymentHandled.mediaMime
            ? `[archivo: ${paymentHandled.mediaMime}]`
            : ""),
        meta: {
          jid,
          rama: "orden_pago",
          order: paymentHandled.orderId,
          tenant: session.tenantId,
          media: paymentHandled.mediaMime,
        },
      })
      const respuestas = conAvisoOptOutEnPrimera([
        paymentHandled.text,
        ...(paymentHandled.additionalTexts ?? []),
      ].filter((texto) => texto.length > 0))
      for (const respuesta of respuestas) {
        await sendTextToJid(session, jid, respuesta, {
          sinAvisoOptOut: true,
        }).catch((error: unknown) => log("payment_order_reply", error))
        logWhatsAppMessageDetached({
          direction: "out",
          userId: null,
          phone,
          text: respuesta,
          meta: {
            jid,
            source: "payment_order",
            order: paymentHandled.orderId,
            tenant: session.tenantId,
          },
        })
      }
      return
    }

    // LEGADO: rama de CLIENTES FlujoTV (no son usuarios del panel; renuevan
    // por aquí con su teléfono como identidad). Null = el teléfono no tiene
    // licencias → sigue a la rama de pagos.
    const clientHandled = await handleClientIncomingMessage(session, {
      jid,
      phone,
      m,
    }).catch((error: unknown) => {
      log("client_branch", error)
      return null
    })
    if (clientHandled !== null) {
      logWhatsAppMessageDetached({
        direction: "in",
        userId: clientHandled.reply.buyerUserId,
        phone,
        text:
          clientHandled.inboundText ||
          (clientHandled.mediaMime
            ? `[archivo: ${clientHandled.mediaMime}]`
            : ""),
        meta: {
          jid,
          rama: "cliente",
          cliente: clientHandled.reply.cliente,
          media: clientHandled.mediaMime,
        },
      })
      if (!clientHandled.reply.silent && clientHandled.reply.text.length > 0) {
        await sendTextToJid(session, jid, clientHandled.reply.text).catch(
          (error: unknown) => log("client_reply", error)
        )
        logWhatsAppMessageDetached({
          direction: "out",
          userId: clientHandled.reply.buyerUserId,
          phone,
          text: clientHandled.reply.text,
          meta: {
            jid,
            source: "client_renewal",
            cliente: clientHandled.reply.cliente,
          },
        })
      }
      return
    }
    // Rama de ÓRDENES DE PAGO: el pagador externo de links (cualquier
    // persona) solicita la orden aquí. Null = el turno no apunta a ninguna
    // orden → silencio (el contacto ya quedó registrado).
    const paymentHandled = await handlePaymentOrderIncomingMessage(session, {
      jid,
      phone,
      m,
    }).catch((error: unknown) => {
      log("payment_order_branch", error)
      return null
    })
    if (paymentHandled !== null) {
      logWhatsAppMessageDetached({
        direction: "in",
        userId: null,
        phone,
        text:
          paymentHandled.inboundText ||
          (paymentHandled.mediaMime
            ? `[archivo: ${paymentHandled.mediaMime}]`
            : ""),
        meta: {
          jid,
          rama: "orden_pago",
          order: paymentHandled.orderId,
          media: paymentHandled.mediaMime,
        },
      })
      // La respuesta puede viajar en VARIOS mensajes (orden de pago: el
      // CÓDIGO solo primero, luego la explicación) — siempre en orden.
      const respuestas = conAvisoOptOutEnPrimera([
        paymentHandled.text,
        ...(paymentHandled.additionalTexts ?? []),
      ].filter((texto) => texto.length > 0))
      for (const respuesta of respuestas) {
        await sendTextToJid(session, jid, respuesta, {
          sinAvisoOptOut: true,
        }).catch((error: unknown) => log("payment_order_reply", error))
        logWhatsAppMessageDetached({
          direction: "out",
          userId: null,
          phone,
          text: respuesta,
          meta: {
            jid,
            source: "payment_order",
            order: paymentHandled.orderId,
          },
        })
      }
      return
    }
    // Diagnóstico: el espejo salió bien pero el chat no matchea — dejar la
    // huella del teléfono resuelto para ver la forma del JID entrante.
    log(`incoming_contact_silent phone=${phone} jid=${jid}`)
    return
  }

  /*
   * UBICACIÓN (usuarios registrados, AMBAS sesiones): un mensaje de
   * ubicación (fija o en tiempo real) se registra y confirma de forma
   * determinista ANTES de cualquier gate del asistente o del silencio de
   * negocio — donde antes caía como «solo texto» o se perdía. Los números no
   * registrados jamás llegan aquí (su bloque if (!user) ya terminó arriba).
   */
  const ubicacionInfo = extractLocationInfo(m.message)
  if (ubicacionInfo) {
    await handleLocationMessage({
      session,
      jid,
      phone,
      user: { id: user.id, username: user.username },
      m,
      info: ubicacionInfo,
    }).catch((error: unknown) => {
      log("ubicacion_branch", error)
    })
    return
  }

  const text = extractText(m.message)
  const caption = extractCaption(m.message)
  const mediaInfo = extractMediaInfo(m.message)

  /*
   * LECTOR DE QR (usuarios registrados, AMBAS sesiones): una foto del QR
   * del Generador se decodifica de forma determinista ANTES de cualquier
   * gate del asistente (funciona sin visión configurada) y ANTES del
   * enrutado/silencio de negocio (hoy todo adjunto de usuario se perdía).
   * Los números NO registrados jamás llegan aquí (sus ramas no se tocan).
   */
  let entrantePermitido: boolean | null = null
  const permitirEntranteUnaVez = (): boolean =>
    (entrantePermitido ??= allowInbound(session, phone))

  // Descarga única del adjunto: el lector QR y el guardado del flujo
  // legado comparten los mismos bytes (sin doble descarga).
  let adjuntoDescargado: { bytes: Buffer } | { error: unknown } | null = null
  const descargarAdjuntoUnaVez = async (): Promise<Buffer> => {
    if (adjuntoDescargado) {
      if ("bytes" in adjuntoDescargado) return adjuntoDescargado.bytes
      throw adjuntoDescargado.error
    }
    const socket = session.socket
    if (!socket) throw new Error("whatsapp_socket_not_ready")
    try {
      const bytes = await downloadIncomingMedia(m, socket)
      adjuntoDescargado = { bytes }
      return bytes
    } catch (error) {
      adjuntoDescargado = { error }
      throw error
    }
  }

  if (mediaInfo) {
    const qrManejado = await maybeHandleQrPhoto({
      session,
      jid,
      phone,
      user: { id: user.id, username: user.username },
      m,
      text,
      caption,
      mediaInfo,
      descargar: descargarAdjuntoUnaVez,
      permitirEntrante: permitirEntranteUnaVez,
    }).catch((error: unknown) => {
      log("qr_photo_branch", error)
      return false
    })
    if (qrManejado) return
  }

  if (session.kind === "business") {
    // NEGOCIO con USUARIO del tenant (§4.5 2B): SOLO la intercepción de
    // «Solicito un link de pago…» (texto). Adjuntos, en silencio: el número
    // del negocio no es un asistente.
    const route = routeBusinessUserTurn({
      hasMedia: mediaInfo !== null,
      hasText: Boolean(text),
    })
    const { maybeHandlePaymentOrderText } = await import(
      "@/server/links-pago/whatsapp"
    )
    if (route === "payment_order_text") {
      const paymentHandled = await maybeHandlePaymentOrderText({
        phone,
        text: text.trim(),
        payerName: m.pushName,
      }).catch((error: unknown) => {
        log("payment_order_user_branch", error)
        return null
      })
      if (paymentHandled !== null) {
        logWhatsAppMessageDetached({
          direction: "in",
          userId: user.id,
          phone,
          text: paymentHandled.inboundText || text,
          meta: {
            jid,
            rama: "usuario_orden_pago",
            order: paymentHandled.orderId,
            tenant: session.tenantId,
          },
        })
        const respuestas = conAvisoOptOutEnPrimera([
          paymentHandled.text,
          ...(paymentHandled.additionalTexts ?? []),
        ].filter((respuesta) => respuesta.length > 0))
        for (const respuesta of respuestas) {
          await sendTextToJid(session, jid, respuesta, {
            sinAvisoOptOut: true,
          }).catch((error: unknown) => log("payment_order_reply", error))
          logWhatsAppMessageDetached({
            direction: "out",
            userId: user.id,
            phone,
            text: respuesta,
            meta: {
              jid,
              source: "payment_order",
              order: paymentHandled.orderId,
              tenant: session.tenantId,
            },
          })
        }
        return
      }
    }
    // Sin intercepción: silencio. El usuario del negocio consulta por la PWA.
    return
  }

  const { assistantAttachmentsConfigured } = await import(
    "@/server/asistente/attachments"
  )
  const { enqueueAgentTurn, runWhatsAppTurn } = await import("./agent")

  // El lector de archivos (visión vía gateway) debe estar configurado en el
  // servidor: sin él el agente sigue siendo solo de texto.
  if (mediaInfo && !assistantAttachmentsConfigured()) {
    if (courtesyAllowed(session, phone)) {
      await sendTextToJid(
        session,
        jid,
        "Por ahora solo puedo leer mensajes de texto. Escríbeme tu consulta."
      ).catch(() => undefined)
    }
    return
  }

  // Sin texto, caption ni archivo no hay consulta que atender.
  if (!text && !caption && !mediaInfo) {
    if (courtesyAllowed(session, phone)) {
      await sendTextToJid(
        session,
        jid,
        "Por ahora solo puedo leer mensajes de texto. Escríbeme tu consulta."
      ).catch(() => undefined)
    }
    return
  }

  // Tipos fuera del catálogo (video, audio, stickers…): aviso una vez al día.
  if (mediaInfo && !SUPPORTED_MEDIA_TYPES.includes(mediaInfo.mimeType)) {
    if (courtesyAllowed(session, phone)) {
      await sendTextToJid(
        session,
        jid,
        "Por ahora solo puedo leer imágenes (fotos) y documentos PDF. Escríbeme tu consulta en texto."
      ).catch(() => undefined)
    }
    return
  }

  if (!permitirEntranteUnaVez()) return

  const socket = session.socket
  if (!socket) return

  /*
   * La SOLICITUD de orden de pago («Solicito un link de pago por $X», el
   * texto prellenado del link) también llega de un USUARIO registrado — el
   * cobrador probando su propio link, o un pagador con cuenta en el panel:
   * interceptarla AQUÍ para que el agente LLM no responda «no puedo
   * generar órdenes de pago». Solo texto; los ADJUNTOS de un usuario siguen
   * su curso normal del asistente (con pendientes vivas, secuestrar fotos
   * secuestraría uploads ajenos al módulo).
   */
  const { maybeHandlePaymentOrderText } = await import(
    "@/server/links-pago/whatsapp"
  )
  if (!mediaInfo && text) {
    const paymentHandled = await maybeHandlePaymentOrderText({
      phone,
      text: text.trim(),
      payerName: m.pushName,
    }).catch((error: unknown) => {
      log("payment_order_user_branch", error)
      return null
    })
    if (paymentHandled !== null) {
      logWhatsAppMessageDetached({
        direction: "in",
        userId: user.id,
        phone,
        text: paymentHandled.inboundText || text,
        meta: {
          jid,
          rama: "usuario_orden_pago",
          order: paymentHandled.orderId,
        },
      })
      const respuestas = conAvisoOptOutEnPrimera([
        paymentHandled.text,
        ...(paymentHandled.additionalTexts ?? []),
      ].filter((respuesta) => respuesta.length > 0))
      for (const respuesta of respuestas) {
        await sendTextToJid(session, jid, respuesta, {
          sinAvisoOptOut: true,
        }).catch((error: unknown) => log("payment_order_reply", error))
        logWhatsAppMessageDetached({
          direction: "out",
          userId: user.id,
          phone,
          text: respuesta,
          meta: {
            jid,
            source: "payment_order",
            order: paymentHandled.orderId,
          },
        })
      }
      return
    }
  }

  /*
   * Adjunto del turno: bajar el archivo y guardarlo en el almacenamiento del
   * usuario (mismo `user_files` que el Asistente de la PWA). La transcripción
   * con visión NO se hace aquí: runWhatsAppTurn la reserva para los turnos
   * que no intercepta (comando o comprobante de renovación hacen su propia
   * lectura), igual que la ruta del chat web.
   */
  let attachments: import("@/server/asistente/attachments").AssistantAttachmentMeta[] = []
  if (mediaInfo) {
    let bytes: Buffer
    try {
      bytes = await descargarAdjuntoUnaVez()
    } catch (error) {
      log("media_download", error)
      await sendTextToJid(
        session,
        jid,
        "No pude leer el archivo que enviaste (pudo expirar o pesar demasiado). Inténtalo de nuevo."
      ).catch(() => undefined)
      return
    }
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_ATTACHMENT_BYTES) {
      await sendTextToJid(
        session,
        jid,
        `El archivo supera el límite de ${Math.round(MAX_ATTACHMENT_BYTES / (1024 * 1024))} MB por mensaje. Escríbeme tu consulta en texto.`
      ).catch(() => undefined)
      return
    }
    try {
      const { saveUserFile } = await import("@/server/storage/user-files")
      const file = await saveUserFile({
        userId: user.id,
        kind: "attachment",
        fileName: mediaInfo.fileName ?? defaultMediaFileName(mediaInfo.mimeType),
        mimeType: mediaInfo.mimeType,
        bytes,
      })
      attachments = [
        {
          fileId: file.id,
          fileName: file.fileName,
          mimeType: file.mimeType,
          sizeBytes: file.sizeBytes,
          description: null,
        },
      ]
    } catch (error) {
      log("media_store", error)
      await sendTextToJid(
        session,
        jid,
        "No pude registrar el archivo que enviaste. Inténtalo de nuevo."
      ).catch(() => undefined)
      return
    }
  }

  const effectiveText = cleanReplyText(text || caption) || text || caption

  logWhatsAppMessageDetached({
    direction: "in",
    userId: user.id,
    phone,
    text:
      effectiveText ||
      (mediaInfo
        ? `[archivo: ${attachments[0]?.fileName ?? mediaInfo.mimeType}]`
        : ""),
    meta: { jid, media: mediaInfo?.mimeType ?? null },
  })

  // «Escribiendo…» mientras consulta: inmediato y refrescado cada 20 s
  // (WhatsApp caduca la presencia y los turnos con herramientas tardan).
  await socket.sendPresenceUpdate("composing", jid).catch(() => undefined)
  const composingTimer = setInterval(() => {
    void socket.sendPresenceUpdate("composing", jid).catch(() => undefined)
  }, 20_000)
  composingTimer.unref?.()

  try {
    // Turno encolado (convivencia Baileys ↔ agente): serializado por teléfono
    // y con tope global de concurrencia para el LLM; el socket nunca espera.
    // runWhatsAppTurn ejecuta ANTES los interceptores del chat web (comandos
    // / y comprobante de renovación), degrada sus fallos a una respuesta de
    // error (nunca silencio) y solo lo no interceptado va al modelo.
    const reply = await enqueueAgentTurn(phone, () =>
      runWhatsAppTurn({
        user: { id: user.id, username: user.username, role: user.role },
        phone,
        text: effectiveText,
        attachmentMetas: attachments,
      })
    )
    await sendTextToJid(session, jid, reply.text)
    logWhatsAppMessageDetached({
      direction: "out",
      userId: user.id,
      phone,
      text: reply.text,
      meta: { jid, source: "agent", llmUsed: reply.llmUsed },
    })
  } finally {
    clearInterval(composingTimer)
  }
}

// ---------------------------------------------------------------------------
// API pública del gateway (firmas por tenant, §4.5 2A)
// ---------------------------------------------------------------------------

export interface WhatsAppStatusInfo {
  configured: boolean
  status: WhatsAppStatus
  agentNumberMasked: string | null
  hasQr: boolean
  pairedAt: string | null
  lastDisconnectCode: number | null
  lastDisconnectAt: string | null
  lastDisconnectReason: string | null
  startedAt: string | null
}

/** Estado del gateway del tenant para la UI (sin exponer el número completo). */
export async function getWhatsAppStatus(tenantId: string): Promise<WhatsAppStatusInfo> {
  const session = sessionForTenant(tenantId)
  const declared =
    session?.agentNumber ??
    (await declaredAgentNumber(tenantId))
  const number = declared || (tenantId === LEGACY_TENANT_ID ? whatsappAgentNumber() : null)
  return {
    configured: number !== null,
    status: session?.status ?? "disabled",
    agentNumberMasked: number ? maskNumber(number) : null,
    hasQr: session?.qr != null,
    pairedAt: session?.pairedAt ?? null,
    lastDisconnectCode: session?.lastDisconnectCode ?? null,
    lastDisconnectAt: session?.lastDisconnectAt ?? null,
    lastDisconnectReason: session?.lastDisconnectReason ?? null,
    startedAt: session?.startedAt ?? null,
  }
}

/**
 * QR vigente como data URL para pintar en el módulo; null si no lo hay.
 *
 * El QR ARRANCA la sesión cuando hace falta (caso esmeralda, 2026-12-02):
 * hasta ese fix era una pura lectura, y un negocio con número declarado que
 * nunca se vinculó no tiene socket (el arranque no lo abre sin credenciales;
 * solo el código de emparejamiento lo creaba) — «Mostrar QR» respondía 404
 * «No hay QR activo» justo en el primer vínculo. Ahora registra el negocio,
 * abre el socket y espera el primer QR (`waitForFirstQr`). Con una sesión
 * `open` o `revoked` no arranca nada (`shouldStartPairingSocket`).
 */
export async function getWhatsAppQrDataUrl(tenantId: string): Promise<string | null> {
  const live =
    sessionForTenant(tenantId) ?? (await autoRegisterTenantSession(tenantId))
  if (
    !live ||
    !shouldStartPairingSocket({ status: live.status, hasNumber: live.agentNumber !== null })
  ) {
    return null
  }
  if (!live.qr) {
    await ensureWhatsAppSocket(live)
    await waitForFirstQr(live)
  }
  const qr = live.qr
  if (!qr) return null
  return QRCode.toDataURL(qr, { margin: 1, width: 320 })
}

/**
 * Espera hasta `QR_WAIT_MS` el primer QR de una sesión recién arrancada
 * (llega asíncrono por `connection.update`). Null si durante la espera la
 * sesión se abrió (se vinculó por otra vía) o se revocó.
 */
async function waitForFirstQr(session: WhatsAppSession): Promise<string | null> {
  const deadline = Date.now() + QR_WAIT_MS
  while (!session.qr && Date.now() < deadline) {
    if (session.status === "open" || session.status === "revoked") return null
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  return session.qr
}

/**
 * Código de emparejamiento de 8 dígitos para vincular sin cámara (WhatsApp →
 * Dispositivos vinculados → Vincular con número de teléfono). Solo funciona
 * sin sesión ya registrada; espera hasta ~20 s a que el socket esté listo
 * (el QR es la señal de que WhatsApp pidió registro).
 */
export async function requestWhatsAppPairing(tenantId: string): Promise<string> {
  // El legado registra su sesión al boot; un negocio con número declarado se
  // auto-registra aquí (sin sesión no hay pairing que pedir).
  const live =
    sessionForTenant(tenantId) ?? (await autoRegisterTenantSession(tenantId))
  if (!live) throw new Error("whatsapp_not_configured")
  const number = live.agentNumber
  if (!number) throw new Error("whatsapp_not_configured")
  if (live.status === "open") {
    throw new Error("whatsapp_already_paired")
  }
  await ensureWhatsAppSocket(live)
  await waitForFirstQr(live)

  const isOpen = () => (live.status as WhatsAppStatus) === "open"
  const socket = live.socket
  if (!socket) throw new Error("whatsapp_socket_not_ready")
  if (isOpen()) throw new Error("whatsapp_already_paired")
  const code = await socket.requestPairingCode(number)
  logInfo("whatsapp.pairing_code_issued", {
    tenant: tenantId,
    number: maskNumber(number),
  })
  return code
}

/**
 * Enlace PÚBLICO del QR (2026-12-02): para quien solo tiene a mano el
 * teléfono con el WhatsApp del negocio (no puede escanear su propia pantalla
 * y WhatsApp Business no ofrece el código). Arranca la sesión si hace falta
 * — el mismo camino que «Mostrar QR» — y emite un enlace de 10 minutos;
 * null si no hay número, la sesión está vinculada/revocada o no llegó QR.
 */
export async function createWhatsAppPairingLink(tenantId: string): Promise<PairingLink | null> {
  const live =
    sessionForTenant(tenantId) ?? (await autoRegisterTenantSession(tenantId))
  if (
    !live ||
    !shouldStartPairingSocket({ status: live.status, hasNumber: live.agentNumber !== null })
  ) {
    return null
  }
  if (!(await getWhatsAppQrDataUrl(tenantId))) return null
  return createPairingLink(tenantId)
}

/**
 * Borra la sesión revocada y vuelve a crear el socket para re-vincular el
 * número (QR o código de emparejamiento). Solo procede en estado `revoked`:
 * con sesión viva o conectando sería destruir credenciales sanas.
 */
export async function resetWhatsAppSession(tenantId: string): Promise<void> {
  const session = sessionForTenant(tenantId)
  if (!session || session.status !== "revoked") throw new Error("whatsapp_not_revoked")
  // Guarda de reset (2A): el LEGADO jamás borra la carpeta de otro ni un
  // negocio borra la del legado — la carpeta es función del tenant.
  if (session.authFolder.includes("..")) throw new Error("whatsapp_folder_invalid")
  await rm(session.authFolder, { recursive: true, force: true })
  session.pairedAt = null
  session.lastDisconnectCode = null
  session.lastDisconnectReason = null
  session.status = "connecting"
  await ensureWhatsAppSocket(session)
}

/**
 * Envío para la cola de salida DEL tenant: devuelve el JID usado o lanza con
 * el motivo. El fallo es dato para `wa_outbox` (reintentos con backoff), no
 * una excepción que rompa el dispatcher.
 */
export async function sendWhatsAppText(
  tenantId: string,
  phone: string,
  text: string
): Promise<string> {
  const session = sessionForTenant(tenantId)
  if (!session) throw new Error("whatsapp_socket_not_ready")
  const jid = await jidForPhone(session, phone)
  await sendTextToJid(session, jid, text)
  return jid
}

/**
 * Envío de IMAGEN (ticket de compra JPEG) para la cola de salida DEL tenant:
 * misma semántica de fallo que `sendWhatsAppText` — el motivo es dato para
 * `wa_outbox` (reintentos con backoff).
 */
export async function sendWhatsAppImage(
  tenantId: string,
  phone: string,
  imagen: WhatsAppImagenSaliente
): Promise<string> {
  const session = sessionForTenant(tenantId)
  if (!session) throw new Error("whatsapp_socket_not_ready")
  const jid = await jidForPhone(session, phone)
  await sendImageToJid(session, jid, imagen)
  return jid
}

/** ¿Ya existen credenciales de la sesión en disco? (arranque silencioso). */
async function hasStoredCredentials(session: WhatsAppSession): Promise<boolean> {
  try {
    await stat(session.authFolder)
    return true
  } catch {
    return false
  }
}

/**
 * Registra y arranca la sesión de un NEGOCIO con número declarado. Con
 * credenciales previas abre el socket directo; sin ellas la deja registrada
 * en `disabled` para que el pairing (QR/código) la pida. El legado NO entra
 * por aquí: su arranque es el del boot con el número del env.
 */
export async function startTenantSession(tenantId: string): Promise<boolean> {
  if (tenantId === LEGACY_TENANT_ID) return false
  const tenant = await findTenantById(tenantId).catch(() => null)
  if (!tenant || tenant.kind !== "business" || tenant.status !== "active") {
    return false
  }
  const number = tenant.whatsappNumber
  if (!number) return false
  const session = ensureSessionRegistered(tenantId, "business")
  session.agentNumber = number
  if (!(await hasStoredCredentials(session))) {
    // Sin credenciales no hay socket que abrir: la vinculación la pide el
    // propietario desde el módulo (QR o código de emparejamiento).
    return false
  }
  if (session.socket || session.status === "revoked") return false
  await ensureWhatsAppSocket(session)
  return true
}

/**
 * Registra la sesión del negocio si tiene número declarado (SIN abrir
 * socket): condición del pairing.
 */
async function autoRegisterTenantSession(tenantId: string): Promise<WhatsAppSession | null> {
  if (tenantId === LEGACY_TENANT_ID) return null
  const tenant = await findTenantById(tenantId).catch(() => null)
  if (!tenant || tenant.kind !== "business" || !tenant.whatsappNumber) return null
  const session = ensureSessionRegistered(tenantId, "business")
  session.agentNumber = tenant.whatsappNumber
  return session
}

/**
 * Arranque del gateway desde `instrumentation.ts`: idempotente. El legado
 * como hoy (número del env); después, cada negocio activo con número
 * declarado y credenciales, escalonado 1.5 s (jamás dos procesos con las
 * mismas llaves de Baileys: staging no arranca negocios).
 */
export async function startWhatsAppGateway(): Promise<void> {
  const agentNumber = whatsappAgentNumber()
  if (!agentNumber) {
    logInfo("whatsapp.disabled", { reason: "WHATSAPP_AGENT_NUMBER ausente" })
    return
  }
  const { startWhatsAppOutboxDispatcher } = await import("./outbox")
  startWhatsAppOutboxDispatcher()

  const session = ensureSessionRegistered(LEGACY_TENANT_ID, "legacy")
  session.agentNumber = agentNumber
  await ensureWhatsAppSocket(session)

  // Negocios (2B): escalonados tras el legado para no golpear WhatsApp a la
  // vez. Un fallo de UN negocio no corta el resto ni el arranque.
  try {
    const tenants = await listActiveTenants()
    for (const tenant of tenants) {
      if (tenant.kind !== "business" || !tenant.whatsappNumber) continue
      await new Promise((resolve) => setTimeout(resolve, 1_500))
      void startTenantSession(tenant.id).catch((error: unknown) =>
        log(`tenant_session_start ${tenant.id}`, error)
      )
    }
  } catch (error) {
    log("tenant_sessions_boot", error)
  }
}
