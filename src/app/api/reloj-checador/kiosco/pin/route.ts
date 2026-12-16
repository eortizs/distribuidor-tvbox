import { connection } from "next/server"

import { AppError } from "@/server/umejson/types"
import { errorResponse, readJsonBody } from "@/server/http"
import { RELOJ_PIN_INTENTOS_MAX } from "@/lib/reloj-checador"
import {
  activarPin,
  solicitarCodigoPin,
  verificarPinKiosco,
} from "@/server/reloj-checador/kiosco"
import {
  NO_STORE_HEADERS,
  hostDe,
  ipRealDe,
  relojMissLimiter,
  tenantDeHost,
} from "@/server/reloj-checador/publico"

/**
 * POST /api/reloj-checador/kiosco/pin
 *
 * PÚBLICA (pantalla del kiosco): tres acciones sobre el PIN del trabajador
 * — `verificar` (abre la sesión de captura), `solicitar` (código de 6 al
 * WhatsApp la primera vez) y `activar` (código + PIN nuevo 4–8 dígitos).
 * Los fallos consumen cupo de IP; el PIN jamás viaja en logs.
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
    const body = await readJsonBody(request)
    if (!body.ok) return body.response
    const crudo = (body.body ?? {}) as Record<string, unknown>
    const token = typeof crudo.token === "string" ? crudo.token : ""
    const padronId = typeof crudo.padronId === "string" ? crudo.padronId : ""
    const accion = typeof crudo.accion === "string" ? crudo.accion : ""

    const tenantDelHost = await tenantDeHost(hostDe(request))
    if (tenantDelHost === null) {
      return Response.json(
        { ok: false, error: { code: "no_disponible", message: "Este kiosco no está disponible." } },
        { status: 404, headers: NO_STORE_HEADERS }
      )
    }

    if (accion === "solicitar") {
      const resultado = await solicitarCodigoPin(token, padronId)
      if (resultado.tipo === "no_disponible") {
        relojMissLimiter.register(ip)
        return Response.json(
          { ok: false, error: { code: "no_disponible", message: "Este kiosco no está disponible." } },
          { status: 404, headers: NO_STORE_HEADERS }
        )
      }
      if (resultado.tipo === "espera") {
        return Response.json(
          { ok: false, error: { code: "espera", message: "Acabas de pedir un código; espera un minuto." } },
          { status: 429, headers: NO_STORE_HEADERS }
        )
      }
      return Response.json(
        { ok: true, data: { estado: "enviado" } },
        { headers: NO_STORE_HEADERS }
      )
    }

    if (accion === "activar") {
      const codigo = typeof crudo.codigo === "string" ? crudo.codigo.replace(/\D+/g, "") : ""
      const pinNuevo = typeof crudo.pinNuevo === "string" ? crudo.pinNuevo.replace(/\D+/g, "") : ""
      const resultado = await activarPin(token, padronId, codigo, pinNuevo)
      if (resultado.tipo === "no_disponible") {
        relojMissLimiter.register(ip)
        return Response.json(
          { ok: false, error: { code: "no_disponible", message: "Este kiosco no está disponible." } },
          { status: 404, headers: NO_STORE_HEADERS }
        )
      }
      if (resultado.tipo === "espera") {
        return Response.json(
          { ok: false, error: { code: "espera", message: "Pide un código nuevo e inténtalo de nuevo." } },
          { status: 422, headers: NO_STORE_HEADERS }
        )
      }
      if (resultado.tipo === "codigo_incorrecto") {
        return Response.json(
          { ok: false, error: { code: "codigo_incorrecto", message: "El código no es correcto; revisa tu WhatsApp." } },
          { status: 422, headers: NO_STORE_HEADERS }
        )
      }
      return Response.json(
        { ok: true, data: { estado: "pin_activo" } },
        { headers: NO_STORE_HEADERS }
      )
    }

    if (accion === "verificar") {
      const pin = typeof crudo.pin === "string" ? crudo.pin.replace(/\D+/g, "") : ""
      const resultado = await verificarPinKiosco(token, padronId, pin)
      if (resultado.tipo === "no_disponible") {
        relojMissLimiter.register(ip)
        return Response.json(
          { ok: false, error: { code: "no_disponible", message: "Este kiosco no está disponible." } },
          { status: 404, headers: NO_STORE_HEADERS }
        )
      }
      if (resultado.tipo === "bloqueado") {
        return Response.json(
          { ok: false, error: { code: "bloqueado", message: `Demasiados intentos incorrectos. Espera ${resultado.minutos} minutos o pide al encargado que restablezca tu PIN.` } },
          { status: 423, headers: NO_STORE_HEADERS }
        )
      }
      if (resultado.tipo === "incorrecto") {
        return Response.json(
          { ok: false, error: { code: "pin_incorrecto", message: `PIN incorrecto. Te quedan ${Math.max(1, resultado.restantes)} de ${RELOJ_PIN_INTENTOS_MAX} intentos.` } },
          { status: 422, headers: NO_STORE_HEADERS }
        )
      }
      if (resultado.tipo === "codigo_requerido") {
        return Response.json(
          { ok: true, data: { estado: "codigo_requerido" } },
          { headers: NO_STORE_HEADERS }
        )
      }
      return Response.json(
        {
          ok: true,
          data: {
            estado: "sesion",
            sesionToken: resultado.sesionToken,
            expiraAt: resultado.expiraAt,
            nombre: resultado.nombre,
          },
        },
        { headers: NO_STORE_HEADERS }
      )
    }

    throw new AppError(422, "accion_invalida", "La petición del kiosco no es válida.")
  } catch (error) {
    if (error instanceof AppError) return errorResponse(error)
    return Response.json(
      { ok: false, error: { code: "error", message: "No se pudo procesar; inténtalo de nuevo." } },
      { status: 500, headers: NO_STORE_HEADERS }
    )
  }
}
