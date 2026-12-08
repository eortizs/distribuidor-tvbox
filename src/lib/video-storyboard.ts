/**
 * Dominio puro del Storyboard del módulo Videos (/modulos/videos): catálogos
 * de opciones, validación del formulario y compilación del brief que recibe
 * fal Agent. Sin BD ni React.
 *
 * El brief viaja como el texto del turno (`video_agent_turns.input_text`) y
 * respeta el contrato de entrada de la habilidad `fal-video-production` del
 * agente: runtime total, forma (aspect ratio), voz, texto en pantalla,
 * música y lista de planos (una escena = un clip).
 */

import { type AjustesGeneracion, type AspectRatioAgente } from "@/lib/videos"

/* ── Límites ──────────────────────────────────────────────────────────── */

export const STORYBOARD_TITULO_MAX = 60
export const STORYBOARD_OTRO_MAX = 60
export const STORYBOARD_NOMBRE_MAX = 60
export const STORYBOARD_DESCRIPCION_MAX = 400
export const STORYBOARD_DIALOGO_MAX = 400
export const STORYBOARD_TEXTO_MAX = 120
export const STORYBOARD_VOZ_ID_MAX = 80
export const STORYBOARD_MODELO_ID_MAX = 120
export const STORYBOARD_ESCENAS_MAX = 12
export const STORYBOARD_DURACION_MIN = 5
export const STORYBOARD_DURACION_MAX = 180

/** Valor reservado de los catálogos que despliega el campo «otro (especificar)». */
export const VALOR_OTRO = "otro"

/* ── Catálogos ────────────────────────────────────────────────────────── */

export interface OpcionCatalogo {
  valor: string
  etiqueta: string
  /** Glosa en inglés que viaja al agente junto a la etiqueta. */
  guia?: string
}

export const TIPOS_VIDEO: OpcionCatalogo[] = [
  { valor: "explainer", etiqueta: "Explainer", guia: "explainer: explains an idea simply, step by step" },
  { valor: "tutorial", etiqueta: "Tutorial", guia: "tutorial: teaches how to do something, step by step" },
  { valor: "influencer", etiqueta: "Influencer / creador", guia: "creator or influencer style: casual and direct, talking to the camera" },
  { valor: "promo", etiqueta: "Promo / anuncio", guia: "ad or promo: hook, benefit and call to action" },
  { valor: "storytelling", etiqueta: "Storytelling", guia: "narrative story with a character, a conflict and a resolution" },
  { valor: "testimonio", etiqueta: "Testimonio", guia: "testimonial: a customer tells their experience" },
  { valor: "producto", etiqueta: "Demo de producto", guia: "product demo: the product in use and its features" },
  { valor: "educativo", etiqueta: "Educativo", guia: "educational: teaches a concept with examples" },
  { valor: "corporativo", etiqueta: "Corporativo", guia: "corporate: brand, team or internal communication" },
  { valor: "vlog", etiqueta: "Vlog", guia: "vlog: personal and casual, day in the life" },
  { valor: VALOR_OTRO, etiqueta: "Otro (especificar)" },
]

export const ESTILOS_VISUALES: OpcionCatalogo[] = [
  { valor: "animacion-3d", etiqueta: "Animación 3D", guia: "3D animation, CGI render" },
  { valor: "animacion-2d", etiqueta: "Animación 2D", guia: "2D animation, flat or cartoon" },
  { valor: "motion-graphics", etiqueta: "Motion graphics", guia: "motion graphics: animated shapes, icons and typography" },
  { valor: VALOR_OTRO, etiqueta: "Otro (especificar)" },
]

export interface FormatoVideo extends OpcionCatalogo {
  valor: AspectRatioAgente
  orientacion: string
}

/** Los ocho ratios que acepta `preferences.aspect_ratio` del agente de fal. */
export const FORMATOS_VIDEO: FormatoVideo[] = [
  { valor: "16:9", etiqueta: "16:9 · Horizontal", orientacion: "horizontal", guia: "YouTube" },
  { valor: "9:16", etiqueta: "9:16 · Vertical", orientacion: "vertical", guia: "Reels, Shorts, TikTok" },
  { valor: "1:1", etiqueta: "1:1 · Cuadrado", orientacion: "cuadrado", guia: "publicaciones en feed" },
  { valor: "4:3", etiqueta: "4:3 · Clásico", orientacion: "horizontal", guia: "" },
  { valor: "3:4", etiqueta: "3:4 · Vertical corto", orientacion: "vertical", guia: "" },
  { valor: "3:2", etiqueta: "3:2 · Foto", orientacion: "horizontal", guia: "" },
  { valor: "2:3", etiqueta: "2:3 · Retrato", orientacion: "vertical", guia: "" },
  { valor: "21:9", etiqueta: "21:9 · Cinema", orientacion: "horizontal", guia: "" },
]
// Lo vigila `scripts/test-video-storyboard.mjs`: FORMATOS_VIDEO cubre
// exactamente los ratios del agente (RATIOS_AGENTE), sin sobrar ni faltar.

