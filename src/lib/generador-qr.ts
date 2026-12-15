/**
 * Lógica pura del módulo Generador QR (`/modulos/generador-qr`): cadena
 * aleatoria de 8 caracteres alfanuméricos (con al menos una mayúscula y una
 * minúscula) y su matriz QR en versión 1 (21×21, ECC M). Sin React y sin
 * imports `@/` para que las pruebas la importen con Node directo.
 */
import * as QRCode from "qrcode"

/** Versión fija del símbolo: la 1 mide siempre 21×21 módulos. */
export const QR_VERSION = 1

/**
 * Corrección de errores M (nunca H): 8 caracteres en modo byte caben en la
 * versión 1 con L/M/Q (capacidades 17/14/11) pero no con H (7); con H la
 * librería subiría a versión 2 (25×25).
 */
export const QR_ECC = "M"

/** Longitud del contenido: exactamente 8 caracteres. */
export const QR_LONGITUD = 8

/** Zona quieta estándar ISO alrededor del símbolo (en módulos). */
export const QR_ZONA_QUIETA = 4

/** Cadencia de renovación: una cadena (y un QR) nuevos cada segundo. */
export const QR_REFRESCO_MS = 1000

/** Alfabeto del contenido: 62 símbolos ASCII (A-Z, a-z, 0-9). */
export const QR_ALFABETO =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"

/** Lado del símbolo versión 1: 21×21 módulos. */
const QR_LADO_VERSION_1 = 21

/**
 * Límite de rechazo para muestrear sin sesgo: 248 = 4 × 62. Los bytes
 * 248..255 se descartan porque `byte % 62` los repartiría de forma desigual.
 */
const LIMITE_SESGO = Math.floor(256 / QR_ALFABETO.length) * QR_ALFABETO.length

/** Tope de intentos del sorteo; al agotarlo se construye una cadena válida. */
const MAX_SORTEOS = 64

/** Tamaño del lote en bytes que se pide a la fuente aleatoria. */
const LOTE_BYTES = QR_LONGITUD * 2

/** Tope de bytes leídos por intento (red de seguridad ante fuentes degeneradas). */
const MAX_BYTES_POR_SORTEO = LOTE_BYTES * 16

/** Fuente aleatoria con la firma de `crypto.getRandomValues`. */
export type FuenteAleatoria = (destino: Uint8Array) => Uint8Array

/** Opciones de `generarCadenaQr` (ambas inyectables para las pruebas). */
export interface OpcionesGenerarCadenaQr {
  aleatorio?: FuenteAleatoria
  distintaDe?: string
}

const esMayuscula = (caracter: string) => caracter >= "A" && caracter <= "Z"
const esMinuscula = (caracter: string) => caracter >= "a" && caracter <= "z"

/** ¿La cadena cumple longitud, alfabeto y al menos una mayúscula y minúscula? */
export function esCadenaValida(cadena: string): boolean {
  if (cadena.length !== QR_LONGITUD) return false
  let tieneMayuscula = false
  let tieneMinuscula = false
  for (const caracter of cadena) {
    if (!QR_ALFABETO.includes(caracter)) return false
    if (esMayuscula(caracter)) tieneMayuscula = true
    else if (esMinuscula(caracter)) tieneMinuscula = true
  }
  return tieneMayuscula && tieneMinuscula
}

/**
 * Un sorteo de 8 caracteres uniformes: pide bytes a la fuente y descarta los
 * ≥ 248 antes de mapearlos al alfabeto. Si una fuente degenerada no entrega
 * suficientes bytes aceptados, completa de forma determinista (la validación
 * posterior de `generarCadenaQr` corrige mayúscula/minúscula si hace falta).
 */
function sortearCadena(aleatorio: FuenteAleatoria): string {
  const aceptados: string[] = []
  const lote = new Uint8Array(LOTE_BYTES)
  let bytesLeidos = 0
  while (aceptados.length < QR_LONGITUD && bytesLeidos < MAX_BYTES_POR_SORTEO) {
    aleatorio(lote)
    bytesLeidos += lote.length
    for (let indice = 0; indice < lote.length; indice++) {
      if (aceptados.length === QR_LONGITUD) break
      const byte = lote[indice]
      if (byte >= LIMITE_SESGO) continue
      aceptados.push(QR_ALFABETO[byte % QR_ALFABETO.length])
    }
  }
  while (aceptados.length < QR_LONGITUD) {
    aceptados.push(QR_ALFABETO[0])
  }
  return aceptados.join("")
}

