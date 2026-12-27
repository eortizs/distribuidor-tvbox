/**
 * Smoke E2E del relay de voz de Celeste (PeopleCheck) — plan de ahorro máximo.
 *
 *   node scripts/smoke-peoplecheck-voz.mjs
 *
 * A. Producción (ws://127.0.0.1:3012/voz; PEOPLECHECK_VOICE_RELAY_URL para
 *    otro host): rechazos baratos (401 sin token, 403 origen ajeno,
 *    prewarm → 400 precalentamiento_no_soportado) y el endpoint de config
 *    del panel con los campos nuevos.
 * B. Relay LOCAL (puerto 3013, estado propio): sesión real con el contexto
 *    REDUCIDO (contexto_chars ≤ 12,000 en el log), respuesta directa de
 *    precio (sin delegación ni muletilla), guía bajo demanda vía
 *    consultar_guia (log peoplecheck.voz_guia), interrupción y cierre por
 *    inactividad.
 * C. Relay LOCAL con tope (puerto 3014, MAX_TURNS=2): 2 respuestas →
 *    voz.limite + cierre por limite_intervenciones; la reconexión de la misma
 *    IP recibe 429 limite_intervenciones (contador durable).
 * D. Relay LOCAL con presupuesto agotado simulado (puerto 3015,
 *    MIN_BUDGET_USD=999999): upgrade → 429 presupuesto_proveedor.
 *
 * OJO: genera tráfico real contra elevenlabs/realtime-v1-max vía OpenRouter
 * (~$0.30-0.40 por corrida completa).
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import assert from "node:assert/strict"
import { execFileSync, spawn } from "node:child_process"
import { createRequire } from "node:module"

const require = createRequire(import.meta.url)
const WebSocket = require("ws")

const envFile = fs.readFileSync(new URL("../.env", import.meta.url), "utf8")
function envValue(key, fallback = "") {
  for (const line of envFile.split(/\r?\n/)) {
    if (line.startsWith(`${key}=`)) {
      let v = line.slice(key.length + 1).trim()
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1)
      }
      return v
    }
  }
  return fallback
}

/** Mapa completo KEY=VALUE del .env para arrancar relays locales. */
function envMap() {
  const mapa = {}
  for (const line of envFile.split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line)
    if (!match) continue
    let v = match[2].trim()
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1)
    }
    mapa[match[1]] = v
  }
  return mapa
}

const relayUrl =
  process.env.PEOPLECHECK_VOICE_RELAY_URL?.trim() ||
  "ws://127.0.0.1:3012/voz"
const panelUrl = (
  process.env.PEOPLECHECK_VOICE_PANEL_URL?.trim() ||
  envValue("PEOPLECHECK_VOICE_INTERNAL_URL", "http://127.0.0.1:3010")
).replace(/\/+$/, "")
const token = envValue("PEOPLECHECK_VOICE_PILOT_TOKEN")
const idleSegundos = Number.parseFloat(
  envValue("PEOPLECHECK_VOICE_IDLE_SECONDS", "12")
)
const ORIGIN = "https://peoplecheck.app"
const sufijo = `${Date.now() % 200}.${Math.floor(Math.random() * 200)}`

let passed = 0
function ok(nombre, detalle = "") {
  passed += 1
  console.log(`PASS  ${nombre}${detalle ? ` — ${detalle}` : ""}`)
}

function urlDe(base, tok, opciones = {}) {
  const u = new URL(base)
  if (tok) u.searchParams.set("token", tok)
  if (opciones.prewarm) u.searchParams.set("prewarm", "1")
  return u.toString()
}

