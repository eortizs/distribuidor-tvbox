/**
 * Dominio puro del módulo Videos (/modulos/videos): conversación con fal
 * Agent (@fal-ai/client). Sin BD ni React; del SDK solo `import type` — el
 * cliente real vive aislado en src/server/videos/fal.ts (versión fijada
 * exacta 1.11.0-alpha.4: `^` resuelve a la 1.11.0 estable SIN agente).
 */

import type {
  AgentAnswer,
  AgentRequest,
  AgentResponseView,
  AgentGenerationSettingsOverrides,
} from "@fal-ai/client"

import { MAX_VIDEO_AGENT_ATTACHMENT_FILES } from "@/lib/attachments"

/**
 * Tope de caracteres del prompt por turno. Un storyboard completo (hasta 12
 * escenas con sus diálogos) no cabe en 4000: el CHECK de
 * `video_agent_turns.input_text` usa este mismo valor.
 */
export const VIDEO_PROMPT_MAX = 16000
/** Tope del texto libre de una respuesta a una pregunta del agente. */
export const VIDEO_RESPUESTA_TEXTO_MAX = 4000
/** Tope de caracteres del título de una conversación. */
export const VIDEO_TITULO_MAX = 60
/** Tope por archivo de artefacto al copiarlo a user_files (200 MB). */
export const VIDEO_ARCHIVO_MAX_BYTES = 200 * 1024 * 1024
/** Tiempo mínimo entre escrituras de snapshot no esenciales (ms). */
export const VIDEO_SNAPSHOT_MIN_MS = 1500
/** Intervalo del sondeo del cliente mientras hay turno activo (ms). */
export const VIDEO_SONDEO_MS = 2000
/** Auto-aprobaciones máximas por turno con el switch apagado. */
export const VIDEO_AUTO_APROBACIONES_MAX = 5
/** Actividades visibles conservadas por turno (últimas N). */
export const VIDEO_ACTIVIDADES_MAX = 12
/** Preguntas visibles conservadas por turno (fal no las acota). */
export const VIDEO_PENDIENTES_MAX = 12

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/* ── Lectores de env con default (topes del módulo) ───────────────────── */

function envNumber(name: string, fallback: number, min: number, max: number): number {
  const parsed = Number(process.env[name])
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback
  return Math.min(Math.max(Math.trunc(parsed), min), max)
}

/** Turnos por hora por usuario (el propietario está exento). */
export function turnosPorHora(): number {
  return envNumber("VIDEOS_TURNOS_POR_HORA", 10, 1, 1000)
}

/** Presupuesto USD por usuario en 30 días móviles (el propietario está exento). */
export function presupuestoUsd(): number {
  const parsed = Number(process.env.VIDEOS_PRESUPUESTO_USD)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 25
}

/** Cuota de copias locales (MB) por usuario. */
export function almacenamientoMb(): number {
  return envNumber("VIDEOS_ALMACENAMIENTO_MB", 500, 10, 1024 * 1024)
}

/** Antigüedad (días) de las copias locales que purga el mantenimiento. */
export function retencionDias(): number {
  return envNumber("VIDEOS_RETENCION_DIAS", 30, 1, 365)
}

/** Plazo de observación de un turno antes de marcar needs_refresh (minutos). */
export function turnoMaxMinutos(): number {
  return envNumber("VIDEOS_TURNO_MAX_MINUTOS", 90, 5, 24 * 60)
}

/** La página y la API responden degradadas sin la clave. */
export function videosConfigurado(): boolean {
  return Boolean(process.env.FAL_AGENT?.trim())
}

/* ── Saldo de la cuenta de fal ─────────────────────────────────────────── */

/** Vigencia de la lectura del saldo de la cuenta (ms): evita golpear fal. */
export const VIDEO_SALDO_CACHE_MS = 60_000
/** Lecturas forzadas («Actualizar») permitidas por usuario y minuto. */
export const VIDEO_SALDO_FORZADO_MAX = 6

export interface SaldoFal {
  saldoUsd: number
  moneda: string
  username: string | null
}

/**
 * Interpreta la respuesta de `GET /v1/account/billing?expand=credits` de
 * fal: `{ username, credits: { current_balance, currency } }`. Devuelve
 * null si no trae un saldo numérico finito ≥ 0 — jamás se inventa un saldo
 * (fail-closed: la UI muestra «no disponible»).
 */
