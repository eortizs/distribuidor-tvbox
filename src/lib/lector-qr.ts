/**
 * Dominio puro del LECTOR DE QR POR WHATSAPP (módulo Generador QR): el
 * distribuidor fotografía el QR de `/modulos/generador-qr`, lo manda al chat
 * del agente y el lector determinista (jsQR + sharp) responde con la línea
 * acordada y registra la lectura.
 *
 * Sin React y sin imports `@/` para que las pruebas la importen con Node
 * directo (`node scripts/test-lector-qr.mjs`). Reusa el contrato del
 * generador (`esCadenaValida`, alfabeto y longitud) sin duplicarlo.
 */

import {
  QR_ALFABETO,
  QR_LONGITUD,
  esCadenaValida,
} from "./generador-qr.ts"

/** Tope de lecturas conservadas por tenant (poda de las más viejas). */
export const QR_LECTURAS_MAX_POR_TENANT = 5_000

/** Filas que devuelve el listado «Lecturas recientes» por omisión. */
export const QR_LECTURAS_LISTA_DEFAULT = 50

/** Tope de filas del listado (la UI no pide más). */
export const QR_LECTURAS_LISTA_MAX = 100

/** Longitud máxima del nombre visible guardado en la tabla. */
export const QR_NOMBRE_MAX = 80

/** Bucket propio de lecturas por teléfono (memoria): 10 fotos por minuto. */
export const QR_LECTURAS_RATE_MAX = 10
export const QR_LECTURAS_RATE_WINDOW_MS = 60_000

/** Nombre de reserva cuando WhatsApp y el perfil no traen nombre. */
export const QR_NOMBRE_SIN_RESERVA = "Sin nombre"

/** Lectura registrada (forma serializable que viaja a la UI). */
export interface LecturaQr {
  id: string
  phone: string
  nombre: string
  codigo: string
  createdAt: string
}

/** Espejo puro del CHECK de `qr_lecturas.codigo`: 8 del alfabeto, A y a. */
export function esCadenaDelGenerador(cadena: string): boolean {
  return esCadenaValida(cadena)
}

/** Número visible con `+` desde los dígitos canónicos del canal. */
export function telefonoVisible(digitos: string): string {
  return `+${digitos.replace(/\D+/g, "")}`
}

/**
 * Nombre visible de la lectura: `pushName` de WhatsApp → nombre del perfil
 * del panel → «Sin nombre». Nunca devuelve un hueco.
 */
export function nombreVisible(input: {
  pushName?: string | null
  nombrePerfil?: string | null
}): string {
  const push =
    typeof input.pushName === "string" ? input.pushName.trim() : ""
  if (push.length > 0) return push
  const perfil =
    typeof input.nombrePerfil === "string" ? input.nombrePerfil.trim() : ""
  if (perfil.length > 0) return perfil
  return QR_NOMBRE_SIN_RESERVA
}

/** Línea exacta de la respuesta por WhatsApp a una lectura exitosa. */
export function textoLecturaQr(input: {
  nombre: string
  telefono: string
  codigo: string
}): string {
  return `${input.nombre} con número: ${telefonoVisible(input.telefono)}, el código registrado es ${input.codigo}`
}

/** Normaliza una frase cerrada: sin acentos, en minúsculas, sin puntas. */
function normalizarFrase(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu, "")
    .replace(/\s+/g, " ")
    .trim()
}

/**
 * Frases CERRADAS que piden leer un QR. Fail-closed: una oración libre que
 * mencione «qr» (p. ej. «no entiendo ese qr») NO cuenta — solo las frases
 * exactas de esta lista, tolerantes a mayúsculas, acentos y puntuación de
 * oración.
 */
const SOLICITUDES_QR = new Set([
  "qr",
  "codigo qr",
  "leer qr",
  "leer este qr",
  "leer el qr",
  "lee qr",
  "lee este qr",
  "lee el qr",
  "leeme este qr",
  "leeme el qr",
  "escanear qr",
  "escanear este qr",
  "escanear el qr",
  "escanea qr",
  "escanea este qr",
  "escanea el qr",
  "scan qr",
])

/** ¿El texto/caption es una petición explícita y cerrada de leer un QR? */
export function pareceSolicitudDeQr(texto: string): boolean {
  if (typeof texto !== "string") return false
  const frase = normalizarFrase(texto)
  if (frase.length === 0 || frase.length > 60) return false
  return SOLICITUDES_QR.has(frase)
}

/**
 * Guía cuando la foto no trae un QR legible del generador y el mensaje
 * pidió explícitamente un QR. Viaja con el aviso de baja normal del canal
 * (es una respuesta de guía, no la línea de lectura).
 */
export const TEXTO_QR_NO_LEIDO =
  "No pude leer el código QR de la foto. Asegúrate de que el código se vea completo, nítido y sin reflejos, y envíalo de nuevo como imagen."

/* ------------------------- plan de decodificación ------------------------- */

/** Recortes acotados para QR pequeño dentro de una foto grande. */
export type RecorteQr =
  | null
  | "centro"
  | "sup-izq"
  | "sup-der"
  | "inf-izq"
  | "inf-der"

export type RotacionQr = 0 | 90 | 180 | 270

/**
 * Una variante de preprocesado pura: el decodificador la aplica sobre la
 * imagen base (RGBA, lado mayor acotado). `escalaSoloSiChica` limita la
 * escala ×2 a fotos pequeñas (las grandes ya traen módulos suficientes).
 * `reduccion` (0<f<1) baja la imagen por promedio de área — es lo que
 * deshace el moiré/rejilla de las fotos tomadas a la pantalla — y
 * `desenfoque` (radio en px) suaviza la rejilla antes de jsQR.
 */