export const ESTILOS_MUSICA: OpcionCatalogo[] = [
  { valor: "upbeat", etiqueta: "Upbeat", guia: "upbeat, happy and energetic" },
  { valor: "epica", etiqueta: "Épica", guia: "epic, orchestral, powerful, cinematic build-up" },
  { valor: "orquesta", etiqueta: "Orquesta", guia: "orchestral, classical, elegant" },
  { valor: "hip-hop", etiqueta: "Hip hop", guia: "hip hop, punchy beat, urban" },
  { valor: "electronica", etiqueta: "Electrónica", guia: "electronic, synth, modern" },
  { valor: "pop", etiqueta: "Pop", guia: "pop, catchy, bright" },
  { valor: "lofi", etiqueta: "Lo-fi / chill", guia: "lo-fi, chill, relaxed" },
  { valor: "acustica", etiqueta: "Acústica", guia: "acoustic guitars, warm and organic" },
  { valor: "jazz", etiqueta: "Jazz", guia: "jazz, smooth, sophisticated" },
  { valor: "piano", etiqueta: "Piano emotivo", guia: "emotional solo piano, tender" },
  { valor: "cine", etiqueta: "Cinemática / suspenso", guia: "cinematic, tense, suspense" },
  { valor: "motivacional", etiqueta: "Motivacional / corporativa", guia: "inspiring corporate, uplifting, optimistic" },
  { valor: "infantil", etiqueta: "Infantil", guia: "playful, whimsical, kids" },
  { valor: "romantica", etiqueta: "Romántica", guia: "romantic, soft, intimate" },
  { valor: VALOR_OTRO, etiqueta: "Otro (especificar)" },
]

export const SFX_OPCIONES: OpcionCatalogo[] = [
  { valor: "ninguno", etiqueta: "Ninguno" },
  { valor: "whoosh", etiqueta: "Whoosh de transición", guia: "whoosh transition" },
  { valor: "impacto", etiqueta: "Impacto", guia: "impact hit" },
  { valor: "notificacion", etiqueta: "Notificación", guia: "notification ding or chime" },
  { valor: "aplausos", etiqueta: "Aplausos o multitud", guia: "applause, crowd cheer" },
  { valor: "naturaleza", etiqueta: "Naturaleza", guia: "nature ambience: birds, rain, wind" },
  { valor: "ciudad", etiqueta: "Ciudad", guia: "city ambience: traffic, people" },
  { valor: "oficina", etiqueta: "Oficina", guia: "keyboard typing, mouse clicks" },
  { valor: "casa", etiqueta: "Casa", guia: "door, footsteps, kitchen" },
  { valor: "motor", etiqueta: "Máquina o motor", guia: "machine hum, engine" },
  { valor: "explosion", etiqueta: "Explosión o retroceso", guia: "explosion, recoil" },
  { valor: "suspenso", etiqueta: "Suspenso", guia: "heartbeat, low drone" },
  { valor: "magico", etiqueta: "Mágico", guia: "magical sparkle, shimmer" },
  { valor: "risas", etiqueta: "Risas de comedia", guia: "laughter, sitcom" },
  { valor: VALOR_OTRO, etiqueta: "Otro (especificar)" },
]

export const ESTILOS_SUBTITULOS: OpcionCatalogo[] = [
  { valor: "karaoke", etiqueta: "Karaoke", guia: "karaoke style: word-by-word captions that highlight each word as it is spoken" },
  { valor: "frases", etiqueta: "Frases", guia: "phrase-by-phrase captions: a full line at a time" },
  { valor: "dinamico", etiqueta: "Dinámico (palabra por palabra)", guia: "kinetic word-pop captions: words pop in one at a time" },
  { valor: "sin", etiqueta: "Sin subtítulos" },
  { valor: VALOR_OTRO, etiqueta: "Otro (especificar)" },
]

