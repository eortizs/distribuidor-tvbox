import http from "node:http"
import { randomUUID } from "node:crypto"
import { createRequire } from "node:module"

import {
  HERRAMIENTA_CONSULTAR,
  MODELO_VOZ,
  TARIFA_ACTIVA_USD_MIN,
  TEXTO_RESPALDO_VOZ,
  URL_OPENROUTER_REALTIME,
  VOZ_PREDETERMINADA,
  armarPreguntaRelay,
  calcularCostoUsd,
  claveDiaCdmx,
  construirSessionUpdate,
  construirTruncate,
  debeInterrumpir,
  esFlagActiva,
  tieneContenidoParaDelegar,
  huellaIp,
  instruccionesCeleste,
  ipDeUpgrade,
  normalizarModeloVoz,
  origenPermitido,
  origenesPermitidos,
  segundosAudioBase64,
  tokensIguales,
  validarMensajeCliente,
  palabrasDeContenido,
} from "./lib.mjs"

const require = createRequire(import.meta.url)
const { WebSocket, WebSocketServer } = require("ws")

/*
 * Relay WebSocket de voz de Celeste (PeopleCheck) — proceso pm2 aparte.
 *
 *   navegador  wss://peoplecheck.app/voz?token=…  →  este relay (puerto 3012)
 *   relay      wss://openrouter.ai/api/alpha/realtime?model=elevenlabs/realtime-v1-max
 *              (OpenRouter Realtime alpha; ElevenLabs Realtime v1 Max)
 *   relay      POST http://127.0.0.1:3010/api/peoplecheck/voz/delegacion (secreto compartido)
 *
 * Solo transporta audio y eventos, aplica límites y llama al endpoint interno
 * del panel para redactar/validar el texto que el modelo dirá. El navegador
 * habla el protocolo propio del relay (eventos session.*) y el relay lo
 * traduce al esquema OpenAI Realtime GA que OpenRouter sirve para
 * elevenlabs/realtime-v1-max. Nunca persiste audio ni transcripciones y nunca
 * imprime la clave de OpenRouter.
 */

function logEvento(event, fields = {}) {
  console.log(JSON.stringify({ ts: new Date().toISOString(), event, ...fields }))
}

function logError(event, fields = {}) {
  console.error(JSON.stringify({ ts: new Date().toISOString(), event, ...fields }))
}

function estadoHttp(status) {
  const mapa = {
    400: "Bad Request",
    401: "Unauthorized",
    403: "Forbidden",
    404: "Not Found",
    429: "Too Many Requests",
    500: "Internal Server Error",
    502: "Bad Gateway",
    503: "Service Unavailable",
  }
  return mapa[status] ?? "Error"
}

function rechazarUpgrade(socket, status, code, message) {
  const body = JSON.stringify({ ok: false, error: { code, message } })
  try {
    socket.write(
      `HTTP/1.1 ${status} ${estadoHttp(status)}\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nCache-Control: no-store\r\n\r\n${body}`
    )
  } catch {
    // el socket ya puede estar cerrado
  }
  try {
    socket.destroy()
  } catch {
    // nada
  }
}

const MAX_SESIONES_CONCURRENTES = 20
const MAX_CONEXIONES_POR_MINUTO = 10
const MAX_AUDIO_BYTES_POR_SESION = 15_000_000
const MAX_TEXTO_PENSADO = 600
const DELEGACION_TIMEOUT_MS = 8000
const SIN_DELEGACION_MS = 3000
const PING_MS = 20_000
const CIERRE_GRACIA_MS = 1500
const MAX_PAYLOAD_CLIENTE = 256 * 1024

function leerConfig(env) {
  const modelo = normalizarModeloVoz(env.VOICE_MODEL_PEOPLECHECK)
  if (!modelo) {
    throw new Error(
      `VOICE_MODEL_PEOPLECHECK debe ser ${MODELO_VOZ} (recibido: ${String(env.VOICE_MODEL_PEOPLECHECK ?? "").trim() || "(vacío)"}). El relay no arranca.`
    )
  }
  const openrouterKey = (
    env.OPENROUTER_API_KEY_PEOPLECHECK ??
    env.OPENROUTER_API_KEY ??
    ""
  ).trim()
  if (!openrouterKey) {
    throw new Error(
      "Falta OPENROUTER_API_KEY_PEOPLECHECK (o OPENROUTER_API_KEY) para conectar con ElevenLabs Realtime vía OpenRouter. El relay no arranca."
    )
  }
  const secreto = (env.PEOPLECHECK_VOICE_SECRET ?? "").trim()
  if (!secreto) {
    throw new Error(
      "Falta PEOPLECHECK_VOICE_SECRET (secreto compartido con el panel). El relay no arranca."
    )
  }
  const puerto = Number.parseInt(env.PEOPLECHECK_VOICE_PORT ?? "3012", 10)
  const maxMinutos = Number.parseFloat(env.PEOPLECHECK_VOICE_MAX_MINUTES ?? "4")
  const idleSegundos = Number.parseFloat(env.PEOPLECHECK_VOICE_IDLE_SECONDS ?? "30")
  const diarioUsd = Number.parseFloat(env.PEOPLECHECK_VOICE_DAILY_USD ?? "10")
  return {
    modelo,
    openrouterKey,
    secreto,
    enabled: esFlagActiva(env.PEOPLECHECK_VOICE_ENABLED),
    pilotToken: (env.PEOPLECHECK_VOICE_PILOT_TOKEN ?? "").trim(),
    port: Number.isFinite(puerto) && puerto > 0 ? puerto : 3012,
    internalUrl: (
      env.PEOPLECHECK_VOICE_INTERNAL_URL ?? "http://127.0.0.1:3010"
    )
      .trim()
      .replace(/\/+$/, ""),
    voiceId: (env.PEOPLECHECK_VOICE_ID ?? "").trim() || VOZ_PREDETERMINADA,
    maxMs:
      (Number.isFinite(maxMinutos) && maxMinutos > 0 ? maxMinutos : 4) *
      60_000,
    idleMs:
      (Number.isFinite(idleSegundos) && idleSegundos > 0 ? idleSegundos : 30) *
      1000,
    dailyUsd: Number.isFinite(diarioUsd) && diarioUsd > 0 ? diarioUsd : 10,
    origenes: origenesPermitidos(env),
  }
}

