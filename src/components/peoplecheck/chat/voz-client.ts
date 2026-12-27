"use client"

import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react"

export type EstadoVoz =
  | "inactivo"
  | "conectando"
  | "escuchando"
  | "hablando"
  | "detenido"
  | "error"

export interface TurnoVoz {
  id: string
  pregunta: string
  texto: string
  /** true si el usuario interrumpió a Celeste antes de que terminara. */
  interrumpido?: boolean
}

interface ConfigVoz {
  enabled: boolean
  requiereToken: boolean
}

interface SesionVozLocal {
  ws: WebSocket
  stream: MediaStream | null
  audioCtx: AudioContext | null
  sourceNode?: MediaStreamAudioSourceNode
  workletNode?: AudioWorkletNode
  scriptNode?: ScriptProcessorNode
  gainNode?: GainNode
  workletUrl?: string
  fuentes: Set<AudioBufferSourceNode>
  nextPlayTime: number
  /** Cola de audio pendiente de programar en el grafo (lookahead corto). */
  colaAudio: Float32Array<ArrayBuffer>[]
  colaTimer: number | null
  /** Diagnóstico de reproducción. */
  audioDeltas: number
  audioChars: number
  primerAudioMs: number | null
  errorAudio: string | null
  started: boolean
  activada: boolean
  detenida: boolean
  timerHabla: number | null
  timerTurno: number | null
  /**
   * true tras una interrupción: el audio y el texto que lleguen pertenecen a
   * la respuesta cancelada y se descartan hasta que arranque la siguiente.
   */
  ignorarSalida: boolean
}

const CLAVE_TOKEN = "peoplecheck:voz-token"
const TOKEN_VIGENCIA_MS = 7 * 24 * 60 * 60 * 1000
const TOKEN_RE = /^[A-Za-z0-9._~-]{6,200}$/
const CHUNK_MUESTRAS = 2400
const ENFRIAMIENTO_PRECALENTAMIENTO_MS = 5_000

const WORKLET_CODE = `
class PeopleCheckPcmCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 24000;
    this.hasPrev = false;
    this.prev = 0;
    this.phase = 0;
    this.out = new Int16Array(${CHUNK_MUESTRAS});
    this.outLen = 0;
  }
  emit(v) {
    const c = Math.max(-1, Math.min(1, v));
    this.out[this.outLen++] = c < 0 ? Math.round(c * 32768) : Math.round(c * 32767);
    if (this.outLen >= this.out.length) {
      const copy = this.out;
      this.out = new Int16Array(${CHUNK_MUESTRAS});
      this.outLen = 0;
      this.port.postMessage(copy.buffer, [copy.buffer]);
    }
  }
  process(inputs) {
    const input = inputs[0] && inputs[0][0];
    if (input && input.length) {
      for (let i = 0; i < input.length; i++) {
        const s = input[i];
        if (!this.hasPrev) {
          this.prev = s;
          this.hasPrev = true;
          continue;
        }
        while (this.phase < 1) {
          this.emit(this.prev + (s - this.prev) * this.phase);
          this.phase += this.ratio;
        }
        this.phase -= 1;
        this.prev = s;
      }
    }
    return true;
  }
}
registerProcessor('peoplecheck-pcm16', PeopleCheckPcmCapture);
`

function crearResamplerPcm16(onChunk: (buffer: ArrayBuffer) => void) {
  let ratio = 1
  let hasPrev = false
  let prev = 0
  let phase = 0
  let out = new Int16Array(CHUNK_MUESTRAS)
  let outLen = 0
  const emit = (v: number) => {
    const clamped = Math.max(-1, Math.min(1, v))
    out[outLen++] =
      clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767)
    if (outLen >= out.length) {
      const copia = out
      out = new Int16Array(CHUNK_MUESTRAS)
      outLen = 0
      onChunk(copia.buffer)
    }
  }
  return {
    configurar(sampleRate: number) {
      ratio = sampleRate / 24000
    },
    empujar(input: Float32Array) {
      for (let i = 0; i < input.length; i++) {
        const s = input[i]
        if (!hasPrev) {
          prev = s
          hasPrev = true
          continue
        }
        while (phase < 1) {
          emit(prev + (s - prev) * phase)
          phase += ratio
        }
        phase -= 1
        prev = s
      }
    },
  }
}

function bufferInt16ABase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  const partes: string[] = []
  const paso = 8192
  for (let i = 0; i < bytes.length; i += paso) {
    const trozo = bytes.subarray(i, Math.min(i + paso, bytes.length))
    let binario = ""
    for (let j = 0; j < trozo.length; j++) {
      binario += String.fromCharCode(trozo[j])
    }
    partes.push(binario)
  }
  return btoa(partes.join(""))
}

function crearAudioContext(): AudioContext {
  const Win = window as unknown as {
    AudioContext?: typeof AudioContext
    webkitAudioContext?: typeof AudioContext
  }
  const Ctor = Win.AudioContext ?? Win.webkitAudioContext
  if (!Ctor) throw new Error("sin_audio_context")
  try {
    // Contexto a 24 kHz (el formato PCM16 de Celeste): el AudioWorklet de
    // captura entrega el micrófono sin remuestreo y la reproducción usa los
    // buffers tal cual. Un contexto a la frecuencia nativa del dispositivo
    // (48 kHz en Android) dejó la captura muda en Android Chrome: la
    // transcripción y la respuesta nunca llegaban.
    return new Ctor({ sampleRate: 24000, latencyHint: "interactive" })
  } catch {
    return new Ctor()
  }
}