/**
 * Construcción forzada de una cadena válida distinta de la anterior: garantiza
 * mayúscula en la posición 0, minúscula en la 1 (si faltan) y, si sigue
 * coincidiendo con `distintaDe`, rota el último carácter dentro del alfabeto.
 * Es la red de seguridad que evita un bucle infinito con fuentes aleatorias
 * que nunca cumplan las reglas.
 */
function forzarCadena(base: string, distintaDe?: string): string {
  const caracteres = base.split("")
  while (caracteres.length < QR_LONGITUD) caracteres.push(QR_ALFABETO[0])
  caracteres.length = QR_LONGITUD
  if (!caracteres.some(esMayuscula)) caracteres[0] = "A"
  if (!caracteres.some(esMinuscula)) caracteres[1] = "a"

  let cadena = caracteres.join("")
  if (distintaDe !== undefined && cadena === distintaDe) {
    const ultimo = QR_LONGITUD - 1
    const indiceActual = QR_ALFABETO.indexOf(cadena[ultimo])
    for (let paso = 1; paso <= QR_ALFABETO.length; paso++) {
      const otro =
        QR_ALFABETO[(indiceActual + paso) % QR_ALFABETO.length]
      const prueba =
        cadena.slice(0, ultimo) + otro + cadena.slice(ultimo + 1)
      if (esCadenaValida(prueba) && prueba !== distintaDe) {
        cadena = prueba
        break
      }
    }
  }
  return cadena
}

/**
 * Genera la cadena del QR: 8 caracteres de `QR_ALFABETO` con al menos una
 * mayúscula y una minúscula, nunca igual a `distintaDe`. Sortea hasta
 * `MAX_SORTEOS` veces y, si no lo logra (fuente inyectada degenerada), la
 * construye forzada: siempre termina.
 */
export function generarCadenaQr({
  aleatorio,
  distintaDe,
}: OpcionesGenerarCadenaQr = {}): string {
  const fuente: FuenteAleatoria =
    aleatorio ??
    ((destino) => globalThis.crypto.getRandomValues(destino))
  let ultima = ""
  for (let intento = 0; intento < MAX_SORTEOS; intento++) {
    const candidata = sortearCadena(fuente)
    ultima = candidata
    if (esCadenaValida(candidata) && candidata !== distintaDe) {
      return candidata
    }
  }
  return forzarCadena(ultima, distintaDe)
}

/** Matriz QR versión 1 (21×21): datos binarios por fila. */
export interface MatrizQr {
  size: number
  version: number
  datos: Uint8Array
}

/**
 * Codifica la cadena en un QR de versión 1 con ECC M. Lanza si la librería
 * no devuelve exactamente versión 1 y 21×21 (protege el contrato de tamaño).
 */
export function matrizQr(cadena: string): MatrizQr {
  const codigo = QRCode.create(cadena, {
    version: QR_VERSION,
    errorCorrectionLevel: QR_ECC,
  })
  if (
    codigo.version !== QR_VERSION ||
    codigo.modules.size !== QR_LADO_VERSION_1
  ) {
    throw new Error(
      `QR fuera de contrato: versión ${codigo.version}, lado ${codigo.modules.size}`
    )
  }
  return {
    size: codigo.modules.size,
    version: codigo.version,
    datos: codigo.modules.data,
  }
}

/**
 * Convierte la matriz en un `d` de SVG para un `<path fill="#000">`: runs
 * horizontales de módulos oscuros por fila, desplazados por la zona quieta.
 * El resultado es determinista para la misma matriz.
 */
export function rutaSvgQr(
  datos: ArrayLike<number>,
  size: number,
  zonaQuieta: number = QR_ZONA_QUIETA
): string {
  if (size <= 0 || datos.length < size * size) {
    throw new Error("Matriz QR incompleta")
  }
  const tramos: string[] = []
  for (let fila = 0; fila < size; fila++) {
    let inicio = -1
    for (let columna = 0; columna <= size; columna++) {
      const oscuro =
        columna < size && datos[fila * size + columna] !== 0
      if (oscuro) {
        if (inicio === -1) inicio = columna
        continue
      }
      if (inicio !== -1) {
        const ancho = columna - inicio
        const x = inicio + zonaQuieta
        const y = fila + zonaQuieta
        tramos.push(`M${x} ${y}h${ancho}v1h-${ancho}z`)
        inicio = -1
      }
    }
  }
  return tramos.join("")
}
