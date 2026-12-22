/**
 * Resolución de cuentas del negocio para la herramienta consultar_saldos del
 * Asistente: el propietario pregunta por «Ruben Segura» y la herramienta
 * debe elegir la cuenta correcta del tenant. Lógica PURA (sin React ni
 * imports de runtime) para poder probarla con Node directo.
 */

export interface CuentaDelNegocio {
  id: string
  /** Correo / usuario de la cuenta (users.username). */
  usuario: string
  /** Nombre completo de la entidad Cuenta; null si no fue capturado. */
  nombre: string | null
  rol: string
}

export function normalizarTextoCuenta(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
}

export type EleccionCuenta =
  | { tipo: "exacta"; cuenta: CuentaDelNegocio }
  | { tipo: "ambigua"; coincidencias: CuentaDelNegocio[] }
  | { tipo: "sin_coincidencia" }

function coincide(cuenta: CuentaDelNegocio, consulta: string, exacto: boolean): boolean {
  const usuario = normalizarTextoCuenta(cuenta.usuario)
  const nombre = cuenta.nombre ? normalizarTextoCuenta(cuenta.nombre) : null
  if (usuario === consulta || (nombre !== null && nombre === consulta)) return true
  if (exacto) return false
  return usuario.includes(consulta) || (nombre !== null && nombre.includes(consulta))
}

/**
 * Elige UNA cuenta a partir del texto que pidió el usuario:
 * - Coincidencia EXACTA (usuario o nombre, sin acentos y sin distinguir
 *   mayúsculas) gana; si hay varias exactas, es ambigua.
 * - Sin exactas, las que CONTIENEN el texto (p. ej. «Ruben Segura» calza
 *   con «Rubén Segura Peñaloza»): una sola se elige, varias son ambiguas,
 *   ninguna es sin coincidencia.
 * Jamás elige al azar entre varias: devuelve la lista para preguntar.
 */
export function elegirCuentaDeNegocio(
  cuentas: CuentaDelNegocio[],
  texto: string
): EleccionCuenta {
  const consulta = normalizarTextoCuenta(texto)
  if (consulta.length === 0) return { tipo: "sin_coincidencia" }
  const exactas = cuentas.filter((c) => coincide(c, consulta, true))
  if (exactas.length === 1) return { tipo: "exacta", cuenta: exactas[0] }
  const candidatas = exactas.length > 1 ? exactas : cuentas
  const parciales = candidatas.filter((c) => coincide(c, consulta, false))
  if (parciales.length === 1) return { tipo: "exacta", cuenta: parciales[0] }
  if (parciales.length > 1) return { tipo: "ambigua", coincidencias: parciales }
  return exactas.length > 0
    ? { tipo: "ambigua", coincidencias: exactas }
    : { tipo: "sin_coincidencia" }
}
