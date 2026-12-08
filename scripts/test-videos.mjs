/**
 * Pruebas del dominio puro de VIDEOS (src/lib/videos.ts) y del parser de
 * Range (src/lib/http-range.ts): título del prompt, validación del input
 * del turno, construcción de la petición (conversación nueva vs. continua,
 * multimodal), estados por snapshot, resumen del snapshot (lectura
 * EXPLÍCITA de los getters no enumerables), debePersistir, validación de
 * respuestas pendientes (aclaraciones con preguntas y aprobaciones),
 * allowlist de URLs de artefactos, defaults de env y Range RFC 9110.
 *
 * Corre con Node directo (Node 24 elimina tipos al importar .ts):
 *
 *   node scripts/test-videos.mjs
 */
import assert from "node:assert/strict"

// El hook resuelve el alias `@/` de los imports internos (videos.ts importa
// los topes de adjuntos). Debe registrarse ANTES del import dinámico.
const { register } = await import("node:module")
register("./lib/ts-resolver.mjs", new URL(".", import.meta.url).href)

const {
  VIDEO_PROMPT_MAX,
  VIDEO_TITULO_MAX,
  VIDEO_ARCHIVO_MAX_BYTES,
  VIDEO_SNAPSHOT_MIN_MS,
  VIDEO_SONDEO_MS,
  VIDEO_AUTO_APROBACIONES_MAX,
  VIDEO_ACTIVIDADES_MAX,
  tituloDePrompt,
  validarTurnoInput,
  construirPeticion,
  estadoDeSnapshot,
  resumirSnapshot,
  debePersistir,
  validarRespuestaPendiente,
  sonAprobaciones,
  esUrlArtefactoPermitida,
  esTerminal,
  videosConfigurado,
  turnosPorHora,
  presupuestoUsd,
  almacenamientoMb,
  retencionDias,
  turnoMaxMinutos,
  interpretarSaldoFal,
  VIDEO_SALDO_CACHE_MS,
  VIDEO_SALDO_FORZADO_MAX,
} = await import("../src/lib/videos.ts")

const { parsearRange } = await import("../src/lib/http-range.ts")

let passed = 0

function check(nombre, run) {
  run()
  passed += 1
}

const UUID_OK = "11111111-1111-4111-8111-111111111111"
const UUID_OK2 = "22222222-2222-4222-8222-222222222222"

/* ── Constantes ─────────────────────────────────────────────────────────── */

check("constantes del módulo con los valores del plan", () => {
  // El tope del prompt subió de 4000 a 16000 con el Storyboard: un guion de
  // 12 escenas no cabía. Es el mismo del CHECK de input_text.
  assert.equal(VIDEO_PROMPT_MAX, 16000)
  assert.equal(VIDEO_TITULO_MAX, 60)
  assert.equal(VIDEO_ARCHIVO_MAX_BYTES, 200 * 1024 * 1024)
  assert.equal(VIDEO_SNAPSHOT_MIN_MS, 1500)
  assert.equal(VIDEO_SONDEO_MS, 2000)
  assert.equal(VIDEO_AUTO_APROBACIONES_MAX, 5)
  assert.equal(VIDEO_ACTIVIDADES_MAX, 12)
})

/* ── Lectores de env ─────────────────────────────────────────────────── */

check("defaults de env sin variables", () => {
  const previas = { ...process.env }
  for (const k of [
    "FAL_AGENT", "VIDEOS_TURNOS_POR_HORA", "VIDEOS_PRESUPUESTO_USD",
    "VIDEOS_ALMACENAMIENTO_MB", "VIDEOS_RETENCION_DIAS", "VIDEOS_TURNO_MAX_MINUTOS",
  ]) delete process.env[k]
  assert.equal(videosConfigurado(), false)
  assert.equal(turnosPorHora(), 10)
  assert.equal(presupuestoUsd(), 25)
  assert.equal(almacenamientoMb(), 500)
  assert.equal(retencionDias(), 30)
  assert.equal(turnoMaxMinutos(), 90)
  process.env.FAL_AGENT = "key:x"
  assert.equal(videosConfigurado(), true)
  process.env.VIDEOS_TURNOS_POR_HORA = "7"
  assert.equal(turnosPorHora(), 7)
  process.env.VIDEOS_TURNOS_POR_HORA = "basura"
  assert.equal(turnosPorHora(), 10)
  Object.assign(process.env, previas)
})

