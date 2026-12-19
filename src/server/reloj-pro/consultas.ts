import { pool } from "@/server/db"
import { fechaCdmx, folioCorto, horaCdmx } from "@/lib/reloj-checador"

/*
 * Lecturas nuevas de la API de dispositivos «Reloj Checador Pro» sobre las
 * tablas existentes del reloj (SOLO SELECT: `reloj_registros` sigue
 * apéndice-solo y su escritor único es `insertarRegistroConCadena`).
 * `listarBitacora` no filtra por `message_id`, así que la resolución del
 * `solicitudId` (idempotencia de la cola de la app) necesita estas dos
 * lecturas propias; ambas corren bajo RLS (el caller envuelve en
 * `runWithTenant`).
 */

export interface RegistroPorSolicitud {
  id: string
  folio: string
  punto: string | null
  metodo: string
  registradoAt: string
  fechaCdmx: string
  horaCdmx: string
}

/**
 * El registro del PROPIO usuario nacido de una `solicitudId` (viaja como
 * `message_id`): devuelve folio y hora para resolver un `ya_registrado` de
 * un reintento sin duplicar el registro. Acotado por RLS y por usuario.
 */
export async function obtenerRegistroPorSolicitud(
  userId: string,
  solicitudId: string
): Promise<RegistroPorSolicitud | null> {
  const result = await pool.query(
    `SELECT r.id, r.registrado_at, r.metodo, p.nombre AS punto_nombre
       FROM reloj_registros r
       LEFT JOIN reloj_puntos_acceso p ON p.id = r.punto_acceso_id
      WHERE r.user_id = $1::uuid
        AND r.message_id = $2
      LIMIT 1`,
    [userId, solicitudId]
  )
  const row = result.rows[0] as
    | {
        id: unknown
        registrado_at: unknown
        metodo: unknown
        punto_nombre: unknown
      }
    | undefined
  if (!row) return null
  const registradoAt = new Date(String(row.registrado_at)).toISOString()
  const fila = {
    id: String(row.id),
    folio: folioCorto(String(row.id)),
    punto:
      typeof row.punto_nombre === "string" && row.punto_nombre.length > 0
        ? row.punto_nombre
        : null,
    metodo: String(row.metodo),
    registradoAt,
    fechaCdmx: fechaCdmx(registradoAt),
    horaCdmx: horaCdmx(registradoAt),
  }
  return fila
}

/**
 * Usuarios CON registro en el rango absoluto (SELECT DISTINCT user_id):
 * alimenta el «sin registrar hoy» del resumen del dueño — `FilaBitacora`
 * no lleva `user_id`, así que el cruce no puede salir del listado.
 */
export async function usuariosConRegistroEnRango(
  desdeIso: string,
  hastaIso: string
): Promise<Set<string>> {
  const result = await pool.query(
    `SELECT DISTINCT user_id
       FROM reloj_registros
      WHERE registrado_at >= $1
        AND registrado_at < $2
        AND user_id IS NOT NULL`,
    [desdeIso, hastaIso]
  )
  return new Set(result.rows.map((row) => String((row as { user_id: unknown }).user_id)))
}
