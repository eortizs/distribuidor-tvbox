import { readFile } from "node:fs/promises"

import type { AuthUser } from "@/server/auth/types"
import { FLUJO_PURCHASE_TIMEOUT_MS } from "@/server/flujotv/client"
import {
  flujoClientScopeVerdict,
  resolveClientScope,
} from "@/server/flujotv/scope"
import { getFlujoClient } from "@/server/flujotv/service"
import {
  formatDaysRemaining,
  formatFlujoDate,
} from "@/lib/flujotv"
import {
  transferBankDataOrNull,
} from "@/server/mercadopago/config"
import { clientLicensePriceMxnOrNull } from "@/server/clientes/metadata"
import {
  createTransferOrder,
  getTransferOrderReplayPayload,
} from "@/server/mercadopago/service"
import {
  checkRateLimitConceptIssuance,
  findActiveConceptByCodeForBuyer,
  findActiveConceptsForBuyer,
  findConsumedConceptByCodeForBuyer,
  findConsumedConceptsForBuyer,
  getOrCreateTransferConcept,
  isTransferConceptCodeShape,
  type ActiveConceptByCode,
} from "@/server/transferencias/concepto"
import {
  checkRateLimitReceiptScan,
  extraerComprobanteDeArchivo,
  reviewTransferReceipt,
  type ExtraccionLLM,
  type ReviewOutcome,
} from "@/server/transferencias/scan"
import {
  elegirConceptoSinCodigo,
  normalizarTexto,
} from "@/server/transferencias/verificar"
import { getUserFile, userFilePath } from "@/server/storage/user-files"
import {
  findActivePaymentOrderOfCreatorForReceipt,
  findPaymentOrderForReceiptConcept,
  maybeHandlePaymentOrderReceipt,
} from "@/server/links-pago/whatsapp"
import {
  findActivePaymentOrdersByPayerPhone,
  listActivePaymentOrdersOfCreator,
} from "@/server/links-pago/repository"

import { appendConversationMessage, type AssistantChannel } from "./conversations"
import type { AssistantAttachmentMeta } from "./attachments"

/*
 * Renovación pagada por transferencia bancaria desde el chat del Asistente
 * (/soporte/asistente), replicando el flujo de dos pasos del sheet de
 * /clientes con los MISMOS módulos de fondo (concepto idempotente, orden con
 * replay, escaneo LLM del comprobante, guardia anti-doble-renovación):
 *
 *   Paso 1 — /tv3<usuario> (ej. /tv3baltazar): busca al cliente en el
 *   alcance propio y entrega el concepto de pago SUGERIDO (código de 4
 *   caracteres, idempotente por comprador + usuario + mes) junto con los
 *   datos bancarios y el importe (plazo fijo: 1 mes). CONCEPTO LIBRE
 *   (2026-11-29): el código ya NO es obligatorio — el pago se confirma por
 *   el importe y el depósito en la cuenta.
 *
 *   Paso 3 — el comprador paga y envía por el mismo chat el comprobante como
 *   ARCHIVO ADJUNTO SIN MENSAJE. La validación sale del comprobante: el
 *   escaneo LLM extrae lo impreso y se resuelve a qué concepto pertenece el
 *   pago por señales, de la más fuerte a la más débil: código impreso
 *   coincidente → (sin código) concepto activo ÚNICO o el ÚNICO cuyo importe
 *   explica el comprobante. Con el concepto resuelto se crea la orden, se
 *   evalúan las condiciones (fecha del mes, importe, beneficiario; el
 *   concepto ya NO es condición) y se responde el veredicto: aprobado →
 *   renovación en background; rechazado → revisión del admin; escaneo
 *   caído → revisión manual. La señales débiles de renovación y de cobro de
 *   SPEILink compiten solo si hay un ganador único: con ambas posibles se
 *   pide el código (jamás se adivina; caso 4HHC/PXV3).
 *
 *   Variante explícita que sigue aceptándose: adjunto CON el código como
 *   mensaje (útil para desambiguar con varios conceptos activos) — el
 *   código escrito liga la orden y el escaneo valida el resto de condiciones.
 *
 * Los turnos se persisten SIEMPRE en la conversación unificada (canal web),
 * como el resto de los intercambios del Asistente.
 */

/**
 * Normaliza el texto del mensaje a la forma del código; null si no aplica.
 * Única implementación del criterio de forma del canal de chat: la usan el
 * flujo del distribuidor (/tv3) y el de clientes por WhatsApp.
 */
export function normalizeConceptCode(message: string): string | null {
  const code = message.replace(/[\s-]+/g, "").toUpperCase()
  return isTransferConceptCodeShape(code) ? code : null
}

function logEvent(event: string, fields: Record<string, unknown>): void {
  console.info(
    JSON.stringify({
      ts: new Date().toISOString(),
      event,
      ...fields,
    })
  )
}

function money(amount: number): string {
  return `$${amount.toFixed(2)} MXN`
}

function shortOrderId(orderId: string): string {
  return orderId.slice(0, 8)
}

async function persistTurns(input: {
  userId: string
  message: string
  reply: string
  attachments: readonly AssistantAttachmentMeta[]
  channel: AssistantChannel
}): Promise<void> {
  await appendConversationMessage({
    userId: input.userId,
    role: "user",
    content: input.message,
    channel: input.channel,
    attachments: [...input.attachments],
  })
  await appendConversationMessage({
    userId: input.userId,
    role: "assistant",
    content: input.reply,
    channel: input.channel,
  })
}

/** Estado legible del cliente para el paso 1 (el mismo semáforo de /clientes). */
export function clienteEstadoLinea(input: {
  statusLabel: string
  expiresAt: string | null
  daysRemaining: number | null
}): string {
  const dias =
    input.daysRemaining !== null
      ? ` · ${formatDaysRemaining(input.daysRemaining)}`
      : ""
  return `${input.statusLabel}${dias} (vence ${formatFlujoDate(input.expiresAt)})`
}

/* -------------------------------------------------------------------------- */
/*                Paso 1 — /tv3<usuario>: concepto de pago                    */
/* -------------------------------------------------------------------------- */