/* ── título ─────────────────────────────────────────────────────────── */

check("tituloDePrompt: primera línea, recorte a 60 sin partir surrogates", () => {
  assert.equal(tituloDePrompt("Hola mundo\nsegunda línea"), "Hola mundo")
  assert.equal(tituloDePrompt("   limpio  "), "limpio")
  assert.equal(tituloDePrompt(""), "")
  const largo = "x".repeat(80)
  assert.equal(tituloDePrompt(largo).length, 60)
  const emojis = "🎬".repeat(50)
  const titulo = tituloDePrompt(emojis)
  assert.ok(titulo.length <= 60)
  assert.ok(!/[\uD800-\uDBFF]$/.test(titulo))
})

/* ── validarTurnoInput ──────────────────────────────────────────────── */

check("validarTurnoInput: texto y/o adjuntos válidos", () => {
  const texto = validarTurnoInput({ texto: " un video ", adjuntos: [] })
  assert.deepEqual(texto, { ok: true, input: { texto: "un video", adjuntos: [] } })
  const adjuntos = validarTurnoInput({ texto: "", adjuntos: [UUID_OK] })
  assert.deepEqual(adjuntos, { ok: true, input: { texto: "", adjuntos: [UUID_OK] } })
  const ambos = validarTurnoInput({ texto: "hola", adjuntos: [UUID_OK, UUID_OK2] })
  assert.equal(ambos.ok, true)
})

check("validarTurnoInput: rechaza vacío, largos, duplicados y UUIDs raros", () => {
  assert.equal(validarTurnoInput({ texto: "", adjuntos: [] }).ok, false)
  assert.equal(validarTurnoInput({}).ok, false)
  assert.equal(
    validarTurnoInput({ texto: "x".repeat(VIDEO_PROMPT_MAX + 1), adjuntos: [] }).ok,
    false
  )
  assert.equal(
    validarTurnoInput({ texto: "x".repeat(VIDEO_PROMPT_MAX), adjuntos: [] }).ok,
    true
  )
  assert.equal(
    validarTurnoInput({ texto: "", adjuntos: [UUID_OK, UUID_OK] }).ok,
    false
  )
  assert.equal(validarTurnoInput({ texto: "", adjuntos: ["no-uuid"] }).ok, false)
  assert.equal(
    validarTurnoInput({
      texto: "",
      adjuntos: [UUID_OK, UUID_OK2, UUID_OK, UUID_OK2, UUID_OK],
    }).ok,
    false
  )
})

/* ── construirPeticion ──────────────────────────────────────────────── */

check("construirPeticion: texto plano sin conversación", () => {
  const req = construirPeticion({
    texto: "crea un video",
    confirmarAntesDeGenerar: true,
  })
  assert.equal(req.input, "crea un video")
  assert.equal(req.conversation, undefined)
  assert.equal(req.fal.generation_settings_overrides.reviewBeforeGenerating, true)
})

check("construirPeticion: conversación continua y override apagado", () => {
  const req = construirPeticion({
    conversacionFal: "conv_1",
    texto: "otra versión",
    confirmarAntesDeGenerar: false,
  })
  assert.equal(req.conversation, "conv_1")
  assert.equal(req.fal.generation_settings_overrides.reviewBeforeGenerating, false)
})

