import { connection } from "next/server"

import {
  forbiddenResponse,
  requireAdminApiUser,
  requireApiUser,
  unauthorizedResponse,
} from "@/server/auth/api"
import { errorResponse } from "@/server/http"
import { AppError } from "@/server/umejson/types"
import { diaCdmxHoy, normalizarFiltrosBitacora, RELOJ_PDF_MAX_FILAS } from "@/lib/reloj-checador"
import { permitirReloj } from "@/server/reloj-checador/rate"
import { generarPdfBitacora } from "@/server/reloj-checador/pdf"
import { filasParaPdf } from "@/server/reloj-checador/repository"
import { verificarCadena, type ResultadoVerificacionCadena } from "@/server/reloj-checador/cadena"

/**
 * GET /api/reloj-checador/bitacora.pdf?nombre=&desde=&hasta=&punto=&metodo=
 * &tipo= → application/pdf como adjunto. SOLO propietario; tope 6 PDFs/min
 * por usuario (cada descarga lanza un Chrome headless); sin Chrome responde
 * 503 honesto, jamás un PDF incompleto. Tope de RELOJ_PDF_MAX_FILAS filas
 * con nota explícita de truncado. Cada fila lleva su hash corto y el
 * documento declara el estado de la verificación de la cadena (porciones
 * de 5 000 hasta el tope; un fallo no bloquea el PDF: queda declarado).
 */
export async function GET(request: Request) {
  try {
    await connection()
    const admin = await requireAdminApiUser("core")
    if (!admin) {
      const user = await requireApiUser("core")
      if (!user) return unauthorizedResponse()
      return forbiddenResponse()
    }

    if (!permitirReloj(admin.id, "pdf")) {
      throw new AppError(
        429,
        "limite_pdf",
        "Ya descargaste varios PDF seguidos; espera un minuto."
      )
    }

    const params = new URL(request.url).searchParams
    const filtros = normalizarFiltrosBitacora({
      nombre: params.get("nombre") ?? undefined,
      desde: params.get("desde") ?? undefined,
      hasta: params.get("hasta") ?? undefined,
      punto: params.get("punto") ?? undefined,
      metodo: params.get("metodo") ?? undefined,
      tipo: params.get("tipo") ?? undefined,
      soloAnomalias: params.get("soloAnomalias") ?? undefined,
    })
    if (!filtros.ok) {
      throw new AppError(422, "filtros_invalidos", filtros.error)
    }

    const { filas, total } = await filasParaPdf(
      filtros.filtros,
      RELOJ_PDF_MAX_FILAS
    )
    const truncado = filas.length < total

    // Verificación de la cadena por porciones (mejor esfuerzo: un fallo de
    // infraestructura deja `verificacion: null`, jamás bloquea el PDF).
    let verificacion: ResultadoVerificacionCadena | null = null
    try {
      let desde: string | null = null
      for (let porcion = 0; porcion < 50; porcion++) {
        const parcial = await verificarCadena({ desde, limite: 5_000 })
        verificacion = parcial
        // Defecto o porción completa: se declara lo verificado hasta aquí.
        if (!parcial.ok || !parcial.completa) break
        if (parcial.ultimoId === null) break
        desde = parcial.ultimoId
      }
    } catch {
      verificacion = null
    }

    const pdf = await generarPdfBitacora({
      filas,
      filtros: filtros.filtros,
      total,
      truncado,
      verificacion: verificacion
        ? {
            ok: verificacion.ok,
            total: verificacion.total,
            podados: verificacion.ancla?.podados ?? 0,
            completa: verificacion.completa,
            primerError: verificacion.primerError,
          }
        : null,
    })

    return new Response(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="bitacora-reloj-checador-${diaCdmxHoy()}.pdf"`,
        "Cache-Control": "private, no-store",
      },
    })
  } catch (error) {
    return errorResponse(error)
  }
}
