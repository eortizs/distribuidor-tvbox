import jsQR from "jsqr"
import sharp from "sharp"

import {
  LADO_CHICO_QR,
  LADO_MAYOR_BASE_QR,
  MAX_INTENTOS_QR,
  MAX_MS_LECTURA_QR,
  MAX_PIXELES_IMAGEN_QR,
  planDeIntentos,
  type IntentoLecturaQr,
  type RecorteQr,
  type RotacionQr,
} from "../../lib/lector-qr.ts"

/*
 * Decodificador DETERMINISTA del QR del Generador (`/modulos/generador-qr`):
 * sharp normaliza la foto (EXIF, lado mayor acotado, RGBA) y jsQR busca el
 * símbolo sobre un plan corto de variantes puras (reducción por área +
 * desenfoque para el moiré de las fotos de pantalla, contraste, escala ×2 si
 * es chica, recortes, rotaciones). Sin LLM de visión y sin red.
 *
 * NO valida el contrato del contenido: devuelve lo decodificado o null; el
 * llamador decide con `esCadenaDelGenerador` (un QR de banco/URL se decodifica
 * y luego se rechaza).
 */

/** Imagen base ya orientada y acotada, en RGBA (4 bytes por píxel). */
interface ImagenRgba {
  datos: Uint8ClampedArray
  ancho: number
  alto: number
}

/**
 * Convierte los bytes de la foto en una imagen base RGBA: auto-orienta EXIF
 * (`.rotate()`), acota el lado mayor (costo de jsQR) y rechaza imágenes por
 * arriba de `MAX_PIXELES_IMAGEN_QR` (`limitInputPixels`, anti-DoS). Cualquier
 * fallo de decodificación del archivo ⇒ null.
 */
async function imagenBaseRgba(bytes: Buffer): Promise<ImagenRgba | null> {
  try {
    const { data, info } = await sharp(bytes, {
      limitInputPixels: MAX_PIXELES_IMAGEN_QR,
      animated: false,
    })
      .rotate()
      .resize({
        width: LADO_MAYOR_BASE_QR,
        height: LADO_MAYOR_BASE_QR,
        fit: "inside",
        withoutEnlargement: true,
      })
      .toColourspace("srgb")
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })
    if (info.width <= 0 || info.height <= 0 || info.channels !== 4) {
      return null
    }
    return {
      datos: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength),
      ancho: info.width,
      alto: info.height,
    }
  } catch {
    return null
  }
}

/** Rectángulo de recorte en píxeles (siempre dentro de la imagen). */
function rectanguloRecorte(
  ancho: number,
  alto: number,
  recorte: RecorteQr
): { x: number; y: number; ancho: number; alto: number } | null {
  if (recorte === null) return null
  if (recorte === "centro") {
    const w = Math.max(1, Math.round(ancho * 0.6))
    const h = Math.max(1, Math.round(alto * 0.6))
    return { x: Math.floor((ancho - w) / 2), y: Math.floor((alto - h) / 2), ancho: w, alto: h }
  }
  const w = Math.max(1, Math.floor(ancho / 2))
  const h = Math.max(1, Math.floor(alto / 2))
  switch (recorte) {
    case "sup-izq":
      return { x: 0, y: 0, ancho: w, alto: h }
    case "sup-der":
      return { x: ancho - w, y: 0, ancho: w, alto: h }
    case "inf-izq":
      return { x: 0, y: alto - h, ancho: w, alto: h }
    case "inf-der":
      return { x: ancho - w, y: alto - h, ancho: w, alto: h }
  }
}

function recortar(
  imagen: ImagenRgba,
  rect: { x: number; y: number; ancho: number; alto: number }
): ImagenRgba {
  const datos = new Uint8ClampedArray(rect.ancho * rect.alto * 4)
  for (let fila = 0; fila < rect.alto; fila++) {
    const origen = ((rect.y + fila) * imagen.ancho + rect.x) * 4
    const destino = fila * rect.ancho * 4
    datos.set(
      imagen.datos.subarray(origen, origen + rect.ancho * 4),
      destino
    )
  }
  return { datos, ancho: rect.ancho, alto: rect.alto }
}