check("construirPeticion: multimodal separa imagen de archivo", () => {
  const req = construirPeticion({
    texto: "usa estas referencias",
    archivos: [
      { url: "https://fal.media/f/img.png", mimeType: "image/png" },
      { url: "https://fal.media/f/clip.mp4", mimeType: "video/mp4" },
      { url: "https://fal.media/f/voz.wav", mimeType: "audio/wav" },
    ],
    confirmarAntesDeGenerar: true,
  })
  const contenido = req.input[0].content
  assert.equal(contenido[0].type, "input_text")
  assert.equal(contenido[1].type, "input_image")
  assert.equal(contenido[1].image_url, "https://fal.media/f/img.png")
  assert.equal(contenido[2].type, "input_file")
  assert.equal(contenido[2].mime_type, "video/mp4")
  assert.equal(contenido[3].type, "input_file")
  // Solo texto vacío + adjuntos: el contenido empieza con el archivo.
  const sinTexto = construirPeticion({
    texto: "",
    archivos: [{ url: "https://fal.media/f/img.png", mimeType: "image/png" }],
    confirmarAntesDeGenerar: true,
  })
  assert.equal(sinTexto.input[0].content[0].type, "input_image")
})

/* ── snapshots ──────────────────────────────────────────────────────── */

function snapBase(overrides = {}) {
  return {
    id: "resp_1",
    status: "in_progress",
    output: [],
    error: null,
    usage: null,
    fal: {
      conversation_id: "conv_1",
      phase: "running",
      sequence_number: 1,
      pending_input_ids: [],
      final_artifact_ids: [],
      activities: [],
    },
    output_text: "",
    artifacts: [],
    pending_inputs: [],
    ...overrides,
  }
}

check("estadoDeSnapshot: tabla de estados del plan", () => {
  assert.deepEqual(estadoDeSnapshot(snapBase({ status: "queued" })), {
    status: "running",
    needsRefresh: false,
  })
  assert.deepEqual(estadoDeSnapshot(snapBase({ status: "in_progress" })), {
    status: "running",
    needsRefresh: false,
  })
  assert.deepEqual(
    estadoDeSnapshot(
      snapBase({ status: "in_progress", fal: { conversation_id: "c", phase: "waiting_for_input", sequence_number: 1, pending_input_ids: ["p1"], final_artifact_ids: [] } })
    ),
    { status: "waiting_for_input", needsRefresh: false }
  )
  assert.deepEqual(estadoDeSnapshot(snapBase({ status: "completed" })), {
    status: "completed",
    needsRefresh: false,
  })
  assert.deepEqual(estadoDeSnapshot(snapBase({ status: "incomplete" })), {
    status: "incomplete",
    needsRefresh: false,
  })
  assert.deepEqual(estadoDeSnapshot(snapBase({ status: "failed" })), {
    status: "failed",
    needsRefresh: false,
  })
  assert.deepEqual(estadoDeSnapshot(snapBase({ status: "cancelled" })), {
    status: "cancelled",
    needsRefresh: false,
  })
  assert.equal(esTerminal("completed"), true)
  assert.equal(esTerminal("running"), false)
})

