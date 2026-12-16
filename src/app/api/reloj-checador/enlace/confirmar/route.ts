import { connection } from "next/server"

import { AppError } from "@/server/umejson/types"
import { errorResponse } from "@/server/http"
import { RELOJ_SELFIE_MAX_BYTES } from "@/lib/reloj-checador"
import {
  confirmarRegistroBlindado,
  type ConfirmacionInput,
  type ResultadoConfirmacion,
} from "@/server/reloj-checador/enlaces"
import {
  NO_STORE_HEADERS,
  hostDe,
  ipRealDe,
  relojMissLimiter,
  tenantDeHost,
} from "@/server/reloj-checador/publico"

const SELFIE_MIMES = new Set(["image/jpeg", "image/jpg"])
const PAQUETE_MAX_CHARS = 2_000
const FIRMA_MAX_CHARS = 200
const HUELLA_MAX_CHARS = 400

/** Coordenadas inferidas de las cabeceras de Cloudflare (Managed Transforms). */
function ipDeCabeceras(request: Request): { lat: number; lng: number; pais: string | null } | null {
  const lat = Number(request.headers.get("cf-iplatitude"))
  const lng = Number(request.headers.get("cf-iplongitude"))
  const pais = request.headers.get("cf-ipcountry")?.trim().toUpperCase() ?? null
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null
  return { lat, lng, pais: pais !== null && pais.length > 0 ? pais : null }
}

