/*
 * Verificación determinística de un comprobante de transferencia contra los
 * datos reales de la orden. Dominio puro (sin IO ni LLM): el modelo
 * RECEIPT_SCAN_MODEL extrae los datos impresos y AQUÍ se decide si el pago
 * cumple las condiciones de autorización:
 *
 *   1. Fecha dentro del mes actual (la hora es informativa).
 *   2. CONCEPTO DE PAGO LIBRE (2026-11-29, metodología de Pedidos/links):
 *      el código impreso YA NO es condición de autorización — el llamador
 *      pasa `conceptCode: ""` y la condición no se evalúa. El código sigue
 *      entregándose (folio del ticket, señal de descubrimiento del
 *      Asistente, columna «Concepto» del reporte SPEI), pero un comprobante
 *      sin código o con otro concepto no se rechaza por eso: el pago se
 *      confirma por el DEPÓSITO acreditado (importe exacto + ventana,
 *      `verifying`). El modo con código se conserva para el replay del
 *      criterio histórico.
 *   3. Importe ≥ al importe congelado de la orden (pago exacto o a favor;
 *      un faltante no autoriza).
 *
 * Estrictos SOLO en fecha e importe (el código dejó de serlo). El
 * beneficiario es TOLERANTE: los comprobantes traen nombres ambiguos, así
 * que basta con que cada palabra del titular configurado aparezca completa
 * («ENRIQUE ORTIZ», «Enrique Ortiz Santos», «ORTIZ, ENRIQUE») o como
 * inicial suelta («E. Ortiz», «Enrique O»); si el comprobante no arroja
 * beneficiario legible tampoco bloquea (el origen/destino implícito ya lo
 * resolvió el modelo al extraer). Un nombre ajeno completo sí rechaza:
 * otra persona, otra cuenta.
 */

export interface DatosComprobante {
  fecha: string | null
  hora: string | null
  concepto: string | null
  importe: string | null
  moneda: string | null
  beneficiario: string | null
  emisor: string | null
}

export interface CondicionEvaluada {
  /** Clave estable: fecha | codigo | importe | beneficiario. */
  key: "fecha" | "codigo" | "importe" | "beneficiario"
  label: string
  passed: boolean
  /** Detalle legible de lo que se esperaba y lo que se leyó. */
  detail: string
}

/** Tolerancia para importes con redondeo del banco (p. ej. 99.99 vs 100). */
const AMOUNT_TOLERANCE_MXN = 0.01

/**
 * Normaliza texto para comparaciones: minúsculas, sin acentos ni signos.
 * Exportada para el descubrimiento del Asistente (el código impreso en el
 * comprobante se busca dentro del concepto leído con la MISMA tolerancia
 * que usa la evaluación de condiciones).
 */
export function normalizarTexto(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
}

/** Tokens normalizados (palabras e iniciales) de un nombre impreso. */
function tokensDeNombre(value: string): string[] {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 0)
}

/** "2026-11-08" → { year, month } | null (formato estricto). */
function parseFechaIso(
  value: string | null
): { year: number; month: number } | null {
  if (!value) return null
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(value)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  if (month < 1 || month > 12) return null
  return { year, month }
}

/**
 * Importe de un comprobante sin el SIGNO del cargo. La app del banco del
 * pagador imprime la transferencia ENVIADA con signo negativo («$ -5.00» en
 * BBVA, «-100.00» en otras) y el modelo la transcribe tal cual; el importe
 * del pago es su MAGNITUD. Comparar el signo rechazaba pagos correctos
 * (caso 2BUP: esperado 5.00, leído -5.00). Acepta el menos ASCII, el menos
 * Unicode (U+2212), los guiones largos y las variantes de ancho.
 */
export function sinSignoDeCargo(value: string | null): string | null {
  if (value === null) return null
  const sinSigno = value
    .replace(/^[\s$]*[-−–—－﹣]+[\s$]*/, "")
    .replace(/[-−–—－﹣\s]+$/, "")
    .trim()
  return sinSigno.length > 0 ? sinSigno : value.trim()
}

