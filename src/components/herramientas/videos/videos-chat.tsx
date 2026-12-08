"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import {
  ArrowUpIcon,
  FilmIcon,
  HistoryIcon,
  MessageSquarePlusIcon,
  MicIcon,
  PlusIcon,
  RefreshCwIcon,
  SquareIcon,
  Trash2Icon,
} from "lucide-react"
import { toast } from "sonner"

import {
  MAX_VIDEO_AGENT_ATTACHMENT_BYTES,
  MAX_VIDEO_AGENT_ATTACHMENT_FILES,
  MAX_VIDEO_AGENT_ATTACHMENT_TOTAL_BYTES,
  VIDEO_AGENT_ATTACHMENT_TYPES,
} from "@/lib/attachments"
import {
  VIDEO_PROMPT_MAX,
  VIDEO_SONDEO_MS,
  type PendienteResumen,
} from "@/lib/videos"
import { formatBytes } from "@/hooks/use-file-upload"
import { useAttachmentUpload } from "@/hooks/use-attachment-upload"
import { useSpeechRecognition } from "@/hooks/use-speech-recognition"

import { Alert, AlertDescription, AlertTitle } from "@/components/reui/alert"
import { AttachmentChips } from "@/components/herramientas/attachment-chips"
import { Badge } from "@/components/reui/badge"
import { InfoHint } from "@/components/herramientas/videos/info-hint"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import {
  Card,
  CardContent,
  CardFooter,
} from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@/components/ui/input-group"
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { TurnoBurbuja } from "@/components/herramientas/videos/turno-burbuja"
import type { ConversacionUi, TurnoUi } from "@/server/videos/ui"
import type { SaldoEstado } from "@/server/videos/saldo"
import type { AgentAnswer } from "@fal-ai/client"

interface Usage {
  turnosUltimaHora: number
  limiteTurnos: number
  gasto30dUsd: number
  /** Suma de las conversiones congeladas por turno al TC FIX de su día. */
  gasto30dMxn: number | null
  presupuestoUsd: number
  /** Presupuesto en pesos al TC FIX actual; null sin tasa disponible. */
  presupuestoMxn: number | null
  exento: boolean
}

/** Saldo de la cuenta de fal (solo el propietario lo ve). */
interface SaldoUi {
  visible: boolean
  estado: SaldoEstado
  saldoUsd: number | null
  saldoMxn: number | null
  moneda: string | null
  username: string | null
  consultadoAt: string | null
}

/* Pesos al estilo de Imagenes (misma conversión al TC FIX del día). */
const mxnFormatter = new Intl.NumberFormat("es-MX", {
  style: "currency",
  currency: "MXN",
})

function mxn(value: number): string {
  return `${mxnFormatter.format(value)} MXN`
}

function usd(value: number): string {
  return `US$${value.toFixed(2)}`
}

const horaFormatter = new Intl.DateTimeFormat("es-MX", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "America/Mexico_City",
})

function horaCdmx(iso: string | null): string {
  if (!iso) return ""
  const fecha = new Date(iso)
  return Number.isNaN(fecha.getTime()) ? "" : horaFormatter.format(fecha)
}

/** Texto del saldo: cifra vigente o el motivo por el que no se puede leer. */
function saldoMensaje(saldo: SaldoUi): string {
  if (saldo.estado === "ok" && saldo.saldoUsd !== null) {
    const pesos =
      saldo.saldoMxn !== null ? ` (≈ ${mxn(saldo.saldoMxn)} al TC FIX de hoy)` : ""
    return `Créditos disponibles: ${usd(saldo.saldoUsd)}${pesos}.`
  }
  if (saldo.saldoUsd !== null) {
    return "No se pudo actualizar el saldo; se muestra el último leído."
  }
  if (saldo.estado === "sin_permiso") {
    return "No podemos leer el saldo: la clave de fal del servidor no tiene permiso de facturación. Agrega una clave con el preset BILLING (o READONLY) en la variable FAL_BILLING y recarga la aplicación."
  }
  if (saldo.estado === "no_configurado") {
    return "No hay clave de fal configurada para consultar el saldo (variable FAL_BILLING)."
  }
  return "No se pudo consultar el saldo en fal.ai."
}

/**
 * Sugerencias de arranque: la etiqueta corta es lo que se ve (el prompt
 * completo no cabe y truncarlo ensuciaba la pantalla); al tocar se llena el
 * compositor con el prompt íntegro para editarlo y enviarlo.
 */
const SUGERENCIAS = [
  {
    etiqueta: "Video de café",
    prompt:
      "Un video de 10 segundos con humo saliendo de una taza de café sobre madera, estilo cinematográfico.",
  },
  {
    etiqueta: "Paisaje con zoom",
    prompt:
      "Genera una imagen de un paisaje montañoso al amanecer y conviértela en video con un zoom lento.",
  },
  {
    etiqueta: "Audio de cafetería",
    prompt:
      "Un audio en español mexicano, entusiasta, promocionando una cafetería en CDMX.",
  },
]

const ERRORES_ENVIO: Record<string, string> = {
  turno_en_curso: "Ya tienes un turno en curso; espera o cancélalo.",
  limite_turnos:
    "Alcanzaste el límite de turnos por hora; intenta más tarde.",
  presupuesto_agotado:
    "Alcanzaste tu presupuesto de los últimos 30 días.",
  entrada_invalida: "Escribe un mensaje o adjunta un archivo válido.",
  adjunto_invalido: "Algún archivo adjunto no es válido.",
  agente_no_configurado:
    "El agente de videos no está configurado en el servidor.",
}

