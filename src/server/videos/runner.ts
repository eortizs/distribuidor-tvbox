/**
 * Runner del módulo Videos: observa los turnos con fal Agent desacoplado de
 * toda petición HTTP (una generación tarda minutos y Cloudflare corta a los
 * ~100 s). fal guarda el estado en su servidor: el runner solo OBSERVA;
 * `signal` del SDK aborta la observación local, nunca la ejecución. Un
 * deploy (`pm2 reload`) mata al runner y el proceso nuevo REANUDA los
 * turnos activos (tick de conciliación).
 *
 * - Tick cada 5 s con runTickPerTenant("general"): lista turnos `queued`,
 *   `running` y `waiting_for_input` con respuesta ya enviada, encola los que
 *   no estén en el proceso y bombea con concurrencia global 3, 1 por usuario.
 * - Idempotencia: Idempotency-Key = turn.id en responses.create; snapshots
 *   monotónicos por fal_sequence_number; las escrituras jamás pisan un turno
 *   cancelado por el usuario.
 * - Nunca se reporta fallo por pérdida de observación: se marca
 *   needs_refresh (el trabajo sigue en fal) y `POST refresh` re-adjunta.
 *
 * Arranque: `src/instrumentation.ts` (hook `register`, runtime Node).
 */

import { readFile } from "node:fs/promises"

import { mxDayKey, fixRates } from "@/server/banxico"
import { runWithTenant } from "@/server/tenant/context"
import { runTickPerTenant } from "@/server/tenant/scheduler"
import { createSystemVideoExpense } from "@/server/finanzas/gastos"
import {
  deleteUserFile,
  getUserFile,
  userFilePath,
} from "@/server/storage/user-files"
import {
  cancelar,
  crearRespuesta,
  FalError,
  leer,
  observar,
  responder,
  subirArchivo,
} from "@/server/videos/fal"
import { copiarArtefactosDeTurno } from "@/server/videos/media"
import {
  buscarTurno,
  incrementarAutoAprobaciones,
  listarArtefactosDeTurno,
  listarCopiasExpiradas,
  listarTurnosParaConciliacion,
  marcarCopiaPurgada,
  marcarFalloDeEnvio,
  marcarNeedsRefresh,
  persistirSnapshot,
  type VideoTurnRow,
} from "@/server/videos/repository"

import {
  debePersistir,
  esTerminal,
  resumirSnapshot,
  retencionDias,
  sonAprobaciones,
  tituloDePrompt,
  turnoMaxMinutos,
  VIDEO_AUTO_APROBACIONES_MAX,
  type SnapshotPatch,
} from "@/lib/videos"

import type { AgentAnswer, AgentResponseView } from "@fal-ai/client"

const TICK_MS = 5_000
const CONCURRENCIA_GLOBAL = 3
const PAUSA_REINTENTO_MS = 20_000

interface ColaItem {
  turnId: string
  tenantId: string
  userId: string
}

interface EstadoRunner {
  cola: ColaItem[]
  activos: Set<string>
  timer: ReturnType<typeof setInterval> | null
  ticking: boolean
  mantenimiento: Map<string, number>
}

const globalForRunner = globalThis as typeof globalThis & {
  __videosRunner?: EstadoRunner
}

function estado(): EstadoRunner {
  globalForRunner.__videosRunner ??= {
    cola: [],
    activos: new Set<string>(),
    timer: null,
    ticking: false,
    mantenimiento: new Map(),
  }
  return globalForRunner.__videosRunner
}

