/**
 * Pruebas del módulo POST-IT (broadcast WhatsApp, /modulos/post-it):
 *
 * 1. Dominio puro (src/lib/postit.ts): validación de límites, los CUATRO
 *    slots siempre presentes (un hueco sin datos conserva el ejemplo del
 *    template — «$1,250.00» — por eso vacío = string vacío), inyección del
 *    JSON tras <body> con escape de `</script>`, caption y fecha meta.
 * 2. Captura FIEL con el núcleo REAL (`chrome-print.ts` + `ticket-imagen.ts`):
 *    JPEG BASELINE (el formato es un requisito de compatibilidad de
 *    WhatsApp, jamás WebP) de ancho 528 px @ escala por alto, y el post-it
 *    CRECE con el texto (alto dinámico medido sobre el documento).
 * 3. Template legible desde assets/post-it.html (fuente del dueño).
 *
 * Corre con Node directo (Node 24 elimina tipos al importar .ts):
 *
 *   node scripts/test-postit.mjs
 *
 * Sin Chrome headless disponible las pruebas de captura se marcan SKIP y
 * la suite pasa.
 */
import assert from "node:assert/strict"
import { register } from "node:module"

import sharp from "sharp"

// El hook resuelve los imports internos SIN extensión de los módulos TS
// (patrón del repo). Debe registrarse ANTES del import dinámico de abajo.
register("./lib/ts-resolver.mjs", new URL(".", import.meta.url).href)

const { resolverChromeBin } = await import("../src/server/tickets/chrome-print.ts")
const {
  componerPostItHtml,
  validarPostItDatos,
  captionPostIt,
  fechaMetaPostIt,
  POSTIT_TITULO_MAX,
  POSTIT_DATO_MAX,
  POSTIT_CONTENIDO_MAX,
} = await import("../src/lib/postit.ts")
const {
  generarPostItImagenParaEnvio,
  leerTemplatePostIt,
} = await import("../src/server/postit/render.ts")

// Las herramientas del asistente (capa compartida executeAssistantTool)
// importan src/server/db.ts, que exige DATABASE_URL al crearse el Pool — la
// prueba solo inspecciona el REGISTRO de esquemas (sin consultas), así que
// alcanza un valor de forma válida que jamás se conecta.
process.env.DATABASE_URL ??= "postgres://localhost:5432/postit-test"
const { ASSISTANT_TOOLS } = await import("../src/server/asistente/tools.ts")

let passed = 0
const skips = []

function check(nombre, run) {
  run()
  passed += 1
}

async function checkAsync(nombre, run) {
  await run()
  passed += 1
}

// ---------- 1. dominio puro ----------

check("validación: vacío rechaza con mensaje", () => {
  const r = validarPostItDatos({})
  assert.equal(r.error !== null, true)
  assert.match(r.error, /al menos/i)
})

check("validación: solo espacios cuenta como vacío", () => {
  const r = validarPostItDatos({ titulo: "   ", dato: "\n", contenido: "  " })
  assert.equal(r.error !== null, true)
})

check("validación: título solo es válido", () => {
  const r = validarPostItDatos({ titulo: "Hola", dato: "", contenido: "" })
  assert.equal(r.error, null)
  assert.equal(r.datos.titulo, "Hola")
})

check("validación: topes", () => {
  const largo = "x".repeat(POSTIT_TITULO_MAX + 1)
  const r1 = validarPostItDatos({ titulo: largo, dato: "", contenido: "" })
  assert.match(r1.error, /título/)
  const r2 = validarPostItDatos({ titulo: "", dato: "x".repeat(POSTIT_DATO_MAX + 1), contenido: "" })
  assert.match(r2.error, /cifra/)
  const r3 = validarPostItDatos({ titulo: "", dato: "", contenido: "y".repeat(POSTIT_CONTENIDO_MAX + 1) })
  assert.match(r3.error, /mensaje/)
})

check("validación: CRLF normalizado y sin recorte interior", () => {
  const r = validarPostItDatos({ titulo: "", dato: "", contenido: "a\r\nb" })
  assert.equal(r.error, null)
  assert.equal(r.datos.contenido, "a\nb")
})