check("resumirSnapshot: texto, actividades (últimas 12), artefactos y costo", () => {
  const mensajes = Array.from({ length: 3 }, (_, i) => ({
    id: `m${i}`,
    type: "message",
    role: "assistant",
    status: "completed",
    content: [
      { type: "output_text", text: `paso ${i} `, annotations: [] },
    ],
  }))
  const actividades = Array.from({ length: 15 }, (_, i) => ({
    id: `a${i}`,
    turn_id: "t1",
    label: `Actividad ${i}`,
    kind: i % 2 ? "tool" : "reasoning",
    status: "completed",
    started_at: 0,
  }))
  const artefacto = {
    id: "art_1",
    type: "fal.artifact",
    kind: "media",
    media_type: "video",
    revision: 1,
    files: [
      { role: "main", url: "https://fal.media/v.mp4", mime_type: "video/mp4", url_expires_at: "2026-12-31T00:00:00Z" },
      { role: "thumb", url: "https://fal.media/v.jpg", mime_type: "image/jpeg" },
    ],
  }
  const patch = resumirSnapshot(
    snapBase({
      status: "completed",
      output: [...mensajes, artefacto],
      artifacts: [artefacto],
      fal: {
        conversation_id: "conv_1",
        phase: "finished",
        sequence_number: 7,
        pending_input_ids: [],
        final_artifact_ids: [],
        activities: actividades,
      },
      output_text: "paso 0 paso 1 paso 2 ",
      usage: {
        input_tokens: 10,
        output_tokens: 20,
        cost: { currency: "USD", estimated: 0.5, reserved: 0.4, settled: null },
      },
    })
  )
  assert.equal(patch.status, "completed")
  assert.equal(patch.fal_sequence_number, 7)
  assert.equal(patch.fal_phase, "finished")
  assert.equal(patch.output_text, "paso 0 paso 1 paso 2 ")
  assert.equal(patch.activities.length, VIDEO_ACTIVIDADES_MAX)
  assert.equal(patch.activities[0].label, "Actividad 3")
  assert.equal(patch.activities[11].label, "Actividad 14")
  assert.equal(patch.artifacts.length, 2)
  assert.equal(patch.artifacts[0].falArtifactId, "art_1")
  assert.equal(patch.artifacts[0].fileIndex, 0)
  assert.equal(patch.artifacts[1].fileIndex, 1)
  assert.equal(patch.cost_usd, 0.5)
  assert.equal(patch.cost_source, "estimated")
  assert.equal(patch.input_tokens, 10)
})

check("resumirSnapshot: costo settled > estimated > reserved y pendientes", () => {
  const pendienteAclaracion = {
    id: "req_1",
    type: "fal.input_request",
    kind: "clarification",
    status: "pending",
    prompt: "¿Qué duración?",
    expires_at: "2026-12-31T00:00:00Z",
    questions: [
      {
        id: "q1",
        text: "Duración",
        multiple: false,
        allow_text: true,
        options: [
          { id: "o1", label: "5s", description: "corto" },
          { id: "o2", label: "10s" },
        ],
      },
    ],
  }
  const pendienteAprobacion = {
    id: "req_2",
    type: "fal.input_request",
    kind: "approval",
    status: "pending",
    prompt: "Generar el video?",
    accepted_answers: ["approve", "reject"],
    target: { item_id: "i1", revision: 1 },
  }
  const patch = resumirSnapshot(
    snapBase({
      status: "in_progress",
      fal: {
        conversation_id: "conv_1",
        phase: "waiting_for_input",
        sequence_number: 2,
        pending_input_ids: ["req_1", "req_2"],
        final_artifact_ids: [],
        activities: [],
      },
      output: [pendienteAclaracion, pendienteAprobacion],
      pending_inputs: [pendienteAclaracion, pendienteAprobacion],
      usage: {
        cost: { currency: "USD", estimated: null, reserved: 0.1, settled: 0.2 },
      },
    })
  )
  assert.equal(patch.cost_usd, 0.2)
  assert.equal(patch.cost_source, "settled")
  assert.equal(patch.pending_inputs.length, 2)
  const aclaracion = patch.pending_inputs[0]
  assert.equal(aclaracion.kind, "clarification")
  assert.equal(aclaracion.questions.length, 1)
  assert.equal(aclaracion.questions[0].multiple, false)
  assert.equal(aclaracion.questions[0].allow_text, true)
  assert.equal(aclaracion.questions[0].options.length, 2)
  assert.equal(aclaracion.questions[0].options[0].description, "corto")
  const aprobacion = patch.pending_inputs[1]
  assert.equal(aprobacion.kind, "approval")
  assert.deepEqual(aprobacion.accepted_answers, ["approve", "reject"])
  assert.equal(aprobacion.questions.length, 0)
})