/** Intenta un upgrade y devuelve { status, code } del rechazo (o "open"). */
function intentarRechazo(base, tok, headers) {
  return new Promise((resolve) => {
    const ws = new WebSocket(urlDe(base, tok), {
      headers,
      handshakeTimeout: 8000,
    })
    let terminado = false
    const fin = (valor) => {
      if (terminado) return
      terminado = true
      try {
        ws.terminate()
      } catch {
        // nada
      }
      resolve(valor)
    }
    ws.on("open", () => fin({ status: "open", code: null }))
    ws.on("unexpected-response", (_req, res) => {
      let cuerpo = ""
      res.on("data", (trozo) => {
        cuerpo += trozo
      })
      res.resume()
      const terminar = () => {
        let code = null
        try {
          const parsado = JSON.parse(cuerpo)
          code = parsado?.error?.code ?? null
        } catch {
          // sin cuerpo JSON
        }
        fin({ status: res.statusCode, code })
      }
      res.on("end", terminar)
      setTimeout(terminar, 800)
    })
    ws.on("error", () => fin({ status: "error", code: null }))
    setTimeout(() => fin({ status: "timeout", code: null }), 12_000)
  })
}

function conectar(base, ip, opciones = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(urlDe(base, token, opciones), {
      headers: { Origin: ORIGIN, "cf-connecting-ip": ip },
      handshakeTimeout: 10_000,
    })
    const eventos = []
    const oyentes = []
    let abierto = false
    ws.on("message", (data) => {
      let evento
      try {
        evento = JSON.parse(data.toString())
      } catch {
        return
      }
      eventos.push(evento)
      for (const oyente of [...oyentes]) oyente(evento)
    })
    ws.on("open", () => {
      abierto = true
      resolve({
        ws,
        eventos,
        onEvento(oyente) {
          oyentes.push(oyente)
          return () => {
            const i = oyentes.indexOf(oyente)
            if (i >= 0) oyentes.splice(i, 1)
          }
        },
        esperar(predicado, timeoutMs, etiqueta) {
          const existente = eventos.find(predicado)
          if (existente) return Promise.resolve(existente)
          return new Promise((resolver, rechazar) => {
            const quitar = () => {
              const i = oyentes.indexOf(oyente)
              if (i >= 0) oyentes.splice(i, 1)
            }
            const timer = setTimeout(() => {
              quitar()
              rechazar(new Error(`timeout esperando ${etiqueta}`))
            }, timeoutMs)
            const oyente = (evento) => {
              if (!predicado(evento)) return
              clearTimeout(timer)
              quitar()
              resolver(evento)
            }
            oyentes.push(oyente)
          })
        },
        cerrar() {
          try {
            ws.close(1000, "smoke")
          } catch {
            // nada
          }
        },
      })
    })
    ws.on("unexpected-response", (_req, res) => {
      res.resume()
      reject(new Error(`http ${res.statusCode}`))
    })
    ws.on("error", (error) => {
      if (!abierto) reject(error)
    })
    setTimeout(() => {
      if (!abierto) reject(new Error("timeout conectando"))
    }, 10_000)
  })
}

function esperarCierre(ws, timeoutMs = 10_000) {
  return new Promise((resolve, reject) => {
    if (ws.readyState === WebSocket.CLOSED) return resolve()
    const timer = setTimeout(() => reject(new Error("timeout cierre ws")), timeoutMs)
    ws.once("close", () => {
      clearTimeout(timer)
      resolve()
    })
  })
}

/** Pregunta por texto (thinking.append) y espera la transcripción de salida. */
async function preguntarPorTexto(sesion, pregunta, patronRespuesta, timeoutMs = 30_000) {
  let transcripcionSalida = ""
  const quitar = sesion.onEvento((evento) => {
    if (evento.type === "session.output_transcript.delta") {
      transcripcionSalida += evento.delta || ""
    }
  })
  sesion.ws.send(
    JSON.stringify({
      type: "session.thinking.append",
      content: `El usuario dice: «${pregunta}».`,
    })
  )
  const inicio = Date.now()
  while (
    !patronRespuesta.test(transcripcionSalida) &&
    Date.now() - inicio < timeoutMs
  ) {
    await new Promise((r) => setTimeout(r, 200))
  }
  quitar()
  return transcripcionSalida
}