export const POSICIONES_SUBTITULOS: OpcionCatalogo[] = [
  { valor: "abajo", etiqueta: "Abajo", guia: "bottom" },
  { valor: "centro", etiqueta: "Centro", guia: "center" },
  { valor: "arriba", etiqueta: "Arriba", guia: "top" },
]

/**
 * Qué acepta el agente de fal al FIJAR un modelo por tarea
 * (`generation_settings_overrides.groups[tarea].model`), verificado el
 * 2026-12-08 contra la API con la sonda de `scripts/verify-storyboard-fal.mjs`:
 *
 * - Tarea `text-to-speech`: los 39 modelos de la categoría del mismo nombre
 *   del listado del agente. Los de texto a voz que solo viven en
 *   `text-to-audio` (Eleven v3, Kokoro Spanish, Seed TTS…) responden 422
 *   «does not support this generation task» — por eso NO se ofrecen.
 * - Tarea `music`: SOLO los cinco de `MODELOS_MUSICA_VERIFICADOS`. Los otros
 *   24 modelos con etiqueta de música del catálogo (Lyria 3, Stable Audio,
 *   MiniMax 2.5/2.6, Mureka…) responden el mismo 422: el listado NO distingue
 *   cuáles se pueden fijar, así que la lista de música es fija.
 *
 * Si fal cambia su registro, el runner reintenta el turno sin overrides
 * (el brief sigue nombrando los modelos) y la sonda de arriba lo detecta.
 */
export const MODELOS_MUSICA_VERIFICADOS: readonly ModeloAudio[] = [
  {
    id: "fal-ai/elevenlabs/music",
    titulo: "ElevenLabs Music",
    descripcion: "Generate high quality, realistic music with fine controls using Elevenlabs Music",
  },
  {
    id: "fal-ai/minimax-music/v2",
    titulo: "MiniMax Music 2",
    descripcion: "Generate music from text prompts using the MiniMax Music 2.0 model",
  },
  {
    id: "fal-ai/lyria2",
    titulo: "Lyria 2",
    descripcion: "Lyria 2 is Google's latest music generation model: any type of music from a text prompt",
  },
  {
    id: "fal-ai/minimax-music/v1.5",
    titulo: "MiniMax (Hailuo AI) Music v1.5",
    descripcion: "Generate music from text prompts using the MiniMax model",
  },
  {
    id: "fal-ai/ace-step/prompt-to-audio",
    titulo: "ACE Step Prompt To Audio",
    descripcion: "Generate music from a simple prompt using ACE-Step",
  },
]

/**
 * Catálogo de respaldo cuando fal no responde: las rutas principales del
 * agente (las que nombra su propia habilidad de audio y además se pueden
 * fijar). La lista viva (`src/server/videos/modelos.ts`) reemplaza a la de
 * voz en cuanto responde; la de música ya es la verificada.
 */
export const CATALOGO_AUDIO_RESPALDO: { voz: readonly ModeloAudio[]; musica: readonly ModeloAudio[] } = {
  voz: [
    { id: "fal-ai/elevenlabs/tts/turbo-v2.5", titulo: "ElevenLabs TTS Turbo v2.5", descripcion: "" },
    { id: "elevenlabs/tts/eleven-v4", titulo: "Eleven v4", descripcion: "" },
    { id: "google/gemini-3.8-flash-tts", titulo: "Gemini 3.8 Flash TTS", descripcion: "" },
    { id: "fal-ai/minimax/speech-2.8-hd", titulo: "MiniMax Speech 2.8 [HD]", descripcion: "" },
    { id: "alibaba/qwen-audio-3-tts", titulo: "Qwen Audio 3.0 TTS (Flash)", descripcion: "" },
  ],
  musica: MODELOS_MUSICA_VERIFICADOS,
}

/** Voces recomendadas primero (rutas principales del agente): el orden es el del menú. */
export const ORDEN_RECOMENDADOS: readonly string[] = CATALOGO_AUDIO_RESPALDO.voz.map((m) => m.id)

/* ── Catálogo vivo del agente ──────────────────────────────────────────── */

export interface ModeloAudio {
  id: string
  titulo: string
  descripcion: string
}

/** Fila cruda del listado del agente (`agent.models.list`); solo se leen campos seguros. */
export interface ModeloAgenteCrudo {
  id: string
  title?: unknown
  shortDescription?: unknown
  deprecated?: unknown
  removed?: unknown
  status?: unknown
}

/** Modelos de la categoría de voz que no narran (clonan o diseñan voces). */
const EXCLUIDOS_VOZ = /(voice-clone|voice-design|dialogue|podcast|speech-to-text)/