/**
 * POST /api/reloj-checador/enlace/confirmar (multipart)
 *
 * PÚBLICA (página de captura blindada): confirma el registro con selfie +
 * paquete firmado por el dispositivo. Campos: `token` (enlace), `sesion`,
 * `paquete` (JSON canónico), `firma` (base64url RAW), `selfie` (JPEG),
 * `jwk` (JSON, SOLO al enrolar), `huella` (características, opcional),
 * `consentimiento` ("1" en el primer uso). Sin sesión de panel; fail-closed
 * por token/sesión; los fallos de forma consumen cupo de IP.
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
        { ok: false, error: { code: "no_encontrado", message: "Este enlace de registro no existe o ya no está vigente." } },
        { status: 404, headers: NO_STORE_HEADERS }
      )
    }

    const forma = await request.formData()
    const token = String(forma.get("token") ?? "").trim()
    const sesion = String(forma.get("sesion") ?? "").trim()
    const paqueteCrudo = String(forma.get("paquete") ?? "")
    const firma = String(forma.get("firma") ?? "").trim()
    const huellaCruda = forma.get("huella")
    const jwkCruda = String(forma.get("jwk") ?? "")
    const consentimiento = String(forma.get("consentimiento") ?? "") === "1"
    const selfie = forma.get("selfie")

    const erroresDeForma: string[] = []
    if (token.length === 0 || sesion.length === 0) erroresDeForma.push("token")
    if (paqueteCrudo.length === 0 || paqueteCrudo.length > PAQUETE_MAX_CHARS) erroresDeForma.push("paquete")
    if (firma.length === 0 || firma.length > FIRMA_MAX_CHARS) erroresDeForma.push("firma")
    if (!(selfie instanceof File)) erroresDeForma.push("selfie")
    if (erroresDeForma.length > 0) {
      relojMissLimiter.register(ip)
      return Response.json(
        { ok: false, error: { code: "forma_invalida", message: "Faltan datos de la captura; abre el enlace de nuevo." } },
        { status: 422, headers: NO_STORE_HEADERS }
      )
    }

    let paquete: ConfirmacionInput["paquete"]
    try {
      const crudo = JSON.parse(paqueteCrudo) as Record<string, unknown>
      const reto = typeof crudo.reto === "string" ? crudo.reto : ""
      const ts = typeof crudo.ts === "number" ? crudo.ts : NaN
      const lat = typeof crudo.lat === "number" ? crudo.lat : NaN
      const lng = typeof crudo.lng === "number" ? crudo.lng : NaN
      const accuracy = typeof crudo.accuracy === "number" ? crudo.accuracy : null
      const altitude = typeof crudo.altitude === "number" ? crudo.altitude : null
      const selfieSha256 = typeof crudo.selfieSha256 === "string" ? crudo.selfieSha256 : ""
      if (
        reto.length === 0 ||
        !Number.isFinite(ts) ||
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        lat < -90 || lat > 90 || lat === 0 && lng === 0 ||
        lng < -180 || lng > 180 ||
        selfieSha256.length !== 64
      ) {
        throw new Error("paquete_invalido")
      }
      paquete = { reto, ts, lat, lng, accuracy, altitude, selfieSha256 }
    } catch {
      relojMissLimiter.register(ip)
      return Response.json(
        { ok: false, error: { code: "paquete_invalido", message: "Los datos de la captura no son válidos." } },
        { status: 422, headers: NO_STORE_HEADERS }
      )
    }

    // El sha256 del paquete DEBE ser el sha256 REAL de los bytes enviados
    // (el cliente lo calcula sobre el mismo archivo; aquí se re-deriva).
    const selfieFile = selfie as File
    const mime = selfieFile.type.toLowerCase()
    if (!SELFIE_MIMES.has(mime)) {
      relojMissLimiter.register(ip)
      return Response.json(
        { ok: false, error: { code: "selfie_invalida", message: "La selfie debe ser una foto JPG." } },
        { status: 422, headers: NO_STORE_HEADERS }
      )
    }
    const bytes = Buffer.from(await selfieFile.arrayBuffer())
    if (bytes.length === 0 || bytes.length > RELOJ_SELFIE_MAX_BYTES * 4) {
      relojMissLimiter.register(ip)
      return Response.json(
        { ok: false, error: { code: "selfie_invalida", message: "La selfie no se pudo leer; inténtalo de nuevo." } },
        { status: 422, headers: NO_STORE_HEADERS }
      )
    }
    const { createHash } = await import("node:crypto")
    const shaReal = createHash("sha256").update(bytes).digest("hex")
    if (shaReal !== paquete.selfieSha256) {
      relojMissLimiter.register(ip)
      return Response.json(
        { ok: false, error: { code: "selfie_invalida", message: "La foto no coincide con la captura; inténtalo de nuevo." } },
        { status: 422, headers: NO_STORE_HEADERS }
      )
    }

    let jwk: ConfirmacionInput["jwk"] = null
    if (jwkCruda.length > 0) {
      try {
        const crudo = JSON.parse(jwkCruda) as Record<string, unknown>
        if (
          crudo.kty === "EC" &&
          crudo.crv === "P-256" &&
          typeof crudo.x === "string" &&
          typeof crudo.y === "string"
        ) {
          jwk = { kty: "EC", crv: "P-256", x: crudo.x, y: crudo.y }
        }
      } catch {
        jwk = null
      }
    }

    const huella =
      huellaCruda instanceof File
        ? await huellaCruda.text()
        : typeof huellaCruda === "string"
          ? huellaCruda
          : null

    const entrada: ConfirmacionInput = {
      tokenEnlace: token,
      sesionToken: sesion,
      paquete,
      firma,
      jwk,
      selfie: { bytes, mime: "image/jpeg" },
      huella: huella === null ? null : huella.slice(0, HUELLA_MAX_CHARS),
      ip: ipDeCabeceras(request),
      ipRemota: ip,
      consentimientoAceptado: consentimiento,
    }

    const resultado: ResultadoConfirmacion = await confirmarRegistroBlindado(entrada)
    if (resultado.tipo === "sesion_invalida" || resultado.tipo === "vencido") {
      return Response.json(
        { ok: true, data: { estado: resultado.tipo } },
        { headers: NO_STORE_HEADERS }
      )
    }
    if (resultado.tipo === "registrado") {
      // Al navegador SOLO el estado visible: folio, hora y punto (el resto
      // es interno del servidor).
      return Response.json(
        {
          ok: true,
          data: {
            estado: "registrado",
            folio: resultado.folio,
            registradoAt: resultado.registradoAt,
            puntoNombre: resultado.puntoNombre,
            dispositivoNuevo: resultado.dispositivoNuevo,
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
    if (error instanceof AppError) return errorResponse(error)
    return Response.json(
      { ok: false, error: { code: "error", message: "No se pudo confirmar la captura; inténtalo de nuevo." } },
      { status: 500, headers: NO_STORE_HEADERS }
    )
  }
}
