import { BLOG_POSTS } from "@/data/blog-posts"
import {
  PEOPLECHAT_MAX_TOKENS,
  PEOPLECHAT_OPENROUTER_URL,
  blogPostATexto,
  construirEstadoVigencia,
  datosConocimientoActuales,
  formatearFechaCdmx,
  textoCorreccionVigencia,
  type MensajeChat,
} from "@/lib/peoplecheck-chat"
import {
  VOZ_CONTEXTO_SESION_MAX_CHARS,
  VOZ_MAX_PREGUNTA_CHARS,
  construirContextoVoz,
  construirContextoVozSesion,
  construirPromptVoz,
  detectarCotizacion,
  elegirGuia,
  fraseCotizacion,
  textoCorreccionVoz,
  textoRespaldoVoz,
  validarRespuestaVoz,
} from "@/lib/peoplecheck-voz"
import { esBlogPostSlugValido } from "@/lib/peoplecheck-site"
import { AppError } from "@/server/umejson/types"

import { obtenerContextoVigente, obtenerRecorteEnVivoVoz } from "./conocimiento"

/*
 * Servicio de la delegación de voz de Celeste (PeopleCheck). El relay de voz
 * (proceso aparte) llama a este servicio cuando GPT-Live delega una pregunta:
 *  1. resuelve cotizaciones de forma determinista con la Tabla Oficial;
 *  2. arma el contexto compacto vigente (módulos + recorte en vivo de `/` y
 *     `/pricing` de la caché de conocimiento.ts) y la guía del blog que
 *     coincide con la pregunta;
 *  3. redacta con VOICE_RESPONSE_MODEL (OpenRouter) con timeout de 6 s y
 *     respaldo en MODELO_PEOPLECHECK;
 *  4. valida (vigencia + voz) y reintenta una vez con corrección;
 *  5. si nada pasa, responde el texto de respaldo sin importes.
 *
 * Sin audio ni transcripciones en logs: solo métricas.
 */

export const VOZ_TIMEOUT_REDACTOR_MS = 6000
export const VOZ_MAX_HISTORIAL_TURNOS = 6
export const VOZ_MAX_HISTORIAL_CHARS = 6000

export interface RespuestaDelegacionVoz {
  texto: string
  fuente: "precio" | "llm" | "respaldo"
  validacion: "determinista" | "ok" | "corregida" | "respaldo"
  intentos: number
  palabras: number
  avisos: string[]
  ms: number
  huella: string
  guiaSlug: string | null
}

function logEvento(event: string, fields: Record<string, unknown>): void {
  console.info(
    JSON.stringify({ ts: new Date().toISOString(), event, ...fields })
  )
}

export interface ContextoVozCompleto {
  texto: string
  huella: string
  actualizadoEn: string
  fuente: "sitio+estructura" | "solo_estructura"
  paginasEnVivo: number
}

/**
 * Contexto vigente COMPLETO para precargar en la sesión de GPT-Live: la
 * estructura (Tabla Oficial, promo, rutas y las 5 guías completas) más el
 * texto público leído en vivo de `/`, `/lite`, `/pro`, `/pricing` y `/blog`
 * con la caché de 60 s de `conocimiento.ts` (~48k caracteres). Si el sitio
 * público no responde, `obtenerContextoVigente` degrada a la estructura.
 */
export async function obtenerContextoVozCompleto(): Promise<ContextoVozCompleto> {
  const contexto = await obtenerContextoVigente()
  return {
    texto: contexto.texto,
    huella: contexto.huella,
    actualizadoEn: contexto.actualizadoEn,
    fuente: contexto.fuente,
    paginasEnVivo: contexto.paginasEnVivo,
  }
}

export interface ContextoVozSesionPanel {
  texto: string
  huella: string
  actualizadoEn: string
  fuente: "sitio+estructura" | "solo_estructura"
  paginasEnVivo: number
  recortado: boolean
}

