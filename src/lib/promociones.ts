/**
 * Dominio puro de PROMOCIONES y COMBOS del módulo Recompensas
 * (/modulos/recompensas): la capa de DESCUENTO del negocio sobre su catálogo
 * de Artículos/Servicios.
 *
 *  - PROMOCIÓN por artículo: «2x1» / «3x2» (o cualquier NxM válido) con
 *    CUPO de unidades («los siguientes 100 artículos entran al 2x1») y
 *    VIGENCIA opcional («hasta …»).
 *  - COMBO / paquete: conjunto de artículos con cantidad y un PRECIO FIJO de
 *    paquete, también con cupo y vigencia.
 *
 * El estado (pausada, fuera de vigencia, cupo agotado) SE CALCULA aquí y
 * NUNCA se guarda: el dueño solo configura. Los importes se calculan en
 * CENTAVOS ya redondeados (misma regla de `nota-digital.ts`) para que el
 * total mostrado en el panel, el que cobra el servidor y el que se deposita
 * sean exactamente el mismo número.
 *
 * Sin BD ni React: lo consumen el repositorio, la venta (nota digital), las
 * rutas HTTP, las tools del Asistente y las pruebas Node-directo
 * (`node scripts/test-promociones.mjs`).
 */

import { parsearPrecio } from "./articulos.ts"
import { hoyIsoCdmx } from "./inventario.ts"
import { calcularLinea, redondearCentavos } from "./nota-digital.ts"

/* ------------------------------- límites --------------------------------- */

/** Unidades que se lleva el cliente por grupo (mínimo 2: un 1x1 no es promo). */
export const PROMOCION_LLEVA_MIN = 2
/** Tope de unidades por grupo (un 10x9 ya es un descuento de mayoreo). */
export const PROMOCION_LLEVA_MAX = 10
/** Mínimo de unidades que se pagan por grupo. */
export const PROMOCION_PAGA_MIN = 1
/** Tope del cupo de unidades de una promoción o combo (espejo del CHECK). */
export const PROMOCION_UNIDADES_MAX = 1_000_000
/** Tope de promociones por tenant. */
export const PROMOCIONES_MAX_POR_TENANT = 500
/** Tope de combos por tenant. */
export const COMBOS_MAX_POR_TENANT = 200
/** Renglones máximos de un combo. */
export const COMBO_MAX_ITEMS = 20
/** Nombre del combo (espejo del CHECK). */
export const COMBO_NOMBRE_MAX = 120
/** Descripción del combo (espejo del CHECK). */
export const COMBO_DESCRIPCION_MAX = 500
/** Precio máximo del combo (espejo del CHECK). */
export const COMBO_PRECIO_MAX = 1_000_000
/** Cantidad máxima por renglón de combo (espejo de numeric(10,3)). */
export const COMBO_CANTIDAD_MAX = 9999.999

/** Presets que ofrece el panel: los dos casos que pidió el dueño. */
export const PROMOCION_TIPOS = [
  {
    id: "2x1",
    lleva: 2,
    paga: 1,
    etiqueta: "2x1",
    titulo: "2×1",
    descripcion: "Lleva 2 y paga 1",
  },
  {
    id: "3x2",
    lleva: 3,
    paga: 2,
    etiqueta: "3x2",
    titulo: "3×2",
    descripcion: "Lleva 3 y paga 2",
  },
] as const

export type PromocionTipoId = (typeof PROMOCION_TIPOS)[number]["id"]

/* --------------------------------- tipos --------------------------------- */

/** Par «lleva N, paga M» ya validado. */
export interface TipoPromocion {
  lleva: number
  paga: number
}

/** Promoción de un artículo del catálogo (lo que ve el panel). */
export interface PromocionArticulo {
  id: string
  articuloId: string
  sku: string
  nombre: string
  precioUnitario: number
  articuloActivo: boolean
  lleva: number
  paga: number
  /** Etiqueta derivada («2x1»): nunca se guarda. */
  etiqueta: string
  /** Cupo de unidades que entran a la promoción; null = sin límite. */
  unidadesMax: number | null
  unidadesUsadas: number
  /** Vigencia opcional (YYYY-MM-DD, día de CDMX); null = sin límite. */
  desde: string | null
  hasta: string | null
  activa: boolean
  version: number
}

