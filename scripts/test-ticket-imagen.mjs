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
 * 3. Ticket ESMERALDA (ticket-esmeralda-html.ts): el pedido desglosado en la
 *    tabla de productos, sin fila de IVA, estado con color y captura real de
 *    ALTO DINÁMICO (el marco se mide sobre el documento y crece con los
 *    renglones de la comanda).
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
import {
  dineroTicketEsmeralda,
  renderTicketEsmeraldaHtml,
  TICKET_ESMERALDA_ANCHO_PX,
  TICKET_ESMERALDA_COPY,
} from "../src/server/tickets/ticket-esmeralda-html.ts"

// El hook resuelve los imports internos SIN extensión de los módulos TS
// (patrón del repo, p. ej. "./chrome-print" dentro de ticket-imagen.ts).
// Debe registrarse ANTES del import dinámico de abajo.
register("./lib/ts-resolver.mjs", new URL(".", import.meta.url).href)
const { generarTicketImagen, generarTicketEsmeraldaImagen } = await import(
  "../src/server/tickets/ticket-imagen.ts"
)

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

// ── 3. Ticket ESMERALDA (assets/ticket-esmeralda.html) ───────────────────

const ESM_ITEMS = [
  { cantidad: "2", nombre: "Refresco Coca-Cola 600 ml", precioUnitario: 25, subtotal: 50 },
  { cantidad: "1", nombre: "Sabritas Doritos 145 g", precioUnitario: 35, subtotal: 35 },
]

const ESM_DATOS = {
  ...TICKET_ESMERALDA_COPY,
  fechaLarga: "28 de noviembre de 2026",
  fechaCorta: "28/11/2026",
  hora: "10:14",
  folio: "AB12",
  items: ESM_ITEMS,
  subtotal: 85,
  iva: null,
  total: 85,
  moneda: "MXN",
  metodoPago: "Transferencia",
  estado: "Pagado",
}

const esmHtml = renderTicketEsmeraldaHtml(ESM_DATOS)

check("esmeralda: inyecta los datos del pedido", () => {
  for (const texto of [
    ESM_DATOS.folio,
    ESM_DATOS.fechaLarga,
    ESM_DATOS.fechaCorta,
    ESM_DATOS.hora,
    ESM_DATOS.metodoPago,
    ESM_DATOS.estado,
    TICKET_ESMERALDA_COPY.negocioNombre,
    TICKET_ESMERALDA_COPY.tiendaNombre,
    ESM_ITEMS[0].nombre,
    dineroTicketEsmeralda(25),
    dineroTicketEsmeralda(85),
    `${dineroTicketEsmeralda(85)} MXN`,
  ]) {
    assert.ok(esmHtml.includes(texto), `falta: ${texto}`)
  }
})

check("esmeralda: desglosa cada renglón (cantidad, precio y subtotal)", () => {
  const filas = esmHtml.match(/<tr><td>[^<]*<\/td><td>[^<]*<\/td><td>[^<]*<\/td><td>[^<]*<\/td><\/tr>/g) ?? []
  assert.equal(filas.length, ESM_ITEMS.length)
  assert.ok(filas[0].includes(">2<"))
  assert.ok(filas[0].includes(dineroTicketEsmeralda(50)))
})

check("esmeralda: sin fila de IVA cuando el pedido no la trae", () => {
  assert.ok(!esmHtml.includes("IVA ("))
  const conIva = renderTicketEsmeraldaHtml({
    ...ESM_DATOS,
    iva: { porcentaje: 16, monto: 13.6 },
  })
  assert.ok(conIva.includes("IVA (16%)"))
  assert.ok(conIva.includes(dineroTicketEsmeralda(13.6)))
})

check("esmeralda: los valores se HTML-escapean", () => {
  const escapado = renderTicketEsmeraldaHtml({
    ...ESM_DATOS,
    items: [{ cantidad: "1", nombre: 'Ana <"Pérez">', precioUnitario: 10, subtotal: 10 }],
  })
  assert.ok(escapado.includes("Ana &lt;&quot;Pérez&quot;&gt;"))
  assert.ok(!escapado.includes('Ana <"Pérez">'))
})

check("esmeralda: estado con color y pie con folio/fecha/hora", () => {
  assert.ok(esmHtml.includes('class="pago estado-ok"'))
  assert.ok(
    renderTicketEsmeraldaHtml({ ...ESM_DATOS, estado: "Pendiente" }).includes(
      'class="pago estado-warn"'
    )
  )
  assert.ok(
    renderTicketEsmeraldaHtml({ ...ESM_DATOS, estado: "Rechazado" }).includes(
      'class="pago estado-bad"'
    )
  )
  assert.ok(esmHtml.includes("Folio AB12&nbsp;&nbsp;|&nbsp;&nbsp;28/11/2026&nbsp;&nbsp;10:14"))
})