export function interpretarSaldoFal(payload: unknown): SaldoFal | null {
  if (!payload || typeof payload !== "object") return null
  const credits = (payload as { credits?: unknown }).credits
  if (!credits || typeof credits !== "object") return null
  const { current_balance: saldo, currency } = credits as {
    current_balance?: unknown
    currency?: unknown
  }
  if (typeof saldo !== "number" || !Number.isFinite(saldo) || saldo < 0) {
    return null
  }
  const username = (payload as { username?: unknown }).username
  return {
    saldoUsd: saldo,
    moneda:
      typeof currency === "string" && currency.trim()
        ? currency.trim().toUpperCase()
        : "USD",
    username:
      typeof username === "string" && username.trim() ? username.trim() : null,
  }
}

/* ── Títulos e input ──────────────────────────────────────────────────── */

/** Primera línea del prompt, recortada a 60 sin partir pares sustitutos. */
export function tituloDePrompt(texto: string): string {
  const primera = (texto.split(/\r?\n/, 1)[0] ?? "").trim()
  if (primera.length <= VIDEO_TITULO_MAX) return primera
  let corte = VIDEO_TITULO_MAX
  while (corte > 0 && /[\uD800-\uDBFF]/.test(primera[corte - 1])) corte -= 1
  return primera.slice(0, corte)
}

export interface TurnoInputValido {
  texto: string
  adjuntos: string[]
}

/**
 * Valida el cuerpo de un turno: texto ≤ 4000 y/o hasta 4 adjuntos (ids
 * UUID de user_files). Devuelve el motivo legible en español o null.
 */
export function validarTurnoInput(
  raw: { texto?: unknown; adjuntos?: unknown }
): { ok: true; input: TurnoInputValido } | { ok: false; error: string } {
  const texto = typeof raw.texto === "string" ? raw.texto.trim() : ""
  if (texto.length > VIDEO_PROMPT_MAX) {
    return {
      ok: false,
      error: `El mensaje no puede exceder ${VIDEO_PROMPT_MAX} caracteres.`,
    }
  }
  const lista = Array.isArray(raw.adjuntos) ? raw.adjuntos : []
  if (lista.length > MAX_VIDEO_AGENT_ATTACHMENT_FILES) {
    return {
      ok: false,
      error: `Máximo ${MAX_VIDEO_AGENT_ATTACHMENT_FILES} archivos por mensaje.`,
    }
  }
  const adjuntos: string[] = []
  for (const item of lista) {
    if (typeof item !== "string" || !UUID_RE.test(item)) {
      return { ok: false, error: "Algún adjunto no es válido." }
    }
    adjuntos.push(item)
  }
  if (adjuntos.length !== new Set(adjuntos).size) {
    return { ok: false, error: "Hay adjuntos repetidos." }
  }
  if (!texto && adjuntos.length === 0) {
    return { ok: false, error: "Escribe un mensaje o adjunta un archivo." }
  }
  return { ok: true, input: { texto, adjuntos } }
}

/* ── Ajustes de generación (overrides por turno) ─────────────────────── */

/** Ratios que acepta la preferencia `aspect_ratio` del agente (unión cerrada del SDK). */
export type AspectRatioAgente = NonNullable<
  NonNullable<AgentGenerationSettingsOverrides["preferences"]>["aspect_ratio"]
>

/** Los ocho ratios del agente; `satisfies` los valida contra el SDK al compilar. */
export const RATIOS_AGENTE = [
  "1:1",
  "16:9",
  "9:16",
  "4:3",
  "3:4",
  "3:2",
  "2:3",
  "21:9",
] as const satisfies readonly AspectRatioAgente[]

type CampoDeModelo = {
  value: string | number | boolean
  sourceEndpointId: string
  label: string
}

/**
 * Overrides de generación que un turno puede llevar (subconjunto propio de
 * `AgentGenerationSettingsOverrides` del SDK): el formato como preferencia y
 * los modelos fijados por tarea. Los escribe el servidor al crear un turno
 * de Storyboard (`video_agent_turns.input_settings.ajustes`) y los lee el
 * runner con `normalizarAjustes`.
 */
export interface AjustesGeneracion {
  preferences: { aspect_ratio: AspectRatioAgente }
  preferredModels: { "text-to-speech": string; music: string }
  groups: {
    "text-to-speech"?: { model: string; fields?: Record<string, CampoDeModelo> }
    music?: { model: string }
  }
}