export interface PromocionInput {
  articuloId: string
  lleva: number
  paga: number
  unidadesMax: number | null
  desde: string | null
  hasta: string | null
  activa: boolean
}

/** Renglón de un combo, con los datos del artículo resueltos. */
export interface ComboItem {
  articuloId: string
  sku: string
  nombre: string
  um: string
  precioUnitario: number
  cantidad: number
  articuloActivo: boolean
}

export interface Combo {
  id: string
  nombre: string
  descripcion: string | null
  items: ComboItem[]
  /** Precio fijo del paquete. */
  precio: number
  /** Suma de los componentes a precio de lista (informativo). */
  precioLista: number
  /** precioLista − precio (positivo = el cliente ahorra). */
  ahorro: number
  unidadesMax: number | null
  unidadesUsadas: number
  desde: string | null
  hasta: string | null
  activo: boolean
  version: number
}

export interface ComboItemInput {
  articuloId: string
  cantidad: number
}

export interface ComboInput {
  nombre: string
  descripcion: string | null
  items: ComboItemInput[]
  precio: number
  unidadesMax: number | null
  desde: string | null
  hasta: string | null
  activo: boolean
}

export type Validacion<T> =
  | { ok: true; valor: T }
  | { ok: false; code: string; campo?: string; error: string }

/* ------------------------------ tipo NxM --------------------------------- */

/** Etiqueta canónica de un par («2x1»). */
export function etiquetaPromocion(lleva: number, paga: number): string {
  return `${lleva}x${paga}`
}

/**
 * Lee el tipo de promoción de lo que mande el cliente o el Asistente:
 * «2x1», «2 x 1», «2×1», «2*1» o `{ lleva, paga }`. Devuelve null si no es
 * un par válido (lleva entero 2–10, paga entero 1…lleva−1).
 */
export function parsearTipoPromocion(raw: unknown): TipoPromocion | null {
  let lleva: number
  let paga: number
  if (typeof raw === "string") {
    const coincidencia = /^\s*(\d{1,2})\s*[x×*]\s*(\d{1,2})\s*$/i.exec(raw)
    if (!coincidencia) return null
    lleva = Number(coincidencia[1])
    paga = Number(coincidencia[2])
  } else if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const data = raw as Record<string, unknown>
    lleva = Number(data.lleva)
    paga = Number(data.paga)
  } else {
    return null
  }
  if (!Number.isInteger(lleva) || !Number.isInteger(paga)) return null
  if (lleva < PROMOCION_LLEVA_MIN || lleva > PROMOCION_LLEVA_MAX) return null
  if (paga < PROMOCION_PAGA_MIN || paga >= lleva) return null
  return { lleva, paga }
}

/** Texto legible del tipo («2×1 · Lleva 2 y paga 1»). */
export function descripcionTipoPromocion(tipo: TipoPromocion): string {
  const preset = PROMOCION_TIPOS.find(
    (opcion) => opcion.lleva === tipo.lleva && opcion.paga === tipo.paga
  )
  return preset
    ? preset.descripcion
    : `Lleva ${tipo.lleva} y paga ${tipo.paga}`
}

/* --------------------------------- cupos --------------------------------- */

/** Redondeo a milésimas (las cantidades del catálogo son numeric(10,3)). */
function redondearMilesimas(valor: number): number {
  return Math.round(valor * 1000) / 1000
}

/**
 * Unidades que aún entran a la promoción/combo; null = sin límite. Nunca
 * negativo: un cupo consumido de más (p. ej. por una limpieza de órdenes)
 * simplemente se reporta como agotado.
 */
