import http from "node:http"
import fs from "node:fs"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { createRequire } from "node:module"

import {
  HERRAMIENTA_CONSULTAR,
  HERRAMIENTA_GUIA,
  MODELO_VOZ,
  TARIFA_ACTIVA_USD_MIN,
  TEXTO_RESPALDO_VOZ,
  URL_OPENROUTER_REALTIME,
  VOZ_PREDETERMINADA,
  EVENTOS_ACTIVIDAD_UPSTREAM,
  SILENCIO_ENTRADA_B64,
  ESTANCAMIENTO_GRACIA_MS,
  ESTANCAMIENTO_TRAS_MS,
  MAX_REANUDACIONES_POR_RESPUESTA,
  TEXTO_REANUDAR,
  transcripcionPareceCompleta,
  armarPreguntaRelay,
  calcularCostoUsd,
  cargarEstadoContadores,
  claveDiaCdmx,
  construirSessionUpdate,
  construirTruncate,
  debeInterrumpir,
  esFlagActiva,
  esToolConocida,
  tieneContenidoParaDelegar,
  huellaIp,
  instruccionesCeleste,
  ipDeUpgrade,
  leerPresupuestoProveedor,
  normalizarModeloVoz,
  normalizarSlugGuia,
  nuevoEstadoContadores,
  origenPermitido,
  origenesPermitidos,
  puedeIntervenir,
  silenciarEntradaDuranteRespuesta,
  palabrasDeContenido,
  podarContadores,
  registrarIntervencion,
  segundosAudioBase64,
  serializarEstadoContadores,
  tokensIguales,
  validarMensajeCliente,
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

const MAX_SESIONES_CONCURRENTES = 5
const MAX_CONEXIONES_POR_MINUTO = 10
const MAX_AUDIO_BYTES_POR_SESION = 15_000_000
const MAX_TEXTO_PENSADO = 600
const DELEGACION_TIMEOUT_MS = 8000
const GUIA_TIMEOUT_MS = 8000
const SIN_DELEGACION_MS = 3000
const PING_MS = 20_000
const CIERRE_GRACIA_MS = 1500
const MAX_PAYLOAD_CLIENTE = 256 * 1024
const PROVEEDOR_TTL_MS = 60_000
const ESTADO_RUTA_DEFAULT = "storage/peoplecheck-voz/estado.json"

function numeroConfig(env, clave, defecto, { minimo = 0, entero = false } = {}) {
  const bruto = entero
    ? Number.parseInt(env[clave] ?? String(defecto), 10)
    : Number.parseFloat(env[clave] ?? String(defecto))
  return Number.isFinite(bruto) && bruto >= minimo ? bruto : defecto
}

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
      numeroConfig(env, "PEOPLECHECK_VOICE_MAX_MINUTES", 2, { minimo: 1 }) *
      60_000,
    idleMs:
      numeroConfig(env, "PEOPLECHECK_VOICE_IDLE_SECONDS", 12, { minimo: 1 }) *
      1000,
    dailyUsd: numeroConfig(env, "PEOPLECHECK_VOICE_DAILY_USD", 3, {
      minimo: 1,
    }),
    // Tope de costo por sesión: al alcanzarlo se cierra en caliente.
    maxSesionUsd: numeroConfig(env, "PEOPLECHECK_VOICE_MAX_SESSION_USD", 0.2, {
      minimo: 0,
    }),
    // Pre-chequeo del presupuesto restante de OpenRouter antes del upgrade.
    minBudgetUsd: numeroConfig(env, "PEOPLECHECK_VOICE_MIN_BUDGET_USD", 0.5, {
      minimo: 0,
    }),
    // Tope de intervenciones (respuestas iniciadas) por visitante al día.
    maxTurnos: numeroConfig(env, "PEOPLECHECK_VOICE_MAX_TURNS", 6, {
      minimo: 1,
      entero: true,
    }),
    // Estado durable de límites (intervenciones por visitante + gasto diario).
    stateFile:
      (env.PEOPLECHECK_VOICE_STATE_FILE ?? "").trim() || ESTADO_RUTA_DEFAULT,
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

  // Estado de conexiones en memoria (se reinicia con el proceso).
  const sesionesPorIp = new Map()
  const intentosPorIp = new Map()
  const sesiones = new Set()
  let sesionesActivas = 0
  let contextoCache = { data: null, ts: 0 }
  const CONTEXTO_TTL_MS = 60_000
  let presupuestoProveedorCache = { valor: null, ts: 0 }

  /*
   * Estado DURABLE de límites (intervenciones por visitante + gasto del día):
   * vive en storage/peoplecheck-voz/estado.json para que un reinicio del
   * proceso no regale cuota. Escritura atómica (tmp + rename); si el disco no
   * se puede leer/escribir se degrada a memoria sin romper el arranque.
   */
  let estadoLmites = (() => {
    try {
      const crudo = fs.readFileSync(config.stateFile, "utf8")
      const cargado = cargarEstadoContadores(crudo, claveDiaCdmx())
      if (cargado) return cargado
    } catch {
      // sin archivo o ilegible: memoria
    }
    return nuevoEstadoContadores(claveDiaCdmx())
  })()
  let estadoDiscoOk = true
  let guardadoTimer = null

  function guardarEstadoSync() {
    if (guardadoTimer) {
      clearTimeout(guardadoTimer)
      guardadoTimer = null
    }
    if (!estadoDiscoOk) return
    try {
      fs.mkdirSync(path.dirname(config.stateFile), { recursive: true })
      const tmp = `${config.stateFile}.tmp`
      fs.writeFileSync(tmp, serializarEstadoContadores(estadoLmites))
      fs.renameSync(tmp, config.stateFile)
    } catch (error) {
      estadoDiscoOk = false
      logError("peoplecheck.voz_error", {
        codigo: "estado_persistencia",
        detalle: error instanceof Error ? error.message : "error",
      })
    }
  }

  function guardarEstado() {
    if (guardadoTimer) return
    guardadoTimer = setTimeout(guardarEstadoSync, 400)
    guardadoTimer.unref?.()
  }

  function estadoHoy() {
    const dia = claveDiaCdmx()
    if (estadoLmites.dia !== dia) {
      estadoLmites = nuevoEstadoContadores(dia)
      guardarEstado()
    }
    return estadoLmites
  }

  /**
   * Precarga el conocimiento vigente REDUCIDO de peoplecheck.app desde el
   * panel (Tabla Oficial, notas, promo, rutas e índice de guías ~12k chars;
   * el detalle de cada guía se pide bajo demanda con la herramienta
   * consultar_guia). Se cachea 60 s; si falla se usa la última copia o, sin
   * ella, el relay cae al modo delegación por turno.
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
        `${sesionConfig.internalUrl}/api/peoplecheck/voz/contexto?modo=reducido`,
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

  /**
   * Presupuesto restante de la cuenta OpenRouter (pre-chequeo del upgrade).
   * Caché 60 s; fallo de la consulta → null (fail-open: el corte real lo
   * aplica OpenRouter al conectar). NUNCA se loguea la clave ni la respuesta.
   */
  async function presupuestoProveedorRestante() {
    const ahora = Date.now()
    if (
      presupuestoProveedorCache.valor !== null &&
      ahora - presupuestoProveedorCache.ts < PROVEEDOR_TTL_MS
    ) {
      return presupuestoProveedorCache.valor
    }
    const controlador = new AbortController()
    const timer = setTimeout(() => controlador.abort(), 5000)
    timer.unref?.()
    try {
      const respuesta = await fetch("https://openrouter.ai/api/v1/key", {
        headers: { Authorization: `Bearer ${config.openrouterKey}` },
        signal: controlador.signal,
      })
      if (!respuesta.ok) throw new Error(`http_${respuesta.status}`)
      const json = await respuesta.json().catch(() => null)
      const restante = leerPresupuestoProveedor(json)
      presupuestoProveedorCache = { valor: restante, ts: ahora }
      return restante
    } catch (error) {
      logError("peoplecheck.voz_error", {
        codigo: "presupuesto_proveedor_fallo",
        detalle: error instanceof Error ? error.message : "error",
      })
      return null
    } finally {
      clearTimeout(timer)
    }
  }

  function registrarGasto(costoUsd) {
    const st = estadoHoy()
    st.gastoUsd = Math.round((st.gastoUsd + (Number(costoUsd) || 0)) * 1e6) / 1e6
    guardarEstado()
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
    constructor({ cliente, ip, config: sesionConfig }) {
      this.cliente = cliente
      this.ip = ip
      this.ipHash = huellaIp(ip)
      this.config = sesionConfig
      this.id = `voz-${randomUUID().slice(0, 8)}`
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
      // Ventana de picos recientes del micrófono (~12 chunks ≈ 0.4 s): al
      // cortar por barge-in se reporta el máximo en `voz_interrupcion` para
      // distinguir voz real de eco residual del altavoz.
      this.picosRecientes = []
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
      // Últimos caracteres del transcript de la respuesta: si terminan con
      // puntuación de cierre, la respuesta ya está completa aunque el upstream
      // no mande response.done (silenciarEntradaDuranteRespuesta y
      // verificarEstancamiento lo distinguen).
      this.respuestaTextoCola = ""
      // Reanudación ante estancamiento (ver verificarEstancamiento).
      this.respuestaIniciadaMs = null
      this.ultimoSalidaMs = null
      this.reanudaciones = 0
      this.reanudacionEnVuelo = false
      // Interrupción (barge-in): el usuario habla encima de Celeste.
      this.respuestaActiva = false
      this.itemAsistenteId = null
      this.audioReenviadoSeg = 0
      this.ultimoAudioMs = null
      this.interrumpido = false
      this.interrupcionEnviada = false
      // Contador de intervenciones de ESTA sesión (respuestas iniciadas,
      // incluyendo continuaciones de herramienta e interrumpidas). El tope
      // diario por visitante vive en el estado durable compartido.
      this.respuestasIniciadas = 0
      this.limiteAvisado = false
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

    /**
     * Corte de la respuesta en curso SOLO para caminos que no son barge-in:
     * el tope de intervenciones (response.created con la sesión agotada) y el
     * respaldo si el upstream cancela por su cuenta. Las interrupciones por
     * habla del usuario quedaron CANCELADAS por orden del dueño (2026-12-27):
     * el micrófono viaja silenciado al upstream mientras Celeste responde
     * (silenciarEntradaDuranteRespuesta), así que Celeste siempre termina su
     * párrafo.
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
      this.enviarCliente({
        type: "voz.interrupcion",
        motivo,
        audio_ms: audioEndMs,
      })
      if (truncate) this.enviarUpstream(truncate)
      logEvento("peoplecheck.voz_interrupcion", {
        sesion: this.id,
        motivo,
        audio_ms: audioEndMs,
        truncado: Boolean(truncate),
        // Pico del micrófono en la última ventana (~0.4 s): voz real suele
        // pasar de ~900 (umbral de la compuerta anti-eco del cliente); un
        // valor bajo con motivo `habla_usuario` delata eco del altavoz.
        pico_reciente: this.picosRecientes.length
          ? Math.max(...this.picosRecientes)
          : -1,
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

    // Avisa al navegador UNA sola vez que el visitante alcanzó el tope de
    // intervenciones del día: el micrófono queda bloqueado hasta el día
    // siguiente (sin frase de despedida hablada: el aviso es solo texto).
    avisarLimite() {
      if (this.limiteAvisado) return
      this.limiteAvisado = true
      this.enviarCliente({ type: "voz.limite", max: this.config.maxTurnos })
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
          guiaBajoDemanda: true,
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
        // Modo delegación (respaldo sin contexto): solo consultar_informacion.
        // Modo contexto reducido: consultar_guia (detalle bajo demanda) +
        // consultar_informacion (datos fuera del contexto).
        const herramientas = this.usandoDelegacion
          ? [HERRAMIENTA_CONSULTAR]
          : [HERRAMIENTA_GUIA, HERRAMIENTA_CONSULTAR]
        this.enviarUpstream(
          construirSessionUpdate({
            voz: this.config.voiceId,
            instrucciones: this.instrucciones,
            tools: herramientas,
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
        this.chunksEntrada += 1
        const pico = picoPcm16Base64(mensaje.audio)
        this.picosRecientes.push(pico)
        if (this.picosRecientes.length > 12) this.picosRecientes.shift()
        if (this.chunksEntrada <= 3 || this.chunksEntrada % 20 === 0) {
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
        // Dúplex mitad (orden del dueño, 2026-12-27): mientras Celeste
        // responde — y en la ventana posterior al último audio reenviado,
        // mientras el cliente termina de reproducir la ráfaga que ya le
        // llegó — el micrófono NO llega al upstream: viaja como silencio para
        // que su detector de voz no cancele la respuesta a media frase. Con
        // Celeste callada el audio pasa intacto (turnos normales).
        const silenciar = silenciarEntradaDuranteRespuesta({
          respuestaActiva: this.respuestaActiva,
          msDesdeUltimoAudio:
            this.ultimoAudioMs === null
              ? null
              : Date.now() - this.ultimoAudioMs,
        })
        this.enviarUpstream({
          type: "input_audio_buffer.append",
          audio: silenciar ? SILENCIO_ENTRADA_B64 : mensaje.audio,
        })
        return
      }
      if (mensaje.type === "session.playback.ping") {
        // La cola del cliente aún suena: actividad de voz. Sin log (llega
        // cada pocos segundos durante toda la reproducción).
        this.marcarActividad()
        return
      }
      if (mensaje.type === "session.thinking.append") {
        this.ultimoThinking = mensaje.content.slice(0, MAX_TEXTO_PENSADO)
        // Turno de texto de prueba (smoke): entra como item y se pide la
        // respuesta explícitamente (sin audio no hay VAD que la dispare).
        // Si la respuesta anterior sigue activa (el transcript termina antes
        // que el audio), se cancela primero: un response.create sobre una
        // respuesta activa rebota con
        // `conversation_already_has_active_response` y el turno queda mudo.
        if (this.respuestaActiva) {
          this.enviarUpstream({ type: "response.cancel" })
        }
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
      // Actividad de voz centralizada: todo evento del upstream en la lista
      // (incluidos los deltas de AUDIO de la respuesta) mantiene viva la
      // sesión; el resto (keepalive, costo por tiempo, rate limits) no.
      // REGLA: este bloque es el ÚNICO reinicio del temporizador de
      // inactividad durante la sesión (fuera de session.created y de las
      // herramientas); dejarlo vacío hace que la sesión muera a los 12 s de
      // abrirse, a mitad de respuesta.
      if (EVENTOS_ACTIVIDAD_UPSTREAM.has(evento.type)) {
        this.marcarActividad()
      }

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
            modo: this.usandoDelegacion ? "delegacion" : "contexto_reducido",
            contexto_huella: this.contextoHuella ?? undefined,
            contexto_chars: this.contextoChars,
            max_turnos: this.config.maxTurnos,
          })
          return
        }
        case "conversation.item.input_audio_transcription.completed": {
          // La transcripción del interlocutor llega como item completo (no hay
          // deltas parciales en el esquema GA); el cliente la muestra igual.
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
          if (evento.type === "input_audio_buffer.speech_started") {
            logEvento("peoplecheck.voz_habla_detectada", {
              sesion: this.id,
              chunks_entrada: this.chunksEntrada,
              pico_entrada: this.picoEntrada,
            })
            // INTERRUPCIONES CANCELADAS (orden del dueño, 2026-12-27): el
            // barge-in quedó retirado — Celeste SIEMPRE termina su párrafo.
            // El micrófono ya viaja silenciado al upstream mientras responde
            // (dúplex mitad en el envío de entrada), así que este evento no
            // debería dispararse; si llega, solo se registra.
          }
          // El usuario empezó (o cerró) un turno nuevo mientras una llamada
          // de función corre: la continuación con response.create se salta
          // para no hablar encima del turno nuevo.
          this.turnoNuevoTrasLlamada = true
          return
        }
        case "response.created": {
          // Tope de intervenciones por visitante: si ya se alcanzó (p. ej. una
          // continuación huérfana tras el corte), se corta SIN reenviar audio
          // ni texto y se cierra de inmediato.
          if (this.respuestasIniciadas >= this.config.maxTurnos) {
            this.interrumpido = true
            this.interrupcionEnviada = true
            this.interrumpirRespuesta("limite_intervenciones")
            this.avisarLimite()
            this.solicitarCierre("limite_intervenciones")
            return
          }
          const esReanudacion = this.reanudacionEnVuelo
          this.respuestasIniciadas += 1
          const st = estadoHoy()
          if (!esReanudacion) {
            const usadas = registrarIntervencion(st, this.ipHash)
            guardarEstado()
            logEvento("peoplecheck.voz_intervencion", {
              sesion: this.id,
              ip_hash: this.ipHash,
              n: usadas,
              max: this.config.maxTurnos,
            })
          } else {
            // Continuación de una respuesta estancada: es la MISMA respuesta
            // y NO consume el tope diario de intervenciones del visitante.
            logEvento("peoplecheck.voz_reanudacion_aceptada", {
              sesion: this.id,
              reanudaciones: this.reanudaciones,
            })
          }
          this.reanudacionEnVuelo = false
          this.respuestaTextoChars = 0
          this.respuestaAudioChars = 0
          this.respuestaActiva = true
          this.respuestaIniciadaMs = Date.now()
          this.ultimoSalidaMs = null
          if (!esReanudacion) this.reanudaciones = 0
          this.interrumpido = false
          this.interrupcionEnviada = false
          this.itemAsistenteId = null
          this.audioReenviadoSeg = 0
          // El cliente vuelve a aceptar audio de salida tras una interrupción.
          this.enviarCliente({ type: "voz.respuesta_iniciada" })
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
          const responseId =
            typeof evento.response_id === "string" ? evento.response_id : null
          const nombreEvento =
            typeof evento.name === "string" ? evento.name : ""
          if (
            !responseId ||
            typeof evento.call_id !== "string" ||
            !esToolConocida(nombreEvento)
          ) {
            this.logError("llamada_desconocida", {
              name: nombreEvento || "(sin)",
            })
            // La herramienta desconocida se responde con un resultado vacío
            // para que la sesión no quede atascada esperando su output.
            if (typeof evento.call_id === "string") {
              this.enviarUpstream({
                type: "conversation.item.create",
                event_id: `evt_result_${randomUUID()}`,
                item: {
                  type: "function_call_output",
                  call_id: evento.call_id,
                  output: "Ese dato no lo tengo disponible.",
                },
              })
              if (!this.turnoNuevoTrasLlamada) {
                this.enviarUpstream({ type: "response.create" })
              }
            }
            return
          }
          this.llamadasPendientes.set(responseId, {
            callId: evento.call_id,
            name: nombreEvento,
            arguments:
              typeof evento.arguments === "string" ? evento.arguments : "",
          })
          this.turnoNuevoTrasLlamada = false
          return
        }
        case "response.done": {
          this.respuestaActiva = false
          this.respuestaIniciadaMs = null
          this.reanudaciones = 0
          this.reanudacionEnVuelo = false
          const responseId =
            typeof evento.response?.id === "string" ? evento.response.id : null
          const status = evento.response?.status
          // Diagnóstico: por qué terminó la respuesta (completed / cancelled
          // / …). Los cortes «a mitad de párrafo» se distinguen aquí: cancelled
          // sin voz.interrupcion previa = el upstream la cerró por su cuenta.
          logEvento("peoplecheck.voz_respuesta_done", {
            sesion: this.id,
            status: String(status ?? "(sin)"),
            texto_chars: this.respuestaTextoChars,
            audio_chars: this.respuestaAudioChars,
            interrumpido: this.interrumpido,
          })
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
          if (!llamada) {
            // Respuesta completada SIN llamada de función: si fue la última
            // intervención permitida, se cierra con el aviso de tope.
            if (
              status === "completed" &&
              this.respuestasIniciadas >= this.config.maxTurnos &&
              !this.cerrando &&
              !this.finalizada
            ) {
              this.avisarLimite()
              this.solicitarCierre("limite_intervenciones")
            }
            return
          }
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
          // Respuesta interrumpida: su texto ya no se reenvía (el cliente
          // publica lo que alcanzó a decir).
          if (this.interrumpido) return
          const delta = typeof evento.delta === "string" ? evento.delta : ""
          if (delta) {
            this.respuestaTextoChars += delta.length
            this.respuestaTextoCola =
              (this.respuestaTextoCola + delta).slice(-240)
            this.ultimoSalidaMs = Date.now()
            this.enviarCliente({
              type: "session.output_transcript.delta",
              delta,
            })
          }
          return
        }
        case "response.output_audio.delta":
        case "response.audio.delta": {
          // Los deltas solo llegan durante una respuesta activa (no hay flujo
          // continuo de silencio como en GPT-Live) y SÍ cuentan como actividad
          // (EVENTOS_ACTIVIDAD_UPSTREAM, marcado arriba en alMensajeUpstream):
          // el audio de un párrafo largo sigue transmitiéndose sin transcript
          // nuevo y, sin contarlos, la inactividad (12 s) cortaba la sesión a
          // mitad de respuesta.
          // Respuesta interrumpida: el audio que siga llegando pertenece a la
          // respuesta cancelada y el usuario ya no debe escucharlo.
          if (this.interrumpido) return
          const delta = typeof evento.delta === "string" ? evento.delta : ""
          if (delta) {
            this.respuestaAudioChars += delta.length
            this.audioReenviadoSeg += segundosAudioBase64(delta)
            this.ultimoAudioMs = Date.now()
            this.ultimoSalidaMs = Date.now()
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
          // Cortes en caliente: tope de costo por sesión y presupuesto diario
          // agotado (además del rechazo en el upgrade). Se envía el aviso y se
          // cierra con la gracia existente.
          if (
            !this.cerrando &&
            !this.finalizada &&
            this.config.maxSesionUsd > 0 &&
            costo >= this.config.maxSesionUsd
          ) {
            this.enviarCliente({ type: "voz.aviso", code: "costo_sesion" })
            this.solicitarCierre("costo_sesion")
            return
          }
          if (
            !this.cerrando &&
            !this.finalizada &&
            estadoHoy().gastoUsd >= this.config.dailyUsd
          ) {
            this.enviarCliente({ type: "voz.aviso", code: "presupuesto_agotado" })
            this.solicitarCierre("presupuesto_agotado")
            return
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
          // Diagnóstico: tipos de evento del upstream que el relay no maneja
          // explícitamente (una respuesta que se detiene sin response.done se
          // distingue aquí).
          logEvento("peoplecheck.voz_upstream_sin_manejo", {
            sesion: this.id,
            tipo: String(evento.type ?? "(sin tipo)").slice(0, 80),
          })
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

    /**
     * Cola común de resultados de herramienta: entra como
     * `function_call_output` y el modelo lo dice con `response.create`
     * (salvo que el usuario ya haya arrancado un turno nuevo hablando).
     */
    entregarResultadoTool(llamada, texto) {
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
      return { salidaEnviada, continuacion }
    }

    async procesarDelegacion(llamada) {
      if (this.cerrando || this.finalizada) return
      if (llamada.name === HERRAMIENTA_GUIA.name) {
        return this.procesarGuia(llamada)
      }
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
      const { salidaEnviada, continuacion } = this.entregarResultadoTool(
        llamada,
        texto
      )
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

    /**
     * Guía del blog bajo demanda (contexto reducido): trae el contenido
     * completo del panel (SIN LLM) y lo entrega como resultado de herramienta
     * para que Celeste lo resuma en voz. Sin evento al cliente: la burbuja se
     * llena con la transcripción de la propia respuesta.
     */
    async procesarGuia(llamada) {
      if (this.cerrando || this.finalizada) return
      const inicio = Date.now()
      let slugBruto = ""
      try {
        const args = JSON.parse(llamada.arguments || "{}")
        if (typeof args?.slug === "string") slugBruto = args.slug
      } catch {
        // Argumentos malformados: slug vacío → guía sin texto
      }
      const slug = normalizarSlugGuia(slugBruto)
      let texto = TEXTO_RESPALDO_VOZ
      let ok = false
      let status = 0
      if (!slug) {
        texto =
          "No identifiqué la guía solicitada. Responde con lo que tienes en el contexto o indica que no tienes ese detalle."
        this.logError("guia_slug_invalido", { call_id: llamada.callId })
      } else {
        const controlador = new AbortController()
        const onSessionAbort = () => controlador.abort()
        this.abortController.signal.addEventListener("abort", onSessionAbort, {
          once: true,
        })
        const timer = setTimeout(() => controlador.abort(), GUIA_TIMEOUT_MS)
        try {
          const respuesta = await fetch(
            `${this.config.internalUrl}/api/peoplecheck/voz/guia?slug=${encodeURIComponent(slug)}`,
            {
              headers: {
                "x-peoplecheck-voz-secret": this.config.secreto,
              },
              signal: controlador.signal,
            }
          )
          status = respuesta.status
          const json = await respuesta.json().catch(() => null)
          const cuerpo = json?.data?.texto
          if (respuesta.ok && typeof cuerpo === "string" && cuerpo.trim()) {
            const titulo =
              typeof json?.data?.titulo === "string"
                ? `${json.data.titulo}\n\n`
                : ""
            texto = `${titulo}${cuerpo.trim()}`
            ok = true
          } else {
            this.logError("guia_respuesta_invalida", {
              status: respuesta.status,
              slug,
              call_id: llamada.callId,
            })
          }
        } catch (error) {
          status = 0
          this.logError(
            error?.name === "AbortError" ? "guia_timeout" : "guia_fallo",
            { slug, call_id: llamada.callId }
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
      const { salidaEnviada, continuacion } = this.entregarResultadoTool(
        llamada,
        texto
      )
      this.delegaciones += 1
      this.marcarActividad()
      logEvento("peoplecheck.voz_guia", {
        sesion: this.id,
        slug: slug ?? "(invalido)",
        ok,
        status,
        chars: texto.length,
        call_id: llamada.callId,
        salida_enviada: salidaEnviada,
        continuacion_enviada: continuacion,
        ms: Date.now() - inicio,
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
          return
        }
        this.verificarEstancamiento()
      }, 1000)
      this.timers.idle.unref?.()
    }

    /**
     * El upstream a veces DEJA DE GENERAR a mitad de respuesta (los deltas se
     * cortan sin response.done, sin error y sin cancelación — 2026-12-27).
     * Con las interrupciones canceladas, Celeste SIEMPRE debe terminar su
     * párrafo: al detectar el estancamiento se pide continuar exactamente
     * donde se quedó, con un item de texto que el visitante jamás escucha.
     */
    verificarEstancamiento() {
      if (
        !this.respuestaActiva ||
        this.interrumpido ||
        this.reanudacionEnVuelo ||
        this.respuestaIniciadaMs === null ||
        this.reanudaciones >= MAX_REANUDACIONES_POR_RESPUESTA
      ) {
        return
      }
      if (Date.now() - this.respuestaIniciadaMs < ESTANCAMIENTO_GRACIA_MS) {
        return
      }
      const ultimaSalida =
        this.ultimoSalidaMs === null
          ? this.respuestaIniciadaMs
          : this.ultimoSalidaMs
      if (Date.now() - ultimaSalida < ESTANCAMIENTO_TRAS_MS) return
      // El upstream no manda response.done: si el transcript terminó con
      // puntuación de cierre, la respuesta ya está completa — el silencio es
      // el fin natural, no un estancamiento (no se reanuda ni se habla de más).
      if (transcripcionPareceCompleta(this.respuestaTextoCola)) {
        logEvento("peoplecheck.voz_respuesta_completa_silencio", {
          sesion: this.id,
          texto_chars: this.respuestaTextoChars,
          audio_chars: this.respuestaAudioChars,
        })
        this.respuestaIniciadaMs = null
        this.respuestaActiva = false
        return
      }
      this.reanudaciones += 1
      this.reanudacionEnVuelo = true
      logEvento("peoplecheck.voz_reanudacion", {
        sesion: this.id,
        n: this.reanudaciones,
        texto_chars: this.respuestaTextoChars,
        audio_chars: this.respuestaAudioChars,
        cola: this.respuestaTextoCola.slice(-60),
      })
      this.enviarUpstream({
        type: "conversation.item.create",
        event_id: `evt_reanudar_${randomUUID()}`,
        item: {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text: TEXTO_REANUDAR }],
        },
      })
      this.enviarUpstream({ type: "response.create" })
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
        respuestas_iniciadas: this.respuestasIniciadas,
        presupuesto_dia_usd: Math.round(estadoHoy().gastoUsd * 1e6) / 1e6,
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

  server.on("upgrade", async (req, socket, head) => {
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
    // SIN precalentamiento: ninguna sesión se abre sin uso (cada una ociosa
    // cuesta ~$0.04). El cliente debe abrir la sesión al pulsar el micrófono.
    if (url.searchParams.get("prewarm") === "1") {
      rechazarUpgrade(
        socket,
        400,
        "precalentamiento_no_soportado",
        "El precalentamiento de sesiones ya no está soportado."
      )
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
    // Tope de intervenciones por visitante (contador durable, día CDMX).
    const ipHash = huellaIp(ip)
    if (!puedeIntervenir(estadoHoy(), ipHash, config.maxTurnos)) {
      logEvento("peoplecheck.voz_limite_upgrade", {
        ip_hash: ipHash,
        max: config.maxTurnos,
        usadas: Number(estadoHoy().contadores[ipHash] ?? 0),
      })
      rechazarUpgrade(
        socket,
        429,
        "limite_intervenciones",
        "Alcanzaste el límite de voz por hoy."
      )
      return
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
    if (estadoHoy().gastoUsd >= config.dailyUsd) {
      rechazarUpgrade(
        socket,
        429,
        "presupuesto_agotado",
        "El servicio de voz alcanzó su límite diario."
      )
      return
    }
    // Pre-chequeo del presupuesto restante de OpenRouter: evita abrir sesiones
    // que el proveedor va a rechazar por presupuesto agotado.
    if (config.minBudgetUsd > 0) {
      const restante = await presupuestoProveedorRestante()
      if (restante !== null && restante < config.minBudgetUsd) {
        rechazarUpgrade(
          socket,
          429,
          "presupuesto_proveedor",
          "La voz no tiene presupuesto disponible por ahora."
        )
        return
      }
    }

    sesionesPorIp.set(ip, "reservando")
    sesionesActivas += 1
    let reservada = true
    try {
      wss.handleUpgrade(req, socket, head, (cliente) => {
        reservada = false
        const sesion = new SesionVoz({
          cliente,
          ip,
          config,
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
      tope_sesion_usd: config.maxSesionUsd,
      minimo_proveedor_usd: config.minBudgetUsd,
      max_turnos: config.maxTurnos,
      estado_durable: estadoDiscoOk,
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
    // Flush del estado durable antes de salir (gasto e intervenciones).
    guardarEstadoSync()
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