export const VOZ_CONTEXTO_SESION_TOPE = VOZ_CONTEXTO_SESION_MAX_CHARS

/**
 * Contexto REDUCIDO para la sesión de voz (~10–12k chars): Tabla Oficial con
 * fórmula y ejemplos, notas de precios, promo, rutas y el ÍNDICE de guías (sin
 * cuerpos — el detalle se pide bajo demanda con la herramienta
 * `consultar_guia`). Combina el builder puro con el recorte en vivo de `/` y
 * `/pricing` (tope 1,000 chars c/u) de la caché de `conocimiento.ts`.
 */
export async function obtenerContextoVozReducido(): Promise<ContextoVozSesionPanel> {
  const datos = datosConocimientoActuales()
  const recorte = await obtenerRecorteEnVivoVoz(1000)
  const contexto = construirContextoVozSesion(datos, {
    textoEnVivo: recorte?.texto ?? null,
  })
  return {
    texto: contexto.texto,
    huella: contexto.huella,
    actualizadoEn: formatearFechaCdmx(new Date()),
    fuente: recorte ? "sitio+estructura" : "solo_estructura",
    paginasEnVivo: recorte?.paginas ?? 0,
    recortado: contexto.recortado,
  }
}

export interface GuiaVozPanel {
  slug: string
  titulo: string
  categoria: string
  texto: string
}

/**
 * Texto completo de una guía del blog para la herramienta `consultar_guia` de
 * la voz. Valida la forma del slug y su existencia contra `BLOG_POSTS`; null
 * si no existe (la ruta responde 404 sin oráculo).
 */
export function obtenerTextoGuiaVoz(slug: unknown): GuiaVozPanel | null {
  if (typeof slug !== "string") return null
  const normalizado = slug.trim().toLowerCase()
  if (!esBlogPostSlugValido(normalizado)) return null
  const post = BLOG_POSTS.find((candidato) => candidato.slug === normalizado)
  if (!post) return null
  return {
    slug: post.slug,
    titulo: post.titulo,
    categoria: post.categoria,
    texto: blogPostATexto(post),
  }
}

export function resolverModeloVoz(
  env: Record<string, string | undefined> = process.env
): { apiKey: string | null; modelo: string | null; respaldo: string | null } {
  const apiKey =
    (env.OPENROUTER_API_KEY_PEOPLECHECK ?? "").trim() ||
    (env.OPENROUTER_API_KEY ?? "").trim() ||
    null
  const modelo =
    (env.VOICE_RESPONSE_MODEL ?? "").trim() ||
    (env.MODELO_PEOPLECHECK ?? "").trim() ||
    (env.ASISTENTE_MODEL ?? "").trim() ||
    null
  const respaldo = (env.MODELO_PEOPLECHECK ?? "").trim() || null
  return { apiKey, modelo, respaldo }
}

export function normalizarHistorialVoz(
  historial: unknown
): MensajeChat[] {
  if (!Array.isArray(historial)) return []
  const salida: MensajeChat[] = []
  let total = 0
  for (const item of historial) {
    if (!item || typeof item !== "object") continue
    const { role, content } = item as { role?: unknown; content?: unknown }
    if (role !== "user" && role !== "assistant") continue
    if (typeof content !== "string") continue
    const texto = content.replace(/\s+/g, " ").trim().slice(0, 1500)
    if (!texto) continue
    if (total + texto.length > VOZ_MAX_HISTORIAL_CHARS) break
    total += texto.length
    salida.push({ role, content: texto })
  }
  return salida.slice(-VOZ_MAX_HISTORIAL_TURNOS)
}

interface PeticionRedactor {
  apiKey: string
  modelo: string
  sistema: string
  usuario: string
  signal?: AbortSignal
}