export function unidadesRestantes(promo: {
  unidadesMax: number | null
  unidadesUsadas: number
}): number | null {
  if (promo.unidadesMax === null) return null
  const max = Number(promo.unidadesMax)
  const usadas = Number(promo.unidadesUsadas)
  if (!Number.isFinite(max)) return null
  if (!Number.isFinite(usadas)) return 0
  return Math.max(0, redondearMilesimas(max - usadas))
}

/* ------------------------------- vigencia -------------------------------- */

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

/** ¿La fecha de hoy (CDMX) cae dentro de la vigencia? */
export function dentroDeVigencia(
  promo: { desde: string | null; hasta: string | null },
  hoyIso: string = hoyIsoCdmx()
): boolean {
  if (promo.desde && hoyIso < promo.desde) return false
  if (promo.hasta && hoyIso > promo.hasta) return false
  return true
}

export type MotivoPromocion =
  | "ok"
  | "pausada"
  | "articulo_archivado"
  | "fuera_de_vigencia"
  | "cupo_agotado"

export interface EstadoPromocion {
  disponible: boolean
  motivo: MotivoPromocion
  unidadesRestantes: number | null
}

/**
 * Estado de una promoción o combo — FUENTE ÚNICA (panel, venta y Asistente).
 * Gana la primera razón que aplica: pausada → artículo archivado → fuera de
 * vigencia → cupo agotado.
 */
export function estadoPromocion(
  promo: {
    activa: boolean
    desde: string | null
    hasta: string | null
    unidadesMax: number | null
    unidadesUsadas: number
  },
  contexto: { hoyIso?: string; articuloActivo?: boolean } = {}
): EstadoPromocion {
  const restantes = unidadesRestantes(promo)
  if (!promo.activa) return { disponible: false, motivo: "pausada", unidadesRestantes: restantes }
  if (contexto.articuloActivo === false) {
    return { disponible: false, motivo: "articulo_archivado", unidadesRestantes: restantes }
  }
  if (!dentroDeVigencia(promo, contexto.hoyIso ?? hoyIsoCdmx())) {
    return { disponible: false, motivo: "fuera_de_vigencia", unidadesRestantes: restantes }
  }
  if (restantes !== null && restantes <= 0) {
    return { disponible: false, motivo: "cupo_agotado", unidadesRestantes: 0 }
  }
  return { disponible: true, motivo: "ok", unidadesRestantes: restantes }
}

/** Etiqueta visible del motivo (badge del panel). */
export function motivoPromocionEtiqueta(motivo: MotivoPromocion): string {
  switch (motivo) {
    case "ok":
      return "Activa"
    case "pausada":
      return "Pausada"
    case "articulo_archivado":
      return "Artículo archivado"
    case "fuera_de_vigencia":
      return "Fuera de vigencia"
    case "cupo_agotado":
      return "Cupo agotado"
  }
}

/* ------------------------------- importes -------------------------------- */

export interface PromocionAplicada {
  /** Unidades de la línea que entran a la promoción (consumen cupo). */
  unidadesCubiertas: number
  /** Unidades que el cliente NO paga. */
  unidadesBonificadas: number
  /** Unidades que el cliente paga. */
  unidadesCobradas: number
  /** Importe a precio de lista (sin promoción). */
  importeBruto: number
  /** Importe que se cobra (ya con la promoción). */
  importe: number
  /** importeBruto − importe. */
  ahorro: number
}

/**
 * Aplica una promoción NxM a un renglón, respetando el CUPO de unidades:
 * solo las primeras `unidadesRestantes` unidades participan (el resto se
 * cobra a precio de lista) y, dentro de ellas, cada grupo de `lleva` regala
 * `lleva − paga` unidades.
 *
 * Ej. 2x1 con cupo 3 y una línea de 5: entran 3 (regala 1) y las otras 2 se
 * cobran normal → el cliente paga 4 de 5. El cupo consumido es 3.
 */
