import { RELOJ_PDF_RATE_MAX } from "@/lib/reloj-checador"

/*
 * Buckets en memoria de tope por usuario del reloj checador:
 *  - GET /api/reloj-checador/bitacora.pdf → RELOJ_PDF_RATE_MAX por minuto
 *    (cada descarga lanza un Chrome headless);
 *  - POST /api/reloj-checador/mapa → 20/min (resolución de enlace corto);
 *  - GET /api/reloj-checador/cadena/verificar → 6/min (bucket propio).
 * El bucket del QR fue RETIRADO con el QR (plan
 * reloj-checador-entrada-salida-ubicacion). Mismo contrato que los buckets
 * del gateway: ventana fija de 60 s, expirados se reciclan al superar el
 * tope de claves.
 */

interface Bucket {
  count: number
  resetAt: number
}

const VENTANA_MS = 60_000
const MAX_CLAVES = 5_000

const TOPE_ACCION: Record<string, number> = {
  pdf: RELOJ_PDF_RATE_MAX,
  mapa: 20,
  cadena: 6,
}

const globalForRate = globalThis as typeof globalThis & {
  __relojRateBuckets?: Map<string, Bucket>
}

function buckets(): Map<string, Bucket> {
  return (globalForRate.__relojRateBuckets ??= new Map())
}

/** ¿Le toca al usuario? `accion` distingue el bucket (pdf/mapa/cadena). */
export function permitirReloj(userId: string, accion: "pdf" | "mapa" | "cadena"): boolean {
  const max = TOPE_ACCION[accion] ?? 20
  const ahora = Date.now()
  const mapa = buckets()
  if (mapa.size > MAX_CLAVES) {
    for (const [clave, bucket] of mapa) {
      if (bucket.resetAt <= ahora) mapa.delete(clave)
    }
  }
  const clave = `${accion}:${userId}`
  const bucket = mapa.get(clave)
  if (!bucket || bucket.resetAt <= ahora) {
    mapa.set(clave, { count: 1, resetAt: ahora + VENTANA_MS })
    return true
  }
  bucket.count += 1
  return bucket.count <= max
}