/** Arranca un relay LOCAL con env propio y devuelve { proceso, url, logs }. */
function arrancarRelayLocal(puerto, overrides, archivoEstado) {
  const base = envMap()
  const env = {
    ...process.env,
    VOICE_MODEL_PEOPLECHECK: base.VOICE_MODEL_PEOPLECHECK,
    OPENROUTER_API_KEY_PEOPLECHECK:
      base.OPENROUTER_API_KEY_PEOPLECHECK || base.OPENROUTER_API_KEY,
    PEOPLECHECK_VOICE_SECRET: base.PEOPLECHECK_VOICE_SECRET,
    PEOPLECHECK_VOICE_ENABLED: "on",
    PEOPLECHECK_VOICE_PILOT_TOKEN: base.PEOPLECHECK_VOICE_PILOT_TOKEN,
    PEOPLECHECK_VOICE_INTERNAL_URL:
      base.PEOPLECHECK_VOICE_INTERNAL_URL || "http://127.0.0.1:3010",
    PEOPLECHECK_VOICE_ID: base.PEOPLECHECK_VOICE_ID,
    PEOPLECHECK_VOICE_PORT: String(puerto),
    PEOPLECHECK_VOICE_STATE_FILE: archivoEstado,
    ...overrides,
  }
  const logs = []
  const proceso = spawn(
    process.execPath,
    [new URL("../services/peoplecheck-voz/index.mjs", import.meta.url).pathname],
    { env, stdio: ["ignore", "pipe", "pipe"] }
  )
  const capturar = (trozo) => {
    for (const linea of trozo.toString().split(/\r?\n/)) {
      if (linea.trim()) logs.push(linea)
    }
  }
  proceso.stdout.on("data", capturar)
  proceso.stderr.on("data", capturar)
  const url = `ws://127.0.0.1:${puerto}/voz`
  return { proceso, url, logs }
}

async function esperarRelayListo(relay, timeoutMs = 10_000) {
  const inicio = Date.now()
  while (Date.now() - inicio < timeoutMs) {
    if (relay.logs.some((l) => l.includes("peoplecheck.voz_relay_iniciado"))) {
      return true
    }
    if (relay.proceso.exitCode !== null) return false
    await new Promise((r) => setTimeout(r, 150))
  }
  return false
}

function detenerRelay(relay) {
  try {
    relay.proceso.kill("SIGTERM")
  } catch {
    // nada
  }
}

/**
 * Voz sintética (PCM16 a 24 kHz) para hablar encima de una respuesta: se
 * genera con ffmpeg + flite. Sin esa herramienta la fase de interrupción se
 * omite (el resto del smoke sigue igual).
 */
function generarVozDePrueba() {
  const archivo = path.join(
    os.tmpdir(),
    `peoplecheck-voz-smoke-${process.pid}.raw`
  )
  try {
    execFileSync(
      "ffmpeg",
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-f",
        "lavfi",
        "-i",
        "flite=text='Hello, excuse me, I have another question about the prices':voice=slt",
        "-ar",
        "24000",
        "-ac",
        "1",
        "-f",
        "s16le",
        archivo,
      ],
      { stdio: "ignore", timeout: 20_000 }
    )
    const buf = fs.readFileSync(archivo)
    return buf.length > 4800 * 5 ? buf : null
  } catch {
    return null
  } finally {
    try {
      fs.rmSync(archivo, { force: true })
    } catch {
      // nada
    }
  }
}

async function esperarCondicion(condicion, timeoutMs) {
  const inicio = Date.now()
  while (!condicion() && Date.now() - inicio < timeoutMs) {
    await new Promise((r) => setTimeout(r, 150))
  }
  return condicion()
}

