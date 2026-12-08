/**
 * Pruebas del dominio puro del STORYBOARD de Videos
 * (src/lib/video-storyboard.ts) y de los ajustes de generación del turno
 * (src/lib/videos.ts): catálogos, forma de los ids de modelo, validación del
 * formulario, compilación del brief, ajustes que viajan a fal, clasificación
 * del catálogo vivo y voces sugeridas.
 *
 * Corre con Node directo:
 *
 *   node scripts/test-video-storyboard.mjs
 */
import assert from "node:assert/strict"

// El hook resuelve el alias `@/` de los imports internos. Debe registrarse
// ANTES del import dinámico.
const { register } = await import("node:module")
register("./lib/ts-resolver.mjs", new URL(".", import.meta.url).href)

const sb = await import("../src/lib/video-storyboard.ts")
const {
  VIDEO_PROMPT_MAX,
  VIDEO_RESPUESTA_TEXTO_MAX,
  RATIOS_AGENTE,
  normalizarAjustes,
  construirPeticion,
  tituloDePrompt,
  validarTurnoInput,
  validarRespuestaPendiente,
} = await import("../src/lib/videos.ts")

const {
  TIPOS_VIDEO,
  ESTILOS_VISUALES,
  FORMATOS_VIDEO,
  ESTILOS_MUSICA,
  SFX_OPCIONES,
  ESTILOS_SUBTITULOS,
  POSICIONES_SUBTITULOS,
  VALOR_OTRO,
  CATALOGO_AUDIO_RESPALDO,
  MODELOS_MUSICA_VERIFICADOS,
  ORDEN_RECOMENDADOS,
  STORYBOARD_ESCENAS_MAX,
  STORYBOARD_TITULO_MAX,
  STORYBOARD_DESCRIPCION_MAX,
  STORYBOARD_DIALOGO_MAX,
  STORYBOARD_TEXTO_MAX,
  STORYBOARD_OTRO_MAX,
  STORYBOARD_NOMBRE_MAX,
  STORYBOARD_DURACION_MIN,
  STORYBOARD_DURACION_MAX,
  esIdDeModelo,
  segundosPorEscena,
  normalizarStoryboard,
  validarStoryboard,
  compilarBrief,
  resumenDeStoryboard,
  ajustesDeStoryboard,
  clasificarModelosDeVoz,
  vocesSugeridas,
} = sb

let passed = 0
function check(nombre, run) {
  run()
  passed += 1
}

const VOZ = "fal-ai/elevenlabs/tts/turbo-v2.5"
const MUSICA = "fal-ai/elevenlabs/music"

function escena(extra = {}) {
  return {
    id: "e1",
    nombre: "La taza",
    descripcion: "Una taza humea sobre una mesa de madera.",
    dialogo: "Cada mañana comienza con un aroma.",
    dialogoModo: "voz",
    texto: "100% mexicano",
    sfx: "whoosh",
    sfxOtro: "",
    ...extra,
  }
}

function formulario(extra = {}) {
  return {
    titulo: "El café de la abuela",
    tipo: "explainer",
    tipoOtro: "",
    estilo: "animacion-3d",
    estiloOtro: "",
    formato: "9:16",
    duracion: 30,
    vozModelo: VOZ,
    vozId: "Brian",
    vozPersonalizada: false,
    musicaModelo: MUSICA,
    musicaEstilo: "epica",
    musicaEstiloOtro: "",
    subtitulos: "karaoke",
    subtitulosOtro: "",
    subtitulosPosicion: "abajo",
    escenas: [escena(), escena({ id: "e2", nombre: "El grano", sfx: "otro", sfxOtro: "trueno lejano" })],
    ...extra,
  }
}

const campos = (errores) => errores.map((e) => e.campo)

/* ── Catálogos ───────────────────────────────────────────────────────── */

check("catálogos: cada opción trae valor y etiqueta únicos y cierran con «otro»", () => {
  const catalogos = {
    TIPOS_VIDEO,
    ESTILOS_VISUALES,
    FORMATOS_VIDEO,
    ESTILOS_MUSICA,
    SFX_OPCIONES,
    ESTILOS_SUBTITULOS,
    POSICIONES_SUBTITULOS,
  }
  for (const [nombre, catalogo] of Object.entries(catalogos)) {
    const valores = catalogo.map((o) => o.valor)
    assert.equal(new Set(valores).size, valores.length, `${nombre}: valores repetidos`)
    for (const opcion of catalogo) {
      assert.ok(opcion.valor && opcion.etiqueta, `${nombre}: opción vacía`)
      assert.ok(!opcion.etiqueta.includes(VALOR_OTRO), `${nombre}: ${opcion.valor}`)
    }
  }
  for (const catalogo of [TIPOS_VIDEO, ESTILOS_VISUALES, ESTILOS_MUSICA, SFX_OPCIONES, ESTILOS_SUBTITULOS]) {
    assert.equal(catalogo.at(-1).valor, VALOR_OTRO, "«otro (especificar)» va al final")
    assert.match(catalogo.at(-1).etiqueta, /especificar/i)
  }
  // Los que pidió el dueño, textualmente.
  assert.deepEqual(TIPOS_VIDEO.slice(0, 3).map((o) => o.valor), ["explainer", "tutorial", "influencer"])
  assert.deepEqual(
    ESTILOS_VISUALES.map((o) => o.etiqueta),
    ["Animación 3D", "Animación 2D", "Motion graphics", "Otro (especificar)"]
  )
  assert.deepEqual(
    FORMATOS_VIDEO.slice(0, 3).map((o) => o.valor),
    ["16:9", "9:16", "1:1"]
  )
  for (const estilo of ["upbeat", "orquesta", "hip-hop", "epica"]) {
    assert.ok(ESTILOS_MUSICA.some((o) => o.valor === estilo), `estilo de música ${estilo}`)
  }
  assert.equal(ESTILOS_SUBTITULOS[0].valor, "karaoke")
  assert.equal(ESTILOS_SUBTITULOS[1].valor, "frases")
  assert.deepEqual(
    POSICIONES_SUBTITULOS.map((o) => o.etiqueta),
    ["Abajo", "Centro", "Arriba"]
  )
  assert.ok(SFX_OPCIONES.some((o) => o.valor === "ninguno"))
  assert.equal(SFX_OPCIONES.length >= 10, true)
})