export interface IntentoLecturaQr {
  rotacion: RotacionQr
  escala: 1 | 2
  escalaSoloSiChica: boolean
  gris: boolean
  normalizar: boolean
  recorte: RecorteQr
  reduccion?: number
  desenfoque?: number
}

/** Lado mayor de la imagen base (límite de costo de jsQR). */
export const LADO_MAYOR_BASE_QR = 1_600
/** Por debajo de este lado mayor la imagen se considera «chica» (×2). */
export const LADO_CHICO_QR = 900
/** Factor de la reducción por área de las fotos de pantalla (moiré). */
export const FACTOR_REDUCCION_QR = 0.4
/** Radio del desenfoque de caja separable (px) tras reducir. */
export const RADIO_DESENFOQUE_QR = 1
/** Tope de píxeles aceptados por sharp (anti-DoS de descompresión). */
export const MAX_PIXELES_IMAGEN_QR = 25_000_000
/** Presupuesto total de la lectura (corta el plan aunque falten intentos). */
export const MAX_MS_LECTURA_QR = 4_000
/** Tope duro de intentos (el plan actual tiene 15). */
export const MAX_INTENTOS_QR = 16

const PLAN_QR: readonly IntentoLecturaQr[] = [
  // 1-2: fotos reales de pantalla (rejilla/moiré): reducción por área +
  // desenfoque leve. Van primero porque son baratos y deshacen la rejilla
  // que hace fallar (y encarece) a jsQR a resolución completa.
  {
    rotacion: 0,
    escala: 1,
    escalaSoloSiChica: false,
    gris: true,
    normalizar: true,
    recorte: null,
    reduccion: FACTOR_REDUCCION_QR,
    desenfoque: RADIO_DESENFOQUE_QR,
  },
  {
    rotacion: 0,
    escala: 1,
    escalaSoloSiChica: false,
    gris: false,
    normalizar: false,
    recorte: null,
    reduccion: FACTOR_REDUCCION_QR,
    desenfoque: RADIO_DESENFOQUE_QR,
  },
  // 3-4: imagen completa (QR nítido o pequeño que la reducción aplastaría).
  {
    rotacion: 0,
    escala: 1,
    escalaSoloSiChica: false,
    gris: false,
    normalizar: false,
    recorte: null,
  },
  {
    rotacion: 0,
    escala: 1,
    escalaSoloSiChica: false,
    gris: true,
    normalizar: true,
    recorte: null,
  },
  // 5-6: QR diminuto: escala ×2 solo si la imagen es chica (lado ≤900).
  {
    rotacion: 0,
    escala: 2,
    escalaSoloSiChica: true,
    gris: false,
    normalizar: false,
    recorte: null,
  },
  {
    rotacion: 0,
    escala: 2,
    escalaSoloSiChica: true,
    gris: true,
    normalizar: true,
    recorte: null,
  },
  // 7-8: recorte central (QR centrado en una foto grande).
  {
    rotacion: 0,
    escala: 1,
    escalaSoloSiChica: false,
    gris: false,
    normalizar: false,
    recorte: "centro",
  },
  {
    rotacion: 0,
    escala: 1,
    escalaSoloSiChica: false,
    gris: true,
    normalizar: true,
    recorte: "centro",
    desenfoque: RADIO_DESENFOQUE_QR,
  },
  // 9-12: cuadrantes (QR pequeño fuera del centro).
  {
    rotacion: 0,
    escala: 2,
    escalaSoloSiChica: true,
    gris: true,
    normalizar: true,
    recorte: "sup-izq",
    desenfoque: RADIO_DESENFOQUE_QR,
  },
  {
    rotacion: 0,
    escala: 2,
    escalaSoloSiChica: true,
    gris: true,
    normalizar: true,
    recorte: "sup-der",
    desenfoque: RADIO_DESENFOQUE_QR,
  },
  {
    rotacion: 0,
    escala: 2,
    escalaSoloSiChica: true,
    gris: true,
    normalizar: true,
    recorte: "inf-izq",
    desenfoque: RADIO_DESENFOQUE_QR,
  },
  {
    rotacion: 0,
    escala: 2,
    escalaSoloSiChica: true,
    gris: true,
    normalizar: true,
    recorte: "inf-der",
    desenfoque: RADIO_DESENFOQUE_QR,
  },
  // 13-15: respaldo de orientación (jsQR ya tolera rotaciones, pero una
  // foto girada con ruido puede necesitar el giro explícito).
  {
    rotacion: 90,
    escala: 1,
    escalaSoloSiChica: false,
    gris: true,
    normalizar: true,
    recorte: null,
  },
  {
    rotacion: 180,
    escala: 1,
    escalaSoloSiChica: false,
    gris: true,
    normalizar: true,
    recorte: null,
  },
  {
    rotacion: 270,
    escala: 1,
    escalaSoloSiChica: false,
    gris: true,
    normalizar: true,
    recorte: null,
  },
]

/**
 * Lista acotada y determinista de variantes de preprocesado. Copia nueva en
 * cada llamada para que un consumidor no pueda mutar el plan compartido.
 */
export function planDeIntentos(): IntentoLecturaQr[] {
  if (PLAN_QR.length > MAX_INTENTOS_QR) {
    throw new Error("Plan de lectura QR fuera de tope")
  }
  return PLAN_QR.map((intento) => ({ ...intento }))
}

/** Longitud del contrato (re-export explícito para consumidores del lector). */
export const LECTOR_QR_LONGITUD = QR_LONGITUD
/** Alfabeto del contrato (re-export explícito). */
export const LECTOR_QR_ALFABETO = QR_ALFABETO