check("composición: los CUATRO slots siempre presentes", () => {
  const template = "<html><body><main></main><script>var datos = window.POSTIT;</script></body></html>"
  const html = componerPostItHtml(template, { titulo: "T", dato: "", contenido: "" }, "4 dic 2026")
  assert.match(html, /"titulo":"T"/)
  assert.match(html, /"dato":""/)
  assert.match(html, /"contenido":""/)
  assert.match(html, /"meta":"4 dic 2026"/)
})

check("composición: inyección justo tras <body>", () => {
  const template = "<html><head></head><body>\n<main></main><script>var datos = window.POSTIT;</script></body></html>"
  const html = componerPostItHtml(template, { titulo: "T", dato: "", contenido: "" }, "")
  assert.equal(html.startsWith("<html><head></head><body><script>window.POSTIT"), true)
  assert.ok(html.includes("<body><script>window.POSTIT = "))
  // La inyección queda ANTES del script que llena los slots.
  assert.ok(html.indexOf("window.POSTIT") < html.lastIndexOf("<script>var datos"))
})

check("composición: `</script>` en el mensaje no rompe la etiqueta", () => {
  const template = "<html><body><script>var datos = window.POSTIT;</script></body></html>"
  const html = componerPostItHtml(
    template,
    { titulo: "", dato: "", contenido: "malicioso </script><b>negrita</b>" },
    ""
  )
  // El `<` del contenido viaja escapado como \u003c: la etiqueta cierra sola.
  assert.ok(!html.includes("</script><b>"))
  assert.ok(html.includes("\\u003c/script>"))
})

check("caption: con y sin título", () => {
  assert.equal(captionPostIt({ titulo: "Aviso", dato: "", contenido: "" }), "Post-it · Aviso")
  assert.equal(captionPostIt({ titulo: "", dato: "", contenido: "x" }), "Post-it")
})

check("fecha meta: formato CDMX determinista", () => {
  // 2026-12-04 22:30 UTC = 16:30 CDMX el mismo día.
  const fecha = new Date("2026-12-04T22:30:00Z")
  const meta = fechaMetaPostIt(fecha)
  assert.match(meta, /2026/)
  assert.match(meta, /dic/)
})

// ---------- 2. template ----------

await checkAsync("template del dueño legible y con ancla <body>", async () => {
  const template = await leerTemplatePostIt()
  assert.ok(template.includes("<body>"))
  assert.ok(template.includes('data-slot="titulo"'))
  assert.ok(template.includes("window.POSTIT"))
})

// ---------- 3. captura real ----------

const bin = resolverChromeBin()
if (!bin) {
  skips.push("captura (sin Chrome headless en esta máquina)")
} else {
  await checkAsync("captura: JPEG baseline del post-it corto", async () => {
    const imagen = await generarPostItImagenParaEnvio(
      { titulo: "Prueba", dato: "$99", contenido: "Hola equipo.\n\nSaludos.", },
      "zztest-corto"
    )
    const buffer = await import("node:fs/promises").then((m) => m.readFile(imagen.filePath))
    // Firma JPEG: SOI + EOI.
    assert.equal(buffer[0], 0xff)
    assert.equal(buffer[1], 0xd8)
    assert.equal(buffer[buffer.length - 2], 0xff)
    assert.equal(buffer[buffer.length - 1], 0xd9)
    // Baseline: marcador SOF0 presente y SIN SOF2 (progresivo).
    let sof0 = false
    let sof2 = false
    for (let i = 2; i < buffer.length - 1; ) {
      if (buffer[i] !== 0xff) { i += 1; continue }
      const marker = buffer[i + 1]
      if (marker === 0xc0) sof0 = true
      if (marker === 0xc2) sof2 = true
      const len = buffer.readUInt16BE(i + 2)
      i += 2 + len
    }
    assert.equal(sof0, true, "debe ser JPEG baseline (SOF0)")
    assert.equal(sof2, false, "no debe ser progresivo (SOF2)")
    const meta = await sharp(buffer).metadata()
    // 528 px CSS @ escala 2 (alto normal): 1056 px de ancho.
    assert.equal(meta.width, 1056)
    assert.ok(meta.height >= 800, `alto razonable, salió ${meta.height}`)
    assert.equal(imagen.mime, "image/jpeg")
    assert.ok(imagen.filePath.includes("storage/postit"))
    await import("node:fs/promises").then((m) => m.rm(imagen.filePath, { force: true }))
  })

  await checkAsync("captura: el post-it CRECE con el texto", async () => {
    const corto = await generarPostItImagenParaEnvio(
      { titulo: "Corto", dato: "", contenido: "Una línea." },
      "zztest-alto-a"
    )
    const largo = await generarPostItImagenParaEnvio(
      {
        titulo: "Largo",
        dato: "",
        contenido: Array.from({ length: 12 }, (_, i) => `Párrafo ${i + 1}: texto de relleno para crecer.`).join("\n\n"),
      },
      "zztest-alto-b"
    )
    const fs = await import("node:fs/promises")
    const a = await sharp(await fs.readFile(corto.filePath)).metadata()
    const b = await sharp(await fs.readFile(largo.filePath)).metadata()
    assert.ok(b.height > a.height, `el largo (${b.height}) debe medir más que el corto (${a.height})`)
    await fs.rm(corto.filePath, { force: true })
    await fs.rm(largo.filePath, { force: true })
  })
}

