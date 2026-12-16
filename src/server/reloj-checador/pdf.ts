import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { AppError } from "@/server/umejson/types"
import {
  imprimirPdfConChrome,
  resolverChromeBin,
} from "@/server/tickets/chrome-print"
import {
  RELOJ_PDF_MAX_FILAS,
  coordenadasEtiqueta,
  metodoEtiqueta,
  fechaCdmx,
  fechaHoraCdmx,
  type FilaBitacora,
  type FiltrosBitacoraNormalizados,
} from "@/lib/reloj-checador"

/*
 * PDF de la bitácora del «Reloj checador»: A4 horizontal con encabezado
 * repetido por página (thead con display: table-header-group), pie con
 * número de página y fecha de generación (plantillas CDP de
 * `Page.printToPDF`), tope de RELOJ_PDF_MAX_FILAS filas con nota explícita
 * de truncado. Sin Chrome se lanza y la ruta responde 503 honesto: jamás
 * un PDF incompleto.
 */

function escaparHtml(texto: string): string {
  return String(texto ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

function celda(valor: string | null | undefined): string {
  const limpio = typeof valor === "string" && valor.length > 0 ? valor : "—"
  return `<td>${escaparHtml(limpio)}</td>`
}

function descripcionFiltros(filtros: FiltrosBitacoraNormalizados): string {
  const partes: string[] = []
  if (filtros.desdeIso || filtros.hastaIso) {
    partes.push(
      `Periodo: ${filtros.desdeIso ? fechaCdmx(filtros.desdeIso) : "inicio"} a ${filtros.hastaIso ? fechaCdmx(filtros.hastaIso) : "hoy"}`
    )
  }
  if (filtros.nombre) partes.push(`Nombre: «${filtros.nombre}»`)
  if (filtros.metodo) {
    partes.push(
      `Método: ${metodoEtiqueta(filtros.metodo)}`
    )
  }
  if (filtros.soloAnomalias) partes.push("Solo filas con anomalías")
  return partes.length > 0 ? partes.join(" · ") : "Sin filtros (bitácora completa)"
}

const ESTILOS = `
  * { box-sizing: border-box; }
  body {
    font-family: -apple-system, "Segoe UI", Roboto, Arial, sans-serif;
    color: #111827;
    margin: 0;
    font-size: 11px;
  }
  h1 { font-size: 18px; margin: 0 0 2px; }
  .subtitulo { color: #4b5563; margin: 0 0 4px; }
  .meta { color: #6b7280; font-size: 10px; margin: 0 0 12px; }
  table { width: 100%; border-collapse: collapse; }
  thead { display: table-header-group; }
  th, td {
    border-bottom: 1px solid #d1d5db;
    padding: 5px 7px;
    text-align: left;
    vertical-align: top;
  }
  th {
    background: #f3f4f6;
    font-size: 10px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: #374151;
  }
  tr { page-break-inside: avoid; }
  .nota {
    margin-top: 14px;
    padding: 8px 10px;
    background: #fff7ed;
    border: 1px solid #fdba74;
    border-radius: 6px;
    color: #7c2d12;
    font-size: 10px;
  }
  .coord { white-space: nowrap; }
  .coord a { color: #1d4ed8; text-decoration: none; }
`

/** Documento HTML del PDF (determinista dado el mismo input). */
export function htmlBitacoraPdf(input: {
  filas: FilaBitacora[]
  filtros: FiltrosBitacoraNormalizados
  total: number
  generadoAt: string
  truncado: boolean
  /** Estado de la verificación de la cadena (piedad del auditor). */
  verificacion?: { ok: boolean; total: number; podados: number; completa: boolean; primerError: string | null } | null
}): string {
  const renglones = input.filas
    .map((fila) => {
      const etiqueta = coordenadasEtiqueta(fila)
      const coordenadas =
        fila.lat !== null && fila.lng !== null
          ? `${fila.lat.toFixed(6)}, ${fila.lng.toFixed(6)}${
              etiqueta ? ` (${etiqueta})` : ""
            }${fila.distanciaM !== null ? ` · a ${Math.round(fila.distanciaM)} m` : ""}`
          : null
      const punto = fila.puntoNombre
        ? fila.puntoCodigo
          ? `${fila.puntoNombre} · ${fila.puntoCodigo}`
          : fila.puntoNombre
        : fila.metodo === "ubicacion"
          ? "Ubicación libre"
          : null
      const puntoConMotivo =
        punto !== null && fila.motivoManual
          ? `${punto} — ${fila.motivoManual}`
          : punto
      const usuario = fila.username ? `${fila.usuario} (${fila.username})` : fila.usuario
      const nivelYExtras = [
        fila.metodoEtiqueta,
        fila.nivel !== null ? ` (${fila.nivel})` : "",
        fila.dispositivoVerificado === true ? " · disp. ✓" : "",
        fila.anomalias.length > 0 ? ` · ${fila.anomalias.join(", ")}` : "",
      ].join("")
      const hashCorto =
        fila.hash !== null ? fila.hash.slice(0, 12) : null
      return [
        `<tr>`,
        celda(fila.fechaCdmx),
        celda(fila.horaCdmx),
        celda(usuario),
        celda(fila.telefonoVisible),
        celda(puntoConMotivo),
        celda(nivelYExtras),
        coordenadas
          ? `<td class="coord">${escaparHtml(coordenadas)}</td>`
          : `<td>—</td>`,
        celda(hashCorto),
        `</tr>`,
      ].join("")
    })
    .join("")

  const nota = input.truncado
    ? `<p class="nota">El documento muestra las primeras ${input.filas.length.toLocaleString("es-MX")} de ${input.total.toLocaleString("es-MX")} registros que produce el filtro (tope ${RELOJ_PDF_MAX_FILAS.toLocaleString("es-MX")} por PDF). Acota el periodo para ver el resto.</p>`
    : ""
  const verificacion = input.verificacion
    ? `<p class="meta">Cadena de integridad: ${
        input.verificacion.ok
          ? `VERIFICADA (${input.verificacion.total.toLocaleString("es-MX")} registros en esta corrida${input.verificacion.podados > 0 ? `, ${input.verificacion.podados.toLocaleString("es-MX")} podados antes del ancla` : ""}${input.verificacion.completa ? "" : "; porción parcial"})`
          : `CON DEFECTO: ${escaparHtml(input.verificacion.primerError ?? "desconocido")}`
      } · Las selfies NO van en este documento (retención de 90 días; queda su huella en el registro).</p>`
    : ""

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<title>Bitácora de accesos — Reloj checador</title>
<style>${ESTILOS}</style>
</head>
<body>
  <h1>Bitácora de accesos · Reloj checador</h1>
  <p class="subtitulo">${escaparHtml(descripcionFiltros(input.filtros))}</p>
  <p class="meta">${input.total.toLocaleString("es-MX")} registros · Generado el ${escaparHtml(fechaHoraCdmx(input.generadoAt))} (hora de Ciudad de México)</p>
  ${verificacion}
  <table>
    <thead>
      <tr>
        <th>Fecha</th>
        <th>Hora</th>
        <th>Usuario</th>
        <th>WhatsApp</th>
        <th>Punto de acceso</th>
        <th>Método / nivel</th>
        <th>Coordenadas</th>
        <th>Hash</th>
      </tr>
    </thead>
    <tbody>
      ${renglones}
    </tbody>
  </table>
  ${nota}
</body>
</html>`
}

const PDF_MIN_BYTES = 1_000

/**
 * Genera el PDF de la bitácora con el Chrome headless del VPS. Lanza
 * AppError 503 sin Chrome y errores legibles ante fallos de impresión.
 */
export async function generarPdfBitacora(input: {
  filas: FilaBitacora[]
  filtros: FiltrosBitacoraNormalizados
  total: number
  truncado: boolean
  verificacion?: { ok: boolean; total: number; podados: number; completa: boolean; primerError: string | null } | null
}): Promise<Buffer> {
  const bin = resolverChromeBin()
  if (!bin) {
    throw new AppError(
      503,
      "pdf_no_disponible",
      "El servicio de PDF no está disponible en este momento. Inténtalo más tarde."
    )
  }
  const generadoAt = new Date().toISOString()
  const html = htmlBitacoraPdf({ ...input, generadoAt })
  const pie = `<div style="font-size:9px; width:100%; text-align:center; color:#6b7280;">Página <span class="pageNumber"></span> de <span class="totalPages"></span> · Reloj checador · Generado el ${escaparHtml(fechaHoraCdmx(generadoAt))}</div>`
  const dir = await mkdtemp(path.join(tmpdir(), "reloj-pdf-"))
  const htmlPath = path.join(dir, "bitacora.html")
  await mkdir(dir, { recursive: true })
  await writeFile(htmlPath, html, "utf8")
  try {
    const pdf = await imprimirPdfConChrome({ bin, htmlPath, pieHtml: pie })
    if (pdf.length < PDF_MIN_BYTES) {
      throw new AppError(
        503,
        "pdf_no_disponible",
        "El PDF salió vacío; inténtalo de nuevo."
      )
    }
    return pdf
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}