function esRatioAgente(valor: unknown): valor is AspectRatioAgente {
  return typeof valor === "string" && (RATIOS_AGENTE as readonly string[]).includes(valor)
}

/**
 * Valida la forma de los ajustes guardados: cualquier desviación (JSON viejo
 * o corrupto) devuelve null y el turno se envía sin overrides — nunca con un
 * payload que fal pueda rechazar.
 */
export function normalizarAjustes(raw: unknown): AjustesGeneracion | null {
  if (!raw || typeof raw !== "object") return null
  const cuerpo = raw as Record<string, unknown>
  const preferencias = cuerpo.preferences
  const ratio =
    preferencias && typeof preferencias === "object"
      ? (preferencias as Record<string, unknown>).aspect_ratio
      : null
  if (!esRatioAgente(ratio)) return null
  const preferidos = cuerpo.preferredModels as Record<string, unknown> | undefined
  const voz = preferidos?.["text-to-speech"]
  const musica = preferidos?.music
  if (typeof voz !== "string" || typeof musica !== "string") return null

  const grupos: AjustesGeneracion["groups"] = {}
  const crudos = (cuerpo.groups ?? {}) as Record<string, unknown>
  const grupoVoz = crudos["text-to-speech"] as Record<string, unknown> | undefined
  if (grupoVoz && typeof grupoVoz === "object" && typeof grupoVoz.model === "string") {
    const campos: Record<string, CampoDeModelo> = {}
    const fields = grupoVoz.fields
    if (fields && typeof fields === "object") {
      for (const [nombre, campo] of Object.entries(
        fields as Record<string, Record<string, unknown> | null>
      )) {
        if (
          nombre.length <= 60 &&
          campo &&
          ["string", "number", "boolean"].includes(typeof campo.value) &&
          typeof campo.sourceEndpointId === "string" &&
          typeof campo.label === "string"
        ) {
          campos[nombre] = {
            value: campo.value as string | number | boolean,
            sourceEndpointId: campo.sourceEndpointId,
            label: campo.label,
          }
        }
      }
    }
    grupos["text-to-speech"] = { model: grupoVoz.model, ...(Object.keys(campos).length > 0 ? { fields: campos } : {}) }
  }
  const grupoMusica = crudos.music as Record<string, unknown> | undefined
  if (grupoMusica && typeof grupoMusica === "object" && typeof grupoMusica.model === "string") {
    grupos.music = { model: grupoMusica.model }
  }
  return {
    preferences: { aspect_ratio: ratio },
    preferredModels: { "text-to-speech": voz, music: musica },
    groups: grupos,
  }
}

/* ── Petición al agente ───────────────────────────────────────────────── */

export interface ArchivoPet {
  /** URL en fal Storage (subido por el runner). */
  url: string
  mimeType: string
}

/**
 * Arma el `AgentRequest` de un turno. Con `conversacionFal` el input
 * continúa la conversación (memoria del agente); los adjuntos viajan como
 * contenido multimodal (imagen o archivo según su mime). `ajustes` son los
 * overrides de generación del turno (formato y modelos fijados); el switch
 * de confirmación siempre manda al final.
 */
export function construirPeticion(args: {
  conversacionFal?: string | null
  texto: string
  archivos?: ArchivoPet[]
  confirmarAntesDeGenerar: boolean
  ajustes?: AjustesGeneracion | null
}): AgentRequest {
  const { conversacionFal, texto, archivos = [], confirmarAntesDeGenerar, ajustes } = args
  let input: AgentRequest["input"]
  if (archivos.length === 0) {
    input = texto
  } else {
    const content: NonNullable<
      Extract<AgentRequest["input"], unknown[]>[number]
    >["content"] = []
    if (texto) content.push({ type: "input_text", text: texto })
    for (const archivo of archivos) {
      if (archivo.mimeType.startsWith("image/")) {
        content.push({ type: "input_image", image_url: archivo.url })
      } else {
        content.push({
          type: "input_file",
          file_url: archivo.url,
          mime_type: archivo.mimeType,
        })
      }
    }
    input = [{ role: "user", content }]
  }
  return {
    input,
    ...(conversacionFal ? { conversation: conversacionFal } : {}),
    fal: {
      generation_settings_overrides: {
        ...(ajustes ?? {}),
        reviewBeforeGenerating: confirmarAntesDeGenerar,
      },
    },
  }
}