async function main() {
  if (!token) {
    throw new Error("Falta PEOPLECHECK_VOICE_PILOT_TOKEN en .env para el smoke.")
  }
  const ipBase = `10.77.${sufijo}`

  /* ------------------------- A. Producción (barato) ------------------------ */

  // 1) 401 sin token (token inválido)
  const r401 = await intentarRechazo(relayUrl, "token-invalido", {
    Origin: ORIGIN,
    "cf-connecting-ip": `${ipBase}.10`,
  })
  assert.equal(r401.status, 401, `esperado 401, recibido ${r401.status}`)
  ok("401 sin token válido", String(r401.status))

  // 2) 403 con origen ajeno
  const r403 = await intentarRechazo(relayUrl, token, {
    Origin: "https://origen-ajeno.example",
    "cf-connecting-ip": `${ipBase}.11`,
  })
  assert.equal(r403.status, 403, `esperado 403, recibido ${r403.status}`)
  ok("403 con origen ajeno", String(r403.status))

  // 3) prewarm rechazado: ninguna sesión ociosa (ahorro máximo)
  const rPre = await intentarRechazo(relayUrl, token, {
    Origin: ORIGIN,
    "cf-connecting-ip": `${ipBase}.12`,
  })
  // prewarm va en la URL, no en headers: petición dedicada
  const rPrewarm = await new Promise((resolve) => {
    const ws = new WebSocket(urlDe(relayUrl, token, { prewarm: true }), {
      headers: { Origin: ORIGIN, "cf-connecting-ip": `${ipBase}.12` },
      handshakeTimeout: 8000,
    })
    let terminado = false
    const fin = (valor) => {
      if (terminado) return
      terminado = true
      try {
        ws.terminate()
      } catch {
        // nada
      }
      resolve(valor)
    }
    ws.on("open", () => fin({ status: "open", code: null }))
    ws.on("unexpected-response", (_req, res) => {
      let cuerpo = ""
      res.on("data", (t) => {
        cuerpo += t
      })
      res.resume()
      const terminar = () => {
        let code = null
        try {
          code = JSON.parse(cuerpo)?.error?.code ?? null
        } catch {
          // nada
        }
        fin({ status: res.statusCode, code })
      }
      res.on("end", terminar)
      setTimeout(terminar, 800)
    })
    ws.on("error", () => fin({ status: "error", code: null }))
    setTimeout(() => fin({ status: "timeout", code: null }), 10_000)
  })
  assert.equal(rPrewarm.status, 400, `prewarm esperado 400, recibido ${rPrewarm.status}`)
  assert.equal(rPrewarm.code, "precalentamiento_no_soportado", rPrewarm.code)
  ok("prewarm rechazado con 400 precalentamiento_no_soportado")
  assert.notEqual(rPre.status, 429, `colisión inesperada: ${rPre.status}`)

  // 4) Config del panel con los campos nuevos (limiteIntervenciones,
  //    whatsappUrl, bloqueado).
  const cfgResp = await fetch(`${panelUrl}/api/peoplecheck/voz/config`, {
    headers: { "x-forwarded-host": "peoplecheck.app" },
    cache: "no-store",
  })
  assert.equal(cfgResp.status, 200, `config esperado 200, recibido ${cfgResp.status}`)
  const cfg = await cfgResp.json().catch(() => null)
  assert.ok(cfg && typeof cfg === "object", "config sin cuerpo JSON")
  assert.equal(cfg.enabled, true, "config.enabled")
  assert.equal(
    Number.isFinite(cfg.limiteIntervenciones) && cfg.limiteIntervenciones >= 1,
    true,
    `limiteIntervenciones inválido: ${cfg.limiteIntervenciones}`
  )
  assert.ok(
    typeof cfg.whatsappUrl === "string" &&
      cfg.whatsappUrl.startsWith("https://wa.me/"),
    `whatsappUrl inválido: ${cfg.whatsappUrl}`
  )
  assert.ok(
    cfg.bloqueado === null ||
      ["limite_intervenciones", "presupuesto_agotado", "presupuesto_proveedor"].includes(
        cfg.bloqueado
      ),
    `bloqueado inválido: ${cfg.bloqueado}`
  )
  ok(
    "config del panel con campos nuevos",
    JSON.stringify({
      limiteIntervenciones: cfg.limiteIntervenciones,
      whatsappUrl: cfg.whatsappUrl,
      bloqueado: cfg.bloqueado,
    })
  )

  /* -------------- B. Relay LOCAL: contexto reducido y tool guia ------------- */

  const estadoLocal = path.join(os.tmpdir(), `voz-smoke-estado-${process.pid}.json`)
  try {
    fs.rmSync(estadoLocal, { force: true })
  } catch {
    // nada
  }
  const relay = arrancarRelayLocal(3013, {}, estadoLocal)
  try {
    assert.ok(
      await esperarRelayListo(relay),
      "el relay local no arrancó (revisa su log)"
    )
    ok("relay local arriba (puerto 3013)")

    // 5) Sesión de precio con el contexto REDUCIDO.
    const sesion = await conectar(relay.url, `${ipBase}.1`)
    await sesion.esperar((e) => e.type === "session.started", 20_000, "session.started")
    ok("session.started en relay local")

    // El log de inicio debe reportar el contexto reducido (≤ 12,000 chars).
    await esperarCondicion(
      () =>
        relay.logs.some(
          (l) =>
            l.includes("peoplecheck.voz_sesion") &&
            l.includes('"fase":"inicio"') &&
            l.includes("contexto_chars")
        ),
      5_000
    )
    const lineaInicio = relay.logs.find(
      (l) => l.includes("peoplecheck.voz_sesion") && l.includes('"fase":"inicio"')
    )
    assert.ok(lineaInicio, "sin log de inicio de sesión")
    const inicioLog = JSON.parse(lineaInicio)
    assert.equal(inicioLog.modo, "contexto_reducido", inicioLog.modo)
    assert.ok(
      inicioLog.contexto_chars > 500 && inicioLog.contexto_chars <= 12_000,
      `contexto_chars fuera de rango: ${inicioLog.contexto_chars}`
    )
    ok(
      "contexto reducido precargado",
      `contexto_chars=${inicioLog.contexto_chars}`
    )

    const silencio = Buffer.alloc(4800).toString("base64")
    const silencioTimer = setInterval(() => {
      if (sesion.ws.readyState === WebSocket.OPEN) {
        sesion.ws.send(
          JSON.stringify({ type: "session.input_audio.append", audio: silencio })
        )
      }
    }, 100)

    // 6) Precio directo desde el contexto reducido (sin delegación).
    const respuestaPrecio = await preguntarPorTexto(
      sesion,
      "¿Cuánto cuesta PeopleCheck Lite para 15 empleados?",
      /(374|setenta y cuatro|trescientos setenta y cuatro)/i
    )
    assert.ok(
      /(374|setenta y cuatro|trescientos setenta y cuatro)/i.test(respuestaPrecio),
      `el modelo no dio el precio: ${respuestaPrecio.slice(0, 300)}`
    )
    assert.ok(
      !/un momento|dame un momento|consulto|déjame revisar|permíteme/i.test(
        respuestaPrecio
      ),
      `el modelo dijo una muletilla de espera: ${respuestaPrecio.slice(0, 200)}`
    )
    assert.equal(
      sesion.eventos.some((e) => e.type === "voz.delegacion"),
      false,
      "no debe delegar con el contexto reducido de precios"
    )
    ok(
      "precio directo sin delegación ni muletilla",
      JSON.stringify(respuestaPrecio.slice(0, 120))
    )

    const audio = sesion.eventos.find(
      (e) =>
        e.type === "session.output_audio.delta" &&
        typeof e.delta === "string" &&
        e.delta.length > 0
    )
    assert.ok(audio, "no llegó audio del modelo")
    ok("audio del modelo recibido", `${audio.delta.length} b64 chars`)

    // Deja asentar la respuesta anterior (audio y response.done) antes del
    // turno siguiente: una pregunta lanzada a mitad de respuesta no dispara
    // la tool de forma fiable.
    await new Promise((r) => setTimeout(r, 3_000))

    // 7) Guía bajo demanda: pregunta legal → la tool consultar_guia trae el
    //    contenido del panel (log peoplecheck.voz_guia) o la respuesta cita la
    //    guía sin inventar.
    const respuestaGuia = await preguntarPorTexto(
      sesion,
      "¿Qué dice nuestra guía sobre la libreta de asistencia cuando hay una demanda laboral?",
      /(libreta|demanda|784|setecientos ochenta y cuatro|registro)/i,
      45_000
    )
    assert.ok(
      !/un momento|dame un momento|consulto|déjame revisar|permíteme/i.test(
        respuestaGuia
      ),
      `muletilla en la guía: ${respuestaGuia.slice(0, 200)}`
    )
    const guiaEnLog = relay.logs.find((l) => l.includes("peoplecheck.voz_guia"))
    if (guiaEnLog) {
      const guiaLog = JSON.parse(guiaEnLog)
      assert.equal(guiaLog.ok, true, `tool de guía falló: ${guiaEnLog}`)
      assert.match(guiaLog.slug, /^[a-z0-9-]+$/, guiaLog.slug)
      ok("guía bajo demanda vía consultar_guia", `slug=${guiaLog.slug} ok=${guiaLog.ok}`)
    } else {
      assert.ok(
        /(libreta|demanda|registro)/i.test(respuestaGuia),
        `ni tool de guía ni respuesta sobre la guía (transcripción: ${respuestaGuia.slice(0, 250) || "(vacía)"})`
      )
      console.log(
        "WARN  el modelo respondió la guía sin tool (se acepta, pero revisar prompt)"
      )
    }
    assert.equal(
      sesion.eventos.some((e) => e.type === "voz.delegacion"),
      false,
      "no debe delegar en el flujo normal con contexto reducido"
    )
    ok("sin voz.delegacion en el flujo normal")

    clearInterval(silencioTimer)
    sesion.ws.send(JSON.stringify({ type: "session.close" }))
    const costo = await sesion.esperar(
      (e) => e.type === "voz.costo",
      12_000,
      "voz.costo"
    )
    assert.ok(Number(costo.segundos) > 0, `segundos inválidos: ${costo.segundos}`)
    ok("evento de costo recibido", JSON.stringify(costo))
    const fin = await sesion.esperar((e) => e.type === "voz.fin", 8_000, "voz.fin")
    assert.equal(fin.motivo, "cliente")
    await esperarCierre(sesion.ws)
    ok("cierre ordenado de la sesión de precio")

    // 8) Interrupción (barge-in) contra el relay local.
    const vozPrueba = generarVozDePrueba()
    if (!vozPrueba) {
      console.log(
        "SKIP  interrupción (ffmpeg con flite no disponible en esta máquina)"
      )
    } else {
      const sesionInt = await conectar(relay.url, `${ipBase}.3`)
      await sesionInt.esperar(
        (e) => e.type === "session.started",
        20_000,
        "session.started interrupción"
      )
      const trozo = Buffer.alloc(4800)
      let hablando = false
      let offset = 0
      const bomba = setInterval(() => {
        if (sesionInt.ws.readyState !== WebSocket.OPEN) return
        let audioTrozo = trozo
        if (hablando) {
          if (offset + trozo.length > vozPrueba.length) {
            hablando = false
          } else {
            audioTrozo = vozPrueba.subarray(offset, offset + trozo.length)
            offset += trozo.length
          }
        }
        sesionInt.ws.send(
          JSON.stringify({
            type: "session.input_audio.append",
            audio: audioTrozo.toString("base64"),
          })
        )
      }, 100)

      await new Promise((r) => setTimeout(r, 900))
      sesionInt.ws.send(
        JSON.stringify({
          type: "session.thinking.append",
          content:
            "El usuario dice: «Explícame con mucho detalle cómo funciona un reloj checador y qué exige la ley».",
        })
      )
      assert.ok(
        await esperarCondicion(
          () => sesionInt.eventos.some((e) => e.type === "session.output_audio.delta"),
          25_000
        ),
        "no llegó audio de la respuesta que se va a interrumpir"
      )
      hablando = true
      offset = 0
      assert.ok(
        await esperarCondicion(
          () => sesionInt.eventos.some((e) => e.type === "voz.interrupcion"),
          15_000
        ),
        "el relay no avisó la interrupción"
      )
      const idxInt = sesionInt.eventos.findIndex(
        (e) => e.type === "voz.interrupcion"
      )
      const interrupcion = sesionInt.eventos[idxInt]
      ok(
        "interrupción avisada al cliente",
        JSON.stringify({
          motivo: interrupcion.motivo,
          audio_ms: interrupcion.audio_ms,
        })
      )
      const posteriores = sesionInt.eventos.slice(idxInt + 1)
      const idxSiguiente = posteriores.findIndex(
        (e) => e.type === "voz.respuesta_iniciada"
      )
      const ventana =
        idxSiguiente === -1 ? posteriores : posteriores.slice(0, idxSiguiente)
      assert.equal(
        ventana.some((e) => e.type === "session.output_audio.delta"),
        false,
        "reenvió audio de la respuesta interrumpida"
      )
      ok("no se reenvía audio de la respuesta interrumpida")
      assert.ok(
        await esperarCondicion(
          () =>
            sesionInt.eventos
              .slice(idxInt + 1)
              .some((e) => e.type === "voz.respuesta_iniciada"),
          20_000
        ),
        "no arrancó la respuesta del turno hablado"
      )
      ok("el turno hablado arranca una respuesta nueva")
      clearInterval(bomba)
      sesionInt.ws.send(JSON.stringify({ type: "session.close" }))
      await sesionInt.esperar(
        (e) => e.type === "voz.fin",
        12_000,
        "voz.fin interrupción"
      )
      await esperarCierre(sesionInt.ws)
      ok("cierre ordenado de la sesión de interrupción")
    }

    // 9) Cierre por inactividad (otra IP para no chocar con el límite por IP).
    const sesionIdle = await conectar(relay.url, `${ipBase}.2`)
    await sesionIdle.esperar((e) => e.type === "session.started", 20_000, "session.started idle")
    const avisoIdle = await sesionIdle.esperar(
      (e) => e.type === "voz.aviso" && e.code === "inactividad",
      idleSegundos * 1000 + 15_000,
      "aviso inactividad"
    )
    assert.equal(avisoIdle.code, "inactividad")
    await sesionIdle.esperar((e) => e.type === "voz.fin", 12_000, "voz.fin idle")
    await esperarCierre(sesionIdle.ws)
    ok("cierre por inactividad", `${idleSegundos}s`)
  } finally {
    detenerRelay(relay)
    await new Promise((r) => setTimeout(r, 500))
  }

  /* ------------- C. Relay LOCAL con tope de intervenciones (2) ------------- */

  const estadoTope = path.join(os.tmpdir(), `voz-smoke-tope-${process.pid}.json`)
  try {
    fs.rmSync(estadoTope, { force: true })
  } catch {
    // nada
  }
  const relayTope = arrancarRelayLocal(
    3014,
    { PEOPLECHECK_VOICE_MAX_TURNS: "2", PEOPLECHECK_VOICE_IDLE_SECONDS: "25" },
    estadoTope
  )
  try {
    assert.ok(
      await esperarRelayListo(relayTope),
      "el relay local de tope no arrancó"
    )
    const ipTope = `${ipBase}.21`
    const sesionTope = await conectar(relayTope.url, ipTope)
    await sesionTope.esperar(
      (e) => e.type === "session.started",
      20_000,
      "session.started tope"
    )
    const silencioTope = setInterval(() => {
      if (sesionTope.ws.readyState === WebSocket.OPEN) {
        sesionTope.ws.send(
          JSON.stringify({
            type: "session.input_audio.append",
            audio: Buffer.alloc(4800).toString("base64"),
          })
        )
      }
    }, 100)

    // Dos preguntas; el modelo puede redactar los montos con ligera variación,
    // así que la señal determinista es el CONTADOR de respuestas iniciadas
    // (voz.respuesta_iniciada), no el texto.
    const respuestasIniciadas = () =>
      sesionTope.eventos.filter((e) => e.type === "voz.respuesta_iniciada").length
    sesionTope.ws.send(
      JSON.stringify({
        type: "session.thinking.append",
        content:
          "El usuario dice: «¿Cuánto cuesta Lite para 12 empleados?».",
      })
    )
    assert.ok(
      await esperarCondicion(() => respuestasIniciadas() >= 1, 40_000),
      "la primera respuesta del tope no arrancó"
    )
    ok("primera respuesta del tope iniciada")
    await new Promise((r) => setTimeout(r, 1_000))
    sesionTope.ws.send(
      JSON.stringify({
        type: "session.thinking.append",
        content: "El usuario dice: «¿Y Pro para 12 empleados?».",
      })
    )
    assert.ok(
      await esperarCondicion(() => respuestasIniciadas() >= 2, 45_000),
      "la segunda respuesta del tope no arrancó"
    )
    ok("segunda respuesta del tope iniciada")

    // Tras la 2.ª respuesta: voz.limite y cierre con motivo
    // limite_intervenciones (la respuesta puede seguir hablando unos segundos
    // después de su transcript: se espera el fin, no el transcript).
    const finTope = await sesionTope.esperar(
      (e) => e.type === "voz.fin",
      60_000,
      "voz.fin tope"
    )
    assert.equal(finTope.motivo, "limite_intervenciones", finTope.motivo)
    const limite = sesionTope.eventos.find((e) => e.type === "voz.limite")
    assert.ok(limite, "voz.limite no llegó antes del fin")
    assert.ok(Number(limite.max) >= 2, `voz.limite sin max: ${limite.max}`)
    ok(
      "tope de intervenciones: voz.limite + cierre",
      `max=${limite.max} motivo=${finTope.motivo}`
    )
    clearInterval(silencioTope)
    await esperarCierre(sesionTope.ws)

    // La reconexión de la MISMA IP recibe 429 con el código del tope.
    const rTope = await intentarRechazo(relayTope.url, token, {
      Origin: ORIGIN,
      "cf-connecting-ip": ipTope,
    })
    assert.equal(rTope.status, 429, `esperado 429, recibido ${rTope.status}`)
    assert.equal(rTope.code, "limite_intervenciones", rTope.code)
    ok("429 limite_intervenciones al reconectar con el tope agotado")

    // El estado durable quedó escrito: un relay nuevo con el MISMO archivo
    // hereda el contador (un reinicio no regala cuota).
    const crudoEstado = fs.readFileSync(estadoTope, "utf8")
    const parsadoEstado = JSON.parse(crudoEstado)
    const usadas = Object.values(parsadoEstado.contadores ?? {})
    assert.ok(
      usadas.some((n) => Number(n) >= 2),
      `estado durable sin conteo: ${crudoEstado}`
    )
    ok(
      "estado durable persiste el contador",
      JSON.stringify(parsadoEstado.contadores)
    )
  } finally {
    detenerRelay(relayTope)
    await new Promise((r) => setTimeout(r, 500))
  }

  /* ---------- D. Relay LOCAL con presupuesto de proveedor agotado ---------- */

  const estadoPresu = path.join(os.tmpdir(), `voz-smoke-presu-${process.pid}.json`)
  try {
    fs.rmSync(estadoPresu, { force: true })
  } catch {
    // nada
  }
  const relayPresu = arrancarRelayLocal(
    3015,
    { PEOPLECHECK_VOICE_MIN_BUDGET_USD: "999999" },
    estadoPresu
  )
  try {
    assert.ok(
      await esperarRelayListo(relayPresu),
      "el relay local de presupuesto no arrancó"
    )
    const rPresu = await intentarRechazo(relayPresu.url, token, {
      Origin: ORIGIN,
      "cf-connecting-ip": `${ipBase}.31`,
    })
    if (rPresu.status === 429 && rPresu.code === "presupuesto_proveedor") {
      ok("429 presupuesto_proveedor con pre-chequeo de OpenRouter")
    } else if (rPresu.status === "open") {
      console.log(
        "SKIP  pre-chequeo de presupuesto no decidió (consulta a OpenRouter falló; fail-open esperado)"
      )
    } else {
      assert.fail(
        `presupuesto_proveedor esperado, recibido ${rPresu.status} ${rPresu.code}`
      )
    }
  } finally {
    detenerRelay(relayPresu)
    await new Promise((r) => setTimeout(r, 500))
  }

  for (const archivo of [estadoLocal, estadoTope, estadoPresu]) {
    try {
      fs.rmSync(archivo, { force: true })
    } catch {
      // nada
    }
  }

  console.log(`\n${passed} comprobaciones del smoke de voz PeopleCheck pasaron.`)
}

main().catch((error) => {
  console.error("FAIL", error?.message ?? error)
  process.exit(1)
})
