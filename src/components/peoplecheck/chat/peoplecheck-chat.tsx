"use client"

import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react"
import { Dialog } from "@base-ui/react/dialog"
import {
  ArrowUpIcon,
  Loader2Icon,
  MessageCircleIcon,
  MicIcon,
  RotateCcwIcon,
  SquareIcon,
  XIcon,
} from "lucide-react"

import { TextoChat } from "./texto-chat"
import { useVozCeleste, type TurnoVoz } from "./voz-client"

/**
 * Asistente de PeopleCheck (mobile first): burbuja flotante en todas las
 * páginas del sitio y bottom sheet (pantalla completa en escritorio) con
 * conversación contra /api/peoplecheck/chat. La conversación es efímera (sin
 * almacenamiento), no pide datos personales y muestra la fecha de verificación
 * del contenido del sitio en cada respuesta.
 */

const BIENVENIDA =
  "Hola. Soy Celeste, asistente automática de PeopleCheck. Te explico cómo funciona, qué incluye cada plan, los precios vigentes y lo que dicen las guías sobre LFT, nómina y operación. ¿Qué quieres saber?"

const SUGERENCIAS = [
  "¿Cuánto cuesta para 15 empleados?",
  "¿Lite o Pro para mi negocio?",
  "¿Qué exige la LFT 2027?",
  "¿Cómo registra mi equipo?",
] as const

const ERROR_GENERICO =
  "No pude obtener respuesta en este momento. Revisa tu conexión e inténtalo de nuevo."

interface Mensaje {
  id: number
  role: "user" | "assistant"
  content: string
  origen?: "voz"
  preguntaDetalle?: string
  preguntaId?: number
  /** true si el usuario interrumpió a Celeste antes de que terminara. */
  interrumpido?: boolean
}

interface HistorialApi {
  role: "user" | "assistant"
  content: string
}

/** Historial para la API: fusiona mensajes consecutivos del mismo rol. */
function mensajesParaApi(mensajes: Mensaje[]): HistorialApi[] {
  const salida: HistorialApi[] = []
  for (const m of mensajes) {
    const ultimo = salida[salida.length - 1]
    if (ultimo && ultimo.role === m.role) {
      ultimo.content = `${ultimo.content}\n\n${m.content}`
    } else {
      salida.push({ role: m.role, content: m.content })
    }
  }
  return salida.slice(-12)
}

function BurbujaUsuario({ texto }: { texto: string }) {
  return (
    <div data-chat-message="user"
      className="ml-auto max-w-[88%] rounded-2xl rounded-br-md bg-[#4DB8E6] px-3.5 py-2.5 text-[15px] font-medium leading-relaxed text-[#13222C]">
      <p className="whitespace-pre-wrap break-words">{texto}</p>
    </div>
  )
}

function BurbujaAsistente({
  texto,
  voz,
  interrumpido,
  onVerDetalle,
  verDetalleDeshabilitado,
}: {
  texto: string
  voz?: boolean
  interrumpido?: boolean
  onVerDetalle?: () => void
  verDetalleDeshabilitado?: boolean
}) {
  return (
    <div
      data-chat-message="assistant"
      data-chat-voice-delegated={voz ? "true" : undefined}
      data-chat-voice-interrumpida={interrumpido ? "true" : undefined}
      className="mr-auto max-w-[93%] rounded-2xl rounded-bl-md border border-slate-200 bg-white px-3.5 py-2.5 text-[15px] leading-relaxed text-[#13222C] shadow-sm"
    >
      <TextoChat texto={texto} />
      {interrumpido ? (
        <p className="mt-1.5 text-xs font-medium text-slate-500">
          Interrumpida por ti antes de terminar.
        </p>
      ) : null}
      {onVerDetalle ? (
        <button
          type="button"
          data-chat-ver-detalle
          onClick={onVerDetalle}
          disabled={verDetalleDeshabilitado}
          className="mt-2 inline-flex min-h-11 items-center rounded-full border border-[#4DB8E6]/60 bg-[#4DB8E6]/10 px-3.5 text-sm font-bold text-[#0C77AC] transition-colors hover:bg-[#4DB8E6]/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0C77AC] disabled:opacity-40"
        >
          Ver detalle
        </button>
      ) : null}
    </div>
  )
}