/* ── Estados del turno (tabla del plan) ──────────────────────────────── */

export type TurnoStatus =
  | "queued"
  | "running"
  | "waiting_for_input"
  | "completed"
  | "incomplete"
  | "failed"
  | "cancelled"

const TERMINALES: ReadonlySet<string> = new Set([
  "completed",
  "incomplete",
  "failed",
  "cancelled",
])

export function esTerminal(status: string): boolean {
  return TERMINALES.has(status)
}

/**
 * Mapea un snapshot de fal al estado de la fila. `needsRefresh` nunca nace
 * de un snapshot: solo la pérdida de observación lo marca (el runner).
 */
export function estadoDeSnapshot(snap: AgentResponseView): {
  status: TurnoStatus
  needsRefresh: boolean
} {
  if (esTerminal(snap.status)) {
    return { status: snap.status as TurnoStatus, needsRefresh: false }
  }
  if (
    snap.fal.phase === "waiting_for_input" ||
    snap.fal.pending_submission !== undefined
  ) {
    return { status: "waiting_for_input", needsRefresh: false }
  }
  return { status: "running", needsRefresh: false }
}

/* ── Resumen de snapshot → patch de fila ─────────────────────────────── */

export interface ActividadResumen {
  id: string
  label: string
  kind: string
  status: string
}

export interface PreguntaResumen {
  id: string
  text: string
  multiple: boolean
  allow_text: boolean
  options: Array<{ id: string; label: string; description?: string }>
}

export interface PendienteResumen {
  id: string
  kind: string
  status: string
  prompt: string
  expires_at: string | null
  /** Preguntas del input request (aclaración); vacío en aprobaciones. */
  questions: PreguntaResumen[]
  /** Decisiones válidas (aprobación): approve/reject. */
  accepted_answers: string[]
}

export interface ArtefactoResumen {
  falArtifactId: string
  fileIndex: number
  kind: string
  mediaType: string | null
  fileRole: string | null
  mimeType: string | null
  url: string | null
  urlExpiresAt: string | null
}

export interface SnapshotPatch {
  status: TurnoStatus
  needs_refresh: boolean
  fal_response_id: string
  fal_conversation_id: string
  fal_phase: string | null
  fal_sequence_number: number
  /** fal pide re-enviar la misma respuesta (input_request_id). */
  pending_submission: { inputRequestId: string } | null
  output_text: string
  activities: ActividadResumen[]
  pending_inputs: PendienteResumen[]
  artifacts: ArtefactoResumen[]
  error: { code: string; message: string } | null
  input_tokens: number | null
  output_tokens: number | null
  cost_usd: number | null
  cost_source: "settled" | "estimated" | "reserved" | null
}

/**
 * Extrae el patch de fila de un snapshot. OJO: `output_text`, `artifacts`
 * y `pending_inputs` son GETTERS no enumerables del view del SDK:
 * `JSON.stringify(view)` los pierde; se leen explícitamente aquí.
 */
export function resumirSnapshot(snap: AgentResponseView): SnapshotPatch {
  const estado = estadoDeSnapshot(snap)
  const activities = (snap.fal.activities ?? [])
    .slice(-VIDEO_ACTIVIDADES_MAX)
    .map((a) => ({ id: a.id, label: a.label, kind: a.kind, status: a.status }))
  const pendientes: PendienteResumen[] = snap.pending_inputs
    .slice(0, VIDEO_PENDIENTES_MAX)
    .map((p) => normalizarPendiente(p))
  const artifacts: ArtefactoResumen[] = []
  for (const artifact of snap.artifacts) {
    (artifact.files ?? []).forEach((file, index) => {
      artifacts.push({
        falArtifactId: artifact.id,
        fileIndex: index,
        kind: artifact.kind,
        mediaType: artifact.media_type ?? null,
        fileRole: file.role ?? null,
        mimeType: file.mime_type ?? null,
        url: typeof file.url === "string" ? file.url : null,
        urlExpiresAt:
          typeof file.url_expires_at === "string" ? file.url_expires_at : null,
      })
    })
  }
  const cost = snap.usage?.cost ?? null
  const costo =
    cost?.settled != null
      ? { usd: cost.settled, source: "settled" as const }
      : cost?.estimated != null
        ? { usd: cost.estimated, source: "estimated" as const }
        : cost?.reserved != null
          ? { usd: cost.reserved, source: "reserved" as const }
          : { usd: null, source: null }
  return {
    status: estado.status,
    needs_refresh: estado.needsRefresh,
    fal_response_id: snap.id,
    fal_conversation_id: snap.fal.conversation_id,
    fal_phase: snap.fal.phase,
    fal_sequence_number: snap.fal.sequence_number,
    pending_submission: snap.fal.pending_submission
      ? { inputRequestId: snap.fal.pending_submission.input_request_id }
      : null,
    output_text: snap.output_text,
    activities,
    pending_inputs: pendientes,
    artifacts,
    error: snap.error
      ? { code: String(snap.error.code ?? ""), message: String(snap.error.message ?? "") }
      : null,
    input_tokens: snap.usage?.input_tokens ?? null,
    output_tokens: snap.usage?.output_tokens ?? null,
    cost_usd: costo.usd,
    cost_source: costo.source,
  }
}