/**
 * Ejecuta el comando dinámico de renovación: busca al cliente en el panel
 * (con la guarda de alcance de las compras) y entrega el concepto de pago
 * vigente con datos bancarios e importe. Nunca lanza: cualquier fallo
 * degrada a un mensaje amable que queda en la historia.
 */
export async function handleRenovarCommand(input: {
  user: AuthUser
  /** Nombre del comando SIN la barra (ej. «tv3baltazar»): es el usuario. */
  name: string
}): Promise<{ text: string }> {
  const userName = input.name.trim()

  // Precio vigente del cliente: el especial si lo tiene (client_metadata),
  // o el general del servidor.
  const price = await clientLicensePriceMxnOrNull(userName)
  if (price === null) {
    return {
      text: "El pago por transferencia no está disponible en este momento: el servidor no tiene configurado el precio de la licencia. Avisa al administrador.",
    }
  }
  const bank = transferBankDataOrNull()
  if (bank === null) {
    return {
      text: "El pago por transferencia no está disponible en este momento: faltan los datos bancarios en el servidor. Avisa al administrador o usa Mercado Pago desde **Clientes → renovar**.",
    }
  }
  if (!checkRateLimitConceptIssuance(input.user.id)) {
    return {
      text: "Demasiadas peticiones de concepto de pago en un minuto; espera unos segundos e inténtalo de nuevo.",
    }
  }

  const scope = await resolveClientScope(input.user)
  if (scope.kind === "none") {
    return {
      text: "Tu cuenta no tiene un distribuidor ligado: no puedes comprar renovaciones. Contacta al administrador.",
    }
  }

  let client: Awaited<ReturnType<typeof getFlujoClient>> = null
  try {
    client = await getFlujoClient(userName, {
      timeoutMs: FLUJO_PURCHASE_TIMEOUT_MS,
    })
  } catch {
    return {
      text: "No pude consultar el panel de FlujoTV en este momento. Inténtalo de nuevo en unos minutos; si el problema persiste, avisa al administrador.",
    }
  }
  if (!client) {
    return {
      text: `No encontré el cliente **${userName}** en el panel de FlujoTV. Verifica que el comando sea el usuario EXACTO de la licencia (ej. \`/tv3baltazar\`) e inténtalo de nuevo.`,
    }
  }
  if (scope.kind === "distributor") {
    const verdict = await flujoClientScopeVerdict(client, scope).catch(
      () => "unknown" as const
    )
    if (verdict === "out") {
      return {
        text: `El cliente **${userName}** no pertenece a tu distribuidor: no puedes renovarlo desde tu cuenta.`,
      }
    }
    if (verdict === "unknown") {
      // La atribución del panel no llegó (caché de /users/validity sin la
      // fila o su llave de distribuidor): rechazo TRANSITORIO, nunca el
      // definitivo de «no es tuyo».
      console.info(
        JSON.stringify({
          ts: new Date().toISOString(),
          event: "asistente.renovar_scope_unknown",
          actor: `user:${input.user.username}`,
          user_name: userName,
        })
      )
      return {
        text: `No pude confirmar que el cliente **${userName}** pertenezca a tu distribuidor: el panel de FlujoTV no reportó su atribución en este momento. Inténtalo de nuevo en unos minutos; si el problema persiste, avisa al administrador.`,
      }
    }
  }

  const concept = await getOrCreateTransferConcept({
    buyerUserId: input.user.id,
    userName,
  }).catch(() => null)
  if (concept === null) {
    return {
      text: "No pude generar el concepto de pago en este momento. Inténtalo de nuevo en unos minutos; si el problema persiste, avisa al administrador.",
    }
  }

  logEvent("asistente.renovar_command", {
    actor: `user:${input.user.username}`,
    user_name: userName,
    concept: concept.code,
  })

  const text = [
    `**Renovación de ${userName} por transferencia — 1 mes**`,
    "",
    `Cliente encontrado: **${userName}** (${clienteEstadoLinea(client)}).`,
    "",
    `- Importe: **${money(price)}**`,
    `- Banco: ${bank.bank}`,
    `- Cuenta: ${bank.account}`,
    `- Titular: ${bank.holder}`,
    "",
    `Concepto de pago sugerido: **${concept.code}** — si tu banco lo permite, escríbelo en tu transferencia (queda ligado a este cliente durante el mes actual, como en **Clientes → renovar**). **No es obligatorio**: el pago se confirma por el importe y el depósito en la cuenta.`,
    "",
    `Cuando tengas el comprobante, **adjúntalo aquí SIN escribir mensaje (solo el archivo)**: lo escaneo y verifico fecha del mes, importe y beneficiario; el concepto impreso me ayuda a identificar tu pago. Si todo pasa, la renovación se aplica sola.`,
  ].join("\n")
  return { text }
}

/* -------------------------------------------------------------------------- */
/*          Paso 3 — comprobante adjunto SIN mensaje (scan-first)             */
/* -------------------------------------------------------------------------- */

/** Veredicto del replay: el estado REAL de una orden ya existente. */
function textForOrderState(input: {
  orderId: string
  amount: number
  status: string
  reasons: readonly string[]
}): string {
  const orden = `Orden \`${shortOrderId(input.orderId)}\` por **${money(input.amount)}**`
  switch (input.status) {
    case "processing":
    case "paid":
      return [
        "**Pago ya registrado** — este concepto ya tiene una orden aprobada.",
        "",
        `${orden}: la renovación se está aplicando en segundo plano o ya aplicó. No es necesario volver a enviar el comprobante; te llega la notificación (campana y WhatsApp) con el resultado.`,
      ].join("\n")
    case "renewed":
    case "applied":
      return [
        "**Pago ya registrado y renovación aplicada** para este concepto.",
        "",
        `${orden}: no es necesario volver a enviar el comprobante.`,
      ].join("\n")
    case "renewal_failed":
      return [
        "**Pago registrado, renovación pendiente**.",
        "",
        `${orden}: el pago ya estaba registrado pero la renovación falló; el administrador puede reintentarla. Contacta al administrador si no recibes la notificación.`,
      ].join("\n")
    case "rejected":
      return [
        "**Este concepto ya fue usado por una orden rechazada**.",
        "",
        `${orden}${input.reasons.length > 0 ? `:\n\n${input.reasons.map((reason) => `- ${reason}`).join("\n")}` : ""}.`,
        "",
        "Si el pago fue real y crees que es un error, contacta al administrador.",
      ].join("\n")
    case "cancelled":
    case "refunded":
    case "refunding":
      return [
        "**Este concepto ya fue usado** por una orden en estado `" +
          input.status +
          "`.",
        "",
        `${orden}. Contacta al administrador para aclarar el caso.`,
      ].join("\n")
    default:
      return [
        "**Este concepto ya fue usado** por una orden en revisión o proceso previo.",
        "",
        `${orden} (estado: ${input.status}).`,
      ].join("\n")
  }
}