async function pedirRedactor({
  apiKey,
  modelo,
  sistema,
  usuario,
  signal,
}: PeticionRedactor): Promise<string> {
  if (signal?.aborted) {
    throw new Error("aborted")
  }
  const controller = new AbortController()
  const timeout = setTimeout(
    () => controller.abort(),
    VOZ_TIMEOUT_REDACTOR_MS
  )
  timeout.unref?.()
  const onAbort = () => controller.abort()
  signal?.addEventListener("abort", onAbort, { once: true })

  try {
    const response = await fetch(PEOPLECHAT_OPENROUTER_URL, {
      method: "POST",
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://peoplecheck.app",
        "X-Title": "Celeste Voz PeopleCheck",
      },
      body: JSON.stringify({
        model: modelo,
        messages: [
          { role: "system", content: sistema },
          { role: "user", content: usuario },
        ],
        temperature: 0.2,
        max_tokens: Math.min(PEOPLECHAT_MAX_TOKENS, 500),
        reasoning: { exclude: true },
      }),
    })
    if (!response.ok) {
      throw new Error(`openrouter_${response.status}`)
    }
    const payload = (await response.json().catch(() => null)) as {
      choices?: { message?: { content?: unknown } }[]
    } | null
    const contenido = payload?.choices?.[0]?.message?.content
    if (typeof contenido !== "string" || !contenido.trim()) {
      throw new Error("respuesta_vacia")
    }
    return contenido.trim()
  } finally {
    clearTimeout(timeout)
    signal?.removeEventListener("abort", onAbort)
  }
}

interface LlamadaRedactor {
  texto: string
  modelo: string
  intentos: number
}

async function redactarConRespaldo(input: {
  apiKey: string
  modelos: string[]
  sistema: string
  usuario: string
  signal?: AbortSignal
}): Promise<LlamadaRedactor> {
  let intentos = 0
  let ultimoError: unknown = null
  for (const modelo of input.modelos) {
    if (!modelo) continue
    intentos += 1
    try {
      const texto = await pedirRedactor({
        apiKey: input.apiKey,
        modelo,
        sistema: input.sistema,
        usuario: input.usuario,
        signal: input.signal,
      })
      return { texto, modelo, intentos }
    } catch (error) {
      ultimoError = error
      if (input.signal?.aborted) break
    }
  }
  throw ultimoError ?? new Error("sin_modelo")
}

export interface EntradaDelegacionVoz {
  pregunta: string
  historial?: unknown
  signal?: AbortSignal
}

