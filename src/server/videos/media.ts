/**
 * Medios del módulo Videos: copia local de los artefactos de fal. Los URLs
 * de fal.media EXPIRAN — la copia en user_files es la que alimenta la
 * galería. Descarga EN STREAMING (tope 200 MB) con cuota por usuario; sin
 * cuota el artefacto queda con su URL temporal y la UI lo avisa.
 */

import { FalError } from "@/server/videos/fal"
import {
  bytesAlmacenados,
  guardarCopiaLocal,
  listarArtefactosDeTurno,
  type VideoArtifactRow,
  type VideoTurnRow,
} from "@/server/videos/repository"
import { saveUserFileFromStream } from "@/server/storage/user-files"

import {
  almacenamientoMb,
  esUrlArtefactoPermitida,
  VIDEO_ARCHIVO_MAX_BYTES,
  type ArtefactoResumen,
} from "@/lib/videos"

function extensionDeMime(mime: string | null): string {
  switch (mime) {
    case "image/png":
      return "png"
    case "image/jpeg":
      return "jpg"
    case "image/webp":
      return "webp"
    case "image/gif":
      return "gif"
    case "video/mp4":
      return "mp4"
    case "video/mpeg":
    case "video/quicktime":
      return "mp4"
    case "audio/wav":
    case "audio/x-wav":
      return "wav"
    case "audio/mpeg":
      return "mp3"
    default:
      return "bin"
  }
}

async function descargar(
  url: string,
  maxBytes: number,
  timeoutMs: number
): Promise<ReadableStream<Uint8Array>> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: "follow",
    })
    if (!response.ok || !response.body) {
      throw new FalError(
        "artefacto_descarga",
        `La descarga del medio devolvió HTTP ${response.status}.`
      )
    }
    return response.body
  } catch (error) {
    if (error instanceof FalError) throw error
    throw new FalError("artefacto_descarga", "No se pudo descargar el medio.")
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Descarga cada archivo de cada artefacto del turno y lo guarda en
 * user_files (kind `generated`). Idempotente: solo descarga filas con
 * `file_id IS NULL`. Nunca lanza: un fallo deja el artefacto con su URL
 * temporal (la galería lo muestra como enlace) y el turno continúa.
 */
export async function copiarArtefactosDeTurno(
  turno: Pick<VideoTurnRow, "id" | "userId">,
  snapshotArtefactos: ArtefactoResumen[]
): Promise<void> {
  const existentes = await listarArtefactosDeTurno(turno.id)
  const porClave = new Map<string, VideoArtifactRow>(
    existentes.map((a) => [
      `${a.falArtifactId}:${a.fileIndex}`,
      a,
    ])
  )
  for (const resumen of snapshotArtefactos) {
    const clave = `${resumen.falArtifactId}:${resumen.fileIndex}`
    const fila: VideoArtifactRow | undefined = porClave.get(clave)
    if (!fila || fila.fileId || !resumen.url) continue
    if (!esUrlArtefactoPermitida(resumen.url)) continue
    try {
      const cuotaBytes = almacenamientoMb() * 1024 * 1024
      if (await bytesAlmacenados(turno.userId) >= cuotaBytes) {
        continue
      }
      const mime = resumen.mimeType ?? "application/octet-stream"
      const extension = extensionDeMime(resumen.mimeType)
      const prefix =
        resumen.mediaType === "video"
          ? "video"
          : resumen.mediaType === "audio"
            ? "audio"
            : resumen.mediaType === "3d"
              ? "modelo"
              : "imagen"
      const fileName = `${prefix}-${resumen.falArtifactId.slice(-8)}-${resumen.fileIndex + 1}.${extension}`
      const stream = await descargar(
        resumen.url,
        VIDEO_ARCHIVO_MAX_BYTES,
        10 * 60_000
      )
      const file = await saveUserFileFromStream({
        userId: turno.userId,
        kind: "generated",
        fileName,
        mimeType: mime,
        source: stream,
        maxBytes: VIDEO_ARCHIVO_MAX_BYTES,
      })
      await guardarCopiaLocal(fila.id, file.id, file.fileName, file.sizeBytes)
    } catch (error) {
      console.error(
        JSON.stringify({
          ts: new Date().toISOString(),
          error: `videos: artifact_copy_failed: ${
            error instanceof Error ? error.message : String(error)
          }`,
          turn_id: turno.id,
          fal_artifact_id: resumen.falArtifactId,
        })
      )
    }
  }
}