export function aplicarPromocion(input: {
  precioUnitario: number
  cantidad: number
  lleva: number
  paga: number
  unidadesRestantes: number | null
}): PromocionAplicada {
  const cantidad = Number(input.cantidad)
  const precio = Number(input.precioUnitario)
  const importeBruto = calcularLinea(precio, cantidad)
  if (!Number.isFinite(importeBruto) || cantidad <= 0) {
    return {
      unidadesCubiertas: 0,
      unidadesBonificadas: 0,
      unidadesCobradas: Number.isFinite(cantidad) ? Math.max(0, cantidad) : 0,
      importeBruto: Number.isFinite(importeBruto) ? importeBruto : 0,
      importe: Number.isFinite(importeBruto) ? importeBruto : 0,
      ahorro: 0,
    }
  }
  const tope =
    input.unidadesRestantes === null
      ? cantidad
      : Math.min(cantidad, Math.max(0, Number(input.unidadesRestantes) || 0))
  const cubiertas = redondearMilesimas(tope)
  const grupos = Math.floor(cubiertas / input.lleva + 1e-9)
  const bonificadas = redondearMilesimas(
    Math.min(cubiertas, grupos * (input.lleva - input.paga))
  )
  const cobradas = redondearMilesimas(cantidad - bonificadas)
  const importe = redondearCentavos(precio * cobradas)
  const importeFinal = Number.isFinite(importe) ? importe : importeBruto
  return {
    unidadesCubiertas: cubiertas,
    unidadesBonificadas: bonificadas,
    unidadesCobradas: cobradas,
    importeBruto,
    importe: importeFinal,
    ahorro: redondearCentavos(importeBruto - importeFinal),
  }
}

/** Renglón de comanda con la promoción ya aplicada (mismo shape que la nota). */
export interface LineaPromocion {
  sku: string
  nombre: string
  um: string
  precioUnitario: number
  cantidad: number
  /** Importe que se COBRA (con promoción aplicada). */
  importeLinea: number
  /** Etiqueta de la promoción aplicada («2x1») o null. */
  promocion: string | null
  /** Importe a precio de lista; null cuando no hubo promoción. */
  importeBruto: number | null
  unidadesBonificadas: number
  /** Unidades que consumieron el cupo de la promoción (0 sin promoción). */
  unidadesCubiertas: number
}

/** Renglón de un artículo del catálogo, con o sin promoción. */
export function lineaDeArticulo(input: {
  sku: string
  nombre: string
  um: string
  precioUnitario: number
  cantidad: number
  promocion?: (TipoPromocion & { unidadesRestantes: number | null }) | null
}): LineaPromocion {
  const base = {
    sku: input.sku,
    nombre: input.nombre,
    um: input.um,
    precioUnitario: input.precioUnitario,
    cantidad: input.cantidad,
  }
  if (!input.promocion) {
    return {
      ...base,
      importeLinea: calcularLinea(input.precioUnitario, input.cantidad),
      promocion: null,
      importeBruto: null,
      unidadesBonificadas: 0,
      unidadesCubiertas: 0,
    }
  }
  const aplicada = aplicarPromocion({
    precioUnitario: input.precioUnitario,
    cantidad: input.cantidad,
    lleva: input.promocion.lleva,
    paga: input.promocion.paga,
    unidadesRestantes: input.promocion.unidadesRestantes,
  })
  return {
    ...base,
    importeLinea: aplicada.importe,
    promocion: etiquetaPromocion(input.promocion.lleva, input.promocion.paga),
    importeBruto: aplicada.importeBruto,
    unidadesBonificadas: aplicada.unidadesBonificadas,
    unidadesCubiertas: aplicada.unidadesCubiertas,
  }
}

/** Renglón de un combo: el paquete completo a su precio fijo. */
export function lineaDeCombo(input: {
  nombre: string
  precio: number
  cantidad: number
  sku?: string
}): LineaPromocion {
  return {
    sku: input.sku ?? "COMBO",
    nombre: input.nombre,
    um: "paquete",
    precioUnitario: input.precio,
    cantidad: input.cantidad,
    importeLinea: calcularLinea(input.precio, input.cantidad),
    promocion: null,
    importeBruto: null,
    unidadesBonificadas: 0,
    unidadesCubiertas: 0,
  }
}