function publicado(modelo: ModeloAgenteCrudo): boolean {
  return (
    !modelo.deprecated &&
    !modelo.removed &&
    (typeof modelo.status !== "string" || modelo.status === "public")
  )
}

/**
 * Modelos de voz del listado vivo: la categoría `text-to-speech` del agente
 * (la única que acepta la tarea), sin los que clonan o diseñan voces.
 * Recomendados primero, el resto por título.
 */
export function clasificarModelosDeVoz(
  categoriaVoz: ModeloAgenteCrudo[]
): ModeloAudio[] {
  const vistos = new Set<string>()
  const voz: ModeloAudio[] = []
  for (const modelo of categoriaVoz) {
    if (!modelo?.id || vistos.has(modelo.id) || !publicado(modelo)) continue
    if (EXCLUIDOS_VOZ.test(modelo.id.toLowerCase())) continue
    vistos.add(modelo.id)
    voz.push({
      id: modelo.id,
      titulo: (typeof modelo.title === "string" && modelo.title.trim()) || modelo.id,
      descripcion:
        typeof modelo.shortDescription === "string"
          ? modelo.shortDescription.replace(/\s+/g, " ").trim().slice(0, 140)
          : "",
    })
  }
  const rango = (id: string) => {
    const i = ORDEN_RECOMENDADOS.indexOf(id)
    return i === -1 ? ORDEN_RECOMENDADOS.length : i
  }
  // fal repite títulos (dos «Minimax», dos «Chatterbox»): a partir de la
  // segunda repetición se agrega el último tramo del id para distinguirlas.
  const totales = new Map<string, number>()
  for (const modelo of voz) totales.set(modelo.titulo, (totales.get(modelo.titulo) ?? 0) + 1)
  const conNombreConservado = new Set<string>()
  const tomados = new Set(voz.map((modelo) => modelo.titulo))
  for (const modelo of voz) {
    if ((totales.get(modelo.titulo) ?? 0) < 2) continue
    if (!conNombreConservado.has(modelo.titulo)) {
      conNombreConservado.add(modelo.titulo)
      continue
    }
    const cola = modelo.id.split("/").at(-1) || modelo.id
    let candidato = `${modelo.titulo} (${cola})`
    if (tomados.has(candidato)) {
      candidato = `${modelo.titulo} (${modelo.id.split("/").slice(1).join("/") || cola})`
    }
    tomados.add(candidato)
    modelo.titulo = candidato
  }
  return [...voz].sort(
    (a, b) => rango(a.id) - rango(b.id) || a.titulo.localeCompare(b.titulo, "es")
  )
}


const PRESETS_ELEVENLABS = [
  "Aria", "Roger", "Sarah", "Laura", "Charlie", "George", "Callum", "River",
  "Liam", "Charlotte", "Alice", "Matilda", "Will", "Jessica", "Eric", "Chris",
  "Brian", "Daniel", "Lily", "Bill", "Rachel",
]

const MINIMAX_VOCES = [
  "Wise_Woman", "Friendly_Person", "Deep_Voice_Man", "Calm_Woman",
  "Casual_Guy", "Patient_Man", "Elegant_Man", "Lively_Girl", "Sweet_Girl_2",
]

/**
 * Voces que un modelo de voz acepta cuando fal no publica su lista en el
 * esquema del endpoint: los presets documentados por la habilidad de audio
 * del agente (ElevenLabs acepta preset o ID crudo; MiniMax es otro espacio
 * de nombres). null = se desconoce; la UI pide el Voice ID a mano.
 */
export function vocesSugeridas(modeloId: string): string[] | null {
  const id = modeloId.toLowerCase()
  if (/(voice-clone|voice-design|dialogue|music|sound-effects|speech-to-text|voice-changer|dubbing|audio-isolation)/.test(id)) {
    return null
  }
  if (id.includes("elevenlabs")) return [...PRESETS_ELEVENLABS]
  if (id.startsWith("fal-ai/minimax/speech-")) return [...MINIMAX_VOCES]
  return null
}

/* ── Forma del formulario ─────────────────────────────────────────────── */

export interface EscenaStoryboard {
  /** Id local del cliente; no viaja al brief. */
  id: string
  nombre: string
  descripcion: string
  dialogo: string
  /**
   * Quién dice el texto hablado de la escena: el narrador fuera de cámara
   * («voz») o un personaje dentro de ella («dialogo»).
   */
  dialogoModo: ModoDialogo
  /** Texto que aparece sobre el video en esta escena. */
  texto: string
  /** Valor del catálogo SFX (`VALOR_OTRO` despliega `sfxOtro`). */
  sfx: string
  sfxOtro: string
}