check("debePersistir: secuencia mayor y cambios relevantes", () => {
  const prev = {
    fal_sequence_number: 5,
    status: "running",
    fal_phase: "running",
    pending_inputs: [],
    artifacts: [],
  }
  const next = (over = {}) => ({
    status: "running",
    needs_refresh: false,
    fal_phase: "running",
    fal_sequence_number: 6,
    pending_inputs: [],
    artifacts: [],
    ...over,
  })
  // Secuencia menor o igual: nunca.
  assert.equal(
    debePersistir(prev, next({ fal_sequence_number: 5 }), 0),
    false
  )
  assert.equal(
    debePersistir(prev, next({ fal_sequence_number: 4 }), 99999),
    false
  )
  // Cambio de estado: siempre.
  assert.equal(
    debePersistir(prev, next({ status: "waiting_for_input" }), 0),
    true
  )
  // Cambio de fase: siempre.
  assert.equal(
    debePersistir(prev, next({ fal_phase: "waiting_for_input" }), 0),
    true
  )
  // Cambio de pendientes: siempre.
  assert.equal(
    debePersistir(
      prev,
      next({ pending_inputs: [{ id: "r1", status: "pending" }] }),
      0
    ),
    true
  )
  // Cambio de artefactos: siempre.
  assert.equal(
    debePersistir(
      prev,
      next({
        artifacts: [{ falArtifactId: "a1", fileIndex: 0, url: "u" }],
      }),
      0
    ),
    true
  )
  // Terminal: siempre.
  assert.equal(
    debePersistir(prev, next({ status: "completed" }), 0),
    true
  )
  // Solo ruido: exige el mínimo de tiempo.
  assert.equal(debePersistir(prev, next(), 100), false)
  assert.equal(debePersistir(prev, next(), 1500), true)
  // La firma de pendientes tolera la forma guardada en BD.
  assert.equal(
    debePersistir(
      { ...prev, pending_inputs: [{ id: "r1", status: "pending" }] },
      next({ pending_inputs: [{ id: "r1", status: "pending" }] }),
      0
    ),
    false
  )
})

/* ── validarRespuestaPendiente ──────────────────────────────────────── */

const PENDIENTE = {
  id: "req_1",
  kind: "clarification",
  status: "pending",
  prompt: "¿Duración?",
  expires_at: null,
  questions: [
    {
      id: "q1",
      text: "Duración",
      multiple: false,
      allow_text: false,
      options: [
        { id: "o1", label: "5s" },
        { id: "o2", label: "10s" },
      ],
    },
  ],
  accepted_answers: [],
}

const APROBACION = {
  id: "req_2",
  kind: "approval",
  status: "pending",
  prompt: "¿Generar?",
  expires_at: null,
  questions: [],
  accepted_answers: ["approve", "reject"],
}

check("respuesta pendiente: aclaración válida (una opción)", () => {
  const r = validarRespuestaPendiente([PENDIENTE], {
    inputRequestId: "req_1",
    answer: { kind: "answers", answers: [{ question_id: "q1", selected_option_ids: ["o1"] }] },
  })
  assert.equal(r.ok, true)
  assert.deepEqual(r.answer, {
    kind: "answers",
    answers: [{ question_id: "q1", selected_option_ids: ["o1"] }],
  })
})

check("respuesta pendiente: multiple acepta varias, single rechaza dos", () => {
  const multiple = {
    ...PENDIENTE,
    questions: [{ ...PENDIENTE.questions[0], multiple: true }],
  }
  const r = validarRespuestaPendiente([multiple], {
    inputRequestId: "req_1",
    answer: { kind: "answers", answers: [{ question_id: "q1", selected_option_ids: ["o1", "o2"] }] },
  })
  assert.equal(r.ok, true)
  const doble = validarRespuestaPendiente([PENDIENTE], {
    inputRequestId: "req_1",
    answer: { kind: "answers", answers: [{ question_id: "q1", selected_option_ids: ["o1", "o2"] }] },
  })
  assert.equal(doble.ok, false)
})