/** Suma de los componentes de un combo a precio de lista. */
export function precioListaDeCombo(
  items: { precioUnitario: number; cantidad: number }[]
): number {
  const suma = items.reduce(
    (total, item) => total + calcularLinea(item.precioUnitario, item.cantidad),
    0
  )
  return Number.isFinite(suma) ? redondearCentavos(suma) : 0
}

/** Ahorro del combo frente a comprar los componentes por separado. */
export function ahorroDeCombo(precioLista: number, precio: number): number {
  return redondearCentavos(precioLista - precio)
}

/* ------------------------------ validación ------------------------------- */

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Un id con forma de uuid evita que llegue al caster de Postgres. */
export function esUuidPromocion(id: unknown): id is string {
  return typeof id === "string" && UUID_RE.test(id)
}

const CANTIDAD_RE = /^\d{1,4}(?:\.\d{1,3})?$/

/** Cantidad de renglón (1–4 enteros, hasta 3 decimales) o null. */
function parsearCantidadRenglon(raw: unknown): number | null {
  const texto =
    typeof raw === "number"
      ? String(raw)
      : typeof raw === "string"
        ? raw.trim()
        : ""
  if (!CANTIDAD_RE.test(texto)) return null
  const valor = Number.parseFloat(texto)
  if (!Number.isFinite(valor) || valor <= 0 || valor > COMBO_CANTIDAD_MAX) {
    return null
  }
  return valor
}

/** Cupo de unidades: vacío/null = sin límite; número > 0 con hasta 3 decimales. */
function parsearCupo(raw: unknown): { ok: true; valor: number | null } | { ok: false; error: string } {
  if (raw === null || raw === undefined) return { ok: true, valor: null }
  if (typeof raw === "string" && raw.trim() === "") return { ok: true, valor: null }
  const texto =
    typeof raw === "number"
      ? String(raw)
      : typeof raw === "string"
        ? raw.trim().replace(",", ".")
        : ""
  if (!/^\d{1,9}(?:\.\d{1,3})?$/.test(texto)) {
    return {
      ok: false,
      error: "El cupo debe ser un número de unidades mayor a cero (o vacío para sin límite).",
    }
  }
  const valor = Number.parseFloat(texto)
  if (!Number.isFinite(valor) || valor <= 0) {
    return {
      ok: false,
      error: "El cupo debe ser un número de unidades mayor a cero (o vacío para sin límite).",
    }
  }
  if (valor > PROMOCION_UNIDADES_MAX) {
    return {
      ok: false,
      error: `El cupo no puede pasar de ${PROMOCION_UNIDADES_MAX.toLocaleString("es-MX")} unidades.`,
    }
  }
  return { ok: true, valor: redondearMilesimas(valor) }
}

/** Vigencia opcional: desde/hasta ISO; ambas presentes deben ir en orden. */
function parsearVigencia(
  data: Record<string, unknown>
): { ok: true; desde: string | null; hasta: string | null } | { ok: false; campo: string; error: string } {
  const desdeBruto = data.desde
  const hastaBruto = data.hasta
  const desde =
    desdeBruto === null || desdeBruto === undefined || desdeBruto === ""
      ? null
      : fechaIso(desdeBruto)
  const hasta =
    hastaBruto === null || hastaBruto === undefined || hastaBruto === ""
      ? null
      : fechaIso(hastaBruto)
  if (desdeBruto && !desde) {
    return { ok: false, campo: "desde", error: "La fecha inicial no es válida (usa AAAA-MM-DD)." }
  }
  if (hastaBruto && !hasta) {
    return { ok: false, campo: "hasta", error: "La fecha final no es válida (usa AAAA-MM-DD)." }
  }
  if (desde && hasta && desde > hasta) {
    return {
      ok: false,
      campo: "hasta",
      error: "La fecha final no puede ser anterior a la inicial.",
    }
  }
  return { ok: true, desde, hasta }
}

/**
 * Valida el alta/edición de una promoción por artículo. Acepta el tipo como
 * `tipo: "2x1"` (o `{ lleva, paga }`), el cupo como `unidadesMax` (vacío =
 * sin límite) y la vigencia como `desde`/`hasta` (vacíos = sin vigencia).
 */
