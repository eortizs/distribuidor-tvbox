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
 * - Continuidad: cada turno continúa el hilo con el fal conversation id
 *   CANÓNICO de la conversación (`obtenerFalConversationId`), no con el de
 *   la fila del turno (que nace NULL): sin `conversation` en el request fal
 *   abre una conversación nueva y el agente olvida todo lo anterior.
 * - Respuestas del usuario: las entrega `videos/answers.ts` — la ruta las
 *   dispara en cuanto las guarda y el tick las retoma como red de seguridad.
 *   Nunca `runTurn`: un turno ya observado no vuelve a pasar por ahí y su
 *   respuesta se quedaría sin entregar.
 * - Nunca se reporta fallo por pérdida de observación: se marca
 *   needs_refresh (el trabajo sigue en fal) y `POST refresh` re-adjunta.
 *
 * Arranque: `src/instrumentation.ts` (hook `register`, runtime Node).
 */

import { readFile } from "node:fs/promises"

import { mxDayKey, usdAMxn } from "@/server/banxico"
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
  resumenDeGeneraciones,
  subirArchivo,
} from "@/server/videos/fal"
import { copiarArtefactosDeTurno } from "@/server/videos/media"
import { entregarRespuestas } from "@/server/videos/answers"
import {
  actualizarCostoDeTurno,
  buscarTurno,
  costoDeConversacionExceptoTurno,
  incrementarAutoAprobaciones,
  listarArtefactosDeTurno,
  listarCopiasExpiradas,
  listarTurnosParaConciliacion,
  marcarCopiaPurgada,
  marcarFalloDeEnvio,
  marcarNeedsRefresh,
  obtenerFalConversationId,
  persistirSnapshot,
  type VideoTurnRow,
} from "@/server/videos/repository"

