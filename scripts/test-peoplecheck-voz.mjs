/**
 * Pruebas puras del modo voz de Celeste (src/lib/peoplecheck-voz.ts):
 * contexto compacto y reactivo, selección de guía, cotización determinista
 * contra la fórmula oficial, validador de respuesta hablada, prompt, respaldo
 * y armado de la pregunta desde el buffer de transcripciones.
 *
 * Corre con Node directo:
 *
 *   node scripts/test-peoplecheck-voz.mjs
 */
import assert from "node:assert/strict"

const { register } = await import("node:module")
register("./lib/ts-resolver.mjs", new URL(".", import.meta.url).href)

const {
  VOZ_CONTEXTO_SESION_MAX_CHARS,
  VOZ_MAX_CONTEXTO_CHARS,
  VOZ_MAX_PALABRAS,
  VOZ_SILENCIO_CHUNK_B64,
  armarPregunta,
  chunkMicrofonoCompuerta,
  construirContextoVoz,
  construirContextoVozSesion,
  construirPromptVoz,
  detectarCotizacion,
  elegirGuia,
  fraseCotizacion,
  picoPcm16DeBase64,
  textoCorreccionVoz,
  textoRespaldoVoz,
  validarRespuestaVoz,
} = await import("../src/lib/peoplecheck-voz.ts")
const { construirEstadoVigencia, datosConocimientoActuales } = await import(
  "../src/lib/peoplecheck-chat.ts"
)
const { calcularMensualidadMxn, PLANES_PEOPLECHECK } = await import(
  "../src/lib/peoplecheck-site.ts"
)
const { BLOG_POSTS } = await import("../src/data/blog-posts.ts")
const relay = await import("../services/peoplecheck-voz/lib.mjs")
const {
  ESTANCAMIENTO_GRACIA_MS,
  ESTANCAMIENTO_TRAS_MS,
  MAX_REANUDACIONES_POR_RESPUESTA,
  TEXTO_REANUDAR,
} = relay
const { instruccionesCeleste, TEXTO_RESPALDO_VOZ } = relay
const {
  HERRAMIENTA_CONSULTAR,
  HERRAMIENTA_GUIA,
  INTERRUPCION_VENTANA_MS,
  MODELO_VOZ,
  TARIFA_ACTIVA_USD_MIN,
  URL_OPENROUTER_REALTIME,
  VOZ_PREDETERMINADA,
  cargarEstadoContadores,
  construirSessionUpdate,
  construirTruncate,
  debeInterrumpir,
  esToolConocida,
  EVENTOS_ACTIVIDAD_UPSTREAM,
  leerPresupuestoProveedor,
  nuevoEstadoContadores,
  normalizarModeloVoz,
  normalizarSlugGuia,
  puedeIntervenir,
  registrarIntervencion,
  podarContadores,
  segundosAudioBase64,
  serializarEstadoContadores,
  validarMensajeCliente,
} = await import("../services/peoplecheck-voz/lib.mjs")

let passed = 0
function check(name, run) {
  run()
  passed += 1
}

function clonarDatos() {
  return structuredClone(datosConocimientoActuales())
}

/* -------------------------------------------------------------------------- */
/* Contexto compacto                                                          */
/* -------------------------------------------------------------------------- */

check("contexto compacto incluye planes, fórmula, promo, rutas e índice de guías", () => {
  const datos = datosConocimientoActuales()
  const contexto = construirContextoVoz(datos)
  assert.ok(contexto.texto.length > 500)
  assert.ok(contexto.texto.length <= VOZ_MAX_CONTEXTO_CHARS)
  assert.match(contexto.texto, /Celeste, asistente automática de PeopleCheck/)
  for (const plan of PLANES_PEOPLECHECK) {
    assert.ok(contexto.texto.includes(plan.nombre), plan.nombre)
    assert.ok(contexto.texto.includes(`$${plan.precioMensualMxn} MXN/mes`))
  }
  assert.ok(contexto.texto.includes("Fórmula"))
  assert.ok(contexto.texto.includes("PROMOCIÓN"))
  assert.ok(contexto.texto.includes(datos.promo.home.titulo))
  assert.ok(contexto.texto.includes("RUTAS LITE Y PRO"))
  for (const post of BLOG_POSTS) {
    assert.ok(contexto.texto.includes(post.slug), post.slug)
  }
  assert.match(contexto.huella, /^[a-f0-9]{64}$/)
  assert.equal(contexto.recortado, false)
})

check("sin guía elegida no se incluye el cuerpo completo de ninguna guía", () => {
  const datos = datosConocimientoActuales()
  const contexto = construirContextoVoz(datos)
  assert.equal(contexto.guiaSlug, null)
  assert.ok(!contexto.texto.includes("## GUÍA SELECCIONADA"))
  assert.ok(!contexto.texto.includes("Artículo 784 de la Ley Federal"))
})

check("con guía elegida incluye su cuerpo y respeta el tope de 6,000", () => {
  const datos = datosConocimientoActuales()
  const post = BLOG_POSTS[0]
  const contexto = construirContextoVoz(datos, { guiaSlug: post.slug })
  assert.equal(contexto.guiaSlug, post.slug)
  assert.ok(contexto.texto.includes("## GUÍA SELECCIONADA"))
  assert.ok(contexto.texto.includes("Artículo 784"))
  assert.ok(contexto.texto.length <= VOZ_MAX_CONTEXTO_CHARS)
})

check("contexto reacciona a cambios de precio, promo y guías y cambia la huella", () => {
  const original = construirContextoVoz(datosConocimientoActuales())
  const datos = clonarDatos()
  datos.planes[0].precioMensualMxn = 999
  const cambiado = construirContextoVoz(datos)
  assert.notEqual(cambiado.huella, original.huella)
  assert.ok(cambiado.texto.includes("$999 MXN/mes"))
  assert.ok(cambiado.texto.includes("Precio base: $999 MXN/mes"))
  assert.ok(!cambiado.texto.includes("Precio base: $249 MXN/mes"))

  const sinPromo = clonarDatos()
  sinPromo.promo.activa = false
  const apagado = construirContextoVoz(sinPromo)
  assert.notEqual(apagado.huella, original.huella)
  assert.ok(apagado.texto.includes("NO hay ninguna promoción"))
  assert.ok(!apagado.texto.includes("Primer mes gratis en PeopleCheck Lite"))
})

