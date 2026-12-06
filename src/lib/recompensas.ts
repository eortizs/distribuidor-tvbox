/**
 * Dominio puro del módulo Recompensas (/modulos/recompensas): programa de
 * puntos del negocio ligado al módulo Pedidos (notas digitales). Tipos
 * compartidos por servidor y cliente, límites (espejo de los CHECK de
 * db/recompensas-schema.sql), cálculo de puntos en CENTAVOS ENTEROS (nunca
 * fracciones de flotantes), costo sugerido, validación de config/recompensa/
 * ajuste, estado de disponibilidad calculado en el servidor (el dueño nunca
 * mantiene estados) y frases cerradas de consulta por WhatsApp con textos
 * deterministas es-MX.
 *
 * Sin imports de runtime: lo consumen el repositorio, el servicio, el
 * gateway de WhatsApp y las pruebas Node-directo
 * (`node scripts/test-recompensas.mjs`). Si necesita el día de CDMX,
 * importar `hoyIsoCdmx` de `./inventario.ts` (ya compatible con el resolver
 * de pruebas).
 */

import { hoyIsoCdmx } from "./inventario.ts"

/** Regla de acumulación por default: por cada $10 MXN → 1 punto. */
export const RECOMPENSAS_MXN_POR_PUNTO_DEFAULT = 10
/** Divisor mínimo ($1 por punto). */
export const RECOMPENSAS_MXN_POR_PUNTO_MIN = 1
/** Divisor máximo ($10 000 por punto). */
export const RECOMPENSAS_MXN_POR_PUNTO_MAX = 10_000
/** Factor del costo sugerido: 2× el precio en puntos (beneficio, no pérdida). */
export const RECOMPENSAS_FACTOR_SUGERIDO = 2
/** Tope de puntos por recompensa (espejo del CHECK). */
export const RECOMPENSAS_PUNTOS_MAX = 1_000_000
/** Tope de recompensas del catálogo por tenant. */
export const RECOMPENSAS_MAX_CATALOGO = 500
/** Tope de caracteres del motivo de un ajuste (espejo del CHECK). */
export const RECOMPENSAS_MOTIVO_MAX = 200
/** Tope de puntos del monedero (espejo del CHECK). */
export const RECOMPENSAS_SALDO_MAX = 1_000_000_000

/** Modos de disponibilidad de una recompensa (UNO por recompensa). */
export type DisponibilidadRecompensa = "indefinida" | "inventario" | "fecha"

const DISPONIBILIDADES: DisponibilidadRecompensa[] = [
  "indefinida",
  "inventario",
  "fecha",
]

export interface RecompensasConfig {
  activo: boolean
  mxnPorPunto: number
  version: number
  updatedAt: string | null
}

export interface RecompensaCatalogo {
  id: string
  articuloId: string
  sku: string
  nombre: string
  precioUnitario: number
  articuloActivo: boolean
  puntos: number
  disponibilidad: DisponibilidadRecompensa
  desde: string | null
  hasta: string | null
  activa: boolean
  version: number
  /** Stock elegible (solo modo `inventario`); null = no aplica. */
  stock: number | null
}

export interface RecompensaInput {
  articuloId: string
  puntos: number
  disponibilidad: DisponibilidadRecompensa
  desde: string | null
  hasta: string | null
  activa: boolean
}

export interface AjusteInput {
  phone: string
  delta: number
  motivo: string
}

export type MotivoDisponibilidad =
  | "ok"
  | "pausada"
  | "articulo_archivado"
  | "sin_stock"
  | "fuera_de_fecha"

export interface EstadoDisponibilidad {
  disponible: boolean
  motivo: MotivoDisponibilidad
  stock: number | null
}

/* ------------------------------- cálculo --------------------------------- */

/**
 * Puntos por una base en pesos: `floor(base / divisor)` calculado en
 * CENTAVOS ENTEROS (evita el error binario de flotantes: 0.1+0.2≠0.3).
 * Nunca fracciones ni negativos; base o divisor inválidos → 0.
 */
export function calcularPuntos(baseMxn: number, mxnPorPunto: number): number {
  if (!Number.isFinite(baseMxn) || !Number.isFinite(mxnPorPunto)) return 0
  const baseCentavos = Math.round(baseMxn * 100)
  const divisorCentavos = Math.round(mxnPorPunto * 100)
  if (baseCentavos <= 0 || divisorCentavos <= 0) return 0
  return Math.floor(baseCentavos / divisorCentavos)
}

