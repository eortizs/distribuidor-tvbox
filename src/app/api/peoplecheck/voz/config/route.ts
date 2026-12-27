import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"

import { NextResponse, connection, type NextRequest } from "next/server"

import {
  SALES_WA_TEXT,
  salesWaUrlConNumero,
  salesWhatsappNumber,
} from "@/lib/peoplecheck-site"
import { esFlagVozActiva } from "@/lib/peoplecheck-voz"
import { resolveTenantHost } from "@/server/tenant/hosts"

/*
 * GET /api/peoplecheck/voz/config — configuración pública del micrófono de
 * Celeste en peoplecheck.app. Solo se sirve en el host de peoplecheck.app
 * (el matcher del proxy excluye /api, así que el host se comprueba aquí).
 * No expone el token del piloto ni ninguna clave: únicamente si la voz está
 * encendida, si el cliente necesita presentar token, el tope de
 * intervenciones por visitante y el enlace de WhatsApp para continuar con un
 * asesor (null sin número configurado).
 *
 * `bloqueado` es ADVERTIDO (el relay es quien impone los límites): los
 * navegadores no pueden leer el código HTTP de un upgrade WebSocket
 * rechazado, así que el cliente consulta aquí la razón real cuando la
 * conexión falla. Lee el MISMO archivo de estado durable que escribe el relay
 * (storage/peoplecheck-voz/estado.json) y el presupuesto restante de
 * OpenRouter (caché 60 s). Cualquier fallo → bloqueado null (fail-open: el
 * relay sigue imponiendo el corte real).
 */

/** Espejo del formato de `services/peoplecheck-voz/lib.mjs` (estado durable). */
interface EstadoVozDisco {
  dia: string
  contadores: Record<string, number>
  gastoUsd: number
}

const ESTADO_RELAY_RUTA = "storage/peoplecheck-voz/estado.json"
const PROVEEDOR_CACHE_TTL_MS = 60_000

const g = globalThis as unknown as {
  __peoplecheckVozProveedor?: { restante: number | null; ts: number }
}

function maxTurnosConfigurados(): number {
  const bruto = Number.parseInt(
    process.env.PEOPLECHECK_VOICE_MAX_TURNS ?? "6",
    10
  )
  return Number.isFinite(bruto) && bruto >= 1 ? bruto : 6
}

function diarioUsdConfigurado(): number {
  const bruto = Number.parseFloat(process.env.PEOPLECHECK_VOICE_DAILY_USD ?? "3")
  return Number.isFinite(bruto) && bruto > 0 ? bruto : 3
}

function minBudgetUsdConfigurado(): number {
  const bruto = Number.parseFloat(
    process.env.PEOPLECHECK_VOICE_MIN_BUDGET_USD ?? "0.50"
  )
  return Number.isFinite(bruto) && bruto >= 0 ? bruto : 0.5
}

function claveDiaCdmx(fecha = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Mexico_City",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(fecha)
}

function ipDeRequest(request: NextRequest): string {
  const cf = request.headers.get("cf-connecting-ip")
  if (cf?.trim()) return cf.trim()
  const xff = request.headers.get("x-forwarded-for")
  if (xff?.trim()) {
    const ultimo = xff.split(",").map((p) => p.trim()).filter(Boolean).pop()
    if (ultimo) return ultimo
  }
  return request.headers.get("x-real-ip")?.trim() || "unknown"
}

function huellaIpPanel(ip: string): string {
  return createHash("sha256").update(ip, "utf8").digest("hex").slice(0, 12)
}

