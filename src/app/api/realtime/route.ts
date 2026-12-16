import { isOwnerRole } from "@/server/auth/types"
import type { NextRequest } from "next/server"

import { getAccountDistribuidorName } from "@/server/auth/accounts"
import {
  findSessionUser,
  readSessionCookie,
} from "@/server/auth/session-lookup"
import {
  subscribeRealtime,
  type RealtimeEvent,
} from "@/server/realtime/bus"
import { systemPool } from "@/server/db"

function requestHostOf(request: NextRequest): string {
  const raw =
    request.headers.get("x-forwarded-host")?.split(",")[0] ??
    request.headers.get("host") ??
    ""
  return raw.split(":")[0]?.trim().toLowerCase() ?? ""
}

/**
 * Stream de invalidación en tiempo real (Server-Sent Events).
 *
 * Autenticado por la cookie de sesión; el servidor filtra cada evento según
 * el alcance de la conexión antes de enviarlo, así que el cliente nunca
 * decide qué ve. Solo viajan señales (kind + ids): los datos los trae cada
 * cliente al refrescar, por los cauces ya autorizados (RSC / API).
 *
 * Cloudflare corta respuestas idle a los ~100 s: el heartbeat de 25 s mantiene
 * el stream abierto y detecta conexiones muertas. `no-transform` y
 * `X-Accel-Buffering: no` evitan buffering intermedio (Caddy/Cloudflare).
 */

const HEARTBEAT_INTERVAL_MS = 25_000

interface SessionScope {
  userId: string
  isAdmin: boolean
  /** Reseller FlujoTV ligado a la cuenta del distribuidor; null si no hay. */
  distribuidorName: string | null
  /** Tenant de la sesión (null = plataforma/legado sin columna). */
  tenantId: string | null
}

function inScope(scope: SessionScope, event: RealtimeEvent): boolean {
  // Tenancy: un evento de otro tenant jamás sale por este stream.
  if (event.tenantId !== undefined && event.tenantId !== scope.tenantId) {
    return false
  }
  // Preferencias, notificaciones, alertas, conversación del asistente y
  // notas: solo las del propio usuario, sea cual sea el rol — ni siquiera
  // un admin recibe las de otras cuentas.
  if (
    event.kind === "prefs" ||
    event.kind === "notifications" ||
    event.kind === "alerts" ||
    event.kind === "assistant" ||
    event.kind === "notas"
  ) {
    return event.distribuidorId === scope.userId
  }
  // Cuentas SIN tenant (§6.9 del plan de afiliados): solo sus eventos
  // personales. clients/mp_order/payment_order publicados desde plataforma
  // llevan ids de órdenes de cualquier negocio — la consola y el portal no
  // usan este stream y una sesión afiliada jamás debe recibirlos.
  if (scope.tenantId === null) {
    return false
  }
  if (scope.isAdmin) return true
  switch (event.kind) {
    // Entidades: la propia cuenta del usuario (distribuidorId) o los datos
    // ligados a su reseller (distribuidorName). Sin dueño resolvable, solo admin.
    case "entity":
      return (
        (event.distribuidorId != null &&
          event.distribuidorId === scope.userId) ||
        (event.distribuidor != null &&
          event.distribuidor === scope.distribuidorName)
      )
    // Gastos: solo los del propio usuario (el listado va por user_id).
    // Clientes locales del tenant: el refetch llega ya filtrado por el
    // tenant de la sesión (RLS) — avisar a todos los del tenant es seguro.
    case "clients":
      return true
    // Catálogo de artículos del tenant: mismo criterio que `clients` —
    // compartido por todo el tenant y el refetch ya llega filtrado por RLS.
    case "articulos":
      return true
    // Inventario del tenant (lotes + kardex): compartido como el catálogo —
    // el refetch ya llega filtrado por RLS.
    case "inventario":
      return true
    // Recompensas del tenant (regla, catálogo, monederos, kardex de puntos):
    // compartido como inventario — el refetch ya llega filtrado por RLS.
    case "recompensas":
      return true
    // Lecturas de QR por WhatsApp: criterio tenant-wide como artículos —
    // el refetch llega filtrado por RLS y la lista solo la pinta el
    // propietario (la página no consulta la tabla para otros roles).
    case "qr_lecturas":
      return true
    // Registros del reloj checador: mismo criterio tenant-wide — el
    // refetch llega filtrado por RLS y la vista acota por usuario (la
    // sucursal solo ve los suyos, el propietario todo el tenant).
    case "reloj_checador":
      return true
    case "expenses":
      return event.distribuidorId === scope.userId
    // Usuarios/permisos: solo los que tocan la propia cuenta.
    case "users":
      return event.entityId === scope.userId
    // Órdenes de Mercado Pago: el refetch es seguro y ya llega filtrado
    // por alcance; avisar a todos evita resolver la titularidad aquí.
    case "mp_order":
      return true
    // SPEILink: mismo criterio que `mp_order` — el refetch del
    // módulo ya filtra por creador (distribuidor ve solo las suyas).
    case "payment_order":
      return true
  }
}

export async function GET(request: NextRequest) {
  const token = readSessionCookie(request.headers.get("cookie"))
  const session = token ? await findSessionUser(systemPool, token) : null
  if (!session) {
    return new Response("Unauthorized", { status: 401 })
  }
  // Tenant suspendido o cookie de otro host: sin stream (misma regla que
  // getSessionUser; aquí se valida en línea porque el stream es long-lived
  // y el guard ALS no aplica al loop del ReadableStream).
  if (session.tenantStatus === "suspended") {
    return new Response("Unauthorized", { status: 401 })
  }
  const { validateSessionHost } = await import("@/server/tenant/identity")
  if (!validateSessionHost(session.tenantId, requestHostOf(request))) {
    return new Response("Unauthorized", { status: 401 })
  }

  const distribuidorName =
    isOwnerRole(session.role)
      ? null
      : await getAccountDistribuidorName(session.id)
  const scope: SessionScope = {
    userId: session.id,
    isAdmin: isOwnerRole(session.role),
    distribuidorName,
    tenantId: session.tenantId,
  }

  const encoder = new TextEncoder()
  let heartbeat: ReturnType<typeof setInterval> | null = null
  let unsubscribe: (() => void) | null = null
  let closed = false

  const cleanup = (): void => {
    if (closed) return
    closed = true
    if (heartbeat !== null) clearInterval(heartbeat)
    heartbeat = null
    unsubscribe?.()
    unsubscribe = null
  }

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (chunk: string): void => {
        if (closed) return
        try {
          controller.enqueue(encoder.encode(chunk))
        } catch {
          cleanup()
        }
      }

      send(": connected\n\n")

      unsubscribe = subscribeRealtime((event) => {
        if (!inScope(scope, event)) return
        send(`event: change\ndata: ${JSON.stringify(event)}\n\n`)
      })

      heartbeat = setInterval(() => send(": ping\n\n"), HEARTBEAT_INTERVAL_MS)

      request.signal.addEventListener("abort", () => {
        cleanup()
        try {
          controller.close()
        } catch {
          // El runtime ya cerró el stream.
        }
      })
    },
    cancel() {
      cleanup()
    },
  })

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  })
}