/** Quién dice el texto hablado de una escena. */
export type ModoDialogo = "voz" | "dialogo"

export const MODOS_DIALOGO: Array<{ valor: ModoDialogo; etiqueta: string }> = [
  { valor: "voz", etiqueta: "Voz en off" },
  { valor: "dialogo", etiqueta: "Diálogo" },
]

export interface Storyboard {
  titulo: string
  tipo: string
  tipoOtro: string
  estilo: string
  estiloOtro: string
  formato: AspectRatioAgente
  /** Segundos totales del video. */
  duracion: number
  /** Endpoint de fal de texto a voz. */
  vozModelo: string
  /** Voice ID del modelo (vacío = voz por defecto del modelo). */
  vozId: string
  /** Endpoint de fal de música. */
  musicaModelo: string
  musicaEstilo: string
  musicaEstiloOtro: string
  subtitulos: string
  subtitulosOtro: string
  subtitulosPosicion: string
  escenas: EscenaStoryboard[]
}

export interface ErrorCampo {
  /** Clave del campo: `titulo`, `escenas.2.nombre`… */
  campo: string
  mensaje: string
}

/** `true` = aún cargando; `null` = el modelo no publicó voces (se captura a mano). */
export type VocesDeModelo = { valores: string[] | null; valorPorDefecto: string | null }

const MODELO_ID_RE =
  /^[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)*$/i

export function esIdDeModelo(valor: string): boolean {
  return valor.length <= STORYBOARD_MODELO_ID_MAX && MODELO_ID_RE.test(valor)
}

/** Texto del formulario: recorta y colapsa saltos de línea (el brief es una línea por campo). */
function textoPlano(valor: unknown): string {
  return typeof valor === "string" ? valor.replace(/\s+/g, " ").trim() : ""
}

function enCatalogo<T extends OpcionCatalogo>(catalogo: T[], valor: string): T | null {
  return catalogo.find((opcion) => opcion.valor === valor) ?? null
}

/** Valida un campo de catálogo con su «otro (especificar)»; acumula los errores. */
function validarOpcionConOtro(
  catalogo: OpcionCatalogo[],
  valor: unknown,
  otro: unknown,
  etiqueta: string,
  campo: string,
  errores: ErrorCampo[]
): void {
  const opcion = typeof valor === "string" ? enCatalogo(catalogo, valor) : null
  if (!opcion) {
    errores.push({ campo, mensaje: `Selecciona ${etiqueta}.` })
    return
  }
  if (opcion.valor !== VALOR_OTRO) return
  const detalle = textoPlano(otro)
  if (!detalle) {
    errores.push({ campo: `${campo}Otro`, mensaje: "Especifica la opción." })
  } else if (detalle.length > STORYBOARD_OTRO_MAX) {
    errores.push({ campo: `${campo}Otro`, mensaje: `Máximo ${STORYBOARD_OTRO_MAX} caracteres.` })
  }
}

/** Segundos por escena del brief (nunca menos de 1). */
export function segundosPorEscena(duracion: number, escenas: number): number {
  return Math.max(1, Math.round(duracion / Math.max(1, escenas)))
}

/**
 * Normaliza y valida el formulario. Devuelve el storyboard listo para
 * compilar el brief o la lista de errores (todos, para pintarlos junto a su
 * campo). Ignora propiedades desconocidas.
 */
