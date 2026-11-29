/**
 * Pruebas del TICKET DE COMPRA como IMAGEN (src/server/tickets/):
 *
 * 1. Plantilla HTML pura (ticket-html.ts): inyección de datos con escape,
 *    secciones del diseño, marco de tamaño exacto y logo incrustado.
 * 2. Captura FIEL con el núcleo REAL (`chrome-print.ts`: resolución del
 *    binario del VPS + captura vía protocolo DevTools con clip exacto y
 *    escala 2x) y compresión JPEG de entrega (ticket-imagen.ts, sharp q80):
 *    JPEG BASELINE de 840×2160 (420×1080 @2x) en ~100 KB con contenido real.
 *    El formato es un REQUISITO de compatibilidad, no una preferencia: un
 *    WebP enviado como foto lo despliegan WhatsApp Web/Desktop pero no las
 *    apps del teléfono (caso real del 28/nov, WAHA #2321), por eso la suite
 *    fija JPEG y descarta el progresivo (el baseline es el más universal).
 *
 * Corre con Node directo (Node 24 elimina tipos al importar .ts):
 *
 *   node scripts/test-ticket-imagen.mjs
 *
 * Sin Chrome headless disponible las pruebas de imagen se marcan SKIP y la
 * suite pasa (la generación es feature opcional con fallback a texto).
 */
import assert from "node:assert/strict"
import { register } from "node:module"
import { mkdtemp, rm } from "node:fs/promises"

import sharp from "sharp"

import { resolverChromeBin } from "../src/server/tickets/chrome-print.ts"
import {
  renderTicketHtml,
  TICKET_ALTO_PX,
  TICKET_ANCHO_PX,
} from "../src/server/tickets/ticket-html.ts"

// El hook resuelve los imports internos SIN extensión de los módulos TS
// (patrón del repo, p. ej. "./chrome-print" dentro de ticket-imagen.ts).
// Debe registrarse ANTES del import dinámico de abajo.
register("./lib/ts-resolver.mjs", new URL(".", import.meta.url).href)
const { generarTicketImagen } = await import("../src/server/tickets/ticket-imagen.ts")

const tmp = await mkdtemp("/tmp/kilo/ticket-test-")
let passed = 0
const skips = []

function check(name, run) {
  run()
  passed += 1
}

/** Marcadores de un JPEG desde el SOI hasta el SOS (inicio del escaneo). */
function jpegMarkersUntilScan(buf) {
  const markers = []
  let i = 2
  while (i + 3 < buf.length) {
    if (buf[i] !== 0xff) break
    while (buf[i] === 0xff) i += 1
    const marker = buf[i]
    markers.push(marker)
    i += 1
    if (marker === 0xda) break
    i += buf.readUInt16BE(i)
  }
  return markers
}

const DATOS = {
  titulo: "Ticket de compra",
  subtitulo: "Gracias por seguir con nosotros",
  fecha: "28 de noviembre de 2026",
  hora: "10:14",
  folio: "849201",
  cliente: "Carlos Mendoza",
  concepto: "Plan 1 mes",
  metodoPago: "Transferencia",
  estado: "Pagado",
  total: "100.00",
  moneda: "MXN",
  etiquetaTotal: "Total",
  tagline: "miscelanea don polo",
  gracias: "¡Gracias por tu compra!",
  equipo: "SPEILink",
}

// ── 1. Plantilla HTML ──────────────────────────────────────────────────────

const html = renderTicketHtml(DATOS)

check("la plantilla inyecta todos los datos", () => {
  for (const texto of [
    DATOS.titulo,
    DATOS.folio,
    DATOS.cliente,
    DATOS.concepto,
    DATOS.metodoPago,
    DATOS.estado,
    `$${DATOS.total} ${DATOS.moneda}`,
    DATOS.fecha,
    DATOS.hora,
    DATOS.tagline,
    DATOS.gracias,
    DATOS.equipo,
  ]) {
    assert.ok(html.includes(texto), `falta: ${texto}`)
  }
})

check("los valores se HTML-escapean", () => {
  const escapado = renderTicketHtml({
    ...DATOS,
    cliente: 'Ana <"Pérez">',
  })
  assert.ok(escapado.includes("Ana &lt;&quot;Pérez&quot;&gt;"))
  assert.ok(!escapado.includes('Ana <"Pérez">'))
})

