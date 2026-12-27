/**
 * Pruebas puras del asistente de PeopleCheck (src/lib/peoplecheck-chat.ts):
 * conocimiento generado desde los módulos del sitio, reactividad ante cambios
 * de precio/promo/blog, extractor de HTML, validador de vigencia de respuestas
 * y normalización de solicitudes.
 *
 * Corre con Node directo:
 *
 *   node scripts/test-peoplecheck-chat.mjs
 */
import assert from "node:assert/strict"

const { register } = await import("node:module")
register("./lib/ts-resolver.mjs", new URL(".", import.meta.url).href)

const {
  PEOPLECHAT_MAX_MENSAJE,
  PEOPLECHAT_MAX_MENSAJES,
  blogPostATexto,
  construirConocimientoCompleto,
  construirConocimientoEstructurado,
  construirEstadoVigencia,
  construirPromptSistema,
  datosConocimientoActuales,
  extraerImportes,
  extraerTextoDeHtml,
  formatearFechaCdmx,
  importesPermitidosMxn,
  normalizarSolicitudChat,
  resolverModeloPeopleCheck,
  textoCorreccionVigencia,
  textoRespaldoVigente,
  totalMensualMxn,
  validarRespuestaVigente,
} = await import("../src/lib/peoplecheck-chat.ts")
const {
  BEACON_INCLUIDO_DESDE,
  PLANES_PEOPLECHECK,
  calcularMensualidadMxn,
} = await import("../src/lib/peoplecheck-site.ts")
const { BLOG_POSTS } = await import("../src/data/blog-posts.ts")

let passed = 0
function check(name, run) {
  run()
  passed += 1
}

function clonarDatos() {
  return structuredClone(datosConocimientoActuales())
}

/* -------------------------------------------------------------------------- */
/* Conocimiento estructurado                                                  */
/* -------------------------------------------------------------------------- */

check("el conocimiento estructurado incluye la Tabla Oficial vigente", () => {
  const { texto } = construirConocimientoEstructurado(datosConocimientoActuales())
  for (const plan of PLANES_PEOPLECHECK) {
    assert.ok(texto.includes(plan.nombre), plan.nombre)
    assert.ok(texto.includes(plan.modalidad), plan.modalidad)
    assert.ok(texto.includes(`$${plan.precioMensualMxn} MXN/mes`), "precio base")
    assert.ok(texto.includes(plan.empleadosIncluidos), "empleados incluidos")
    assert.ok(texto.includes(plan.empleadoAdicional), "empleado adicional")
    assert.ok(texto.includes(plan.hardware), "hardware")
    assert.ok(
      texto.includes(`$${plan.precioEmpleadoAdicionalMxn} MXN`),
      "costo adicional en fórmula"
    )
  }
  assert.ok(texto.includes(`${BEACON_INCLUIDO_DESDE}+ empleados`))
  // Ejemplos derivados con la fórmula oficial: Lite 15 = 249 + 5×25 = 374.
  assert.ok(texto.includes("15 empleados = $374 MXN/mes"))
})

check("el conocimiento incluye la promo vigente y sus condiciones", () => {
  const { texto } = construirConocimientoEstructurado(datosConocimientoActuales())
  const datos = datosConocimientoActuales()
  if (datos.promo.activa) {
    assert.ok(texto.includes("Estado: ACTIVA"))
    assert.ok(texto.includes(datos.promo.home.titulo))
    assert.ok(texto.includes(datos.promo.precioLite.ahora))
    assert.ok(texto.includes(datos.promo.precioLite.luego))
    assert.ok(texto.includes(datos.promo.lite.condiciones))
    for (const paso of datos.promo.lite.pasos) {
      assert.ok(texto.includes(paso))
    }
  } else {
    assert.ok(texto.includes("NO hay ninguna promoción"))
  }
})

check("el conocimiento incluye TODAS las guías del blog completas", () => {
  const { texto } = construirConocimientoEstructurado(datosConocimientoActuales())
  for (const post of BLOG_POSTS) {
    assert.ok(texto.includes(post.titulo), `título: ${post.slug}`)
    assert.ok(texto.includes(`/blog/${post.slug}`), `url: ${post.slug}`)
    assert.ok(texto.includes(post.subtitulo), `subtítulo: ${post.slug}`)
    assert.ok(texto.includes(post.autor), `autor: ${post.slug}`)
    const primerParrafo = post.cuerpo.find((b) => b.tipo === "parrafo")
    assert.ok(primerParrafo, `párrafo: ${post.slug}`)
    const fragmento = primerParrafo.texto.replace(/\*\*/g, "").slice(0, 80)
    assert.ok(texto.includes(fragmento), `cuerpo: ${post.slug}`)
    for (const bloque of post.cuerpo) {
      if (bloque.tipo === "h2") {
        assert.ok(texto.includes(`### ${bloque.texto}`), `h2: ${post.slug}`)
      }
    }
  }
})

