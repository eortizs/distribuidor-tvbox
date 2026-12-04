import { readFile } from "node:fs/promises"

import { requireApiUser, unauthorizedResponse } from "@/server/auth/api"
import { isOwnerRole } from "@/server/auth/types"
import { errorResponse } from "@/server/http"
import { getPaymentOrder } from "@/server/links-pago/repository"
import { itemsDeNota } from "@/server/nota-digital/repository"
import { generarTicketDeNota } from "@/server/tickets/nota"
import { AppError } from "@/server/umejson/types"

export const instant = false

/**
 * TICKET DE COMPRA de un pedido (módulo Pedidos) para el panel: la MISMA
 * imagen JPEG que el pagador recibe por WhatsApp cuando su depósito se
 * concilia (`src/server/tickets/nota.ts`, fuente única de las dos vías).
 *
 * Solo notas PAGADAS: el ticket es el comprobante del pago confirmado
 * (depósito acreditado en la cuenta de Mercado Pago o aprobación manual del
 * creador). Alcance: RLS del tenant + el mismo criterio del listado — el
 * propietario ve todas las notas del negocio y una sucursal solo las suyas;
 * una orden ajena, de otro tipo o inexistente responde 404 sin oráculo.
 */

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Cada consulta lanza un Chrome headless (~1-3 s): tope por usuario. */
const TICKET_LIMITE = 12
const TICKET_VENTANA_MS = 60_000
const buckets = new Map<string, { count: number; resetAt: number }>()

function dentroDelCupo(userId: string): boolean {
  const now = Date.now()
  if (buckets.size > 1000) {
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(key)
    }
  }
  const bucket = buckets.get(userId)
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(userId, { count: 1, resetAt: now + TICKET_VENTANA_MS })
    return true
  }
  bucket.count += 1
  return bucket.count <= TICKET_LIMITE
}

export async function GET(request: Request) {
  try {
    const user = await requireApiUser("core")
    if (!user) return unauthorizedResponse()

    const orderId =
      new URL(request.url).searchParams.get("orderId")?.trim() ?? ""
    if (!UUID_RE.test(orderId)) {
      throw new AppError(
        422,
        "orden_invalida",
        "La nota indicada no es válida."
      )
    }
    if (!dentroDelCupo(user.id)) {
      throw new AppError(
        429,
        "ticket_rate_limit",
        "Demasiadas consultas del ticket; espera un minuto e inténtalo de nuevo."
      )
    }

    const order = await getPaymentOrder(orderId)
    // 404 sin oráculo para orden ajena, de otro tipo o inexistente. RLS ya
    // aísla por tenant; la comparación explícita es defensa en profundidad
    // (si la app corriera alguna vez con el rol dueño, RLS se omite en
    // silencio y esta ruta serviría tickets de otros negocios) y cubre
    // también a las cuentas sin tenant (plataforma/afiliado: `tenantId` null).
    if (
      !order ||
      order.origin !== "nota" ||
      order.tenantId !== user.tenantId ||
      (!isOwnerRole(user.role) && order.creatorUserId !== user.id)
    ) {
      throw new AppError(
        404,
        "nota_no_encontrada",
        "La nota digital no existe."
      )
    }
    if (order.status !== "paid") {
      throw new AppError(
        409,
        "ticket_no_disponible",
        "El ticket se genera cuando el pago queda confirmado."
      )
    }

    const lineas = await itemsDeNota(order.id).catch(() => [])
    let imagen
    try {
      imagen = await generarTicketDeNota(order, lineas)
    } catch (error) {
      console.error(
        JSON.stringify({
          ts: new Date().toISOString(),
          error: `tickets: panel_ticket_fallo ${order.code}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        })
      )
      throw new AppError(
        503,
        "ticket_no_disponible",
        "No se pudo generar el ticket en este momento. Inténtalo de nuevo en unos segundos."
      )
    }

    const bytes = await readFile(imagen.filePath)
    // El código viene de la BD: se sanea antes de meterlo en una cabecera
    // (comillas/CR/LF romperían la respuesta).
    const folio = order.code.replace(/[^A-Za-z0-9]/g, "").slice(0, 16)
    const nombre = folio ? `Ticket ${folio}.jpg` : `Ticket ${order.id}.jpg`
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": imagen.mime,
        "Content-Length": String(bytes.byteLength),
        "Cache-Control": "private, no-store",
        "Content-Disposition": `inline; filename="${nombre}"`,
        "X-Content-Type-Options": "nosniff",
      },
    })
  } catch (error) {
    return errorResponse(error)
  }
}