check("formatos: cubren EXACTAMENTE los ratios que acepta el agente de fal", () => {
  const ratios = FORMATOS_VIDEO.map((o) => o.valor).sort()
  assert.deepEqual(ratios, [...RATIOS_AGENTE].sort())
  assert.equal(RATIOS_AGENTE.length, 8)
})

check("límites y valores del plan", () => {
  assert.equal(STORYBOARD_ESCENAS_MAX, 12)
  assert.equal(STORYBOARD_TITULO_MAX, 60)
  assert.equal(STORYBOARD_DURACION_MIN, 5)
  assert.equal(STORYBOARD_DURACION_MAX, 180)
  assert.equal(VIDEO_PROMPT_MAX, 16000)
  assert.equal(VIDEO_RESPUESTA_TEXTO_MAX, 4000)
})

check("respaldo y recomendados: ids con forma de endpoint de fal", () => {
  for (const m of [...CATALOGO_AUDIO_RESPALDO.voz, ...CATALOGO_AUDIO_RESPALDO.musica]) {
    assert.ok(esIdDeModelo(m.id), m.id)
    assert.ok(m.titulo.length > 0)
  }
  for (const id of ORDEN_RECOMENDADOS) assert.ok(esIdDeModelo(id), id)
  // El respaldo es el inicio del orden recomendado (rutas principales primero).
  const primerasVoces = ORDEN_RECOMENDADOS.slice(0, CATALOGO_AUDIO_RESPALDO.voz.length)
  assert.deepEqual(primerasVoces, CATALOGO_AUDIO_RESPALDO.voz.map((m) => m.id))
})

check("esIdDeModelo: endpoints reales sí; espacios, vacío y raros no", () => {
  for (const id of [
    "fal-ai/minimax/speech-2.8-hd",
    "elevenlabs/tts/eleven-v4",
    "fal-ai/qwen-3-tts/text-to-speech/1.7b",
    "kotoba-technologies/kotoba-tts/v2/tts/ws",
    "async/tts-pro/v1.0",
    "google/gemini-3.8-flash-tts",
  ]) {
    assert.equal(esIdDeModelo(id), true, id)
  }
  for (const id of ["", "fal ai/music", "/fal-ai", "fal-ai/", "fal-ai//music", "a".repeat(121), "fal-ai/../x", "https://fal.run/x"]) {
    assert.equal(esIdDeModelo(id), false, id)
  }
})

check("segundosPorEscena: reparto redondeado y nunca menos de 1", () => {
  assert.equal(segundosPorEscena(30, 5), 6)
  assert.equal(segundosPorEscena(7, 2), 4)
  assert.equal(segundosPorEscena(10, 12), 1)
  assert.equal(segundosPorEscena(45, 1), 45)
})

/* ── validación ──────────────────────────────────────────────────────── */

check("normalizarStoryboard: formulario válido se normaliza sin errores", () => {
  const { storyboard, errores } = normalizarStoryboard(
    formulario({
      titulo: "  El café   de la abuela ",
      escenas: [escena({ descripcion: "  Una taza\n  humea   sobre madera. ", dialogo: " Llega\nel aroma " })],
    })
  )
  assert.deepEqual(errores, [])
  assert.equal(storyboard.titulo, "El café de la abuela")
  assert.equal(storyboard.duracion, 30)
  assert.equal(storyboard.formato, "9:16")
  // El brief es una línea por campo: los saltos se colapsan.
  assert.equal(storyboard.escenas[0].descripcion, "Una taza humea sobre madera.")
  assert.equal(storyboard.escenas[0].dialogo, "Llega el aroma")
  assert.equal(storyboard.escenas[0].id, "e1")
})

check("normalizarStoryboard: acepta duración como texto (viene del input)", () => {
  const { storyboard, errores } = normalizarStoryboard(formulario({ duracion: " 45 " }))
  assert.deepEqual(errores, [])
  assert.equal(storyboard.duracion, 45)
})