/** Veredicto de una revisión recién corrida (auto o degradada a manual). */
function textForReviewOutcome(input: {
  review: ReviewOutcome
  orderId: string
  amount: number
  userName: string
}): string {
  if (input.review.review === "auto_approved") {
    return [
      "**Pago validado** — el comprobante cumple las condiciones: fecha del mes, importe y beneficiario.",
      "",
      `Orden \`${shortOrderId(input.orderId)}\` registrada por **${money(input.amount)}**: la renovación de **${input.userName}** (1 mes) se está aplicando en segundo plano. Te llega la notificación (campana y WhatsApp) cuando termine; suele tardar unos minutos. Si quieres el estado más tarde, pregúntame por la orden \`${shortOrderId(input.orderId)}\`.`,
    ].join("\n")
  }
  if (input.review.review === "verifying_deposit") {
    return [
      "**Comprobante validado** — el pago cumple las condiciones: fecha del mes, importe y beneficiario.",
      "",
      `Falta confirmar la **acreditación del depósito** en la cuenta receptora (suele llegar en minutos). En cuanto acredite, la orden \`${shortOrderId(input.orderId)}\` por **${money(input.amount)}** se aprueba sola y la renovación de **${input.userName}** se aplica; te llega la notificación (campana y WhatsApp) con el resultado.`,
    ].join("\n")
  }
  if (input.review.review === "auto_rejected") {
    const reasons = input.review.scan?.reasons ?? []
    return [
      "**El comprobante no pasó la verificación automática**:",
      "",
      ...(reasons.length > 0
        ? reasons.map((reason) => `- ${reason}`)
        : ["- La verificación no pudo confirmar el pago."]),
      "",
      `La orden \`${shortOrderId(input.orderId)}\` quedó **pendiente de revisión del administrador**: tu pago NO se aplicó en automático. Revisa los puntos de arriba (el importe debe ser completo y el beneficiario el correcto) y contacta al administrador para revisar el caso.`,
    ].join("\n")
  }
  return [
    "Recibí tu comprobante y registré la orden para **" +
      input.userName +
      "**.",
    "",
    `Orden \`${shortOrderId(input.orderId)}\` por **${money(input.amount)}**: la verificación automática no se pudo completar en este momento, así que quedó **en revisión manual del administrador**. Te llega la notificación (campana y WhatsApp) con el resultado.`,
  ].join("\n")
}

/** Lista legible de conceptos activos para guiar al comprador. */
function listaConceptos(concepts: readonly ActiveConceptByCode[]): string {
  return concepts
    .map((concept) => `- ${concept.code} → ${concept.userName}`)
    .join("\n")
}

/**
 * Guardia de la compra, idéntica a la de `POST /api/transferencias/orders`:
 * el precio debe estar configurado y, para distribuidores, el cliente debe
 * seguir en su alcance. Devuelve el texto de rechazo o null si todo pasa.
 */
async function receiptGate(input: {
  user: AuthUser
  userName: string
}): Promise<string | null> {
  if ((await clientLicensePriceMxnOrNull(input.userName)) === null) {
    return "El pago por transferencia no está disponible en este momento: el servidor no tiene configurado el precio de la licencia. Avisa al administrador."
  }
  const scope = await resolveClientScope(input.user)
  if (scope.kind === "none") {
    return "Tu cuenta no tiene un distribuidor ligado: no puedo registrar la compra. Contacta al administrador."
  }
  if (scope.kind === "distributor") {
    const target = await getFlujoClient(input.userName, {
      timeoutMs: FLUJO_PURCHASE_TIMEOUT_MS,
    })
    const verdict = target
      ? await flujoClientScopeVerdict(target, scope)
      : "out"
    if (verdict === "unknown") {
      return `No pude confirmar que el cliente **${input.userName}** pertenezca a tu distribuidor: el panel de FlujoTV no reportó su atribución en este momento y NO se creó ninguna orden (el código sigue activo). Inténtalo de nuevo en unos minutos.`
    }
    if (verdict === "out") {
      return `El cliente **${input.userName}** ya no está en tu alcance: no se creó ninguna orden y el código sigue activo. Contacta al administrador.`
    }
  }
  return null
}

/**
 * true si el concepto impreso del comprobante menciona el código (tolerante).
 * Única implementación del criterio de match: distribuidor y clientes deben
 * reconocer el mismo código impreso idéntico (una tolerancia aplicada a un
 * solo canal haría matchear en la PWA y no en WhatsApp).
 */
export function conceptoImpresoCoincide(
  code: string,
  texto: string | null
): boolean {
  if (!texto) return false
  return normalizarTexto(texto).includes(normalizarTexto(code))
}

/**
 * Crea la orden ligada al concepto y corre la revisión con los bytes ya en
 * mano. `preextracted` evita la segunda llamada de visión en el flujo
 * sin mensaje (la extracción se hizo para DESCUBRIR el concepto). El CUPO de
 * escaneo lo chequea el llamador ANTES (una sola vez por envío). Lanza en
 * fallos de infraestructura: el llamador degrada a mensaje amable.
 */
