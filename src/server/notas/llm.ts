import { limpiarTituloLLM, NOTA_BODY_MAX, NOTAS_TITULO_LLM_MIN } from "@/lib/notas"
import { AppError } from "@/server/umejson/types"

/*
 * Redacción del título de una nota con un LLM vía OpenRouter (misma clave y
 * patrón que el intérprete de Lista de compras). Es un paso de solo lectura:
 * recibe el texto del borrador y devuelve UN título en español. Nunca escribe
 * la base ni recibe credenciales o identidad más allá del id para el tope de
 * ritmo. Sin modelo configurado o con el proveedor caído, el editor conserva
 * el título provisional local (primera línea) — el módulo nunca se bloquea
 * por el título.
 */

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions"

const RATE_LIMIT_MAX = 20
const RATE_LIMIT_WINDOW_MS = 60_000
const rateBuckets = new Map<string, { count: number; resetAt: number }>()

export function checkRateLimitTitulo(userId: string): boolean {
  const now = Date.now()
  if (rateBuckets.size > 1000) {
    for (const [key, bucket] of rateBuckets) {
      if (bucket.resetAt <= now) rateBuckets.delete(key)
    }
  }
  const bucket = rateBuckets.get(userId)
  if (!bucket || bucket.resetAt <= now) {
    rateBuckets.set(userId, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS })
    return true
  }
  bucket.count += 1
  return bucket.count <= RATE_LIMIT_MAX
}

/** Entrada del endpoint: texto con sustancia, dentro del tope de una nota. */
export function limpiarCuerpoTitulo(input: unknown): string | null {
  if (typeof input !== "string") return null
  const texto = input.trim()
  if (texto.length < NOTAS_TITULO_LLM_MIN || texto.length > NOTA_BODY_MAX) {
    return null
  }
  return texto
}

function buildSystemPrompt(): string {
  return [
    "Redactas el título de una nota para el módulo Notas del panel Distribuidor TVBox.",
    "Recibes el texto completo de la nota y devuelves UN título que capture su idea central.",
    "Reglas:",
    "1. Título breve: entre 3 y 60 caracteres, en español.",
    "2. Resume el propósito o el tema central (una acción, un pendiente, un recordatorio); NO copies la primera línea tal cual.",
    "3. Sin comillas de ningún tipo alrededor, sin punto final, sin etiquetas como «Título:», sin explicaciones.",
    "4. Si el texto ya ES un título claro y breve, devuélvelo tal cual (con mayúsculas y acentos corregidos si faltan).",
    "5. Si el texto es demasiado ambiguo para titularlo, devuelve la frase más representativa recortada.",
    "Responde SOLO el título, sin ningún otro texto.",
  ].join(" ")
}

/**
 * Pide el título al LLM. Falla con errores claros si el proveedor o el
 * modelo no están configurados, si se agota el tiempo o si la salida no es
 * utilizable; el cliente degrada al provisional local sin avisar.
 */
export async function generarTituloNota(
  texto: string,
  signal?: AbortSignal
): Promise<string> {
  const apiKey = process.env.OPENROUTER_API_KEY
  const model =
    process.env.NOTAS_TITULO_MODEL ??
    process.env.LISTA_COMPRAS_MODEL ??
    process.env.ASISTENTE_MODEL
  if (!apiKey || !model) {
    throw new AppError(
      500,
      "llm_not_configured",
      "La redacción del título no está configurada en el servidor (falta OPENROUTER_API_KEY o el modelo)."
    )
  }

  // Para titular basta el inicio del texto; notas largas viajan recortadas.
  const contenido =
    texto.length > 1500 ? `${texto.slice(0, 1500)}…` : texto

  const upstreamAbort = new AbortController()
  const onClientAbort = () => upstreamAbort.abort()
  if (signal?.aborted) upstreamAbort.abort()
  else signal?.addEventListener("abort", onClientAbort, { once: true })
  const timeout = setTimeout(() => upstreamAbort.abort(), 20_000)
  timeout.unref?.()

  let upstream: Response
  try {
    upstream = await fetch(OPENROUTER_URL, {
      method: "POST",
      signal: upstreamAbort.signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: buildSystemPrompt() },
          {
            role: "user",
            content: `Texto de la nota:\n"""\n${contenido}\n"""`,
          },
        ],
        temperature: 0,
        // Holgado a propósito: el modelo del asistente razona antes de
        // responder y agota presupuestos cortos sin emitir contenido.
        max_tokens: 2000,
        // El razonamiento viene cifrado aparte; excluirlo deja el contenido
        // limpio y evita gastar tokens de salida en texto que no se usa.
        reasoning: { exclude: true },
      }),
    })
  } catch {
    throw new AppError(
      504,
      "llm_timeout",
      "La redacción del título tardó demasiado."
    )
  } finally {
    clearTimeout(timeout)
    signal?.removeEventListener("abort", onClientAbort)
  }

  if (!upstream.ok) {
    throw new AppError(
      502,
      "llm_error",
      "El servicio de títulos no respondió bien."
    )
  }

  let payload: unknown
  try {
    payload = await upstream.json()
  } catch {
    throw new AppError(502, "llm_error", "Respuesta no utilizable del servicio.")
  }
  const contenidoSalida = (
    payload as {
      choices?: { message?: { content?: unknown } }[]
    }
  )?.choices?.[0]?.message?.content
  if (typeof contenidoSalida !== "string" || !contenidoSalida.trim()) {
    throw new AppError(502, "llm_error", "El modelo no devolvió contenido.")
  }

  // Los modelos a veces razonan antes del título: queda la ÚLTIMA línea no
  // vacía (la respuesta final), nunca el razonamiento inicial.
  const renglones = contenidoSalida.trim().split("\n").filter((r) => r.trim())
  const titulo = limpiarTituloLLM(renglones[renglones.length - 1])
  if (!titulo) {
    throw new AppError(
      502,
      "llm_salida_invalida",
      "El modelo no devolvió un título utilizable."
    )
  }
  return titulo
}
