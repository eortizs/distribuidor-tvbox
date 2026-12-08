/**
 * Cliente fal Agent del módulo Videos: ÚNICO lugar del repo que importa el
 * SDK real (`@fal-ai/client`, versión fijada exacta 1.11.0-alpha.4 — `^`
 * resolvería a la 1.11.0 estable SIN `fal.agent`). Fuera de aquí, únicamente
 * `import type` (src/lib/videos.ts, runner, repository).
 *
 * Funciones tipadas finas que envuelven al SDK y traducen sus errores a
 * mensajes en español. Nunca loguea la clave.
 */

import {
  AgentProtocolError,
  AgentRequestError,
  ApiError,
  createFalClient,
} from "@fal-ai/client"

import type {
  AgentAnswer,
  AgentModelCapabilities,
  AgentRequest,
  AgentResponseView,
  AgentStreamOptions,
  FalClient,
} from "@fal-ai/client"

import { construirPeticion, type AjustesGeneracion, type ArchivoPet } from "@/lib/videos"

const globalForFal = globalThis as typeof globalThis & {
  __videosFalClient?: FalClient
}

function cliente(): FalClient {
  if (!process.env.FAL_AGENT?.trim()) {
    throw new FalError("agente_no_configurado", "El agente de videos no está configurado.")
  }
  return (globalForFal.__videosFalClient ??= createFalClient({
    credentials: () => process.env.FAL_AGENT ?? "",
  }))
}

/** Error de dominio con código estable para el contrato { ok:false }. */
export class FalError extends Error {
  readonly code: string
  readonly status: number
  /**
   * Estado HTTP que devolvió fal (null si no llegó a responder): un 4xx
   * distinto de 429 es un rechazo PERMANENTE que no debe reintentarse.
   */
  readonly upstreamStatus: number | null

  constructor(
    code: string,
    message: string,
    status = 502,
    upstreamStatus: number | null = null
  ) {
    super(message)
    this.code = code
    this.status = status
    this.upstreamStatus = upstreamStatus
  }
}

/** ¿fal rechazó la solicitud para siempre (4xx que no es límite de cuenta)? */
export function esRechazoPermanente(error: unknown): boolean {
  return (
    error instanceof FalError &&
    error.upstreamStatus !== null &&
    error.upstreamStatus >= 400 &&
    error.upstreamStatus < 500 &&
    error.upstreamStatus !== 429
  )
}

/** Traduce un error del SDK a FalError con mensaje en español. */
export function falErrorDe(error: unknown): FalError {
  if (error instanceof FalError) return error
  const status =
    error instanceof AgentRequestError && typeof error.status === "number"
      ? error.status
      : error instanceof ApiError
        ? error.status
        : undefined
  const upstream = typeof status === "number" ? status : null
  if (status === 401 || status === 403) {
    return new FalError(
      "agente_sin_permiso",
      "La clave de fal no tiene permiso AGENT o ya no es válida.",
      502,
      upstream
    )
  }
  if (status === 429) {
    return new FalError(
      "agente_limite_cuenta",
      "Se alcanzó el límite de la cuenta de fal; intenta más tarde.",
      429,
      upstream
    )
  }
  if (error instanceof AgentProtocolError) {
    return new FalError("agente_protocolo", "El agente devolvió una respuesta inesperada.")
  }
  if (error instanceof AgentRequestError) {
    return new FalError("agente_red", "No se pudo comunicar con el agente de fal.", 502, upstream)
  }
  if (error instanceof ApiError) {
    return new FalError(
      "agente_api",
      "El servicio de fal rechazó la solicitud.",
      502,
      upstream
    )
  }
  return new FalError(
    "agente_error",
    error instanceof Error ? error.message : "Error desconocido del agente."
  )
}

/* ── Respuestas (ciclo de vida del turno) ────────────────────────────── */