async function registrarYRevisar(input: {
  user: AuthUser
  concept: ActiveConceptByCode
  ticket: AssistantAttachmentMeta
  bytes: Uint8Array
  preextracted?: ExtraccionLLM
}): Promise<string> {
  const gate = await receiptGate({
    user: input.user,
    userName: input.concept.userName,
  })
  if (gate !== null) return gate

  const result = await createTransferOrder({
    userName: input.concept.userName,
    months: 1,
    buyerUserId: input.user.id,
    ticketFileId: input.ticket.fileId,
    conceptId: input.concept.id,
    conceptCode: input.concept.code,
  })

  logEvent("asistente.renovar_receipt", {
    actor: `user:${input.user.username}`,
    order_id: result.orderId,
    user_name: input.concept.userName,
    concept: input.concept.code,
    replayed: result.replayed,
  })

  if (result.replayed) {
    // La orden original conserva SU ticket y su proceso: responder con su
    // estado real, sin re-escanear (el concepto quedó ligado a la primera
    // orden; este adjunto no reemplaza nada).
    return textForOrderState({
      orderId: result.orderId,
      amount: result.amount,
      status: result.status,
      reasons: result.reasons,
    })
  }

  const review = await reviewTransferReceipt({
    orderId: result.orderId,
    buyerUserId: input.user.id,
    bytes: input.bytes,
    mimeType: input.ticket.mimeType,
    userName: input.concept.userName,
    amountMxn: result.amount,
    conceptCode: input.concept.code,
    preextracted: input.preextracted,
    // Verificación de depósito: el dinero va a la cuenta del env
    // (plataforma) — el token de plataforma la consulta.
    deposit: {},
  })
  logEvent("asistente.renovar_receipt_review", {
    actor: `user:${input.user.username}`,
    order_id: result.orderId,
    review: review.review,
  })
  return textForReviewOutcome({
    review,
    orderId: result.orderId,
    amount: result.amount,
    userName: input.concept.userName,
  })
}

/* -------------------------------------------------------------------------- */
/*                     Interceptor del paso 3 en la ruta                      */
/* -------------------------------------------------------------------------- */

/**
 * Interceptor del paso 3 en la ruta del chat. Se llama con cada mensaje que
 * no fue comando; devuelve la respuesta SOLO cuando el turno es un envío de
 * comprobante de renovación:
 *
 *   - Adjunto SIN mensaje → flujo scan-first: el escaneo extrae lo impreso y
 *     el CÓDIGO DE CONCEPTO IMPRESO descubre a qué concepto activo propio
 *     pertenece el pago; con él se crea la orden y se responde el veredicto.
 *     Sin coincidencia → guía con los conceptos activos; código consumido →
 *     estado REAL de la orden (replay). Sin conceptos activos, archivo que
 *     no es comprobante o escaneo sin cupo → null: el turno sigue su curso
 *     normal del chat (visión + modelo), sin secuestrar adjuntos ajenos.
 *   - Adjunto CON el código como mensaje → liga la orden al código escrito y
 *     el escaneo valida el impreso contra ella (variante explícita).
 *   - Código solo, sin adjuntos → guía del paso 3.
 *
 * Cuando responde, SIEMPRE persiste ambos turnos (user + assistant, con el
 * canal de origen); el turno del usuario conserva el comprobante como chip.
 */
export async function maybeHandleRenewalReceipt(input: {
  user: AuthUser
  message: string
  /** Adjuntos ya validados (propiedad, tipos y límites) por la ruta. */
  attachments: readonly AssistantAttachmentMeta[]
  /** Canal de origen de los turnos persistidos (default: web). */
  channel?: AssistantChannel
  /**
   * Teléfono WhatsApp del turno (el real en el canal de WhatsApp; el
   * registrado en el perfil para la PWA). Solo se usa para DELEGAR al canal
   * de órdenes de pago cuando el concepto del comprobante pertenece a una:
   * sin teléfono no hay delegación (el binding del pagador lo requiere).
   */
  phone?: string | null
}): Promise<string | null> {
  const channel: AssistantChannel = input.channel ?? "web"
  const phone = input.phone ?? null
  const sinMensaje = input.message.length === 0
  const code = normalizeConceptCode(input.message)

  if (sinMensaje) {
    if (input.attachments.length === 0) return null
    return handleComprobanteSinMensaje({ ...input, channel, phone })
  }
  if (code === null) return null
  return handleComprobanteConCodigo({ ...input, channel, phone }, code)
}

/**
 * Delegación al canal de ÓRDENES DE PAGO (cobros abiertos): el comprobante
 * NO pertenece a ninguna renovación propia pero SÍ a una orden de pago —
 * los dos formatos de pago por transferencia comparten este interceptor y
 * él decide a cuál pertenece. Tres atribuciones, de la más específica a la
 * más débil:
 *
 *   - `concepto`: el concepto del comprobante (impreso o escrito) identifica
 *     una orden (`findPaymentOrderForReceiptConcept`), o el folio escrito es
 *     el de una nota (`folio`).
 *   - `telefono`: el teléfono del remitente es el de una NOTA DIGITAL
 *     pendiente (la abrió con su folio desde ese número). Con el CONCEPTO
 *     DE PAGO LIBRE la palabra ya no identifica nada: sin esta rama el
 *     comprobante de un pagador de nota solo cruzaba si su palabra coincidía
 *     por casualidad con la de otra orden.
 *   - `creador`: cobro activo del propio usuario que explica el IMPORTE
 *     leído — su ÚNICO cobro activo, o el ÚNICO con ese importe exacto
 *     (reenvío del comprobante de su pagador; `creatorFallback`).
 *
 * Con ninguna (0 o varias coincidencias) no se atribuye nada (fail-closed).
 * Persiste el turno del usuario con su adjunto, corre el canal del pagador
 * con la extracción ya hecha (sin segundo gasto de visión) y persiste la
 * respuesta en la historia. Null = el comprobante no corresponde a ninguna
 * orden de pago (el turno sigue el curso de renovación).
 */
