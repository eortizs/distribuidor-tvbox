import {
  construirConocimientoCompleto,
  construirConocimientoEstructurado,
  construirEstadoVigencia,
  datosConocimientoActuales,
  extraerTextoDeHtml,
  formatearFechaCdmx,
  huellaTexto,
  type ConocimientoVigente,
  type CorpusEnVivo,
  type EstadoVigenciaPeopleCheck,
} from "@/lib/peoplecheck-chat"
import { peoplecheckBaseUrl } from "@/lib/peoplecheck-site"

/*
 * Conocimiento VIGENTE del sitio PeopleCheck para el asistente:
 *
 *  1. Estructura derivada en cada petición de los MISMOS módulos que
 *     alimentan el sitio (precios, promo, rutas y guías completas).
 *  2. Texto público de las páginas del sitio leído en vivo por HTTP con una
 *     caché corta (60 s) y una huella sha256: cualquier cambio publicado en la
 *     web se refleja en la siguiente consulta sin tocar el prompt a mano.
 *
 * Si la lectura en vivo falla, se usa la última lectura reciente (hasta
 * 10 min, marcando su hora real) o solo la estructura — el asistente nunca
 * responde con precios o promesas inventadas.
 */

const PAGINAS_EN_VIVO = ["/", "/lite", "/pro", "/pricing", "/blog"] as const
const PAGINA_MAX_CHARS = 14_000
const CACHE_TTL_MS = 60_000
const CACHE_STALE_MAX_MS = 10 * 60_000
const FETCH_TIMEOUT_MS = 4_000

interface CacheCorpus {
  corpus: CorpusEnVivo
  fetchedAt: number
}

type OrigenCorpus = "vivo" | "cache_vigente" | "cache_temporal"

interface ResultadoCorpus {
  corpus: CorpusEnVivo
  origen: OrigenCorpus
  cambio: boolean
}

interface EstadoModulo {
  cache?: CacheCorpus
  enVuelo?: Promise<ResultadoCorpus | null>
}

const g = globalThis as unknown as { __peoplecheckChatCorpus?: EstadoModulo }
const estado: EstadoModulo = (g.__peoplecheckChatCorpus ??= {})

function logEvento(event: string, fields: Record<string, unknown>): void {
  console.info(
    JSON.stringify({ ts: new Date().toISOString(), event, ...fields })
  )
}

async function leerPagina(base: string, ruta: string): Promise<string | null> {
  try {
    const response = await fetch(`${base}${ruta}`, {
      headers: {
        accept: "text/html,application/xhtml+xml",
        "user-agent": "PeopleCheck-Asistente/1.0 (+https://peoplecheck.app)",
      },
      cache: "no-store",
      redirect: "follow",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    })
    if (!response.ok) return null
    const html = await response.text()
    const texto = extraerTextoDeHtml(html)
    if (texto.length < 100) return null
    return texto.slice(0, PAGINA_MAX_CHARS)
  } catch {
    return null
  }
}

async function leerCorpusEnVivo(): Promise<ResultadoCorpus | null> {
  const base = peoplecheckBaseUrl().replace(/\/+$/, "")
  const ahora = Date.now()
  const previo = estado.cache

  if (previo && ahora - previo.fetchedAt < CACHE_TTL_MS) {
    return { corpus: previo.corpus, origen: "cache_vigente", cambio: false }
  }

  if (!estado.enVuelo) {
    estado.enVuelo = (async () => {
      const lecturas = await Promise.all(
        PAGINAS_EN_VIVO.map(
          async (ruta): Promise<{ ruta: string; texto: string | null }> => ({
            ruta,
            texto: await leerPagina(base, ruta),
          })
        )
      )
      const exitosas = lecturas.filter(
        (lectura): lectura is { ruta: string; texto: string } =>
          lectura.texto !== null
      )
      if (exitosas.length === 0) return null
      const texto = exitosas
        .map(({ ruta, texto }) => `### Página ${ruta}\n${texto}`)
        .join("\n\n")
      const corpus: CorpusEnVivo = {
        texto,
        huella: huellaTexto(texto),
        paginas: exitosas.length,
        obtenidoEn: formatearFechaCdmx(new Date()),
      }
      const cambio = previo ? previo.corpus.huella !== corpus.huella : false
      estado.cache = { corpus, fetchedAt: Date.now() }
      if (cambio) {
        logEvento("peoplecheck.chat_corpus_actualizado", {
          huella: corpus.huella.slice(0, 12),
          paginas: corpus.paginas,
        })
      }
      return { corpus, origen: "vivo" as const, cambio }
    })().finally(() => {
      estado.enVuelo = undefined
    })
  }

  try {
    const resultado = await estado.enVuelo
    if (resultado) return resultado
  } catch {
    // cae al respaldo de caché/estructura
  }

  if (previo && ahora - previo.fetchedAt <= CACHE_STALE_MAX_MS) {
    return { corpus: previo.corpus, origen: "cache_temporal", cambio: false }
  }
  return null
}

