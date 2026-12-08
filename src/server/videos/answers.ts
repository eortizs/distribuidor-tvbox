/**
 * Entrega de respuestas del usuario (preguntas/aprobaciones) a fal Agent.
 *
 * El API solo PERSISTE la respuesta en la fila del turno (`guardarRespuesta`)
 * y responde 202; quien la envía a fal es este módulo, con dos disparadores
 * sobre la MISMA cola:
 *
 *   - `entregarRespuestasAhora`: la ruta lo dispara desacoplado justo
 *     después de guardar, así la respuesta llega a fal en milisegundos (con
 *     varios pendientes el usuario aprueba una tarjeta tras otra sin esperar
 *     el siguiente tick).
 *   - `entregarRespuestas`: el tick del runner (5 s), red de seguridad si fal
 *     estaba caído o el proceso murió entre el POST y la entrega.
 *
 * La entrega NO vive en `runTurn`: un turno que ya está siendo observado no
 * vuelve a pasar por ahí y su respuesta se quedaría sin entregar. La marca
 * `delivered_at` evita reenvíos; el set en vuelo evita dos envíos
 * simultáneos del mismo turno (ruta + tick).
 */

import { runWithTenant } from "@/server/tenant/context"
import { esRechazoPermanente, responder } from "@/server/videos/fal"
import {
  listarRespuestasSinEntregar,
  marcarRespuestaEntregada,
  marcarRespuestaFallida,
} from "@/server/videos/repository"

import type { AgentAnswer } from "@fal-ai/client"

/** Ventana de reintento de una respuesta sin entregar (minutos). */
export const RESPUESTA_REINTENTO_MINUTOS = 30

const globalForAnswers = globalThis as typeof globalThis & {
  __videosRespuestasEnVuelo?: Set<string>
}

function enVuelo(): Set<string> {
  return (globalForAnswers.__videosRespuestasEnVuelo ??= new Set<string>())
}

function logEvent(event: string, data: Record<string, unknown>): void {
  console.info(JSON.stringify({ ts: new Date().toISOString(), event, ...data }))
}

/** Entrega las respuestas pendientes de UN tenant (corre bajo su contexto). */
export async function entregarRespuestas(tenantId: string): Promise<void> {
  const vuelo = enVuelo()
  const pendientes = await listarRespuestasSinEntregar(
    tenantId,
    RESPUESTA_REINTENTO_MINUTOS
  )
  for (const pendiente of pendientes) {
    if (!pendiente.inputRequestId || !pendiente.answer) continue
    if (vuelo.has(pendiente.id)) continue
    vuelo.add(pendiente.id)
    try {
      await responder({
        responseId: pendiente.falResponseId,
        inputRequestId: pendiente.inputRequestId,
        answer: pendiente.answer as AgentAnswer,
      })
      await marcarRespuestaEntregada(pendiente.id, pendiente.inputRequestId)
      logEvent("videos.answer_delivered", {
        turn_id: pendiente.id,
        input_request_id: pendiente.inputRequestId,
      })
    } catch (error) {
      const motivo = error instanceof Error ? error.message : String(error)
      if (esRechazoPermanente(error)) {
        // Para siempre (solicitud ya contestada, turno que ya no espera
        // esa entrada…): no se reintenta cada tick durante 30 minutos.
        await marcarRespuestaFallida(
          pendiente.id,
          pendiente.inputRequestId,
          motivo
        ).catch(() => {})
        logEvent("videos.answer_delivery_rejected", {
          turn_id: pendiente.id,
          input_request_id: pendiente.inputRequestId,
          error: motivo.slice(0, 300),
        })
      } else {
        // fal caído o sin red: el tick lo reintenta dentro de la ventana.
        logEvent("videos.answer_delivery_failed", {
          turn_id: pendiente.id,
          input_request_id: pendiente.inputRequestId,
          error: motivo.slice(0, 300),
        })
      }
    } finally {
      vuelo.delete(pendiente.id)
    }
  }
}

/**
 * Disparo inmediato y DESACOPLADO desde la ruta: no espera la respuesta
 * HTTP ni la frena. Un fallo aquí no pierde la respuesta — el tick la retoma.
 * El contexto de tenant se fija aquí porque la continuación ya no cuenta con
 * el almacén de la petición.
 */
export function entregarRespuestasAhora(tenantId: string): void {
  void runWithTenant(tenantId, () => entregarRespuestas(tenantId)).catch(
    (error: unknown) => {
      logEvent("videos.answer_pump_error", {
        tenant_id: tenantId,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  )
}