async function delegarAOrdenDePago(
  input: {
    user: AuthUser
    message: string
    attachments: readonly AssistantAttachmentMeta[]
    channel: AssistantChannel
    phone: string | null
  },
  concepto: string | null,
  ticket: AssistantAttachmentMeta,
  bytes: Uint8Array,
  preextracted: ExtraccionLLM | null,
  creatorFallback: boolean
): Promise<string | null> {
  if (!input.phone) return null
  // La atribución por TELÉFONO (nota pendiente) y la regla de la nota sobre
  // la palabra impresa solo aplican a la variante SIN mensaje: en la
  // explícita el usuario acaba de escribir un código y una nota ligada no
  // lo contradice.
  const hallazgo = await findPaymentOrderForReceiptConcept(
    concepto,
    creatorFallback ? input.phone : null
  ).catch(() => null)
  const order = hallazgo?.order ?? null
  let atribuida: "concepto" | "folio" | "telefono" | "creador" | null =
    hallazgo?.via ?? null
  let hint: Awaited<
    ReturnType<typeof findActivePaymentOrderOfCreatorForReceipt>
  > = null
  if (!order && creatorFallback) {
    hint = await findActivePaymentOrderOfCreatorForReceipt({
      creatorUserId: input.user.id,
      importeTexto: preextracted?.datos?.importe ?? null,
    }).catch(() => null)
    if (hint) atribuida = "creador"
  }
  if (!order && !hint) return null
  const objetivo = order ?? hint
  logEvent("asistente.renovar_receipt_delegada_orden_pago", {
    actor: `user:${input.user.username}`,
    order_id: objetivo!.id,
    code: objetivo!.code,
    status: objetivo!.status,
    via: atribuida,
  })
  // El turno del usuario (con su comprobante) se persiste ANTES de correr
  // el canal de órdenes de pago: la historia queda completa pase lo que
  // pase (el canal del pagador no persiste en assistant_messages).
  await appendConversationMessage({
    userId: input.user.id,
    role: "user",
    content: input.message,
    channel: input.channel,
    attachments: [ticket],
  })
  const reply = await maybeHandlePaymentOrderReceipt({
    phone: input.phone,
    text: input.message,
    media: {
      mimeType: ticket.mimeType,
      fileName: ticket.fileName,
      bytes,
    },
    preextracted: preextracted ?? undefined,
    // Solo la atribución por CREADOR va con orden prefijada: la por
    // concepto re-descubre adentro (desambiguación completa del canal).
    orderHint: hint ?? undefined,
    // El remitente registrado: cuando es el CREADOR de la orden descubierta,
    // el canal le salta las guardias de evidencia ajena.
    senderUserId: input.user.id,
  })
  const text =
    reply?.text ??
    "Recibí tu comprobante y quedó registrado; en unos minutos te confirmo el estado de tu pago."
  await appendConversationMessage({
    userId: input.user.id,
    role: "assistant",
    content: text,
    channel: input.channel,
  })
  return text
}

/** Variante explícita: el código escrito por el comprador liga la orden. */
async function handleComprobanteConCodigo(
  input: {
    user: AuthUser
    message: string
    attachments: readonly AssistantAttachmentMeta[]
    channel: AssistantChannel
    phone: string | null
  },
  code: string
): Promise<string | null> {
  const concept = await findActiveConceptByCodeForBuyer({
    buyerUserId: input.user.id,
    code,
  }).catch(() => null)

  if (concept === null) {
    // ¿Lo consumió una orden previa del propio comprador? Responder con el
    // estado REAL de esa orden (replay idempotente).
    const consumed = await findConsumedConceptByCodeForBuyer({
      buyerUserId: input.user.id,
      code,
    }).catch(() => null)
    if (consumed) {
      const replay = await getTransferOrderReplayPayload(
        consumed.orderId
      ).catch(() => null)
      if (replay) {
        const reply = textForOrderState({
          orderId: replay.orderId,
          amount: replay.amount,
          status: replay.status,
          reasons: replay.reasons,
        })
        await persistTurns({
          userId: input.user.id,
          message: input.message,
          reply,
          attachments: input.attachments,
          channel: input.channel,
        })
        return reply
      }
    }
    // Ni concepto de renovación activo ni consumido: ¿el código escrito es
    // una ORDEN DE PAGO? Delega al canal del pagador (con el adjunto, el
    // comprobante se valida contra esa orden).
    if (input.attachments.length === 1 && input.phone) {
      const ticket = input.attachments[0]
      const file = await getUserFile(input.user.id, ticket.fileId).catch(
        () => null
      )
      const bytes = file
        ? await readFile(userFilePath(file)).catch(() => null)
        : null
      if (bytes !== null) {
        const delegada = await delegarAOrdenDePago(
          input,
          code,
          ticket,
          new Uint8Array(bytes),
          null,
          // El usuario escribió un código EXPLÍCITO que no es de orden de
          // pago: sin atribución por creador (contradeciría su señal).
          false
        )
        if (delegada !== null) return delegada
      }
    }
    return null
  }

  if (input.attachments.length === 0) {
    const reply = textConceptoSinComprobante({
      code: concept.code,
      userName: concept.userName,
      amount: await clientLicensePriceMxnOrNull(concept.userName),
    })
    await persistTurns({
      userId: input.user.id,
      message: input.message,
      reply,
      attachments: input.attachments,
      channel: input.channel,
    })
    return reply
  }

  if (input.attachments.length > 1) {
    const reply = [
      "Adjunta **un solo archivo**: el comprobante de la transferencia (foto o PDF).",
      "",
      `El concepto **${concept.code}** sigue activo para **${concept.userName}**. Quita los archivos de más y vuelve a enviar.`,
    ].join("\n")
    await persistTurns({
      userId: input.user.id,
      message: input.message,
      reply,
      attachments: input.attachments,
      channel: input.channel,
    })
    return reply
  }

  const ticket = input.attachments[0]

  // El turno del usuario (con su comprobante) se persiste ANTES de crear la
  // orden: el archivo y el intento quedan en la historia pase lo que pase.
  await appendConversationMessage({
    userId: input.user.id,
    role: "user",
    content: input.message,
    channel: input.channel,
    attachments: [ticket],
  })

  let reply: string
  try {
    const file = await getUserFile(input.user.id, ticket.fileId)
    if (!file) {
      reply =
        "El archivo del comprobante ya no existe en el servidor: súbelo de nuevo (botón «+», adjunta y envía el código como mensaje)."
    } else if (!checkRateLimitReceiptScan(input.user.id)) {
      // Sin cupo de escaneo la orden NO se crea: iría siempre a revisión
      // manual y el comprador creería que el pago se aplicó solo.
      reply =
        "Alcanzaste el límite de verificaciones por minuto. Espera unos segundos y vuelve a adjuntar el comprobante."
    } else {
      const bytes = new Uint8Array(await readFile(userFilePath(file)))
      reply = await registrarYRevisar({
        user: input.user,
        concept,
        ticket,
        bytes,
      })
    }
  } catch (error) {
    logEvent("asistente.renovar_receipt_error", {
      actor: `user:${input.user.username}`,
      user_name: concept.userName,
      concept: concept.code,
      error: error instanceof Error ? error.message : String(error),
    })
    reply = `No pude registrar el comprobante en este momento (${
      error instanceof Error ? error.message : "error inesperado"
    }). El código **${concept.code}** sigue activo: vuelve a intentarlo en unos minutos; si el problema persiste, avisa al administrador.`
  }

  await appendConversationMessage({
    userId: input.user.id,
    role: "assistant",
    content: reply,
    channel: input.channel,
  })
  return reply
}