export async function atenderDelegacionVoz(
  input: EntradaDelegacionVoz
): Promise<RespuestaDelegacionVoz> {
  const pregunta =
    typeof input.pregunta === "string"
      ? input.pregunta.replace(/\s+/g, " ").trim().slice(0, VOZ_MAX_PREGUNTA_CHARS)
      : ""
  if (!pregunta) {
    throw new AppError(
      422,
      "pregunta_invalida",
      "La pregunta de voz está vacía."
    )
  }

  const inicio = Date.now()
  const datos = datosConocimientoActuales()
  const estado = construirEstadoVigencia(datos)
  const historial = normalizarHistorialVoz(input.historial)

  // Ruta determinista de precios: sin LLM y sin riesgo de cifras inventadas.
  const cotizacion = detectarCotizacion(pregunta)
  if (cotizacion) {
    const texto = fraseCotizacion(datos, cotizacion.planId, cotizacion.empleados)
    const validacion = validarRespuestaVoz(texto, estado)
    if (validacion.ok) {
      const ms = Date.now() - inicio
      const palabras = texto.split(/\s+/).filter(Boolean).length
      logEvento("peoplecheck.voz_delegacion", {
        origen: "panel",
        ms,
        fuente: "precio",
        validacion: "determinista",
        intentos: 0,
        palabras,
      })
      return {
        texto,
        fuente: "precio",
        validacion: "determinista",
        intentos: 0,
        palabras,
        avisos: validacion.avisos,
        ms,
        huella: "",
        guiaSlug: null,
      }
    }
  }

  const guia = elegirGuia(pregunta, datos.posts)
  const recorte = await obtenerRecorteEnVivoVoz()
  const contexto = construirContextoVoz(datos, {
    guiaSlug: guia?.slug ?? null,
    textoEnVivo: recorte?.texto ?? null,
  })
  const fechaCdmx = formatearFechaCdmx(new Date())
  const { apiKey, modelo, respaldo } = resolverModeloVoz(process.env)

  let texto = textoRespaldoVoz()
  let fuente: RespuestaDelegacionVoz["fuente"] = "respaldo"
  let validacionFinal: RespuestaDelegacionVoz["validacion"] = "respaldo"
  let intentos = 0
  let avisos: string[] = []
  let modeloUsado: string | null = null
  let motivoRespaldo: string | null = null

  if (!apiKey || !modelo) {
    motivoRespaldo = "sin_modelo"
  } else {
    const modelos = Array.from(
      new Set([modelo, respaldo].filter((m): m is string => Boolean(m)))
    )
    const prompt = construirPromptVoz({
      contexto: contexto.texto,
      pregunta,
      historial,
      fechaCdmx,
    })

    try {
      const primera = await redactarConRespaldo({
        apiKey,
        modelos,
        sistema: prompt.sistema,
        usuario: prompt.usuario,
        signal: input.signal,
      })
      intentos += primera.intentos
      modeloUsado = primera.modelo
      const validacion1 = validarRespuestaVoz(primera.texto, estado)
      if (validacion1.ok) {
        texto = primera.texto
        fuente = "llm"
        validacionFinal = "ok"
        avisos = validacion1.avisos
      } else {
        avisos = validacion1.avisos
        const correccion = `${textoCorreccionVigencia(
          validacion1.motivos,
          estado
        )} ${textoCorreccionVoz(validacion1.motivos)}`
        const prompt2 = construirPromptVoz({
          contexto: contexto.texto,
          pregunta,
          historial,
          fechaCdmx,
          correccion,
        })
        try {
          const segunda = await redactarConRespaldo({
            apiKey,
            modelos,
            sistema: prompt2.sistema,
            usuario: prompt2.usuario,
            signal: input.signal,
          })
          intentos += segunda.intentos
          modeloUsado = segunda.modelo
          const validacion2 = validarRespuestaVoz(segunda.texto, estado)
          if (validacion2.ok) {
            texto = segunda.texto
            fuente = "llm"
            validacionFinal = "corregida"
            avisos = validacion2.avisos
          } else {
            motivoRespaldo = "validacion"
          }
        } catch (error) {
          motivoRespaldo =
            input.signal?.aborted === true
              ? "abortado"
              : error instanceof Error
                ? error.message
                : "error"
        }
      }
    } catch (error) {
      motivoRespaldo =
        input.signal?.aborted === true
          ? "abortado"
          : error instanceof Error
            ? error.message
            : "error"
    }
  }

  if (input.signal?.aborted) {
    throw new AppError(499, "voz_abortada", "La solicitud de voz fue cancelada.")
  }

  const ms = Date.now() - inicio
  const palabras = texto.split(/\s+/).filter(Boolean).length
  logEvento("peoplecheck.voz_delegacion", {
    origen: "panel",
    ms,
    fuente,
    validacion: validacionFinal,
    intentos,
    palabras,
    modelo: modeloUsado ?? modelo ?? undefined,
    guia: contexto.guiaSlug ?? undefined,
    huella: contexto.huella.slice(0, 12),
    recorte_en_vivo: recorte?.paginas ?? 0,
    avisos: avisos.slice(0, 2).join(" | ").slice(0, 160),
    motivo_respaldo: motivoRespaldo ?? undefined,
  })

  return {
    texto,
    fuente,
    validacion: validacionFinal,
    intentos,
    palabras,
    avisos,
    ms,
    huella: contexto.huella.slice(0, 12),
    guiaSlug: contexto.guiaSlug,
  }
}