check("recorte en vivo y guía gigante respetan el tope sin romper lo esencial", () => {
  const datos = clonarDatos()
  datos.posts[0].cuerpo = [
    { tipo: "parrafo", texto: "palabra ".repeat(5000) },
  ]
  const contexto = construirContextoVoz(datos, {
    guiaSlug: datos.posts[0].slug,
    textoEnVivo: `${"contenido en vivo ".repeat(1000)}`,
  })
  assert.ok(contexto.texto.length <= VOZ_MAX_CONTEXTO_CHARS)
  assert.ok(contexto.texto.includes("## RECORTE EN VIVO"))
  assert.ok(contexto.texto.includes("## GUÍA SELECCIONADA"))
  assert.ok(contexto.recortado)
  assert.match(contexto.huella, /^[a-f0-9]{64}$/)
})

/* -------------------------------------------------------------------------- */
/* Selección de guía                                                          */
/* -------------------------------------------------------------------------- */

check("elegirGuia encuentra la guía por título sin acentos ni mayúsculas", () => {
  const pregunta =
    "¿LA LIBRETA DE ASISTENCIA ME PROTEGE ANTE UNA DEMANDA LABORAL?"
  assert.equal(
    elegirGuia(pregunta, BLOG_POSTS)?.slug,
    "libreta-asistencia-demanda-laboral-stps"
  )
})

check("elegirGuia distingue microempresas 2027 y SAT/IMSS", () => {
  assert.equal(
    elegirGuia(
      "¿Las microempresas están exentas del control de asistencia en 2027?",
      BLOG_POSTS
    )?.slug,
    "microempresas-exentas-control-asistencia-2027"
  )
  assert.equal(
    elegirGuia(
      "¿Cómo relaciona el SAT y el IMSS la asistencia con la nómina?",
      BLOG_POSTS
    )?.slug,
    "respaldo-asistencia-nomina-sat-imss-mexico"
  )
  assert.equal(
    elegirGuia(
      "¿Cómo estandarizo la pre-nómina de los clientes de mi despacho contable?",
      BLOG_POSTS
    )?.slug,
    "guia-contadores-estandarizar-prenomina-clientes-pymes"
  )
})

check("elegirGuia devuelve null cuando no hay coincidencia suficiente", () => {
  assert.equal(elegirGuia("¿Cuánto cuesta para 15 empleados?", BLOG_POSTS), null)
  assert.equal(elegirGuia("¿Qué es PeopleCheck y cómo funciona?", BLOG_POSTS), null)
  assert.equal(elegirGuia("Hola, buenos días", BLOG_POSTS), null)
  assert.equal(elegirGuia("", BLOG_POSTS), null)
})

/* -------------------------------------------------------------------------- */
/* Cotización determinista                                                    */
/* -------------------------------------------------------------------------- */

check("detectarCotizacion extrae plan y empleados", () => {
  assert.deepEqual(
    detectarCotizacion("¿Cuánto cuesta PeopleCheck Lite para 15 empleados?"),
    { planId: "lite", empleados: 15 }
  )
  assert.deepEqual(
    detectarCotizacion("¿Cuánto sale Pro para un equipo de 20 personas?"),
    { planId: "pro", empleados: 20 }
  )
  assert.deepEqual(detectarCotizacion("¿Cuál es el precio de Lite?"), {
    planId: "lite",
    empleados: null,
  })
  assert.deepEqual(detectarCotizacion("¿Cuánto cuesta para 8 empleados?"), {
    planId: null,
    empleados: 8,
  })
  assert.deepEqual(
    detectarCotizacion("¿Cuánto cuesta PeopleCheck Lite para quince empleados?"),
    { planId: "lite", empleados: 15 }
  )
  assert.deepEqual(
    detectarCotizacion("¿Cuánto sale Pro para treinta y cinco personas?"),
    { planId: "pro", empleados: 35 }
  )
  assert.deepEqual(
    detectarCotizacion("¿Cuánto cuesta Lite para un equipo de 20?"),
    { planId: "lite", empleados: 20 }
  )
  assert.deepEqual(
    detectarCotizacion("¿Cuánto cuesta para veinticinco empleados?"),
    { planId: null, empleados: 25 }
  )
  assert.equal(detectarCotizacion("¿Cómo registra mi equipo la entrada?"), null)
  assert.equal(detectarCotizacion("Hola, ¿qué tal?"), null)
})

check("fraseCotizacion usa la misma fórmula que la calculadora oficial", () => {
  const datos = datosConocimientoActuales()
  const lite15 = fraseCotizacion(datos, "lite", 15)
  assert.ok(
    lite15.includes(`$${calcularMensualidadMxn("lite", 15)} MXN`),
    lite15
  )
  assert.ok(lite15.includes("$374 MXN"), lite15)
  const pro20 = fraseCotizacion(datos, "pro", 20)
  assert.ok(
    pro20.includes(`$${calcularMensualidadMxn("pro", 20)} MXN`),
    pro20
  )
  const ambos = fraseCotizacion(datos, null, 15)
  assert.ok(ambos.includes("$374 MXN"), ambos)
  assert.ok(ambos.includes("$524 MXN"), ambos)
  const base = fraseCotizacion(datos, "lite", null)
  assert.ok(base.includes("$249 MXN"), base)
  // Con promo activa, Lite hasta 10 empleados menciona $0 el primer mes.
  const conPromo = fraseCotizacion(datos, "lite", 8)
  assert.ok(conPromo.includes("$0 MXN"), conPromo)
  assert.ok(conPromo.split(/\s+/).length <= VOZ_MAX_PALABRAS)
  // Las frases deterministas pasan el validador de voz.
  const estado = construirEstadoVigencia(datos)
  assert.equal(validarRespuestaVoz(lite15, estado).ok, true)
  assert.equal(validarRespuestaVoz(pro20, estado).ok, true)
  assert.equal(validarRespuestaVoz(ambos, estado).ok, true)
  assert.equal(validarRespuestaVoz(conPromo, estado).ok, true)
})