/**
 * Flujo SIN mensaje (el principal): el concepto se DESCUBRE desde el
 * comprobante. Devuelve null cuando el adjunto no es un envío de renovación
 * (sin conceptos activos ni cobros abiertos, archivo que no es comprobante o
 * escaneo sin cupo): la ruta sigue con el flujo normal del chat.
 */
async function handleComprobanteSinMensaje(input: {
  user: AuthUser
  message: string
  attachments: readonly AssistantAttachmentMeta[]
  channel: AssistantChannel
  phone: string | null
}): Promise<string | null> {
  const activeConcepts = await findActiveConceptsForBuyer({
    buyerUserId: input.user.id,
  }).catch(() => [])
  // Sin renovaciones que pagar, el adjunto solo es turno de pago si el
  // remitente tiene un cobro abierto (pagador de una nota o creador que
  // reenvía el comprobante de su cliente).
  if (activeConcepts.length === 0) {
    return handleComprobanteSinConceptos(input)
  }

  if (input.attachments.length > 1) {
    const reply = [
      "Adjunta **un solo archivo**: el comprobante de la transferencia (foto o PDF).",
      "",
      "El código de concepto lo leo del comprobante impreso. Quita los archivos de más y vuelve a enviarlo.",
    ].join("\n")
    await persistTurns({
      userId: input.user.id,
      message: input.message,
      reply,
      attachments: input.attachments,
      channel: input.channel,
    })
    return reply
  }

  // El escaneo consume API de visión: sin cupo el turno NO se intercepta y
  // sigue su curso normal del chat (la renovación se hace por el sheet).
  if (!checkRateLimitReceiptScan(input.user.id)) return null

  const ticket = input.attachments[0]
  const file = await getUserFile(input.user.id, ticket.fileId).catch(() => null)
  if (!file) return null
  const bytes = await readFile(userFilePath(file)).catch(() => null)
  if (bytes === null) return null

  let extraccion: ExtraccionLLM | null = null
  try {
    extraccion = await extraerComprobanteDeArchivo({
      bytes,
      mimeType: ticket.mimeType,
    })
  } catch (error) {
    logEvent("asistente.renovar_scan_error", {
      actor: `user:${input.user.username}`,
      file_id: ticket.fileId,
      error: error instanceof Error ? error.message : String(error),
    })
  }

  // No es un comprobante de transferencia: no es un envío de renovación.
  if (extraccion !== null && !extraccion.esComprobante) return null

  const conceptoImpreso =
    extraccion !== null ? extraccion.datos?.concepto ?? null : null

  let candidate: ActiveConceptByCode | null = null
  if (conceptoImpreso) {
    candidate =
      activeConcepts.find((concept) =>
        conceptoImpresoCoincide(concept.code, conceptoImpreso)
      ) ?? null
  }

  if (extraccion !== null && candidate === null) {
    // El comprobante es real pero el concepto impreso no corresponde a
    // ningún concepto activo propio. ¿Ya fue consumido este mes? → estado
    // REAL de esa orden (replay).
    const consumed = await findConsumedConceptsForBuyer({
      buyerUserId: input.user.id,
    }).catch(() => [])
    const consumedMatch = conceptoImpreso
      ? consumed.find((concept) =>
          conceptoImpresoCoincide(concept.code, conceptoImpreso)
        ) ?? null
      : null
    if (consumedMatch) {
      const replay = await getTransferOrderReplayPayload(
        consumedMatch.orderId
      ).catch(() => null)
      if (replay) {
        const reply = textForOrderState({
          orderId: replay.orderId,
          amount: replay.amount,
          status: replay.status,
          reasons: replay.reasons,
        })
        await persistTurns({
          userId: input.user.id,
          message: input.message,
          reply,
          attachments: input.attachments,
          channel: input.channel,
        })
        return reply
      }
    }

    /*
     * CONCEPTO DE PAGO LIBRE (2026-11-29): el comprobante ya NO exige traer
     * el código, así que la atribución sin código se resuelve por señales,
     * de la más fuerte a la más débil — JAMÁS se adivina entre dos señales
     * débiles (el caso 4HHC/PXV3: el reenvío del comprobante de un cliente
     * de SPEILink jamás debe atribuirse a la renovación propia):
     *
     *   1. SEÑAL FUERTE de cobro (concepto impreso = palabra/folio de una
     *      orden de pago, o teléfono ligado a una nota) → delegar al canal
     *      del pagador: igual que siempre, con prioridad.
     *   2. SEÑAL DÉBIL de renovación: concepto activo ÚNICO del comprador,
     *      o el ÚNICO cuyo importe de licencia explica el importe leído.
     *   3. SEÑAL DÉBIL de cobro: el ÚNICO cobro abierto del usuario (o el
     *      único con ese importe) — reenvío del comprobante de su pagador.
     *   4. Ambigüedad (renovación posible Y cobro posible; o varios
     *      conceptos sin importe desambiguador) → guía pidiendo el código.
     */
    const importeTexto = extraccion.datos?.importe ?? null
    const [cobroPorSenal, cobroPorCreador, precios] = await Promise.all([
      input.phone
        ? findPaymentOrderForReceiptConcept(conceptoImpreso, input.phone)
            .catch(() => null)
        : Promise.resolve(null),
      input.phone
        ? findActivePaymentOrderOfCreatorForReceipt({
            creatorUserId: input.user.id,
            importeTexto,
          }).catch(() => null)
        : Promise.resolve(null),
      Promise.all(
        activeConcepts.map(async (concept) => ({
          concept,
          precio: await clientLicensePriceMxnOrNull(concept.userName),
        }))
      ).catch(() => [] as { concept: ActiveConceptByCode; precio: number | null }[]),
    ])
    const renovacion = elegirConceptoSinCodigo({
      conceptos: activeConcepts,
      precioDe: (concept) =>
        precios.find((entry) => entry.concept.code === concept.code)?.precio ??
        null,
      importeTexto,
    })

    // 1. Señal fuerte de cobro: delegar (el canal re-descubre adentro).
    if (cobroPorSenal) {
      const delegada = await delegarAOrdenDePago(
        input,
        conceptoImpreso,
        ticket,
        bytes,
        extraccion,
        false
      )
      if (delegada !== null) return delegada
    }
    // 2. Renovación única sin señal fuerte de cobro: atribuir sin código.
    if (renovacion.concept && !cobroPorSenal && !cobroPorCreador) {
      logEvent("asistente.renovar_receipt_sin_codigo", {
        actor: `user:${input.user.username}`,
        user_name: renovacion.concept.userName,
        concept: renovacion.concept.code,
        via: activeConcepts.length === 1 ? "concepto_unico" : "importe",
      })
      return registrarComprobanteConConcepto({
        user: input.user,
        message: input.message,
        channel: input.channel,
        concept: renovacion.concept,
        ticket,
        bytes,
        preextracted: extraccion,
      })
    }
    // Conflicto débil-débil: renovación única Y cobro abierto del propio
    // usuario — no se adivina (el reenvío del comprobante de un pagador de
    // SPEILink y el pago de la renovación propia caen aquí igual).
    if (renovacion.concept && cobroPorCreador) {
      const reply = [
        "Este comprobante podría ser el pago de tu renovación o el pago de uno de tus cobros de SPEILink: **no lo asigno sin el código para no confundir pagos**. No se creó ninguna orden y no se cobró nada.",
        "",
        "Tus conceptos de pago activos este mes:",
        listaConceptos(activeConcepts),
        "",
        "Reenvía el comprobante **junto con el código** correspondiente: el de tu concepto de pago (mensaje con el código + adjunto) para la renovación, o el CÓDIGO del cobro (las 4 letras del enlace) para un cobro de SPEILink.",
      ].join("\n")
      await persistTurns({
        userId: input.user.id,
        message: input.message,
        reply,
        attachments: input.attachments,
        channel: input.channel,
      })
      return reply
    }
    // 3. Renovación imposible/ambigua + cobro atribuible por creador
    // (reenvío del comprobante de su pagador): delegar como siempre.
    if (renovacion.concept === null && cobroPorCreador) {
      const delegada = await delegarAOrdenDePago(
        input,
        conceptoImpreso,
        ticket,
        bytes,
        extraccion,
        true
      )
      if (delegada !== null) return delegada
    }
    const cobrosAbiertos = await listActivePaymentOrdersOfCreator(
      input.user.id
    ).catch(() => [])
    const ambigua = renovacion.concept === null && renovacion.ambigua
    const reply = ambigua
      ? [
          "Tienes **varios conceptos de pago activos** este mes y el comprobante no trae (o trae otro) concepto de pago: **no lo asigno sin el código para no confundir pagos**. No se creó ninguna orden y no se cobró nada.",
          "",
          "Tus conceptos de pago activos este mes:",
          listaConceptos(activeConcepts),
          "",
          "Reenvía el comprobante **junto con el código** del concepto (mensaje con el código + adjunto), o genera uno nuevo con `/tv3<usuario>` (ej. `/tv3baltazar`).",
        ].join("\n")
      : [
          conceptoImpreso
            ? `El comprobante trae el concepto de pago «${conceptoImpreso}», que **no corresponde a ningún concepto activo tuyo**. No se creó ninguna orden y no se cobró nada.`
            : "El comprobante no trae un concepto de pago legible y no pude identificar a qué renovación pertenece. No se creó ninguna orden.",
          "",
          "Tus conceptos de pago activos este mes:",
          listaConceptos(activeConcepts),
          "",
          "El concepto de pago ya no es obligatorio: si tienes UN solo concepto activo puedes reenviar el comprobante solo y lo atribuyo. Con varios, reenvíalo **junto con el código** del concepto (mensaje con el código + adjunto), o genera uno nuevo con `/tv3<usuario>` (ej. `/tv3baltazar`). Si el pago fue real con un concepto ya usado, contacta al administrador.",
          ...(cobrosAbiertos.length > 0
            ? [
                "",
                "Si este comprobante es el pago de tu cliente de SPEILink (un link o tu QR de cobro), reenvíame el comprobante junto con el CÓDIGO del cobro (las 4 letras del enlace) y lo valido aquí mismo, o márcalo pagado en **Módulos → SPEILink** cuando veas el depósito en tu cuenta.",
              ]
            : []),
        ].join("\n")
    await persistTurns({
      userId: input.user.id,
      message: input.message,
      reply,
      attachments: input.attachments,
      channel: input.channel,
    })
    return reply
  }

  if (extraccion === null && activeConcepts.length !== 1) {
    // Lector caído y ambigüedad de conceptos: no hay forma segura de ligar
    // la orden. Guía sin crear nada (el reintento o el sheet resuelven).
    const reply = [
      "No pude leer el comprobante en este momento (el verificador no está disponible).",
      "",
      "Tus conceptos de pago activos este mes:",
      listaConceptos(activeConcepts),
      "",
      "Vuelve a intentar el envío en unos minutos o regístralo por **Clientes → renovar → Transferencia**.",
    ].join("\n")
    await persistTurns({
      userId: input.user.id,
      message: input.message,
      reply,
      attachments: input.attachments,
      channel: input.channel,
    })
    return reply
  }

  // Concepto a ligar: descubierto del comprobante, o el ÚNICO activo cuando
  // el lector falló (la orden queda en revisión manual, nunca se pierde), o
  // el atribuido SIN código (concepto libre: único activo o importe único).
  const concept =
    candidate ??
    (extraccion === null && activeConcepts.length === 1
      ? activeConcepts[0]
      : null)
  if (!concept) return null
  return registrarComprobanteConConcepto({
    user: input.user,
    message: input.message,
    channel: input.channel,
    concept,
    ticket,
    bytes,
    preextracted: extraccion,
  })
}