check("respuesta pendiente: texto solo con allow_text y limitado", () => {
  const conTexto = {
    ...PENDIENTE,
    questions: [{ ...PENDIENTE.questions[0], allow_text: true }],
  }
  const ok = validarRespuestaPendiente([conTexto], {
    inputRequestId: "req_1",
    answer: { kind: "answers", answers: [{ question_id: "q1", selected_option_ids: ["o1"], text: " rápido " }] },
  })
  assert.equal(ok.ok, true)
  assert.equal(ok.answer.answers[0].text, "rápido")
  const sinPermiso = validarRespuestaPendiente([PENDIENTE], {
    inputRequestId: "req_1",
    answer: { kind: "answers", answers: [{ question_id: "q1", selected_option_ids: ["o1"], text: "hola" }] },
  })
  assert.equal(sinPermiso.ok, false)
  const muyLargo = validarRespuestaPendiente([conTexto], {
    inputRequestId: "req_1",
    answer: { kind: "answers", answers: [{ question_id: "q1", selected_option_ids: ["o1"], text: "x".repeat(4001) }] },
  })
  assert.equal(muyLargo.ok, false)
})

check("respuesta pendiente: opciones y preguntas desconocidas fallan", () => {
  const opcionRara = validarRespuestaPendiente([PENDIENTE], {
    inputRequestId: "req_1",
    answer: { kind: "answers", answers: [{ question_id: "q1", selected_option_ids: ["zz"] }] },
  })
  assert.equal(opcionRara.ok, false)
  const preguntaRara = validarRespuestaPendiente([PENDIENTE], {
    inputRequestId: "req_1",
    answer: { kind: "answers", answers: [{ question_id: "zz", selected_option_ids: ["o1"] }] },
  })
  assert.equal(preguntaRara.ok, false)
})

check("respuesta pendiente: aprobación approve/reject y decision inválida", () => {
  const ok = validarRespuestaPendiente([APROBACION], {
    inputRequestId: "req_2",
    answer: { kind: "approval", decision: "approve" },
  })
  assert.equal(ok.ok, true)
  assert.deepEqual(ok.answer, { kind: "approval", decision: "approve" })
  const mala = validarRespuestaPendiente([APROBACION], {
    inputRequestId: "req_2",
    answer: { kind: "approval", decision: "maybe" },
  })
  assert.equal(mala.ok, false)
  const answersEnAprobacion = validarRespuestaPendiente([APROBACION], {
    inputRequestId: "req_2",
    answer: { kind: "answers", answers: [] },
  })
  assert.equal(answersEnAprobacion.ok, false)
})

check("respuesta pendiente: id ajeno o ya respondido falla", () => {
  const otro = validarRespuestaPendiente([PENDIENTE], {
    inputRequestId: "req_X",
    answer: { kind: "answers", answers: [{ question_id: "q1", selected_option_ids: ["o1"] }] },
  })
  assert.equal(otro.ok, false)
  const respondido = validarRespuestaPendiente(
    [{ ...PENDIENTE, status: "answered" }],
    {
      inputRequestId: "req_1",
      answer: { kind: "answers", answers: [{ question_id: "q1", selected_option_ids: ["o1"] }] },
    }
  )
  assert.equal(respondido.ok, false)
})

check("sonAprobaciones: todos, mezcla y vacío", () => {
  assert.equal(sonAprobaciones([APROBACION, { ...APROBACION, id: "x" }]), true)
  assert.equal(sonAprobaciones([APROBACION, PENDIENTE]), false)
  assert.equal(sonAprobaciones([]), false)
})

/* ── URLs de artefactos ─────────────────────────────────────────────── */