export function normalizarStoryboard(
  raw: unknown
): { storyboard: Storyboard | null; errores: ErrorCampo[] } {
  const errores: ErrorCampo[] = []
  const cuerpo = (raw ?? {}) as Record<string, unknown>

  const titulo = textoPlano(cuerpo.titulo)
  if (!titulo) errores.push({ campo: "titulo", mensaje: "Escribe el título de tu historia." })
  else if (titulo.length > STORYBOARD_TITULO_MAX)
    errores.push({ campo: "titulo", mensaje: `Máximo ${STORYBOARD_TITULO_MAX} caracteres.` })

  validarOpcionConOtro(TIPOS_VIDEO, cuerpo.tipo, cuerpo.tipoOtro, "el tipo de video", "tipo", errores)
  validarOpcionConOtro(ESTILOS_VISUALES, cuerpo.estilo, cuerpo.estiloOtro, "el estilo visual", "estilo", errores)

  const formato = typeof cuerpo.formato === "string" ? enCatalogo(FORMATOS_VIDEO, cuerpo.formato) : null
  if (!formato) errores.push({ campo: "formato", mensaje: "Selecciona el formato." })

  // Acepta número o texto (el input del formulario viaja como texto).
  const duracionRaw =
    typeof cuerpo.duracion === "number" || typeof cuerpo.duracion === "string"
      ? String(cuerpo.duracion).trim()
      : ""
  const duracion = /^\d{1,4}$/.test(duracionRaw) ? Number(duracionRaw) : Number.NaN
  if (!Number.isInteger(duracion) || duracion < STORYBOARD_DURACION_MIN || duracion > STORYBOARD_DURACION_MAX) {
    errores.push({
      campo: "duracion",
      mensaje: `La duración debe ir de ${STORYBOARD_DURACION_MIN} a ${STORYBOARD_DURACION_MAX} segundos.`,
    })
  }

  const vozModelo = textoPlano(cuerpo.vozModelo)
  if (!esIdDeModelo(vozModelo)) errores.push({ campo: "vozModelo", mensaje: "Selecciona el modelo de voz." })

  const vozId = textoPlano(cuerpo.vozId)
  if (vozId.length > STORYBOARD_VOZ_ID_MAX)
    errores.push({ campo: "vozId", mensaje: `Máximo ${STORYBOARD_VOZ_ID_MAX} caracteres.` })

  const musicaModelo = textoPlano(cuerpo.musicaModelo)
  if (!esIdDeModelo(musicaModelo)) errores.push({ campo: "musicaModelo", mensaje: "Selecciona el modelo de música." })

  validarOpcionConOtro(ESTILOS_MUSICA, cuerpo.musicaEstilo, cuerpo.musicaEstiloOtro, "el estilo de música", "musicaEstilo", errores)
  validarOpcionConOtro(ESTILOS_SUBTITULOS, cuerpo.subtitulos, cuerpo.subtitulosOtro, "el estilo de subtítulos", "subtitulos", errores)
  const subtitulosPosicion = typeof cuerpo.subtitulosPosicion === "string"
    ? enCatalogo(POSICIONES_SUBTITULOS, cuerpo.subtitulosPosicion)
    : null
  if (!subtitulosPosicion) errores.push({ campo: "subtitulosPosicion", mensaje: "Selecciona la posición de los subtítulos." })

  const escenasRaw = Array.isArray(cuerpo.escenas) ? cuerpo.escenas : []
  if (escenasRaw.length === 0) errores.push({ campo: "escenas", mensaje: "Agrega al menos una escena." })
  else if (escenasRaw.length > STORYBOARD_ESCENAS_MAX)
    errores.push({ campo: "escenas", mensaje: `Máximo ${STORYBOARD_ESCENAS_MAX} escenas.` })

  const escenas: EscenaStoryboard[] = []
  escenasRaw.slice(0, STORYBOARD_ESCENAS_MAX).forEach((item, indice) => {
    const escena = (item ?? {}) as Record<string, unknown>
    const prefijo = `escenas.${indice}`

    const nombre = textoPlano(escena.nombre)
    if (!nombre) errores.push({ campo: `${prefijo}.nombre`, mensaje: "Escribe el nombre de la escena." })
    else if (nombre.length > STORYBOARD_NOMBRE_MAX)
      errores.push({ campo: `${prefijo}.nombre`, mensaje: `Máximo ${STORYBOARD_NOMBRE_MAX} caracteres.` })

    const descripcion = textoPlano(escena.descripcion)
    if (!descripcion) errores.push({ campo: `${prefijo}.descripcion`, mensaje: "Describe lo que se ve en la escena." })
    else if (descripcion.length > STORYBOARD_DESCRIPCION_MAX)
      errores.push({ campo: `${prefijo}.descripcion`, mensaje: `Máximo ${STORYBOARD_DESCRIPCION_MAX} caracteres.` })

    const dialogo = textoPlano(escena.dialogo)
    if (dialogo.length > STORYBOARD_DIALOGO_MAX)
      errores.push({ campo: `${prefijo}.dialogo`, mensaje: `Máximo ${STORYBOARD_DIALOGO_MAX} caracteres.` })

    // Quién dice el texto: narrador («voz», default y compatible con los
    // envíos anteriores) o un personaje («dialogo»).
    const dialogoModo: ModoDialogo = escena.dialogoModo === "dialogo" ? "dialogo" : "voz"

    const texto = textoPlano(escena.texto)
    if (texto.length > STORYBOARD_TEXTO_MAX)
      errores.push({ campo: `${prefijo}.texto`, mensaje: `Máximo ${STORYBOARD_TEXTO_MAX} caracteres.` })

    const sfxOtro = textoPlano(escena.sfxOtro)
    const sfx = typeof escena.sfx === "string" ? enCatalogo(SFX_OPCIONES, escena.sfx) : null
    if (!sfx) errores.push({ campo: `${prefijo}.sfx`, mensaje: "Selecciona el efecto de sonido." })
    else if (sfx.valor === VALOR_OTRO) {
      if (!sfxOtro) errores.push({ campo: `${prefijo}.sfxOtro`, mensaje: "Especifica el efecto." })
      else if (sfxOtro.length > STORYBOARD_OTRO_MAX)
        errores.push({ campo: `${prefijo}.sfxOtro`, mensaje: `Máximo ${STORYBOARD_OTRO_MAX} caracteres.` })
    }

    escenas.push({
      id: typeof escena.id === "string" && escena.id.length <= 64 ? escena.id : String(indice),
      nombre,
      descripcion,
      dialogo,
      dialogoModo,
      texto,
      sfx: sfx?.valor ?? "",
      sfxOtro,
    })
  })

  if (errores.length > 0) return { storyboard: null, errores }
  return {
    storyboard: {
      titulo,
      tipo: cuerpo.tipo as string,
      tipoOtro: textoPlano(cuerpo.tipoOtro),
      estilo: cuerpo.estilo as string,
      estiloOtro: textoPlano(cuerpo.estiloOtro),
      formato: (formato as FormatoVideo).valor,
      duracion,
      vozModelo,
      vozId,
      musicaModelo,
      musicaEstilo: cuerpo.musicaEstilo as string,
      musicaEstiloOtro: textoPlano(cuerpo.musicaEstiloOtro),
      subtitulos: cuerpo.subtitulos as string,
      subtitulosOtro: textoPlano(cuerpo.subtitulosOtro),
      subtitulosPosicion: subtitulosPosicion?.valor ?? "",
      escenas,
    },
    errores: [],
  }
}