/** Base de acumulación topeada al monto depositado de la orden. */
export function baseAcreditacion(baseRenglones: number, amountMxn: number): number {
  if (!Number.isFinite(baseRenglones) || baseRenglones <= 0) {
    return Number.isFinite(amountMxn) && amountMxn > 0 ? amountMxn : 0
  }
  if (!Number.isFinite(amountMxn) || amountMxn <= 0) return 0
  return Math.min(baseRenglones, amountMxn)
}

/** Costo sugerido en puntos: `max(1, ceil(precio × 2 / divisor))`. */
export function costoSugeridoEnPuntos(
  precioUnitario: number,
  mxnPorPunto: number
): number {
  if (!Number.isFinite(precioUnitario) || !Number.isFinite(mxnPorPunto)) return 1
  const precioCentavos = Math.round(precioUnitario * 100)
  const divisorCentavos = Math.round(mxnPorPunto * 100)
  if (precioCentavos <= 0 || divisorCentavos <= 0) return 1
  const sugerido = Math.ceil((precioCentavos * RECOMPENSAS_FACTOR_SUGERIDO) / divisorCentavos)
  return Math.min(Math.max(sugerido, 1), RECOMPENSAS_PUNTOS_MAX)
}

/** Puntos → pesos equivalentes («20 puntos ≈ $200 de compras»). */
export function equivalenteEnCompras(
  puntos: number,
  mxnPorPunto: number
): number {
  if (!Number.isFinite(puntos) || puntos <= 0) return 0
  if (!Number.isFinite(mxnPorPunto) || mxnPorPunto <= 0) return 0
  return Math.round(puntos * mxnPorPunto * 100) / 100
}

/** Dinero legible es-MX con 2 decimales («$250.00»). */
export function dineroMxn(monto: number): string {
  return `$${(Number.isFinite(monto) ? monto : 0).toFixed(2)}`
}

/* ------------------------------ validación -------------------------------- */

const FECHA_ISO_RE = /^\d{4}-\d{2}-\d{2}$/

/** Fecha ISO real (YYYY-MM-DD) o null. */
function fechaIso(raw: unknown): string | null {
  if (typeof raw !== "string") return null
  const texto = raw.trim()
  if (!FECHA_ISO_RE.test(texto)) return null
  const [y, m, d] = texto.split("-").map(Number)
  const fecha = new Date(Date.UTC(y, m - 1, d))
  if (
    fecha.getUTCFullYear() !== y ||
    fecha.getUTCMonth() !== m - 1 ||
    fecha.getUTCDate() !== d
  ) {
    return null
  }
  if (y < 2000 || y > 9999) return null
  return texto
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Un id con forma de uuid evita que llegue al caster de Postgres. */
export function esUuidRecompensa(id: unknown): id is string {
  return typeof id === "string" && UUID_RE.test(id)
}

export type Validacion<T> =
  | { ok: true; valor: T }
  | { ok: false; code: string; campo?: string; error: string }

export interface ConfigInput {
  activo: boolean
  mxnPorPunto: number
}

/**
 * Valida la entrada de la regla del programa: divisor entre 1 y 10 000
 * (acepta decimal con punto), interruptor booleano.
 */
export function validarConfigInput(raw: unknown): Validacion<ConfigInput> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      ok: false,
      code: "invalid_request",
      error: "Solicitud inválida: se esperaba { activo, mxnPorPunto }.",
    }
  }
  const data = raw as Record<string, unknown>
  const activo = data.activo === true
  const rawDivisor = data.mxnPorPunto
  const divisor =
    typeof rawDivisor === "number"
      ? rawDivisor
      : typeof rawDivisor === "string" && rawDivisor.trim() !== ""
        ? Number(rawDivisor.trim())
        : NaN
  if (!Number.isFinite(divisor)) {
    return {
      ok: false,
      code: "divisor_invalido",
      campo: "mxnPorPunto",
      error: "Escribe cuántos pesos valen un punto (por ejemplo 10).",
    }
  }
  if (
    divisor < RECOMPENSAS_MXN_POR_PUNTO_MIN ||
    divisor > RECOMPENSAS_MXN_POR_PUNTO_MAX
  ) {
    return {
      ok: false,
      code: "divisor_invalido",
      campo: "mxnPorPunto",
      error: `El valor debe estar entre ${RECOMPENSAS_MXN_POR_PUNTO_MIN} y ${RECOMPENSAS_MXN_POR_PUNTO_MAX} pesos por punto.`,
    }
  }
  return {
    ok: true,
    valor: { activo, mxnPorPunto: Math.round(divisor * 100) / 100 },
  }
}

