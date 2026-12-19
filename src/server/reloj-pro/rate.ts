/*
 * Buckets en memoria de tope por minuto para la API de dispositivos
 * «Reloj Checador Pro» (`/api/reloj-pro/v1/*`):
 *  - POST /auth/login → 10/min por IP real (cf-connecting-ip, fallback XFF)
 *    y 5/min por correo (dos claves independientes);
 *  - POST /registros y /registros-ubicacion → 30/min por dispositivo;
 *  - lecturas (GET /puntos, /registros, /resumen, /trabajadores,
 *    /dispositivos) → 60/min por dispositivo.
 * Mismo contrato que los buckets del gateway y del reloj Lite
 * (`src/server/reloj-checador/rate.ts`): ventana fija de 60 s, expirados se
 * reciclan al superar el tope de claves. El núcleo es PURO e inyectable
 * (`consumirBucket`) para que las pruebas lo ejerzan sin estado global.
 */

export interface Bucket {
  count: number
  resetAt: number
}

export const RELOJ_PRO_VENTANA_MS = 60_000
export const RELOJ_PRO_MAX_CLAVES = 5_000

export const RELOJ_PRO_LOGIN_IP_MAX = 10
export const RELOJ_PRO_LOGIN_EMAIL_MAX = 5
export const RELOJ_PRO_REGISTRO_MAX = 30
export const RELOJ_PRO_LECTURA_MAX = 60

/** Núcleo puro: consume 1 de la clave y decide si pasa el tope. */
export function consumirBucket(
  mapa: Map<string, Bucket>,
  clave: string,
  tope: number,
  ahora: number
): boolean {
  if (mapa.size > RELOJ_PRO_MAX_CLAVES) {
    for (const [k, bucket] of mapa) {
      if (bucket.resetAt <= ahora) mapa.delete(k)
    }
  }
  const bucket = mapa.get(clave)
  if (!bucket || bucket.resetAt <= ahora) {
    mapa.set(clave, { count: 1, resetAt: ahora + RELOJ_PRO_VENTANA_MS })
    return true
  }
  bucket.count += 1
  return bucket.count <= tope
}

const globalForRate = globalThis as typeof globalThis & {
  __relojProRateBuckets?: Map<string, Bucket>
}

function buckets(): Map<string, Bucket> {
  return (globalForRate.__relojProRateBuckets ??= new Map())
}

/** ¿Pasa? `familia` distingue el bucket (login-ip/login-email/registro/lectura). */
export function permitir(clave: string, tope: number): boolean {
  return consumirBucket(buckets(), clave, tope, Date.now())
}

/** Clave compuesta `<familia>:<valor>` (IP, correo o deviceId). */
export function claveRate(
  familia: "login-ip" | "login-email" | "registro" | "lectura",
  valor: string
): string {
  return `${familia}:${valor}`
}
