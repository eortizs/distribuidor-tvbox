import { connection } from "next/server"

import { requireApiUser, unauthorizedResponse } from "@/server/auth/api"
import { isOwnerRole } from "@/server/auth/types"
import { errorResponse } from "@/server/http"
import { pool } from "@/server/db"
import { permitirReloj } from "@/server/reloj-checador/rate"

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * GET /api/reloj-checador/selfie/[registroId]
 *
 * Sirve el JPEG de la selfie de UN registro de la bitácora. Alcance de la
 * bitácora: propietario → todo el tenant; sucursal → SOLO sus registros
 * (misma regla de `listarBitacora({ soloUserId })`). 404 sin oráculo para
 * ids ajenos/inexistentes o binario purgado (la evidencia sha256 queda en
 * la fila del registro). Tope 12/min por usuario. Con sesión.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ registroId: string }> }
) {
  try {
    await connection()
    const user = await requireApiUser("core")
    if (!user) return unauthorizedResponse()
    if (!permitirReloj(user.id, "mapa")) {
      return Response.json(
        { ok: false, error: { code: "limite_selfies", message: "Demasiadas peticiones; espera un momento." } },
        { status: 429 }
      )
    }
    const { registroId } = await params
    if (!UUID_RE.test(registroId)) {
      return new Response("No encontrado", { status: 404 })
    }

    const fila = await pool.query(
      `SELECT s.ruta, s.bytes
         FROM reloj_selfies s
         JOIN reloj_registros r ON r.id = s.registro_id
        WHERE s.registro_id = $1::uuid
          ${isOwnerRole(user.role) ? "" : "AND r.user_id = $2::uuid"}
        LIMIT 1`,
      isOwnerRole(user.role) ? [registroId] : [registroId, user.id]
    )
    const meta = fila.rows[0] as { ruta: string; bytes: number } | undefined
    if (!meta) {
      return new Response("No encontrado", { status: 404 })
    }
    const { readFile } = await import("node:fs/promises")
    const path = await import("node:path")
    let binario: Buffer
    try {
      binario = await readFile(path.join(process.cwd(), meta.ruta))
    } catch {
      // Purga del binario (90 días): la evidencia hash sobrevive.
      return new Response("No encontrado", { status: 404 })
    }
    return new Response(new Uint8Array(binario), {
      status: 200,
      headers: {
        "Content-Type": "image/jpeg",
        "Cache-Control": "private, max-age=300",
        "X-Content-Type-Options": "nosniff",
      },
    })
  } catch (error) {
    return errorResponse(error)
  }
}