export async function crearRespuesta(args: {
  conversacionFal?: string | null
  texto: string
  archivos?: ArchivoPet[]
  confirmarAntesDeGenerar: boolean
  /** Overrides de generación del turno (formato y modelos fijados). */
  ajustes?: AjustesGeneracion | null
  /** Idempotencia del envío: = turn.id (reenvío devuelve la misma respuesta). */
  idempotencyKey: string
}): Promise<AgentResponseView> {
  try {
    const request: AgentRequest = construirPeticion(args)
    return await cliente().agent.responses.create(request, {
      timeoutMs: 60_000,
      idempotencyKey: args.idempotencyKey,
    })
  } catch (error) {
    throw falErrorDe(error)
  }
}

/** Re-lee el estado completo en fal (reconciliación y refresh). */
export async function leer(responseId: string): Promise<AgentResponseView> {
  try {
    return await cliente().agent.responses.retrieve(responseId, {
      timeoutMs: 30_000,
    })
  } catch (error) {
    throw falErrorDe(error)
  }
}

/**
 * Observa el turno por SSE: snapshots completos y atómicos. `maxReconnects`
 * acota las desconexiones consecutivas; `timeoutMs` es el plazo LOCAL de la
 * iteración completa. Abortar la observación nunca aborta la ejecución.
 */
export async function* observar(
  responseId: string,
  options?: { timeoutMs?: number; maxReconnects?: number }
): AsyncGenerator<AgentResponseView> {
  const streamOptions: AgentStreamOptions = {
    timeoutMs: options?.timeoutMs ?? 10 * 60_000,
    maxReconnects: options?.maxReconnects ?? 5,
  }
  const iterator = cliente()
    .agent.responses.stream(responseId, streamOptions)
    [Symbol.asyncIterator]()
  for (;;) {
    let step: IteratorResult<AgentResponseView>
    try {
      step = await iterator.next()
    } catch (error) {
      throw falErrorDe(error)
    }
    if (step.done) return
    yield step.value
  }
}

/** Entrega la respuesta a una pregunta/aprobación pendiente. */
export async function responder(args: {
  responseId: string
  inputRequestId: string
  answer: AgentAnswer
}): Promise<AgentResponseView> {
  try {
    return await cliente().agent.responses.answer(
      args.responseId,
      { input_request_id: args.inputRequestId, answer: args.answer },
      { timeoutMs: 30_000 }
    )
  } catch (error) {
    throw falErrorDe(error)
  }
}

/** Pide la cancelación en fal (el turno queda `cancelled` al confirmarse). */
export async function cancelar(responseId: string): Promise<AgentResponseView> {
  try {
    return await cliente().agent.responses.cancel(responseId, {
      timeoutMs: 30_000,
    })
  } catch (error) {
    throw falErrorDe(error)
  }
}

/** Espera el resultado final (solo pre-vuelo; el runner observa por SSE). */
export async function esperar(
  responseId: string,
  options?: { timeoutMs?: number }
): Promise<AgentResponseView> {
  try {
    return await cliente().agent.responses.wait(responseId, {
      timeoutMs: options?.timeoutMs ?? 120_000,
    })
  } catch (error) {
    throw falErrorDe(error)
  }
}

/* ── Storage y conversaciones ────────────────────────────────────────── */

/** Sube un adjunto a fal Storage (expira en 1 día) y devuelve su URL. */
export async function subirArchivo(
  bytes: Uint8Array,
  mimeType: string
): Promise<string> {
  try {
    const blob = new Blob([bytes as BlobPart], { type: mimeType })
    return await cliente().storage.upload(blob, {
      lifecycle: { expiresIn: "1d" },
    })
  } catch (error) {
    throw falErrorDe(error)
  }
}

/**
 * Costo FACTURADO y acumulado de la conversación (nano USD → USD). Es la
 * fuente alterna del costo por turno: el snapshot final de fal no siempre
 * llena `usage.cost` y el módulo se quedaba en $0.00 con generaciones
 * reales. `liquidando` = fal aún está calculando el precio.
 */