import {
  debePersistir,
  esTerminal,
  normalizarAjustes,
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

/** USD → MXN con el FIX del día (respaldo: última tasa publicada). */
function costoMxn(costUsd: number): Promise<number | null> {
  return usdAMxn(costUsd)
}

/* ── Finalización: gasto + copia local de artefactos ─────────────────── */

interface CierreTurno {
  costUsd: number | null
  costMxn: number | null
  costSource: string | null
}

/**
 * Costo facturado del turno cuando el snapshot final NO trae `usage.cost`
 * (fal lo deja en null aunque haya generaciones reales: por eso el gasto
 * de los últimos 30 días se quedaba siempre en $0.00). fal expone el costo
 * facturado ACUMULADO por conversación (`generationSummary`), así que el
 * turno se lleva el delta contra lo ya registrado en sus hermanos. Si fal
 * aún está liquidando el precio se deja en null: el siguiente turno de la
 * conversación absorbe la diferencia y el total sigue cuadrando.
 */
async function costoFacturadoDelTurno(
  turno: Pick<VideoTurnRow, "id" | "userId" | "conversationId">
): Promise<number | null> {
  try {
    const conversacionFal = await obtenerFalConversationId(
      turno.userId,
      turno.conversationId
    )
    if (!conversacionFal) return null
    const { totalUsd, liquidando } =
      await resumenDeGeneraciones(conversacionFal)
    if (liquidando) {
      logEvent("videos.cost_settling", { turn_id: turno.id })
      return null
    }
    const previo = await costoDeConversacionExceptoTurno(
      turno.conversationId,
      turno.id
    )
    const delta = Math.round((totalUsd - previo) * 1e6) / 1e6
    return delta > 0 ? delta : null
  } catch (error) {
    logEvent("videos.cost_summary_failed", {
      turn_id: turno.id,
      code: error instanceof FalError ? error.code : "desconocido",
    })
    return null
  }
}

async function finalizarTurno(
  turno: Pick<VideoTurnRow, "id" | "userId" | "conversationId" | "inputText">,
  patch: SnapshotPatch,
  costMxn: number | null
): Promise<CierreTurno> {
  let costUsd = patch.cost_usd
  let costMxnFinal = costMxn
  let costSource: string | null = patch.cost_source
  if (costUsd === null) {
    // La contabilidad del costo NUNCA puede frenar el cierre del turno ni
    // la copia de artefactos: cualquier fallo se registra y se sigue.
    try {
      const facturado = await costoFacturadoDelTurno(turno)
      if (facturado !== null) {
        costUsd = facturado
        costSource = "fal_summary"
        costMxnFinal = await costoMxn(facturado)
        await actualizarCostoDeTurno(
          turno.id,
          facturado,
          costMxnFinal,
          costSource
        )
      }
    } catch (error) {
      costUsd = null
      costMxnFinal = null
      costSource = null
      logEvent("videos.cost_register_failed", {
        turn_id: turno.id,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
  if (costUsd !== null && costUsd > 0) {
    await createSystemVideoExpense({
      userId: turno.userId,
      sourceVideoTurnId: turno.id,
      description: `Videos · ${tituloDePrompt(turno.inputText) || "Adjunto"}`,
      notes: `turno ${turno.id}`,
      amount: costUsd,
      spentOn: mxDayKey(new Date()),
      exchangeRate: null,
      mxnEquivalent: costMxnFinal,
    }).catch((error: unknown) => {
      logEvent("videos.expense_failed", {
        turn_id: turno.id,
        error: error instanceof Error ? error.message : String(error),
      })
    })
  }
  await copiarArtefactosDeTurno(turno, patch.artifacts)
  return { costUsd, costMxn: costMxnFinal, costSource }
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
      const cierre = await finalizarTurno(turno, patch, costMxn)
      logEvent("videos.turn_settled", {
        turn_id: turno.id,
        status: patch.status,
        cost_usd: cierre.costUsd,
        cost_mxn: cierre.costMxn,
        cost_source: cierre.costSource,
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

type PeticionDeTurno = Parameters<typeof crearRespuesta>[0]

/**
 * Envía el turno a fal. Si fal rechaza los overrides de generación (422/400:
 * un modelo fijado por el Storyboard dejó de aceptar la tarea), reintenta UNA
 * vez sin overrides: el brief sigue nombrando los modelos y el turno no se
 * pierde. Sin ajustes no hay nada que retirar y el error sigue su curso.
 */
async function crearRespuestaConRespaldo(
  peticion: PeticionDeTurno
): Promise<AgentResponseView> {
  try {
    return await crearRespuesta(peticion)
  } catch (error) {
    const rechazoDeValidacion =
      error instanceof FalError &&
      (error.upstreamStatus === 422 || error.upstreamStatus === 400)
    if (!rechazoDeValidacion || !peticion.ajustes) throw error
    logEvent("videos.overrides_rejected", {
      turn_id: peticion.idempotencyKey,
      code: error.code,
    })
    return crearRespuesta({ ...peticion, ajustes: null })
  }
}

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

      // 1. La respuesta del usuario la entrega el TICK (`entregarRespuestas`),
      //    no este arranque: un turno que ya está siendo observado no vuelve
      //    a pasar por aquí y su respuesta se quedaría sin entregar.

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
        // Continuidad del hilo: se continúa con el fal conversation id
        // CANÓNICO de la conversación. La fila del turno nace con
        // fal_conversation_id NULL, así que sin esta lectura el request
        // saldría SIN `conversation` y fal abriría una conversación NUEVA
        // en cada turno (el agente olvida todo lo anterior).
        const conversacionFal =
          (await obtenerFalConversationId(
            turno.userId,
            turno.conversationId
          )) ?? turno.falConversationId
        // Ajustes del turno (formato y modelos fijados por el Storyboard);
        // un JSON viejo o corrupto se envía sin overrides, nunca roto.
        const ajustes = normalizarAjustes(turno.inputSettings?.ajustes)
        const aceptada = await crearRespuestaConRespaldo({
          conversacionFal,
          texto: turno.inputText,
          archivos,
          confirmarAntesDeGenerar: turno.confirmBeforeGenerating,
          ajustes,
          idempotencyKey: turno.id,
        })
        responseId = aceptada.id
        const primerPatch = resumirSnapshot(aceptada)
        await persistirSnapshot(turno, primerPatch, null)
        logEvent("videos.turn_accepted", {
          turn_id: turno.id,
          response_id: responseId,
          conversation: primerPatch.fal_conversation_id,
          conversation_requested: conversacionFal ?? null,
          continued: Boolean(conversacionFal),
        })
        if (
          conversacionFal &&
          primerPatch.fal_conversation_id !== conversacionFal
        ) {
          // fal no honró la conversación solicitada: `persistirSnapshot` ya
          // adoptó el id real, así que el próximo turno continúa desde ahí.
          logEvent("videos.conversation_mismatch", {
            turn_id: turno.id,
            requested: conversacionFal,
            actual: primerPatch.fal_conversation_id,
          })
        }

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
      const motivo =
        falError?.message ??
        (error instanceof Error ? error.message : String(error))
      await marcarFalloDeEnvio(
        turno.id,
        falError?.code ?? "agente_error",
        motivo
      )
      // El motivo viaja al log: sin él un fallo de envío solo se ve en la
      // fila (que el usuario puede borrar) y no se puede diagnosticar.
      logEvent("videos.turn_failed", {
        turn_id: turno.id,
        code: falError?.code ?? "agente_error",
        message: motivo.slice(0, 300),
      })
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
        // Primero las respuestas: el turno puede estar siendo observado y
        // no volvería a pasar por `runTurn`.
        await entregarRespuestas(tenantId)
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