/**
 * Reduce la imagen por promedio de área (cada píxel destino promedia su
 * bloque de origen con cobertura exacta). Quita la rejilla fina/moiré de las
 * fotos tomadas a una pantalla y baja el costo de jsQR.
 */
function reducirPorArea(imagen: ImagenRgba, factor: number): ImagenRgba {
  const nuevoAncho = Math.max(1, Math.round(imagen.ancho * factor))
  const nuevoAlto = Math.max(1, Math.round(imagen.alto * factor))
  if (nuevoAncho >= imagen.ancho && nuevoAlto >= imagen.alto) return imagen
  const salida = new Uint8ClampedArray(nuevoAncho * nuevoAlto * 4)
  for (let ty = 0; ty < nuevoAlto; ty++) {
    const y0 = (ty * imagen.alto) / nuevoAlto
    const y1 = ((ty + 1) * imagen.alto) / nuevoAlto
    const iy0 = Math.floor(y0)
    const iy1 = Math.ceil(y1)
    for (let tx = 0; tx < nuevoAncho; tx++) {
      const x0 = (tx * imagen.ancho) / nuevoAncho
      const x1 = ((tx + 1) * imagen.ancho) / nuevoAncho
      const ix0 = Math.floor(x0)
      const ix1 = Math.ceil(x1)
      let rojo = 0
      let verde = 0
      let azul = 0
      let pesoTotal = 0
      for (let sy = iy0; sy < iy1; sy++) {
        const wy = Math.min(y1, sy + 1) - Math.max(y0, sy)
        if (wy <= 0) continue
        for (let sx = ix0; sx < ix1; sx++) {
          const wx = Math.min(x1, sx + 1) - Math.max(x0, sx)
          if (wx <= 0) continue
          const peso = wx * wy
          const origen = (sy * imagen.ancho + sx) * 4
          rojo += imagen.datos[origen] * peso
          verde += imagen.datos[origen + 1] * peso
          azul += imagen.datos[origen + 2] * peso
          pesoTotal += peso
        }
      }
      const destino = (ty * nuevoAncho + tx) * 4
      salida[destino] = Math.round(rojo / pesoTotal)
      salida[destino + 1] = Math.round(verde / pesoTotal)
      salida[destino + 2] = Math.round(azul / pesoTotal)
      salida[destino + 3] = 255
    }
  }
  return { datos: salida, ancho: nuevoAncho, alto: nuevoAlto }
}

/** Desenfoque de caja separable (radio en píxeles) sobre RGBA. */
function desenfocarCaja(imagen: ImagenRgba, radio: number): ImagenRgba {
  const r = Math.floor(radio)
  if (r <= 0) return imagen
  const { datos, ancho, alto } = imagen
  const horizontal = new Uint8ClampedArray(datos.length)
  const salida = new Uint8ClampedArray(datos.length)
  const vecinos = 2 * r + 1
  for (let y = 0; y < alto; y++) {
    for (let x = 0; x < ancho; x++) {
      let rojo = 0
      let verde = 0
      let azul = 0
      for (let dx = -r; dx <= r; dx++) {
        const xx = Math.max(0, Math.min(ancho - 1, x + dx))
        const origen = (y * ancho + xx) * 4
        rojo += datos[origen]
        verde += datos[origen + 1]
        azul += datos[origen + 2]
      }
      const destino = (y * ancho + x) * 4
      horizontal[destino] = Math.round(rojo / vecinos)
      horizontal[destino + 1] = Math.round(verde / vecinos)
      horizontal[destino + 2] = Math.round(azul / vecinos)
      horizontal[destino + 3] = 255
    }
  }
  for (let y = 0; y < alto; y++) {
    for (let x = 0; x < ancho; x++) {
      let rojo = 0
      let verde = 0
      let azul = 0
      for (let dy = -r; dy <= r; dy++) {
        const yy = Math.max(0, Math.min(alto - 1, y + dy))
        const origen = (yy * ancho + x) * 4
        rojo += horizontal[origen]
        verde += horizontal[origen + 1]
        azul += horizontal[origen + 2]
      }
      const destino = (y * ancho + x) * 4
      salida[destino] = Math.round(rojo / vecinos)
      salida[destino + 1] = Math.round(verde / vecinos)
      salida[destino + 2] = Math.round(azul / vecinos)
      salida[destino + 3] = 255
    }
  }
  return { datos: salida, ancho, alto }
}