check("esUrlArtefactoPermitida: https fal.media y subdominios solamente", () => {
  assert.equal(esUrlArtefactoPermitida("https://fal.media/v/abc.mp4"), true)
  assert.equal(esUrlArtefactoPermitida("https://v3.fal.media/x.mp4"), true)
  assert.equal(esUrlArtefactoPermitida("http://fal.media/x.mp4"), false)
  assert.equal(esUrlArtefactoPermitida("https://evil.example/x.mp4"), false)
  assert.equal(esUrlArtefactoPermitida("https://fal.media.evil.example/x"), false)
  assert.equal(esUrlArtefactoPermitida("not a url"), false)
})

/* ── parsearRange ───────────────────────────────────────────────────── */

check("parsearRange: tramos válidos, sufijo, abierto y acotado", () => {
  assert.deepEqual(parsearRange(null, 100), { kind: "ausente" })
  assert.deepEqual(parsearRange("bytes=0-4", 100), { kind: "rango", start: 0, end: 4 })
  assert.deepEqual(parsearRange("bytes=10-", 100), { kind: "rango", start: 10, end: 99 })
  assert.deepEqual(parsearRange("bytes=-20", 100), { kind: "rango", start: 80, end: 99 })
  assert.deepEqual(parsearRange("bytes=-500", 100), { kind: "rango", start: 0, end: 99 })
  assert.deepEqual(parsearRange("bytes=90-200", 100), { kind: "rango", start: 90, end: 99 })
  assert.equal(parsearRange("bytes=100-", 100).kind, "insatisfacible")
  assert.equal(parsearRange("bytes=0-4,5-9", 100).kind, "invalida")
  assert.equal(parsearRange("bytes=abc", 100).kind, "invalida")
  assert.equal(parsearRange("bytes=-", 100).kind, "invalida")
  assert.equal(parsearRange("chunks=0-4", 100).kind, "invalida")
  assert.equal(parsearRange("bytes=5-2", 100).kind, "invalida")
  assert.equal(parsearRange("bytes=-0", 100).kind, "invalida")
})

/* ── Saldo de la cuenta de fal ──────────────────────────────────────── */

check("interpretarSaldoFal: respuesta válida de /v1/account/billing", () => {
  assert.deepEqual(
    interpretarSaldoFal({
      username: "mi-negocio",
      credits: { current_balance: 24.5, currency: "USD" },
    }),
    { saldoUsd: 24.5, moneda: "USD", username: "mi-negocio" }
  )
  // Sin `currency` ni `username` el saldo sigue siendo legible.
  assert.deepEqual(interpretarSaldoFal({ credits: { current_balance: 0 } }), {
    saldoUsd: 0,
    moneda: "USD",
    username: null,
  })
  assert.equal(interpretarSaldoFal({ credits: { current_balance: 3, currency: " usd " } }).moneda, "USD")
  assert.equal(VIDEO_SALDO_CACHE_MS, 60_000)
  assert.equal(VIDEO_SALDO_FORZADO_MAX, 6)
})

check("interpretarSaldoFal: fail-closed ante payloads ilegibles", () => {
  assert.equal(interpretarSaldoFal(null), null)
  assert.equal(interpretarSaldoFal("texto"), null)
  assert.equal(interpretarSaldoFal({}), null)
  assert.equal(interpretarSaldoFal({ username: "x" }), null)
  assert.equal(interpretarSaldoFal({ credits: null }), null)
  assert.equal(interpretarSaldoFal({ credits: {} }), null)
  assert.equal(interpretarSaldoFal({ credits: { current_balance: "24.5" } }), null)
  assert.equal(interpretarSaldoFal({ credits: { current_balance: -1 } }), null)
  assert.equal(interpretarSaldoFal({ credits: { current_balance: Number.NaN } }), null)
  assert.equal(interpretarSaldoFal({ credits: { current_balance: Infinity } }), null)
})

console.log(`\nOK: ${passed} pruebas de videos`)