function marcarSesionActivada(sesion: SesionVozLocal) {
  sesion.activada = true
}

function adjuntarCapturaAudio(
  sesion: SesionVozLocal,
  stream: MediaStream,
  audioCtx: AudioContext
) {
  sesion.stream = stream
  sesion.audioCtx = audioCtx
  sesion.nextPlayTime = 0
}

function limpiarAudioSesion(sesion: SesionVozLocal) {
  if (sesion.detenida) return
  sesion.detenida = true
  if (sesion.timerHabla !== null) {
    window.clearTimeout(sesion.timerHabla)
    sesion.timerHabla = null
  }
  if (sesion.timerTurno !== null) {
    window.clearTimeout(sesion.timerTurno)
    sesion.timerTurno = null
  }
  if (sesion.colaTimer !== null) {
    window.clearInterval(sesion.colaTimer)
    sesion.colaTimer = null
  }
  sesion.colaAudio = []
  try {
    sesion.sourceNode?.disconnect()
  } catch {
    // nada
  }
  try {
    sesion.workletNode?.disconnect()
    sesion.workletNode?.port.close()
  } catch {
    // nada
  }
  try {
    sesion.scriptNode?.disconnect()
  } catch {
    // nada
  }
  try {
    sesion.gainNode?.disconnect()
  } catch {
    // nada
  }
  if (sesion.workletUrl) {
    try {
      URL.revokeObjectURL(sesion.workletUrl)
    } catch {
      // nada
    }
  }
  for (const fuente of sesion.fuentes) {
    try {
      fuente.stop()
    } catch {
      // nada
    }
  }
  sesion.fuentes.clear()
  try {
    sesion.stream?.getTracks().forEach((track) => track.stop())
  } catch {
    // nada
  }
  const audioCtx = sesion.audioCtx
  sesion.audioCtx = null
  if (audioCtx) {
    try {
      void audioCtx.close().catch(() => undefined)
    } catch {
      // nada
    }
  }
}

/* --------------------------- Reproducción de audio --------------------------- */

/**
 * Cola de reproducción con lookahead corto: los deltas grandes del modelo
 * (hasta ~1 s de audio, enviados en ráfaga) se guardan en una cola JS y solo
 * se programan en el grafo Web Audio ~0.9 s por delante de `currentTime`.
 * Así el patrón de reproducción es idéntico al de un stream en tiempo real
 * (tramos pequeños contiguos) en vez de decenas de buffers de 1 s agendados
 * varios segundos en el futuro.
 */
const MARGEN_COLA_AUDIO_S = 0.9
const TRAMO_REPRODUCCION_MUESTRAS = 2048
const INTERVALO_BOMBEO_MS = 120

function bombearAudioSesion(sesion: SesionVozLocal): void {
  const audioCtx = sesion.audioCtx
  if (!audioCtx || sesion.detenida) return
  if (audioCtx.state !== "running") return
  while (
    sesion.colaAudio.length > 0 &&
    sesion.nextPlayTime < audioCtx.currentTime + MARGEN_COLA_AUDIO_S
  ) {
    const cabeza = sesion.colaAudio[0]
    const n = Math.min(cabeza.length, TRAMO_REPRODUCCION_MUESTRAS)
    const trozo = n === cabeza.length ? cabeza : cabeza.slice(0, n)
    if (n === cabeza.length) {
      sesion.colaAudio.shift()
    } else {
      sesion.colaAudio[0] = cabeza.slice(n)
    }
    try {
      const buffer = audioCtx.createBuffer(1, trozo.length, 24000)
      buffer.copyToChannel(trozo, 0)
      const fuente = audioCtx.createBufferSource()
      fuente.buffer = buffer
      fuente.connect(audioCtx.destination)
      const inicio = Math.max(audioCtx.currentTime, sesion.nextPlayTime)
      fuente.start(inicio)
      sesion.nextPlayTime = inicio + buffer.duration
      sesion.fuentes.add(fuente)
      fuente.onended = () => {
        sesion.fuentes.delete(fuente)
      }
    } catch (error) {
      sesion.errorAudio =
        error instanceof Error ? error.message : String(error)
      return
    }
  }
  if (sesion.colaAudio.length > 0) {
    if (sesion.colaTimer === null) {
      sesion.colaTimer = window.setInterval(() => {
        if (sesion.detenida || sesion.colaAudio.length === 0) {
          if (sesion.colaTimer !== null) {
            window.clearInterval(sesion.colaTimer)
            sesion.colaTimer = null
          }
          return
        }
        const ctx = sesion.audioCtx
        if (ctx && ctx.state !== "running") {
          void ctx.resume().catch(() => undefined)
        }
        bombearAudioSesion(sesion)
      }, INTERVALO_BOMBEO_MS)
    }
  } else if (sesion.colaTimer !== null) {
    window.clearInterval(sesion.colaTimer)
    sesion.colaTimer = null
  }
}