/* -------------------------------------------------------------------------- */
/* Prompt y validación de voz                                                 */
/* -------------------------------------------------------------------------- */

check("construirPromptVoz incluye contexto, pregunta, historial, fecha y corrección", () => {
  const prompt = construirPromptVoz({
    contexto: "CONTEXTO DE PRUEBA",
    pregunta: "¿Cuánto cuesta?",
    historial: [
      { role: "user", content: "Hola" },
      { role: "assistant", content: "Hola, soy Celeste." },
    ],
    fechaCdmx: "26 de diciembre de 2026, 00:00",
    correccion: "no menciones URLs",
  })
  assert.match(prompt.sistema, /Eres Celeste, asistente automática/)
  assert.match(prompt.sistema, /Hablas a nombre de PeopleCheck/)
  assert.match(prompt.sistema, /NUNCA la presentes como algo externo/)
  assert.match(prompt.sistema, /consultora experta, simpática y empática/)
  assert.match(prompt.sistema, /autoridad moral/)
  assert.ok(prompt.sistema.includes("dolores reales de los dueños de negocio"))
  assert.ok(prompt.sistema.includes("No eres abogada ni autoridad legal"))
  assert.match(prompt.sistema, /máximo 60 palabras/)
  assert.match(prompt.sistema, /No incluyas URLs/)
  assert.ok(prompt.sistema.includes("NUNCA añadas avisos legales ni disclaimers"))
  assert.ok(!prompt.sistema.includes("aclara que es información general"))
  assert.ok(!prompt.sistema.includes("no aparece publicada en el sitio"))
  assert.ok(prompt.sistema.includes("CONTEXTO DE PRUEBA"))
  assert.ok(prompt.sistema.includes("no menciones URLs"))
  assert.ok(prompt.sistema.includes("26 de diciembre de 2026"))
  assert.match(prompt.usuario, /Usuario: Hola/)
  assert.match(prompt.usuario, /Celeste: Hola, soy Celeste/)
  assert.match(prompt.usuario, /¿Cuánto cuesta\?/)
})

check("instruccionesCeleste habla a nombre del servicio y prohíbe el disclaimer", () => {
  const conContexto = instruccionesCeleste({
    contexto: "CONTEXTO DE PRUEBA",
    fechaVerificacion: "26 de diciembre de 2026, 00:00",
  })
  assert.match(conContexto, /Hablas a nombre de PeopleCheck/)
  assert.match(conContexto, /NUNCA la presentes como algo externo/)
  assert.match(conContexto, /consultora experta, simpática y empática/)
  assert.match(conContexto, /autoridad moral/)
  assert.ok(conContexto.includes("No eres abogada ni autoridad legal"))
  assert.ok(conContexto.includes("NUNCA añadas avisos legales ni disclaimers"))
  assert.ok(!conContexto.includes("aclara que es información general"))
  assert.ok(!conContexto.includes("no aparece publicada en el sitio"))
  assert.ok(conContexto.includes("CONTEXTO DE PRUEBA"))

  const sinContexto = instruccionesCeleste()
  assert.match(sinContexto, /Hablas a nombre de PeopleCheck/)
  assert.match(sinContexto, /consultora experta, simpática y empática/)
  assert.ok(sinContexto.includes("Nunca añadas avisos legales ni disclaimers"))
  assert.ok(!sinContexto.includes("publicada en el sitio"))
  // Modo delegación vía function calling (ElevenLabs Realtime no tiene
  // delegación nativa): el modelo llama a consultar_informacion.
  assert.ok(sinContexto.includes("consultar_informacion"))
  assert.ok(!sinContexto.includes("delegación client"))
  assert.ok(!sinContexto.includes("commentary"))

  assert.ok(!TEXTO_RESPALDO_VOZ.includes("en el sitio"))
  assert.match(TEXTO_RESPALDO_VOZ, /nuestra página de precios/)
})

check("la sesión de voz usa el esquema GA de OpenAI Realtime para ElevenLabs", () => {
  assert.equal(MODELO_VOZ, "elevenlabs/realtime-v1-max")
  assert.equal(URL_OPENROUTER_REALTIME, "wss://openrouter.ai/api/alpha/realtime")
  assert.equal(TARIFA_ACTIVA_USD_MIN, 0.08)
  assert.match(VOZ_PREDETERMINADA, /^[A-Za-z0-9]{20}$/)
  assert.equal(normalizarModeloVoz("elevenlabs/realtime-v1-max"), MODELO_VOZ)
  assert.equal(normalizarModeloVoz(" elevenlabs/realtime-v1-max "), MODELO_VOZ)
  assert.equal(normalizarModeloVoz("gpt-live-1.2"), null)
  assert.equal(normalizarModeloVoz("openai/gpt-live-1.2"), null)
  assert.equal(normalizarModeloVoz("elevenlabs/realtime-v1-mini"), null)
  assert.equal(normalizarModeloVoz(""), null)

  const evento = construirSessionUpdate({
    voz: VOZ_PREDETERMINADA,
    instrucciones: "INSTRUCCIONES",
  })
  assert.equal(evento.type, "session.update")
  assert.match(evento.event_id, /^evt_update_/)
  assert.equal(evento.session.type, "realtime")
  assert.equal(evento.session.instructions, "INSTRUCCIONES")
  assert.deepEqual(evento.session.output_modalities, ["audio"])
  assert.equal(evento.session.audio.input.format.type, "audio/pcm")
  assert.equal(evento.session.audio.input.format.rate, 24000)
  assert.equal(evento.session.audio.input.turn_detection.type, "server_vad")
  assert.deepEqual(evento.session.audio.input.transcription, {})
  assert.equal(evento.session.audio.output.format.type, "audio/pcm")
  assert.equal(evento.session.audio.output.format.rate, 24000)
  assert.equal(evento.session.audio.output.voice, VOZ_PREDETERMINADA)
  // Nada de nombres beta: ElevenLabs Realtime los rechaza con unknown_parameter.
  assert.equal(evento.session.modalities, undefined)
  assert.equal(evento.session.voice, undefined)
  assert.equal(evento.session.turn_detection, undefined)
  assert.equal(evento.session.input_audio_transcription, undefined)
  assert.equal(evento.session.speech_eagerness, undefined)
  assert.equal(evento.session.delegation, undefined)
  assert.equal(evento.session.tools, undefined)
  assert.equal(evento.session.tool_choice, undefined)

  const conHerramientas = construirSessionUpdate({
    voz: VOZ_PREDETERMINADA,
    instrucciones: "I",
    tools: [HERRAMIENTA_CONSULTAR],
  })
  assert.equal(conHerramientas.session.tools?.length, 1)
  assert.equal(conHerramientas.session.tool_choice, "auto")
  assert.equal(HERRAMIENTA_CONSULTAR.type, "function")
  assert.equal(HERRAMIENTA_CONSULTAR.name, "consultar_informacion")
  assert.ok(HERRAMIENTA_CONSULTAR.parameters.required.includes("pregunta"))
})