check("validarStoryboard: ok con storyboard o el primer error legible", () => {
  const ok = validarStoryboard(formulario())
  assert.equal(ok.ok, true)
  assert.equal(ok.storyboard.escenas.length, 2)
  const malo = validarStoryboard({})
  assert.equal(malo.ok, false)
  assert.equal(typeof malo.error, "string")
  assert.ok(malo.error.length > 0)
  // null, cadenas y arreglos no lanzan.
  for (const crudo of [null, undefined, "x", 42, [], { escenas: "no" }, { escenas: [null, 7] }]) {
    assert.equal(validarStoryboard(crudo).ok, false)
  }
})

check("normalizarStoryboard: formulario vacío marca todos los campos obligatorios", () => {
  const { storyboard, errores } = normalizarStoryboard({})
  assert.equal(storyboard, null)
  const c = campos(errores)
  for (const campo of [
    "titulo", "tipo", "formato", "duracion", "vozModelo",
    "musicaModelo", "musicaEstilo", "subtitulos", "subtitulosPosicion", "escenas",
  ]) {
    assert.ok(c.includes(campo), `falta ${campo}`)
  }
  // estilo y sfx tienen default en el formulario, pero vacíos también fallan.
  const sinDefaults = campos(normalizarStoryboard({ ...formulario(), estilo: "", escenas: [escena({ sfx: "" })] }).errores)
  assert.ok(sinDefaults.includes("estilo"))
  assert.ok(sinDefaults.includes("escenas.0.sfx"))
})

check("normalizarStoryboard: «otro» exige especificar y respeta los topes", () => {
  const { errores } = normalizarStoryboard(
    formulario({
      tipo: VALOR_OTRO,
      tipoOtro: "  ",
      estilo: VALOR_OTRO,
      estiloOtro: "x".repeat(STORYBOARD_OTRO_MAX + 1),
      musicaEstilo: VALOR_OTRO,
      subtitulos: VALOR_OTRO,
      escenas: [escena({ sfx: VALOR_OTRO, sfxOtro: "" })],
    })
  )
  const c = campos(errores)
  for (const campo of ["tipoOtro", "estiloOtro", "musicaEstiloOtro", "subtitulosOtro", "escenas.0.sfxOtro"]) {
    assert.ok(c.includes(campo), `falta ${campo}`)
  }
  // Con el detalle, no hay error.
  assert.deepEqual(
    normalizarStoryboard(
      formulario({
        tipo: VALOR_OTRO,
        tipoOtro: "Video de cumpleaños",
        musicaEstilo: VALOR_OTRO,
        musicaEstiloOtro: "Mariachi",
      })
    ).errores,
    []
  )
})

check("normalizarStoryboard: valores fuera de catálogo y modelos con forma inválida", () => {
  const c = campos(
    normalizarStoryboard(
      formulario({
        tipo: "documental",
        estilo: "anime",
        formato: "5:4",
        subtitulosPosicion: "izquierda",
        vozModelo: "mi modelo",
        musicaModelo: "https://evil.example/m",
        escenas: [escena({ sfx: "laser" })],
      })
    ).errores
  )
  for (const campo of ["tipo", "estilo", "formato", "subtitulosPosicion", "vozModelo", "musicaModelo", "escenas.0.sfx"]) {
    assert.ok(c.includes(campo), `falta ${campo}`)
  }
})

check("normalizarStoryboard: duración entera dentro del rango", () => {
  for (const duracion of ["abc", "4", `${STORYBOARD_DURACION_MAX + 1}`, "30.5", "-10", "", null]) {
    assert.ok(
      campos(normalizarStoryboard(formulario({ duracion })).errores).includes("duracion"),
      `debe rechazar ${String(duracion)}`
    )
  }
  for (const duracion of [STORYBOARD_DURACION_MIN, 30, STORYBOARD_DURACION_MAX]) {
    assert.deepEqual(normalizarStoryboard(formulario({ duracion })).errores, [])
  }
})

check("normalizarStoryboard: topes de escenas y de sus campos", () => {
  const muchas = Array.from({ length: STORYBOARD_ESCENAS_MAX + 1 }, (_, i) =>
    escena({ id: `e${i}`, nombre: `Escena ${i}` })
  )
  assert.ok(campos(normalizarStoryboard(formulario({ escenas: muchas })).errores).includes("escenas"))
  assert.equal(STORYBOARD_ESCENAS_MAX, 12)
  const maximas = Array.from({ length: STORYBOARD_ESCENAS_MAX }, (_, i) =>
    escena({
      id: `e${i}`,
      nombre: "n".repeat(STORYBOARD_NOMBRE_MAX),
      descripcion: "d".repeat(STORYBOARD_DESCRIPCION_MAX),
      dialogo: "q".repeat(STORYBOARD_DIALOGO_MAX),
      texto: "t".repeat(STORYBOARD_TEXTO_MAX),
    })
  )
  assert.deepEqual(normalizarStoryboard(formulario({ escenas: maximas })).errores, [])

  const c = campos(
    normalizarStoryboard(
      formulario({
        titulo: "x".repeat(STORYBOARD_TITULO_MAX + 1),
        vozId: "v".repeat(81),
        escenas: [
          escena({
            id: "x".repeat(65),
            nombre: "n".repeat(STORYBOARD_NOMBRE_MAX + 1),
            descripcion: "d".repeat(STORYBOARD_DESCRIPCION_MAX + 1),
            dialogo: "q".repeat(STORYBOARD_DIALOGO_MAX + 1),
            texto: "t".repeat(STORYBOARD_TEXTO_MAX + 1),
          }),
        ],
      })
    ).errores
  )
  for (const campo of ["titulo", "vozId", "escenas.0.nombre", "escenas.0.descripcion", "escenas.0.dialogo", "escenas.0.texto"]) {
    assert.ok(c.includes(campo), `falta ${campo}`)
  }
})

