import {
  LEALTAD_INVITACION_VERSION,
  invitacionVigente,
  parseRespuestaLealtad,
  textoBajaLealtad,
  textoRechazoLealtad,
} from "@/lib/lealtad"
import { textoBienvenidaLealtadV2, textoInvitacionLealtadV2 } from "@/lib/recompensas"
import {
  findActivePaymentOrdersByPayerPhone,
  type PaymentOrder,
} from "@/server/links-pago/repository"
import { resolvePaymentOrderWhatsAppNumber } from "@/server/links-pago/wa-link"
import { shouldMirrorToUser } from "@/server/whatsapp/tenant-routing"
import {
  WHATSAPP_KIND_LOYALTY_INVITE,
  enqueueWhatsAppForPhone,
} from "@/server/whatsapp/service"
import { normalizePaymentOrderPayerName } from "@/lib/links-pago"
import {
  nombreNegocioDelTenant,
  puntosDeOrden,
} from "@/server/recompensas/service"
import { consultarSaldo, obtenerConfig } from "@/server/recompensas/repository"

import {
  answerInvitation,
  createInvitation,
  getMemberByPhone,
  unsubscribeMember,
  type LoyaltyMember,
} from "./repository"

/*
 * Servicio del plan de LEALTAD (captación por WhatsApp tras pago de una
 * nota digital del módulo Pedidos). Dos piezas:
 *
 *  - `maybeInviteLoyalty`: la invitación se engancha DENTRO de
 *    `entregarTicketCompraAlPagador` — la única función por la que pasan las
 *    TRES vías de confirmación de una nota (depósito, tarjeta y aprobación
 *    manual), todas ya bajo runWithTenant del tenant de la orden — y solo se
 *    llama para `origin === 'nota'` con pagador ligado. Un solo punto cubre
 *    el alcance y garantiza el orden ticket → invitación en `wa_outbox`.
 *  - `maybeHandleLoyaltyReply`: el interceptor de la respuesta vive en el
 *    CUELLO ÚNICO del socket (`handleIncomingMessage`, tras la guarda
 *    `isAgentSender` y antes de `findUserByWhatsAppPhone`): en el legado un
 *    pagador cliente FlujoTV jamás llega a la rama de pagos y un usuario
 *    registrado pasa por el agente — solo el cuello cubre los cuatro caminos
 *    (legacy/negocio × usuario/pagador).
 *
 * El dígito `1`/`2` NUNCA puede tapar el menú de pago (SPEI/tarjeta de la
 * nota): al enviar no se invita si el teléfono tiene CUALQUIER orden activa,
 * y al responder el dígito se le devuelve el turno a la rama de pagos.
 */

function maskPhone(phone: string): string {
  return phone.length <= 4 ? phone : `${phone.slice(0, 3)}•••${phone.slice(-3)}`
}

/**
 * Invita al pagador de una NOTA recién pagada a unirse al Plan de Lealtad.
 * Nunca lanza: un fallo de lealtad jamás rompe la entrega del ticket.
 * Pasos: alcance (`nota` + pagador ligado) → supresión auto-chat (el
 * teléfono no puede ser el número del canal del tenant) → sin órdenes
 * activas del teléfono (el `1`/`2` del menú de pago manda) → INSERT único
 * (una invitación por teléfono para siempre; si ya había fila, salir) →
 * encolar el mensaje con kind `loyalty_invite` (sin link al panel).
 */