function esTurnoActivo(turno: TurnoUi): boolean {
  return ["queued", "running", "waiting_for_input"].includes(turno.status)
}

function joinDraft(base: string, spoken: string): string {
  const clean = spoken.trim()
  const previous = base.trim()
  const joined = clean ? (previous ? `${previous} ${clean}` : clean) : base
  return joined.length > VIDEO_PROMPT_MAX
    ? joined.slice(0, VIDEO_PROMPT_MAX)
    : joined
}

function dictationCopy(supported: boolean, listening: boolean) {
  if (!supported) {
    return {
      label: "Dictado por voz no disponible",
      tooltip: "El dictado por voz no está disponible aquí",
      error:
        "El dictado por voz no está disponible aquí. Usa Chrome, Edge o Safari en una conexión segura.",
      status: "",
    }
  }
  if (listening) {
    return {
      label: "Detener el dictado",
      tooltip: "Detener el dictado",
      error: "",
      status: "Escuchando…",
    }
  }
  return {
    label: "Dictar el mensaje",
    tooltip: "Dictar el mensaje con la voz",
    error: "",
    status: "",
  }
}

interface VideosChatProps {
  configurado: boolean
  /** Switch compartido con el Storyboard: pedir confirmación antes de generar. */
  confirmarAntes: boolean
  onConfirmarChange: (valor: boolean) => void
  /**
   * Conversación que otra pestaña acaba de crear (el Storyboard): al cambiar
   * `seq` se abre aquí. El id puede repetirse con seq distinto.
   */
  conversacionPedida: { id: string; seq: number } | null
  /** La galería se refresca cuando un turno termina (cambio de pestaña). */
  onTurnoTerminado: () => void
}