/** Decodifica un delta base64 (PCM16 a 24 kHz) y lo encola. Devuelve el pico. */
function encolarAudioSesion(
  sesion: SesionVozLocal,
  base64: string
): number {
  try {
    const binario = atob(base64)
    if (!binario.length) return 0
    const bytes = new Uint8Array(binario.length)
    for (let i = 0; i < binario.length; i++) {
      bytes[i] = binario.charCodeAt(i)
    }
    const muestras = Math.floor(bytes.length / 2)
    if (muestras < 1) return 0
    const pcm = new Int16Array(bytes.buffer, 0, muestras)
    const floats = new Float32Array(muestras)
    let pico = 0
    for (let i = 0; i < muestras; i++) {
      const v = pcm[i]
      const abs = v < 0 ? -v : v
      if (abs > pico) pico = abs
      floats[i] = v / 32768
    }
    sesion.colaAudio.push(floats)
    sesion.audioDeltas += 1
    sesion.audioChars += base64.length
    bombearAudioSesion(sesion)
    return pico
  } catch (error) {
    sesion.errorAudio = error instanceof Error ? error.message : String(error)
    return 0
  }
}

/**
 * Corte inmediato de la reproducción (barge-in): detiene las fuentes ya
 * programadas en el grafo, vacía la cola JS y reinicia el reloj de
 * programación. Sin esto el audio recibido en ráfagas (varios segundos) sigue
 * sonando aunque el usuario ya esté hablando encima.
 */
function detenerReproduccion(sesion: SesionVozLocal): void {
  for (const fuente of sesion.fuentes) {
    try {
      fuente.stop()
    } catch {
      // la fuente ya terminó
    }
  }
  sesion.fuentes.clear()
  sesion.colaAudio = []
  sesion.nextPlayTime = 0
  if (sesion.colaTimer !== null) {
    window.clearInterval(sesion.colaTimer)
    sesion.colaTimer = null
  }
  if (sesion.timerHabla !== null) {
    window.clearTimeout(sesion.timerHabla)
    sesion.timerHabla = null
  }
  if (sesion.timerTurno !== null) {
    window.clearTimeout(sesion.timerTurno)
    sesion.timerTurno = null
  }
}

/** Segundos de audio pendientes (ya programados + en cola JS). */
function restanteAudioSesion(sesion: SesionVozLocal): number {
  const ctx = sesion.audioCtx
  let enCola = 0
  for (const tramo of sesion.colaAudio) enCola += tramo.length
  enCola /= 24000
  if (!ctx) return enCola
  return Math.max(0, sesion.nextPlayTime - ctx.currentTime) + enCola
}

/** Diagnóstico best-effort hacia el relay (queda en su log, sin datos personales). */
function enviarDiag(
  sesion: SesionVozLocal,
  nombre: string,
  datos: Record<string, string | number | boolean> = {}
): void {
  try {
    if (sesion.ws.readyState === WebSocket.OPEN) {
      sesion.ws.send(JSON.stringify({ type: "session.diag", nombre, datos }))
    }
  } catch {
    // nunca rompe la conversación
  }
}

export interface UseVozCelesteOptions {
  onTurno: (turno: TurnoVoz) => void
  panelAbierto?: boolean
}

export interface UseVozCeleste {
  disponible: boolean
  activa: boolean
  estado: EstadoVoz
  transcripcion: string
  respuestaVoz: string
  errorVoz: string | null
  avisoVoz: string | null
  /** true si el navegador dejó el AudioContext suspendido (sin sonido). */
  audioBloqueado: boolean
  iniciar: () => Promise<void>
  precalentar: () => void
  detener: () => void
  reanudarAudio: () => void
  limpiarAvisos: () => void
}

