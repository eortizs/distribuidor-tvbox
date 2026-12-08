/**
 * Catálogo de audio del Storyboard (/modulos/videos): los modelos de voz
 * (texto a voz) y de música que el agente de fal puede fijar por tarea, y las
 * voces que cada modelo publica. Todo es SOLO LECTURA contra fal y se cachea
 * en memoria; si fal no responde se sirve el último catálogo bueno o el de
 * respaldo — el formulario nunca se queda sin opciones.
 *
 * El catálogo es de la cuenta (misma clave para todos los usuarios): no
 * depende del tenant ni de la sesión.
 */

import {
  capabilidadesDeModelo,
  FalError,
  listarModelosDeVoz,
} from "@/server/videos/fal"
import {
  CATALOGO_AUDIO_RESPALDO,
  clasificarModelosDeVoz,
  MODELOS_MUSICA_VERIFICADOS,
  vocesSugeridas,
  type CampoVoz,
  type ModeloAgenteCrudo,
  type ModeloAudio,
} from "@/lib/video-storyboard"

export interface CatalogoAudio {
  voz: ModeloAudio[]
  musica: ModeloAudio[]
  origen: "fal" | "respaldo"
  /** Instante de la última lectura buena a fal (null con el de respaldo). */
  consultadoAt: string | null
}

export interface VocesDeModelo {
  /** Voces que el endpoint acepta; null si no se conocen (se captura el Voice ID a mano). */
  valores: string[] | null
  valorPorDefecto: string | null
  /** Campo del esquema que fija la voz (null si el endpoint no lo publica). */
  campoVoz: CampoVoz | null
}

/** Vigencia del catálogo y de las voces leídas de fal. */
const TTL_MS = 6 * 3_600_000
/** Tras un fallo de fal, tiempo mínimo antes de volver a intentarlo. */
const REINTENTO_MS = 60_000

interface EstadoCatalogo {
  valor: CatalogoAudio | null
  expira: number
  falloAt: number
  enCurso: Promise<CatalogoAudio> | null
  voces: Map<string, { valor: VocesDeModelo; expira: number }>
}

const globalForCatalogo = globalThis as typeof globalThis & {
  __videosCatalogoAudio?: EstadoCatalogo
}

function estado(): EstadoCatalogo {
  globalForCatalogo.__videosCatalogoAudio ??= {
    valor: null,
    expira: 0,
    falloAt: 0,
    enCurso: null,
    voces: new Map(),
  }
  return globalForCatalogo.__videosCatalogoAudio
}

function logEvent(event: string, data: Record<string, unknown>): void {
  console.warn(
    JSON.stringify({ ts: new Date().toISOString(), event, ...data })
  )
}

function itemsDe(payload: unknown): ModeloAgenteCrudo[] {
  const items = (payload as { items?: unknown } | null)?.items
  return Array.isArray(items) ? (items as ModeloAgenteCrudo[]) : []
}

function catalogoRespaldo(): CatalogoAudio {
  return {
    voz: [...CATALOGO_AUDIO_RESPALDO.voz],
    musica: [...MODELOS_MUSICA_VERIFICADOS],
    origen: "respaldo",
    consultadoAt: null,
  }
}

async function leerCatalogo(): Promise<CatalogoAudio> {
  const voz = clasificarModelosDeVoz(itemsDe(await listarModelosDeVoz()))
  if (voz.length === 0) throw new Error("catalogo_vacio")
  return {
    voz,
    musica: [...MODELOS_MUSICA_VERIFICADOS],
    origen: "fal",
    consultadoAt: new Date().toISOString(),
  }
}

/**
 * Catálogo de modelos de voz y música. Lecturas concurrentes comparten una
 * sola petición; un fallo de fal NUNCA lanza: devuelve el último catálogo
 * bueno (aunque haya vencido) o el de respaldo, y espera antes de reintentar.
 */
export async function obtenerCatalogoAudio(): Promise<CatalogoAudio> {
  const state = estado()
  if (state.valor && Date.now() < state.expira) return state.valor
  if (state.enCurso) return state.enCurso
  if (Date.now() - state.falloAt < REINTENTO_MS) {
    return state.valor ?? catalogoRespaldo()
  }
  state.enCurso = leerCatalogo()
    .then((valor) => {
      state.valor = valor
      state.expira = Date.now() + TTL_MS
      return valor
    })
    .catch((error: unknown) => {
      state.falloAt = Date.now()
      logEvent("videos.audio_catalog_failed", {
        code: error instanceof FalError ? error.code : "desconocido",
      })
      return state.valor ?? catalogoRespaldo()
    })
    .finally(() => {
      state.enCurso = null
    })
  return state.enCurso
}

/** ¿El modelo está en el catálogo como modelo de voz / de música? */
export async function modeloEnCatalogo(
  modelo: string,
  tarea: "voz" | "musica"
): Promise<boolean> {
  const catalogo = await obtenerCatalogoAudio()
  return catalogo[tarea].some((m) => m.id === modelo)
}

/**
 * Voces de un modelo de voz del catálogo: las que enumera el esquema del
 * endpoint (campo de voz) o, si no las publica, las documentadas por el
 * agente. Un modelo fuera del catálogo NO consulta fal (solo sugerencias).
 * Jamás lanza: sin esquema se devuelven las sugerencias.
 */
export async function obtenerVocesDeModelo(
  modelo: string
): Promise<VocesDeModelo> {
  const state = estado()
  const enCache = state.voces.get(modelo)
  if (enCache && Date.now() < enCache.expira) return enCache.valor

  const catalogo = await obtenerCatalogoAudio()
  const base: VocesDeModelo = {
    valores: vocesSugeridas(modelo),
    valorPorDefecto: null,
    campoVoz: null,
  }
  // Solo un modelo del catálogo consulta fal; sin esquema se queda la base.
  const resultado = catalogo.voz.some((m) => m.id === modelo)
    ? await conEsquemaDeVoz(modelo, base)
    : base
  state.voces.set(modelo, { valor: resultado, expira: Date.now() + TTL_MS })
  return resultado
}

/** Lee el campo de voz del esquema del endpoint; si falla, devuelve la base. */
async function conEsquemaDeVoz(
  modelo: string,
  base: VocesDeModelo
): Promise<VocesDeModelo> {
  try {
    const capacidades = await capabilidadesDeModelo(modelo)
    const campo = (capacidades.fields ?? []).find(
      (f) => f.name === "voice" || /voz|voice/i.test(String(f.label))
    )
    if (!campo) return base
    const campoVoz: CampoVoz = {
      nombre: String(campo.name),
      etiqueta: String(campo.label || "Voice"),
    }
    const tipo = campo.type as { values?: unknown } | string | null
    const enumerados =
      tipo && typeof tipo === "object" && Array.isArray(tipo.values)
        ? tipo.values.filter((v): v is string => typeof v === "string")
        : []
    const conDefecto =
      typeof campo.defaultValue === "string" && campo.defaultValue
        ? campo.defaultValue
        : null
    if (enumerados.length > 0) {
      // Campo obligatorio sin default: la primera voz es la natural.
      return {
        valores: enumerados,
        valorPorDefecto: conDefecto ?? enumerados[0],
        campoVoz,
      }
    }
    return { ...base, valorPorDefecto: conDefecto, campoVoz }
  } catch (error) {
    logEvent("videos.voices_failed", {
      code: error instanceof FalError ? error.code : "desconocido",
    })
    return base
  }
}