check("normalizarStoryboard: el modo del texto hablado (voz por defecto)", () => {
  // Sin modo (envíos anteriores) o con valor inválido: voz en off.
  const sinModo = normalizarStoryboard(
    formulario({ escenas: [escena({ dialogoModo: undefined }), escena({ dialogoModo: "grito" })] })
  ).storyboard
  assert.deepEqual(
    sinModo.escenas.map((e) => e.dialogoModo),
    ["voz", "voz"]
  )
  const conDialogo = normalizarStoryboard(
    formulario({ escenas: [escena({ dialogoModo: "dialogo" })] })
  ).storyboard
  assert.equal(conDialogo.escenas[0].dialogoModo, "dialogo")
})

check("normalizarStoryboard: escena sin nombre o descripción; diálogo y texto opcionales", () => {
  const c = campos(
    normalizarStoryboard(formulario({ escenas: [escena({ nombre: " ", descripcion: "" })] })).errores
  )
  assert.ok(c.includes("escenas.0.nombre"))
  assert.ok(c.includes("escenas.0.descripcion"))
  assert.deepEqual(
    normalizarStoryboard(formulario({ escenas: [escena({ dialogo: "", texto: "" })] })).errores,
    []
  )
  // Id ausente o demasiado largo: se sustituye por el índice.
  const { storyboard } = normalizarStoryboard(
    formulario({ escenas: [escena({ id: undefined }), escena({ id: "z".repeat(99) })] })
  )
  assert.deepEqual(
    storyboard.escenas.map((e) => e.id),
    ["0", "1"]
  )
})

check("normalizarStoryboard: ignora propiedades desconocidas", () => {
  const { storyboard, errores } = normalizarStoryboard({
    ...formulario(),
    vozPersonalizada: true,
    ajustes: { reviewBeforeGenerating: false },
    escenas: [{ ...escena(), fields: { voice: "x" } }],
  })
  assert.deepEqual(errores, [])
  assert.equal(storyboard.ajustes, undefined)
  assert.equal(storyboard.escenas[0].fields, undefined)
})

/* ── brief ───────────────────────────────────────────────────────────── */

check("compilarBrief: primera línea = título del turno (≤ 60) y secciones en orden", () => {
  const { storyboard } = normalizarStoryboard(formulario())
  const brief = compilarBrief(storyboard, true)
  const lineas = brief.split("\n")
  assert.equal(lineas[0], `Storyboard: ${storyboard.titulo}`)
  assert.equal(tituloDePrompt(brief), `Storyboard: ${storyboard.titulo}`)
  assert.equal(
    tituloDePrompt(compilarBrief({ ...storyboard, titulo: "t".repeat(60) }, true)).length <= 60,
    true
  )

  const marcas = [
    "PRODUCCIÓN",
    "VOZ EN OFF",
    "MÚSICA DE FONDO",
    "SUBTÍTULOS",
    "ESCENAS (2)",
    "ESCENA 1: La taza",
    "ESCENA 2: El grano",
    "REVISIÓN",
  ]
  let anterior = -1
  for (const marca of marcas) {
    const posicion = lineas.indexOf(marca)
    assert.ok(posicion > anterior, `falta o desordenada la sección ${marca}`)
    anterior = posicion
  }
})

check("compilarBrief: cada campo del formulario viaja al brief", () => {
  const { storyboard } = normalizarStoryboard(formulario())
  const brief = compilarBrief(storyboard, true)
  assert.ok(brief.includes("• Tipo de video: Explainer ("))
  assert.ok(brief.includes("• Estilo visual: Animación 3D ("))
  assert.ok(brief.includes("• Formato: 9:16 (vertical)"))
  assert.ok(brief.includes("• Duración total: 30 segundos en 2 escenas (aprox. 15 s por escena)"))
  assert.ok(brief.includes(`• Modelo de voz (endpoint de fal): ${VOZ}`))
  assert.ok(brief.includes("• Voice ID: Brian"))
  assert.ok(brief.includes(`• Modelo de música (endpoint de fal): ${MUSICA}`))
  assert.ok(brief.includes("• Estilo: Épica ("))
  assert.ok(brief.includes("• Estilo: Karaoke ("))
  assert.ok(brief.includes("• Posición: Abajo"))
  assert.ok(brief.includes("• Descripción: Una taza humea sobre una mesa de madera."))
  assert.ok(brief.includes("• Voz en off (la dice el narrador): «Cada mañana comienza con un aroma.»"))
  assert.ok(brief.includes("• Texto en pantalla: «100% mexicano»"))
  assert.ok(brief.includes("• SFX: Whoosh de transición (whoosh transition)"))
  // «otro (especificar)» imprime lo del usuario, nunca la palabra «otro».
  assert.ok(brief.includes("• SFX: trueno lejano"))
  assert.ok(!brief.includes(VALOR_OTRO))
  assert.ok(!brief.includes("Otro (especificar)"))
})