/** Valida el cuerpo crudo: el storyboard normalizado o el primer error legible. */
export function validarStoryboard(
  raw: unknown
): { ok: true; storyboard: Storyboard } | { ok: false; error: string } {
  const { storyboard, errores } = normalizarStoryboard(raw)
  if (storyboard) return { ok: true, storyboard }
  return { ok: false, error: errores[0]?.mensaje ?? "El storyboard está incompleto." }
}

/* ── Brief ────────────────────────────────────────────────────────────── */

/** Resumen que viaja en `input_settings` para pintar el turno en el chat. */
export interface ResumenStoryboard {
  titulo: string
  escenas: number
  duracion: number
  formato: string
}

export function resumenDeStoryboard(sb: Storyboard): ResumenStoryboard {
  return { titulo: sb.titulo, escenas: sb.escenas.length, duracion: sb.duracion, formato: sb.formato }
}

/**
 * Compila el brief: texto plano (una línea por campo), sin markdown, para que
 * el turno se lea igual en la burbuja del chat que en el agente.
 *
 * `revisar` reproduce en el brief el switch «Pedir confirmación antes de
 * generar»: con él encendido el agente muestra el plan para aprobarlo y
 * pausa después de los clips; apagado corre directo.
 */
export function compilarBrief(sb: Storyboard, revisar: boolean): string {
  const n = sb.escenas.length
  const formato = enCatalogo(FORMATOS_VIDEO, sb.formato)
  const sinSubtitulos = sb.subtitulos === "sin"
  const lineas: string[] = [
    `Storyboard: ${sb.titulo}`,
    "",
    "Produce un video terminado a partir de este storyboard: un clip por escena, en el orden dado, con voz en off, música de fondo y subtítulos. Las escenas son el guion: respétalas tal como están escritas, sin reescribir los diálogos ni cambiar su orden.",
    "",
    "PRODUCCIÓN",
    `• Título: ${sb.titulo}`,
    `• Tipo de video: ${conGlosa(TIPOS_VIDEO, sb.tipo, sb.tipoOtro)}`,
    `• Estilo visual: ${conGlosa(ESTILOS_VISUALES, sb.estilo, sb.estiloOtro)}`,
    `• Formato: ${sb.formato} (${formato?.orientacion ?? "horizontal"})`,
    `• Duración total: ${sb.duracion} segundos en ${n} ${n === 1 ? "escena" : "escenas"} (aprox. ${segundosPorEscena(sb.duracion, n)} s por escena)`,
    "",
    "VOZ EN OFF",
    `• Modelo de voz (endpoint de fal): ${sb.vozModelo}`,
    sb.vozId ? `• Voice ID: ${sb.vozId}` : "• Voice ID: la voz por defecto del modelo",
    "• Un solo narrador con esa misma voz en TODAS las voces en off. Lee cada texto tal como está escrito, en su idioma original; los diálogos de personaje los dice quien aparece en la escena.",
    "",
    "MÚSICA DE FONDO",
    `• Modelo de música (endpoint de fal): ${sb.musicaModelo}`,
    `• Estilo: ${conGlosa(ESTILOS_MUSICA, sb.musicaEstilo, sb.musicaEstiloOtro)}`,
    "• Instrumental, como colchón por debajo de la voz (con ducking).",
    "",
  ]

  if (sinSubtitulos) {
    lineas.push("SUBTÍTULOS", "• Sin subtítulos.", "")
  } else {
    lineas.push(
      "SUBTÍTULOS",
      `• Estilo: ${conGlosa(ESTILOS_SUBTITULOS, sb.subtitulos, sb.subtitulosOtro)}`,
      `• Posición: ${enCatalogo(POSICIONES_SUBTITULOS, sb.subtitulosPosicion)?.etiqueta ?? ""}`,
      "• Subtitulan la voz en off con los tiempos reales de las palabras.",
      "",
    )
  }

  lineas.push(`ESCENAS (${n})`, "")
  sb.escenas.forEach((escena, indice) => {
    const sfx = enCatalogo(SFX_OPCIONES, escena.sfx)
    lineas.push(`ESCENA ${indice + 1}: ${escena.nombre}`)
    lineas.push(`• Descripción: ${escena.descripcion}`)
    lineas.push(
      escena.dialogo
        ? escena.dialogoModo === "dialogo"
          ? `• Diálogo (lo dice un personaje de la escena): «${escena.dialogo}»`
          : `• Voz en off (la dice el narrador): «${escena.dialogo}»`
        : "• Diálogo / voz en off: ninguno (solo imagen y sonido)",
    )
    lineas.push(
      escena.texto
        ? `• Texto en pantalla: «${escena.texto}»`
        : "• Texto en pantalla: ninguno",
    )
    lineas.push(
      `• SFX: ${sfx?.valor === "ninguno" ? "ninguno" : conGlosa(SFX_OPCIONES, escena.sfx, escena.sfxOtro)}`,
    )
    lineas.push("")
  })

  lineas.push(
    "REVISIÓN",
    revisar
      ? "• Antes de renderizar, muéstrame el plan (mapa de beats) para aprobarlo y pausa después de los clips para revisarlos."
      : "• Corre directo hasta el final, sin pausas de revisión.",
  )
  return lineas.join("\n")
}