/**
 * Cola común de los caminos de atribución (código impreso, concepto
 * único/importe único sin código, lector caído con concepto único): persiste
 * el turno del usuario con su comprobante ANTES de crear la orden (el
 * archivo y el intento quedan en la historia pase lo que pase), corre la
 * revisión y persiste la respuesta. Los bytes y la extracción ya están en
 * mano del llamador (una sola lectura y una sola llamada de visión).
 */
async function registrarComprobanteConConcepto(input: {
  user: AuthUser
  message: string
  channel: AssistantChannel
  concept: ActiveConceptByCode
  ticket: AssistantAttachmentMeta
  bytes: Uint8Array
  preextracted: ExtraccionLLM | null
}): Promise<string> {
  // El turno del usuario (con su comprobante) se persiste ANTES de crear la
  // orden: el archivo y el intento quedan en la historia pase lo que pase.
  await appendConversationMessage({
    userId: input.user.id,
    role: "user",
    content: input.message,
    channel: input.channel,
    attachments: [input.ticket],
  })

  let reply: string
  try {
    reply = await registrarYRevisar({
      user: input.user,
      concept: input.concept,
      ticket: input.ticket,
      bytes: input.bytes,
      preextracted: input.preextracted ?? undefined,
    })
  } catch (error) {
    logEvent("asistente.renovar_receipt_error", {
      actor: `user:${input.user.username}`,
      user_name: input.concept.userName,
      concept: input.concept.code,
      error: error instanceof Error ? error.message : String(error),
    })
    reply = `No pude registrar el comprobante en este momento (${
      error instanceof Error ? error.message : "error inesperado"
    }). El concepto **${input.concept.code}** (${input.concept.userName}) sigue activo: vuelve a intentarlo en unos minutos; si el problema persiste, avisa al administrador.`
  }

  await appendConversationMessage({
    userId: input.user.id,
    role: "assistant",
    content: reply,
    channel: input.channel,
  })
  return reply
}