function normalizarPendiente(p: AgentResponseView["pending_inputs"][number]): PendienteResumen {
  const base = {
    id: p.id,
    kind: p.kind,
    status: p.status,
    prompt: p.prompt,
  }
  if (p.kind === "approval") {
    return {
      ...base,
      expires_at: p.expires_at ?? null,
      questions: [],
      accepted_answers: p.accepted_answers.slice(),
    }
  }
  return {
    ...base,
    expires_at: p.expires_at ?? null,
    questions: p.questions.map((q) => ({
      id: q.id,
      text: q.text,
      multiple: q.multiple,
      allow_text: q.allow_text,
      options: q.options.map((option) => ({
        id: option.id,
        label: option.label,
        ...(option.description ? { description: option.description } : {}),
      })),
    })),
    accepted_answers: [],
  }
}

function campo(item: unknown, name: string): string {
  if (!item || typeof item !== "object") return ""
  const value = (item as Record<string, unknown>)[name]
  return value === undefined || value === null ? "" : String(value)
}

/** Firma de cambios de pendientes para `debePersistir` (ids + status). */
function firmaPendientes(pendientes: unknown): string {
  if (!Array.isArray(pendientes)) return ""
  return pendientes
    .map((p) => `${campo(p, "id")}:${campo(p, "status")}`)
    .join("|")
}

/** Firma de cambios de artefactos para `debePersistir` (ids + urls). */
function firmaArtefactos(artifacts: unknown): string {
  if (!Array.isArray(artifacts)) return ""
  return artifacts
    .map((a) => `${campo(a, "falArtifactId")}:${campo(a, "fileIndex")}:${campo(a, "url")}`)
    .join("|")
}

/**
 * ¿Merece la pena escribir este snapshot? Secuencia MAYOR y (cambia
 * estado/fase/pending/artefactos O es terminal O pasaron `ms` ≥ mínimo).
 * Dos runners tras un reload son inofensivos: el UPDATE es monotónico.
 * `prev.pending_inputs`/`prev.artifacts` aceptan la forma guardada en BD o
 * la resumida (misma firma).
 */
export function debePersistir(
  prev: {
    fal_sequence_number: number
    status: string
    fal_phase: string | null
    pending_inputs: unknown
    artifacts: unknown
  },
  next: SnapshotPatch,
  msDesdeUltimaEscritura: number
): boolean {
  if (next.fal_sequence_number <= prev.fal_sequence_number) return false
  if (prev.status !== next.status) return true
  if ((prev.fal_phase ?? "") !== next.fal_phase) return true
  if (firmaPendientes(prev.pending_inputs) !== firmaPendientes(next.pending_inputs)) return true
  if (firmaArtefactos(prev.artifacts) !== firmaArtefactos(next.artifacts)) return true
  if (esTerminal(next.status)) return true
  return msDesdeUltimaEscritura >= VIDEO_SNAPSHOT_MIN_MS
}

/* ── Respuestas pendientes (preguntas/aprobaciones) ──────────────────── */

/** True si TODOS los pendientes son aprobaciones (auto-aprovable). */
export function sonAprobaciones(
  pendientes: Array<{ kind: string }>
): boolean {
  return (
    pendientes.length > 0 &&
    pendientes.every((p) => p.kind === "approval")
  )
}

