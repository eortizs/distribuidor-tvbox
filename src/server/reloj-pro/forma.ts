/**
 * Dominio PURO de la API de dispositivos «Reloj Checador Pro»
 * (`/api/reloj-pro/v1/*`, plan 1797623144618-reloj-checador-pro-android.md):
 * forma del token de dispositivo, extracción del Bearer, IP real detrás de
 * Cloudflare, validación de coordenadas/precisión/solicitudId y la forma
 * reducida de fila para el trabajador. Sin imports `@/` en tiempo de
 * ejecución (solo `import type`, que se borra) para que las pruebas la
 * importen con Node directo (`node scripts/test-reloj-pro.mjs`).
 */

/** Bytes del token de dispositivo (base64url → 43 caracteres, sin relleno). */
export const TOKEN_DISPOSITIVO_BYTES = 32

/** Longitud exacta del token base64url de 32 bytes. */
export const TOKEN_DISPOSITIVO_LONGITUD = 43

/** ¿La cadena tiene la forma exacta de un token de dispositivo? */
export function esTokenDispositivoForma(valor: unknown): boolean {
  if (typeof valor !== "string" || valor.length !== TOKEN_DISPOSITIVO_LONGITUD) {
    return false
  }
  for (const caracter of valor) {
    const esBase64url =
      (caracter >= "A" && caracter <= "Z") ||
      (caracter >= "a" && caracter <= "z") ||
      (caracter >= "0" && caracter <= "9") ||
      caracter === "-" ||
      caracter === "_"
    if (!esBase64url) return false
  }
  return true
}

/**
 * Extrae el token de un encabezado `Authorization: Bearer <token>`.
 * null si falta el encabezado, el esquema o el token (sin fugas: nunca
 * devuelve un valor parcial).
 */
export function extraerBearer(valor: string | null | undefined): string | null {
  if (typeof valor !== "string") return null
  const limpio = valor.trim()
  const espacio = limpio.indexOf(" ")
  if (espacio === -1) return null
  const esquema = limpio.slice(0, espacio).toLowerCase()
  if (esquema !== "bearer") return null
  const token = limpio.slice(espacio + 1).trim()
  return token.length > 0 ? token : null
}

/**
 * IP real del cliente: `cf-connecting-ip` (Cloudflare) y, sin ella, el
 * primer valor de `x-forwarded-for`. null si no hay ninguna.
 */
export function ipRealDeEncabezados(entradas: {
  get(nombre: string): string | null
}): string | null {
  const cf = entradas.get("cf-connecting-ip")
  if (typeof cf === "string" && cf.trim().length > 0) return cf.trim()
  const xff = entradas.get("x-forwarded-for")
  if (typeof xff === "string" && xff.trim().length > 0) {
    const primero = xff.split(",")[0]?.trim()
    if (primero) return primero
  }
  return null
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** ¿El `solicitudId` tiene forma de UUID? (idempotencia de la cola). */
export function esSolicitudIdValida(valor: unknown): valor is string {
  return typeof valor === "string" && UUID_RE.test(valor.trim())
}

export type CoordenadasValidas =
  | { ok: true; lat: number | null; lng: number | null }
  | { ok: false; code: string; error: string }

/**
 * Valida coordenadas de EVIDENCIA: opcionales (la app puede no lograr GPS),
 * pero si vienen deben ser finitas y en rango. `requeridas` exige ambas
 * (registro por ubicación sola). Jamás rechaza por distancia — aquí solo
 * se valida la forma.
 */
export function validarCoordenadas(
  lat: unknown,
  lng: unknown,
  opciones: { requeridas?: boolean } = {}
): CoordenadasValidas {
  const numero = (valor: unknown): number | null =>
    typeof valor === "number" && Number.isFinite(valor) ? valor : null
  const latN = numero(lat)
  const lngN = numero(lng)
  const vacias = latN === null && lngN === null
  const incompletas = (latN === null) !== (lngN === null)
  if (vacias) {
    if (opciones.requeridas === true) {
      return {
        ok: false,
        code: "coordenadas_requeridas",
        error: "La ubicación es obligatoria para registrar por ubicación.",
      }
    }
    return { ok: true, lat: null, lng: null }
  }
  if (incompletas) {
    return {
      ok: false,
      code: "coordenadas_incompletas",
      error: "Las coordenadas deben incluir latitud y longitud.",
    }
  }
  if ((latN as number) < -90 || (latN as number) > 90) {
    return {
      ok: false,
      code: "lat_invalida",
      error: "La latitud está fuera de rango (-90 a 90).",
    }
  }
  if ((lngN as number) < -180 || (lngN as number) > 180) {
    return {
      ok: false,
      code: "lng_invalido",
      error: "La longitud está fuera de rango (-180 a 180).",
    }
  }
  return { ok: true, lat: latN, lng: lngN }
}

export type PrecisionValida =
  | { ok: true; precisionM: number | null }
  | { ok: false; code: string; error: string }

/** Precisión del GPS en metros: opcional; si viene, finita y ≥ 0. */
export function validarPrecisionM(valor: unknown): PrecisionValida {
  if (valor === null || valor === undefined) {
    return { ok: true, precisionM: null }
  }
  if (typeof valor !== "number" || !Number.isFinite(valor) || valor < 0) {
    return {
      ok: false,
      code: "precision_invalida",
      error: "La precisión del GPS debe ser un número de metros ≥ 0.",
    }
  }
  return { ok: true, precisionM: valor }
}

/** Nombre de dispositivo acotado (≤ 120) o null si no llega uno útil. */
export function acotarNombreDispositivo(valor: unknown): string | null {
  const texto = typeof valor === "string" ? valor.replace(/\s+/g, " ").trim() : ""
  return texto.length > 0 ? texto.slice(0, 120) : null
}

/** Plataforma acotada (≤ 40) con default 'android'. */
export function acotarPlataforma(valor: unknown): string {
  const texto = typeof valor === "string" ? valor.trim() : ""
  return (texto.length > 0 ? texto : "android").slice(0, 40)
}

/** Versión de app acotada (≤ 40) o null. */
export function acotarVersionApp(valor: unknown): string | null {
  const texto = typeof valor === "string" ? valor.trim() : ""
  return texto.length > 0 ? texto.slice(0, 40) : null
}

/** Forma reducida de la fila de bitácora que ve el TRABAJADOR en la app. */
export interface FilaReducida {
  id: string
  folio: string
  punto: string | null
  fechaCdmx: string
  horaCdmx: string
  metodo: string
  distanciaM: number | null
  fueraDeRadio: boolean
}

/**
 * Mapea una `FilaBitacora` completa a la forma reducida del trabajador:
 * folio, punto, fecha y hora en CDMX, método, distancia y `fueraDeRadio`.
 * Sin teléfono, sin hash, sin IP — nada que la app no necesite.
 */
export function filaReducidaDe(fila: {
  id: string
  folio: string
  puntoNombre: string | null
  fechaCdmx: string
  horaCdmx: string
  metodo: string
  distanciaM: number | null
  fueraDeRadio: boolean
}): FilaReducida {
  return {
    id: fila.id,
    folio: fila.folio,
    punto: fila.puntoNombre,
    fechaCdmx: fila.fechaCdmx,
    horaCdmx: fila.horaCdmx,
    metodo: fila.metodo,
    distanciaM: fila.distanciaM,
    fueraDeRadio: fila.fueraDeRadio,
  }
}