// ---------- 4. herramientas del asistente (registro de esquemas) ----------

const nombresPostIt = ["contactos_postit", "enviar_postit", "envios_postit"]

check("registro: los 3 tools del post-it existen y no se duplican", () => {
  const todos = ASSISTANT_TOOLS.map((t) => t.function.name)
  assert.equal(new Set(todos).size, todos.length, "sin nombres duplicados")
  for (const nombre of nombresPostIt) {
    assert.ok(todos.includes(nombre), `falta ${nombre}`)
  }
})

check("registro: enviar_postit exige destinatarios y SIN confirmar", () => {
  const tool = ASSISTANT_TOOLS.find((t) => t.function.name === "enviar_postit")
  assert.deepEqual(tool.function.parameters.required, ["destinatarios"])
  // Sin flag de confirmación a propósito (igual que el catálogo: no hay
  // dinero en juego; la petición explícita del dueño ES la orden).
  assert.equal("confirmar" in tool.function.parameters.properties, false)
  assert.equal(
    tool.function.parameters.properties.destinatarios.maxItems,
    50,
    "espejo de POSTIT_DESTINATARIOS_MAX"
  )
  assert.equal(tool.function.parameters.additionalProperties, false)
})

check("registro: topes del mensaje espejo del dominio", () => {
  const tool = ASSISTANT_TOOLS.find((t) => t.function.name === "enviar_postit")
  const props = tool.function.parameters.properties
  assert.equal(props.titulo.maxLength, POSTIT_TITULO_MAX)
  assert.equal(props.dato.maxLength, POSTIT_DATO_MAX)
  assert.equal(props.contenido.maxLength, POSTIT_CONTENIDO_MAX)
})

check("registro: lecturas sin parámetros obligatorios", () => {
  const contactos = ASSISTANT_TOOLS.find((t) => t.function.name === "contactos_postit")
  assert.deepEqual(contactos.function.parameters.required, undefined)
  assert.deepEqual(contactos.function.parameters.properties, {})
  assert.equal(contactos.function.parameters.additionalProperties, false)
  const envios = ASSISTANT_TOOLS.find((t) => t.function.name === "envios_postit")
  assert.deepEqual(envios.function.parameters.required, undefined)
  assert.deepEqual(
    Object.keys(envios.function.parameters.properties),
    ["limite"],
    "solo el tope opcional del listado"
  )
  assert.equal(envios.function.parameters.additionalProperties, false)
})

check("validación: valores no-string del modelo cuentan como vacío", () => {
  // El modelo puede mandar ruido (números, null): el dominio los limpia a
  // "" y la regla «al menos un hueco» decide.
  const r = validarPostItDatos({ titulo: 123, dato: null, contenido: ["x"] })
  assert.equal(r.error !== null, true, "todo vacío → rechaza")
  const r2 = validarPostItDatos({ titulo: 123, dato: null, contenido: "Mensaje real" })
  assert.equal(r2.error, null)
  assert.equal(r2.datos.contenido, "Mensaje real")
})

check("validación: solo el mensaje (sin título ni cifra) es válido", () => {
  const r = validarPostItDatos({ titulo: "", dato: "", contenido: "Mañana no hay servicio." })
  assert.equal(r.error, null)
})

console.log(`\n${passed} pruebas OK${skips.length ? ` (${skips.length} omitidas: ${skips.join("; ")})` : ""}`)