check("validarRespuestaVoz acepta respuestas vigentes y rechaza promo, importes, URL y Markdown", () => {
  const datos = datosConocimientoActuales()
  const estado = construirEstadoVigencia(datos)
  assert.equal(
    validarRespuestaVoz(
      "PeopleCheck Lite cuesta $374 MXN al mes para 15 empleados.",
      estado
    ).ok,
    true
  )
  assert.equal(
    validarRespuestaVoz("PeopleCheck Lite cuesta $199 MXN al mes.", estado).ok,
    false
  )
  const sinPromoEstado = construirEstadoVigencia({
    ...clonarDatos(),
    promo: { ...datos.promo, activa: false },
  })
  assert.equal(
    validarRespuestaVoz("Tienes 30 días gratis en Lite.", sinPromoEstado).ok,
    false
  )
  assert.equal(
    validarRespuestaVoz("Revisa https://peoplecheck.app/pricing", estado).ok,
    false
  )
  assert.equal(
    validarRespuestaVoz("Revisa peoplecheck.app en tu navegador", estado).ok,
    false
  )
  assert.equal(
    validarRespuestaVoz("**PeopleCheck Lite** cuesta $249 MXN.", estado).ok,
    false
  )
})

check("validarRespuestaVoz avisa cuando excede 60 palabras sin invalidar", () => {
  const estado = construirEstadoVigencia(datosConocimientoActuales())
  const largo = Array.from({ length: 70 }, () => "palabra").join(" ")
  const resultado = validarRespuestaVoz(largo, estado)
  assert.equal(resultado.ok, true)
  assert.equal(resultado.palabras, 70)
  assert.ok(resultado.avisos.some((aviso) => aviso.includes("60 palabras")))
})