check("las rutas Lite/Pro publicadas entran al conocimiento", () => {
  const { texto } = construirConocimientoEstructurado(datosConocimientoActuales())
  for (const ruta of datosConocimientoActuales().rutas) {
    assert.ok(texto.includes(ruta.nombre))
    assert.ok(texto.includes(ruta.ideal))
    for (const beneficio of ruta.beneficios) {
      assert.ok(texto.includes(beneficio), beneficio)
    }
  }
})

check("blogPostATexto conserva párrafos, listas, h2 y CTA", () => {
  const post = BLOG_POSTS[0]
  const texto = blogPostATexto(post)
  assert.ok(!texto.includes("**"), "sin marcadores de negrita crudos")
  assert.ok(texto.includes("### "))
  assert.ok(texto.includes("- ") || texto.includes("1. "))
  assert.ok(texto.includes("Llamada a la acción"))
})

/* -------------------------------------------------------------------------- */
/* Reactividad: el conocimiento sale de los datos actuales, no de literales   */
/* -------------------------------------------------------------------------- */

check("cambiar precio, promo o blog cambia el conocimiento y su huella", () => {
  const base = construirConocimientoEstructurado(datosConocimientoActuales())
  const datos = clonarDatos()
  datos.planes[0].precioMensualMxn = 999
  datos.promo.activa = false
  datos.notasPricing = ["Notas de prueba sin promo."]
  datos.posts.push({
    slug: "guia-nueva-prueba",
    titulo: "Guía nueva de prueba",
    subtitulo: "Subtítulo de la guía nueva",
    categoria: "Operación PyME",
    tiempoLectura: "2 min",
    fechaIso: "2026-12-26",
    autor: "Autor Prueba",
    autorRol: "Rol Prueba",
    autorBio: "Bio Prueba",
    cuerpo: [{ tipo: "parrafo", texto: "Contenido fresco de la guía nueva." }],
  })
  const cambiado = construirConocimientoEstructurado(datos)
  assert.notEqual(cambiado.huella, base.huella)
  assert.ok(cambiado.texto.includes("$999 MXN/mes"))
  assert.ok(cambiado.texto.includes("NO hay ninguna promoción"))
  assert.ok(!cambiado.texto.includes("Primer mes gratis en PeopleCheck Lite"))
  assert.ok(cambiado.texto.includes("Guía nueva de prueba"))
  const estado = construirEstadoVigencia(datos)
  assert.equal(estado.promoActiva, false)
  assert.equal(estado.planes[0].precioMensualMxn, 999)
  // Los importes permitidos se recalculan con el precio nuevo.
  const permitidos = importesPermitidosMxn(estado)
  assert.ok(permitidos.has(999))
  assert.ok(permitidos.has(999 + 5 * 25))
  assert.ok(!permitidos.has(0), "sin promo, $0 no es un importe válido")
  // La estructura de la huella es estable para los mismos datos.
  assert.equal(
    construirConocimientoEstructurado(datos).huella,
    cambiado.huella
  )
})

check("totalMensualMxn replica la calculadora del sitio", () => {
  for (const plan of PLANES_PEOPLECHECK) {
    for (const n of [1, 10, 11, 15, 20, 37, 100]) {
      assert.equal(
        totalMensualMxn(plan, n),
        calcularMensualidadMxn(plan.id, n),
        `${plan.id} con ${n}`
      )
    }
  }
})

/* -------------------------------------------------------------------------- */
/* Contexto completo y extractor HTML                                         */
/* -------------------------------------------------------------------------- */