function crearServidor() {
  const config = leerConfig(process.env)
  if (!config.enabled) {
    logEvento("peoplecheck.voz_relay_iniciado", {
      puerto: config.port,
      modelo: config.modelo,
      voz: config.voiceId,
      habilitado: false,
    })
  }
  if (config.origenes.length === 0) {
    throw new Error("No hay orígenes permitidos para el relay.")
  }

  // Estado en memoria (se reinicia con el proceso; no persiste datos).
  const sesionesPorIp = new Map()
  const intentosPorIp = new Map()
  const sesiones = new Set()
  let sesionesActivas = 0
  let presupuesto = { dia: claveDiaCdmx(), gastoUsd: 0 }
  let contextoCache = { data: null, ts: 0 }
  const CONTEXTO_TTL_MS = 60_000

  /**
   * Precarga el conocimiento vigente COMPLETO de peoplecheck.app desde el
   * panel (mismo origen de datos que el chat de texto + texto público en
   * vivo). Se cachea 60 s; si falla se usa la última copia o, sin ella, el
   * relay cae al modo delegación por turno.
   */
  async function obtenerContextoRelay(sesionConfig) {
    const ahora = Date.now()
    if (contextoCache.data && ahora - contextoCache.ts < CONTEXTO_TTL_MS) {
      return contextoCache.data
    }
    const controlador = new AbortController()
    const timer = setTimeout(() => controlador.abort(), 5000)
    timer.unref?.()
    try {
      const respuesta = await fetch(
        `${sesionConfig.internalUrl}/api/peoplecheck/voz/contexto`,
        {
          headers: { "x-peoplecheck-voz-secret": sesionConfig.secreto },
          signal: controlador.signal,
        }
      )
      if (!respuesta.ok) throw new Error(`http_${respuesta.status}`)
      const json = await respuesta.json().catch(() => null)
      const data = json?.data
      if (!data || typeof data.texto !== "string" || data.texto.length < 500) {
        throw new Error("contexto_vacio")
      }
      contextoCache = {
        data: {
          texto: data.texto,
          huella: typeof data.huella === "string" ? data.huella : "",
          actualizadoEn:
            typeof data.actualizadoEn === "string" ? data.actualizadoEn : "",
        },
        ts: ahora,
      }
      return contextoCache.data
    } catch (error) {
      if (contextoCache.data) return contextoCache.data
      logError("peoplecheck.voz_error", {
        codigo: "contexto_no_disponible",
        detalle: error instanceof Error ? error.message : "error",
      })
      return null
    } finally {
      clearTimeout(timer)
    }
  }

  function presupuestoHoy() {
    const dia = claveDiaCdmx()
    if (presupuesto.dia !== dia) {
      presupuesto = { dia, gastoUsd: 0 }
    }
    return presupuesto
  }

  function registrarGasto(costoUsd) {
    const p = presupuestoHoy()
    p.gastoUsd = Math.round((p.gastoUsd + (Number(costoUsd) || 0)) * 1e6) / 1e6
  }

  function permitirConexion(ip) {
    const ahora = Date.now()
    if (intentosPorIp.size > 5000) {
      for (const [clave, bucket] of intentosPorIp) {
        if (bucket.resetAt <= ahora) intentosPorIp.delete(clave)
      }
    }
    let bucket = intentosPorIp.get(ip)
    if (!bucket || bucket.resetAt <= ahora) {
      bucket = { count: 0, resetAt: ahora + 60_000 }
      intentosPorIp.set(ip, bucket)
    }
    bucket.count += 1
    return bucket.count <= MAX_CONEXIONES_POR_MINUTO
  }

  // Pico (amplitud máxima PCM16) de un chunk del micrófono en base64.
  function picoPcm16Base64(b64) {
    try {
      const buf = Buffer.from(b64, "base64")
      const n = Math.floor(buf.length / 2)
      let pico = 0
      for (let i = 0; i < n; i++) {
        const v = buf.readInt16LE(i * 2)
        const a = v < 0 ? -v : v
        if (a > pico) pico = a
      }
      return pico
    } catch {
      return -1
    }
  }

  class SesionVoz {
    constructor({ cliente, ip, config: sesionConfig, precalentamiento = false }) {
      this.cliente = cliente
      this.ip = ip
      this.ipHash = huellaIp(ip)
      this.config = sesionConfig
      this.id = `voz-${randomUUID().slice(0, 8)}`
      this.precalentamiento = Boolean(precalentamiento)
      this.precargada = Boolean(precalentamiento)
      this.activadaMs = null
      this.inicioMs = Date.now()
      this.inicioSesionMs = null
      this.ultimaActividadMs = Date.now()
      this.iniciada = false
      this.cerrando = false
      this.finalizada = false
      this.motivoCierre = null
      this.upstream = null
      this.upstreamSessionId = null
      this.timers = {}
      this.audioBytes = 0
      // Diagnóstico del micrófono del cliente: pico PCM16 observado en los
      // chunks recibidos (para distinguir micrófono mudo vs audio con voz).
      this.chunksEntrada = 0
      this.picoEntrada = 0
      this.picosMuestra = []
      this.delegaciones = 0
      this.errores = 0
      this.sinDelegacionTimer = null
      this.turnoConDelegacion = false
      this.utteranceActual = ""
      this.fragmentosPrevios = []
      this.ultimoFinEntradaMs = null
      this.ultimoThinking = ""
      this.historial = []
      this.colaDelegaciones = Promise.resolve()
      this.abortController = new AbortController()
      this.cerradoPorUpstream = false
      this.usandoDelegacion = true
      this.contextoHuella = null
      this.contextoChars = 0
      this.instrucciones = instruccionesCeleste()
      // Costo reportado por OpenRouter (`openrouter.session.cost`, acumulado).
      this.costoReportadoUsd = 0
      this.costoConfirmado = false
      // Llamadas de función pendientes de entregar (response_id → llamada).
      this.llamadasPendientes = new Map()
      this.turnoNuevoTrasLlamada = false
      // `session.started` al cliente solo se emite cuando el upstream confirmó
      // la configuración (`session.updated`): si el usuario habla antes, la
      // sesión todavía tendría los valores por defecto (sin instrucciones, sin
      // detección de turno). Respaldo: si `session.updated` no llega, se emite
      // a los 6 s para no dejar al cliente colgado.
      this.sesionLista = false
      this.timerSesionLista = null
      // Audio de la respuesta en curso (para detectar respuestas sin voz).
      this.respuestaTextoChars = 0
      this.respuestaAudioChars = 0
      // Interrupción (barge-in): el usuario habla encima de Celeste.
      this.respuestaActiva = false
      this.itemAsistenteId = null
      this.audioReenviadoSeg = 0
      this.ultimoAudioMs = null
      this.interrumpido = false
      this.interrupcionEnviada = false
    }

    enviarCliente(evento) {
      if (this.cliente.readyState !== WebSocket.OPEN) return false
      try {
        this.cliente.send(JSON.stringify(evento))
        return true
      } catch {
        return false
      }
    }

    enviarUpstream(evento) {
      const ws = this.upstream
      if (!ws || ws.readyState !== WebSocket.OPEN) return false
      try {
        ws.send(JSON.stringify(evento))
        return true
      } catch {
        return false
      }
    }

    logError(codigo, extra = {}) {
      this.errores += 1
      logError("peoplecheck.voz_error", {
        sesion: this.id,
        codigo,
        ...extra,
      })
    }

    marcarActividad() {
      this.ultimaActividadMs = Date.now()
    }

    activarSiPrecalentada() {
      if (!this.precargada) return
      this.precargada = false
      this.activadaMs = Date.now()
      this.marcarActividad()
      logEvento("peoplecheck.voz_precalentamiento_activado", {
        sesion: this.id,
        ip_hash: this.ipHash,
        espera_ms: this.inicioSesionMs
          ? Math.max(0, this.activadaMs - this.inicioSesionMs)
          : null,
        transcurrido_ms: this.activadaMs - this.inicioMs,
      })
    }

    /**
     * El usuario empezó a hablar mientras Celeste respondía: se avisa al
     * cliente para que corte la reproducción de inmediato y se trunca el item
     * del asistente en el upstream, para que la memoria del modelo no conserve
     * audio que el usuario nunca escuchó (el upstream cancela la respuesta pero
     * NO trunca solo).
     */
    interrumpirRespuesta(motivo) {
      const msDesdeUltimoAudio =
        this.ultimoAudioMs === null ? null : Date.now() - this.ultimoAudioMs
      if (
        !debeInterrumpir({
          respuestaActiva: this.respuestaActiva,
          msDesdeUltimoAudio,
          yaEnviada: this.interrupcionEnviada,
        })
      ) {
        return false
      }
      this.interrupcionEnviada = true
      this.interrumpido = true
      const audioEndMs = Math.round(this.audioReenviadoSeg * 1000)
      const truncate = construirTruncate({
        itemId: this.itemAsistenteId,
        audioEndMs,
      })
      if (!this.precargada) {
        this.enviarCliente({
          type: "voz.interrupcion",
          motivo,
          audio_ms: audioEndMs,
        })
      }
      if (truncate) this.enviarUpstream(truncate)
      logEvento("peoplecheck.voz_interrupcion", {
        sesion: this.id,
        motivo,
        audio_ms: audioEndMs,
        truncado: Boolean(truncate),
      })
      return true
    }

    // Avisa al navegador que la sesión upstream ya está CONFIGURADA
    // (session.updated aplicado): a partir de aquí el micrófono puede hablar.
    marcarSesionLista() {
      if (this.sesionLista || this.finalizada) return
      this.sesionLista = true
      if (this.timerSesionLista) {
        clearTimeout(this.timerSesionLista)
        this.timerSesionLista = null
      }
      this.enviarCliente({
        type: "session.started",
        session: {
          id: this.upstreamSessionId,
          model: this.config.modelo,
          voice: this.config.voiceId,
        },
      })
    }

    async iniciar() {
      this.cliente.on("message", (datos, esBinario) => {
        if (esBinario) return
        this.alMensajeCliente(datos.toString())
      })
      this.cliente.on("close", () => {
        this.alCerrarCliente()
      })
      this.cliente.on("error", (error) => {
        this.logError("cliente_error", { detalle: error?.message ?? "error" })
        this.solicitarCierre("error_cliente")
      })
      this.cliente.on("pong", () => {
        // El pong mantiene viva la conexión; no cuenta como actividad de voz.
      })

      const contexto = await obtenerContextoRelay(this.config)
      if (this.cerrando || this.finalizada) return
      if (contexto?.texto) {
        this.usandoDelegacion = false
        this.contextoHuella = contexto.huella ? contexto.huella.slice(0, 12) : null
        this.contextoChars = contexto.texto.length
        this.instrucciones = instruccionesCeleste({
          contexto: contexto.texto,
          fechaVerificacion: contexto.actualizadoEn,
        })
      } else {
        this.usandoDelegacion = true
        this.instrucciones = instruccionesCeleste()
      }

      this.upstream = new WebSocket(
        `${URL_OPENROUTER_REALTIME}?model=${encodeURIComponent(this.config.modelo)}`,
        {
          headers: {
            Authorization: `Bearer ${this.config.openrouterKey}`,
            "User-Agent": "peoplecheck-voz-relay/2.0",
          },
          handshakeTimeout: 15_000,
          maxPayload: 4 * 1024 * 1024,
          perMessageDeflate: false,
        }
      )

      this.upstream.on("open", () => {
        if (this.cerrando || this.finalizada) return
        this.enviarUpstream(
          construirSessionUpdate({
            voz: this.config.voiceId,
            instrucciones: this.instrucciones,
            tools: this.usandoDelegacion ? [HERRAMIENTA_CONSULTAR] : null,
          })
        )
      })
      this.upstream.on("message", (datos, esBinario) => {
        if (esBinario) return
        this.alMensajeUpstream(datos.toString())
      })
      this.upstream.on("unexpected-response", (_req, res) => {
        res.resume()
        this.logError("upstream_http", { status: res.statusCode })
        this.enviarCliente({ type: "voz.error", code: "voz_no_disponible" })
        this.finalizar(null, "upstream_http")
      })
      this.upstream.on("error", (error) => {
        this.logError("upstream_error", { detalle: error?.message ?? "error" })
        if (!this.finalizada) {
          this.enviarCliente({ type: "voz.error", code: "voz_no_disponible" })
          this.finalizar(null, "upstream_error")
        }
      })
      this.upstream.on("close", (codigo, razon) => {
        this.cerradoPorUpstream = true
        const razonTexto = razon?.toString?.() ?? ""
        if (
          !this.cerrando &&
          !this.finalizada &&
          /idle_timeout|inactivity/i.test(razonTexto)
        ) {
          // OpenRouter cerró por inactividad antes que nuestro propio timer.
          this.enviarCliente({ type: "voz.aviso", code: "inactividad" })
        }
        if (!this.finalizada) {
          if (!this.iniciada && !this.cerrando) {
            this.enviarCliente({
              type: "voz.error",
              code: "voz_no_disponible",
            })
          }
          this.finalizar(
            null,
            this.motivoCierre ??
              (/idle_timeout/i.test(razonTexto)
                ? "inactividad"
                : `upstream_close_${codigo}`)
          )
        }
      })
    }

    alMensajeCliente(texto) {
      if (this.cerrando || this.finalizada) return
      const mensaje = validarMensajeCliente(texto, {
        maxChars: 200_000,
      })
      if (!mensaje) {
        this.enviarCliente({ type: "voz.error", code: "mensaje_invalido" })
        return
      }
      if (!this.iniciada) {
        return
      }
      if (mensaje.type === "session.input_audio.append") {
        this.activarSiPrecalentada()
        this.chunksEntrada += 1
        if (this.chunksEntrada <= 3 || this.chunksEntrada % 20 === 0) {
          const pico = picoPcm16Base64(mensaje.audio)
          if (this.picosMuestra.length < 6) this.picosMuestra.push(pico)
          if (pico > this.picoEntrada) this.picoEntrada = pico
        }
        const bytes = Math.floor((mensaje.audio.length * 3) / 4)
        this.audioBytes += bytes
        if (this.audioBytes > MAX_AUDIO_BYTES_POR_SESION) {
          this.logError("audio_excedido", { bytes: this.audioBytes })
          this.solicitarCierre("audio_excedido")
          return
        }
        this.enviarUpstream({
          type: "input_audio_buffer.append",
          audio: mensaje.audio,
        })
        return
      }
      if (mensaje.type === "session.thinking.append") {
        this.activarSiPrecalentada()
        this.ultimoThinking = mensaje.content.slice(0, MAX_TEXTO_PENSADO)
        this.marcarActividad()
        // Turno de texto de prueba (smoke): entra como item y se pide la
        // respuesta explícitamente (sin audio no hay VAD que la dispare).
        this.enviarUpstream({
          type: "conversation.item.create",
          event_id: `evt_item_${randomUUID()}`,
          item: {
            type: "message",
            role: "user",
            content: [{ type: "input_text", text: this.ultimoThinking }],
          },
        })
        this.enviarUpstream({ type: "response.create" })
        return
      }
      if (mensaje.type === "session.close") {
        this.solicitarCierre("cliente")
        return
      }
      if (mensaje.type === "session.diag") {
        logEvento("peoplecheck.voz_diag_cliente", {
          sesion: this.id,
          nombre: mensaje.nombre,
          ...mensaje.datos,
        })
        return
      }
    }

    alMensajeUpstream(texto) {
      let evento
      try {
        evento = JSON.parse(texto)
      } catch {
        return
      }
      if (!evento || typeof evento !== "object") return
      if (this.finalizada) return

      switch (evento.type) {
        case "session.created": {
          this.iniciada = true
          this.inicioSesionMs = Date.now()
          this.ultimaActividadMs = this.inicioSesionMs
          this.upstreamSessionId =
            typeof evento.session?.id === "string" ? evento.session.id : null
          // `session.started` NO se emite aquí: primero debe llegar
          // `session.updated` (configuración aplicada). Respaldo a los 6 s.
          if (this.timerSesionLista) clearTimeout(this.timerSesionLista)
          this.timerSesionLista = setTimeout(() => {
            this.timerSesionLista = null
            this.marcarSesionLista()
          }, 6000)
          if (typeof this.timerSesionLista?.unref === "function") {
            this.timerSesionLista.unref()
          }
          this.iniciarTemporizadores()
          logEvento("peoplecheck.voz_sesion", {
            fase: "inicio",
            sesion: this.id,
            ip_hash: this.ipHash,
            proveedor: "openrouter",
            modelo: this.config.modelo,
            voz: this.config.voiceId,
            session_id_upstream: this.upstreamSessionId,
            modo: this.usandoDelegacion ? "delegacion" : "contexto_completo",
            contexto_huella: this.contextoHuella ?? undefined,
            contexto_chars: this.contextoChars,
            precalentamiento: this.precalentamiento,
          })
          return
        }
        case "conversation.item.input_audio_transcription.completed": {
          // La transcripción del interlocutor llega como item completo (no hay
          // deltas parciales en el esquema GA); el cliente la muestra igual.
          if (this.precargada) return
          this.marcarActividad()
          const delta =
            typeof evento.transcript === "string" ? evento.transcript : ""
          if (delta) {
            this.enviarCliente({
              type: "session.input_transcript.delta",
              delta,
            })
            this.acumularEntrada(delta)
          }
          return
        }
        case "input_audio_buffer.speech_started":
        case "input_audio_buffer.committed": {
          this.marcarActividad()
          if (evento.type === "input_audio_buffer.speech_started") {
            logEvento("peoplecheck.voz_habla_detectada", {
              sesion: this.id,
              chunks_entrada: this.chunksEntrada,
              pico_entrada: this.picoEntrada,
            })
            // Barge-in: si Celeste está hablando, se corta de inmediato.
            this.interrumpirRespuesta("habla_usuario")
          }
          // El usuario empezó (o cerró) un turno nuevo mientras una llamada
          // de función corre: la continuación con response.create se salta
          // para no hablar encima del turno nuevo.
          this.turnoNuevoTrasLlamada = true
          return
        }
        case "response.created": {
          this.marcarActividad()
          this.respuestaTextoChars = 0
          this.respuestaAudioChars = 0
          this.respuestaActiva = true
          this.interrumpido = false
          this.interrupcionEnviada = false
          this.itemAsistenteId = null
          this.audioReenviadoSeg = 0
          if (!this.precargada) {
            // El cliente vuelve a aceptar audio de salida tras una interrupción.
            this.enviarCliente({ type: "voz.respuesta_iniciada" })
          }
          return
        }
        case "response.output_item.added": {
          const item = evento.item
          if (item?.role === "assistant" && typeof item.id === "string") {
            this.itemAsistenteId = item.id
          }
          return
        }
        case "response.function_call_arguments.done": {
          this.marcarActividad()
          const responseId =
            typeof evento.response_id === "string" ? evento.response_id : null
          if (
            !responseId ||
            typeof evento.call_id !== "string" ||
            typeof evento.name !== "string" ||
            evento.name !== HERRAMIENTA_CONSULTAR.name
          ) {
            this.logError("llamada_desconocida", {
              name: typeof evento.name === "string" ? evento.name : "(sin)",
            })
            return
          }
          this.llamadasPendientes.set(responseId, {
            callId: evento.call_id,
            name: evento.name,
            arguments:
              typeof evento.arguments === "string" ? evento.arguments : "",
          })
          this.turnoNuevoTrasLlamada = false
          return
        }
        case "response.done": {
          this.marcarActividad()
          this.respuestaActiva = false
          const responseId =
            typeof evento.response?.id === "string" ? evento.response.id : null
          const status = evento.response?.status
          // Vigilancia "siempre con voz": si una respuesta completada trajo
          // texto y CERO audio, queda constancia en el log para diagnóstico.
          if (
            status === "completed" &&
            !this.interrumpido &&
            this.respuestaTextoChars > 0 &&
            this.respuestaAudioChars === 0
          ) {
            logEvento("peoplecheck.voz_respuesta_sin_audio", {
              sesion: this.id,
              texto_chars: this.respuestaTextoChars,
            })
          }
          const llamada = responseId
            ? this.llamadasPendientes.get(responseId)
            : null
          if (!llamada) return
          this.llamadasPendientes.delete(responseId)
          if (status === "completed") {
            this.encolarDelegacion(llamada)
          } else {
            // Respuesta cancelada (interrupción): se descarta la llamada.
            this.logError("llamada_descartada", {
              status: String(status ?? "(sin)"),
            })
          }
          return
        }
        case "response.output_audio_transcript.delta":
        case "response.audio_transcript.delta": {
          if (this.precargada) return
          // Respuesta interrumpida: su texto ya no se reenvía (el cliente
          // publica lo que alcanzó a decir).
          if (this.interrumpido) return
          this.marcarActividad()
          const delta = typeof evento.delta === "string" ? evento.delta : ""
          if (delta) {
            this.respuestaTextoChars += delta.length
            this.enviarCliente({
              type: "session.output_transcript.delta",
              delta,
            })
          }
          return
        }
        case "response.output_audio.delta":
        case "response.audio.delta": {
          // Mientras la sesión está precalentada y el usuario aún no toca el
          // micrófono, no se reenvía ningún audio. Los deltas solo llegan
          // durante una respuesta activa (no hay flujo continuo de silencio
          // como en GPT-Live), así que no cuentan como actividad: la
          // transcripción de salida sí la marca.
          if (this.precargada) return
          // Respuesta interrumpida: el audio que siga llegando pertenece a la
          // respuesta cancelada y el usuario ya no debe escucharlo.
          if (this.interrumpido) return
          const delta = typeof evento.delta === "string" ? evento.delta : ""
          if (delta) {
            this.respuestaAudioChars += delta.length
            this.audioReenviadoSeg += segundosAudioBase64(delta)
            this.ultimoAudioMs = Date.now()
            this.enviarCliente({
              type: "session.output_audio.delta",
              delta,
            })
          }
          return
        }
        case "output_audio_buffer.cleared": {
          // Respaldo: si el upstream cancela la respuesta y no alcanzó a
          // llegarnos el `speech_started`, el cliente se entera igual.
          this.interrumpirRespuesta("upstream_cancelo")
          return
        }
        case "openrouter.session.started": {
          if (typeof evento.session_id === "string") {
            this.upstreamRelayId = evento.session_id
          }
          return
        }
        case "openrouter.session.cost": {
          const costo = Number(evento.cost_dollars)
          if (!Number.isFinite(costo) || costo <= this.costoReportadoUsd) {
            return
          }
          const esPrimero = !this.costoConfirmado
          registrarGasto(costo - this.costoReportadoUsd)
          this.costoReportadoUsd = costo
          this.costoConfirmado = true
          if (esPrimero) {
            logEvento("peoplecheck.voz_costo_reportado", {
              sesion: this.id,
              costo_usd: costo,
              duration_ms: evento.duration_ms,
            })
          }
          return
        }
        case "openrouter.keepalive":
        case "rate_limits.updated":
        case "conversation.created":
          return
        case "session.updated": {
          // Configuración de la sesión ya aplicada por el upstream.
          logEvento("peoplecheck.voz_sesion_actualizada", { sesion: this.id })
          this.marcarSesionLista()
          return
        }
        case "error": {
          const codigo = evento.error?.code ?? evento.code ?? "upstream_error"
          this.logError("upstream_evento_error", {
            codigo: String(codigo).slice(0, 120),
          })
          this.enviarCliente({
            type: "voz.error",
            code: "voz_error",
          })
          return
        }
        default:
          return
      }
    }

    acumularEntrada(delta, startMs = null, endMs = null) {
      const inicio = Number.isFinite(Number(startMs)) ? Number(startMs) : null
      const fin = Number.isFinite(Number(endMs)) ? Number(endMs) : inicio
      if (
        this.utteranceActual &&
        this.ultimoFinEntradaMs !== null &&
        inicio !== null &&
        inicio - this.ultimoFinEntradaMs > 1200
      ) {
        this.fragmentosPrevios.push(this.utteranceActual)
        if (this.fragmentosPrevios.length > 4) {
          this.fragmentosPrevios = this.fragmentosPrevios.slice(-4)
        }
        this.utteranceActual = ""
        this.turnoConDelegacion = false
      }
      this.utteranceActual += delta
      if (fin !== null) this.ultimoFinEntradaMs = fin

      if (this.sinDelegacionTimer) {
        clearTimeout(this.sinDelegacionTimer)
        this.sinDelegacionTimer = null
      }
      // Solo importa en el modo delegación (respaldo sin contexto): allí el
      // modelo DEBE llamar a consultar_informacion; una pregunta con contenido
      // sin llamada en 3 s queda registrada para diagnóstico.
      if (
        this.usandoDelegacion &&
        !this.turnoConDelegacion &&
        tieneContenidoParaDelegar(this.utteranceActual)
      ) {
        const texto = this.utteranceActual
        this.sinDelegacionTimer = setTimeout(() => {
          this.sinDelegacionTimer = null
          if (this.turnoConDelegacion || this.cerrando || this.finalizada) return
          logEvento("peoplecheck.voz_sin_delegacion", {
            sesion: this.id,
            palabras: palabrasDeContenido(texto).length,
            chars: texto.length,
          })
        }, SIN_DELEGACION_MS)
      }
    }

    encolarDelegacion(llamada) {
      this.colaDelegaciones = this.colaDelegaciones
        .then(() => this.procesarDelegacion(llamada))
        .catch((error) => {
          this.logError("delegacion_cola", {
            detalle: error?.message ?? "error",
          })
        })
    }

    async procesarDelegacion(llamada) {
      if (this.cerrando || this.finalizada) return
      const inicio = Date.now()
      let preguntaDeArgs = ""
      try {
        const args = JSON.parse(llamada.arguments || "{}")
        if (typeof args?.pregunta === "string") preguntaDeArgs = args.pregunta
      } catch {
        // Argumentos malformados: caemos a las transcripciones del turno.
      }
      const pregunta =
        this.utteranceActual.replace(/\s+/g, " ").trim() ||
        preguntaDeArgs.replace(/\s+/g, " ").trim() ||
        this.ultimoThinking.replace(/\s+/g, " ").trim() ||
        armarPreguntaRelay(this.fragmentosPrevios.slice(-1))

      let texto = TEXTO_RESPALDO_VOZ
      let ok = false
      let status = 0
      let fuente = "respaldo"

      if (!pregunta) {
        texto = "No alcancé a escucharte bien. ¿Me repites tu pregunta?"
        this.logError("delegacion_sin_pregunta", { call_id: llamada.callId })
      } else {
        const controlador = new AbortController()
        const onSessionAbort = () => controlador.abort()
        this.abortController.signal.addEventListener("abort", onSessionAbort, {
          once: true,
        })
        const timer = setTimeout(
          () => controlador.abort(),
          DELEGACION_TIMEOUT_MS
        )
        try {
          const respuesta = await fetch(
            `${this.config.internalUrl}/api/peoplecheck/voz/delegacion`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "x-peoplecheck-voz-secret": this.config.secreto,
              },
              body: JSON.stringify({
                pregunta,
                historial: this.historial.slice(-6),
              }),
              signal: controlador.signal,
            }
          )
          status = respuesta.status
          const json = await respuesta.json().catch(() => null)
          if (respuesta.ok && typeof json?.data?.texto === "string" && json.data.texto.trim()) {
            texto = json.data.texto.trim()
            ok = true
            fuente = typeof json.data.fuente === "string" ? json.data.fuente : "llm"
          } else {
            this.logError("delegacion_respuesta_invalida", {
              status: respuesta.status,
              call_id: llamada.callId,
            })
          }
        } catch (error) {
          status = 0
          this.logError(
            error?.name === "AbortError"
              ? "delegacion_timeout"
              : "delegacion_fallo",
            { call_id: llamada.callId }
          )
        } finally {
          clearTimeout(timer)
          this.abortController.signal.removeEventListener(
            "abort",
            onSessionAbort
          )
        }
      }

      if (this.cerrando || this.finalizada) return

      // ElevenLabs Realtime no tiene delegación nativa: el resultado entra
      // como function_call_output y el modelo lo dice con response.create
      // (salvo que el usuario ya haya arrancado un turno nuevo hablando).
      const salidaEnviada = this.enviarUpstream({
        type: "conversation.item.create",
        event_id: `evt_result_${randomUUID()}`,
        item: {
          type: "function_call_output",
          call_id: llamada.callId,
          output: texto,
        },
      })
      let continuacion = false
      if (!this.turnoNuevoTrasLlamada) {
        continuacion = this.enviarUpstream({ type: "response.create" })
      } else {
        this.logError("delegacion_continuacion_omitida", {
          call_id: llamada.callId,
        })
      }
      this.turnoNuevoTrasLlamada = false
      this.enviarCliente({
        type: "voz.delegacion",
        id: llamada.callId,
        pregunta,
        texto,
      })
      if (pregunta) {
        this.historial.push(
          { role: "user", content: pregunta },
          { role: "assistant", content: texto }
        )
        if (this.historial.length > 6) {
          this.historial = this.historial.slice(-6)
        }
      }
      this.delegaciones += 1
      this.marcarActividad()
      logEvento("peoplecheck.voz_delegacion", {
        origen: "relay",
        sesion: this.id,
        ms: Date.now() - inicio,
        ok,
        status,
        fuente,
        palabras: texto.split(/\s+/).filter(Boolean).length,
        call_id: llamada.callId,
        salida_enviada: salidaEnviada,
        continuacion_enviada: continuacion,
      })
    }

    iniciarTemporizadores() {
      this.detenerTemporizadores()
      this.timers.ping = setInterval(() => {
        try {
          if (this.cliente.readyState === WebSocket.OPEN) this.cliente.ping()
        } catch {
          // nada
        }
        try {
          if (this.upstream?.readyState === WebSocket.OPEN) this.upstream.ping()
        } catch {
          // nada
        }
      }, PING_MS)
      this.timers.ping.unref?.()

      this.timers.duracion = setTimeout(() => {
        this.enviarCliente({ type: "voz.aviso", code: "duracion_maxima" })
        this.solicitarCierre("duracion_maxima")
      }, this.config.maxMs)
      this.timers.duracion.unref?.()

      this.timers.idle = setInterval(() => {
        if (this.cerrando || this.finalizada) return
        const inactivoMs = Date.now() - this.ultimaActividadMs
        if (inactivoMs >= this.config.idleMs) {
          this.enviarCliente({ type: "voz.aviso", code: "inactividad" })
          this.solicitarCierre("inactividad")
        }
      }, 1000)
      this.timers.idle.unref?.()
    }

    detenerTemporizadores() {
      for (const [clave, timer] of Object.entries(this.timers)) {
        if (clave === "cierre") continue
        if (timer) {
          clearInterval(timer)
          clearTimeout(timer)
        }
        delete this.timers[clave]
      }
      if (this.sinDelegacionTimer) {
        clearTimeout(this.sinDelegacionTimer)
        this.sinDelegacionTimer = null
      }
    }

    /**
     * Cierra el socket upstream (OpenRouter no tiene evento de cierre: la
     * sesión termina al cerrar la conexión). Devuelve true si había socket.
     */
    cerrarUpstream() {
      const ws = this.upstream
      if (
        ws &&
        (ws.readyState === WebSocket.OPEN ||
          ws.readyState === WebSocket.CONNECTING)
      ) {
        try {
          ws.close(1000, "cliente")
        } catch {
          // nada
        }
        return true
      }
      return false
    }

    solicitarCierre(motivo) {
      if (this.finalizada || this.cerrando) return
      this.cerrando = true
      this.motivoCierre = motivo
      this.onLiberarIp?.()
      this.detenerTemporizadores()
      this.abortController.abort()
      this.enviarCliente({ type: "voz.aviso", code: motivo })
      if (this.cerrarUpstream()) {
        this.timers.cierre = setTimeout(() => {
          this.finalizar(null, motivo)
        }, CIERRE_GRACIA_MS)
        this.timers.cierre.unref?.()
      } else {
        this.finalizar(null, motivo)
      }
    }

    alCerrarCliente() {
      if (this.finalizada) return
      if (!this.cerrando) {
        this.cerrando = true
        this.motivoCierre = "cliente_desconectado"
        this.onLiberarIp?.()
        this.detenerTemporizadores()
        this.abortController.abort()
        if (this.cerrarUpstream()) {
          this.timers.cierre = setTimeout(() => {
            this.finalizar(null, "cliente_desconectado")
          }, CIERRE_GRACIA_MS)
          this.timers.cierre.unref?.()
        } else {
          this.finalizar(null, "cliente_desconectado")
        }
      }
    }

    finalizar(eventoCierre, motivo) {
      if (this.finalizada) return
      this.finalizada = true
      this.cerrando = true
      this.motivoCierre = this.motivoCierre ?? motivo ?? "fin"
      if (this.timers.cierre) {
        clearTimeout(this.timers.cierre)
        delete this.timers.cierre
      }
      if (this.timerSesionLista) {
        clearTimeout(this.timerSesionLista)
        this.timerSesionLista = null
      }
      this.detenerTemporizadores()
      this.abortController.abort()

      const duracionMs = Date.now() - this.inicioMs
      const segundos = Math.max(0, Math.round(duracionMs / 1000))
      // El costo real lo reporta OpenRouter (`openrouter.session.cost`); si
      // nunca llegó (sesión sin actividad o de costo cero) se estima con la
      // tarifa activa como cota. Los deltas reportados ya entraron al
      // presupuesto diario durante la sesión: no se duplican aquí.
      const costoUsd = this.costoConfirmado
        ? this.costoReportadoUsd
        : calcularCostoUsd(segundos)
      if (!this.costoConfirmado) {
        registrarGasto(costoUsd)
      }
      const usageConfirmado = this.costoConfirmado && this.costoReportadoUsd > 0

      if (this.cliente.readyState === WebSocket.OPEN) {
        this.enviarCliente({
          type: "voz.costo",
          segundos,
          costoUsd,
          tarifaUsdMin: TARIFA_ACTIVA_USD_MIN,
          usageConfirmado,
        })
        this.enviarCliente({
          type: "voz.fin",
          motivo: this.motivoCierre,
        })
        setTimeout(() => {
          try {
            this.cliente.close(1000, "fin")
          } catch {
            // nada
          }
        }, 80)
      }

      const ws = this.upstream
      if (ws && ws.readyState === WebSocket.OPEN) {
        setTimeout(() => {
          try {
            ws.close(1000)
          } catch {
            // nada
          }
          setTimeout(() => {
            try {
              ws.terminate()
            } catch {
              // nada
            }
          }, 800).unref?.()
        }, 80)
      } else if (ws && ws.readyState === WebSocket.CONNECTING) {
        try {
          ws.terminate()
        } catch {
          // nada
        }
      }

      logEvento("peoplecheck.voz_sesion", {
        fase: "fin",
        sesion: this.id,
        ip_hash: this.ipHash,
        motivo: this.motivoCierre,
        duracion_ms: duracionMs,
        segundos,
        usage_confirmado: usageConfirmado,
        costo_usd: costoUsd,
        costo_reportado_usd: this.costoConfirmado
          ? this.costoReportadoUsd
          : undefined,
        session_id_upstream: this.upstreamSessionId ?? undefined,
        delegaciones: this.delegaciones,
        audio_bytes: this.audioBytes,
        chunks_entrada: this.chunksEntrada,
        pico_entrada: this.picoEntrada,
        picos_muestra: this.picosMuestra,
        errores: this.errores,
        precalentamiento: this.precalentamiento,
        precalentamiento_activado: this.activadaMs !== null,
        presupuesto_dia_usd: Math.round(presupuestoHoy().gastoUsd * 1e6) / 1e6,
      })

      try {
        this.onEnd?.()
      } catch {
        // nada
      }
    }

    terminarForzado() {
      try {
        if (this.cliente.readyState === WebSocket.OPEN) this.cliente.close(1012, "reinicio")
      } catch {
        // nada
      }
      try {
        this.upstream?.terminate()
      } catch {
        // nada
      }
      this.finalizar(null, this.motivoCierre ?? "apagado")
    }
  }

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_PAYLOAD_CLIENTE,
    perMessageDeflate: false,
  })

  const server = http.createServer((req, res) => {
    res.writeHead(404, {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    })
    res.end("Not Found")
  })

  server.on("upgrade", (req, socket, head) => {
    let url
    try {
      url = new URL(req.url || "/", "http://localhost")
    } catch {
      rechazarUpgrade(socket, 400, "url_invalida", "Solicitud inválida.")
      return
    }
    if (url.pathname !== "/voz") {
      rechazarUpgrade(socket, 404, "no_encontrado", "Not Found")
      return
    }
    if (!config.enabled) {
      rechazarUpgrade(socket, 403, "voz_desactivada", "La voz no está habilitada.")
      return
    }
    if (!origenPermitido(req.headers.origin, process.env)) {
      rechazarUpgrade(socket, 403, "origen_invalido", "Origen no permitido.")
      return
    }
    const ip = ipDeUpgrade(req)
    if (!permitirConexion(ip)) {
      rechazarUpgrade(
        socket,
        429,
        "demasiadas_conexiones",
        "Demasiados intentos. Espera un minuto."
      )
      return
    }
    if (config.pilotToken) {
      const token = url.searchParams.get("token") ?? ""
      if (!tokensIguales(config.pilotToken, token)) {
        rechazarUpgrade(socket, 401, "token_invalido", "Token inválido.")
        return
      }
    }
    if (sesionesPorIp.has(ip)) {
      rechazarUpgrade(
        socket,
        429,
        "sesion_activa",
        "Ya hay una sesión de voz activa desde esta red."
      )
      return
    }
    if (sesionesActivas >= MAX_SESIONES_CONCURRENTES) {
      rechazarUpgrade(
        socket,
        429,
        "capacidad_llena",
        "El servicio de voz está ocupado. Intenta de nuevo en un momento."
      )
      return
    }
    if (presupuestoHoy().gastoUsd >= config.dailyUsd) {
      rechazarUpgrade(
        socket,
        429,
        "presupuesto_agotado",
        "El servicio de voz alcanzó su límite diario."
      )
      return
    }

    sesionesPorIp.set(ip, "reservando")
    sesionesActivas += 1
    const precalentamiento = url.searchParams.get("prewarm") === "1"
    let reservada = true
    try {
      wss.handleUpgrade(req, socket, head, (cliente) => {
        reservada = false
        const sesion = new SesionVoz({
          cliente,
          ip,
          config,
          precalentamiento,
        })
        sesion.onEnd = () => {
          if (sesionesPorIp.get(ip) === sesion) sesionesPorIp.delete(ip)
          sesiones.delete(sesion)
          sesionesActivas = Math.max(0, sesionesActivas - 1)
        }
        sesion.onLiberarIp = () => {
          if (sesionesPorIp.get(ip) === sesion) sesionesPorIp.delete(ip)
        }
        sesionesPorIp.set(ip, sesion)
        sesiones.add(sesion)
        Promise.resolve(sesion.iniciar()).catch((error) => {
          logError("peoplecheck.voz_error", {
            codigo: "inicio_fallido",
            sesion: sesion.id,
            detalle: error instanceof Error ? error.message : "error",
          })
          sesion.finalizar(null, "inicio_fallido")
        })
      })
    } catch (error) {
      if (reservada) {
        if (sesionesPorIp.get(ip) === "reservando") sesionesPorIp.delete(ip)
        sesionesActivas = Math.max(0, sesionesActivas - 1)
      }
      logError("peoplecheck.voz_error", {
        codigo: "upgrade_fallido",
        detalle: error?.message ?? "error",
      })
      rechazarUpgrade(socket, 500, "error_interno", "Error interno.")
    }
  })

  server.listen(config.port, () => {
    logEvento("peoplecheck.voz_relay_iniciado", {
      puerto: config.port,
      modelo: config.modelo,
      voz: config.voiceId,
      habilitado: config.enabled,
      limite_minutos: config.maxMs / 60_000,
      inactividad_segundos: config.idleMs / 1000,
      presupuesto_diario_usd: config.dailyUsd,
    })
  })

  let apagando = false
  function apagar(senal) {
    if (apagando) return
    apagando = true
    logEvento("peoplecheck.voz_relay_apagando", { senal })
    for (const sesion of sesiones) {
      try {
        sesion.terminarForzado()
      } catch {
        // nada
      }
    }
    server.close(() => {
      process.exit(0)
    })
    setTimeout(() => process.exit(0), 2500).unref?.()
  }

  process.on("SIGTERM", () => apagar("SIGTERM"))
  process.on("SIGINT", () => apagar("SIGINT"))
  process.on("unhandledRejection", (error) => {
    logError("peoplecheck.voz_error", {
      codigo: "unhandled_rejection",
      detalle: error instanceof Error ? error.message : String(error),
    })
  })
  process.on("uncaughtException", (error) => {
    logError("peoplecheck.voz_error", {
      codigo: "uncaught_exception",
      detalle: error instanceof Error ? error.message : String(error),
    })
  })
}

try {
  crearServidor()
} catch (error) {
  logError("peoplecheck.voz_error", {
    codigo: "arranque",
    detalle: error instanceof Error ? error.message : String(error),
  })
  process.exit(1)
}