function textoEstadoVoz(estado: string): string {
  switch (estado) {
    case "conectando":
      return "Conectando con Celeste…"
    case "escuchando":
      return "Escuchando… habla con confianza"
    case "hablando":
      return "Celeste está hablando…"
    case "detenido":
      return "Voz detenida"
    case "error":
      return "Voz con error"
    default:
      return "Voz lista"
  }
}

function IndicadorEscribiendo() {
  return (
    <div
      className="mr-auto inline-flex items-center gap-1.5 rounded-2xl rounded-bl-md border border-slate-200 bg-white px-3.5 py-3 shadow-sm"
      data-chat-typing
      role="status"
      aria-label="Celeste está escribiendo"
    >
      <span className="size-1.5 animate-bounce rounded-full bg-[#0C77AC] [animation-delay:-0.3s] motion-reduce:animate-none" />
      <span className="size-1.5 animate-bounce rounded-full bg-[#0C77AC] [animation-delay:-0.15s] motion-reduce:animate-none" />
      <span className="size-1.5 animate-bounce rounded-full bg-[#0C77AC] motion-reduce:animate-none" />
    </div>
  )
}

export function PeopleCheckChat({ fontFamily }: { fontFamily?: string }) {
  const [abierto, setAbierto] = useState(false)
  const [mensajes, setMensajes] = useState<Mensaje[]>([])
  const [entrada, setEntrada] = useState("")
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [actualizadoEn, setActualizadoEn] = useState<string | null>(null)

  const scrollRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const idRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)

  const {
    disponible: vozDisponible,
    activa: vozActiva,
    estado: vozEstado,
    transcripcion: vozTranscripcion,
    respuestaVoz,
    errorVoz,
    avisoVoz,
    audioBloqueado: vozAudioBloqueado,
    limiteAlcanzado: vozLimiteAlcanzado,
    limiteIntervenciones: vozLimiteIntervenciones,
    whatsappUrl: vozWhatsappUrl,
    iniciar: iniciarVoz,
    detener: detenerVoz,
    reanudarAudio: reanudarAudioVoz,
    limpiarAvisos: limpiarAvisosVoz,
  } = useVozCeleste({ onTurno: alRecibirTurnoVoz })

  useEffect(() => {
    if (!abierto) return
    const el = scrollRef.current
    if (!el) return
    const frame = requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight
    })
    return () => cancelAnimationFrame(frame)
  }, [
    abierto,
    mensajes,
    cargando,
    error,
    vozTranscripcion,
    respuestaVoz,
    errorVoz,
    avisoVoz,
  ])

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = "auto"
    el.style.height = `${Math.min(el.scrollHeight, 112)}px`
  }, [entrada])

  useEffect(() => {
    return () => abortRef.current?.abort()
  }, [])

  async function solicitar(historial: Mensaje[]) {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setCargando(true)
    setError(null)
    try {
      const respuesta = await fetch("/api/peoplecheck/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: mensajesParaApi(historial) }),
        signal: controller.signal,
      })
      const json = (await respuesta.json().catch(() => null)) as
        | {
            ok?: boolean
            data?: { reply?: unknown; actualizadoEn?: unknown }
            error?: { message?: unknown }
          }
        | null
      if (controller.signal.aborted) return
      if (!respuesta.ok || !json?.ok) {
        const mensaje =
          typeof json?.error?.message === "string" && json.error.message.trim()
            ? json.error.message
            : ERROR_GENERICO
        setError(mensaje)
        return
      }
      const reply =
        typeof json.data?.reply === "string" && json.data.reply.trim()
          ? json.data.reply.trim()
          : ERROR_GENERICO
      if (typeof json.data?.actualizadoEn === "string") {
        setActualizadoEn(json.data.actualizadoEn)
      }
      setMensajes((previo) => [
        ...previo,
        { id: ++idRef.current, role: "assistant", content: reply },
      ])
    } catch {
      if (controller.signal.aborted) return
      setError(ERROR_GENERICO)
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null
        setCargando(false)
      }
    }
  }

  function alRecibirTurnoVoz(turno: TurnoVoz) {
    const texto = turno.texto.trim()
    if (!texto) return
    const pregunta = turno.pregunta.trim() || "Pregunta por voz"
    const idPregunta = ++idRef.current
    const idRespuesta = ++idRef.current
    setMensajes((previo) => [
      ...previo,
      { id: idPregunta, role: "user", content: pregunta },
      {
        id: idRespuesta,
        role: "assistant",
        content: texto,
        origen: "voz",
        preguntaDetalle: pregunta,
        preguntaId: idPregunta,
        interrumpido: turno.interrumpido === true ? true : undefined,
      },
    ])
    setError(null)
  }

  function verDetalle(mensaje: Mensaje) {
    if (cargando || !mensaje.preguntaId) return
    const indice = mensajes.findIndex(
      (item) => item.id === mensaje.preguntaId
    )
    if (indice < 0) return
    void solicitar(mensajes.slice(0, indice + 1))
  }

  function enviarTexto(textoForzado?: string) {
    const contenido = (textoForzado ?? entrada).trim()
    if (!contenido || cargando) return
    if (vozActiva) detenerVoz()
    const nuevo: Mensaje = {
      id: ++idRef.current,
      role: "user",
      content: contenido,
    }
    const siguiente = [...mensajes, nuevo]
    setMensajes(siguiente)
    setEntrada("")
    setError(null)
    void solicitar(siguiente)
  }

  function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    enviarTexto()
  }

  function reintentar() {
    if (cargando) return
    void solicitar(mensajes)
  }

  function reiniciar() {
    detenerVoz()
    limpiarAvisosVoz()
    abortRef.current?.abort()
    abortRef.current = null
    setCargando(false)
    setMensajes([])
    setError(null)
    setEntrada("")
  }

  function cambiarAbierto(abiertoNuevo: boolean) {
    setAbierto(abiertoNuevo)
    if (!abiertoNuevo) detenerVoz()
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      e.key === "Enter" &&
      !e.shiftKey &&
      !e.nativeEvent.isComposing
    ) {
      e.preventDefault()
      if (!cargando) enviarTexto()
    }
  }

  return (
    <Dialog.Root open={abierto} onOpenChange={cambiarAbierto}>
      <Dialog.Trigger
        aria-label="Abrir chat con Celeste, asistente automática de PeopleCheck"
        data-peoplecheck-chat-trigger
        className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-4 z-40 inline-flex h-14 items-center justify-center gap-2 rounded-full bg-[#13222C] px-4 text-[#4DB8E6] shadow-[0_18px_40px_-12px_rgba(19,34,44,0.65)] ring-1 ring-white/10 transition-colors hover:bg-[#0B141A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0C77AC] sm:px-5"
      >
        <MessageCircleIcon aria-hidden="true" className="size-6 shrink-0" />
        <span
          aria-hidden="true"
          className="hidden text-sm font-bold text-white sm:inline"
        >
          Celeste
        </span>
      </Dialog.Trigger>

      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-[80] bg-[#13222C]/45 backdrop-blur-[2px] transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none" />
        <Dialog.Popup
          data-peoplecheck-chat-panel
          lang="es"
          aria-modal="true"
          style={fontFamily ? { fontFamily } : undefined}
          initialFocus={(tipo) => (tipo === "touch" ? null : textareaRef.current)}
          className="fixed bottom-0 left-0 right-0 z-[90] flex h-[88dvh] max-h-[760px] w-full flex-col overflow-hidden rounded-t-3xl bg-white text-[#13222C] antialiased shadow-[0_30px_80px_-20px_rgba(8,34,47,0.55)] outline-none ring-1 ring-[#13222C]/10 transition-[opacity,transform] duration-200 ease-out data-ending-style:translate-y-6 data-ending-style:opacity-0 data-starting-style:translate-y-6 data-starting-style:opacity-0 motion-reduce:transition-none motion-reduce:data-ending-style:translate-y-0 motion-reduce:data-starting-style:translate-y-0 sm:bottom-4 sm:left-auto sm:right-4 sm:h-[min(78dvh,680px)] sm:max-h-[680px] sm:w-[400px] sm:rounded-3xl"
        >
            <div className="flex shrink-0 items-center gap-2.5 border-b border-slate-200 bg-white px-3 py-2.5 sm:px-4">
              <span
                aria-hidden="true"
                className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#4DB8E6]/15 text-[#0C77AC]"
              >
                <MessageCircleIcon className="size-5" />
              </span>
              <div className="min-w-0 flex-1">
                <Dialog.Title className="truncate text-base font-extrabold leading-tight text-[#13222C]">
                  Celeste
                </Dialog.Title>
                <Dialog.Description className="truncate text-xs font-medium text-slate-500 sm:text-sm">
                  Asistente automática de PeopleCheck
                </Dialog.Description>
              </div>
              {mensajes.length > 0 ? (
                <button
                  type="button"
                  data-chat-reset
                  onClick={reiniciar}
                  disabled={cargando}
                  aria-label="Nueva conversación"
                  title="Nueva conversación"
                  className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-slate-500 transition-colors hover:bg-slate-100 hover:text-[#13222C] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0C77AC] disabled:opacity-40"
                >
                  <RotateCcwIcon aria-hidden="true" className="size-5" />
                </button>
              ) : null}
              <Dialog.Close
                data-chat-close
                aria-label="Cerrar asistente"
                className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-slate-500 transition-colors hover:bg-slate-100 hover:text-[#13222C] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0C77AC]"
              >
                <XIcon aria-hidden="true" className="size-5" />
              </Dialog.Close>
            </div>

            <div
              ref={scrollRef}
              role="log"
              aria-live="polite"
              data-chat-scroll
              aria-label="Conversación con Celeste"
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-[#F8FAFC] px-4 py-4"
            >
              <div className="flex flex-col gap-3">
                <BurbujaAsistente texto={BIENVENIDA} />

                {mensajes.length === 0 && !cargando ? (
                  <div
                    className="flex flex-wrap gap-2 pt-1"
                    aria-label="Preguntas sugeridas"
                  >
                    {SUGERENCIAS.map((sugerencia) => (
                      <button
                        key={sugerencia}
                        type="button"
                        data-chat-suggestion
                        onClick={() => enviarTexto(sugerencia)}
                        className="inline-flex min-h-11 items-center rounded-full border border-slate-300 bg-white px-3 py-1.5 text-left text-sm font-semibold text-[#13222C] transition-colors hover:border-[#4DB8E6] hover:bg-[#4DB8E6]/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0C77AC]"
                      >
                        {sugerencia}
                      </button>
                    ))}
                  </div>
                ) : null}

                {mensajes.map((mensaje) =>
                  mensaje.role === "user" ? (
                    <BurbujaUsuario key={mensaje.id} texto={mensaje.content} />
                  ) : (
                    <BurbujaAsistente
                      key={mensaje.id}
                      texto={mensaje.content}
                      voz={mensaje.origen === "voz"}
                      interrumpido={mensaje.interrumpido}
                      onVerDetalle={
                        mensaje.origen === "voz"
                          ? () => verDetalle(mensaje)
                          : undefined
                      }
                      verDetalleDeshabilitado={cargando}
                    />
                  )
                )}

                {vozLimiteAlcanzado ? (
                  <div
                    data-chat-limite
                    role="status"
                    className="mr-auto max-w-[93%] rounded-2xl rounded-bl-md border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-sm leading-relaxed text-amber-900"
                  >
                    <p>
                      Alcanzaste el límite de respuestas por voz de hoy
                      {typeof vozLimiteIntervenciones === "number"
                        ? ` (${vozLimiteIntervenciones})`
                        : ""}
                      . Celeste sigue disponible aquí por texto, o puedes
                      continuar con un asesor por WhatsApp.
                    </p>
                    {vozWhatsappUrl ? (
                      <a
                        href={vozWhatsappUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        data-chat-whatsapp
                        className="mt-2 inline-flex min-h-11 items-center rounded-full bg-[#13222C] px-4 text-sm font-bold text-white transition-colors hover:bg-[#0B141A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0C77AC]"
                      >
                        Continuar por WhatsApp
                      </a>
                    ) : null}
                  </div>
                ) : null}

                {vozTranscripcion.trim() ? (
                  <div
                    data-chat-voice-transcript
                    className="ml-auto max-w-[88%] rounded-2xl rounded-br-md border border-dashed border-[#4DB8E6] bg-[#4DB8E6]/10 px-3.5 py-2.5 text-[15px] font-medium leading-relaxed text-[#13222C]"
                  >
                    <p className="whitespace-pre-wrap break-words">
                      {vozTranscripcion}
                    </p>
                  </div>
                ) : null}

                {respuestaVoz.trim() ? (
                  <div
                    data-chat-voice-respuesta
                    className="mr-auto max-w-[93%] rounded-2xl rounded-bl-md border border-[#4DB8E6]/50 bg-white px-3.5 py-2.5 text-[15px] leading-relaxed text-[#13222C] shadow-sm"
                  >
                    <p className="whitespace-pre-wrap break-words">
                      {respuestaVoz}
                    </p>
                  </div>
                ) : null}

                {cargando ? <IndicadorEscribiendo /> : null}

                {error ? (
                  <div
                    data-chat-error
                    role="alert"
                    className="mr-auto max-w-[93%] rounded-2xl rounded-bl-md border border-[#FCA5A5] bg-[#FEF2F2] px-3.5 py-2.5 text-sm leading-relaxed text-[#991B1B]"
                  >
                    <p>{error}</p>
                    <button
                      type="button"
                      onClick={reintentar}
                      disabled={cargando}
                      className="mt-2 inline-flex min-h-11 items-center rounded-full border border-[#991B1B]/30 bg-white px-4 text-sm font-bold text-[#991B1B] transition-colors hover:bg-[#FEE2E2] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#991B1B] disabled:opacity-40"
                    >
                      Reintentar
                    </button>
                  </div>
                ) : null}
              </div>
            </div>

            <div className="shrink-0 border-t border-slate-200 bg-white px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2.5 sm:px-4">
              {vozActiva ||
              errorVoz ||
              avisoVoz ? (
                <div className="mb-2 flex flex-col gap-1.5">
                  {vozActiva ? (
                    <div
                      data-chat-voice-status
                      data-voz-estado={vozEstado}
                      role="status"
                      aria-live="polite"
                      className="flex items-center gap-2 text-xs font-semibold text-[#0C77AC]"
                    >
                      <span
                        aria-hidden="true"
                        className={`size-2 shrink-0 rounded-full bg-[#4DB8E6] ${
                          vozEstado === "hablando"
                            ? "animate-pulse motion-reduce:animate-none"
                            : ""
                        }`}
                      />
                      {textoEstadoVoz(vozEstado)}
                    </div>
                  ) : null}
                  {vozActiva && vozAudioBloqueado ? (
                    <button
                      type="button"
                      data-chat-voice-unmute
                      onClick={reanudarAudioVoz}
                      className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-[#4DB8E6] bg-[#E6F6FC] px-3 text-sm font-semibold text-[#0C77AC] transition-colors hover:bg-[#d7f0fa]"
                    >
                      Toca aquí para activar el sonido
                    </button>
                  ) : null}
                  {errorVoz ? (
                    <div
                      data-chat-voice-error
                      role="alert"
                      className="rounded-xl border border-[#FCA5A5] bg-[#FEF2F2] px-3 py-2 text-xs leading-snug text-[#991B1B]"
                    >
                      {errorVoz}
                    </div>
                  ) : null}
                  {avisoVoz && !errorVoz ? (
                    <div
                      data-chat-voice-aviso
                      role="status"
                      className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs leading-snug text-slate-600"
                    >
                      {avisoVoz}
                    </div>
                  ) : null}
                </div>
              ) : null}
              <form
                onSubmit={enviar}
                className="flex items-end gap-2"
                aria-label="Enviar pregunta"
              >
                <label htmlFor="peoplecheck-chat-input" className="sr-only">
                  Tu pregunta para Celeste
                </label>
                <textarea
                  ref={textareaRef}
                  id="peoplecheck-chat-input"
                  data-chat-input
                  rows={1}
                  maxLength={1200}
                  value={entrada}
                  onChange={(e) => setEntrada(e.target.value)}
                  onKeyDown={onKeyDown}
                  placeholder="Escribe tu pregunta…"
                  enterKeyHint="send"
                  autoComplete="off"
                  className="max-h-28 min-h-11 w-full min-w-0 flex-1 resize-none overflow-y-auto rounded-2xl border border-slate-300 bg-[#F8FAFC] px-3.5 py-2.5 text-base leading-snug text-[#13222C] placeholder:text-slate-500 focus:border-[#4DB8E6] focus:outline-none focus:ring-2 focus:ring-[#4DB8E6]/40"
                />
                {vozDisponible ? (
                  <button
                    type="button"
                    data-chat-mic
                    data-voz-estado={vozEstado}
                    aria-pressed={vozActiva}
                    aria-disabled={vozLimiteAlcanzado || undefined}
                    disabled={vozLimiteAlcanzado}
                    title={
                      vozLimiteAlcanzado
                        ? "Alcanzaste el límite de voz por hoy; sigue disponible el chat por texto."
                        : vozActiva
                          ? "Detener voz de Celeste"
                          : "Hablar con Celeste"
                    }
                    aria-label={
                      vozLimiteAlcanzado
                        ? "Límite de voz diario alcanzado"
                        : vozActiva
                          ? "Detener voz de Celeste"
                          : "Hablar con Celeste"
                    }
                    onClick={() => {
                      if (vozLimiteAlcanzado) return
                      if (vozActiva) detenerVoz()
                      else void iniciarVoz()
                    }}
                    className={`inline-flex size-11 shrink-0 items-center justify-center rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0C77AC] ${
                      vozLimiteAlcanzado
                        ? "cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400"
                        : vozActiva
                          ? "border-[#13222C] bg-[#13222C] text-[#4DB8E6] hover:bg-[#0B141A]"
                          : "border-slate-300 bg-white text-[#13222C] hover:border-[#4DB8E6] hover:bg-[#4DB8E6]/10"
                    }`}
                  >
                    {vozActiva ? (
                      vozEstado === "conectando" ? (
                        <Loader2Icon
                          aria-hidden="true"
                          className="size-5 animate-spin motion-reduce:animate-none"
                        />
                      ) : (
                        <SquareIcon aria-hidden="true" className="size-4 fill-current" />
                      )
                    ) : (
                      <MicIcon aria-hidden="true" className="size-5" />
                    )}
                  </button>
                ) : null}
                <button
                  type="submit"
                  disabled={cargando || !entrada.trim()}
                  data-chat-send
                  aria-label="Enviar pregunta"
                  className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-[#13222C] text-[#4DB8E6] transition-colors hover:bg-[#0B141A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0C77AC] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {cargando ? (
                    <Loader2Icon
                      aria-hidden="true"
                      className="size-5 animate-spin motion-reduce:animate-none"
                    />
                  ) : (
                    <ArrowUpIcon aria-hidden="true" className="size-5" />
                  )}
                </button>
              </form>
              <p className="mt-1.5 text-center text-xs leading-snug text-slate-500">
                {actualizadoEn
                  ? `Información del sitio verificada el ${actualizadoEn}. `
                  : "Información vigente de peoplecheck.app. "}
                No es asesoría legal ni contable personalizada.
              </p>
            </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