export async function maybeInviteLoyalty(order: PaymentOrder): Promise<void> {
  try {
    if (order.origin !== "nota" || !order.payerPhone) return

    const canal = await resolvePaymentOrderWhatsAppNumber(order.tenantId)
    if (!shouldMirrorToUser({ userPhone: order.payerPhone, tenantNumber: canal })) {
      return
    }

    const activas = await findActivePaymentOrdersByPayerPhone(order.payerPhone)
    if (activas.length > 0) return

    const created = await createInvitation({
      phone: order.payerPhone,
      ownerUserId: order.creatorUserId,
      orderId: order.id,
      version: LEALTAD_INVITACION_VERSION,
    })
    if (!created) return

    // v2: la invitación explica el programa de PUNTOS vigente (Recompensas).
    // Lecturas best-effort: un fallo aquí degrada al texto sin puntos y
    // jamás rompe la invitación.
    const [config, abono] = await Promise.all([
      obtenerConfig().catch(() => null),
      puntosDeOrden(order.id),
    ])
    const encolado = await enqueueWhatsAppForPhone({
      userId: order.creatorUserId,
      phone: order.payerPhone,
      kind: WHATSAPP_KIND_LOYALTY_INVITE,
      title: "Plan de Lealtad",
      body: textoInvitacionLealtadV2({
        puntosGanados: abono?.puntos ?? 0,
        programaActivo: config?.activo === true,
        mxnPorPunto: config?.mxnPorPunto ?? 10,
      }),
    })
    if (!encolado) {
      console.error(
        JSON.stringify({
          ts: new Date().toISOString(),
          error: `lealtad: invite_error ${order.code}: fila creada sin encolar`,
        })
      )
      return
    }
    console.info(
      JSON.stringify({
        ts: new Date().toISOString(),
        event: "lealtad.invite",
        phone: maskPhone(order.payerPhone),
        order_id: order.id,
        code: order.code,
        version: LEALTAD_INVITACION_VERSION,
      })
    )
  } catch (error) {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        error: `lealtad: invite_error ${order.code}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      })
    )
  }
}

/** Resultado del interceptor de respuesta. */
export interface LoyaltyReplyResult {
  /** true = el turno SE APROPIA (lealtad respondió o consume en silencio). */
  handled: boolean
  /** Textos a enviar; vacío = silencio consumido (el LLM no contesta). */
  texts: string[]
}

/**
 * Atiende la respuesta del pagador a la invitación (o su BAJA tardía).
 *
 * Reglas:
 *  - Dígito `1`/`2` con UNA nota ACTIVA del teléfono → no actúa: es el menú
 *    de pago y el turno sigue su curso (la invitación solo nace sin órdenes
 *    activas, pero el pagador puede haber abierto otra después).
 *  - Sin fila de miembro → no actúa (el turno sigue su curso normal).
 *  - `acepta`/`rechaza` con invitación vigente → registra y responde.
 *    Si el UPDATE no tocó filas (carrera o vencida) → silencio consumido:
 *    el LLM jamás contesta un `1` viejo.
 *  - `baja` con fila `invited`/`active` → da de baja y confirma; con
 *    `declined`/`unsubscribed` → silencio consumido.
 *  - Cualquier respuesta reconocida sin invitación pendiente → silencio
 *    consumido (evita que el agente LLM responda palabras sueltas).
 */
export async function maybeHandleLoyaltyReply(input: {
  phone: string
  text: string
  respuesta: ReturnType<typeof parseRespuestaLealtad>
  pushName?: string | null
}): Promise<LoyaltyReplyResult> {
  const respuesta = input.respuesta ?? parseRespuestaLealtad(input.text)
  if (!respuesta) return { handled: false, texts: [] }

  try {
    // El dígito manda al menú de pago: si el teléfono tiene una nota activa,
    // el `1`/`2` es SU elección (SPEI/tarjeta), no la de lealtad.
    if (respuesta === "acepta" || respuesta === "rechaza") {
      const dígito = input.text.trim().match(/^[.,\s]*([12])[.,\s]*$/)
      if (dígito) {
        const activas = await findActivePaymentOrdersByPayerPhone(input.phone)
        if (activas.length > 0) return { handled: false, texts: [] }
      }
    }

    const member = await getMemberByPhone(input.phone)
    if (!member) return { handled: false, texts: [] }

    if (respuesta === "baja") {
      if (member.status === "invited" || member.status === "active") {
        const updated = await unsubscribeMember({
          phone: input.phone,
          answerText: input.text,
        })
        if (updated) {
          logAnswer("lealtad.unsubscribe", updated, input)
          return { handled: true, texts: [textoBajaLealtad()] }
        }
        // Carrera (otro turno acaba de procesarla): silencio consumido.
        return { handled: true, texts: [] }
      }
      return { handled: true, texts: [] }
    }

    if (member.status !== "invited" || !invitacionVigente(member.invitedAt, new Date())) {
      // Sin invitación pendiente: nada que aceptar ni rechazar — el texto
      // reconocido se consume en silencio para no alimentar al LLM.
      return { handled: true, texts: [] }
    }

    const updated = await answerInvitation({
      phone: input.phone,
      status: respuesta === "acepta" ? "active" : "declined",
      answerText: input.text,
      name: normalizePaymentOrderPayerName(input.pushName),
    })
    if (!updated) {
      // Carrera o invitación vencida entre la lectura y el UPDATE: silencio.
      return { handled: true, texts: [] }
    }
    logAnswer(
      respuesta === "acepta" ? "lealtad.answer" : "lealtad.decline",
      updated,
      input
    )
    if (respuesta !== "acepta") {
      return { handled: true, texts: [textoRechazoLealtad()] }
    }
    // v2: la bienvenida explica la regla de puntos vigente (sin prometer
    // «pronto»). Lecturas best-effort: fallo → texto genérico sin regla.
    const [config, saldo, negocio] = await Promise.all([
      obtenerConfig().catch(() => null),
      consultarSaldo(member.phone).catch(() => null),
      nombreNegocioDelTenant().catch(() => null),
    ])
    return {
      handled: true,
      texts: [
        textoBienvenidaLealtadV2({
          negocio,
          puntos: saldo?.puntos ?? 0,
          mxnPorPunto: config?.mxnPorPunto ?? 10,
          programaActivo: config?.activo === true,
        }),
      ],
    }
  } catch (error) {
    // Fallo de infraestructura: NO responder (el turno se pierde sin
    // respuesta falsa) pero tampoco romper el socket.
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        error: `lealtad: reply_error ${maskPhone(input.phone)}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      })
    )
    return { handled: true, texts: [] }
  }
}

/** Bitácora JSON de la respuesta (teléfono enmascarado, estado resultante). */
function logAnswer(
  event: string,
  member: LoyaltyMember,
  input: { phone: string; text: string }
): void {
  console.info(
    JSON.stringify({
      ts: new Date().toISOString(),
      event,
      phone: maskPhone(input.phone),
      status: member.status,
      text: input.text.slice(0, 40),
    })
  )
}