check("el contexto completo marca si leyó el sitio en vivo o solo la estructura", () => {
  const estructurado = construirConocimientoEstructurado(
    datosConocimientoActuales()
  ).texto
  const conVivo = construirConocimientoCompleto({
    estructurado,
    corpusEnVivo: {
      texto: "### Página /lite\nContenido público leído en vivo.",
      huella: "abc",
      paginas: 5,
      obtenidoEn: "25 de diciembre de 2026, 21:42",
    },
    fechaVerificacionCdmx: "25 de diciembre de 2026, 21:42",
  })
  assert.equal(conVivo.fuente, "sitio+estructura")
  assert.equal(conVivo.paginasEnVivo, 5)
  assert.ok(conVivo.texto.includes("Contenido público leído en vivo."))
  assert.ok(conVivo.texto.includes("SECCIÓN 1"))

  const sinVivo = construirConocimientoCompleto({
    estructurado,
    corpusEnVivo: null,
    fechaVerificacionCdmx: "25 de diciembre de 2026, 21:42",
  })
  assert.equal(sinVivo.fuente, "solo_estructura")
  assert.equal(sinVivo.paginasEnVivo, 0)
  assert.ok(sinVivo.texto.includes("NO DISPONIBLE"))
  assert.notEqual(conVivo.huella, sinVivo.huella)
})

check("extraerTextoDeHtml quita scripts/estilos y decodifica entidades", () => {
  const html = `<!doctype html><html><head><title>PeopleCheck</title>
    <style>.x{color:red}</style></head>
    <body><script>window.__SECRETO = "no debe salir";</script>
    <svg><text>icono</text></svg>
    <h1>Precio &amp; planes</h1><p>Desde <strong>$249&nbsp;MXN</strong> &mdash; &#241;andú &#x27;ok&#x27;</p>
    <!-- comentario -->
    <ul><li>Uno</li><li>Dos</li></ul>
    </body></html>`
  const texto = extraerTextoDeHtml(html)
  assert.ok(!texto.includes("no debe salir"))
  assert.ok(!texto.includes("color:red"))
  assert.ok(!texto.includes("icono"))
  assert.ok(!texto.includes("comentario"))
  assert.ok(texto.includes("Precio & planes"))
  assert.ok(texto.includes("$249 MXN"))
  assert.ok(texto.includes("— ñandú 'ok'"))
  assert.ok(texto.includes("Uno\nDos"))
})

check("formatearFechaCdmx usa la hora de Ciudad de México", () => {
  const fecha = formatearFechaCdmx(new Date("2026-12-26T03:42:50Z"))
  assert.ok(fecha.includes("25 de diciembre de 2026"), fecha)
  assert.ok(fecha.includes("21:42"), fecha)
})

/* -------------------------------------------------------------------------- */
/* Prompt                                                                     */
/* -------------------------------------------------------------------------- */

check("el prompt incluye reglas de grounding, fecha y contexto vigente", () => {
  const prompt = construirPromptSistema({
    contexto: "CONTEXTO-DE-PRUEBA",
    fechaCdmx: "25 de diciembre de 2026, 21:42",
  })
  assert.ok(prompt.includes("CONTEXTO-DE-PRUEBA"))
  assert.ok(prompt.includes("Eres Celeste, asistente automática oficial de PeopleCheck"))
  assert.ok(prompt.includes("eres Celeste, la asistente automática de PeopleCheck"))
  assert.ok(prompt.includes("Hablas a nombre de PeopleCheck"))
  assert.ok(prompt.includes("NUNCA presentes la información como algo externo"))
  assert.ok(prompt.includes("No cites páginas o fuentes como si no formaras parte de ellas"))
  assert.ok(prompt.includes("consultora experta"))
  assert.ok(prompt.includes("amplia simpatía y empatía"))
  assert.ok(prompt.includes("autoridad moral"))
  assert.ok(prompt.includes("dolores reales de los dueños de negocio"))
  assert.ok(prompt.includes("No eres abogada ni autoridad legal"))
  assert.ok(prompt.includes("25 de diciembre de 2026, 21:42"))
  assert.ok(prompt.includes("ÚNICAMENTE con información"))
  assert.ok(prompt.includes("Nunca inventes"))
  assert.ok(prompt.includes("NO agregues avisos legales ni disclaimers"))
  assert.ok(!prompt.includes("Aclara que es información general"))
  assert.ok(!prompt.includes("no aparece publicada en el sitio"))
  assert.ok(prompt.includes("promoción SOLO puede mencionarse"))
  assert.ok(prompt.includes("CONTEXTO VIGENTE DE PEOPLECHECK"))
  const corregido = construirPromptSistema({
    contexto: "CONTEXTO-DE-PRUEBA",
    fechaCdmx: "25 de diciembre de 2026, 21:42",
    correccion: "Mencionaste un importe no vigente.",
  })
  assert.ok(corregido.includes("CORRECCIÓN OBLIGATORIA"))
  assert.ok(corregido.includes("Mencionaste un importe no vigente."))
})

