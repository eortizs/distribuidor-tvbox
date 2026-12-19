/**
 * Dominio PURO del detector de RENOVACIONES ATASCADAS (`mp_orders`).
 *
 * Una orden `paid` cobrada cuya renovación no llega a un estado terminal es
 * un limbo silencioso: el comprador ya pagó, el sistema «sigue intentando» y
 * nadie se entera. Caso real (orden c4ef2ec1, 9-dic-2026): el panel de
 * licencias devolvió un 502 a mitad de la compra y dejó la Idempotency-Key
 * marcada «en curso» para siempre; el scheduler reintentó cada 30 s durante
 * 48 intentos y la renovación nunca se aplicó.
 *
 * Dos reglas sobre las SEÑALES de una orden (`SenalRenovacion`, que la BD
 * deriva de `mp_orders` + `mp_order_events`):
 *
 * - `en_curso`: el último resultado del ciclo es «en curso» del panel y esa
 *   racha ya dura más que cualquier compra real del panel (el doble de la
 *   sesión máxima documentada, 300 s). Diagnóstico: candado de idempotencia
 *   colgado en el panel.
 * - `sin_resolver`: la renovación lleva demasiado tiempo sin resolverse por
 *   CUALQUIER otra causa (cerrojo interno perdido, scheduler que no avanza,
 *   un bug). Se excluyen los estados SANOS: esperar en backoff con presupuesto
 *   o un intento en vuelo reciente.
 *
 * Vivir en `lib` sin imports de servidor permite probar las reglas en Node
 * directo (scripts/test-renewal-stuck.mjs). La detección, el aviso al admin y
 * las acciones viven en src/server/mercadopago/renewal-stuck.ts.
 */

/** Racha de «en curso» más larga que esto = candado colgado (2 × 300 s del panel). */
export const EN_CURSO_ATASCO_TRAS_MS = 10 * 60_000

/** Renovación pagada sin resolverse por cualquier causa, fuera de estados sanos. */
export const SIN_RESOLVER_TRAS_MS = 30 * 60_000

/** Mientras la orden siga atascada, el admin vuelve a recibir el aviso cada día. */
export const REAVISO_CADA_MS = 24 * 60 * 60_000

/**
 * Un intento dura a lo sumo línea base (60 s) + compra (300 s) + verificación
 * (3 × 61,5 s) ≈ 9 min; con margen, un `renewal_started` más reciente que esto
 * es un intento en vuelo (sano), no un atasco.
 */
export const INTENTO_EN_VUELO_MAX_MS = 15 * 60_000

/**
 * Backoff de reintentos automáticos tras fallo transitorio. FUENTE ÚNICA:
 * `src/server/mercadopago/service.ts` importa esta lista para agendar (y
 * `renewal_retry_count < length` para agotar el presupuesto), y
 * `clasificarAtasco` usa su longitud para tratar la espera del reintento
 * como estado sano. Cambiarla aquí cambia ambos lados a la vez.
 */
export const RENEWAL_RETRY_DELAYS_MS = [60_000, 180_000, 600_000]

/** Reintentos automáticos tras fallo transitorio (longitud del backoff). */
export const PRESUPUESTO_REINTENTOS = RENEWAL_RETRY_DELAYS_MS.length

/**
 * Una vez avisado el atasco «en curso», el sondeo al panel pasa de cada 30 s a
 * este periodo: misma clave (el panel no ejecuta una segunda compra), así el
 * sistema se cura solo si el panel libera el candado, sin martillar su API ni
 * llenar la bitácora de 2 eventos por minuto.
 */
export const SONDEO_ATASCO_SEGUNDOS = 600

/** Dos claves nuevas para la misma orden deben separarse al menos esto (sesión máxima del panel). */
export const ROTACION_MANUAL_MINIMA_MS = 10 * 60_000

/** Tope de claves de idempotencia que el admin puede generar a mano para una orden. */
export const ROTACION_MANUAL_MAXIMA = 9

export type ReglaAtasco = "en_curso" | "sin_resolver"

/**
 * Señales de una orden `paid`, tal como las devuelve la BD: la cronología se
 * lee de la bitácora append-only `mp_order_events` (nada de estado que
 * limpiar en el camino caliente) y el estado de reintentos, del renglón.
 */
export interface SenalRenovacion {
  /** Primer evento de renovación de la orden (inicio del episodio). */
  primer_intento_at: string | null
  /** Nombre del último evento de la bitácora. */
  ultimo_evento: string | null
  /** Cuándo ocurrió ese último evento. */
  ultimo_evento_at: string | null
  /**
   * Inicio de la racha ACTUAL de `renewal_in_progress` (el primer «en curso»
   * después del último evento que no sea ni inicio de intento ni «en curso»).
   */
  en_curso_desde: string | null
  /** Cuántos «en curso» lleva la racha actual. */
  intentos_en_curso: number
  renewal_retry_count: number
  renewal_next_retry_at: string | null
  updated_at: string
}

export interface DiagnosticoAtasco {
  regla: ReglaAtasco
  /** Desde cuándo está atascada (ms de época). */
  desdeMs: number
  /** Minutos transcurridos desde `desdeMs` (para textos). */
  minutos: number
}

function aEpoch(value: string | null): number | null {
  if (value === null) return null
  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? null : parsed
}

/**
 * Clasifica una orden `paid` como atascada, o devuelve null si está en un
 * estado que el ciclo de renovación resuelve solo. Única fuente de la regla:
 * la usan el detector del scheduler y el listado de la sección del admin.
 */