/** Lee el estado durable del relay (solo lectura; fallo → null). */
function leerEstadoVozDisco(): EstadoVozDisco | null {
  try {
    const crudo = fs.readFileSync(
      path.resolve(process.cwd(), ESTADO_RELAY_RUTA),
      "utf8"
    )
    const parsado = JSON.parse(crudo) as unknown
    if (!parsado || typeof parsado !== "object") return null
    const bruto = parsado as {
      dia?: unknown
      contadores?: unknown
      gastoUsd?: unknown
    }
    if (typeof bruto.dia !== "string") return null
    const contadores: Record<string, number> = {}
    if (bruto.contadores && typeof bruto.contadores === "object") {
      for (const [clave, valor] of Object.entries(bruto.contadores)) {
        if (/^[a-f0-9]{12}$/.test(clave) && typeof valor === "number") {
          contadores[clave] = valor
        }
      }
    }
    const gastoUsd = typeof bruto.gastoUsd === "number" ? bruto.gastoUsd : 0
    return { dia: bruto.dia, contadores, gastoUsd }
  } catch {
    return null
  }
}

/** Presupuesto restante de OpenRouter (null = no determinado; fail-open). */
async function presupuestoProveedorRestante(): Promise<number | null> {
  const ahora = Date.now()
  const cache = g.__peoplecheckVozProveedor
  if (cache && ahora - cache.ts < PROVEEDOR_CACHE_TTL_MS) return cache.restante
  const apiKey =
    (process.env.OPENROUTER_API_KEY_PEOPLECHECK ?? "").trim() ||
    (process.env.OPENROUTER_API_KEY ?? "").trim()
  if (!apiKey) return null
  try {
    const respuesta = await fetch("https://openrouter.ai/api/v1/key", {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(5000),
      cache: "no-store",
    })
    if (!respuesta.ok) throw new Error(`http_${respuesta.status}`)
    const json = (await respuesta.json().catch(() => null)) as {
      data?: {
        effective_budget?: { remaining_usd?: unknown }
        limit_remaining?: unknown
      }
    } | null
    const directo = Number(json?.data?.effective_budget?.remaining_usd)
    const restante = Number.isFinite(directo)
      ? directo
      : Number.isFinite(Number(json?.data?.limit_remaining))
        ? Number(json?.data?.limit_remaining)
        : null
    g.__peoplecheckVozProveedor = { restante, ts: ahora }
    return restante
  } catch {
    return null
  }
}

function hostDePeticion(request: NextRequest): string {
  const raw =
    request.headers.get("x-forwarded-host")?.split(",")[0] ??
    request.headers.get("host") ??
    ""
  return raw.split(":")[0]?.trim().toLowerCase() ?? ""
}

export async function GET(request: NextRequest) {
  await connection()

  if (resolveTenantHost(hostDePeticion(request)).kind !== "peoplecheck") {
    return new NextResponse("Not Found", {
      status: 404,
      headers: { "Cache-Control": "no-store" },
    })
  }

  const enabled = esFlagVozActiva(process.env.PEOPLECHECK_VOICE_ENABLED)
  const requiereToken =
    (process.env.PEOPLECHECK_VOICE_PILOT_TOKEN ?? "").trim().length > 0
  const maxTurnos = maxTurnosConfigurados()
  const whatsappUrl = salesWaUrlConNumero(
    salesWhatsappNumber(),
    SALES_WA_TEXT.voz
  )

  let bloqueado: string | null = null
  if (enabled) {
    const estado = leerEstadoVozDisco()
    if (estado && estado.dia === claveDiaCdmx()) {
      const usadas = estado.contadores[huellaIpPanel(ipDeRequest(request))] ?? 0
      if (usadas >= maxTurnos) {
        bloqueado = "limite_intervenciones"
      } else if (estado.gastoUsd >= diarioUsdConfigurado()) {
        bloqueado = "presupuesto_agotado"
      }
    }
    if (!bloqueado && minBudgetUsdConfigurado() > 0) {
      const restante = await presupuestoProveedorRestante()
      if (restante !== null && restante < minBudgetUsdConfigurado()) {
        bloqueado = "presupuesto_proveedor"
      }
    }
  }

  return NextResponse.json(
    {
      enabled,
      requiereToken,
      limiteIntervenciones: maxTurnos,
      whatsappUrl,
      bloqueado,
    },
    { headers: { "Cache-Control": "no-store" } }
  )
}