export interface ContextoVigentePeopleCheck extends ConocimientoVigente {
  estado: EstadoVigenciaPeopleCheck
  origenCorpus: OrigenCorpus | null
  corpusCambio: boolean
  paginasFallidas: number
}

export interface RecorteVivoVoz {
  texto: string
  huella: string
  paginas: number
}

/**
 * Recorte en vivo de `/` y `/pricing` para la voz compacta de Celeste. Usa la
 * MISMA caché de 60 s (y el mismo fallback temporal) que el asistente de texto
 * vía `leerCorpusEnVivo`, sin descargar las páginas otra vez. Devuelve null si
 * no hay corpus reciente; el servicio de voz sigue con la estructura.
 */
export async function obtenerRecorteEnVivoVoz(
  maxCharsPorPagina: number = 1000
): Promise<RecorteVivoVoz | null> {
  const resultado = await leerCorpusEnVivo()
  if (!resultado) return null
  const bloques = resultado.corpus.texto.split(/\n\n(?=### Página )/)
  const textos = new Map<string, string>()
  for (const bloque of bloques) {
    const match = /^### Página ([^\n]+)\n([\s\S]*)$/.exec(bloque)
    if (!match) continue
    const ruta = match[1].trim()
    const texto = match[2].trim()
    if (texto) textos.set(ruta, texto)
  }
  const partes: string[] = []
  for (const ruta of ["/", "/pricing"]) {
    const texto = textos.get(ruta)
    if (!texto) continue
    partes.push(`### Página ${ruta}\n${texto.slice(0, Math.max(0, maxCharsPorPagina))}`)
  }
  if (partes.length === 0) return null
  const texto = partes.join("\n\n")
  return {
    texto,
    huella: huellaTexto(texto),
    paginas: partes.length,
  }
}

/**
 * Construye el contexto que ve el modelo en ESTA petición. Nunca lee datos de
 * un prompt estático: todo sale de los módulos actuales del sitio + la lectura
 * en vivo de las páginas públicas.
 */
export async function obtenerContextoVigente(
  now: Date = new Date()
): Promise<ContextoVigentePeopleCheck> {
  const datos = datosConocimientoActuales()
  const estructurado = construirConocimientoEstructurado(datos)
  const estadoVigencia = construirEstadoVigencia(datos)
  const resultadoCorpus = await leerCorpusEnVivo()
  const conocimiento = construirConocimientoCompleto({
    estructurado: estructurado.texto,
    corpusEnVivo: resultadoCorpus?.corpus ?? null,
    fechaVerificacionCdmx: formatearFechaCdmx(now),
  })
  return {
    ...conocimiento,
    estado: estadoVigencia,
    origenCorpus: resultadoCorpus?.origen ?? null,
    corpusCambio: resultadoCorpus?.cambio ?? false,
    paginasFallidas:
      resultadoCorpus && resultadoCorpus.origen === "vivo"
        ? PAGINAS_EN_VIVO.length - resultadoCorpus.corpus.paginas
        : resultadoCorpus
          ? 0
          : PAGINAS_EN_VIVO.length,
  }
}
