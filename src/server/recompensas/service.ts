import {
  estadoDisponibilidad,
  parseConsultaRecompensas,
  textoCatalogoRecompensas,
  textoSaldoRecompensas,
  type ItemCatalogoTexto,
} from "@/lib/recompensas"
import { canonicalWhatsAppDigits } from "@/server/whatsapp/config"
import { effectiveDbContext, findTenantById } from "@/server/tenant/context"
import type { PaymentOrder } from "@/server/links-pago/repository"

import {
  acreditarPuntosDeOrden,
  abonoDeOrden,
  consultarSaldo,
  esMiembroLealtad,
  listarCatalogo,
  obtenerConfig,
  type AcreditacionResultado,
} from "./repository"

/*
 * Servicio de RECOMPENSAS: el puente entre el ledger (repositorio) y los
 * tres enganches del ciclo — la entrega del ticket de una nota pagada
 * (acreditación), el documento del ticket (lectura best-effort) y la
 * consulta por WhatsApp (frases cerradas). El nombre del negocio en los
 * textos es best-effort (tenant del contexto; cae a genérico sin romper).
 */

function maskPhone(phone: string): string {
  return phone.length <= 4 ? phone : `${phone.slice(0, 3)}•••${phone.slice(-3)}`
}

/** Nombre del tenant del contexto actual; null si no resuelve. */
export async function nombreNegocioDelTenant(): Promise<string | null> {
  try {
    const context = await effectiveDbContext()
    if (!context || context.platform || !context.tenantId) return null
    const tenant = await findTenantById(context.tenantId).catch(() => null)
    return tenant?.name?.trim() || null
  } catch {
    return null
  }
}

/**
 * Acreditación TRANQUILA: envuelve `acreditarPuntosDeOrden` con try/catch +
 * log `recompensas.acreditar_error`. JAMÁS rompe la entrega del ticket ni la
 * confirmación del pago: un fallo del programa de puntos no puede cobrarle
 * al comprador un error ajeno.
 */
export async function acreditarPuntosDeOrdenQuiet(
  order: Pick<PaymentOrder, "id" | "code" | "payerPhone" | "amountMxn">
): Promise<AcreditacionResultado | null> {
  try {
    const resultado = await acreditarPuntosDeOrden(order)
    if (resultado && resultado.puntos > 0) {
      console.info(
        JSON.stringify({
          ts: new Date().toISOString(),
          event: "recompensas.acreditado",
          order_id: order.id,
          code: order.code,
          phone: order.payerPhone ? maskPhone(order.payerPhone) : null,
          puntos: resultado.puntos,
          saldo: resultado.saldo,
        })
      )
    }
    return resultado
  } catch (error) {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        error: `recompensas.acreditar_error ${order.code}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      })
    )
    return null
  }
}

/** Lectura best-effort del abono de una orden (para el ticket). */
export async function puntosDeOrden(
  orderId: string
): Promise<AcreditacionResultado | null> {
  return abonoDeOrden(orderId).catch(() => null)
}

/** Resultado del interceptor de consultas por WhatsApp. */
export interface ConsultaRecompensasResultado {
  /** true = el turno SE APROPIA (la consulta se respondió o se consumió). */
  handled: boolean
  /** Textos a enviar; vacío = silencio consumido. */
  texts: string[]
}

/**
 * Consulta de saldo/catálogo por WhatsApp (SOLO consulta, sin mensajes
 * proactivos). Fail-closed en las tres puertas:
 *  - frase no reconocida → el turno sigue su curso (jamás secuestra);
 *  - programa apagado → no responde (sin el programa, «puntos» puede ser
 *    cualquier cosa);
 *  - teléfono sin monedero Y sin fila de lealtad → no responde (un
 *    desconocido que teclea «saldo» no merece respuesta).
 */
export async function maybeHandleRecompensasQuery(input: {
  phone: string
  text: string
}): Promise<ConsultaRecompensasResultado> {
  const consulta = parseConsultaRecompensas(input.text)
  if (!consulta) return { handled: false, texts: [] }

  try {
    const config = await obtenerConfig()
    if (!config || !config.activo) return { handled: false, texts: [] }

    const phone = canonicalWhatsAppDigits(
      input.phone.replace(/[^\d]/g, "")
    )
    const saldo = await consultarSaldo(phone)
    if (!saldo) {
      const miembro = await esMiembroLealtad(input.phone).catch(() => false)
      if (!miembro) return { handled: false, texts: [] }
    }

    const negocio = await nombreNegocioDelTenant()

    if (consulta === "saldo") {
      return {
        handled: true,
        texts: [
          textoSaldoRecompensas({
            puntos: saldo?.puntos ?? 0,
            mxnPorPunto: config.mxnPorPunto,
            negocio,
          }),
        ],
      }
    }

    const { items, hoyIso } = await listarCatalogo()
    const texto: ItemCatalogoTexto[] = items.map((item) => ({
      nombre: item.nombre,
      puntos: item.puntos,
      disponible: estadoDisponibilidad(item, {
        hoyIso,
        stock: item.stock,
        articuloActivo: item.articuloActivo,
      }).disponible,
    }))
    return {
      handled: true,
      texts: [textoCatalogoRecompensas(texto, { negocio })],
    }
  } catch (error) {
    // Fallo de infraestructura: NO responder (sin respuesta falsa) pero
    // tampoco romper el socket. El turno se pierde sin contestación.
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        error: `recompensas.query_error ${maskPhone(input.phone)}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      })
    )
    return { handled: true, texts: [] }
  }
}