export function validarPromocionInput(raw: unknown): Validacion<PromocionInput> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      ok: false,
      code: "invalid_request",
      error: "Solicitud inválida: se esperaba { articuloId, tipo, ... }.",
    }
  }
  const data = raw as Record<string, unknown>

  if (!esUuidPromocion(data.articuloId)) {
    return {
      ok: false,
      code: "articulo_invalido",
      campo: "articuloId",
      error: "Elige el artículo del catálogo para esta promoción.",
    }
  }

  const tipo = parsearTipoPromocion(
    data.tipo ?? { lleva: data.lleva, paga: data.paga }
  )
  if (!tipo) {
    return {
      ok: false,
      code: "tipo_invalido",
      campo: "tipo",
      error: `El tipo debe ser 2x1 o 3x2 (o un par «lleva N, paga M» con N entre ${PROMOCION_LLEVA_MIN} y ${PROMOCION_LLEVA_MAX} y M menor que N).`,
    }
  }

  const cupo = parsearCupo(data.unidadesMax ?? data.unidades_max ?? data.cupo)
  if (!cupo.ok) {
    return { ok: false, code: "cupo_invalido", campo: "unidadesMax", error: cupo.error }
  }

  const vigencia = parsearVigencia(data)
  if (!vigencia.ok) {
    return { ok: false, code: "fechas_invalidas", campo: vigencia.campo, error: vigencia.error }
  }

  return {
    ok: true,
    valor: {
      articuloId: data.articuloId,
      lleva: tipo.lleva,
      paga: tipo.paga,
      unidadesMax: cupo.valor,
      desde: vigencia.desde,
      hasta: vigencia.hasta,
      activa: data.activa !== false,
    },
  }
}

/** Precio con la MISMA tolerancia del catálogo (rechaza formas ambiguas). */
function parsearPrecioCombo(raw: unknown): number | null {
  return parsearPrecio(raw)
}

/**
 * Valida el alta/edición de un combo: nombre, renglones (artículo + cantidad,
 * sin repetir artículo), precio fijo del paquete, cupo y vigencia.
 */
