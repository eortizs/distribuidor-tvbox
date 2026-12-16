import { unlink } from "node:fs/promises"
import path from "node:path"

import { pool } from "@/server/db"
import { runAsPlatform, runTickPerTenant } from "@/server/tenant/scheduler"
import {
  RELOJ_ENLACE_TTL_MS,
  RELOJ_INTENTOS_MAX,
  RELOJ_INTENTOS_RETENCION_DIAS,
  RELOJ_SELFIE_RETENCION_DIAS,
} from "@/lib/reloj-checador"

/*
 * Mantenimiento diario del reloj checador (tercer factor): podas de
 * `reloj_enlaces` (terminales viejos), `reloj_intentos` (180 días / tope
 * 100 000) y `reloj_selfies` (90 días; el binario se UNLINK con las rutas
 * que devuelve `podar_reloj_selfies` — la evidencia sha256 queda). Todo
 * SECURITY DEFINER fail-closed y por tenant (RLS); un fallo se registra y
 * no corta el tick. La bitácora `reloj_registros` conserva su poda por tope
 * con ancla dentro de `revisarTopeRegistros`.
 */

const ENLACE_RETENCION_DIAS = 30
const ENLACE_PODA_MAX = 5_000
const INTENTOS_PODA_MAX = RELOJ_INTENTOS_MAX

let ultimoTickAt = 0
const CADA_MS = 24 * 3_600_000

export async function relojMantenimientoTick(): Promise<void> {
  const ahora = Date.now()
  if (ahora - ultimoTickAt < CADA_MS) return
  ultimoTickAt = ahora
  try {
    await runAsPlatform(async () => {
      await runTickPerTenant(
        "core",
        async (tenantId) => {
          void tenantId
          // Enlaces terminales viejos (confirmados/vencidos/anulados).
          await pool
            .query("SELECT podar_reloj_enlaces($1, $2)", [
              ENLACE_RETENCION_DIAS,
              ENLACE_PODA_MAX,
            ])
            .catch(() => undefined)
          // Intentos rechazados: retención + tope.
          await pool
            .query("SELECT podar_reloj_intentos($1, $2)", [
              RELOJ_INTENTOS_RETENCION_DIAS,
              INTENTOS_PODA_MAX,
            ])
            .catch(() => undefined)
          // Selfies vencidas: borra filas y devuelve las rutas a unlink.
          const vencidas = await pool
            .query<{ registro_id: string; ruta_archivo: string }>(
              "SELECT registro_id::text AS registro_id, ruta_archivo FROM podar_reloj_selfies($1)",
              [RELOJ_SELFIE_RETENCION_DIAS]
            )
            .catch(() => null)
          if (vencidas) {
            for (const fila of vencidas.rows as unknown as { registro_id: string; ruta_archivo: string }[]) {
              await unlink(path.join(process.cwd(), fila.ruta_archivo)).catch(() => undefined)
            }
          }
        },
        "reloj-mantenimiento"
      )
    })
    console.info(
      JSON.stringify({
        ts: new Date().toISOString(),
        event: "reloj.mantenimiento_tick",
        enlace_ttl_s: Math.round(RELOJ_ENLACE_TTL_MS / 1000),
      })
    )
  } catch (error) {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        error: `reloj: mantenimiento: ${
          error instanceof Error ? error.message : String(error)
        }`,
      })
    )
  }
}

/** Arranque desde instrumentation: tick horario con guarda interna de 24 h. */
export function startRelojMantenimiento(): void {
  const timer = setInterval(() => {
    void relojMantenimientoTick()
  }, 3_600_000)
  // El timer no debe mantener el proceso vivo por sí solo.
  if (typeof timer === "object" && timer !== null && "unref" in timer) {
    (timer as { unref: () => void }).unref()
  }
  void relojMantenimientoTick()
}
