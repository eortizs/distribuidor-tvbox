import { AppError } from "@/server/umejson/types"
import {
  extraerCoordenadasDeMapa,
  esEnlaceCortoMapa,
  esEnlaceMapa,
  TEXTO_ENLACE_NO_RESUELTO,
  TEXTO_ENLACE_SIN_COORDENADAS,
  type CoordenadasMapa,
} from "@/lib/reloj-checador"

/*
 * Resolución de enlaces de Google Maps para el campo asistido de
 * coordenadas del Reloj checador. Los enlaces LARGOS traen las coordenadas
 * DENTRO de la URL (pin `!3d/!4d`, centro `@`, o parámetro `q=`): se parsean
 * de forma DETERMINISTA, sin LLM — un pin del punto de acceso jamás se
 * inventa (misma filosofía del lector de QR). Los enlaces CORTOS
 * (maps.app.goo.gl) se abren UNA sola vez con `redirect: manual` para leer
 * la cabecera `location`: la petición va SOLO al host del acortador y el
 * destino jamás se descarga (sin SSRF), con timeout corto.
 */

const TIMEOUT_MS = 6_000
const UA_NAVEGADOR =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"

/**
 * Resuelve un enlace de Maps a coordenadas. Lanza AppError 422 con textos
 * honestos: enlace que no es de Maps, sin coordenadas legibles, o corto que
 * no se pudo abrir (red caída — se pega el enlace largo como salida).
 */
export async function resolverEnlaceMapa(enlace: string): Promise<CoordenadasMapa> {
  const texto = typeof enlace === "string" ? enlace.trim() : ""
  if (!esEnlaceMapa(texto)) {
    throw new AppError(422, "enlace_invalido", TEXTO_ENLACE_SIN_COORDENADAS)
  }

  if (!esEnlaceCortoMapa(texto)) {
    const coords = extraerCoordenadasDeMapa(texto)
    if (!coords) {
      throw new AppError(422, "enlace_sin_coordenadas", TEXTO_ENLACE_SIN_COORDENADAS)
    }
    return coords
  }

  // Enlace corto: 301/302 del acortador → `location` con el enlace largo.
  let destino: string | null = null
  try {
    const respuesta = await fetch(texto, {
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "User-Agent": UA_NAVEGADOR },
    })
    if ([301, 302, 303, 307, 308].includes(respuesta.status)) {
      destino = respuesta.headers.get("location")
      await respuesta.body?.cancel().catch(() => undefined)
    } else {
      // Sin redirect explícito (raro): seguir hasta el final y leer la URL
      // final de la respuesta, sin consumir el cuerpo.
      await respuesta.body?.cancel().catch(() => undefined)
      const seguida = await fetch(texto, {
        redirect: "follow",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { "User-Agent": UA_NAVEGADOR },
      })
      destino = seguida.url
      await seguida.body?.cancel().catch(() => undefined)
    }
  } catch {
    throw new AppError(422, "enlace_no_resuelto", TEXTO_ENLACE_NO_RESUELTO)
  }

  if (!destino) {
    throw new AppError(422, "enlace_no_resuelto", TEXTO_ENLACE_NO_RESUELTO)
  }
  const coords = extraerCoordenadasDeMapa(destino)
  if (!coords) {
    throw new AppError(422, "enlace_sin_coordenadas", TEXTO_ENLACE_SIN_COORDENADAS)
  }
  return coords
}
