import { mkdir, readdir, rm, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import { randomUUID } from "node:crypto"

import sharp from "sharp"

import { capturarImagenConChrome, resolverChromeBin } from "./chrome-print"
import { renderTicketHtml, TICKET_ALTO_PX, TICKET_ANCHO_PX, type TicketCompraDatos } from "./ticket-html"
import {
  renderTicketEsmeraldaHtml,
  TICKET_ESMERALDA_ANCHO_PX,
  type TicketEsmeraldaDatos,
} from "./ticket-esmeralda-html"

/*
 * Captura del ticket de compra como IMAGEN JPEG con el Chrome headless que
 * ya vive en el VPS (caché de navegadores de Playwright), vía protocolo
 * DevTools con marco de tamaño EXACTO y escala 2x — WhatsApp muestra la
 * imagen con el branding de inmediato (un PDF solo muestra un icono). La
 * captura sale PNG de Chrome y se comprime a JPEG con sharp (calidad 80:
 * ~100 KB vs ~150 KB del PNG, sin diferencia visible a tamaño real). Sin
 * dependencias nuevas. El fallo es DATO (el llamador degrada al mensaje de
 * texto de siempre — el pagador nunca se queda sin aviso).
 *
 * SIEMPRE JPEG BASELINE, NUNCA WEBP: un WebP enviado como foto
 * (`imageMessage` con `image/webp`) lo despliegan WhatsApp Web y Desktop
 * (motor de Chromium) pero NO las apps del teléfono — el ticket llegaba
 * «enviado» y visible en la computadora, ausente en el celular (28/nov;
 * mismo síntoma documentado en WAHA #2321 con este mismo motor). WebP es el
 * formato que WhatsApp reserva para stickers, y Baileys no transcodifica:
 * entrega los bytes y el mimetype tal cual.
 *
 * La imagen queda en `storage/tickets/` (gitignored) porque la fila de
 * `wa_outbox` la referencia por ruta: el dispatcher puede reenviarla en los
 * reintentos aunque el proceso se haya reiniciado. `podarTicketsViejos`
 * limpia las antiguas en el mantenimiento horario de la cola.
 */

const TICKETS_DIR = path.join(process.cwd(), "storage", "tickets")
/** Piso del archivo entregado en bytes: por debajo = captura vacía (un
 * ticket real pesa ~100 KB). */
const IMAGEN_MIN_BYTES = 2_000
/** Calidad JPEG de entrega (baseline, 4:2:0): sin diferencia visible a
 * tamaño real frente al PNG y ~100 KB (probado sobre captura real 840×2160). */
const TICKET_JPEG_CALIDAD = 80
const RETENCION_TICKETS_DIAS = 14

export interface TicketImagenGenerado {
  filePath: string
  fileName: string
  mime: "image/jpeg"
}

/** Núcleo compartido: HTML → captura PNG con Chrome → JPEG de entrega en
 * `storage/tickets/<base>.jpg`. Lanza si no hay Chrome o la captura falla:
 * el llamador decide el fallback. Exportado también para los demás
 * entregables imagen de la cola (Post-it: src/server/postit/render.ts). */
export async function generarImagenJpeg(input: {
  html: string
  nombreBase: string
  anchoPx: number
  altoPx?: number
  medirDocumento?: boolean
}): Promise<TicketImagenGenerado> {
  const bin = resolverChromeBin()
  if (!bin) throw new Error("ticket_chrome_no_encontrado")
  const seguro = input.nombreBase.replace(/[^A-Za-z0-9._-]/g, "").slice(0, 80)
  if (!seguro) throw new Error("ticket_nombre_invalido")

  await mkdir(TICKETS_DIR, { recursive: true })
  const imagenPath = path.join(TICKETS_DIR, `${seguro}.jpg`)
  const htmlPath = path.join(TICKETS_DIR, `${seguro}-${randomUUID()}.html`)
  await writeFile(htmlPath, input.html, "utf8")
  try {
    const png = await capturarImagenConChrome({
      bin,
      htmlPath,
      anchoPx: input.anchoPx,
      altoPx: input.altoPx,
      medirDocumento: input.medirDocumento,
    })
    if (png.length < IMAGEN_MIN_BYTES) {
      throw new Error("ticket_imagen_vacia")
    }
    // `flatten` compone un posible canal alfa de la captura sobre blanco
    // (el JPEG no tiene alfa; sin esto un fondo transparente saldría negro).
    const jpeg = await sharp(png)
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: TICKET_JPEG_CALIDAD })
      .toBuffer()
    if (jpeg.length < IMAGEN_MIN_BYTES) {
      throw new Error("ticket_imagen_vacia")
    }
    await writeFile(imagenPath, jpeg)
    return { filePath: imagenPath, fileName: `${seguro}.jpg`, mime: "image/jpeg" }
  } finally {
    await rm(htmlPath, { force: true }).catch(() => {})
  }
}

/**
 * Genera la imagen del ticket con los datos dados y la deja en
 * `storage/tickets/<base>.jpg`. Lanza si no hay Chrome o la captura falla:
 * el llamador decide el fallback.
 */
export async function generarTicketImagen(
  datos: TicketCompraDatos,
  nombreBase: string
): Promise<TicketImagenGenerado> {
  return generarImagenJpeg({
    html: renderTicketHtml(datos),
    nombreBase,
    anchoPx: TICKET_ANCHO_PX,
    altoPx: TICKET_ALTO_PX,
  })
}

/**
 * Ticket del negocio ESMERALDA (assets/ticket-esmeralda.html): marco de alto
 * DINÁMICO medido sobre el documento, así que la imagen crece con los
 * renglones de la comanda. Mismo JPEG baseline de entrega y mismo
 * `storage/tickets/`.
 */
export async function generarTicketEsmeraldaImagen(
  datos: TicketEsmeraldaDatos,
  nombreBase: string
): Promise<TicketImagenGenerado> {
  return generarImagenJpeg({
    html: renderTicketEsmeraldaHtml(datos),
    nombreBase,
    anchoPx: TICKET_ESMERALDA_ANCHO_PX,
    medirDocumento: true,
  })
}

/** Poda las imágenes entregadas o abandonadas (mantenimiento horario de la cola). */
export async function podarTicketsViejos(): Promise<void> {
  const nombres = await readdir(TICKETS_DIR).catch(() => [])
  if (nombres.length === 0) return
  const limite = Date.now() - RETENCION_TICKETS_DIAS * 24 * 60 * 60 * 1000
  for (const nombre of nombres) {
    const completo = path.join(TICKETS_DIR, nombre)
    const info = await stat(completo).catch(() => null)
    if (info && info.mtimeMs < limite) {
      await rm(completo, { force: true }).catch(() => {})
    }
  }
}
