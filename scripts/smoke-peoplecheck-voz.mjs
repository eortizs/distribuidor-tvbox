/**
 * Smoke E2E del relay de voz de Celeste (PeopleCheck).
 *
 *   node scripts/smoke-peoplecheck-voz.mjs
 *
 * Por defecto pega al relay desplegado en esta máquina (ws://127.0.0.1:3012/voz);
 * para apuntar a otro host usa PEOPLECHECK_VOICE_RELAY_URL. Lee el token del
 * piloto y la inactividad configurada de `.env` (no imprime secretos).
 *
 * Comprueba: 401 sin token, 403 con origen ajeno, 429 con segunda sesión de
 * la misma IP, turno de texto con respuesta directa desde el contexto completo
 * (sin delegación ni «un momento») + audio, evento de costo (`voz.costo`),
 * cierre y cierre por inactividad.
 *
 * OJO: genera tráfico real contra elevenlabs/realtime-v1-max vía OpenRouter
 * Realtime (~$0.08/min + tokens; una corrida completa cuesta ~$0.10-0.15).
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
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

const relayUrl =
  process.env.PEOPLECHECK_VOICE_RELAY_URL?.trim() ||
  "ws://127.0.0.1:3012/voz"
const token = envValue("PEOPLECHECK_VOICE_PILOT_TOKEN")
const idleSegundos = Number.parseFloat(
  envValue("PEOPLECHECK_VOICE_IDLE_SECONDS", "30")
)
const ORIGIN = "https://peoplecheck.app"
const sufijo = `${Date.now() % 200}.${Math.floor(Math.random() * 200)}`

let passed = 0
function ok(nombre, detalle = "") {
  passed += 1
  console.log(`PASS  ${nombre}${detalle ? ` — ${detalle}` : ""}`)
}

function urlConToken(tok, opciones = {}) {
  if (!tok) return relayUrl
  const u = new URL(relayUrl)
  u.searchParams.set("token", tok)
  if (opciones.precalentamiento) u.searchParams.set("prewarm", "1")
  return u.toString()
}

function intentarRechazo(tok, headers) {
  return new Promise((resolve) => {
    const ws = new WebSocket(urlConToken(tok), {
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
    ws.on("open", () => fin("open"))
    ws.on("unexpected-response", (_req, res) => {
      res.resume()
      res.on("end", () => fin(res.statusCode))
      setTimeout(() => fin(res.statusCode), 500)
    })
    ws.on("error", () => fin("error"))
    setTimeout(() => fin("timeout"), 10_000)
  })
}

function conectar(ip, opciones = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(urlConToken(token, opciones), {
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

  // 1) 401 sin token (token inválido)
  const s401 = await intentarRechazo("token-invalido", {
    Origin: ORIGIN,
    "cf-connecting-ip": `${ipBase}.10`,
  })
  assert.equal(s401, 401, `esperado 401, recibido ${s401}`)
  ok("401 sin token válido", String(s401))

  // 2) 403 con origen ajeno
  const s403 = await intentarRechazo(token, {
    Origin: "https://origen-ajeno.example",
    "cf-connecting-ip": `${ipBase}.11`,
  })
  assert.equal(s403, 403, `esperado 403, recibido ${s403}`)
  ok("403 con origen ajeno", String(s403))

  // 3) Sesión válida precalentada + 429 por segunda sesión de la misma IP
  const sesion = await conectar(`${ipBase}.1`, { precalentamiento: true })
  await sesion.esperar((e) => e.type === "session.started", 20_000, "session.started")
  ok("session.started recibido (conexión precalentada)")

  // Mientras la sesión está precalentada (sin audio del usuario), el relay no
  // debe reenviar ningún audio del modelo (ElevenLabs solo emite audio en
  // respuestas activas; GPT-Live además emitía silencio continuo).
  await new Promise((r) => setTimeout(r, 700))
  assert.equal(
    sesion.eventos.some((e) => e.type === "session.output_audio.delta"),
    false,
    "no debe reenviar audio antes de que el usuario active la voz"
  )
  ok("precalentamiento no reenvía audio antes de activarse")

  const s429 = await intentarRechazo(token, {
    Origin: ORIGIN,
    "cf-connecting-ip": `${ipBase}.1`,
  })
  assert.equal(s429, 429, `esperado 429, recibido ${s429}`)
  ok("429 con segunda sesión de la misma IP", String(s429))

  // 4) Turno de texto → delegación → texto validado → audio → costos
  const silencio = Buffer.alloc(4800).toString("base64")
  const silencioTimer = setInterval(() => {
    if (sesion.ws.readyState === WebSocket.OPEN) {
      sesion.ws.send(
        JSON.stringify({ type: "session.input_audio.append", audio: silencio })
      )
    }
  }, 100)
  let transcripcionSalida = ""
  sesion.onEvento((evento) => {
    if (evento.type === "session.output_transcript.delta") {
      transcripcionSalida += evento.delta || ""
    }
  })

  await new Promise((r) => setTimeout(r, 900))
  sesion.ws.send(
    JSON.stringify({
      type: "session.thinking.append",
      content:
        "El usuario dice: «¿Cuánto cuesta PeopleCheck Lite para 15 empleados?».",
    })
  )

  // Con el contexto completo precargado, el modelo responde directo (sin
  // delegación y sin «un momento»); esperamos su transcripción de salida.
  const inicioDictado = Date.now()
  while (
    !/(374|setenta y cuatro|trescientos setenta y cuatro)/i.test(
      transcripcionSalida
    ) &&
    Date.now() - inicioDictado < 30_000
  ) {
    await new Promise((r) => setTimeout(r, 200))
  }
  assert.ok(
    /(374|setenta y cuatro|trescientos setenta y cuatro)/i.test(
      transcripcionSalida
    ),
    `el modelo no dio el precio: ${transcripcionSalida.slice(0, 300)}`
  )
  assert.ok(
    !/un momento|dame un momento|consulto|déjame revisar|permíteme/i.test(
      transcripcionSalida
    ),
    `el modelo dijo una muletilla de espera: ${transcripcionSalida.slice(0, 200)}`
  )
  assert.equal(
    sesion.eventos.some((e) => e.type === "voz.delegacion"),
    false,
    "no debe delegar en el modo con contexto completo"
  )
  ok(
    "respuesta directa con el contexto completo (sin delegación ni muletilla)",
    JSON.stringify(transcripcionSalida.slice(0, 120))
  )

  const audio = sesion.eventos.find(
    (e) => e.type === "session.output_audio.delta" && typeof e.delta === "string" && e.delta.length > 0
  )
  assert.ok(audio, "no llegó audio del modelo")
  ok("audio del modelo recibido", `${audio.delta.length} b64 chars`)

  clearInterval(silencioTimer)
  sesion.ws.send(JSON.stringify({ type: "session.close" }))
  const costo = await sesion.esperar(
    (e) => e.type === "voz.costo",
    12_000,
    "voz.costo"
  )
  assert.ok(Number(costo.segundos) > 0, `segundos inválidos: ${costo.segundos}`)
  assert.ok(Number(costo.costoUsd) > 0, `costo inválido: ${costo.costoUsd}`)
  ok("evento de costo recibido", JSON.stringify(costo))

  const fin = await sesion.esperar((e) => e.type === "voz.fin", 8_000, "voz.fin")
  assert.equal(fin.motivo, "cliente")
  await esperarCierre(sesion.ws)
  ok("cierre ordenado de la primera sesión")

  // 5) Interrupción (barge-in): el usuario habla encima de una respuesta en
  //    curso. El relay debe avisar al cliente y dejar de reenviar el audio de
  //    la respuesta cancelada hasta que arranque la del turno hablado.
  const vozPrueba = generarVozDePrueba()
  if (!vozPrueba) {
    console.log(
      "SKIP  interrupción (ffmpeg con flite no disponible en esta máquina)"
    )
  } else {
    const sesionInt = await conectar(`${ipBase}.3`)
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
      let audio = trozo
      if (hablando) {
        if (offset + trozo.length > vozPrueba.length) {
          hablando = false
        } else {
          audio = vozPrueba.subarray(offset, offset + trozo.length)
          offset += trozo.length
        }
      }
      sesionInt.ws.send(
        JSON.stringify({
          type: "session.input_audio.append",
          audio: audio.toString("base64"),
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
    // El usuario habla encima.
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

  // 6) Cierre por inactividad (otra IP para no chocar con el límite por IP)
  const sesionIdle = await conectar(`${ipBase}.2`)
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

  console.log(`\n${passed} comprobaciones del smoke de voz PeopleCheck pasaron.`)
}

main().catch((error) => {
  console.error("FAIL", error?.message ?? error)
  process.exit(1)
})