check("compilarBrief: el modo del texto va al brief (voz en off vs diálogo de personaje)", () => {
  const enVoz = normalizarStoryboard(formulario()).storyboard
  assert.ok(compilarBrief(enVoz, true).includes("• Voz en off (la dice el narrador): «Cada mañana comienza con un aroma.»"))
  const enDialogo = normalizarStoryboard(
    formulario({ escenas: [escena({ dialogoModo: "dialogo" })] })
  ).storyboard
  assert.ok(compilarBrief(enDialogo, true).includes("• Diálogo (lo dice un personaje de la escena): «Cada mañana comienza con un aroma.»"))
  // La instrucción de narrador distingue voces en off de diálogos de personaje.
  const brief = compilarBrief(enVoz, true)
  assert.ok(brief.includes("Un solo narrador con esa misma voz en TODAS las voces en off"))
  assert.ok(brief.includes("los diálogos de personaje los dice quien aparece en la escena"))
})

check("compilarBrief: campos vacíos y sin subtítulos", () => {
  const { storyboard } = normalizarStoryboard(
    formulario({
      vozId: "",
      subtitulos: "sin",
      escenas: [escena({ dialogo: "", texto: "", sfx: "ninguno" })],
    })
  )
  const brief = compilarBrief(storyboard, false)
  assert.ok(brief.includes("• Voice ID: la voz por defecto del modelo"))
  assert.ok(brief.includes("• Diálogo / voz en off: ninguno (solo imagen y sonido)"))
  assert.ok(brief.includes("• Texto en pantalla: ninguno"))
  assert.ok(brief.includes("• SFX: ninguno"))
  assert.ok(brief.includes("SUBTÍTULOS\n• Sin subtítulos."))
  assert.ok(!brief.includes("• Posición:"))
  assert.ok(brief.includes("ESCENAS (1)"))
  assert.ok(brief.includes("en 1 escena (aprox. 30 s por escena)"))
})

check("compilarBrief: el switch de confirmación manda en la línea de REVISIÓN", () => {
  const { storyboard } = normalizarStoryboard(formulario())
  const conRevision = compilarBrief(storyboard, true)
  const sinRevision = compilarBrief(storyboard, false)
  assert.ok(conRevision.includes("muéstrame el plan (mapa de beats) para aprobarlo"))
  assert.ok(!sinRevision.includes("muéstrame el plan"))
  assert.ok(sinRevision.includes("• Corre directo hasta el final, sin pausas de revisión."))
})

check("compilarBrief: texto plano, una línea por campo y sin markdown", () => {
  const { storyboard } = normalizarStoryboard(
    formulario({
      titulo: "Título\ncon saltos",
      escenas: [escena({ nombre: "Nombre\ncon saltos", descripcion: "Dos\nlíneas", dialogo: "Tres\nlíneas" })],
    })
  )
  const brief = compilarBrief(storyboard, true)
  for (const linea of brief.split("\n")) {
    assert.ok(!linea.startsWith("#"), "sin encabezados markdown")
    assert.ok(!/^\s*[-*]\s/.test(linea), "sin viñetas markdown")
    assert.ok(linea.trim().length === 0 || linea.length <= 600, "línea razonablemente corta")
  }
  assert.ok(brief.includes("ESCENA 1: Nombre con saltos"))
  assert.ok(!brief.includes("Título\ncon"))
})

check("compilarBrief: el peor caso (12 escenas al máximo) cabe en el turno", () => {
  const maximas = Array.from({ length: STORYBOARD_ESCENAS_MAX }, (_, i) =>
    escena({
      id: `e${i}`,
      nombre: "n".repeat(STORYBOARD_NOMBRE_MAX),
      descripcion: "d".repeat(STORYBOARD_DESCRIPCION_MAX),
      dialogo: "q".repeat(STORYBOARD_DIALOGO_MAX),
      texto: "t".repeat(STORYBOARD_TEXTO_MAX),
      sfx: VALOR_OTRO,
      sfxOtro: "s".repeat(STORYBOARD_OTRO_MAX),
    })
  )
  const { storyboard } = normalizarStoryboard(
    formulario({
      titulo: "t".repeat(STORYBOARD_TITULO_MAX),
      tipo: VALOR_OTRO,
      tipoOtro: "a".repeat(STORYBOARD_OTRO_MAX),
      estilo: VALOR_OTRO,
      estiloOtro: "b".repeat(STORYBOARD_OTRO_MAX),
      vozId: "v".repeat(80),
      musicaEstilo: VALOR_OTRO,
      musicaEstiloOtro: "c".repeat(STORYBOARD_OTRO_MAX),
      subtitulos: VALOR_OTRO,
      subtitulosOtro: "u".repeat(STORYBOARD_OTRO_MAX),
      escenas: maximas,
    })
  )
  assert.deepEqual(campos(normalizarStoryboard(formulario()).errores), [])
  const brief = compilarBrief(storyboard, true)
  assert.ok(
    brief.length <= VIDEO_PROMPT_MAX,
    `el peor caso mide ${brief.length} y el tope es ${VIDEO_PROMPT_MAX}`
  )
  // Y el turno lo acepta tal cual.
  assert.equal(validarTurnoInput({ texto: brief, adjuntos: [] }).ok, true)
})

