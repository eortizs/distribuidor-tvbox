/**
 * Parser de la cabecera `Range` (RFC 9110) compartido por las respuestas de
 * archivos: iOS Safari la exige (206) para reproducir/avanzar video.
 */

export type RangoParseado =
  | { kind: "rango"; start: number; end: number }
  | { kind: "invalida" }
  | { kind: "insatisfacible" }
  | { kind: "ausente" }

/**
 * Interpreta `Range: bytes=...` contra un recurso de `size` bytes.
 * - null / otro unit → ausente (respuesta completa).
 * - Sufijo `-N` → últimos N bytes. `N-` → desde N al final. `a-b` → tramo.
 * - Malformada → invalida (se sirve completo, semántica tolerante).
 * - Fuera de rango (start ≥ size) → insatisfacible (416).
 * El `end` se acota a size-1 (rango final abierto `a-`).
 */
export function parsearRange(header: string | null, size: number): RangoParseado {
  if (!header) return { kind: "ausente" }
  const match = /^bytes=(.+)$/i.exec(header.trim())
  if (!match) return { kind: "invalida" }
  const spec = match[1].trim()
  if (spec.includes(",")) return { kind: "invalida" }
  const sufijo = /^-(\d+)$/.exec(spec)
  if (sufijo) {
    const n = Number(sufijo[1])
    if (!Number.isSafeInteger(n) || n === 0) return { kind: "invalida" }
    if (size === 0) return { kind: "insatisfacible" }
    const start = Math.max(0, size - n)
    return { kind: "rango", start, end: size - 1 }
  }
  const tramo = /^(\d*)-(\d*)$/.exec(spec)
  if (!tramo) return { kind: "invalida" }
  const [, a, b] = tramo
  if (a === "" && b === "") return { kind: "invalida" }
  if (a === "") return { kind: "invalida" }
  const start = Number(a)
  if (!Number.isSafeInteger(start)) return { kind: "invalida" }
  if (start >= size) return { kind: "insatisfacible" }
  if (b === "") return { kind: "rango", start, end: size - 1 }
  const end = Number(b)
  if (!Number.isSafeInteger(end) || end < start) return { kind: "invalida" }
  return { kind: "rango", start, end: Math.min(end, size - 1) }
}