interface CuerpoRespuesta {
  inputRequestId?: unknown
  answer?: unknown
}

interface CuerpoAnswer {
  kind?: unknown
  answers?: unknown
  decision?: unknown
}

/**
 * Valida el body de `POST /turns/[id]/answer` contra los pendientes y
 * devuelve el `AgentAnswer` listo para el SDK, o el motivo en español.
 * Aclaración: por pregunta, una opción (o varias si esa pregunta es
 * `multiple`), texto solo con `allow_text`. Aprobación: approve/reject.
 */
export function validarRespuestaPendiente(
  pendientes: Array<PendienteResumen>,
  body: unknown
): { ok: true; inputRequestId: string; answer: AgentAnswer } | { ok: false; error: string } {
  const raw = (body ?? {}) as CuerpoRespuesta
  const inputRequestId =
    typeof raw.inputRequestId === "string" ? raw.inputRequestId : ""
  const pendiente = pendientes.find(
    (p) => p.status === "pending" && p.id === inputRequestId
  )
  if (!pendiente) {
    return { ok: false, error: "La solicitud ya no está pendiente." }
  }
  const answer = (raw.answer ?? {}) as CuerpoAnswer
  if (pendiente.kind === "approval") {
    if (answer.kind !== "approval" || (answer.decision !== "approve" && answer.decision !== "reject")) {
      return {
        ok: false,
        error: "Responde la aprobación con «Aprobar» o «Rechazar».",
      }
    }
    if (!pendiente.accepted_answers.includes(answer.decision)) {
      return { ok: false, error: "Esa decisión no está permitida aquí." }
    }
    return {
      ok: true,
      inputRequestId,
      answer: { kind: "approval", decision: answer.decision },
    }
  }
  if (answer.kind !== "answers" || !Array.isArray(answer.answers)) {
    return { ok: false, error: "Falta la respuesta a la pregunta del agente." }
  }
  const answers: Extract<AgentAnswer, { kind: "answers" }>["answers"] = []
  for (const item of answer.answers) {
    const q = (item ?? {}) as {
      question_id?: unknown
      selected_option_ids?: unknown
      text?: unknown
    }
    if (typeof q.question_id !== "string") {
      return { ok: false, error: "Respuesta mal formada." }
    }
    const pregunta = pendiente.questions.find(
      (p) => p.id === q.question_id
    )
    if (!pregunta) {
      return { ok: false, error: "Una de las preguntas ya no existe." }
    }
    const seleccion = Array.isArray(q.selected_option_ids)
      ? q.selected_option_ids.filter(
          (id): id is string => typeof id === "string"
        )
      : []
    if (seleccion.length === 0) {
      return { ok: false, error: "Selecciona una opción para responder." }
    }
    if (!pregunta.multiple && seleccion.length > 1) {
      return { ok: false, error: "Esta pregunta acepta una sola opción." }
    }
    for (const id of seleccion) {
      if (!pregunta.options.some((option) => option.id === id)) {
        return { ok: false, error: "Una de las opciones ya no existe." }
      }
    }
    const texto = typeof q.text === "string" ? q.text.trim() : ""
    if (texto && !pregunta.allow_text) {
      return {
        ok: false,
        error: "Esta pregunta no acepta texto libre.",
      }
    }
    if (texto.length > VIDEO_RESPUESTA_TEXTO_MAX) {
      return { ok: false, error: "El texto no puede exceder 4000 caracteres." }
    }
    answers.push({
      question_id: q.question_id,
      selected_option_ids: seleccion,
      ...(texto ? { text: texto } : {}),
    })
  }
  if (answers.length === 0) {
    return { ok: false, error: "Falta la respuesta a la pregunta del agente." }
  }
  return { ok: true, inputRequestId, answer: { kind: "answers", answers } }
}

/* ── URLs de artefactos ──────────────────────────────────────────────── */

/** https y host fal.media o subdominio: defensa contra descargas ajenas. */
export function esUrlArtefactoPermitida(url: string): boolean {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== "https:") return false
    const host = parsed.hostname.toLowerCase()
    return host === "fal.media" || host.endsWith(".fal.media")
  } catch {
    return false
  }
}

/* ── Utilidades compartidas ──────────────────────────────────────────── */

export function esUuid(value: string): boolean {
  return UUID_RE.test(value)
}