check("resumenDeStoryboard: lo que pinta el turno en el chat", () => {
  const { storyboard } = normalizarStoryboard(formulario())
  assert.deepEqual(resumenDeStoryboard(storyboard), {
    titulo: "El café de la abuela",
    escenas: 2,
    duracion: 30,
    formato: "9:16",
  })
})

/* ── ajustes de generación ───────────────────────────────────────────── */

check("ajustesDeStoryboard: formato, modelos fijados y la voz en su campo", () => {
  const { storyboard } = normalizarStoryboard(formulario())
  const ajustes = ajustesDeStoryboard(storyboard, { nombre: "voice", etiqueta: "Voice" })
  assert.deepEqual(ajustes.preferences, { aspect_ratio: "9:16" })
  assert.deepEqual(ajustes.preferredModels, { "text-to-speech": VOZ, music: MUSICA })
  assert.deepEqual(ajustes.groups.music, { model: MUSICA })
  assert.deepEqual(ajustes.groups["text-to-speech"], {
    model: VOZ,
    fields: { voice: { value: "Brian", sourceEndpointId: VOZ, label: "Voice" } },
  })
})

check("ajustesDeStoryboard: sin voz elegida o sin esquema no fija el campo", () => {
  const sinVoz = normalizarStoryboard(formulario({ vozId: "" })).storyboard
  assert.deepEqual(ajustesDeStoryboard(sinVoz, { nombre: "voice", etiqueta: "Voice" }).groups["text-to-speech"], {
    model: VOZ,
  })
  const conVoz = normalizarStoryboard(formulario()).storyboard
  assert.deepEqual(ajustesDeStoryboard(conVoz, null).groups["text-to-speech"], { model: VOZ })
  // Compatible con la unión cerrada de ratios del SDK.
  for (const formato of FORMATOS_VIDEO) {
    const ratio = ajustesDeStoryboard({ ...conVoz, formato: formato.valor }, null).preferences.aspect_ratio
    assert.ok(RATIOS_AGENTE.includes(ratio))
  }
})

check("normalizarAjustes: devuelve el JSON bueno y rechaza cualquier desviación", () => {
  const { storyboard } = normalizarStoryboard(formulario())
  const buenos = ajustesDeStoryboard(storyboard, { nombre: "voice", etiqueta: "Voice" })
  assert.deepEqual(normalizarAjustes(JSON.parse(JSON.stringify(buenos))), buenos)

  for (const malo of [null, undefined, "x", 7, [], {}, { preferences: {} }, { preferences: { aspect_ratio: "5:4" }, preferredModels: {} }]) {
    assert.equal(normalizarAjustes(malo), null, JSON.stringify(malo))
  }
  // Falta un modelo preferido.
  assert.equal(
    normalizarAjustes({ ...buenos, preferredModels: { "text-to-speech": VOZ } }),
    null
  )
  // Campos con forma inválida se descartan; el grupo queda solo con el modelo.
  const sinCampoValido = normalizarAjustes({
    ...buenos,
    groups: {
      "text-to-speech": {
        model: VOZ,
        fields: {
          voice: { value: "Brian" },
          otro: { value: 5, sourceEndpointId: VOZ, label: "Otro" },
        },
      },
      music: { model: 42 },
    },
  })
  assert.deepEqual(sinCampoValido.groups, {
    "text-to-speech": { model: VOZ, fields: { otro: { value: 5, sourceEndpointId: VOZ, label: "Otro" } } },
  })
  // Sin grupos sigue siendo válido (solo formato y preferidos).
  assert.deepEqual(normalizarAjustes({ ...buenos, groups: undefined }).groups, {})
})

check("construirPeticion: los ajustes viajan como overrides y el switch manda al final", () => {
  const { storyboard } = normalizarStoryboard(formulario())
  const ajustes = ajustesDeStoryboard(storyboard, { nombre: "voice", etiqueta: "Voice" })
  const conAjustes = construirPeticion({
    texto: "brief",
    confirmarAntesDeGenerar: true,
    ajustes,
  })
  assert.deepEqual(conAjustes.fal.generation_settings_overrides, {
    preferences: { aspect_ratio: "9:16" },
    preferredModels: { "text-to-speech": VOZ, music: MUSICA },
    groups: ajustes.groups,
    reviewBeforeGenerating: true,
  })
  // El input es el brief en texto plano.
  assert.equal(conAjustes.input, "brief")
  // El turno de chat sigue igual (sin overrides ajenos).
  const sinAjustes = construirPeticion({ texto: "hola", confirmarAntesDeGenerar: false })
  assert.deepEqual(sinAjustes.fal.generation_settings_overrides, { reviewBeforeGenerating: false })
  assert.deepEqual(
    construirPeticion({ texto: "hola", confirmarAntesDeGenerar: false, ajustes: null }).fal
      .generation_settings_overrides,
    { reviewBeforeGenerating: false }
  )
})

