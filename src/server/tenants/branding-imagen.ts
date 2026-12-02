import sharp, { type Metadata, type OutputInfo } from "sharp"

import { BRANDING_SVG_MAX_BYTES } from "../../lib/branding"

/**
 * Rasterización del logo de branding (2026-12-02): puro (solo sharp), sin
 * BD ni Next — testeable con Node directo (scripts/test-tenant-branding.mjs).
 * El patrón de composición es el de assets/generate-icons.mjs: se rasteriza
 * el SVG, se recorta el margen transparente (trim) y el centrado posterior
 * es geométrico sobre el raster — la convención de signos de trimOffset* de
 * sharp es una trampa conocida (ver AGENTS.md). El SVG es SOLO entrada: aquí
 * salen PNG (el vector jamás se sirve — sin superficie XSS).
 */

export const CANVAS = 512
/** Radio del cuadro redondeado del icono estándar (proporción de la casa). */
export const CORNER = Math.round(0.22 * CANVAS)
/** Alto máximo de la marca dentro del icono estándar. */
export const MARK_HEIGHT = 440
/** Alto de la marca en el maskable: cabe en el círculo seguro (80%). */
export const MASKABLE_HEIGHT = 300
/** Fondo del icono (mismo azulejo claro que los iconos de la casa). */
export const TILE = "#fcfcfb"
/** Un SVG que declare un raster mayor a esto se rechaza (memoria de sharp). */
export const MAX_RASTER_SIDE = 4096

/** Error de validación/rasterización con el código del contrato de acciones. */
export class BrandingImagenError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

export interface BrandingMark {
  data: Buffer
  width: number
  height: number
}

export interface BrandingPngs {
  /** Marca limpia (fondo transparente, ≤512) para cabecera/splash/login. */
  logo: Buffer
  icono192: Buffer
  icono512: Buffer
  maskable: Buffer
}

/** Tope del SVG, por aquí también (la fuente única vive en src/lib/branding). */
export { BRANDING_SVG_MAX_BYTES }

/**
 * Marca recortada del SVG: se rasteriza y se quita el margen transparente.
 * Lanza BrandingImagenError con el código del contrato si el SVG no sirve.
 */
export async function rasterizarMarca(svg: Buffer): Promise<BrandingMark> {
  let metadata: Metadata
  try {
    metadata = await sharp(svg).metadata()
  } catch {
    throw new BrandingImagenError(
      "svg_invalido",
      "El archivo no es un SVG válido. Exporta el logo como SVG y vuelve a intentarlo."
    )
  }
  const width = Number(metadata.width)
  const height = Number(metadata.height)
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    throw new BrandingImagenError(
      "svg_invalido",
      "El SVG no declara dimensiones utilizables. Incluye width/height o viewBox."
    )
  }
  if (Math.max(width, height) > MAX_RASTER_SIDE) {
    throw new BrandingImagenError(
      "svg_demasiado_grande",
      "El SVG declara dimensiones demasiado grandes. Reduce el lienzo (512 px es suficiente)."
    )
  }

  let raster: { data: Buffer; info: OutputInfo }
  try {
    raster = await sharp(svg)
      .png()
      .trim({ threshold: 1 })
      .toBuffer({ resolveWithObject: true })
  } catch {
    throw new BrandingImagenError(
      "svg_invalido",
      "No se pudo rasterizar el SVG. Verifica que el archivo abra en un navegador."
    )
  }
  if (!raster.info.width || !raster.info.height) {
    throw new BrandingImagenError(
      "svg_vacio",
      "El SVG quedó vacío al recortar el margen: no tiene contenido visible."
    )
  }
  // El trim de sharp no recorta una imagen TOTALMENTE transparente (su
  // píxel semilla ya es transparente): se verifica contenido alfa real.
  if (raster.info.channels === 4) {
    const stats = await sharp(raster.data).stats()
    if (stats.channels[3]?.max === 0) {
      throw new BrandingImagenError(
        "svg_vacio",
        "El SVG no tiene contenido visible (todo transparente)."
      )
    }
  }
  return {
    data: raster.data,
    width: raster.info.width,
    height: raster.info.height,
  }
}

/** Raster de la marca escalado para caber en `target` (lado mayor). */
export async function marcaACabo(
  mark: BrandingMark,
  target: number
): Promise<{ data: Buffer; width: number; height: number }> {
  const scale = target / Math.max(mark.width, mark.height)
  const width = Math.max(1, Math.round(mark.width * scale))
  const height = Math.max(1, Math.round(mark.height * scale))
  const data = await sharp(mark.data).resize(width, height).png().toBuffer()
  return { data, width, height }
}

/** Azulejo `#fcfcfb` con la marca centrada; icono cuadrado de 512 listo. */
export async function componerIcono(
  mark: BrandingMark,
  { height, radius }: { height: number; radius?: number }
): Promise<Buffer> {
  const resized = await marcaACabo(mark, height)
  const left = Math.round((CANVAS - resized.width) / 2)
  const top = Math.round((CANVAS - resized.height) / 2)
  const tile = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${CANVAS} ${CANVAS}" width="${CANVAS}" height="${CANVAS}"><rect width="${CANVAS}" height="${CANVAS}"${radius ? ` rx="${radius}"` : ""} fill="${TILE}"/></svg>`
  return sharp(Buffer.from(tile))
    .composite([{ input: resized.data, left, top }])
    .png()
    .toBuffer()
}

/** Los cuatro PNG del branding desde un SVG ya validado en forma. */
export async function generarPngsDeBranding(
  svg: Buffer
): Promise<BrandingPngs> {
  const mark = await rasterizarMarca(svg)
  const iconoBase = await componerIcono(mark, {
    height: MARK_HEIGHT,
    radius: CORNER,
  })
  const [logo, icono192, icono512, maskable] = await Promise.all([
    marcaACabo(mark, CANVAS).then((r) => r.data),
    sharp(iconoBase).resize(192, 192).png({ compressionLevel: 9 }).toBuffer(),
    sharp(iconoBase).png({ compressionLevel: 9 }).toBuffer(),
    componerIcono(mark, { height: MASKABLE_HEIGHT }).then((b) =>
      sharp(b).resize(512, 512).png({ compressionLevel: 9 }).toBuffer()
    ),
  ])
  return { logo, icono192, icono512, maskable }
}