function logEvent(event: string, data: Record<string, unknown>): void {
  console.info(
    JSON.stringify({ ts: new Date().toISOString(), event, ...data })
  )
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

/** USD → MXN con el FIX del día (respaldo: última tasa publicada). */
async function costoMxn(costUsd: number): Promise<number | null> {
  const day = mxDayKey(new Date())
  const { rates, latest } = await fixRates([day]).catch(() => ({
    rates: new Map<string, number>(),
    latest: null as { rate: number } | null,
  }))
  const rate = rates.get(day) ?? latest?.rate ?? null
  if (!rate || !Number.isFinite(rate) || rate <= 0) return null
  return round2(costUsd * rate)
}

/* ── Finalización: gasto + copia local de artefactos ─────────────────── */

async function finalizarTurno(
  turno: Pick<VideoTurnRow, "id" | "userId" | "conversationId" | "inputText">,
  patch: SnapshotPatch,
  costMxn: number | null
): Promise<void> {
  const costUsd = patch.cost_usd
  if (costUsd !== null && costUsd > 0) {
    await createSystemVideoExpense({
      userId: turno.userId,
      sourceVideoTurnId: turno.id,
      description: `Videos · ${tituloDePrompt(turno.inputText) || "Adjunto"}`,
      notes: `turno ${turno.id}`,
      amount: costUsd,
      spentOn: mxDayKey(new Date()),
      exchangeRate: null,
      mxnEquivalent: costMxn,
    }).catch((error: unknown) => {
      logEvent("videos.expense_failed", {
        turn_id: turno.id,
        error: error instanceof Error ? error.message : String(error),
      })
    })
  }
  await copiarArtefactosDeTurno(turno, patch.artifacts)
}

/* ── Espera de usuario / auto-aprobación / pending_submission ────────── */

type AccionEspera = "esperar_usuario" | "auto_aprobo" | "continuar"

async function manejarEspera(
  turno: VideoTurnRow,
  responseId: string,
  patch: SnapshotPatch,
  autoAprobaciones: number,
  reenviada: { value: boolean }
): Promise<AccionEspera> {
  const pendientes = patch.pending_inputs.filter(
    (p) => p.status === "pending"
  )
  if (pendientes.length === 0) return "continuar"

  // fal pide re-enviar la MISMA respuesta (pending_submission): una vez.
  const wrapper = turno.answer as
    | { inputRequestId?: string; answer?: AgentAnswer }
    | null
  if (
    patch.pending_submission &&
    turno.answeredAt &&
    wrapper?.inputRequestId &&
    wrapper.answer &&
    !reenviada.value
  ) {
    reenviada.value = true
    await responder({
      responseId,
      inputRequestId: patch.pending_submission.inputRequestId,
      answer: wrapper.answer,
    }).catch(() => {})
    return "continuar"
  }

  // Auto-aprobación: solo aprobaciones y con el switch apagado (máx. 5).
  if (
    sonAprobaciones(pendientes) &&
    !turno.confirmBeforeGenerating &&
    autoAprobaciones < VIDEO_AUTO_APROBACIONES_MAX
  ) {
    for (const pendiente of pendientes) {
      if (pendiente.kind !== "approval") continue
      await responder({
        responseId,
        inputRequestId: pendiente.id,
        answer: { kind: "approval", decision: "approve" },
      })
      await incrementarAutoAprobaciones(turno.id)
    }
    logEvent("videos.auto_approved", {
      turn_id: turno.id,
      count: pendientes.length,
    })
    return "auto_aprobo"
  }

  return "esperar_usuario"
}

/* ── Ciclo de observación ────────────────────────────────────────────── */

/** Estado local del último snapshot procesado (para debePersistir). */
interface UltimoSnap {
  fal_sequence_number: number
  status: string
  fal_phase: string | null
  pending_inputs: unknown[]
  artifacts: unknown[]
}

async function observarTurno(
  turno: VideoTurnRow,
  responseId: string,
  autoAprobacionesIniciales: number
): Promise<void> {
  const plazo = Date.now() + turnoMaxMinutos() * 60_000
  let autoAprobaciones = autoAprobacionesIniciales
  const reenviada = { value: false }

  // Estado inicial del turno en BD: el WHERE monotónico del UPDATE y el
  // compare local contra este snapshot deciden qué se persiste.
  const artefactosDb = await listarArtefactosDeTurno(turno.id)
  let ultimo: UltimoSnap = {
    fal_sequence_number: turno.falSequenceNumber,
    status: turno.status,
    fal_phase: turno.falPhase,
    pending_inputs: turno.pendingInputs,
    artifacts: artefactosDb.map((a) => ({
      falArtifactId: a.falArtifactId,
      fileIndex: a.fileIndex,
      url: a.sourceUrl ?? "",
    })),
  }
  let ultimoMs = Date.now()

  /**
   * Persiste el snapshot si `debePersistir` lo amerita y actúa según su
   * estado. Devuelve settled/espera/sigue.
   */
  const procesar = async (
    snapshot: AgentResponseView
  ): Promise<"settled" | "espera" | "sigue"> => {
    const patch = resumirSnapshot(snapshot)
    if (!debePersistir(ultimo, patch, Date.now() - ultimoMs)) return "sigue"
    const costMxn =
      esTerminal(patch.status) && patch.cost_usd !== null
        ? await costoMxn(patch.cost_usd)
        : null
    const persistio = await persistirSnapshot(turno, patch, costMxn)
    ultimo = {
      fal_sequence_number: patch.fal_sequence_number,
      status: patch.status,
      fal_phase: patch.fal_phase,
      pending_inputs: patch.pending_inputs,
      artifacts: patch.artifacts,
    }
    ultimoMs = Date.now()
    if (!persistio) return "sigue"
    if (esTerminal(patch.status)) {
      await finalizarTurno(turno, patch, costMxn)
      logEvent("videos.turn_settled", {
        turn_id: turno.id,
        status: patch.status,
        cost_usd: patch.cost_usd,
        cost_mxn: costMxn,
      })
      return "settled"
    }
    if (patch.status === "waiting_for_input") {
      const accion = await manejarEspera(
        turno,
        responseId,
        patch,
        autoAprobaciones,
        reenviada
      )
      if (accion === "esperar_usuario") {
        logEvent("videos.waiting_for_input", { turn_id: turno.id })
        return "espera"
      }
      if (accion === "auto_aprobo") {
        autoAprobaciones += patch.pending_inputs.filter(
          (p) => p.kind === "approval" && p.status === "pending"
        ).length
      }
    }
    return "sigue"
  }

  for (;;) {
    if (Date.now() >= plazo) {
      await marcarNeedsRefresh(turno.id)
      logEvent("videos.needs_refresh", { turn_id: turno.id, reason: "deadline" })
      return
    }
    try {
      for await (const snapshot of observar(responseId, {
        timeoutMs: 10 * 60_000,
        maxReconnects: 5,
      })) {
        const resultado = await procesar(snapshot)
        if (resultado === "settled" || resultado === "espera") return
      }
    } catch (error) {
      if (error instanceof FalError && error.code === "agente_protocolo") {
        await marcarNeedsRefresh(turno.id)
        logEvent("videos.protocol_error", { turn_id: turno.id })
        return
      }
      // Red/agente caído: NUNCA se reporta fallo — reintentar hasta el plazo.
    }
    if (Date.now() >= plazo) {
      await marcarNeedsRefresh(turno.id)
      logEvent("videos.needs_refresh", { turn_id: turno.id, reason: "deadline" })
      return
    }
    // El stream terminó sin estado terminal: re-leer, actuar, pausar y
    // re-adjuntar la observación.
    try {
      const resultado = await procesar(await leer(responseId))
      if (resultado === "settled" || resultado === "espera") return
    } catch {
      // La lectura falló también: pausa y reintenta.
    }
    const espera = Math.max(0, PAUSA_REINTENTO_MS - (Date.now() - ultimoMs))
    await new Promise((resolve) => setTimeout(resolve, espera))
  }
}

/* ── Ejecución de un turno ───────────────────────────────────────────── */

async function runTurn(item: ColaItem): Promise<void> {
  await runWithTenant(item.tenantId, async () => {
    let turno = await buscarTurno(item.userId, item.turnId)
    if (!turno || esTerminal(turno.status) || turno.needsRefresh) return

    logEvent("videos.turn_started", {
      turn_id: turno.id,
      status: turno.status,
    })

    try {
      let responseId = turno.falResponseId

      // 1. Respuesta del usuario pendiente de entregar a fal (el API la
      //    persistió; el envío real corre aquí, desacoplado).
      const wrapper = turno.answer as
        | { inputRequestId?: string; answer?: AgentAnswer }
        | null
      if (
        responseId &&
        turno.answeredAt &&
        wrapper?.inputRequestId &&
        wrapper.answer
      ) {
        try {
          await responder({
            responseId,
            inputRequestId: wrapper.inputRequestId,
            answer: wrapper.answer,
          })
        } catch {
          // Ya contestada o fal caído: la observación reconcilia.
        }
      }

      // 2. Envío inicial: adjuntos a fal Storage + responses.create con
      //    Idempotency-Key = turn.id (reenvío tras reinicio devuelve la
      //    MISMA respuesta, sin segundo gasto).
      if (!responseId) {
        const archivos: { url: string; mimeType: string }[] = []
        for (const meta of turno.inputAttachments) {
          const file = await getUserFile(turno.userId, meta.id)
          if (!file || file.kind !== "attachment") continue
          const bytes = await readFile(userFilePath(file))
          const url = await subirArchivo(new Uint8Array(bytes), file.mimeType)
          archivos.push({ url, mimeType: file.mimeType })
        }
        const aceptada = await crearRespuesta({
          conversacionFal: turno.falConversationId,
          texto: turno.inputText,
          archivos,
          confirmarAntesDeGenerar: turno.confirmBeforeGenerating,
          idempotencyKey: turno.id,
        })
        responseId = aceptada.id
        const primerPatch = resumirSnapshot(aceptada)
        await persistirSnapshot(turno, primerPatch, null)
        logEvent("videos.turn_accepted", {
          turn_id: turno.id,
          response_id: responseId,
          conversation: primerPatch.fal_conversation_id,
        })

        // El usuario pudo cancelar mientras fal aceptaba: abortar en fal.
        turno = (await buscarTurno(turno.userId, turno.id)) ?? turno
        if (turno.status === "cancelled") {
          await cancelar(responseId).catch(() => {})
          return
        }
        if (esTerminal(primerPatch.status)) {
          await finalizarTurno(
            turno,
            primerPatch,
            primerPatch.cost_usd !== null
              ? await costoMxn(primerPatch.cost_usd)
              : null
          )
          return
        }
        if (primerPatch.status === "waiting_for_input") {
          const accion = await manejarEspera(
            turno,
            responseId,
            primerPatch,
            turno.autoApprovals,
            { value: false }
          )
          if (accion === "esperar_usuario") return
        }
      }

      // 3. Observación hasta terminal, espera de usuario o plazo.
      await observarTurno(turno, responseId, turno.autoApprovals)
    } catch (error) {
      const falError = error instanceof FalError ? error : null
      if (falError?.code === "agente_protocolo") {
        await marcarNeedsRefresh(turno.id).catch(() => {})
        logEvent("videos.protocol_error", { turn_id: turno.id })
        return
      }
      if (turno.falResponseId) {
        // La ejecución ya está en fal: jamás se reporta fallo por una
        // pérdida local — needs_refresh y `POST refresh` re-adjunta.
        await marcarNeedsRefresh(turno.id).catch(() => {})
        logEvent("videos.observation_error", {
          turn_id: turno.id,
          error: error instanceof Error ? error.message : String(error),
        })
        return
      }
      // Error de envío (fallo de la llamada create, antes de aceptar):
      // la fila queda 'failed' con motivo en español, salvo cancelación.
      await marcarFalloDeEnvio(
        turno.id,
        falError?.code ?? "agente_error",
        falError?.message ??
          (error instanceof Error ? error.message : String(error))
      )
      logEvent("videos.turn_failed", { turn_id: turno.id })
    }
  })
}

/* ── Tick: conciliación + mantenimiento + bomba ──────────────────────── */

async function mantenimientoPorTenant(tenantId: string): Promise<void> {
  const state = estado()
  const ultimo = state.mantenimiento.get(tenantId) ?? 0
  if (Date.now() - ultimo < 24 * 3_600_000) return
  state.mantenimiento.set(tenantId, Date.now())
  const expiradas = await listarCopiasExpiradas(retencionDias())
  let purgadas = 0
  for (const copia of expiradas) {
    try {
      await deleteUserFile(copia.userId, copia.fileId)
      await marcarCopiaPurgada(copia.artifactId, copia.fileId)
      purgadas += 1
    } catch (error) {
      logEvent("videos.purge_failed", {
        artifact_id: copia.artifactId,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
  if (purgadas > 0) {
    logEvent("videos.maintenance_purged", {
      tenant_id: tenantId,
      count: purgadas,
    })
  }
}

function bombear(): void {
  const state = estado()
  while (state.activos.size < CONCURRENCIA_GLOBAL && state.cola.length > 0) {
    const index = state.cola.findIndex((item) => !state.activos.has(item.userId))
    if (index === -1) return
    const [item] = state.cola.splice(index, 1)
    state.activos.add(item.userId)
    void runTurn(item)
      .catch((error: unknown) => {
        logEvent("videos.runner_error", {
          turn_id: item.turnId,
          error: error instanceof Error ? error.message : String(error),
        })
      })
      .finally(() => {
        state.activos.delete(item.userId)
      })
  }
}

async function tick(): Promise<void> {
  const state = estado()
  if (state.ticking) return
  state.ticking = true
  try {
    await runTickPerTenant(
      "general",
      async (tenantId) => {
        const turnos = await listarTurnosParaConciliacion(tenantId)
        for (const turno of turnos) {
          if (state.activos.has(turno.userId)) continue
          if (state.cola.some((item) => item.turnId === turno.id)) continue
          state.cola.push({
            turnId: turno.id,
            tenantId,
            userId: turno.userId,
          })
        }
        await mantenimientoPorTenant(tenantId)
      },
      "videos-runner"
    )
    bombear()
  } catch (error) {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        error: `videos: runner tick: ${
          error instanceof Error ? error.message : String(error)
        }`,
      })
    )
  } finally {
    state.ticking = false
  }
}

/** Arranca el runner una sola vez por proceso (idempotente). */
export function startVideoAgentRunner(): void {
  const state = estado()
  if (state.timer) return
  state.timer = setInterval(() => void tick(), TICK_MS)
  // Node: el timer no debe mantener vivo el proceso por sí solo (builds,
  // scripts); en runtime el servidor pm2 ya lo mantiene arriba.
  const handle = state.timer as unknown as { unref?: () => void }
  handle.unref?.()
  console.info(
    JSON.stringify({
      ts: new Date().toISOString(),
      event: "videos.runner_started",
      tick_ms: TICK_MS,
    })
  )
}