/**
 * Adjunto SIN mensaje de un usuario SIN conceptos de renovación activos: no
 * hay renovación que pagar, pero el remitente puede ser PAGADOR de un cobro
 * abierto (nota digital o link: abrió su folio desde ese número y quedó
 * ligado) o CREADOR de un cobro abierto que reenvía el comprobante de su
 * cliente. Antes este turno NO se interceptaba y el comprobante caía al
 * modelo de chat: la nota seguía pendiente, llegaba el recordatorio de
 * «¿ya pagaste?» y jamás se entregaba el ticket — la delegación a órdenes
 * de pago solo corría de rebote, mientras el usuario conservara algún
 * concepto de renovación activo (caso 4HHC/PXV3).
 *
 * El cobro abierto se comprueba en BD ANTES de gastar visión: sin nada que
 * pagar ni cobrar el turno sigue su curso normal sin costo extra. El pago
 * libre del QR fijo no cuenta como pagador (lo atiende su propio canal por
 * teléfono). Sin lectura o con un archivo que no es comprobante tampoco se
 * intercepta.
 */
async function handleComprobanteSinConceptos(input: {
  user: AuthUser
  message: string
  attachments: readonly AssistantAttachmentMeta[]
  channel: AssistantChannel
  phone: string | null
}): Promise<string | null> {
  if (input.attachments.length !== 1 || !input.phone) return null
  const [delTelefono, propias] = await Promise.all([
    findActivePaymentOrdersByPayerPhone(input.phone).catch(() => []),
    listActivePaymentOrdersOfCreator(input.user.id).catch(() => []),
  ])
  const esPagador = delTelefono.some((order) => order.origin !== "qr")
  if (!esPagador && propias.length === 0) return null

  // El escaneo consume API de visión: sin cupo el turno sigue su curso
  // normal del chat (el cobro se resuelve por el chat del pagador o a mano).
  if (!checkRateLimitReceiptScan(input.user.id)) return null

  const ticket = input.attachments[0]
  const file = await getUserFile(input.user.id, ticket.fileId).catch(() => null)
  if (!file) return null
  const bytes = await readFile(userFilePath(file)).catch(() => null)
  if (bytes === null) return null

  let extraccion: ExtraccionLLM | null = null
  try {
    extraccion = await extraerComprobanteDeArchivo({
      bytes,
      mimeType: ticket.mimeType,
    })
  } catch (error) {
    logEvent("asistente.renovar_scan_error", {
      actor: `user:${input.user.username}`,
      file_id: ticket.fileId,
      error: error instanceof Error ? error.message : String(error),
    })
  }
  // Sin lectura, o un archivo que no es un comprobante: nada que delegar.
  if (extraccion === null || !extraccion.esComprobante) return null

  return delegarAOrdenDePago(
    input,
    extraccion.datos?.concepto ?? null,
    ticket,
    bytes,
    extraccion,
    true
  )
}

/** Guía del paso 3 cuando llega el código sin comprobante. */
function textConceptoSinComprobante(input: {
  code: string
  userName: string
  amount: number | null
}): string {
  return [
    `El concepto de pago **${input.code}** está activo para **${input.userName}**${input.amount !== null ? ` (importe: **${money(input.amount)}**)` : ""}.`,
    "",
    "Cuando tengas el comprobante de la transferencia, **adjúntalo aquí SIN escribir mensaje (solo el archivo)**: lo escaneo y verifico fecha del mes, importe y beneficiario (el concepto impreso me ayuda a identificar tu pago) y aplico la renovación.",
  ].join("\n")
}