/**
 * Valida el alta/edición de una recompensa: artículo (uuid), puntos enteros
 ≥ 1, modo y fechas ISO solo en modo `fecha` con `desde <= hasta`.
 */
export function validarRecompensaInput(raw: unknown): Validacion<RecompensaInput> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      ok: false,
      code: "invalid_request",
      error:
        "Solicitud inválida: se esperaba { articuloId, puntos, disponibilidad, ... }.",
    }
  }
  const data = raw as Record<string, unknown>

  const articuloId = data.articuloId
  if (!esUuidRecompensa(articuloId)) {
    return {
      ok: false,
      code: "articulo_invalido",
      campo: "articuloId",
      error: "Elige el artículo del catálogo para esta recompensa.",
    }
  }

  const puntos = Number(data.puntos)
  if (!Number.isInteger(puntos) || puntos < 1) {
    return {
      ok: false,
      code: "puntos_invalidos",
      campo: "puntos",
      error: "Los puntos deben ser un número entero mayor a cero.",
    }
  }
  if (puntos > RECOMPENSAS_PUNTOS_MAX) {
    return {
      ok: false,
      code: "puntos_invalidos",
      campo: "puntos",
      error: `Los puntos no pueden pasar de ${RECOMPENSAS_PUNTOS_MAX.toLocaleString("es-MX")}.`,
    }
  }

  const disponibilidad = data.disponibilidad
  if (
    typeof disponibilidad !== "string" ||
    !DISPONIBILIDADES.includes(disponibilidad as DisponibilidadRecompensa)
  ) {
    return {
      ok: false,
      code: "disponibilidad_invalida",
      campo: "disponibilidad",
      error: "El modo debe ser indefinida, inventario o fecha.",
    }
  }

  let desde: string | null = null
  let hasta: string | null = null
  if (disponibilidad === "fecha") {
    desde = fechaIso(data.desde)
    hasta = fechaIso(data.hasta)
    if (!desde || !hasta) {
      return {
        ok: false,
        code: "fechas_invalidas",
        campo: "desde",
        error: "En modo fecha indica la vigencia: desde y hasta (AAAA-MM-DD).",
      }
    }
    if (desde > hasta) {
      return {
        ok: false,
        code: "fechas_invalidas",
        campo: "hasta",
        error: "La fecha final no puede ser anterior a la inicial.",
      }
    }
  }

  const activa = data.activa !== false

  return {
    ok: true,
    valor: {
      articuloId,
      puntos,
      disponibilidad: disponibilidad as DisponibilidadRecompensa,
      desde,
      hasta,
      activa,
    },
  }
}

/** Teléfono canónico de monedero: solo dígitos, 8–15 (espejo del CHECK). */
export function normalizarTelefonoMonedero(raw: unknown): string | null {
  if (typeof raw !== "string" && typeof raw !== "number") return null
  const digitos = String(raw).replace(/[^\d]/g, "")
  return /^\d{8,15}$/.test(digitos) ? digitos : null
}

/** Versión esperada del compare-and-swap (config o recompensa). */
export function validarVersionRecompensa(raw: unknown): number | null {
  const version = Number(raw)
  return Number.isInteger(version) && version > 0 ? version : null
}

/**
 * Valida un ajuste manual de puntos: delta entero ≠ 0, motivo obligatorio
 * (1–200, sin extremos en blanco) y teléfono canónico.
 */
export function validarAjusteInput(raw: unknown): Validacion<AjusteInput> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      ok: false,
      code: "invalid_request",
      error: "Solicitud inválida: se esperaba { phone, delta, motivo }.",
    }
  }
  const data = raw as Record<string, unknown>

  const phone = normalizarTelefonoMonedero(data.phone)
  if (!phone) {
    return {
      ok: false,
      code: "telefono_invalido",
      campo: "phone",
      error: "El teléfono del cliente no tiene una forma válida.",
    }
  }

  const delta = Number(data.delta)
  if (!Number.isInteger(delta) || delta === 0) {
    return {
      ok: false,
      code: "delta_invalido",
      campo: "delta",
      error: "El ajuste debe ser un número entero distinto de cero (positivo o negativo).",
    }
  }

  const motivo = typeof data.motivo === "string" ? data.motivo.trim() : ""
  if (motivo.length < 1) {
    return {
      ok: false,
      code: "motivo_requerido",
      campo: "motivo",
      error: "Escribe el motivo del ajuste (queda en el kardex de puntos).",
    }
  }
  if (motivo.length > RECOMPENSAS_MOTIVO_MAX) {
    return {
      ok: false,
      code: "motivo_invalido",
      campo: "motivo",
      error: `El motivo no puede pasar de ${RECOMPENSAS_MOTIVO_MAX} caracteres.`,
    }
  }

  return { ok: true, valor: { phone, delta, motivo } }
}