function parseImporte(value: string | null): number | null {
  const normalized = sinSignoDeCargo(value)?.replace(/[,\s$]/g, "") ?? null
  if (normalized === null) return null
  const parsed = Number(normalized)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

/** Resultado de la atribución sin código impreso. */
export interface ConceptoSinCodigo<T> {
  /** Concepto atribuido (null = nada atribuido). */
  concept: T | null
  /**
   * true = había varios conceptos y ninguna señal única (importe ilegible,
   * sin precio o varios con el mismo importe): fail-closed, se pide el
   * código en vez de adivinar.
   */
  ambigua: boolean
}

/**
 * Atribución de un comprobante SIN código impreso (CONCEPTO DE PAGO LIBRE):
 * con UN solo concepto activo ese es el pago; con varios, el IMPORTE leído
 * desambigua contra el precio de la licencia de cada usuario (el mismo
 * criterio de `desambiguarComprobantePorConcepto` de links-pago: importe
 * exacto a centavos). Devuelve `{ concept: null, ambigua: true }` cuando no
 * hay forma segura de ligar — el llamador pide el código y no crea nada.
 * `precioDe` devuelve el precio por licencia del usuario del concepto (null
 * = desconocido: no puede coincidir). `tolerancia` en CENTAVOS (default 1).
 */
export function elegirConceptoSinCodigo<T>(input: {
  conceptos: readonly T[]
  precioDe: (concept: T) => number | null
  importeTexto: string | null
  tolerancia?: number
}): ConceptoSinCodigo<T> {
  if (input.conceptos.length === 0) return { concept: null, ambigua: false }
  if (input.conceptos.length === 1) {
    return { concept: input.conceptos[0], ambigua: false }
  }
  const importe = parseImporte(input.importeTexto)
  if (importe === null) return { concept: null, ambigua: true }
  const tolerancia = input.tolerancia ?? 1
  const importeCentavos = Math.round(importe * 100)
  const coinciden = input.conceptos.filter((concept) => {
    const precio = input.precioDe(concept)
    if (precio === null) return false
    // Comparación en CENTAVOS enteros: el `<= 0.01` en flotante pierde por
    // la representación binaria (|99.99 − 100| = 0.010000000000005116) y
    // rechazaría un pago real a centavos de la diferencia.
    return (
      Math.abs(Math.round(precio * 100) - importeCentavos) <= tolerancia
    )
  })
  if (coinciden.length === 1) return { concept: coinciden[0], ambigua: false }
  return { concept: null, ambigua: true }
}

/**
 * Evalúa las condiciones contra los datos de la orden. `conceptCode` es el
 * código de pago entregado al comprador; VACÍO omite la condición por
 * completo (CONCEPTO DE PAGO LIBRE, 2026-11-29: el flujo de renovaciones
 * pasa "" y el pago se valida por fecha/importe/beneficiario). `now` se
 * inyecta para poder probar; en producción es el momento del escaneo.
 *
 * `modo` elige el set de condiciones:
 *   - "completo" (default): fecha del mes + importe ≥ + beneficiario
 *     tolerante (+ concepto SOLO si `conceptCode` no es vacío) — el flujo de
 *     RENOVACIONES de FlujoTV.
 *   - "pago_libre": SOLO importe EXACTO (a centavos) — órdenes de pago
 *     (cobros abiertos): el comprobante de un pagador externo no siempre
 *     imprime fecha o beneficiario, y la confirmación real del dinero no la
 *     da el papel sino el DEPÓSITO acreditado en la cuenta (importe exacto +
 *     ventana, ver orden-pago/deposit-check.ts).
 */
export function evaluarCondiciones(input: {
  datos: DatosComprobante
  conceptCode: string
  amountMxn: number
  /** Titular esperado; solo se evalúa en modo "completo". */
  holderName?: string
  now?: Date
  modo?: "completo" | "pago_libre"
}): CondicionEvaluada[] {
  const now = input.now ?? new Date()
  const modo = input.modo ?? "completo"
  const conceptCode = input.conceptCode.trim().toUpperCase()
  const expected = {
    fecha: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`,
    codigo: conceptCode,
    importe: input.amountMxn.toFixed(2),
    beneficiario: input.holderName ?? "",
  }

  // 1. Fecha dentro del mes actual (año y mes iguales; el día puede ser
  //    cualquiera del mes vigente, incluso hoy).
  const fecha = parseFechaIso(input.datos.fecha)
  const fechaOk =
    fecha !== null &&
    fecha.year === now.getFullYear() &&
    fecha.month === now.getMonth() + 1

  // 2. El concepto menciona el código de pago entregado al comprador,
  //    ignorando mayúsculas, acentos, espacios y signos («PVNE», «p-v-ne»,
  //    «pago PVNE»… todo pasa; otro código no). El comprador escribe SOLO
  //    el código: la orden ya lo liga al usuario renovado.
  const codigoOk =
    conceptCode.length > 0 &&
    input.datos.concepto !== null &&
    normalizarTexto(input.datos.concepto).includes(
      normalizarTexto(conceptCode)
    )

  // 3. Importe leído ≥ importe de la orden (pago exacto o a favor; un
  //    faltante no autoriza). Sin importe legible, falla. En modo
  //    "pago_libre" el importe debe ser EXACTO (a centavos): es el mismo
  //    criterio del casado del depósito en la cuenta.
  const importe = parseImporte(input.datos.importe)
  const importeOk =
    importe !== null &&
    (modo === "pago_libre"
      ? Math.abs(importe - input.amountMxn) <= AMOUNT_TOLERANCE_MXN
      : importe >= input.amountMxn - AMOUNT_TOLERANCE_MXN)

  // 4. Beneficiario TOLERANTE (no estricto): cada palabra del titular debe
  //    aparecer completa en el nombre impreso O como inicial suelta
  //    («E. Ortiz» cubre a Enrique; «Enrique O» cubre a Ortiz); sin
  //    beneficiario legible no bloquea. Un nombre ajeno completo sin ninguna
  //    coincidencia sí rechaza (otra persona, otra cuenta). SOLO en modo
  //    "completo" (se evalúa dentro del push de condiciones).

  const condiciones: CondicionEvaluada[] = []
  // Fecha dentro del mes actual: SOLO en modo "completo" (renovaciones). El
  // comprobante de un pagador externo no siempre imprime la fecha.
  if (modo === "completo") {
    condiciones.push({
      key: "fecha",
      label: "Fecha del comprobante (mes actual)",
      passed: fechaOk,
      detail: `esperado ${expected.fecha}; leído ${input.datos.fecha ?? "ilegible"}`,
    })
  }
  // Condición del código de pago: solo con órdenes de la era del concepto
  // (las previas conservan el flujo de verificación original).
  if (conceptCode.length > 0) {
    condiciones.push({
      key: "codigo",
      label: `Concepto de pago '${conceptCode}'`,
      passed: codigoOk,
      detail: `esperado '${conceptCode}'; leído ${input.datos.concepto ? `«${input.datos.concepto}»` : "ilegible"}`,
    })
  }
  condiciones.push({
    key: "importe",
    label:
      modo === "pago_libre"
        ? `Importe exacto de ${expected.importe} MXN`
        : `Importe de ${expected.importe} MXN`,
    passed: importeOk,
    detail: `esperado ${modo === "pago_libre" ? "" : "≥ "}${expected.importe}; leído ${input.datos.importe ?? "ilegible"}`,
  })
  // Beneficiario TOLERANTE (no estricto): cada palabra del titular debe
  // aparecer completa en el nombre impreso O como inicial suelta
  // («E. Ortiz» cubre a Enrique; «Enrique O» cubre a Ortiz); sin
  // beneficiario legible no bloquea. Un nombre ajeno completo sin ninguna
  // coincidencia sí rechaza (otra persona, otra cuenta). SOLO en modo
  // "completo": el pagador de una orden de pago no siempre imprime el
  // beneficiario y el dinero se confirma por el depósito en la cuenta.
  if (modo === "completo") {
    const holderWords = (input.holderName ?? "")
      .split(/\s+/)
      .map((word) => normalizarTexto(word))
      .filter((word) => word.length > 0)
    const beneficiarioTokens =
      input.datos.beneficiario !== null
        ? tokensDeNombre(input.datos.beneficiario)
        : []
    const beneficiarioNorm = beneficiarioTokens.join("")
    const beneficiarioOk =
      holderWords.length === 0 ||
      beneficiarioNorm.length === 0 ||
      holderWords.every((word) =>
        beneficiarioNorm.includes(word) ||
        beneficiarioTokens.some(
          (token) => token.length === 1 && token[0] === word[0]
        )
      )
    condiciones.push({
      key: "beneficiario",
      label: `Beneficiario ${expected.beneficiario} (tolerante)`,
      passed: beneficiarioOk,
      detail: `leído ${
        input.datos.beneficiario
          ? `«${input.datos.beneficiario}»`
          : "ilegible (no bloquea)"
      }`,
    })
  }
  return condiciones
}