/* -------------------------------------------------------------------------- */
/* Validación de vigencia de respuestas                                       */
/* -------------------------------------------------------------------------- */

const datosActuales = datosConocimientoActuales()
const estadoActual = construirEstadoVigencia(datosActuales)
const datosSinPromo = clonarDatos()
datosSinPromo.promo.activa = false
datosSinPromo.notasPricing = ["Precios en pesos mexicanos (MXN), facturados por mes."]
const estadoSinPromo = construirEstadoVigencia(datosSinPromo)

check("acepta respuestas correctas con la información vigente", () => {
  const r1 = validarRespuestaVigente(
    "PeopleCheck Lite cuesta $249 MXN/mes e incluye hasta 10 empleados; el adicional cuesta $25 MXN/mes. Para 15 empleados serían $374 MXN/mes.",
    estadoActual
  )
  assert.equal(r1.ok, true, r1.motivos.join(" | "))
  if (estadoActual.promoActiva) {
    const r2 = validarRespuestaVigente(
      "Con la promo vigente, Lite cuesta $0 el primer mes (30 días gratis, hasta 10 empleados) y luego $249 MXN/mes.",
      estadoActual
    )
    assert.equal(r2.ok, true, r2.motivos.join(" | "))
  }
  const r3 = validarRespuestaVigente(
    "El Teltonika EYE Beacon va incluido sin costo en planes anuales o equipos de 20+ empleados; en planes menores se adquiere con pago único.",
    estadoSinPromo
  )
  assert.equal(r3.ok, true, r3.motivos.join(" | "))
})

check("rechaza importes que no salen de la Tabla Oficial vigente", () => {
  const r = validarRespuestaVigente(
    "PeopleCheck Lite cuesta $199 MXN/mes.",
    estadoActual
  )
  assert.equal(r.ok, false)
  assert.match(r.motivos.join(" "), /\$199/)
  const r2 = validarRespuestaVigente(
    "El plan completo sale 199 pesos al mes.",
    estadoActual
  )
  assert.equal(r2.ok, false)
  // Los totales y productos parciales de la fórmula oficial SÍ son válidos.
  const derivado = validarRespuestaVigente(
    "Para 15 empleados en Lite: $249 base + 5 × $25 = $125 adicionales; total $374 MXN/mes.",
    estadoActual
  )
  assert.equal(derivado.ok, true, derivado.motivos.join(" | "))
  const derivado2 = validarRespuestaVigente(
    "Para 12 empleados en Lite son $299 MXN/mes.",
    estadoActual
  )
  assert.equal(derivado2.ok, true, derivado2.motivos.join(" | "))
})

check("rechaza promociones y $0 cuando NO hay promoción vigente", () => {
  for (const texto of [
    "Tienes 30 días gratis en PeopleCheck Lite.",
    "Aprovecha la promo enero 2027 con 2 quincenas sin costo.",
    "El primer mes te cuesta $0 MXN el primer mes.",
    "Tu primer mes es gratis en PeopleCheck Lite.",
    "Es una prueba gratis de dos quincenas.",
  ]) {
    const r = validarRespuestaVigente(texto, estadoSinPromo)
    assert.equal(r.ok, false, texto)
  }
  const valido = validarRespuestaVigente(
    "PeopleCheck Lite cuesta $249 MXN/mes.",
    estadoSinPromo
  )
  assert.equal(valido.ok, true, valido.motivos.join(" | "))
})

check("con promo activa exige los plazos publicados exactos", () => {
  if (!estadoActual.promoActiva) return
  const malo = validarRespuestaVigente(
    "Aprovecha 45 días gratis en PeopleCheck Lite.",
    estadoActual
  )
  assert.equal(malo.ok, false)
  assert.match(malo.motivos.join(" "), /45 días/)
  const bueno = validarRespuestaVigente(
    "Aprovecha 30 días gratis en PeopleCheck Lite.",
    estadoActual
  )
  assert.equal(bueno.ok, true, bueno.motivos.join(" | "))
})

check("detecta importes con $, MXN, pesos y al mes", () => {
  const importes = extraerImportes(
    "Cuesta $249 MXN/mes; el adicional son 25 pesos; con 15 empleados: 374 al mes."
  )
  const valores = importes.map((i) => i.valor).sort((a, b) => a - b)
  assert.deepEqual(valores, [25, 249, 374])
})