/** Rotación en grados (múltiplos de 90) sobre un buffer RGBA. */
function rotar(imagen: ImagenRgba, rotacion: RotacionQr): ImagenRgba {
  if (rotacion === 0) return imagen
  const { datos, ancho, alto } = imagen
  const salida =
    rotacion === 180
      ? new Uint8ClampedArray(datos.length)
      : new Uint8ClampedArray(datos.length)
  const nuevoAncho = rotacion === 180 ? ancho : alto
  const nuevoAlto = rotacion === 180 ? alto : ancho
  for (let y = 0; y < alto; y++) {
    for (let x = 0; x < ancho; x++) {
      let nx: number
      let ny: number
      if (rotacion === 90) {
        nx = alto - 1 - y
        ny = x
      } else if (rotacion === 180) {
        nx = ancho - 1 - x
        ny = alto - 1 - y
      } else {
        nx = y
        ny = ancho - 1 - x
      }
      const origen = (y * ancho + x) * 4
      const destino = (ny * nuevoAncho + nx) * 4
      salida[destino] = datos[origen]
      salida[destino + 1] = datos[origen + 1]
      salida[destino + 2] = datos[origen + 2]
      salida[destino + 3] = datos[origen + 3]
    }
  }
  return { datos: salida, ancho: nuevoAncho, alto: nuevoAlto }
}

/** Escala ×2 bilineal (fotos chicas: módulos más grandes para jsQR). */
function escalarDoble(imagen: ImagenRgba): ImagenRgba {
  const { datos, ancho, alto } = imagen
  const nuevoAncho = ancho * 2
  const nuevoAlto = alto * 2
  const salida = new Uint8ClampedArray(nuevoAncho * nuevoAlto * 4)
  for (let y = 0; y < nuevoAlto; y++) {
    const fy = (y - 0.5) / 2
    const y0 = Math.max(0, Math.min(alto - 1, Math.floor(fy)))
    const y1 = Math.max(0, Math.min(alto - 1, y0 + 1))
    const wy = Math.max(0, Math.min(1, fy - Math.floor(fy)))
    for (let x = 0; x < nuevoAncho; x++) {
      const fx = (x - 0.5) / 2
      const x0 = Math.max(0, Math.min(ancho - 1, Math.floor(fx)))
      const x1 = Math.max(0, Math.min(ancho - 1, x0 + 1))
      const wx = Math.max(0, Math.min(1, fx - Math.floor(fx)))
      const i00 = (y0 * ancho + x0) * 4
      const i10 = (y0 * ancho + x1) * 4
      const i01 = (y1 * ancho + x0) * 4
      const i11 = (y1 * ancho + x1) * 4
      const destino = (y * nuevoAncho + x) * 4
      for (let canal = 0; canal < 4; canal++) {
        const arriba =
          datos[i00 + canal] * (1 - wx) + datos[i10 + canal] * wx
        const abajo =
          datos[i01 + canal] * (1 - wx) + datos[i11 + canal] * wx
        salida[destino + canal] = Math.round(
          arriba * (1 - wy) + abajo * wy
        )
      }
    }
  }
  return { datos: salida, ancho: nuevoAncho, alto: nuevoAlto }
}