export function useVozCeleste({
  onTurno,
  panelAbierto = false,
}: UseVozCelesteOptions): UseVozCeleste {
  const [config, setConfig] = useState<ConfigVoz | null>(null)
  const [token, setToken] = useState<string | null>(null)
  const [activa, setActiva] = useState(false)
  const [estado, setEstado] = useState<EstadoVoz>("inactivo")
  const [transcripcion, setTranscripcion] = useState("")
  const [respuestaVoz, setRespuestaVoz] = useState("")
  const [errorVoz, setErrorVoz] = useState<string | null>(null)
  const [avisoVoz, setAvisoVoz] = useState<string | null>(null)
  const [audioBloqueado, setAudioBloqueado] = useState(false)

  const sesionRef = useRef<SesionVozLocal | null>(null)
  const intentoRef = useRef(0)
  const onTurnoRef = useRef(onTurno)
  const transcripcionRef = useRef("")
  const respuestaRef = useRef("")
  const bloqueoPrecalentamientoHastaRef = useRef(0)
  const activandoRef = useRef(false)
  const audioBloqueadoRef = useRef(false)

  const disponible =
    Boolean(config?.enabled) && (!config?.requiereToken || Boolean(token))

  useEffect(() => {
    onTurnoRef.current = onTurno
  }, [onTurno])

  useEffect(() => {
    let cancelado = false
    fetch("/api/peoplecheck/voz/config", { cache: "no-store" })
      .then((respuesta) => (respuesta.ok ? respuesta.json() : null))
      .then((data: unknown) => {
        if (cancelado) return
        if (!data || typeof data !== "object") return
        const valores = data as { enabled?: unknown; requiereToken?: unknown }
        if (typeof valores.enabled !== "boolean") return
        setConfig({
          enabled: valores.enabled,
          requiereToken: Boolean(valores.requiereToken),
        })
      })
      .catch(() => {
        // Sin config la voz simplemente no se ofrece; el texto sigue igual.
      })
    return () => {
      cancelado = true
    }
  }, [])

  useEffect(() => {
    let cancelado = false
    let guardado: string | null = null
    try {
      const crudo = window.localStorage.getItem(CLAVE_TOKEN)
      if (crudo) {
        const parsado = JSON.parse(crudo) as unknown
        if (
          parsado &&
          typeof parsado === "object" &&
          typeof (parsado as { token?: unknown }).token === "string" &&
          typeof (parsado as { exp?: unknown }).exp === "number" &&
          (parsado as { exp: number }).exp > Date.now() &&
          TOKEN_RE.test((parsado as { token: string }).token)
        ) {
          guardado = (parsado as { token: string }).token
        }
      }
    } catch {
      guardado = null
    }
    try {
      const params = new URLSearchParams(window.location.search)
      const desdeUrl = params.get("voz")
      if (desdeUrl && TOKEN_RE.test(desdeUrl)) {
        guardado = desdeUrl
        try {
          window.localStorage.setItem(
            CLAVE_TOKEN,
            JSON.stringify({ token: desdeUrl, exp: Date.now() + TOKEN_VIGENCIA_MS })
          )
        } catch {
          // Sin storage el token solo vive en memoria.
        }
        try {
          params.delete("voz")
          const query = params.toString()
          window.history.replaceState(
            null,
            "",
            `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`
          )
        } catch {
          // nada
        }
      }
    } catch {
      // nada
    }
    if (guardado) {
      queueMicrotask(() => {
        if (!cancelado) setToken(guardado)
      })
    }
    return () => {
      cancelado = true
    }
  }, [])

  const finalizarTurnoVoz = useCallback(
    (
      sesion: SesionVozLocal | null,
      opciones: { interrumpido?: boolean } = {}
    ) => {
      if (sesion && sesion.timerTurno !== null) {
        window.clearTimeout(sesion.timerTurno)
        sesion.timerTurno = null
      }
      const texto = respuestaRef.current.trim()
      if (!texto) return
      if (sesion) {
        enviarDiag(sesion, "fin_turno", {
          deltas: sesion.audioDeltas,
          chars: sesion.audioChars,
          estado: sesion.audioCtx?.state ?? "sin_ctx",
          bloqueado: audioBloqueadoRef.current,
          interrumpido: opciones.interrumpido === true,
        })
      }
      const pregunta = transcripcionRef.current.trim()
      respuestaRef.current = ""
      transcripcionRef.current = ""
      setRespuestaVoz("")
      setTranscripcion("")
      onTurnoRef.current({
        id: `turno-${Date.now()}`,
        pregunta,
        texto,
        interrumpido: opciones.interrumpido === true ? true : undefined,
      })
    },
    []
  )

  const programarFinHabla = useCallback(
    (sesion: SesionVozLocal) => {
      if (!sesion.audioCtx) return
      if (sesion.timerHabla !== null) {
        window.clearTimeout(sesion.timerHabla)
      }
      // Espera a que termine el audio pendiente (programado + cola JS).
      const msCola = restanteAudioSesion(sesion) * 1000
      const espera = Math.min(20000, Math.max(2600, msCola + 900))
      sesion.timerHabla = window.setTimeout(() => {
        sesion.timerHabla = null
        if (sesionRef.current !== sesion || sesion.detenida) return
        setEstado((previo) => (previo === "hablando" ? "escuchando" : previo))
        if (!respuestaRef.current.trim()) return
        // El audio de voz terminó (silencio sostenido): cerramos el turno y
        // publicamos la burbuja con el texto que Celeste acaba de decir.
        if (sesion.timerTurno !== null) {
          window.clearTimeout(sesion.timerTurno)
        }
        sesion.timerTurno = window.setTimeout(() => {
          sesion.timerTurno = null
          if (sesionRef.current !== sesion || sesion.detenida) return
          finalizarTurnoVoz(sesion)
        }, 400)
      }, espera)
    },
    [finalizarTurnoVoz]
  )

  const programarFinTurno = useCallback(
    (sesion: SesionVozLocal) => {
      if (sesion.timerTurno !== null) {
        window.clearTimeout(sesion.timerTurno)
      }
      // Respaldo si no llegara audio con señal: cierra cuando termina el audio
      // en cola (o tras 6 s sin texto si no hubo audio).
      const msCola = restanteAudioSesion(sesion) * 1000
      const espera = Math.min(20000, Math.max(6000, msCola + 1200))
      sesion.timerTurno = window.setTimeout(() => {
        sesion.timerTurno = null
        if (sesionRef.current !== sesion || sesion.detenida) return
        finalizarTurnoVoz(sesion)
      }, espera)
    },
    [finalizarTurnoVoz]
  )

  const configurarCaptura = useCallback(
    async (
      sesion: SesionVozLocal,
      enviarAudio: (base64: string) => void
    ) => {
      const ctx = sesion.audioCtx
      const stream = sesion.stream
      if (!ctx || !stream) throw new Error("sin_audio_context")
      const source = ctx.createMediaStreamSource(stream)
      sesion.sourceNode = source
      let usandoWorklet = false
      if (ctx.audioWorklet && typeof AudioWorkletNode !== "undefined") {
        try {
          const blob = new Blob([WORKLET_CODE], {
            type: "application/javascript",
          })
          const url = URL.createObjectURL(blob)
          sesion.workletUrl = url
          await ctx.audioWorklet.addModule(url)
          const nodo = new AudioWorkletNode(ctx, "peoplecheck-pcm16", {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            channelCount: 1,
          })
          const gain = ctx.createGain()
          gain.gain.value = 0
          nodo.port.onmessage = (evento: MessageEvent) => {
            if (sesion.detenida) return
            const datos = evento.data
            if (datos instanceof ArrayBuffer) {
              enviarAudio(bufferInt16ABase64(datos))
            }
          }
          source.connect(nodo)
          nodo.connect(gain)
          gain.connect(ctx.destination)
          sesion.workletNode = nodo
          sesion.gainNode = gain
          usandoWorklet = true
        } catch {
          if (sesion.workletUrl) {
            try {
              URL.revokeObjectURL(sesion.workletUrl)
            } catch {
              // nada
            }
            sesion.workletUrl = undefined
          }
        }
      }
      if (!usandoWorklet) {
        const nodo = ctx.createScriptProcessor(4096, 1, 1)
        const resampler = crearResamplerPcm16((buffer) => {
          if (!sesion.detenida) enviarAudio(bufferInt16ABase64(buffer))
        })
        resampler.configurar(ctx.sampleRate)
        nodo.onaudioprocess = (evento) => {
          if (sesion.detenida) return
          resampler.empujar(evento.inputBuffer.getChannelData(0))
        }
        const gain = ctx.createGain()
        gain.gain.value = 0
        source.connect(nodo)
        nodo.connect(gain)
        gain.connect(ctx.destination)
        sesion.scriptNode = nodo
        sesion.gainNode = gain
      }
    },
    []
  )

  const descartarSesionSilenciosa = useCallback(
    (sesion: SesionVozLocal, opciones: { enfriar?: boolean } = {}) => {
      if (sesionRef.current === sesion) sesionRef.current = null
      limpiarAudioSesion(sesion)
      if (opciones.enfriar !== false && !sesion.activada) {
        bloqueoPrecalentamientoHastaRef.current =
          Date.now() + ENFRIAMIENTO_PRECALENTAMIENTO_MS
      }
      try {
        sesion.ws.close(1000, "precalentamiento")
      } catch {
        // nada
      }
    },
    []
  )

  const manejarMensaje = useCallback(
    (sesion: SesionVozLocal, texto: string) => {
      let evento: Record<string, unknown>
      try {
        const parsado = JSON.parse(texto) as unknown
        if (!parsado || typeof parsado !== "object") return
        evento = parsado as Record<string, unknown>
      } catch {
        return
      }
      const tipo = typeof evento.type === "string" ? evento.type : ""
      if (tipo === "session.started") {
        sesion.started = true
        if (sesion.activada) setEstado("escuchando")
        return
      }
      if (!sesion.activada) {
        // Sesión precalentada en background: no mueve la UI ni contesta al
        // usuario hasta que toque el micrófono. Si el relay la cierra o avisa
        // algo, se descarta en silencio.
        if (tipo === "voz.aviso" || tipo === "voz.error" || tipo === "voz.fin") {
          descartarSesionSilenciosa(sesion, { enfriar: true })
        }
        return
      }
      if (tipo === "voz.interrupcion") {
        // El usuario habló encima de Celeste: se corta el audio de inmediato y
        // se publica lo que alcanzó a decir.
        const audioMs = typeof evento.audio_ms === "number" ? evento.audio_ms : 0
        const texto = respuestaRef.current.trim()
        detenerReproduccion(sesion)
        sesion.ignorarSalida = true
        enviarDiag(sesion, "interrupcion", {
          audio_ms: audioMs,
          chars: texto.length,
        })
        if (texto) {
          finalizarTurnoVoz(sesion, { interrumpido: true })
        } else {
          respuestaRef.current = ""
          setRespuestaVoz("")
        }
        setEstado("escuchando")
        return
      }
      if (tipo === "voz.respuesta_iniciada") {
        sesion.ignorarSalida = false
        return
      }
      if (tipo === "session.input_transcript.delta") {
        const delta = typeof evento.delta === "string" ? evento.delta : ""
        if (delta) {
          if (respuestaRef.current.trim()) finalizarTurnoVoz(sesion)
          transcripcionRef.current = (
            transcripcionRef.current + delta
          ).slice(-2000)
          setTranscripcion(transcripcionRef.current)
        }
        return
      }
      if (tipo === "session.output_transcript.delta") {
        if (sesion.ignorarSalida) return
        const delta = typeof evento.delta === "string" ? evento.delta : ""
        if (delta) {
          respuestaRef.current = (respuestaRef.current + delta).slice(-4000)
          setRespuestaVoz(respuestaRef.current)
          programarFinTurno(sesion)
        }
        return
      }
      if (tipo === "session.output_audio.delta") {
        if (sesion.ignorarSalida) return
        const delta = typeof evento.delta === "string" ? evento.delta : ""
        if (delta) {
          const ctx = sesion.audioCtx
          if (ctx && ctx.state !== "running") {
            // El navegador dejó el AudioContext suspendido (autoplay móvil):
            // se reintenta reanudar y se avisa en la UI para otro toque.
            void ctx.resume().catch(() => undefined)
            if (!audioBloqueadoRef.current) {
              audioBloqueadoRef.current = true
              setAudioBloqueado(true)
              enviarDiag(sesion, "audio_bloqueado", { estado: ctx.state })
            }
          } else if (ctx && audioBloqueadoRef.current) {
            audioBloqueadoRef.current = false
            setAudioBloqueado(false)
          }
          const primerAudio = sesion.primerAudioMs === null
          if (primerAudio) sesion.primerAudioMs = Date.now()
          const pico = encolarAudioSesion(sesion, delta)
          if (primerAudio) {
            enviarDiag(sesion, "primer_audio", {
              estado: ctx?.state ?? "sin_ctx",
              sr: ctx?.sampleRate ?? 0,
              pico,
              chars: delta.length,
            })
          }
          if (sesion.errorAudio) {
            const mensaje = sesion.errorAudio
            sesion.errorAudio = null
            enviarDiag(sesion, "error_audio", {
              mensaje,
              estado: ctx?.state ?? "sin_ctx",
            })
          }
          if (pico > 30) {
            setEstado("hablando")
            programarFinHabla(sesion)
          }
        }
        return
      }
      if (tipo === "voz.delegacion") {
        const textoDelegado =
          typeof evento.texto === "string" ? evento.texto.trim() : ""
        const pregunta =
          typeof evento.pregunta === "string" ? evento.pregunta.trim() : ""
        const id = typeof evento.id === "string" ? evento.id : ""
        if (sesion.timerTurno !== null) {
          window.clearTimeout(sesion.timerTurno)
          sesion.timerTurno = null
        }
        respuestaRef.current = ""
        transcripcionRef.current = ""
        setRespuestaVoz("")
        setTranscripcion("")
        if (textoDelegado) {
          onTurnoRef.current({
            id: id || `turno-${Date.now()}`,
            pregunta,
            texto: textoDelegado,
          })
        }
        return
      }
      if (tipo === "voz.aviso") {
        if (evento.code === "inactividad") {
          setAvisoVoz("La sesión de voz se cerró por inactividad.")
        } else if (evento.code === "duracion_maxima") {
          setAvisoVoz("La sesión de voz alcanzó su duración máxima.")
        }
        return
      }
      if (tipo === "voz.error") {
        setErrorVoz("La voz tuvo un problema. Puedes seguir escribiendo.")
        return
      }
      if (tipo === "voz.fin") {
        finalizarTurnoVoz(sesion)
        return
      }
      // voz.costo: no necesita UI.
    },
    [
      descartarSesionSilenciosa,
      finalizarTurnoVoz,
      programarFinHabla,
      programarFinTurno,
    ]
  )

  const finalizarPorFallo = useCallback(
    (sesion: SesionVozLocal, mensaje: string) => {
      if (sesionRef.current !== sesion) return
      sesionRef.current = null
      limpiarAudioSesion(sesion)
      try {
        sesion.ws.close()
      } catch {
        // nada
      }
      setActiva(false)
      setEstado("error")
      setErrorVoz(mensaje)
      transcripcionRef.current = ""
      respuestaRef.current = ""
      setTranscripcion("")
      setRespuestaVoz("")
    },
    []
  )

  const crearConexion = useCallback(
    (precalentada: boolean): SesionVozLocal => {
      const params = new URLSearchParams()
      if (token) params.set("token", token)
      if (precalentada) params.set("prewarm", "1")
      const query = params.toString()
      const url = `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${window.location.host}/voz${
        query ? `?${query}` : ""
      }`
      const ws = new WebSocket(url)
      const sesion: SesionVozLocal = {
        ws,
        stream: null,
        audioCtx: null,
        fuentes: new Set(),
        nextPlayTime: 0,
        colaAudio: [],
        colaTimer: null,
        audioDeltas: 0,
        audioChars: 0,
        primerAudioMs: null,
        errorAudio: null,
        started: false,
        activada: !precalentada,
        detenida: false,
        timerHabla: null,
        timerTurno: null,
        ignorarSalida: false,
      }
      sesionRef.current = sesion
      ws.onmessage = (evento: MessageEvent) => {
        if (sesionRef.current !== sesion || sesion.detenida) return
        if (typeof evento.data !== "string") return
        manejarMensaje(sesion, evento.data)
      }
      ws.onerror = () => {
        if (sesionRef.current !== sesion) return
        if (!sesion.activada) {
          descartarSesionSilenciosa(sesion, { enfriar: true })
          return
        }
        finalizarPorFallo(
          sesion,
          "No pude conectar la voz. Revisa tu conexión o sigue escribiendo."
        )
      }
      ws.onclose = () => {
        if (sesionRef.current !== sesion) return
        if (!sesion.activada) {
          descartarSesionSilenciosa(sesion, { enfriar: true })
          return
        }
        finalizarTurnoVoz(sesion)
        sesionRef.current = null
        limpiarAudioSesion(sesion)
        setActiva(false)
        setEstado("detenido")
        setTranscripcion("")
        setRespuestaVoz("")
        transcripcionRef.current = ""
        respuestaRef.current = ""
      }
      return sesion
    },
    [
      token,
      manejarMensaje,
      finalizarPorFallo,
      finalizarTurnoVoz,
      descartarSesionSilenciosa,
    ]
  )

  const iniciar = useCallback(async () => {
    const cfg = config
    const actual = sesionRef.current
    if (activandoRef.current) return
    if (actual?.activada && !actual.detenida) return
    if (!cfg?.enabled) {
      setErrorVoz("La voz no está disponible en este momento. Puedes seguir escribiendo.")
      return
    }
    if (cfg.requiereToken && !token) {
      setErrorVoz("La voz requiere un enlace de piloto. Puedes seguir escribiendo.")
      return
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorVoz("No pude iniciar la voz. Puedes seguir escribiendo.")
      return
    }
    activandoRef.current = true
    const intento = ++intentoRef.current
    setActiva(true)
    setEstado("conectando")
    setErrorVoz(null)
    setAvisoVoz(null)
    setTranscripcion("")
    setRespuestaVoz("")
    transcripcionRef.current = ""
    respuestaRef.current = ""

    let sesion: SesionVozLocal | null = null
    if (
      actual &&
      !actual.detenida &&
      (actual.ws.readyState === WebSocket.CONNECTING ||
        actual.ws.readyState === WebSocket.OPEN)
    ) {
      // Reutiliza la conexión precalentada en background: solo falta pedir el
      // micrófono y empezar a mandar audio, sin repetir el handshake con Celeste.
      sesion = actual
    } else {
      if (actual) {
        if (sesionRef.current === actual) sesionRef.current = null
        limpiarAudioSesion(actual)
        try {
          actual.ws.close(1000, "reemplazada")
        } catch {
          // nada
        }
      }
      try {
        sesion = crearConexion(false)
      } catch {
        activandoRef.current = false
        setActiva(false)
        setEstado("error")
        setErrorVoz("No pude iniciar la voz. Puedes seguir escribiendo.")
        return
      }
    }

    let stream: MediaStream | null = null
    let audioCtx: AudioContext | null = null
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      })
      if (intentoRef.current !== intento) {
        stream.getTracks().forEach((track) => track.stop())
        activandoRef.current = false
        return
      }
      audioCtx = crearAudioContext()
      await audioCtx.resume().catch(() => undefined)
      if (intentoRef.current !== intento) {
        stream.getTracks().forEach((track) => track.stop())
        void audioCtx.close().catch(() => undefined)
        activandoRef.current = false
        return
      }
      audioCtx.onstatechange = () => {
        if (
          audioCtx &&
          audioCtx.state === "running" &&
          audioBloqueadoRef.current
        ) {
          audioBloqueadoRef.current = false
          setAudioBloqueado(false)
        }
      }
      if (audioCtx.state !== "running") {
        audioBloqueadoRef.current = true
        setAudioBloqueado(true)
        if (sesion) {
          enviarDiag(sesion, "audio_bloqueado", {
            estado: audioCtx.state,
            fase: "activacion",
          })
        }
      } else if (audioBloqueadoRef.current) {
        audioBloqueadoRef.current = false
        setAudioBloqueado(false)
      }

      // La sesión precalentada pudo morir mientras se concedía el micrófono.
      if (
        sesionRef.current !== sesion ||
        sesion.detenida ||
        (sesion.ws.readyState !== WebSocket.CONNECTING &&
          sesion.ws.readyState !== WebSocket.OPEN)
      ) {
        if (sesion && sesionRef.current === sesion) {
          sesionRef.current = null
          limpiarAudioSesion(sesion)
          try {
            sesion.ws.close(1000, "reemplazada")
          } catch {
            // nada
          }
        }
        sesion = crearConexion(false)
      }

      if (!sesion) throw new Error("sin_sesion")
      if (!sesion.activada) marcarSesionActivada(sesion)
      const sesionActiva = sesion
      adjuntarCapturaAudio(sesionActiva, stream, audioCtx)
      enviarDiag(sesionActiva, "activado", {
        estado: audioCtx.state,
        sr: audioCtx.sampleRate,
        bloqueado: audioBloqueadoRef.current,
        precalentada: Boolean(actual && actual === sesionActiva),
      })
      await configurarCaptura(sesionActiva, (base64) => {
        if (sesionRef.current !== sesionActiva) return
        if (!sesionActiva.started || sesionActiva.detenida) return
        if (sesionActiva.ws.readyState !== WebSocket.OPEN) return
        try {
          sesionActiva.ws.send(
            JSON.stringify({ type: "session.input_audio.append", audio: base64 })
          )
        } catch {
          // un fallo de envío no rompe la sesión; el onerror/onclose cierran
        }
      })
      if (
        sesionRef.current === sesionActiva &&
        !sesionActiva.detenida &&
        sesionActiva.started
      ) {
        setEstado((previo) => (previo === "conectando" ? "escuchando" : previo))
      }
      activandoRef.current = false
    } catch (error) {
      if (intentoRef.current !== intento) {
        stream?.getTracks().forEach((track) => track.stop())
        if (audioCtx) void audioCtx.close().catch(() => undefined)
        activandoRef.current = false
        return
      }
      const sesionActual = sesionRef.current
      if (sesionActual) {
        const yaAdjunto = Boolean(audioCtx) && sesionActual.audioCtx === audioCtx
        sesionRef.current = null
        limpiarAudioSesion(sesionActual)
        try {
          sesionActual.ws.close()
        } catch {
          // nada
        }
        if (audioCtx && !yaAdjunto) {
          void audioCtx.close().catch(() => undefined)
        }
      } else {
        stream?.getTracks().forEach((track) => track.stop())
        if (audioCtx) void audioCtx.close().catch(() => undefined)
      }
      const permisoDenegado =
        error instanceof Error && error.name === "NotAllowedError"
      setActiva(false)
      setEstado("error")
      setErrorVoz(
        permisoDenegado
          ? "No tengo permiso para usar tu micrófono. Puedes seguir escribiendo."
          : "No pude iniciar la voz. Puedes seguir escribiendo."
      )
      setTranscripcion("")
      setRespuestaVoz("")
      transcripcionRef.current = ""
      respuestaRef.current = ""
      activandoRef.current = false
    }
  }, [config, token, crearConexion, configurarCaptura])

  const detener = useCallback(() => {
    activandoRef.current = false
    intentoRef.current += 1
    const sesion = sesionRef.current
    if (!sesion) {
      setActiva(false)
      setEstado("inactivo")
      setTranscripcion("")
      setRespuestaVoz("")
      return
    }
    if (!sesion.activada) {
      descartarSesionSilenciosa(sesion, { enfriar: false })
      setActiva(false)
      setEstado("inactivo")
      setTranscripcion("")
      setRespuestaVoz("")
      transcripcionRef.current = ""
      respuestaRef.current = ""
      return
    }
    sesionRef.current = null
    finalizarTurnoVoz(sesion)
    try {
      if (sesion.ws.readyState === WebSocket.OPEN) {
        sesion.ws.send(JSON.stringify({ type: "session.close" }))
      }
    } catch {
      // nada
    }
    limpiarAudioSesion(sesion)
    setActiva(false)
    setEstado("detenido")
    setTranscripcion("")
    setRespuestaVoz("")
    transcripcionRef.current = ""
    respuestaRef.current = ""
    window.setTimeout(() => {
      try {
        sesion.ws.close(1000, "stop")
      } catch {
        // nada
      }
    }, 180)
  }, [descartarSesionSilenciosa, finalizarTurnoVoz])

  const precalentar = useCallback(() => {
    if (!disponible) return
    if (
      typeof document !== "undefined" &&
      document.visibilityState === "hidden"
    ) {
      return
    }
    const actual = sesionRef.current
    if (
      actual &&
      !actual.detenida &&
      (actual.ws.readyState === WebSocket.CONNECTING ||
        actual.ws.readyState === WebSocket.OPEN)
    ) {
      return
    }
    if (actual) {
      if (sesionRef.current === actual) sesionRef.current = null
      limpiarAudioSesion(actual)
    }
    if (Date.now() < bloqueoPrecalentamientoHastaRef.current) return
    try {
      crearConexion(true)
    } catch {
      bloqueoPrecalentamientoHastaRef.current =
        Date.now() + ENFRIAMIENTO_PRECALENTAMIENTO_MS
    }
  }, [disponible, crearConexion])

  // Con token de piloto la conexión se calienta en background al cargar el
  // sitio; sin token (voz pública), solo al abrir el panel del chat.
  const quierePrecalentar = disponible && (Boolean(token) || panelAbierto)

  useEffect(() => {
    if (!quierePrecalentar) {
      const sesion = sesionRef.current
      if (sesion && !sesion.activada && !sesion.detenida) {
        descartarSesionSilenciosa(sesion, { enfriar: false })
      }
      return
    }
    precalentar()
  }, [quierePrecalentar, precalentar, descartarSesionSilenciosa])

  useEffect(() => {
    const alCambiarVisibilidad = () => {
      if (document.visibilityState === "hidden") {
        const sesion = sesionRef.current
        if (sesion && !sesion.activada && !sesion.detenida) {
          descartarSesionSilenciosa(sesion, { enfriar: false })
        }
        return
      }
      if (quierePrecalentar) precalentar()
    }
    const alOcultarPagina = () => {
      const sesion = sesionRef.current
      if (sesion && !sesion.activada && !sesion.detenida) {
        descartarSesionSilenciosa(sesion, { enfriar: false })
      }
    }
    document.addEventListener("visibilitychange", alCambiarVisibilidad)
    window.addEventListener("pagehide", alOcultarPagina)
    return () => {
      document.removeEventListener("visibilitychange", alCambiarVisibilidad)
      window.removeEventListener("pagehide", alOcultarPagina)
    }
  }, [quierePrecalentar, precalentar, descartarSesionSilenciosa])

  useEffect(() => {
    return () => {
      activandoRef.current = false
      intentoRef.current += 1
      const sesion = sesionRef.current
      sesionRef.current = null
      if (!sesion) return
      try {
        if (sesion.ws.readyState === WebSocket.OPEN) {
          sesion.ws.send(JSON.stringify({ type: "session.close" }))
        }
      } catch {
        // nada
      }
      limpiarAudioSesion(sesion)
      try {
        sesion.ws.close(1000, "unmount")
      } catch {
        // nada
      }
    }
  }, [])

  const limpiarAvisos = useCallback(() => {
    setErrorVoz(null)
    setAvisoVoz(null)
  }, [])

  const reanudarAudio = useCallback(() => {
    const ctx = sesionRef.current?.audioCtx ?? null
    if (!ctx) return
    void ctx
      .resume()
      .then(() => {
        if (ctx.state === "running") {
          audioBloqueadoRef.current = false
          setAudioBloqueado(false)
        }
      })
      .catch(() => undefined)
  }, [])

  // Cualquier toque en la pantalla con la voz activa reintenta reanudar el
  // AudioContext si el navegador lo hubiera suspendido.
  useEffect(() => {
    if (!activa) return
    const alTocar = () => {
      const ctx = sesionRef.current?.audioCtx ?? null
      if (ctx && ctx.state !== "running") {
        void ctx.resume().catch(() => undefined)
      }
    }
    window.addEventListener("pointerdown", alTocar, true)
    window.addEventListener("touchstart", alTocar, true)
    return () => {
      window.removeEventListener("pointerdown", alTocar, true)
      window.removeEventListener("touchstart", alTocar, true)
    }
  }, [activa])

  return {
    disponible,
    activa,
    estado,
    transcripcion,
    respuestaVoz,
    errorVoz,
    avisoVoz,
    audioBloqueado,
    iniciar,
    precalentar,
    detener,
    reanudarAudio,
    limpiarAvisos,
  }
}