check("esmeralda: comanda vacía y plantilla sin JavaScript ni imágenes externas", () => {
  const vacio = renderTicketEsmeraldaHtml({ ...ESM_DATOS, items: [], subtotal: 0, total: 0 })
  assert.ok(vacio.includes('<td class="vacio" colspan="4">(sin productos)</td>'))
  assert.ok(!esmHtml.includes("<script"))
  assert.ok(!esmHtml.includes('src="'))
  assert.ok(esmHtml.includes("esm-g0"), "el logo va incrustado (SVG inline)")
})

check("esmeralda: las decoraciones se anclan al documento (captura de alto dinámico)", () => {
  // Con position:fixed quedarían fuera del clip en tickets altos; el
  // overflow:hidden evita que las decoraciones inflen el ancho medido.
  const indiceAbsoluto = esmHtml.indexOf(".decor{position:absolute")
  const indiceFixed = esmHtml.indexOf(".decor{position:fixed")
  assert.ok(indiceAbsoluto > 0)
  assert.ok(indiceFixed > 0 && indiceAbsoluto > indiceFixed)
  assert.ok(esmHtml.includes("overflow:hidden"))
})

if (!chrome) {
  skips.push("imagen esmeralda (sin Chrome headless disponible)")
} else {
  const { readFile } = await import("node:fs/promises")
  const corto = await generarTicketEsmeraldaImagen(
    { ...ESM_DATOS, folio: "ZZESM" },
    "ticket-ZZESM"
  )
  const cortoBuf = await readFile(corto.filePath)
  const cortoMeta = await sharp(cortoBuf).metadata()
  await rm(corto.filePath, { force: true })

  check("esmeralda: el archivo se genera como JPEG BASELINE", () => {
    assert.equal(corto.mime, "image/jpeg")
    assert.equal(cortoBuf.subarray(0, 2).toString("hex"), "ffd8")
    assert.equal(cortoBuf.subarray(-2).toString("hex"), "ffd9")
    const markers = jpegMarkersUntilScan(cortoBuf)
    assert.ok(markers.includes(0xc0), "falta el SOF0 (baseline)")
    assert.ok(!markers.includes(0xc2), "el JPEG salió progresivo")
  })

  check("esmeralda: ancho del template a 2x y sin canal alfa", () => {
    assert.equal(cortoMeta.format, "jpeg")
    assert.equal(cortoMeta.width, TICKET_ESMERALDA_ANCHO_PX * 2)
    assert.equal(cortoMeta.hasAlpha, false)
    assert.ok(cortoMeta.height > cortoMeta.width, "el ticket es vertical")
    assert.ok(cortoBuf.length > 10_000, `peso sospechoso: ${cortoBuf.length}`)
  })

  // El alto es DINÁMICO: crece con los renglones de la comanda.
  const largo = await generarTicketEsmeraldaImagen(
    {
      ...ESM_DATOS,
      folio: "ZZESM2",
      items: Array.from({ length: 20 }, (_, indice) => ({
        cantidad: "1",
        nombre: `Artículo de prueba ${indice + 1}`,
        precioUnitario: 10,
        subtotal: 10,
      })),
      subtotal: 200,
      total: 200,
    },
    "ticket-ZZESM2"
  )
  const largoBuf = await readFile(largo.filePath)
  const largoMeta = await sharp(largoBuf).metadata()
  await rm(largo.filePath, { force: true })

  check("esmeralda: el alto crece con los renglones del pedido", () => {
    // La escala de nitidez baja en comandas largas (2x → 1.5x → 1x), así que
    // la comparación se hace en px CSS del documento.
    const escalaCorto = cortoMeta.width / TICKET_ESMERALDA_ANCHO_PX
    const escalaLargo = largoMeta.width / TICKET_ESMERALDA_ANCHO_PX
    assert.ok([1, 1.5, 2].includes(escalaCorto), `escala corta: ${escalaCorto}`)
    assert.ok([1, 1.5, 2].includes(escalaLargo), `escala larga: ${escalaLargo}`)
    const altoCortoCss = cortoMeta.height / escalaCorto
    const altoLargoCss = largoMeta.height / escalaLargo
    assert.ok(
      altoLargoCss > altoCortoCss + 400,
      `20 renglones (${altoLargoCss}) deberían ser más altos que 2 (${altoCortoCss})`
    )
  })

  const escapado = await generarTicketEsmeraldaImagen(
    {
      ...ESM_DATOS,
      folio: "ZZESM3",
      items: [{ cantidad: "1", nombre: 'Ana <"Pérez">', precioUnitario: 10, subtotal: 10 }],
    },
    "ticket-ZZESM3"
  )
  await rm(escapado.filePath, { force: true })
  check("esmeralda: el flujo real genera sin lanzar con caracteres HTML", () => {
    assert.ok(escapado.filePath.endsWith(".jpg"))
  })
}

await rm(tmp, { recursive: true, force: true })
console.log(`ticket-imagen: ${passed} pruebas OK${skips.length ? ` (omitidas: ${skips.join(", ")})` : ""}`)
if (jpegBuffer) console.log(`  JPEG de muestra: ${jpegBuffer.length} bytes (${Math.round(jpegBuffer.length / 1024)} KB)`)