check("marco HTML del tamaño exacto del ticket", () => {
  assert.ok(
    html.includes(
      `@page { size: ${TICKET_ANCHO_PX}px ${TICKET_ALTO_PX}px; margin: 0 }`
    )
  )
  assert.ok(html.includes(`width:${TICKET_ANCHO_PX}px`))
  assert.ok(html.includes(`height:${TICKET_ALTO_PX - 32}px`))
})

check("logo Flujo incrustado (SVG inline, no por referencia)", () => {
  assert.ok(html.includes("<svg") && html.includes("Gradient1"))
  assert.ok(!html.includes('src="'))
})

check("sin JavaScript en la plantilla de servidor", () => {
  assert.ok(!html.includes("<script"))
})

// ── 2. Captura JPEG (núcleo real, como produce el ticket) ─────────────────

const chrome = resolverChromeBin()
let jpegBuffer = null

if (!chrome) {
  skips.push("imagen (sin Chrome headless disponible)")
} else {
  // A través de generarTicketImagen: la MISMA pieza que usa producción
  // (captura + compresión JPEG + archivo en storage/tickets/).
  const generado = await generarTicketImagen(
    { ...DATOS, folio: "ZZTEST" },
    "ticket-ZZTEST"
  )
  const { readFile } = await import("node:fs/promises")
  jpegBuffer = await readFile(generado.filePath)
  await rm(generado.filePath, { force: true })

  check("el archivo se genera como JPEG válido", () => {
    assert.equal(generado.mime, "image/jpeg")
    assert.ok(generado.fileName.endsWith(".jpg"))
    // Firma JFIF/Exif: SOI (FFD8) seguido de un marcador.
    assert.equal(jpegBuffer.subarray(0, 2).toString("hex"), "ffd8")
    assert.equal(jpegBuffer[2], 0xff)
    // Cierre EOI: el archivo no está truncado.
    assert.equal(jpegBuffer.subarray(-2).toString("hex"), "ffd9")
    assert.ok(jpegBuffer.length > 2_000, `peso sospechoso: ${jpegBuffer.length}`)
  })

  check("el JPEG es BASELINE (SOF0, sin SOF2 de progresivo)", () => {
    // Recorrido estructural: el SOF dice cómo está codificado el escaneo.
    const markers = jpegMarkersUntilScan(jpegBuffer)
    assert.ok(markers.includes(0xc0), `falta el SOF0 (baseline): ${markers.map((m) => m.toString(16)).join(" ")}`)
    assert.ok(!markers.includes(0xc2), "el JPEG salió progresivo: debe ser baseline")
    assert.equal(markers.at(-1), 0xda, "el recorrido debe terminar en el SOS")
  })

  check("dimensiones 420×1080 @2x = 840×2160", async () => {
    const meta = await sharp(jpegBuffer).metadata()
    assert.equal(meta.format, "jpeg")
    assert.equal(meta.width, TICKET_ANCHO_PX * 2)
    assert.equal(meta.height, TICKET_ALTO_PX * 2)
    assert.equal(meta.hasAlpha, false)
  })

  check("la imagen está COMPRIMIDA en POCOS KB (<120 KB)", () => {
    // El PNG crudo de la misma captura pesa ~150 KB; el JPEG de entrega debe
    // quedar por debajo conservando el contenido (medido: ~100 KB a q80).
    assert.ok(jpegBuffer.length < 120_000, `peso: ${jpegBuffer.length}`)
  })

  check("la captura trae contenido real (fuentes y gradientes)", () => {
    // Una captura en blanco vacía queda muy por debajo de este piso.
    assert.ok(jpegBuffer.length > 10_000, `peso: ${jpegBuffer.length}`)
  })

  // Datos con caracteres HTML: el escape sigue aplicando en el flujo real.
  const escapado = await generarTicketImagen(
    { ...DATOS, folio: "ZZTST2", cliente: 'Ana <"Pérez">' },
    "ticket-ZZTST2"
  )
  await rm(escapado.filePath, { force: true })
  check("el flujo real genera sin lanzar con datos con caracteres HTML", () => {
    assert.ok(escapado.filePath.endsWith(".jpg"))
  })
}

await rm(tmp, { recursive: true, force: true })
console.log(`ticket-imagen: ${passed} pruebas OK${skips.length ? ` (omitidas: ${skips.join(", ")})` : ""}`)
if (jpegBuffer) console.log(`  JPEG de muestra: ${jpegBuffer.length} bytes (${Math.round(jpegBuffer.length / 1024)} KB)`)
