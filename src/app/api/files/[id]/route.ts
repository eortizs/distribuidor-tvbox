import { createReadStream } from "node:fs"
import { stat } from "node:fs/promises"
import { Readable } from "node:stream"

import { requireApiUser, unauthorizedResponse } from "@/server/auth/api"
import { errorResponse } from "@/server/http"
import { ticketReferenciaActiva } from "@/server/tickets/repository"
import { parsearRange } from "@/lib/http-range"
import {
  deleteUserFile,
  getUserFile,
  isFileVariant,
  userFilePath,
  userFileVariantPath,
  type FileVariant,
  type UserFile,
} from "@/server/storage/user-files"
import {
  ensureFileVariant,
  variantFileName,
} from "@/server/storage/file-variants"
import { AppError } from "@/server/umejson/types"

type RouteContext = { params: Promise<{ id: string }> }

/**
 * Sirve un binario del disco. Las variantes son inmutables (el contenido de
 * un archivo y su variante no cambian nunca), así que el navegador las
 * guarda; el original se sirve sin caché para no dejar copias en el disco
 * del cliente. El original soporta `Range` (206): iOS Safari la necesita
 * para reproducir/avanzar video.
 */
function fileResponse(params: {
  filePath: string
  size: number
  mimeType: string
  fileName: string
  download: boolean
  immutable: boolean
  rangeHeader?: string | null
}): Response {
  const { filePath, size, mimeType, fileName, download, immutable, rangeHeader } =
    params
  const asciiName = fileName
    .replace(/[^\x20-\x7e]/g, "_")
    .replace(/["\\]/g, "_")
  const disposition = `${download ? "attachment" : "inline"}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`

  const rango = download ? { kind: "ausente" as const } : parsearRange(rangeHeader ?? null, size)
  if (rango.kind === "insatisfacible") {
    return new Response(null, {
      status: 416,
      headers: {
        "Content-Range": `bytes */${size}`,
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, no-store",
      },
    })
  }
  const parcial = rango.kind === "rango"
  const stream = Readable.toWeb(
    parcial
      ? createReadStream(filePath, { start: rango.start, end: rango.end })
      : createReadStream(filePath)
  ) as ReadableStream<Uint8Array>

  return new Response(stream, {
    status: parcial ? 206 : 200,
    headers: {
      "Content-Type": mimeType,
      "Content-Length": String(parcial ? rango.end - rango.start + 1 : size),
      "Content-Disposition": disposition,
      ...(parcial
        ? { "Content-Range": `bytes ${rango.start}-${rango.end}/${size}` }
        : {}),
      "Accept-Ranges": "bytes",
      "Cache-Control": immutable
        ? "private, max-age=31536000, immutable"
        : "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  })
}

/**
 * Resuelve la variante pedida. Si el archivo todavía no la tiene, se deriva
 * del original en el momento (y se guarda para las siguientes peticiones).
 */
async function variantResponse(
  file: UserFile,
  variant: FileVariant,
  download: boolean
): Promise<Response> {
  const record = await ensureFileVariant(file, variant)
  if (!record) {
    throw new AppError(
      404,
      "not_found",
      "Esta versión de la imagen no está disponible"
    )
  }
  const filePath = userFileVariantPath(file, variant)
  let size: number
  try {
    size = (await stat(filePath)).size
  } catch {
    throw new AppError(404, "not_found", "Esta versión de la imagen no está disponible")
  }
  return fileResponse({
    filePath,
    size,
    mimeType: record.mimeType,
    fileName: variantFileName(file.fileName, variant),
    download,
    immutable: true,
  })
}

export async function GET(request: Request, ctx: RouteContext) {
  try {
    const user = await requireApiUser("core")
    if (!user) return unauthorizedResponse()

    const { id } = await ctx.params
    const file = await getUserFile(user.id, id)
    if (!file) throw new AppError(404, "not_found", "Archivo no encontrado")

    const { searchParams } = new URL(request.url)
    const download = searchParams.get("download") === "1"

    const variantParam = searchParams.get("variant")
    if (variantParam !== null && variantParam !== "") {
      if (!isFileVariant(variantParam)) {
        throw new AppError(
          422,
          "invalid_request",
          "La variante debe ser 'low' o 'thumb'"
        )
      }
      return await variantResponse(file, variantParam, download)
    }

    const filePath = userFilePath(file)
    let size: number
    try {
      size = (await stat(filePath)).size
    } catch {
      throw new AppError(404, "not_found", "Archivo no encontrado")
    }

    return fileResponse({
      filePath,
      size,
      mimeType: file.mimeType,
      fileName: file.fileName,
      download,
      immutable: false,
      rangeHeader: request.headers.get("range"),
    })
  } catch (error) {
    return errorResponse(error)
  }
}

export async function DELETE(_request: Request, ctx: RouteContext) {
  try {
    const user = await requireApiUser("core")
    if (!user) return unauthorizedResponse()

    const { id } = await ctx.params
    // La foto de un ticket forma parte del registro guardado: no se borra
    // por esta vía aunque el dueño pida lo contrario (el registro no tiene
    // borrado individual en esta versión).
    if (await ticketReferenciaActiva(id)) {
      throw new AppError(
        409,
        "archivo_vinculado_a_ticket",
        "Esta imagen pertenece a un ticket guardado y no se puede borrar por separado."
      )
    }
    const deleted = await deleteUserFile(user.id, id)
    if (!deleted) throw new AppError(404, "not_found", "Archivo no encontrado")

    return Response.json({ ok: true, data: { id } })
  } catch (error) {
    return errorResponse(error)
  }
}
