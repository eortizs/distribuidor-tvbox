import {
  PEOPLECHAT_MAX_TOKENS,
  PEOPLECHAT_OPENROUTER_URL,
  PEOPLECHAT_TIMEOUT_MS,
  construirPromptSistema,
  limpiarRespuestaModelo,
  normalizarSolicitudChat,
  resolverModeloPeopleCheck,
  textoCorreccionVigencia,
  textoRespaldoVigente,
  validarRespuestaVigente,
  type MensajeChat,
} from "@/lib/peoplecheck-chat"
import { AppError } from "@/server/umejson/types"

import { obtenerContextoVigente } from "./conocimiento"

/*
 * Servicio del asistente de PeopleCheck (peoplecheck.app). Público, sin
 * sesión ni BD: solo lee el conocimiento vigente del sitio, consulta al modelo
 * de OpenRouter configurado en MODELO_PEOPLECHECK (fallback ASISTENTE_MODEL) y
 * valida la respuesta contra los datos oficiales actuales. Si el modelo cita
 * una promoción apagada o un importe fuera de la Tabla Oficial, reintenta una
 * vez con la corrección y, si persiste, responde un texto seguro con enlaces.
 */

export interface RespuestaAsistentePeopleCheck {
  reply: string
  actualizadoEn: string
  huella: string
  fuente: "sitio+estructura" | "solo_estructura"
}

function logEvento(event: string, fields: Record<string, unknown>): void {
  console.info(
    JSON.stringify({ ts: new Date().toISOString(), event, ...fields })
  )
}

interface PeticionModelo {
  apiKey: string
  modelo: string
  systemPrompt: string
  mensajes: MensajeChat[]
  signal?: AbortSignal
}

async function pedirModeloOpenRouter({
  apiKey,
  modelo,
  systemPrompt,
  mensajes,
  signal,
}: PeticionModelo): Promise<string> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), PEOPLECHAT_TIMEOUT_MS)
  timeout.unref?.()
  const onAbort = () => controller.abort()
  if (signal?.aborted) controller.abort()
  else signal?.addEventListener("abort", onAbort, { once: true })

  let payload: unknown
  try {
    const upstream = await fetch(PEOPLECHAT_OPENROUTER_URL, {
      method: "POST",
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://peoplecheck.app",
        "X-Title": "Asistente PeopleCheck",
      },
      body: JSON.stringify({
        model: modelo,
        messages: [
          { role: "system", content: systemPrompt },
          ...mensajes.map((m) => ({ role: m.role, content: m.content })),
        ],
        temperature: 0.2,
        max_tokens: PEOPLECHAT_MAX_TOKENS,
        reasoning: { exclude: true },
      }),
    })
    if (!upstream.ok) {
      logEvento("peoplecheck.chat_upstream_error", {
        status: upstream.status,
      })
      throw new AppError(
        upstream.status === 429 ? 503 : 502,
        "asistente_no_disponible",
        "El asistente no está disponible en este momento. Inténtalo de nuevo en unos minutos."
      )
    }
    try {
      payload = await upstream.json()
    } catch {
      throw new AppError(
        502,
        "asistente_respuesta_invalida",
        "El asistente no devolvió una respuesta utilizable. Inténtalo de nuevo."
      )
    }
  } catch (error) {
    if (error instanceof AppError) throw error
    throw new AppError(
      504,
      "asistente_tiempo_agotado",
      "El asistente tardó demasiado en responder. Inténtalo de nuevo."
    )
  } finally {
    clearTimeout(timeout)
    signal?.removeEventListener("abort", onAbort)
  }

  const contenido = (
    payload as { choices?: { message?: { content?: unknown } }[] }
  )?.choices?.[0]?.message?.content
  if (typeof contenido !== "string" || !contenido.trim()) {
    throw new AppError(
      502,
      "asistente_respuesta_invalida",
      "El asistente no devolvió una respuesta utilizable. Inténtalo de nuevo."
    )
  }
  return limpiarRespuestaModelo(contenido)
}

export async function atenderConsultaPeopleCheck(
  payload: unknown,
  signal?: AbortSignal
): Promise<RespuestaAsistentePeopleCheck> {
  const normalizado = normalizarSolicitudChat(payload)
  if (!normalizado.ok) {
    throw new AppError(422, normalizado.code, normalizado.message)
  }

  const { apiKey, modelo } = resolverModeloPeopleCheck(process.env)
  if (!apiKey || !modelo) {
    logEvento("peoplecheck.chat_no_configurado", {})
    throw new AppError(
      503,
      "asistente_no_configurado",
      "El asistente no está disponible en este momento. Inténtalo más tarde."
    )
  }

  const inicio = Date.now()
  const contexto = await obtenerContextoVigente()
  const sistema = construirPromptSistema({
    contexto: contexto.texto,
    fechaCdmx: contexto.actualizadoEn,
  })

  let reply: string
  let validacion: "ok" | "corregida" | "respaldo" = "ok"
  let motivos: string[] = []
  let intentos = 0

  try {
    intentos = 1
    const primera = await pedirModeloOpenRouter({
      apiKey,
      modelo,
      systemPrompt: sistema,
      mensajes: normalizado.mensajes,
      signal,
    })
    const resultado1 = validarRespuestaVigente(primera, contexto.estado)
    if (resultado1.ok) {
      reply = primera
    } else {
      motivos = resultado1.motivos
      intentos = 2
      const sistemaCorregido = construirPromptSistema({
        contexto: contexto.texto,
        fechaCdmx: contexto.actualizadoEn,
        correccion: textoCorreccionVigencia(
          resultado1.motivos,
          contexto.estado
        ),
      })
      try {
        const segunda = await pedirModeloOpenRouter({
          apiKey,
          modelo,
          systemPrompt: sistemaCorregido,
          mensajes: normalizado.mensajes,
          signal,
        })
        const resultado2 = validarRespuestaVigente(segunda, contexto.estado)
        if (resultado2.ok) {
          reply = segunda
          validacion = "corregida"
        } else {
          motivos = resultado2.motivos
          reply = textoRespaldoVigente()
          validacion = "respaldo"
        }
      } catch {
        reply = textoRespaldoVigente()
        validacion = "respaldo"
      }
    }
  } catch (error) {
    logEvento("peoplecheck.chat_error", {
      motivo: error instanceof AppError ? error.code : "interno",
      ms: Date.now() - inicio,
      modelo,
      fuente: contexto.fuente,
      huella: contexto.huella.slice(0, 12),
    })
    throw error
  }

  logEvento("peoplecheck.chat_respuesta", {
    modelo,
    fuente: contexto.fuente,
    origen_corpus: contexto.origenCorpus,
    paginas_en_vivo: contexto.paginasEnVivo,
    paginas_fallidas: contexto.paginasFallidas,
    huella: contexto.huella.slice(0, 12),
    validacion,
    motivos: motivos.slice(0, 3).join(" | ").slice(0, 300),
    intentos,
    ms: Date.now() - inicio,
    mensajes: normalizado.mensajes.length,
  })

  return {
    reply,
    actualizadoEn: contexto.actualizadoEn,
    huella: contexto.huella.slice(0, 12),
    fuente: contexto.fuente,
  }
}