/** Etiqueta con su glosa en inglés; `otro` imprime lo que especificó el usuario. */
function conGlosa(
  catalogo: OpcionCatalogo[],
  valor: string,
  otro: string
): string {
  const opcion = enCatalogo(catalogo, valor)
  if (!opcion || opcion.valor === VALOR_OTRO) return otro
  return opcion.guia ? `${opcion.etiqueta} (${opcion.guia})` : opcion.etiqueta
}

/* ── Ajustes de generación del turno ──────────────────────────────────── */

/** Campo del endpoint que fija la voz (lo publica el esquema de fal). */
export interface CampoVoz {
  nombre: string
  etiqueta: string
}

/**
 * Overrides de generación del agente para este turno: el formato como
 * preferencia y los modelos elegidos fijados para sus tareas, con la voz en
 * el campo que publica el esquema del endpoint.
 */
export function ajustesDeStoryboard(
  sb: Storyboard,
  campoVoz: CampoVoz | null
): AjustesGeneracion {
  const grupos: AjustesGeneracion["groups"] = {
    music: { model: sb.musicaModelo },
    "text-to-speech": { model: sb.vozModelo },
  }
  if (campoVoz && sb.vozId) {
    grupos["text-to-speech"] = {
      model: sb.vozModelo,
      fields: {
        [campoVoz.nombre]: {
          value: sb.vozId,
          sourceEndpointId: sb.vozModelo,
          label: campoVoz.etiqueta,
        },
      },
    }
  }
  return {
    preferences: { aspect_ratio: sb.formato },
    preferredModels: {
      music: sb.musicaModelo,
      "text-to-speech": sb.vozModelo,
    },
    groups: grupos,
  }
}