check("límites del chat: el prompt llega hasta el nuevo tope; la respuesta sigue en 4000", () => {
  assert.equal(validarTurnoInput({ texto: "x".repeat(VIDEO_PROMPT_MAX), adjuntos: [] }).ok, true)
  assert.equal(validarTurnoInput({ texto: "x".repeat(VIDEO_PROMPT_MAX + 1), adjuntos: [] }).ok, false)
  const pendiente = {
    id: "req_1",
    kind: "clarification",
    status: "pending",
    prompt: "¿?",
    expires_at: null,
    questions: [{ id: "q1", text: "T", multiple: false, allow_text: true, options: [{ id: "o1", label: "a" }] }],
    accepted_answers: [],
  }
  assert.equal(
    validarRespuestaPendiente([pendiente], {
      inputRequestId: "req_1",
      answer: { kind: "answers", answers: [{ question_id: "q1", selected_option_ids: ["o1"], text: "x".repeat(4001) }] },
    }).ok,
    false
  )
})

/* ── catálogo vivo del agente ────────────────────────────────────────── */

const crudo = (id, extra = {}) => ({
  id,
  title: id,
  shortDescription: `Descripción de ${id}`,
  status: "public",
  deprecated: false,
  ...extra,
})

check("MODELOS_MUSICA_VERIFICADOS: los cinco que fal acepta fijar para música", () => {
  assert.deepEqual(
    MODELOS_MUSICA_VERIFICADOS.map((m) => m.id),
    [
      "fal-ai/elevenlabs/music",
      "fal-ai/minimax-music/v2",
      "fal-ai/lyria2",
      "fal-ai/minimax-music/v1.5",
      "fal-ai/ace-step/prompt-to-audio",
    ]
  )
  for (const m of MODELOS_MUSICA_VERIFICADOS) assert.ok(esIdDeModelo(m.id), m.id)
})

check("clasificarModelosDeVoz: solo la categoría de voz, sin clonadores, recomendados primero", () => {
  const categoriaVoz = [
    crudo("fal-ai/minimax/speech-02-hd"),
    crudo("fal-ai/minimax/voice-clone", { title: "MiniMax Voice Cloning" }),
    crudo("fal-ai/qwen-3-tts/voice-design/1.7b"),
    crudo("xai/tts/v1"),
    crudo("fal-ai/kokoro/spanish"),
    crudo("fal-ai/elevenlabs/tts/turbo-v2.5"),
    crudo("fal-ai/orpheus-tts", { deprecated: true }),
    crudo("fal-ai/viejo-tts", { status: "hidden" }),
    crudo("fal-ai/borrado-tts", { removed: true }),
    crudo("fal-ai/elevenlabs/tts/turbo-v2.5", { title: "ElevenLabs TTS Turbo v2.5 (repetido)" }),
  ]
  const voz = clasificarModelosDeVoz(categoriaVoz)
  const ids = voz.map((m) => m.id)
  for (const id of ["fal-ai/minimax/speech-02-hd", "xai/tts/v1", "fal-ai/kokoro/spanish", "fal-ai/elevenlabs/tts/turbo-v2.5"]) {
    assert.ok(ids.includes(id), `voz: ${id}`)
  }
  for (const id of ["fal-ai/minimax/voice-clone", "fal-ai/qwen-3-tts/voice-design/1.7b", "fal-ai/orpheus-tts", "fal-ai/viejo-tts", "fal-ai/borrado-tts"]) {
    assert.ok(!ids.includes(id), `no se ofrece: ${id}`)
  }
  // Sin duplicados aunque venga repetido (gana el primer título).
  assert.equal(new Set(ids).size, ids.length)
  assert.equal(voz.find((m) => m.id === "fal-ai/elevenlabs/tts/turbo-v2.5").titulo, "fal-ai/elevenlabs/tts/turbo-v2.5")
  // Recomendados primero (en el orden del menú) y después el resto por título.
  const recomendadas = ids.filter((id) => ORDEN_RECOMENDADOS.includes(id))
  assert.deepEqual(recomendadas, ORDEN_RECOMENDADOS.filter((id) => ids.includes(id)))
  const cola = ids.filter((id) => !ORDEN_RECOMENDADOS.includes(id))
  assert.deepEqual(cola, [...cola].sort((a, b) => a.localeCompare(b, "es")))
  assert.equal(voz[0].id, "fal-ai/elevenlabs/tts/turbo-v2.5")
  assert.equal(voz[0].descripcion, "Descripción de fal-ai/elevenlabs/tts/turbo-v2.5")
})