export async function resumenDeGeneraciones(
  falConversationId: string
): Promise<{ totalUsd: number; liquidando: boolean }> {
  try {
    const resumen = await cliente().agent.conversations.generationSummary(
      falConversationId,
      { timeoutMs: 15_000 }
    )
    const nano = resumen.totalCostNanoUsd
    const totalUsd =
      typeof nano === "number" && Number.isFinite(nano) && nano > 0
        ? nano / 1e9
        : 0
    const liquidando =
      (resumen as { pricingSettling?: unknown }).pricingSettling === true
    return { totalUsd, liquidando }
  } catch (error) {
    throw falErrorDe(error)
  }
}

/** Borra la conversación en fal (best-effort al eliminar la conversación). */
export async function borrarConversacion(
  falConversationId: string
): Promise<void> {
  try {
    await cliente().agent.conversations.delete(falConversationId, {
      timeoutMs: 30_000,
    })
  } catch (error) {
    throw falErrorDe(error)
  }
}

/* ── Catálogo de modelos del agente (solo lectura) ───────────────────── */

/**
 * Lista los modelos de la categoría `text-to-speech` del agente: la única
 * cuya tarea acepta fal al fijar un modelo de voz (la música usa la lista
 * verificada MODELOS_MUSICA_VERIFICADOS de src/lib/video-storyboard.ts).
 */
export async function listarModelosDeVoz(): Promise<unknown> {
  try {
    // `limit` máximo que acepta el endpoint: 100 (200 responde 400).
    return await cliente().agent.models.list(
      { categories: ["text-to-speech"], limit: 100 },
      { timeoutMs: 15_000 }
    )
  } catch (error) {
    throw falErrorDe(error)
  }
}

/** Campos de un endpoint (su esquema) tal como los ve el agente. */
export async function capabilidadesDeModelo(
  endpointId: string
): Promise<AgentModelCapabilities> {
  try {
    return await cliente().agent.models.capabilities(endpointId, {
      timeoutMs: 15_000,
    })
  } catch (error) {
    throw falErrorDe(error)
  }
}

/* ── Saldo de la cuenta (API de plataforma, sin SDK) ─────────────────── */

const FAL_BILLING_URL = "https://api.fal.ai/v1/account/billing?expand=credits"

/**
 * Clave para leer el saldo: la de facturación si está configurada; si no,
 * la del agente (que NO tiene permiso de facturación y responde 403 — el
 * servicio lo degrada a «sin permiso»).
 */
function claveSaldo(): string | null {
  const billing = process.env.FAL_BILLING?.trim()
  if (billing) return billing
  return process.env.FAL_AGENT?.trim() || null
}

/**
 * Lee el saldo de créditos de la cuenta de fal (`credits.current_balance`).
 * Requiere una clave con el permiso `billing:usage:read` (preset BILLING,
 * READONLY o FULL). Devuelve el JSON crudo: la interpretación vive en
 * `interpretarSaldoFal` (dominio puro). Nunca loguea la clave.
 */
export async function leerSaldoCuenta(): Promise<unknown> {
  const key = claveSaldo()
  if (!key) {
    throw new FalError(
      "saldo_no_configurado",
      "No hay clave de fal para consultar el saldo.",
      503
    )
  }
  let response: Response
  try {
    response = await fetch(FAL_BILLING_URL, {
      headers: { Authorization: `Key ${key}`, Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    })
  } catch {
    throw new FalError(
      "saldo_red",
      "No se pudo consultar el saldo en fal.",
      502
    )
  }
  if (response.status === 401 || response.status === 403) {
    throw new FalError(
      "saldo_sin_permiso",
      "La clave de fal no tiene permiso de facturación.",
      502,
      response.status
    )
  }
  if (!response.ok) {
    throw new FalError(
      "saldo_api",
      "fal rechazó la consulta del saldo.",
      502,
      response.status
    )
  }
  try {
    return (await response.json()) as unknown
  } catch {
    throw new FalError(
      "saldo_api",
      "fal devolvió una respuesta inesperada al consultar el saldo.",
      502
    )
  }
}