/* -------------------------- disponibilidad -------------------------------- */

/**
 * Estado de disponibilidad de una recompensa — FUENTE ÚNICA: la usan el
 * listado del panel, el canje y el texto de WhatsApp. La primera razón que
 * aplica gana (pausada → artículo archivado → fuera de fecha → sin stock).
 * El stock solo se evalúa en modo `inventario`.
 */
export function estadoDisponibilidad(
  recompensa: {
    activa: boolean
    disponibilidad: DisponibilidadRecompensa
    desde: string | null
    hasta: string | null
  },
  contexto: { hoyIso?: string; stock?: number | null; articuloActivo?: boolean }
): EstadoDisponibilidad {
  const stock =
    recompensa.disponibilidad === "inventario"
      ? Math.max(0, Math.trunc(Number(contexto.stock ?? 0)) || 0)
      : null
  if (!recompensa.activa) {
    return { disponible: false, motivo: "pausada", stock }
  }
  if (contexto.articuloActivo === false) {
    return { disponible: false, motivo: "articulo_archivado", stock }
  }
  if (recompensa.disponibilidad === "fecha") {
    const hoy = contexto.hoyIso ?? hoyIsoCdmx()
    if (!recompensa.desde || !recompensa.hasta || hoy < recompensa.desde || hoy > recompensa.hasta) {
      return { disponible: false, motivo: "fuera_de_fecha", stock }
    }
  }
  if (recompensa.disponibilidad === "inventario" && stock !== null && stock <= 0) {
    return { disponible: false, motivo: "sin_stock", stock }
  }
  return { disponible: true, motivo: "ok", stock }
}

/** Etiqueta visible del motivo de disponibilidad (badge del panel). */
export function motivoDisponibilidadEtiqueta(motivo: MotivoDisponibilidad): string {
  switch (motivo) {
    case "ok":
      return "Disponible"
    case "pausada":
      return "Pausada"
    case "articulo_archivado":
      return "Artículo archivado"
    case "sin_stock":
      return "Agotada"
    case "fuera_de_fecha":
      return "Fuera de vigencia"
  }
}

/* ------------------------ frases cerradas por WhatsApp --------------------- */

/** Minúsculas sin acentos (los teclados móviles las quitan). */
function normaliza(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
}

export type ConsultaRecompensas = "saldo" | "catalogo"

/** Frases cerradas aceptadas, ya normalizadas (sin acentos). */
const FRASES_SALDO = new Set(["puntos", "mis puntos", "saldo"])
const FRASES_CATALOGO = new Set(["recompensas", "mis recompensas", "catalogo"])

/**
 * Frase CERRADA de consulta: «puntos», «mis puntos», «saldo»,
 * «recompensas», «mis recompensas», «catalogo»/«catálogo». Cualquier otra
 * cosa → null (fail-closed: nunca secuestra un turno ni interpreta dígitos
 * que ya pertenecen al menú de pago o a la invitación de lealtad).
 */