export function validarComboInput(raw: unknown): Validacion<ComboInput> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      ok: false,
      code: "invalid_request",
      error: "Solicitud inválida: se esperaba { nombre, items, precio, ... }.",
    }
  }
  const data = raw as Record<string, unknown>

  const nombre = typeof data.nombre === "string" ? data.nombre.trim() : ""
  if (nombre.length < 1) {
    return {
      ok: false,
      code: "nombre_requerido",
      campo: "nombre",
      error: "Escribe el nombre del combo (por ejemplo «Combo familiar»).",
    }
  }
  if (nombre.length > COMBO_NOMBRE_MAX) {
    return {
      ok: false,
      code: "nombre_invalido",
      campo: "nombre",
      error: `El nombre no puede pasar de ${COMBO_NOMBRE_MAX} caracteres.`,
    }
  }

  const descripcionBruta = data.descripcion
  const descripcion =
    typeof descripcionBruta === "string" && descripcionBruta.trim() !== ""
      ? descripcionBruta.trim()
      : null
  if (descripcion && descripcion.length > COMBO_DESCRIPCION_MAX) {
    return {
      ok: false,
      code: "descripcion_invalida",
      campo: "descripcion",
      error: `La descripción no puede pasar de ${COMBO_DESCRIPCION_MAX} caracteres.`,
    }
  }

  if (!Array.isArray(data.items) || data.items.length === 0) {
    return {
      ok: false,
      code: "items_requeridos",
      campo: "items",
      error: "Elige al menos un artículo para el combo.",
    }
  }
  if (data.items.length > COMBO_MAX_ITEMS) {
    return {
      ok: false,
      code: "demasiados_items",
      campo: "items",
      error: `Un combo puede tener hasta ${COMBO_MAX_ITEMS} artículos.`,
    }
  }
  const items: ComboItemInput[] = []
  const vistos = new Set<string>()
  for (const entrada of data.items) {
    if (!entrada || typeof entrada !== "object" || Array.isArray(entrada)) {
      return {
        ok: false,
        code: "item_invalido",
        campo: "items",
        error: "Cada renglón del combo debe traer un artículo y una cantidad.",
      }
    }
    const item = entrada as Record<string, unknown>
    if (!esUuidPromocion(item.articuloId)) {
      return {
        ok: false,
        code: "articulo_invalido",
        campo: "items",
        error: "Uno de los artículos del combo no es válido.",
      }
    }
    if (vistos.has(item.articuloId)) {
      return {
        ok: false,
        code: "articulo_repetido",
        campo: "items",
        error: "Un artículo no puede repetirse en el combo: suma su cantidad en un solo renglón.",
      }
    }
    vistos.add(item.articuloId)
    const cantidad = parsearCantidadRenglon(item.cantidad)
    if (cantidad === null) {
      return {
        ok: false,
        code: "cantidad_invalida",
        campo: "items",
        error: "La cantidad de cada artículo debe ser mayor a cero (hasta 3 decimales).",
      }
    }
    items.push({ articuloId: item.articuloId, cantidad })
  }

  const precio = parsearPrecioCombo(data.precio)
  if (precio === null || precio <= 0) {
    return {
      ok: false,
      code: "precio_invalido",
      campo: "precio",
      error: "Escribe el precio del combo (por ejemplo 120 o 120.50).",
    }
  }
  if (precio > COMBO_PRECIO_MAX) {
    return {
      ok: false,
      code: "precio_invalido",
      campo: "precio",
      error: `El precio del combo no puede pasar de $${COMBO_PRECIO_MAX.toLocaleString("es-MX")}.`,
    }
  }

  const cupo = parsearCupo(data.unidadesMax ?? data.unidades_max ?? data.cupo)
  if (!cupo.ok) {
    return { ok: false, code: "cupo_invalido", campo: "unidadesMax", error: cupo.error }
  }

  const vigencia = parsearVigencia(data)
  if (!vigencia.ok) {
    return { ok: false, code: "fechas_invalidas", campo: vigencia.campo, error: vigencia.error }
  }

  return {
    ok: true,
    valor: {
      nombre,
      descripcion,
      items,
      precio,
      unidadesMax: cupo.valor,
      desde: vigencia.desde,
      hasta: vigencia.hasta,
      activo: data.activo !== false,
    },
  }
}

/* -------------------------------- textos --------------------------------- */

/** «Hasta el 31 dic 2026» / «Del 1 al 31 dic 2026» / «Sin vigencia». */
export function textoVigencia(
  promo: { desde: string | null; hasta: string | null },
  formato: (iso: string) => string = (iso) => iso
): string {
  if (promo.desde && promo.hasta) {
    return `Del ${formato(promo.desde)} al ${formato(promo.hasta)}`
  }
  if (promo.hasta) return `Hasta el ${formato(promo.hasta)}`
  if (promo.desde) return `Desde el ${formato(promo.desde)}`
  return "Sin vigencia"
}

/** «50 de 100» / «Sin límite» / «Ilimitada». */
export function textoCupo(
  promo: { unidadesMax: number | null; unidadesUsadas: number },
  unidadesRestantes: number | null
): string {
  if (promo.unidadesMax === null) return "Sin límite de unidades"
  const usadas = Math.max(0, Number(promo.unidadesUsadas) || 0)
  if (unidadesRestantes !== null && unidadesRestantes <= 0) {
    return `${usadas.toLocaleString("es-MX")} de ${promo.unidadesMax.toLocaleString("es-MX")} (agotado)`
  }
  return `${usadas.toLocaleString("es-MX")} de ${promo.unidadesMax.toLocaleString("es-MX")} unidades`
}

/** «2 pzas → paga 1» para la vista previa del panel. */
export function ejemploPromocion(tipo: TipoPromocion): string {
  return `Ejemplo: ${tipo.lleva} artículos → el cliente paga ${tipo.paga}`
}
