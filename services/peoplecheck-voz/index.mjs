import http from "node:http"
import { randomUUID } from "node:crypto"
import { createRequire } from "node:module"

import {
  MODELO_VOZ,
  TARIFA_ACTIVA_USD_MIN,
  TEXTO_RESPALDO_VOZ,
  URL_OPENAI_LIVE,
  armarPreguntaRelay,
  calcularCostoUsd,
  claveDiaCdmx,
  construirSessionStart,
  esFlagActiva,
  tieneContenidoParaDelegar,
  huellaIp,
  instruccionesCeleste,
  ipDeUpgrade,
  normalizarModeloVoz,
  origenPermitido,
  origenesPermitidos,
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
 *   relay      wss://api.openai.com/v1/live/sessions  (GPT-Live directo, OpenAI API key propia)
 *   relay      POST http://127.0.0.1:3010/api/peoplecheck/voz/delegacion (secreto compartido)
 *
 * Solo transporta audio y eventos, aplica límites y llama al endpoint interno
 * del panel para redactar/validar el texto que el modelo dirá. Nunca persiste
 * audio ni transcripciones y nunca imprime la clave de OpenAI.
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
const CIERRE_GRACIA_MS = 4000
const MAX_PAYLOAD_CLIENTE = 256 * 1024

function leerConfig(env) {
  const modelo = normalizarModeloVoz(env.VOICE_MODEL_PEOPLECHECK)
  if (!modelo) {
    throw new Error(
      `VOICE_MODEL_PEOPLECHECK debe ser ${MODELO_VOZ} (recibido: ${String(env.VOICE_MODEL_PEOPLECHECK ?? "").trim() || "(vacío)"}). El relay no arranca.`
    )
  }
  const openaiKey = (
    env.OPENAI_API_KEY_PEOPLECHECK ??
    env.OPENAI_API_KEY ??
    ""
  ).trim()
  if (!openaiKey) {
    throw new Error(
      "Falta OPENAI_API_KEY_PEOPLECHECK (o OPENAI_API_KEY) para conectar con GPT-Live. El relay no arranca."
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
    openaiKey,
    secreto,
    enabled: esFlagActiva(env.PEOPLECHECK_VOICE_ENABLED),
    pilotToken: (env.PEOPLECHECK_VOICE_PILOT_TOKEN ?? "").trim(),
    port: Number.isFinite(puerto) && puerto > 0 ? puerto : 3012,
    internalUrl: (
      env.PEOPLECHECK_VOICE_INTERNAL_URL ?? "http://127.0.0.1:3010"
    )
      .trim()
      .replace(/\/+$/, ""),
    voiceId: (env.PEOPLECHECK_VOICE_ID ?? "").trim() || "marin",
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

      this.upstream = new WebSocket(URL_OPENAI_LIVE, {
        headers: {
          Authorization: `Bearer ${this.config.openaiKey}`,
          "User-Agent": "peoplecheck-voz-relay/1.0",
        },
        handshakeTimeout: 15_000,
        maxPayload: 4 * 1024 * 1024,
        perMessageDeflate: false,
      })

      this.upstream.on("open", () => {
        if (this.cerrando || this.finalizada) return
        this.enviarUpstream(
          construirSessionStart({
            modelo: this.config.modelo,
            voz: this.config.voiceId,
            instrucciones: this.instrucciones,
            delegacion: this.usandoDelegacion,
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
      this.upstream.on("close", (codigo) => {
        this.cerradoPorUpstream = true
        if (!this.finalizada) {
          if (!this.iniciada && !this.cerrando) {
            this.enviarCliente({
              type: "voz.error",
              code: "voz_no_disponible",
            })
          }
          this.finalizar(null, this.motivoCierre ?? `upstream_close_${codigo}`)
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
        const bytes = Math.floor((mensaje.audio.length * 3) / 4)
        this.audioBytes += bytes
        if (this.audioBytes > MAX_AUDIO_BYTES_POR_SESION) {
          this.logError("audio_excedido", { bytes: this.audioBytes })
          this.solicitarCierre("audio_excedido")
          return
        }
        this.enviarUpstream({
          type: "session.input_audio.append",
          audio: mensaje.audio,
        })
        return
      }
      if (mensaje.type === "session.thinking.append") {
        this.activarSiPrecalentada()
        this.ultimoThinking = mensaje.content.slice(0, MAX_TEXTO_PENSADO)
        this.marcarActividad()
        this.enviarUpstream({
          type: "session.thinking.append",
          event_id: `evt_thinking_${randomUUID()}`,
          delegation_id: null,
          content: this.ultimoThinking,
        })
        return
      }
      if (mensaje.type === "session.close") {
        this.solicitarCierre("cliente")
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
      if (this.finalizada && evento.type !== "session.closed") return

      switch (evento.type) {
        case "session.started": {
          this.iniciada = true
          this.inicioSesionMs = Date.now()
          this.ultimaActividadMs = this.inicioSesionMs
          this.upstreamSessionId =
            typeof evento.session?.id === "string" ? evento.session.id : null
          this.enviarCliente({
            type: "session.started",
            session: {
              id: this.upstreamSessionId,
              model: evento.session?.model ?? this.config.modelo,
              voice: evento.session?.audio?.output?.voice ?? this.config.voiceId,
            },
          })
          this.iniciarTemporizadores()
          logEvento("peoplecheck.voz_sesion", {
            fase: "inicio",
            sesion: this.id,
            ip_hash: this.ipHash,
            modelo: this.config.modelo,
            voz: this.config.voiceId,
            session_id_openai: this.upstreamSessionId,
            modo: this.usandoDelegacion ? "delegacion" : "contexto_completo",
            contexto_huella: this.contextoHuella ?? undefined,
            contexto_chars: this.contextoChars,
            precalentamiento: this.precalentamiento,
          })
          return
        }
        case "session.input_transcript.delta": {
          if (this.precargada) return
          this.marcarActividad()
          const delta = typeof evento.delta === "string" ? evento.delta : ""
          if (delta) {
            this.enviarCliente({
              type: "session.input_transcript.delta",
              delta,
              start_ms: evento.start_ms,
              end_ms: evento.end_ms,
            })
            this.acumularEntrada(delta, evento.start_ms, evento.end_ms)
          }
          return
        }
        case "session.output_transcript.delta": {
          if (this.precargada) return
          this.marcarActividad()
          const delta = typeof evento.delta === "string" ? evento.delta : ""
          if (delta) {
            this.enviarCliente({
              type: "session.output_transcript.delta",
              delta,
              start_ms: evento.start_ms,
              end_ms: evento.end_ms,
            })
          }
          return
        }
        case "session.output_audio.delta": {
          // Mientras la sesión está precalentada y el usuario aún no toca el
          // micrófono, no se reenvía el audio continuo de silencio de GPT-Live.
          if (this.precargada) return
          const delta = typeof evento.delta === "string" ? evento.delta : ""
          if (delta) {
            this.enviarCliente({
              type: "session.output_audio.delta",
              delta,
            })
          }
          return
        }
        case "session.delegation.created": {
          this.marcarActividad()
          const delegacionId =
            typeof evento.delegation?.id === "string"
              ? evento.delegation.id
              : null
          if (!delegacionId) {
            this.logError("delegacion_sin_id")
            return
          }
          this.turnoConDelegacion = true
          if (this.sinDelegacionTimer) {
            clearTimeout(this.sinDelegacionTimer)
            this.sinDelegacionTimer = null
          }
          this.encolarDelegacion(delegacionId)
          return
        }
        case "session.usage.updated": {
          return
        }
        case "session.closed": {
          if (!this.cerrando && !this.finalizada && this.iniciada) {
            const inactivoMs = Date.now() - this.ultimaActividadMs
            if (inactivoMs >= Math.max(1000, this.config.idleMs - 2000)) {
              this.motivoCierre = "inactividad"
              this.enviarCliente({ type: "voz.aviso", code: "inactividad" })
            }
          }
          this.finalizar(evento, this.motivoCierre ?? "session_closed")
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

    acumularEntrada(delta, startMs, endMs) {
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
      if (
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

    encolarDelegacion(delegationId) {
      this.colaDelegaciones = this.colaDelegaciones
        .then(() => this.procesarDelegacion(delegationId))
        .catch((error) => {
          this.logError("delegacion_cola", {
            detalle: error?.message ?? "error",
          })
        })
    }

    async procesarDelegacion(delegationId) {
      if (this.cerrando || this.finalizada) return
      const inicio = Date.now()
      const pregunta =
        this.utteranceActual.replace(/\s+/g, " ").trim() ||
        this.ultimoThinking.replace(/\s+/g, " ").trim() ||
        armarPreguntaRelay(this.fragmentosPrevios.slice(-1))

      let texto = TEXTO_RESPALDO_VOZ
      let ok = false
      let status = 0
      let fuente = "respaldo"

      if (!pregunta) {
        texto = "No alcancé a escucharte bien. ¿Me repites tu pregunta?"
        this.logError("delegacion_sin_pregunta", { delegacion_id: delegationId })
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
              delegacion_id: delegationId,
            })
          }
        } catch (error) {
          status = 0
          this.logError(
            error?.name === "AbortError"
              ? "delegacion_timeout"
              : "delegacion_fallo",
            { delegacion_id: delegationId }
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

      const enviado = this.enviarUpstream({
        type: "session.commentary.append",
        event_id: `evt_comm_${randomUUID()}`,
        delegation_id: delegationId,
        content: texto,
      })
      this.enviarCliente({
        type: "voz.delegacion",
        id: delegationId,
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
        delegacion_id: delegationId,
        commentary_enviado: enviado,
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

    solicitarCierre(motivo) {
      if (this.finalizada || this.cerrando) return
      this.cerrando = true
      this.motivoCierre = motivo
      this.onLiberarIp?.()
      this.detenerTemporizadores()
      this.abortController.abort()
      this.enviarCliente({ type: "voz.aviso", code: motivo })
      if (this.enviarUpstream({ type: "session.close" })) {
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
        if (this.enviarUpstream({ type: "session.close" })) {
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
      this.detenerTemporizadores()
      this.abortController.abort()

      const duracionMs = Date.now() - this.inicioMs
      const segundosUso = Number(eventoCierre?.usage?.seconds)
      const usageConfirmado = Number.isFinite(segundosUso) && segundosUso > 0
      const segundos = usageConfirmado
        ? segundosUso
        : Math.max(0, Math.round(duracionMs / 1000))
      const costoUsd = calcularCostoUsd(segundos)
      registrarGasto(costoUsd)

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
        delegaciones: this.delegaciones,
        audio_bytes: this.audioBytes,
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
