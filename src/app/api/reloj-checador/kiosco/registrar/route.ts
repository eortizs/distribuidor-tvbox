import { connection } from "next/server"

import { errorResponse } from "@/server/http"
import { RELOJ_SELFIE_MAX_BYTES } from "@/lib/reloj-checador"
import {
  guardarSelfieKiosco,
  registrarPorKiosco,
  type RegistroKioscoInput,
} from "@/server/reloj-checador/kiosco"
import {
  NO_STORE_HEADERS,
  hostDe,
  ipRealDe,
  relojMissLimiter,
  tenantDeHost,
} from "@/server/reloj-checador/publico"

const PAQUETE_MAX_CHARS = 1_000

function ipDeCabeceras(request: Request): { lat: number; lng: number; pais: string | null } | null {
  const lat = Number(request.headers.get("cf-iplatitude"))
  const lng = Number(request.headers.get("cf-iplongitude"))
  const pais = request.headers.get("cf-ipcountry")?.trim().toUpperCase() ?? null
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null
  return { lat, lng, pais: pais !== null && pais.length > 0 ? pais : null }
}

/**
 * POST /api/reloj-checador/kiosco/registrar (multipart)
 *
 * PÚBLICA (pantalla del kiosco, sesión ya abierta con el PIN): selfie JPEG
 * + paquete GPS → registro `kiosco` con la cadena de integridad. La sesión
 * se CONSUME (un registro por sesión); fuera de rango responde el motivo y
 * se puede reintentar volviendo a elegir el nombre.
 */
export async function POST(request: Request) {
  try {
    await connection()
    const ip = ipRealDe(request)
    if (relojMissLimiter.limited(ip)) {
      return Response.json(
        { ok: false, error: { code: "demasiadas_consultas", message: "Espera unos segundos e inténtalo de nuevo." } },
        { status: 429, headers: NO_STORE_HEADERS }
      )
    }
    const tenantDelHost = await tenantDeHost(hostDe(request))
    if (tenantDelHost === null) {
      return Response.json(
        { ok: false, error: { code: "no_disponible", message: "Este kiosco no está disponible." } },
        { status: 404, headers: NO_STORE_HEADERS }
      )
    }

    const forma = await request.formData()
    const token = String(forma.get("token") ?? "").trim()
    const sesion = String(forma.get("sesion") ?? "").trim()
    const paqueteCrudo = String(forma.get("paquete") ?? "")
    const huella = String(forma.get("huella") ?? "").slice(0, 400)
    const selfie = forma.get("selfie")

    if (
      token.length === 0 ||
      sesion.length === 0 ||
      paqueteCrudo.length === 0 ||
      paqueteCrudo.length > PAQUETE_MAX_CHARS ||
      !(selfie instanceof File)
    ) {
      relojMissLimiter.register(ip)
      return Response.json(
        { ok: false, error: { code: "forma_invalida", message: "Faltan datos de la captura." } },
        { status: 422, headers: NO_STORE_HEADERS }
      )
    }

    let paquete: RegistroKioscoInput["paquete"]
    try {
      const crudo = JSON.parse(paqueteCrudo) as Record<string, unknown>
      const ts = typeof crudo.ts === "number" ? crudo.ts : NaN
      const lat = typeof crudo.lat === "number" ? crudo.lat : NaN
      const lng = typeof crudo.lng === "number" ? crudo.lng : NaN
      const accuracy = typeof crudo.accuracy === "number" ? crudo.accuracy : null
      const altitude = typeof crudo.altitude === "number" ? crudo.altitude : null
      if (
        !Number.isFinite(ts) ||
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        lat < -90 || lat > 90 ||
        lng < -180 || lng > 180 ||
        (lat === 0 && lng === 0)
      ) {
        throw new Error("paquete_invalido")
      }
      paquete = { ts, lat, lng, accuracy, altitude }
    } catch {
      relojMissLimiter.register(ip)
      return Response.json(
        { ok: false, error: { code: "paquete_invalido", message: "Los datos de la captura no son válidos." } },
        { status: 422, headers: NO_STORE_HEADERS }
      )
    }

    const mime = selfie.type.toLowerCase()
    if (mime !== "image/jpeg" && mime !== "image/jpg") {
      relojMissLimiter.register(ip)
      return Response.json(
        { ok: false, error: { code: "selfie_invalida", message: "La selfie debe ser una foto JPG." } },
        { status: 422, headers: NO_STORE_HEADERS }
      )
    }
    const bytes = Buffer.from(await selfie.arrayBuffer())
    if (bytes.length === 0 || bytes.length > RELOJ_SELFIE_MAX_BYTES * 4) {
      relojMissLimiter.register(ip)
      return Response.json(
        { ok: false, error: { code: "selfie_invalida", message: "La selfie no se pudo leer; inténtalo de nuevo." } },
        { status: 422, headers: NO_STORE_HEADERS }
      )
    }

    const resultado = await registrarPorKiosco({
      token,
      sesionToken: sesion,
      paquete,
      selfie: { bytes, mime: "image/jpeg" },
      huella: huella.length > 0 ? huella : null,
      ip: ipDeCabeceras(request),
      ipRemota: ip,
    })

    if (resultado.tipo === "registrado") {
      await guardarSelfieKiosco(resultado.selfieRuta, bytes).catch(() => undefined)
      // Realtime (bitácora en vivo) + confirmación por WhatsApp al trabajador.
      import("@/server/realtime/bus")
        .then(({ publishRealtimeDetached }) =>
          publishRealtimeDetached({ kind: "reloj_checador" })
        )
        .catch(() => undefined)
      void import("@/server/whatsapp/service")
        .then(async ({ enqueueWhatsAppForPhone }) => {
          const { horaCdmx } = await import("@/lib/reloj-checador")
          await enqueueWhatsAppForPhone({
            userId: resultado.userId,
            phone: resultado.phone,
            kind: "reloj_confirmacion",
            title: "Registro de acceso confirmado",
            body: `Tu registro en ${resultado.puntoNombre} quedó confirmado a las ${horaCdmx(resultado.registradoAt)} (folio ${resultado.folio}).`,
            attachment: null,
          })
        })
        .catch(() => undefined)
      return Response.json(
        {
          ok: true,
          data: {
            estado: "registrado",
            folio: resultado.folio,
            registradoAt: resultado.registradoAt,
            puntoNombre: resultado.puntoNombre,
          },
        },
        { headers: NO_STORE_HEADERS }
      )
    }
    return Response.json(
      { ok: true, data: { estado: resultado.tipo, ...resultado } },
      { headers: NO_STORE_HEADERS }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