check("textoRespaldoVoz no tiene importes, URLs, Markdown ni excede 60 palabras", () => {
  const texto = textoRespaldoVoz()
  assert.ok(texto.length > 20)
  assert.ok(!/[$€£0-9]/.test(texto), texto)
  assert.ok(!/https?:\/\/|www\.|\.app\b/i.test(texto), texto)
  assert.ok(!/\*\*|__|`|^#/m.test(texto), texto)
  assert.ok(texto.split(/\s+/).length <= VOZ_MAX_PALABRAS)
  const estado = construirEstadoVigencia(datosConocimientoActuales())
  assert.equal(validarRespuestaVoz(texto, estado).ok, true)
})

check("textoCorreccionVoz enumera los motivos", () => {
  assert.match(
    textoCorreccionVoz(["incluye una URL o dominio", "promo no vigente"]),
    /incluye una URL o dominio; promo no vigente/
  )
})

/* -------------------------------------------------------------------------- */
/* Pregunta desde transcripciones                                             */
/* -------------------------------------------------------------------------- */

check("armarPregunta limpia, une fragmentos y acota la longitud", () => {
  assert.equal(
    armarPregunta(["  Hola  ", "", "  ¿Cuánto cuesta para 15 empleados?  "]),
    "Hola ¿Cuánto cuesta para 15 empleados?"
  )
  assert.equal(armarPregunta([]), "")
  assert.equal(armarPregunta([null, undefined, "   "]), "")
  assert.equal(armarPregunta(["a".repeat(3000)]).length, 2000)
})

/* -------------------------------------------------------------------------- */
/* Mensajes del cliente (allowlist) y diagnóstico                             */
/* -------------------------------------------------------------------------- */

check("validarMensajeCliente acepta session.diag con datos acotados", () => {
  const valido = validarMensajeCliente({
    type: "session.diag",
    nombre: "primer_audio",
    datos: { estado: "running", sr: 48000, pico: 1200.123, bloqueado: false },
  })
  assert.deepEqual(valido, {
    type: "session.diag",
    nombre: "primer_audio",
    datos: { estado: "running", sr: 48000, pico: 1200.123, bloqueado: false },
  })
})

check("validarMensajeCliente rechaza diag malformado y descarta campos raros", () => {
  assert.equal(validarMensajeCliente({ type: "session.diag" }), null)
  assert.equal(
    validarMensajeCliente({ type: "session.diag", nombre: "mal nombre!" }),
    null
  )
  const saneado = validarMensajeCliente({
    type: "session.diag",
    nombre: "error_audio",
    datos: {
      mensaje: "x".repeat(500),
      objeto: { a: 1 },
      arreglo: [1, 2],
      ok: true,
      malClave: 1,
      "clave-rara": 2,
    },
  })
  assert.equal(saneado.datos.mensaje.length, 160)
  assert.equal("objeto" in saneado.datos, false)
  assert.equal("arreglo" in saneado.datos, false)
  assert.equal(saneado.datos.ok, true)
  assert.equal("clave-rara" in saneado.datos, false)
})

check("validarMensajeCliente mantiene la allowlist: no deja pasar otros tipos", () => {
  assert.equal(validarMensajeCliente({ type: "response.create" }), null)
  assert.equal(validarMensajeCliente({ type: "session.update" }), null)
  assert.equal(
    validarMensajeCliente({ type: "session.input_audio.append", audio: "no b64!" }),
    null
  )
  assert.deepEqual(
    validarMensajeCliente({ type: "session.input_audio.append", audio: "AAAA" }),
    { type: "session.input_audio.append", audio: "AAAA" }
  )
})

/* -------------------------------------------------------------------------- */
/* Interrupción (barge-in)                                                    */
/* -------------------------------------------------------------------------- */

check("segundosAudioBase64 convierte un delta PCM16 a 24 kHz", () => {
  assert.equal(segundosAudioBase64(""), 0)
  assert.equal(segundosAudioBase64(null), 0)
  // 24 000 muestras (1 s) = 48 000 bytes = 64 000 caracteres base64.
  assert.equal(segundosAudioBase64("A".repeat(64000)), 1)
  assert.ok(Math.abs(segundosAudioBase64("A".repeat(16000)) - 0.25) < 1e-9)
})

check("debeInterrumpir corta con respuesta activa o audio reciente, una sola vez", () => {
  assert.equal(
    debeInterrumpir({
      respuestaActiva: true,
      msDesdeUltimoAudio: null,
      yaEnviada: false,
    }),
    true
  )
  assert.equal(
    debeInterrumpir({
      respuestaActiva: false,
      msDesdeUltimoAudio: 800,
      yaEnviada: false,
    }),
    true
  )
  assert.equal(
    debeInterrumpir({
      respuestaActiva: false,
      msDesdeUltimoAudio: INTERRUPCION_VENTANA_MS + 1,
      yaEnviada: false,
    }),
    false
  )
  assert.equal(
    debeInterrumpir({
      respuestaActiva: false,
      msDesdeUltimoAudio: null,
      yaEnviada: false,
    }),
    false
  )
  assert.equal(
    debeInterrumpir({
      respuestaActiva: true,
      msDesdeUltimoAudio: 10,
      yaEnviada: true,
    }),
    false
  )
  assert.equal(
    debeInterrumpir({
      respuestaActiva: false,
      msDesdeUltimoAudio: -5,
      yaEnviada: false,
    }),
    false
  )
})

check("construirTruncate solo recorta con item y audio reenviado", () => {
  assert.deepEqual(construirTruncate({ itemId: "item_1", audioEndMs: 4586.4 }), {
    type: "conversation.item.truncate",
    item_id: "item_1",
    audio_end_ms: 4586,
    content_index: 0,
  })
  assert.equal(construirTruncate({ itemId: "", audioEndMs: 1000 }), null)
  assert.equal(construirTruncate({ itemId: "item_1", audioEndMs: 0 }), null)
  assert.equal(construirTruncate({ itemId: "item_1", audioEndMs: -10 }), null)
  assert.equal(
    construirTruncate({ itemId: "item_1", audioEndMs: Number.NaN }),
    null
  )
  assert.equal(construirTruncate({ itemId: null, audioEndMs: 1000 }), null)
})

/* -------------------------------------------------------------------------- */
/* Contexto REDUCIDO de sesión (plan de ahorro)                               */
/* -------------------------------------------------------------------------- */

check("contexto de sesión ≤ 12,000 con planes, notas, promo, rutas e índice de guías", () => {
  const datos = datosConocimientoActuales()
  const contexto = construirContextoVozSesion(datos)
  assert.ok(contexto.texto.length > 500)
  assert.ok(contexto.texto.length <= VOZ_CONTEXTO_SESION_MAX_CHARS)
  assert.match(contexto.texto, /Celeste, asistente automática de PeopleCheck/)
  for (const plan of PLANES_PEOPLECHECK) {
    assert.ok(contexto.texto.includes(plan.nombre), plan.nombre)
    assert.ok(contexto.texto.includes(`$${plan.precioMensualMxn} MXN/mes`))
  }
  assert.ok(contexto.texto.includes("Fórmula"))
  assert.ok(contexto.texto.includes("NOTAS OFICIALES DE PRECIOS"))
  assert.ok(
    contexto.texto.includes("Precios en pesos mexicanos (MXN), facturados por mes.")
  )
  assert.ok(contexto.texto.includes("PROMOCIÓN"))
  assert.ok(contexto.texto.includes(datos.promo.home.titulo))
  assert.ok(contexto.texto.includes("RUTAS LITE Y PRO"))
  assert.ok(contexto.texto.includes("consultar_guia"))
  // Índice de guías: slug + título + subtítulo + secciones (H2), sin cuerpos.
  for (const post of BLOG_POSTS) {
    assert.ok(contexto.texto.includes(post.slug), post.slug)
    assert.ok(contexto.texto.includes(post.subtitulo), post.subtitulo)
  }
  const primerPost = BLOG_POSTS[0]
  const primerH2 = primerPost.cuerpo.find((b) => b.tipo === "h2")
  assert.ok(primerH2 && contexto.texto.includes(primerH2.texto))
  assert.ok(!contexto.texto.includes("## GUÍA SELECCIONADA"))
  assert.ok(!contexto.texto.includes("Artículo 784 de la Ley Federal"))
  assert.match(contexto.huella, /^[a-f0-9]{64}$/)
  assert.equal(contexto.recortado, false)
})

check("el contexto de sesión reacciona a precio y promo con huella propia", () => {
  const original = construirContextoVozSesion(datosConocimientoActuales())
  const datos = clonarDatos()
  datos.planes[0].precioMensualMxn = 999
  const cambiado = construirContextoVozSesion(datos)
  assert.notEqual(cambiado.huella, original.huella)
  assert.ok(cambiado.texto.includes("$999 MXN/mes"))

  const sinPromo = clonarDatos()
  sinPromo.promo.activa = false
  const apagado = construirContextoVozSesion(sinPromo)
  assert.notEqual(apagado.huella, original.huella)
  assert.ok(apagado.texto.includes("NO hay ninguna promoción"))
})

check("el contexto de sesión acota el recorte en vivo al tope de 12,000", () => {
  const contexto = construirContextoVozSesion(clonarDatos(), {
    textoEnVivo: `${"contenido en vivo ".repeat(4000)}`,
  })
  assert.ok(contexto.texto.length <= VOZ_CONTEXTO_SESION_MAX_CHARS)
  assert.ok(contexto.texto.includes("## RECORTE EN VIVO"))
  assert.ok(contexto.recortado)
  // Lo esencial (planes, índice de guías) sobrevive al recorte.
  assert.ok(contexto.texto.includes("PLANES Y FÓRMULA OFICIAL"))
  assert.ok(contexto.texto.includes(BLOG_POSTS[0].slug))
})

check("el contexto compacto original sigue en 6,000 y ambos builders difieren", () => {
  const datos = datosConocimientoActuales()
  const compacto = construirContextoVoz(datos)
  const sesion = construirContextoVozSesion(datos)
  assert.ok(compacto.texto.length <= VOZ_MAX_CONTEXTO_CHARS)
  assert.ok(sesion.texto.length > compacto.texto.length)
  assert.notEqual(compacto.huella, sesion.huella)
  // El compacto no trae notas de precios; el de sesión sí.
  assert.ok(
    !compacto.texto.includes("Precios en pesos mexicanos (MXN), facturados por mes.")
  )
})

/* -------------------------------------------------------------------------- */
/* Contador durable de intervenciones                                         */
/* -------------------------------------------------------------------------- */

check("contador: tope de intervenciones por visitante y registro incremental", () => {
  const estado = nuevoEstadoContadores("2026-12-27")
  assert.equal(puedeIntervenir(estado, "aaaaaaaaaaaa", 6), true)
  for (let i = 1; i <= 6; i++) {
    assert.equal(registrarIntervencion(estado, "aaaaaaaaaaaa"), i)
  }
  assert.equal(puedeIntervenir(estado, "aaaaaaaaaaaa", 6), false)
  // Otro visitante conserva su cuota completa.
  assert.equal(puedeIntervenir(estado, "bbbbbbbbbbbb", 6), true)
  assert.equal(puedeIntervenir(estado, "aaaaaaaaaaaa", 3), false)
})

check("contador: claves inválidas no rompen el estado", () => {
  const estado = nuevoEstadoContadores("2026-12-27")
  assert.equal(puedeIntervenir(estado, "", 6), false)
  assert.equal(registrarIntervencion(estado, ""), 0)
  assert.equal(puedeIntervenir(null, "aaaaaaaaaaaa", 6), false)
  assert.equal(registrarIntervencion(null, "aaaaaaaaaaaa"), 0)
  // max inválido cae al default 6.
  const estado2 = nuevoEstadoContadores("2026-12-27")
  for (let i = 0; i < 6; i++) registrarIntervencion(estado2, "cccccccccccc")
  assert.equal(puedeIntervenir(estado2, "cccccccccccc", Number.NaN), false)
})

check("contador: poda al cambiar de día y tope de claves", () => {
  const podado = podarContadores(
    { dia: "2026-12-26", contadores: { aaaaaaaaaaaa: 3 }, gastoUsd: 1.5 },
    "2026-12-27"
  )
  assert.equal(podado.dia, "2026-12-27")
  assert.deepEqual(podado.contadores, {})
  assert.equal(podado.gastoUsd, 0)

  const estado = nuevoEstadoContadores("2026-12-27")
  estado.gastoUsd = 2.25
  for (let i = 0; i < 30; i++) {
    const clave = `clave${String(i).padStart(8, "0")}`.slice(0, 12)
    registrarIntervencion(estado, clave)
  }
  const podado2 = podarContadores(estado, "2026-12-27", 10)
  assert.ok(Object.keys(podado2.contadores).length <= 10)
  // Se conservan las de MAYOR conteo (se podan las de menor uso).
  const conteos = Object.values(podado2.contadores)
  assert.ok(conteos.every((n) => n >= 1))
  assert.equal(podado2.gastoUsd, 2.25)
  // Claves sin uso se descartan primero.
  const conCeros = nuevoEstadoContadores("2026-12-27")
  conCeros.contadores = { aaaaaaaaaaaa: 0, bbbbbbbbbbbb: 2 }
  const podado3 = podarContadores(conCeros, "2026-12-27", 10)
  assert.deepEqual(podado3.contadores, { bbbbbbbbbbbb: 2 })
})

check("contador: persistencia ida y vuelta y carga malformada degrada", () => {
  const dia = "2026-12-27"
  const estado = nuevoEstadoContadores(dia)
  estado.gastoUsd = 0.123456
  registrarIntervencion(estado, "aaaaaaaaaaaa")
  registrarIntervencion(estado, "aaaaaaaaaaaa")
  const serializado = serializarEstadoContadores(estado)
  const cargado = cargarEstadoContadores(serializado, dia)
  assert.ok(cargado)
  assert.equal(cargado.dia, dia)
  assert.equal(cargado.contadores.aaaaaaaaaaaa, 2)
  assert.equal(Math.round(cargado.gastoUsd * 1e6) / 1e6, 0.123456)

  // Día distinto: los contadores se descartan (solo persiste el día actual).
  const otroDia = cargarEstadoContadores(serializado, "2026-12-28")
  assert.ok(otroDia)
  assert.equal(otroDia.dia, "2026-12-28")
  assert.deepEqual(otroDia.contadores, {})

  assert.equal(cargarEstadoContadores("no es json", dia), null)
  assert.equal(cargarEstadoContadores("{}", dia), null)
  assert.equal(cargarEstadoContadores('{"dia":"mal"}', dia), null)
  // Claves con forma inválida se descartan en la carga.
  const sucio = cargarEstadoContadores(
    JSON.stringify({
      dia,
      contadores: { aaaaaaaaaaaa: 2, "clave-rara": 5, bbbbbbbbbbbb: -3 },
      gastoUsd: -5,
    }),
    dia
  )
  assert.deepEqual(sucio.contadores, { aaaaaaaaaaaa: 2 })
  assert.equal(sucio.gastoUsd, 0)
})

/* -------------------------------------------------------------------------- */
/* Tool consultar_guia + pre-chequeo de presupuesto del proveedor             */
/* -------------------------------------------------------------------------- */

check("herramienta consultar_guia con forma válida y despacho conocido", () => {
  assert.equal(HERRAMIENTA_GUIA.type, "function")
  assert.equal(HERRAMIENTA_GUIA.name, "consultar_guia")
  assert.ok(HERRAMIENTA_GUIA.parameters.required.includes("slug"))
  assert.equal(esToolConocida("consultar_guia"), true)
  assert.equal(esToolConocida("consultar_informacion"), true)
  assert.equal(esToolConocida("otra_tool"), false)

  const evento = construirSessionUpdate({
    voz: VOZ_PREDETERMINADA,
    instrucciones: "I",
    tools: [HERRAMIENTA_GUIA, HERRAMIENTA_CONSULTAR],
  })
  assert.equal(evento.session.tools?.length, 2)
  assert.equal(evento.session.tool_choice, "auto")
})

check("normalizarSlugGuia acepta kebab-case y rechaza lo demás", () => {
  assert.equal(
    normalizarSlugGuia("  Libreta-Asistencia-Demanda-Laboral-STPS "),
    "libreta-asistencia-demanda-laboral-stps"
  )
  assert.equal(normalizarSlugGuia("guia-con-números"), null)
  assert.equal(normalizarSlugGuia("doble--guion"), null)
  assert.equal(normalizarSlugGuia("-inicio-con-guion"), null)
  assert.equal(normalizarSlugGuia(""), null)
  assert.equal(normalizarSlugGuia(null), null)
  assert.equal(normalizarSlugGuia("a".repeat(121)), null)
})

check("leerPresupuestoProveedor lee effective_budget y limit_remaining", () => {
  assert.equal(
    leerPresupuestoProveedor({ data: { effective_budget: { remaining_usd: 0.92 } } }),
    0.92
  )
  assert.equal(leerPresupuestoProveedor({ data: { limit_remaining: 3.4 } }), 3.4)
  assert.equal(leerPresupuestoProveedor({ data: {} }), null)
  assert.equal(leerPresupuestoProveedor({}), null)
  assert.equal(leerPresupuestoProveedor(null), null)
  assert.equal(leerPresupuestoProveedor("texto"), null)
  assert.equal(
    leerPresupuestoProveedor({ data: { effective_budget: { remaining_usd: "x" }, limit_remaining: 1 } }),
    1
  )
})

check("instruccionesCeleste con guiaBajoDemanda enseña las dos tools y prohíbe narrar", () => {
  const conGuia = instruccionesCeleste({
    contexto: "CONTEXTO DE PRUEBA",
    fechaVerificacion: "27 de diciembre de 2026, 12:00",
    guiaBajoDemanda: true,
  })
  assert.ok(conGuia.includes("consultar_guia"))
  assert.ok(conGuia.includes("consultar_informacion"))
  assert.ok(conGuia.includes("EN SILENCIO"))
  assert.ok(conGuia.includes("ÍNDICE"))
  assert.ok(conGuia.includes("CONTEXTO DE PRUEBA"))
  assert.ok(conGuia.includes("Hablas a nombre de PeopleCheck"))
  assert.ok(!conGuia.includes("CONTEXTO VIGENTE COMPLETO"))

  // El modo completo (sin guiaBajoDemanda) no menciona herramientas.
  const completo = instruccionesCeleste({ contexto: "CONTEXTO DE PRUEBA" })
  assert.ok(completo.includes("CONTEXTO VIGENTE COMPLETO"))
  assert.ok(!completo.includes("consultar_guia"))
})

check("los eventos de actividad incluyen el audio de salida y excluyen costo y keepalive", () => {
  // El audio de la respuesta cuenta como actividad: ElevenLabs solo emite
  // deltas de audio durante una respuesta activa, pero el transcript puede
  // terminar antes que el audio — sin esto la inactividad (12 s) cortaba la
  // sesión a mitad de párrafo.
  assert.equal(EVENTOS_ACTIVIDAD_UPSTREAM.has("response.output_audio.delta"), true)
  assert.equal(EVENTOS_ACTIVIDAD_UPSTREAM.has("response.audio.delta"), true)
  assert.equal(
    EVENTOS_ACTIVIDAD_UPSTREAM.has("response.output_audio_transcript.delta"),
    true
  )
  assert.equal(
    EVENTOS_ACTIVIDAD_UPSTREAM.has(
      "conversation.item.input_audio_transcription.completed"
    ),
    true
  )
  assert.equal(
    EVENTOS_ACTIVIDAD_UPSTREAM.has("input_audio_buffer.speech_started"),
    true
  )
  assert.equal(EVENTOS_ACTIVIDAD_UPSTREAM.has("response.created"), true)
  assert.equal(EVENTOS_ACTIVIDAD_UPSTREAM.has("response.done"), true)
  // El costo sube con el TIEMPO de sesión (no con el uso): contarlo mantendría
  // viva una sesión vacía por siempre.
  assert.equal(EVENTOS_ACTIVIDAD_UPSTREAM.has("openrouter.session.cost"), false)
  assert.equal(EVENTOS_ACTIVIDAD_UPSTREAM.has("openrouter.keepalive"), false)
  assert.equal(EVENTOS_ACTIVIDAD_UPSTREAM.has("rate_limits.updated"), false)
  assert.equal(EVENTOS_ACTIVIDAD_UPSTREAM.has("conversation.created"), false)
  assert.equal(EVENTOS_ACTIVIDAD_UPSTREAM.has("session.updated"), false)
})

/* ---------------- Micrófono en dúplex mitad (interrupciones canceladas) ---------------- */

function b64DeInt16(valores) {
  const arr = new Int16Array(valores)
  return Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength).toString(
    "base64"
  )
}

check("picoPcm16DeBase64 calcula el pico absoluto con signo", () => {
  assert.equal(picoPcm16DeBase64(b64DeInt16([0, 100, -3000])), 3000)
  assert.equal(picoPcm16DeBase64(b64DeInt16([-32768])), 32768)
  assert.equal(picoPcm16DeBase64(b64DeInt16([32767, 5])), 32767)
  assert.equal(picoPcm16DeBase64(""), -1)
  assert.equal(picoPcm16DeBase64("¡no-es-base64!"), -1)
})

check("VOZ_SILENCIO_CHUNK_B64 decodifica a 4800 bytes en cero", () => {
  const binario = Buffer.from(VOZ_SILENCIO_CHUNK_B64, "base64")
  assert.equal(binario.length, 4800)
  assert.equal(binario.every((b) => b === 0), true)
})

check("chunkMicrofonoCompuerta: con Celeste callada el tramo viaja intacto", () => {
  const flojo = b64DeInt16(new Array(2400).fill(50))
  const fuerte = b64DeInt16(new Array(2400).fill(2000))
  assert.equal(chunkMicrofonoCompuerta(flojo, false), flojo)
  assert.equal(chunkMicrofonoCompuerta(fuerte, false), fuerte)
  assert.equal(chunkMicrofonoCompuerta("", false), "")
})

check(
  "chunkMicrofonoCompuerta: con Celeste sonando TODO el micrófono es silencio",
  () => {
    const flojo = b64DeInt16(new Array(2400).fill(120))
    const fuerte = b64DeInt16(new Array(2400).fill(2000))
    const grito = b64DeInt16(new Array(2400).fill(30000))
    assert.equal(chunkMicrofonoCompuerta(flojo, true), VOZ_SILENCIO_CHUNK_B64)
    assert.equal(chunkMicrofonoCompuerta(fuerte, true), VOZ_SILENCIO_CHUNK_B64)
    assert.equal(chunkMicrofonoCompuerta(grito, true), VOZ_SILENCIO_CHUNK_B64)
    assert.equal(chunkMicrofonoCompuerta("¡no!", true), VOZ_SILENCIO_CHUNK_B64)
    assert.equal(chunkMicrofonoCompuerta("", true), "")
  }
)

check("silenciarEntradaDuranteRespuesta: respuesta activa siempre silencia", () => {
  assert.equal(relay.silenciarEntradaDuranteRespuesta({ respuestaActiva: true, msDesdeUltimoAudio: null }), true)
  assert.equal(relay.silenciarEntradaDuranteRespuesta({ respuestaActiva: true, msDesdeUltimoAudio: 999999 }), true)
})

check("silenciarEntradaDuranteRespuesta: ventana posterior al último audio", () => {
  const VENTANA = relay.INTERRUPCION_VENTANA_MS
  assert.equal(relay.silenciarEntradaDuranteRespuesta({ respuestaActiva: false, msDesdeUltimoAudio: null }), false)
  assert.equal(relay.silenciarEntradaDuranteRespuesta({ respuestaActiva: false, msDesdeUltimoAudio: 0 }), true)
  assert.equal(relay.silenciarEntradaDuranteRespuesta({ respuestaActiva: false, msDesdeUltimoAudio: VENTANA }), true)
  assert.equal(relay.silenciarEntradaDuranteRespuesta({ respuestaActiva: false, msDesdeUltimoAudio: VENTANA + 1 }), false)
  assert.equal(relay.silenciarEntradaDuranteRespuesta({ respuestaActiva: false, msDesdeUltimoAudio: -5 }), false)
  assert.equal(relay.silenciarEntradaDuranteRespuesta({ respuestaActiva: false, msDesdeUltimoAudio: Number.NaN }), false)
})

check("SILENCIO_ENTRADA_B64 del relay es idéntico al del cliente", () => {
  assert.equal(relay.SILENCIO_ENTRADA_B64, VOZ_SILENCIO_CHUNK_B64)
})

check("transcripcionPareceCompleta: cierre de oración = completa", () => {
  const { transcripcionPareceCompleta } = relay
  assert.equal(transcripcionPareceCompleta("Registra ENTRADA y SALIDA."), true)
  assert.equal(transcripcionPareceCompleta("¿Incluye reportes?"), true)
  assert.equal(transcripcionPareceCompleta("¡Claro que sí!"), true)
  assert.equal(transcripcionPareceCompleta("y luego te cuento…"), true)
  assert.equal(transcripcionPareceCompleta('Lo dijo "tal cual". '), true)
})

check("transcripcionPareceCompleta: media frase o vacío = estancamiento", () => {
  const { transcripcionPareceCompleta } = relay
  assert.equal(transcripcionPareceCompleta(""), false)
  assert.equal(transcripcionPareceCompleta("y después el sistema"), false)
  assert.equal(transcripcionPareceCompleta("para que se la entregues al"), false)
  assert.equal(transcripcionPareceCompleta("registrando la entr"), false)
})

check("validarMensajeCliente acepta el latido de reproducción", () => {
  const { validarMensajeCliente } = relay
  const ping = validarMensajeCliente(JSON.stringify({ type: "session.playback.ping" }))
  assert.equal(ping?.type, "session.playback.ping")
  // Sin campos extra ni data adjunta: el ping es solo una señal.
  assert.deepEqual(Object.keys(ping ?? {}), ["type"])
  const raro = validarMensajeCliente(
    JSON.stringify({ type: "session.playback.ping", audio: "x".repeat(50) })
  )
  assert.equal(raro?.type, "session.playback.ping")
})

check("constantes de reanudación razonables y texto sin instrucciones de sistema", () => {
  assert.equal(ESTANCAMIENTO_TRAS_MS >= 2000 && ESTANCAMIENTO_TRAS_MS <= 5000, true)
  assert.equal(ESTANCAMIENTO_GRACIA_MS > ESTANCAMIENTO_TRAS_MS, true)
  assert.equal(MAX_REANUDACIONES_POR_RESPUESTA >= 2 && MAX_REANUDACIONES_POR_RESPUESTA <= 6, true)
  assert.match(TEXTO_REANUDAR, /Contin\u00faa tu respuesta/i)
  assert.match(TEXTO_REANUDAR, /No repitas/i)
})

console.log(`\n${passed} pruebas del modo voz PeopleCheck pasaron.`)