check("clasificarModelosDeVoz: títulos repetidos de fal se distinguen con el tramo del id", () => {
  const voz = clasificarModelosDeVoz([
    crudo("fal-ai/minimax/preview/speech-2.5-hd", { title: "Minimax" }),
    crudo("fal-ai/chatterbox/text-to-speech", { title: "Chatterbox" }),
    crudo("fal-ai/chatterbox/text-to-speech/multilingual", { title: "Chatterbox" }),
    crudo("fal-ai/minimax/preview/speech-2.5-turbo", { title: "Minimax" }),
    crudo("xai/tts/v1", { title: "Xai Tts V1" }),
  ])
  const tituloDe = (id) => voz.find((m) => m.id === id).titulo
  // La primera repetición conserva el nombre; las demás llevan el último tramo.
  assert.equal(tituloDe("fal-ai/minimax/preview/speech-2.5-hd"), "Minimax")
  assert.equal(tituloDe("fal-ai/minimax/preview/speech-2.5-turbo"), "Minimax (speech-2.5-turbo)")
  assert.equal(tituloDe("fal-ai/chatterbox/text-to-speech"), "Chatterbox")
  assert.equal(tituloDe("fal-ai/chatterbox/text-to-speech/multilingual"), "Chatterbox (multilingual)")
  // Un título único no se toca y el nombre de un modelo completo no choca.
  assert.equal(tituloDe("xai/tts/v1"), "Xai Tts V1")
  assert.equal(new Set(voz.map((m) => m.titulo)).size, voz.length)
})

check("clasificarModelosDeVoz: catálogo vacío o con filas nulas no lanza", () => {
  assert.deepEqual(clasificarModelosDeVoz([]), [])
  assert.deepEqual(clasificarModelosDeVoz([null, {}, crudo("")]), [])
  // Sin título, el id hace de título; sin descripción, queda vacía; sin
  // etiquetas de descubrimiento sigue siendo de voz (la categoría manda).
  const { titulo, descripcion } = clasificarModelosDeVoz([
    crudo("xai/tts/v1", { title: "  ", shortDescription: undefined }),
  ])[0]
  assert.equal(titulo, "xai/tts/v1")
  assert.equal(descripcion, "")
})

check("muestra REAL del agente (8-dic-2026): las voces que fal rechaza no se ofrecen", () => {
  // La sonda de scripts/verify-storyboard-fal.mjs comprobó que la tarea
  // text-to-speech RECHAZA los modelos de voz que solo viven en la categoría
  // text-to-audio y acepta los 39 de text-to-speech. Como el clasificador
  // solo lee esa categoría, ninguno de los rechazados puede colarse.
  const rechazadosPorFal = [
    "fal-ai/elevenlabs/tts/eleven-v3",
    "fal-ai/kokoro/spanish",
    "bytedance/seed-tts/v3",
    "mureka/api/generate/podcast",
  ]
  const categoriaVoz = [
    ...rechazadosPorFal, // aunque alguien los metiera en la lista…
    crudo("elevenlabs/tts/eleven-v4"),
    crudo("google/gemini-3.8-flash-tts"),
    crudo("fal-ai/minimax/speech-2.8-hd"),
    crudo("fal-ai/minimax/voice-clone"),
    crudo("fal-ai/minimax/voice-design"),
    crudo("fal-ai/kling-video/v1/tts"),
  ]
  const ids = clasificarModelosDeVoz(categoriaVoz).map((m) => m.id)
  assert.ok(!ids.includes("fal-ai/minimax/voice-clone"))
  assert.ok(!ids.includes("fal-ai/minimax/voice-design"))
  assert.ok(ids.includes("fal-ai/kling-video/v1/tts"))
  assert.equal(ids[0], "elevenlabs/tts/eleven-v4")
  // Y el respaldo son modelos que la sonda aceptó.
  for (const m of CATALOGO_AUDIO_RESPALDO.voz) {
    assert.ok(ORDEN_RECOMENDADOS.includes(m.id), m.id)
    assert.ok(!/(voice-clone|voice-design|eleven-v3|kokoro)/.test(m.id), m.id)
  }
  assert.deepEqual(CATALOGO_AUDIO_RESPALDO.musica, MODELOS_MUSICA_VERIFICADOS)
})

check("vocesSugeridas: presets de ElevenLabs y MiniMax, nada para los demás", () => {
  const eleven = vocesSugeridas(VOZ)
  assert.ok(eleven.includes("Brian") && eleven.includes("Rachel"))
  assert.equal(eleven.length, 21)
  assert.deepEqual(vocesSugeridas("elevenlabs/tts/eleven-v4"), eleven)
  assert.ok(vocesSugeridas("fal-ai/minimax/speech-2.8-hd").includes("Wise_Woman"))
  assert.equal(vocesSugeridas("fal-ai/elevenlabs/music"), null)
  assert.equal(vocesSugeridas("fal-ai/elevenlabs/sound-effects/v3"), null)
  assert.equal(vocesSugeridas("google/gemini-3.8-flash-tts"), null)
  // Cada llamada devuelve una copia.
  eleven.push("X")
  assert.equal(vocesSugeridas(VOZ).length, 21)
})

console.log(`\nOK: ${passed} pruebas del storyboard de videos`)
