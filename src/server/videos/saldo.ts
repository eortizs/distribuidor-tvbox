/**
 * Saldo de la cuenta de fal para el módulo Videos.
 *
 * Lectura CACHEADA (60 s) para no golpear fal en cada sondeo de la UI;
 * `forzar` la salta (el cliente la usa al terminar un turno y en el botón
 * «Actualizar»). Las lecturas concurrentes comparten una sola petición.
 *
 * Nunca lanza: cualquier fallo se traduce a un estado que la UI sabe
 * mostrar («sin permiso», «sin clave», «error»). La clave jamás se loguea.
 */

import {
  interpretarSaldoFal,
  VIDEO_SALDO_CACHE_MS,
  VIDEO_SALDO_FORZADO_MAX,
} from "@/lib/videos"
import { FalError, leerSaldoCuenta } from "@/server/videos/fal"

export type SaldoEstado = "ok" | "sin_permiso" | "no_configurado" | "error"

export interface SaldoCuenta {
  estado: SaldoEstado
  saldoUsd: number | null
  moneda: string | null
  username: string | null
  /** ISO de la última lectura EXITOSA (null si nunca se pudo leer). */
  consultadoAt: string | null
}

interface CacheSaldo {
  valor: SaldoCuenta | null
  expira: number
  promesa: Promise<SaldoCuenta> | null
}

const globalForSaldo = globalThis as typeof globalThis & {
  __videosSaldo?: CacheSaldo
  __videosSaldoForzado?: Map<string, { count: number; resetAt: number }>
}

function cache(): CacheSaldo {
  globalForSaldo.__videosSaldo ??= { valor: null, expira: 0, promesa: null }
  return globalForSaldo.__videosSaldo
}

function logEvent(event: string, data: Record<string, unknown>): void {
  console.info(JSON.stringify({ ts: new Date().toISOString(), event, ...data }))
}

function estadoDeError(error: unknown): SaldoEstado {
  if (!(error instanceof FalError)) return "error"
  if (
    error.code === "saldo_sin_permiso" ||
    error.code === "agente_sin_permiso"
  ) {
    return "sin_permiso"
  }
  if (
    error.code === "saldo_no_configurado" ||
    error.code === "agente_no_configurado"
  ) {
    return "no_configurado"
  }
  return "error"
}

const SIN_SALDO: SaldoCuenta = {
  estado: "error",
  saldoUsd: null,
  moneda: null,
  username: null,
  consultadoAt: null,
}

async function consultar(): Promise<SaldoCuenta> {
  try {
    const payload = await leerSaldoCuenta()
    const saldo = interpretarSaldoFal(payload)
    if (!saldo) {
      logEvent("videos.saldo_error", { code: "saldo_ilegible" })
      return SIN_SALDO
    }
    return {
      estado: "ok",
      saldoUsd: saldo.saldoUsd,
      moneda: saldo.moneda,
      username: saldo.username,
      consultadoAt: new Date().toISOString(),
    }
  } catch (error) {
    logEvent("videos.saldo_error", {
      code: error instanceof FalError ? error.code : "desconocido",
      upstream_status: error instanceof FalError ? error.upstreamStatus : null,
    })
    return { ...SIN_SALDO, estado: estadoDeError(error) }
  }
}

/** Saldo vigente de la cuenta de fal (cacheado; `forzar` salta la caché). */
export async function obtenerSaldoCuenta(options?: {
  forzar?: boolean
}): Promise<SaldoCuenta> {
  const estado = cache()
  if (!options?.forzar && estado.valor && estado.expira > Date.now()) {
    return estado.valor
  }
  if (estado.promesa) return estado.promesa
  const promesa = consultar()
  estado.promesa = promesa
  try {
    const valor = await promesa
    estado.valor = valor
    estado.expira = Date.now() + VIDEO_SALDO_CACHE_MS
    return valor
  } finally {
    estado.promesa = null
  }
}

/**
 * Tope de lecturas forzadas por usuario (6/min): el botón «Actualizar» no
 * puede convertirse en un martilleo a fal.
 */
export function puedeForzarSaldo(userId: string): boolean {
  const ahora = Date.now()
  const buckets = (globalForSaldo.__videosSaldoForzado ??= new Map())
  if (buckets.size > 1000) {
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= ahora) buckets.delete(key)
    }
  }
  const bucket = buckets.get(userId)
  if (!bucket || bucket.resetAt <= ahora) {
    buckets.set(userId, { count: 1, resetAt: ahora + 60_000 })
    return true
  }
  bucket.count += 1
  return bucket.count <= VIDEO_SALDO_FORZADO_MAX
}