export function parseConsultaRecompensas(text: string): ConsultaRecompensas | null {
  const token = text
    .trim()
    .replace(/^[.,;:!?¡¿"']+/, "")
    .replace(/[.,;:!?¡¿"']+$/, "")
  if (token.length === 0) return null
  const frase = normaliza(token)
  if (FRASES_SALDO.has(frase)) return "saldo"
  if (FRASES_CATALOGO.has(frase)) return "catalogo"
  return null
}

/* ------------------------------ textos es-MX ------------------------------- */

/** Tope del canal WhatsApp: mismo límite del resto del panel. */
const TEXTO_MAX = 2500

function cortar(texto: string): string {
  return texto.length <= TEXTO_MAX ? texto : `${texto.slice(0, TEXTO_MAX - 1)}…`
}

/** Consulta de saldo por WhatsApp. */
export function textoSaldoRecompensas(input: {
  puntos: number
  mxnPorPunto: number
  negocio?: string | null
}): string {
  const negocio = input.negocio?.trim() || "tu negocio"
  const puntos = Math.max(0, Math.trunc(input.puntos) || 0)
  const equivalente = equivalenteEnCompras(puntos, input.mxnPorPunto)
  const lineas = [
    `Tienes *${puntos.toLocaleString("es-MX")} puntos* en ${negocio}. 🎉`,
    "",
    `Equivale a ${dineroMxn(equivalente)} de compras. Acumulas puntos con cada pedido que pagas.`,
  ]
  if (puntos > 0) {
    lineas.push("", "Escribe *RECOMPENSAS* para ver lo que puedes canjear.")
  }
  return cortar(lineas.join("\n"))
}

/** Ítem del catálogo para el texto de WhatsApp. */
export interface ItemCatalogoTexto {
  nombre: string
  puntos: number
  disponible: boolean
}

/** Consulta de catálogo por WhatsApp (tope 2500 chars conservando renglones). */
export function textoCatalogoRecompensas(
  items: ItemCatalogoTexto[],
  input: { negocio?: string | null } = {}
): string {
  const negocio = input.negocio?.trim() || "tu negocio"
  const lineas: string[] = [`*Recompensas de ${negocio}*`]
  let cuerpo = ""
  for (const item of items) {
    const renglon = `\n• ${item.nombre} — ${item.puntos.toLocaleString("es-MX")} puntos${item.disponible ? "" : " (no disponible)"}`
    if (cuerpo.length + renglon.length + 1 > TEXTO_MAX - lineas.join("").length - 30) break
    cuerpo += renglon
  }
  if (cuerpo.length === 0) {
    lineas.push("", "Por ahora no hay recompensas disponibles para canjear.")
  } else {
    lineas.push("", cuerpo.trim(), "", "Pide tu canje en el mostrador con este número.")
  }
  return cortar(lineas.join("\n"))
}

/**
 * Bienvenida del Plan de Lealtad v2: DEJA de prometer «pronto» y explica la
 * regla vigente del programa de puntos (si está apagado, sin promesas).
 */
export function textoBienvenidaLealtadV2(input: {
  negocio?: string | null
  puntos: number
  mxnPorPunto: number
  programaActivo: boolean
}): string {
  const negocio = input.negocio?.trim() || "nuestro negocio"
  const lineas = [
    "¡Bienvenido(a) a nuestro *Plan de Lealtad*! 🎉",
    "",
    "1. *Guárdanos como contacto*: agrega este número a tu agenda con el nombre del negocio. Así siempre sabrás quién te escribe y podremos seguir en contacto.",
  ]
  if (input.programaActivo) {
    lineas.push(
      "",
      `2. *Puntos*: en ${negocio} acumulas puntos con cada pedido — por cada ${dineroMxn(input.mxnPorPunto)} compras 1 punto. Tu saldo hoy: *${Math.max(0, Math.trunc(input.puntos) || 0).toLocaleString("es-MX")} puntos*. Consulta escribiendo *PUNTOS* y las recompensas con *RECOMPENSAS*.`
    )
  } else {
    lineas.push(
      "",
      "2. *Puntos y recompensas*: pronto empezaremos a sumar puntos con cada pedido; te avisaremos aquí mismo cuando esté activo."
    )
  }
  lineas.push(
    "",
    "3. Cuando quieras dejar de recibir estos mensajes, escribe *BAJA* y te damos de baja al instante."
  )
  return cortar(lineas.join("\n"))
}

/** Invitación al Plan de Lealtad v2: menciona los puntos ganados. */
export function textoInvitacionLealtadV2(input: {
  puntosGanados: number
  programaActivo: boolean
  mxnPorPunto: number
}): string {
  const lineas = ["¡Gracias por tu compra! 🙌"]
  if (input.programaActivo && input.puntosGanados > 0) {
    lineas.push(
      "",
      `Con esta compra ganaste *${input.puntosGanados.toLocaleString("es-MX")} puntos* (por cada ${dineroMxn(input.mxnPorPunto)} compras 1 punto). Ya están en tu cuenta.`
    )
  }
  lineas.push(
    "",
    "¿Quieres unirte a nuestro *Plan de Lealtad*? Recibirás por este mismo WhatsApp promociones, avisos y fechas especiales. Es opcional y no cambia nada de tu compra.",
    "",
    "Responde con el número de tu opción:",
    "",
    "*1* - Sí, quiero unirme",
    "*2* - No, gracias"
  )
  return cortar(lineas.join("\n"))
}