export function clasificarAtasco(
  senal: SenalRenovacion,
  ahoraMs: number = Date.now()
): DiagnosticoAtasco | null {
  // R1: racha de «en curso» persistente.
  const enCursoDesde = aEpoch(senal.en_curso_desde)
  if (
    senal.ultimo_evento === "renewal_in_progress" &&
    enCursoDesde !== null &&
    ahoraMs - enCursoDesde >= EN_CURSO_ATASCO_TRAS_MS
  ) {
    return { regla: "en_curso", desdeMs: enCursoDesde, minutos: minutosDesde(enCursoDesde, ahoraMs) }
  }

  // Estados sanos: el ciclo llega a un terminal por su cuenta.
  const proximoReintento = aEpoch(senal.renewal_next_retry_at)
  const esperaEnBackoff =
    senal.renewal_retry_count <= PRESUPUESTO_REINTENTOS &&
    proximoReintento !== null &&
    proximoReintento > ahoraMs
  const ultimoEn = aEpoch(senal.ultimo_evento_at)
  const intentoEnVuelo =
    senal.ultimo_evento === "renewal_started" &&
    ultimoEn !== null &&
    ultimoEn > ahoraMs - INTENTO_EN_VUELO_MAX_MS

  // R2: pagada sin resolver por cualquier otra causa.
  const desde = aEpoch(senal.primer_intento_at) ?? aEpoch(senal.updated_at)
  if (
    desde !== null &&
    !esperaEnBackoff &&
    !intentoEnVuelo &&
    ahoraMs - desde >= SIN_RESOLVER_TRAS_MS
  ) {
    return { regla: "sin_resolver", desdeMs: desde, minutos: minutosDesde(desde, ahoraMs) }
  }
  return null
}

function minutosDesde(desdeMs: number, ahoraMs: number): number {
  return Math.max(0, Math.floor((ahoraMs - desdeMs) / 60_000))
}

/** Resultado legible del último evento de la bitácora (para avisos y UI). */
export function etiquetaUltimoEvento(evento: string | null): string {
  switch (evento) {
    case "renewal_skipped_busy":
      return "otra renovación de la misma orden sigue en curso"
    case "renewal_retry_scheduled":
      return "reintento agendado"
    case "renewal_started":
      return "intento iniciado"
    case "renewal_panel_ok":
      return "compra enviada al panel, sin verificar"
    case "renewal_verification_inconclusive":
      return "verificación sin concluir"
    case "renewal_blocked_recent":
      return "bloqueada por una renovación reciente del mismo cliente"
    case "renewal_key_rotated":
      return "clave de reintento nueva generada"
    case null:
      return "sin intentos registrados"
    default:
      return evento
  }
}

/** Id corto de una orden (los 8 primeros caracteres) para textos. */
export function idCorto(orderId: string): string {
  return orderId.slice(0, 8)
}

/** «+1 mes», «+3 meses», «+3 meses + 1 mes de regalo». */
export function etiquetaMeses(months: number, bonusMonths: number): string {
  const base = `+${months} ${months === 1 ? "mes" : "meses"}`
  return bonusMonths > 0
    ? `${base} + ${bonusMonths} ${bonusMonths === 1 ? "mes de regalo" : "meses de regalo"}`
    : base
}

export interface TextoAtascoInput {
  userName: string
  months: number
  bonusMonths: number
  diagnostico: DiagnosticoAtasco
  intentosEnCurso: number
  ultimoEvento: string | null
  orderId: string
  /** Otra orden del mismo cliente renovada DESPUÉS de crearse esta. */
  otraOrderId: string | null
}

/** Línea corta con el motivo, para la sección del admin. */
export function diagnosticoAtasco(input: TextoAtascoInput): string {
  const { diagnostico } = input
  if (diagnostico.regla === "en_curso") {
    return `El panel de FlujoTV lleva ${diagnostico.minutos} min reportando la compra «en curso» (${input.intentosEnCurso} ${input.intentosEnCurso === 1 ? "intento" : "intentos"}).`
  }
  return `Lleva ${diagnostico.minutos} min sin completarse. Último resultado: ${etiquetaUltimoEvento(input.ultimoEvento)}.`
}

/**
 * Aviso al admin (campana + espejo de WhatsApp). El comprador NO lo recibe:
 * desde su perspectiva la renovación sigue en curso y solo se le muestra un
 * fallo CONFIRMADO.
 */
export function textoAvisoAtasco(input: TextoAtascoInput): {
  title: string
  body: string
} {
  const meses = etiquetaMeses(input.months, input.bonusMonths)
  const head =
    `${input.userName} (${meses}): el pago quedó registrado, pero la renovación no se ha aplicado. `
  const motivo =
    input.diagnostico.regla === "en_curso"
      ? `El panel de FlujoTV lleva ${input.diagnostico.minutos} min reportando la compra «en curso»: puede ser una compra colgada en el panel. `
      : `Lleva ${input.diagnostico.minutos} min sin completarse (último resultado: ${etiquetaUltimoEvento(input.ultimoEvento)}). `
  const otra = input.otraOrderId
    ? ` Otra orden (${idCorto(input.otraOrderId)}) ya renovó a ${input.userName} después de este pago: si esta no se aplicó, corresponde reembolso.`
    : ""
  return {
    // Título corto a propósito: en la campana comparte renglón con el badge
    // y uno más largo se corta («Renovación sin completar…», visto en captura).
    title: "Renovación sin aplicar",
    body:
      head +
      motivo +
      `Revisa el vencimiento de ${input.userName} en el panel y resuélvelo en Clientes → Renovaciones atascadas. Orden ${idCorto(input.orderId)}.` +
      otra,
  }
}