/** Escala a grises y, si se pide, estira el contraste (min..max → 0..255). */
function grisYNormalizar(
  imagen: ImagenRgba,
  gris: boolean,
  normalizar: boolean
): ImagenRgba {
  if (!gris && !normalizar) return imagen
  const { datos } = imagen
  const pixeles = datos.length / 4
  const luma = new Uint8ClampedArray(pixeles)
  let minimo = 255
  let maximo = 0
  for (let i = 0; i < pixeles; i++) {
    const j = i * 4
    const valor = Math.round(
      0.299 * datos[j] + 0.587 * datos[j + 1] + 0.114 * datos[j + 2]
    )
    luma[i] = valor
    if (valor < minimo) minimo = valor
    if (valor > maximo) maximo = valor
  }
  const rango = maximo - minimo
  const salida = new Uint8ClampedArray(datos.length)
  for (let i = 0; i < pixeles; i++) {
    const j = i * 4
    let valor = luma[i]
    if (normalizar && rango > 0) {
      valor = Math.round(((valor - minimo) * 255) / rango)
    }
    if (gris) {
      salida[j] = valor
      salida[j + 1] = valor
      salida[j + 2] = valor
    } else {
      // Sin `gris` pero con `normalizar`: estira los canales originales con
      // el rango de luma (no se usa en el plan actual, se conserva coherente).
      const factor = normalizar && rango > 0 ? 255 / rango : 1
      salida[j] = Math.round((datos[j] - minimo) * factor)
      salida[j + 1] = Math.round((datos[j + 1] - minimo) * factor)
      salida[j + 2] = Math.round((datos[j + 2] - minimo) * factor)
    }
    salida[j + 3] = 255
  }
  return { datos: salida, ancho: imagen.ancho, alto: imagen.alto }
}

/** Aplica un intento del plan sobre la imagen base (null = se salta). */
function prepararIntento(
  base: ImagenRgba,
  intento: IntentoLecturaQr
): ImagenRgba | null {
  let actual = base
  if (
    typeof intento.reduccion === "number" &&
    intento.reduccion > 0 &&
    intento.reduccion < 1
  ) {
    actual = reducirPorArea(actual, intento.reduccion)
  }
  const rect = rectanguloRecorte(actual.ancho, actual.alto, intento.recorte)
  if (rect) actual = recortar(actual, rect)
  actual = rotar(actual, intento.rotacion)
  if (intento.escala === 2) {
    if (
      intento.escalaSoloSiChica &&
      Math.max(actual.ancho, actual.alto) > LADO_CHICO_QR
    ) {
      return null
    }
    actual = escalarDoble(actual)
  }
  actual = grisYNormalizar(actual, intento.gris, intento.normalizar)
  if (typeof intento.desenfoque === "number" && intento.desenfoque > 0) {
    actual = desenfocarCaja(actual, intento.desenfoque)
  }
  return actual
}

/**
 * Lee el contenido de un QR en la imagen. Solo `image/*`; devuelve el texto
 * decodificado o null si ningún intento del plan lo encuentra. La validación
 * del contrato (8 caracteres del generador) la hace el llamador.
 */
export async function leerQrDeImagen(
  bytes: Uint8Array,
  mimeType: string
): Promise<string | null> {
  if (typeof mimeType !== "string" || !mimeType.toLowerCase().startsWith("image/")) {
    return null
  }
  if (!bytes || bytes.byteLength === 0) return null
  const base = await imagenBaseRgba(Buffer.from(bytes))
  if (!base) return null

  const limite = Date.now() + MAX_MS_LECTURA_QR
  const intentos = planDeIntentos().slice(0, MAX_INTENTOS_QR)
  for (const intento of intentos) {
    if (Date.now() > limite) break
    const imagen = prepararIntento(base, intento)
    if (!imagen) continue
    // El QR del generador siempre es oscuro sobre placa blanca: no gastar
    // la pasada de inversión (duplica el costo de cada intento).
    const resultado = jsQR(imagen.datos, imagen.ancho, imagen.alto, {
      inversionAttempts: "dontInvert",
    })
    if (resultado && typeof resultado.data === "string" && resultado.data.length > 0) {
      return resultado.data
    }
  }
  return null
}