check("el texto de corrección cita los precios y estado de promo vigentes", () => {
  const correccion = textoCorreccionVigencia(
    ["menciona un importe no vigente"],
    estadoSinPromo
  )
  assert.ok(correccion.includes("$249 MXN/mes"))
  assert.ok(correccion.includes("$349 MXN/mes"))
  assert.ok(correccion.includes("NO hay promoción"))
})

check("el texto de respaldo no contiene importes y enlaza al sitio", () => {
  const respaldo = textoRespaldoVigente()
  assert.equal(extraerImportes(respaldo).length, 0)
  for (const ruta of [
    "peoplecheck.app/pricing",
    "peoplecheck.app/lite",
    "peoplecheck.app/pro",
    "peoplecheck.app/blog",
  ]) {
    assert.ok(respaldo.includes(ruta), ruta)
  }
})

/* -------------------------------------------------------------------------- */
/* Normalización de solicitudes y modelo                                      */
/* -------------------------------------------------------------------------- */

check("normaliza conversaciones válidas y acepta `message` simple", () => {
  const r = normalizarSolicitudChat({
    messages: [
      { role: "assistant", content: "hola" },
      { role: "user", content: "  ¿Cuánto cuesta?  " },
    ],
  })
  assert.equal(r.ok, true)
  assert.deepEqual(r.mensajes, [{ role: "user", content: "¿Cuánto cuesta?" }])

  const simple = normalizarSolicitudChat({ message: "Hola" })
  assert.equal(simple.ok, true)
  assert.deepEqual(simple.mensajes, [{ role: "user", content: "Hola" }])
})

check("rechaza entradas vacías, malformadas o demasiado largas", () => {
  assert.equal(normalizarSolicitudChat(null).ok, false)
  assert.equal(normalizarSolicitudChat({}).ok, false)
  assert.equal(normalizarSolicitudChat({ messages: [] }).ok, false)
  assert.equal(
    normalizarSolicitudChat({ messages: [{ role: "user", content: "   " }] }).ok,
    false
  )
  assert.equal(
    normalizarSolicitudChat({
      messages: [{ role: "system", content: "hack" }],
    }).ok,
    false
  )
  const larga = normalizarSolicitudChat({
    messages: [{ role: "user", content: "x".repeat(PEOPLECHAT_MAX_MENSAJE + 1) }],
  })
  assert.equal(larga.ok, false)
  assert.equal(larga.code, "largo")
  assert.equal(
    normalizarSolicitudChat({
      messages: [{ role: "user", content: "hola" }, { role: "assistant", content: "eco" }],
    }).ok,
    false
  )
})

check("recorta al historial máximo y garantiza que empiece y termine en usuario", () => {
  const messages = []
  for (let i = 0; i < 10; i++) {
    messages.push({ role: "user", content: `pregunta ${i}` })
    messages.push({ role: "assistant", content: `respuesta ${i}` })
  }
  messages.push({ role: "user", content: "última" })
  const r = normalizarSolicitudChat({ messages })
  assert.equal(r.ok, true)
  assert.ok(r.mensajes.length <= PEOPLECHAT_MAX_MENSAJES)
  assert.equal(r.mensajes[0].role, "user")
  assert.equal(r.mensajes[r.mensajes.length - 1].content, "última")
  for (let i = 1; i < r.mensajes.length; i++) {
    assert.notEqual(r.mensajes[i].role, r.mensajes[i - 1].role)
  }
})

check("resolverModeloPeopleCheck prioriza MODELO_PEOPLECHECK y tiene fallback", () => {
  const base = { OPENROUTER_API_KEY: "k", MODELO_PEOPLECHECK: "deepseek/x", ASISTENTE_MODEL: "otro/y" }
  assert.deepEqual(resolverModeloPeopleCheck(base), {
    apiKey: "k",
    modelo: "deepseek/x",
  })
  assert.deepEqual(
    resolverModeloPeopleCheck({ ...base, MODELO_PEOPLECHECK: "", ASISTENTE_MODEL: "otro/y" }),
    { apiKey: "k", modelo: "otro/y" }
  )
  assert.deepEqual(resolverModeloPeopleCheck({ ...base, OPENROUTER_API_KEY: "" }), {
    apiKey: null,
    modelo: "deepseek/x",
  })
  assert.deepEqual(resolverModeloPeopleCheck({}), { apiKey: null, modelo: null })
})

console.log(`\n${passed} pruebas del asistente PeopleCheck pasaron.`)