export function VideosChat({
  configurado,
  confirmarAntes,
  onConfirmarChange,
  conversacionPedida,
  onTurnoTerminado,
}: VideosChatProps) {
  const [cargando, setCargando] = useState(true)
  const [errorCarga, setErrorCarga] = useState(false)
  const [conversaciones, setConversaciones] = useState<ConversacionUi[]>([])
  const [usage, setUsage] = useState<Usage | null>(null)
  const [saldo, setSaldo] = useState<SaldoUi | null>(null)
  const [saldoCargando, setSaldoCargando] = useState(false)
  /** Primera respuesta (o primer fallo) del saldo: hasta entonces no se
   *  pinta la cifra vieja de gasto, que el propietario vería como $0.00. */
  const [saldoListo, setSaldoListo] = useState(false)
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [turnos, setTurnos] = useState<TurnoUi[]>([])
  const [draft, setDraft] = useState("")
  const [errorEnvio, setErrorEnvio] = useState<string | null>(null)
  const [historialAbierto, setHistorialAbierto] = useState(false)
  const [historialBorrar, setHistorialBorrar] = useState<string | null>(null)
  const [respuestaEnCurso, setRespuestaEnCurso] = useState<string | null>(null)
  const [ocupadoCancelacion, setOcupadoCancelacion] = useState(false)

  const seqRef = useRef(0)
  const saldoSeqRef = useRef(0)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const dictationBaseRef = useRef("")
  const dictationCancelledRef = useRef(false)
  const terminoRef = useRef(false)

  const turnoActivo = turnos.find(esTurnoActivo) ?? null

  /*
   * El compositor se deshabilita con un turno activo; excepción: la
   * espera venció (todas las preguntas pendientes expiraron) — el
   * compositor se habilita para continuar con un mensaje nuevo.
   */
  const pendientesActivo = turnoActivo
    ? (turnoActivo.pendingInputs as PendienteResumen[]).filter(
        (p) => p.status === "pending"
      )
    : []
  // Reloj del sondeo (estado, no render): la pureza del render prohíbe
  // Date.now() directo; el intervalo del turno activo lo actualiza.
  const [ahora, setAhora] = useState(0)
  const esperaVencida =
    turnoActivo?.status === "waiting_for_input" &&
    pendientesActivo.length > 0 &&
    ahora > 0 &&
    pendientesActivo.every(
      (p) => p.expires_at && new Date(p.expires_at).getTime() < ahora
    )
  const compositorBloqueado = turnoActivo !== null && !esperaVencida

  /* ── Adjuntos y dictado (mismo patrón del Asistente) ───────────────── */

  const {
    attachments: pendingAttachments,
    attachmentIds: pendingAttachmentIds,
    uploading: uploadingAttachments,
    failed: failedAttachments,
    totalBytes: attachmentsBytes,
    tooBig: attachmentsTooBig,
    error: attachmentsError,
    setError: setAttachmentsError,
    openFileDialog,
    getInputProps,
    remove: handleRemoveAttachment,
    detachAll: detachSentAttachments,
  } = useAttachmentUpload({
    accept: VIDEO_AGENT_ATTACHMENT_TYPES.join(","),
    maxFiles: MAX_VIDEO_AGENT_ATTACHMENT_FILES,
    maxSize: MAX_VIDEO_AGENT_ATTACHMENT_BYTES,
    maxTotalBytes: MAX_VIDEO_AGENT_ATTACHMENT_TOTAL_BYTES,
    onInvalidFile: () => {
      setAttachmentsError(
        `Solo se admiten imágenes (JPEG, PNG, WebP), video (MP4, MPEG) o audio WAV, de hasta ${formatBytes(MAX_VIDEO_AGENT_ATTACHMENT_BYTES)} y máximo ${MAX_VIDEO_AGENT_ATTACHMENT_FILES} por mensaje.`
      )
    },
    onUploadError: (message) => toast.error(message),
  })

  const readyAttachments = pendingAttachments.filter(
    (attachment) => attachment.status === "ready"
  )

  const {
    isSupported: dictationSupported,
    isListening: dictating,
    error: dictationError,
    start: startDictation,
    stop: stopDictation,
  } = useSpeechRecognition({
    lang: "es-MX",
    // Dictado: SIEMPRE se junta contra la base congelada al iniciar la
    // sesión (`dictationBaseRef.current`), jamás contra el borrador en
    // vivo. El reconocedor móvil entrega en cada evento la transcripción
    // COMPLETA provisional (crece con cada evento): juntarla contra el
    // borrador que ya contiene el provisional anterior replica la frase
    // («hola», «hola hola cómo», …). El borrador vivo nunca participa:
    // teclear mientras dicta cancela la sesión (onChange del textarea).
    onTranscript: (text) => {
      if (dictationCancelledRef.current || !text.trim()) return
      setDraft(joinDraft(dictationBaseRef.current, text))
    },
    onEnd: (text) => {
      const base = dictationBaseRef.current
      dictationBaseRef.current = ""
      if (dictationCancelledRef.current) {
        dictationCancelledRef.current = false
        return
      }
      if (text.trim()) {
        setDraft(joinDraft(base, text))
      }
      textareaRef.current?.focus()
    },
  })

  const dictation = dictationCopy(dictationSupported, dictating)

  const toggleDictation = useCallback(() => {
    if (dictating) {
      stopDictation()
      return
    }
    if (!dictationSupported) {
      toast.error(dictation.error)
      return
    }
    dictationBaseRef.current = draft
    startDictation()
  }, [
    dictating,
    dictation,
    dictationSupported,
    draft,
    startDictation,
    stopDictation,
  ])

  useEffect(() => {
    if (!dictationError) return
    toast.error(dictationError)
  }, [dictationError])

  function fitTextarea() {
    const el = textareaRef.current
    if (!el) return
    el.style.height = "auto"
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`
  }

  useEffect(fitTextarea, [draft])

  /* ── Carga y sondeo ────────────────────────────────────────────────── */

  /**
   * Saldo real de la cuenta de fal. Se relee al montar, al volver a la
   * pestaña, cada 30 s con un turno activo y —forzado— al terminar un
   * turno o con el botón «Actualizar»: así la cifra baja con cada
   * generación en vez de quedarse congelada.
   */
  const cargarSaldo = useCallback(async (forzar = false) => {
    const seq = ++saldoSeqRef.current
    if (forzar) setSaldoCargando(true)
    try {
      const response = await fetch(
        forzar ? "/api/videos/saldo?forzar=1" : "/api/videos/saldo",
        { cache: "no-store" }
      )
      const body = (await response.json()) as {
        ok: boolean
        data?: SaldoUi
        error?: { message?: string }
      }
      if (seq !== saldoSeqRef.current) return
      if (!response.ok || !body.ok || !body.data) {
        setSaldoListo(true)
        if (forzar) {
          toast.error(
            body.error?.message ?? "No se pudo actualizar el saldo."
          )
        }
        return
      }
      const nuevo = body.data
      setSaldoListo(true)
      setSaldo((prev) =>
        nuevo.estado === "ok" || !prev || prev.estado !== "ok"
          ? nuevo
          : // Falló la lectura: se conserva la última cifra buena.
            { ...prev, estado: nuevo.estado }
      )
    } catch {
      if (seq === saldoSeqRef.current) {
        setSaldoListo(true)
        if (forzar) toast.error("No se pudo actualizar el saldo.")
      }
    } finally {
      if (seq === saldoSeqRef.current && forzar) setSaldoCargando(false)
    }
  }, [])

  // Montaje y regreso a la pestaña: el saldo puede haber cambiado fuera.
  useEffect(() => {
    void (async () => {
      await cargarSaldo()
    })()
    const onVisible = () => {
      if (!document.hidden) void cargarSaldo()
    }
    document.addEventListener("visibilitychange", onVisible)
    return () => document.removeEventListener("visibilitychange", onVisible)
  }, [cargarSaldo])

  const cargarConversaciones = useCallback(async () => {
    const seq = ++seqRef.current
    try {
      const response = await fetch("/api/videos/conversations", {
        cache: "no-store",
      })
      const body = (await response.json()) as {
        ok: boolean
        data?: { conversaciones: ConversacionUi[]; usage: Usage }
        error?: { message?: string }
      }
      if (!response.ok || !body.ok || !body.data) {
        throw new Error(body.error?.message ?? "Error al cargar")
      }
      if (seq !== seqRef.current) return
      setConversaciones(body.data.conversaciones)
      setUsage(body.data.usage)
      return body.data
    } catch {
      if (seq === seqRef.current) throw new Error("carga_fallida")
      return null
    }
  }, [])

  const cargarConversacion = useCallback(
    async (id: string): Promise<TurnoUi[] | null> => {
      const seq = ++seqRef.current
      try {
        const response = await fetch(`/api/videos/conversations/${id}`, {
          cache: "no-store",
        })
        const body = (await response.json()) as {
          ok: boolean
          data?: { turnos: TurnoUi[] }
        }
        if (!response.ok || !body.ok || !body.data) return null
        if (seq !== seqRef.current) return null
        return body.data.turnos
      } catch {
        return null
      }
    },
    []
  )

  // Montaje: lista + la conversación más reciente abierta por defecto.
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const data = await cargarConversaciones()
        if (cancelled) return
        if (data && data.conversaciones.length > 0) {
          const turnos = await cargarConversacion(data.conversaciones[0].id)
          if (cancelled || !turnos) return
          setConversationId(data.conversaciones[0].id)
          setTurnos(turnos)
        }
        setCargando(false)
      } catch {
        if (!cancelled) {
          setErrorCarga(true)
          setCargando(false)
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [cargarConversaciones, cargarConversacion])

  // El Storyboard creó una conversación: se abre aquí (seq distinto = abrir
  // de nuevo, aunque sea la misma). La guarda de secuencia de
  // `cargarConversacion` descarta cualquier carga anterior en vuelo.
  const idPedido = conversacionPedida?.id
  const seqPedido = conversacionPedida?.seq ?? 0
  useEffect(() => {
    if (!idPedido || seqPedido === 0) return
    let cancelado = false
    void cargarConversacion(idPedido).then((cargados) => {
      if (cancelado || cargados === null) return
      setConversationId(idPedido)
      setTurnos(cargados)
      setErrorEnvio(null)
      setCargando(false)
      setErrorCarga(false)
      // La conversación nueva encabeza el historial.
      void cargarConversaciones().then((data) => {
        if (data) {
          setConversaciones(data.conversaciones)
          setUsage(data.usage)
        }
      })
    })
    return () => {
      cancelado = true
    }
  }, [idPedido, seqPedido, cargarConversacion, cargarConversaciones])

  // Sondeo cada 2 s SOLO con turno activo; refetch al volver a la pestaña.
  const turnoActivoId = turnoActivo?.id ?? null

  useEffect(() => {
    if (!turnoActivoId) return

    async function sondear() {
      if (!conversationId) return
      const turnos = await cargarConversacion(conversationId)
      if (!turnos) return
      setAhora(Date.now())
      setTurnos((actuales) => {
        // El turno local recién enviado puede no estar en el servidor aún.
        const ids = new Set(turnos.map((t) => t.id))
        const pendientesLocales = actuales.filter(
          (t) => t.status === "queued" && !ids.has(t.id)
        )
        const fusion = [...turnos, ...pendientesLocales]
        const huboTerminal =
          fusion.some((t) => !["queued", "running", "waiting_for_input"].includes(t.status)) &&
          actuales.some(esTurnoActivo) &&
          !fusion.some(esTurnoActivo)
        if (huboTerminal && !terminoRef.current) {
          terminoRef.current = true
          void cargarConversaciones().then((data) => {
            if (data) {
              setConversaciones(data.conversaciones)
              setUsage(data.usage)
            }
          })
          // El turno pudo generar medios: el saldo de fal ya cambió.
          void cargarSaldo(true)
          onTurnoTerminado()
        }
        if (fusion.some(esTurnoActivo)) terminoRef.current = false
        return fusion
      })
    }

    const timer = setInterval(() => void sondear(), VIDEO_SONDEO_MS)
    const saldoTimer = setInterval(() => void cargarSaldo(), 30_000)
    const onVisible = () => {
      if (!document.hidden) void sondear()
    }
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      clearInterval(timer)
      clearInterval(saldoTimer)
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [turnoActivoId, conversationId, cargarConversacion, cargarConversaciones, cargarSaldo, onTurnoTerminado])

  /* ── Acciones ──────────────────────────────────────────────────────── */

  async function enviar() {
    const texto = draft.trim()
    if (
      (!texto && readyAttachments.length === 0) ||
      compositorBloqueado ||
      dictating ||
      uploadingAttachments ||
      failedAttachments ||
      attachmentsTooBig ||
      !configurado
    ) {
      return
    }
    setErrorEnvio(null)
    setDraft("")
    const attachments = readyAttachments.map((attachment, index) => ({
      ...attachment,
      id: pendingAttachmentIds[index] ?? attachment.id,
    }))
    detachSentAttachments()

    // Id local del turno optimista (reloj leído en el handler del evento,
    // no en el render).
    const respuestaOptimistaId = `local-${Date.now()}`
    setTurnos((current) => [
      ...current,
      {
        id: respuestaOptimistaId,
        conversationId: conversationId ?? "",
        status: "queued",
        needsRefresh: false,
        inputText: texto,
        attachments: attachments.map((a) => ({
          id: a.id,
          fileName: a.fileName,
          mimeType: a.mimeType,
          sizeBytes: a.sizeBytes ?? 0,
        })),
        storyboard: null,
        confirmBeforeGenerating: confirmarAntes,
        outputText: "",
        activities: [],
        pendingInputs: [],
        answer: null,
        answeredAt: null,
        error: null,
        inputTokens: null,
        outputTokens: null,
        costUsd: null,
        costMxn: null,
        costSource: null,
        createdAt: new Date().toISOString(),
        finishedAt: null,
        artifacts: [],
      },
    ])

    try {
      const response = await fetch("/api/videos/turns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestId: crypto.randomUUID(),
          conversationId,
          text: texto,
          attachmentFileIds:
            attachments.length > 0
              ? attachments.map((a) => a.id)
              : undefined,
          confirmBeforeGenerating: confirmarAntes,
        }),
      })
      const body = (await response.json()) as {
        ok: boolean
        data?: { turno: TurnoUi; conversationId: string }
        error?: { code?: string; message?: string }
      }
      if (!response.ok || !body.ok || !body.data) {
        setTurnos((current) =>
          current.filter((t) => t.id !== respuestaOptimistaId)
        )
        setErrorEnvio(
          (body.error?.code && ERRORES_ENVIO[body.error.code]) ??
            body.error?.message ??
            "No se pudo enviar el mensaje."
        )
        return
      }
      const creado = body.data
      terminoRef.current = false
      setConversationId(creado.conversationId)
      setTurnos((current) => [
        ...current.filter((t) => t.id !== respuestaOptimistaId),
        creado.turno,
      ])
      void cargarConversaciones().then((data) => {
        if (data) {
          setConversaciones(data.conversaciones)
          setUsage(data.usage)
        }
      })
    } catch {
      setTurnos((current) =>
        current.filter((t) => t.id !== respuestaOptimistaId)
      )
      setErrorEnvio("No se pudo enviar el mensaje; revisa tu conexión.")
    }
  }

  const responder = useCallback(
    async (
      inputRequestId: string,
      answer: AgentAnswer
    ): Promise<string | null> => {
      if (!turnoActivo) return "No hay un turno esperando tu respuesta."
      setRespuestaEnCurso(inputRequestId)
      try {
        // «Respuesta en camino» (la fila guarda UNA respuesta y la anterior
        // sigue entregándose) NO es un error para el usuario: se espera y se
        // reintenta — con varios pendientes se aprueba una tras otra.
        const maxEsperas = 8
        for (let esperas = 0; ; esperas += 1) {
          const response = await fetch(
            `/api/videos/turns/${turnoActivo.id}/answer`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ inputRequestId, answer }),
            }
          )
          const body = (await response.json()) as {
            ok: boolean
            data?: { turno: TurnoUi }
            error?: { code?: string; message?: string }
          }
          if (response.ok && body.ok && body.data) {
            const actualizado = body.data
            setTurnos((current) =>
              current.map((t) =>
                t.id === actualizado.turno.id ? actualizado.turno : t
              )
            )
            return null
          }
          if (body.error?.code === "respuesta_en_camino" && esperas < maxEsperas) {
            await new Promise((resolve) => setTimeout(resolve, 1500))
            continue
          }
          // El motivo real del servidor (pendiente vencida…) es más útil
          // que un «intenta de nuevo» genérico.
          return (
            body.error?.message ??
            "No se pudo enviar la respuesta; intenta de nuevo."
          )
        }
      } catch {
        return "No se pudo enviar la respuesta; revisa tu conexión."
      } finally {
        setRespuestaEnCurso(null)
      }
    },
    [turnoActivo]
  )

  const cancelar = useCallback(async () => {
    if (!turnoActivo || ocupadoCancelacion) return
    setOcupadoCancelacion(true)
    try {
      const response = await fetch(`/api/videos/turns/${turnoActivo.id}/cancel`, {
        method: "POST",
      })
      const body = (await response.json()) as {
        ok: boolean
        data?: { turno: TurnoUi }
      }
      if (response.ok && body.ok && body.data) {
        const cancelado = body.data
        setTurnos((current) =>
          current.map((t) =>
            t.id === cancelado.turno.id ? cancelado.turno : t
          )
        )
        toast.success("Turno cancelado.")
      } else {
        toast.error("No se pudo cancelar el turno.")
      }
    } catch {
      toast.error("No se pudo cancelar el turno.")
    } finally {
      setOcupadoCancelacion(false)
    }
  }, [turnoActivo, ocupadoCancelacion])

  const refrescar = useCallback(async () => {
    if (!turnoActivo) return
    try {
      const response = await fetch(`/api/videos/turns/${turnoActivo.id}/refresh`, {
        method: "POST",
      })
      const body = (await response.json()) as {
        ok: boolean
        data?: { turno: TurnoUi }
      }
      if (response.ok && body.ok && body.data) {
        const refrescado = body.data
        setTurnos((current) =>
          current.map((t) =>
            t.id === refrescado.turno.id ? refrescado.turno : t
          )
        )
      }
    } catch {
      toast.error("No se pudo actualizar el turno.")
    }
  }, [turnoActivo])

  function nuevaConversacion() {
    if (turnoActivo) {
      toast.error("Hay un turno en curso; cancélalo antes de empezar otra conversación.")
      return
    }
    setConversationId(null)
    setTurnos([])
    setErrorEnvio(null)
    textareaRef.current?.focus()
  }

  async function abrirDeHistorial(id: string) {
    setHistorialAbierto(false)
    const turnos = await cargarConversacion(id)
    if (turnos === null) {
      toast.error("No se pudo abrir la conversación.")
      return
    }
    setConversationId(id)
    setTurnos(turnos)
    setErrorEnvio(null)
  }

  async function borrarDeHistorial(id: string) {
    const activa = id === conversationId && turnoActivo !== null
    if (activa) {
      toast.error("Hay un turno en curso en esta conversación.")
      return
    }
    try {
      const response = await fetch(`/api/videos/conversations/${id}`, {
        method: "DELETE",
      })
      const body = (await response.json()) as {
        ok: boolean
        error?: { code?: string }
      }
      if (!response.ok || !body.ok) {
        if (body.error?.code === "turno_en_curso") {
          toast.error("Hay un turno en curso; cancélalo primero.")
        } else {
          toast.error("No se pudo borrar la conversación.")
        }
        return
      }
      setHistorialBorrar(null)
      if (id === conversationId) {
        setConversationId(null)
        setTurnos([])
      }
      void cargarConversaciones().then((data) => {
        if (data) setConversaciones(data.conversaciones)
      })
      toast.success("Conversación borrada.")
    } catch {
      toast.error("No se pudo borrar la conversación.")
    }
  }

  const ultimoTurnoActivo = turnoActivo !== null
  /** «Nueva conversación» solo tiene sentido habiendo una que dejar atrás. */
  const hayConversacion = conversationId !== null || turnos.length > 0

  return (
    <Card className="mx-auto min-h-0 w-full max-w-4xl flex-1 gap-0 overflow-hidden py-0">
      {/* Barra superior: historial · nueva conversación · gasto */}
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2.5">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setHistorialAbierto(true)}
        >
          <HistoryIcon data-icon="inline-start" aria-hidden="true" className="size-4" />
          Historial
        </Button>
        {hayConversacion ? (
          <Button
            variant="outline"
            size="sm"
            onClick={nuevaConversacion}
            disabled={ultimoTurnoActivo}
            aria-label="Nueva conversación"
          >
            <MessageSquarePlusIcon data-icon="inline-start" aria-hidden="true" className="size-4" />
            <span className="hidden sm:inline">Nueva conversación</span>
          </Button>
        ) : null}
        {!saldoListo ? null : saldo?.visible ? (
          <div className="ms-auto flex items-center gap-1">
            <Badge variant="outline" className="tabular-nums">
              <span className="hidden sm:inline">Saldo fal.ai: </span>
              {saldo.saldoUsd !== null
                ? saldo.saldoMxn !== null
                  ? mxn(saldo.saldoMxn)
                  : usd(saldo.saldoUsd)
                : "no disponible"}
            </Badge>
            <InfoHint
              label="Sobre el saldo de la cuenta de fal.ai"
              titulo="Saldo de la cuenta de fal.ai"
            >
              <span className="block">{saldoMensaje(saldo)}</span>
              {saldo.username ? (
                <span className="block">Cuenta de fal: {saldo.username}</span>
              ) : null}
              {usage ? (
                <span className="block">
                  {`Gasto registrado en los últimos 30 días: ${usd(usage.gasto30dUsd)}${
                    usage.gasto30dMxn !== null
                      ? ` (≈ ${mxn(usage.gasto30dMxn)})`
                      : ""
                  }. Tu cuenta paga el servicio: no tiene presupuesto.`}
                </span>
              ) : null}
              {saldo.consultadoAt ? (
                <span className="block">
                  {`${
                    saldo.estado === "ok" ? "Actualizado" : "Última lectura"
                  }: ${horaCdmx(saldo.consultadoAt)}`}
                </span>
              ) : null}
              <span className="mt-1 block">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void cargarSaldo(true)}
                  disabled={saldoCargando}
                >
                  {saldoCargando ? (
                    <Spinner className="size-4" />
                  ) : (
                    <RefreshCwIcon
                      data-icon="inline-start"
                      aria-hidden="true"
                      className="size-4"
                    />
                  )}
                  Actualizar
                </Button>
              </span>
            </InfoHint>
          </div>
        ) : usage ? (
          <div className="ms-auto flex items-center gap-1">
            <Badge variant="outline" className="tabular-nums">
              <span className="hidden sm:inline">Gasto 30 días: </span>
              {usage.gasto30dMxn !== null || usage.gasto30dUsd === 0
                ? mxn(usage.gasto30dMxn ?? 0)
                : `US$${usage.gasto30dUsd.toFixed(4)}`}
            </Badge>
            <InfoHint
              label="Sobre el gasto de los últimos 30 días"
              titulo="Gasto de los últimos 30 días"
            >
              {usage.presupuestoMxn !== null
                ? `Gasto en fal.ai de los últimos 30 días (US$${usage.gasto30dUsd.toFixed(4)}); cada turno se convierte al TC FIX de su día. Presupuesto: US$${usage.presupuestoUsd} ≈ ${mxn(usage.presupuestoMxn)}. El costo de cada turno que genera medios queda en Finanzas (categoría «Videos»).`
                : `Gasto en fal.ai de los últimos 30 días (US$${usage.gasto30dUsd.toFixed(4)}), con un presupuesto de US$${usage.presupuestoUsd} por 30 días móviles; hoy no hay tipo de cambio para mostrarlo en pesos. El costo de cada turno que genera medios queda en Finanzas (categoría «Videos»).`}
            </InfoHint>
          </div>
        ) : null}
      </div>

      <CardContent className="min-h-0 flex-1 p-0">
        {!configurado ? (
          <div className="p-4">
            <Alert>
              <FilmIcon aria-hidden="true" />
              <AlertTitle>El agente de videos no está configurado</AlertTitle>
              <AlertDescription>
                Falta la clave del agente en el servidor. Contacta al
                administrador para habilitar el módulo.
              </AlertDescription>
            </Alert>
          </div>
        ) : cargando ? (
          <div className="flex flex-col gap-3 p-6">
            <Skeleton className="h-16 w-3/4 rounded-xl" />
            <Skeleton className="ms-auto h-10 w-1/2 rounded-xl" />
            <Skeleton className="h-16 w-2/3 rounded-xl" />
          </div>
        ) : errorCarga ? (
          <div className="flex flex-col items-center gap-2 p-8 text-center">
            <p className="text-muted-foreground text-sm">
              No pudimos cargar tus conversaciones.
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setErrorCarga(false)
                setCargando(true)
                void cargarConversaciones()
                  .then((data) => {
                    if (data) setConversaciones(data.conversaciones)
                    setCargando(false)
                  })
                  .catch(() => {
                    setErrorCarga(true)
                    setCargando(false)
                  })
              }}
            >
              Reintentar
            </Button>
          </div>
        ) : turnos.length === 0 ? (
          // El vacío puede no caber en pantallas bajas: se desplaza dentro
          // de su región en vez de solaparse con el compositor.
          <div className="h-full overflow-y-auto">
            <Empty className="min-h-full">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <FilmIcon aria-hidden="true" />
                </EmptyMedia>
                <div className="flex items-center justify-center gap-1.5">
                  <EmptyTitle>¿Qué video quieres crear?</EmptyTitle>
                  <InfoHint
                    label="Cómo funciona el agente de videos"
                    titulo="Cómo funciona"
                  >
                    Describe lo que imaginas: el agente elige los modelos,
                    genera los medios y te pregunta cuando necesite una
                    decisión. Lo que escribas y adjuntes viaja a fal.ai.
                  </InfoHint>
                </div>
              </EmptyHeader>
              <EmptyContent className="flex-row flex-wrap justify-center">
                {SUGERENCIAS.map((sugerencia) => (
                  <Button
                    key={sugerencia.etiqueta}
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setDraft(sugerencia.prompt)
                      textareaRef.current?.focus()
                    }}
                  >
                    {sugerencia.etiqueta}
                  </Button>
                ))}
              </EmptyContent>
            </Empty>
          </div>
        ) : (
          <MessageScrollerProvider autoScroll>
            <MessageScroller>
              <MessageScrollerViewport aria-label="Conversación con el agente de videos">
                <MessageScrollerContent
                  aria-busy={turnoActivo !== null}
                  className="gap-6 p-(--card-spacing)"
                >
                  {turnos.map((turno) => (
                    <MessageScrollerItem
                      key={turno.id}
                      messageId={turno.id}
                      scrollAnchor
                    >
                      <div className="flex flex-col gap-3">
                        <TurnoBurbuja
                          turno={turno}
                          onResponder={responder}
                          onCancelar={() => void cancelar()}
                          onRefrescar={() => void refrescar()}
                          ocupado={respuestaEnCurso !== null || ocupadoCancelacion}
                        />
                      </div>
                    </MessageScrollerItem>
                  ))}
                </MessageScrollerContent>
              </MessageScrollerViewport>
              <p role="status" aria-live="polite" className="sr-only">
                {turnoActivo
                  ? turnoActivo.status === "waiting_for_input"
                    ? "El agente espera tu respuesta"
                    : "El agente está trabajando"
                  : "Turno inactivo"}
              </p>
              <MessageScrollerButton
                variant="outline"
                className="rounded-full shadow-sm"
              />
            </MessageScroller>
          </MessageScrollerProvider>
        )}
      </CardContent>

      <CardFooter className="shrink-0 flex-col gap-2 border-t py-4">
        {errorEnvio ? (
          <div
            role="alert"
            className="text-destructive flex w-full items-center gap-2 text-xs"
          >
            <span>{errorEnvio}</span>
          </div>
        ) : null}
        <form
          className="w-full"
          onSubmit={(event) => {
            event.preventDefault()
            void enviar()
          }}
        >
          <div className="flex w-full flex-col gap-1.5">
            {pendingAttachments.length > 0 ? (
              <AttachmentChips
                attachments={pendingAttachments}
                onRemove={handleRemoveAttachment}
                disabled={uploadingAttachments}
              />
            ) : null}
            <InputGroup className="items-end bg-background">
              <InputGroupAddon
                align="inline-start"
                className="self-stretch bg-muted/50 pl-1 pr-1 has-[>button]:ml-0"
              >
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <InputGroupButton
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        onClick={openFileDialog}
                        disabled={compositorBloqueado}
                        aria-label="Adjuntar imagen, video o audio al mensaje"
                      />
                    }
                  >
                    <PlusIcon aria-hidden="true" className="size-5" />
                  </TooltipTrigger>
                  <TooltipContent>Adjuntar imagen, video o audio</TooltipContent>
                </Tooltip>
              </InputGroupAddon>
              <InputGroupTextarea
                ref={textareaRef}
                aria-label="Mensaje para el agente de videos"
                placeholder={
                  compositorBloqueado
                    ? "El agente está trabajando…"
                    : "Describe el video que quieres crear…"
                }
                rows={1}
                maxLength={VIDEO_PROMPT_MAX}
                disabled={compositorBloqueado}
                value={draft}
                onChange={(event) => {
                  if (dictating) {
                    dictationCancelledRef.current = true
                    stopDictation()
                    // Misma regla del Asistente y de Notas: al teclear, lo
                    // escrito manda. La base se vacía para que un evento
                    // tardío del reconocedor no vuelva a escribir.
                    dictationBaseRef.current = ""
                  }
                  setDraft(event.target.value)
                }}
                onKeyDown={(event) => {
                  // Enter envía (misma convención del Asistente); el detalle
                  // del atajo vive en el tooltip del botón de enviar.
                  if (
                    event.key === "Enter" &&
                    !event.shiftKey &&
                    !event.nativeEvent.isComposing
                  ) {
                    event.preventDefault()
                    event.currentTarget.form?.requestSubmit()
                  }
                }}
                className="placeholder:text-foreground/60"
              />
              <InputGroupAddon align="inline-end" className="self-end">
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <InputGroupButton
                        type="button"
                        size="icon-sm"
                        variant={dictating ? "destructive" : "ghost"}
                        onClick={toggleDictation}
                        aria-label={dictation.label}
                        aria-pressed={dictating}
                        aria-disabled={!dictationSupported}
                        disabled={compositorBloqueado}
                        className="size-9 aria-disabled:opacity-50 relative after:absolute after:content-[''] after:-inset-2"
                      />
                    }
                  >
                    <MicIcon aria-hidden="true" className="size-5" />
                  </TooltipTrigger>
                  <TooltipContent>{dictation.tooltip}</TooltipContent>
                </Tooltip>
                {turnoActivo && !esperaVencida ? (
                  <InputGroupButton
                    type="button"
                    size="icon-sm"
                    variant="outline"
                    onClick={() => void cancelar()}
                    disabled={ocupadoCancelacion}
                    className="size-9 relative after:absolute after:content-[''] after:-inset-2"
                    aria-label="Cancelar el turno en curso"
                  >
                    {ocupadoCancelacion ? (
                      <Spinner className="size-4" />
                    ) : (
                      <SquareIcon aria-hidden="true" className="size-5" />
                    )}
                  </InputGroupButton>
                ) : (
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <InputGroupButton
                          type="submit"
                          size="icon-sm"
                          variant="default"
                          aria-disabled={
                            (!draft.trim() && readyAttachments.length === 0) ||
                            compositorBloqueado
                          }
                          className="size-9 relative after:absolute after:content-[''] after:-inset-2"
                        />
                      }
                    >
                      <ArrowUpIcon aria-hidden="true" className="size-5" />
                      <span className="sr-only">Enviar</span>
                    </TooltipTrigger>
                    <TooltipContent>
                      Enter envía, Shift+Enter salto de línea
                    </TooltipContent>
                  </Tooltip>
                )}
              </InputGroupAddon>
            </InputGroup>
            <div className="flex items-center justify-between gap-2 px-1">
              <Label
                htmlFor="videos-confirmar"
                className="text-muted-foreground text-xs font-normal"
              >
                Pedir confirmación antes de generar
              </Label>
              <Switch
                id="videos-confirmar"
                size="sm"
                checked={confirmarAntes}
                onCheckedChange={(checked) => onConfirmarChange(checked === true)}
              />
            </div>
            {dictating ? (
              <p
                role="status"
                className="text-muted-foreground flex items-center gap-2 text-xs"
              >
                <span
                  aria-hidden="true"
                  className="bg-destructive size-1.5 shrink-0 animate-pulse rounded-full motion-reduce:animate-none"
                />
                {dictation.status}
              </p>
            ) : null}
            <input
              {...getInputProps()}
              className="sr-only"
              aria-hidden="true"
              tabIndex={-1}
            />
            {attachmentsError ? (
              <p role="alert" className="text-destructive text-xs">
                {attachmentsError}
              </p>
            ) : null}
            {attachmentsTooBig ? (
              <p role="alert" className="text-destructive text-xs">
                Los archivos adjuntos suman {formatBytes(attachmentsBytes)}; el
                máximo por mensaje es{" "}
                {formatBytes(MAX_VIDEO_AGENT_ATTACHMENT_TOTAL_BYTES)}.
              </p>
            ) : null}
            {failedAttachments ? (
              <p role="alert" className="text-destructive text-xs">
                Hay un archivo adjunto que no se pudo subir. Quítalo para
                continuar.
              </p>
            ) : null}
          </div>
        </form>
      </CardFooter>

      {/* Historial de conversaciones */}
      <Dialog
        open={historialAbierto}
        onOpenChange={(open) => {
          setHistorialAbierto(open)
          if (!open) setHistorialBorrar(null)
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Historial</DialogTitle>
            <DialogDescription>
              {conversaciones.length}{" "}
              {conversaciones.length === 1 ? "conversación" : "conversaciones"}
            </DialogDescription>
          </DialogHeader>
          {conversaciones.length === 0 ? (
            <p className="text-muted-foreground py-4 text-center text-sm">
              Aún no tienes conversaciones.
            </p>
          ) : (
            <ul className="flex max-h-[50vh] flex-col gap-1 overflow-y-auto">
              {conversaciones.map((conversacion) => (
                <li key={conversacion.id} className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void abrirDeHistorial(conversacion.id)}
                    className="hover:bg-muted/50 flex min-w-0 flex-1 flex-col gap-0.5 rounded-lg px-3 py-2 text-start transition-colors"
                  >
                    <span className="truncate text-sm font-medium">
                      {conversacion.title || "Sin título"}
                    </span>
                    <span className="text-muted-foreground text-xs">
                      {new Date(conversacion.updatedAt).toLocaleString("es", {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </span>
                  </button>
                  {conversacion.turnoActivo ? (
                    <Badge variant="warning-light" size="sm">
                      En curso
                    </Badge>
                  ) : null}
                  {historialBorrar === conversacion.id ? (
                    <span className="flex items-center gap-1">
                      <Button
                        size="sm"
                        variant="destructive"
                        onClick={() => void borrarDeHistorial(conversacion.id)}
                      >
                        Borrar
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setHistorialBorrar(null)}
                      >
                        No
                      </Button>
                    </span>
                  ) : (
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            aria-label={`Borrar la conversación «${conversacion.title || "Sin título"}»`}
                            onClick={() => setHistorialBorrar(conversacion.id)}
                            className="relative after:absolute after:content-[''] after:-inset-2"
                          />
                        }
                      >
                        <Trash2Icon
                          aria-hidden="true"
                          className="text-muted-foreground size-4"
                        />
                      </TooltipTrigger>
                      <TooltipContent>Borrar conversación</TooltipContent>
                    </Tooltip>
                  )}
                </li>
              ))}
            </ul>
          )}
        </DialogContent>
      </Dialog>
    </Card>
  )
}
