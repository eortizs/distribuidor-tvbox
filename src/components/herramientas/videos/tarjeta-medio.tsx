"use client"

import { FileAudioIcon, FileTextIcon, FilmIcon } from "lucide-react"

import { Badge } from "@/components/reui/badge"
import type { ArtefactoUi } from "@/server/videos/ui"

function formatSize(bytes: number | null): string {
  if (bytes === null) return ""
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return `${bytes} B`
}

/**
 * Medio generado (video/imagen/audio) del turno. Los videos usan
 * `preload="metadata"` + Range del servidor (206) para reproducir y
 * avanzar; sin copia local muestra el enlace temporal de fal con aviso.
 */
export function TarjetaMedio({ medio }: { medio: ArtefactoUi }) {
  const mime = medio.mimeType ?? ""
  const esVideo = medio.mediaType === "video" || mime.startsWith("video/")
  const esAudio = medio.mediaType === "audio" || mime.startsWith("audio/")
  const esImagen = medio.mediaType === "image" || mime.startsWith("image/")

  if (!medio.url) {
    return (
      <div className="text-muted-foreground flex items-center gap-2 rounded-lg border border-dashed p-3 text-xs">
        <FileTextIcon aria-hidden="true" className="size-4 shrink-0" />
        Este medio ya no está disponible.
      </div>
    )
  }

  return (
    <figure className="flex flex-col gap-1.5">
      <div className="overflow-hidden rounded-lg bg-muted">
        {esVideo ? (
          <video
            src={medio.url}
            controls
            preload="metadata"
            muted
            playsInline
            className="max-h-[60vh] w-full bg-black"
          />
        ) : esAudio ? (
          <div className="flex flex-col items-center gap-3 p-4">
            <FileAudioIcon
              aria-hidden="true"
              className="text-muted-foreground size-8"
            />
            <audio src={medio.url} controls className="w-full" />
          </div>
        ) : esImagen ? (
          // eslint-disable-next-line @next/next/no-img-element -- /api/files requiere la cookie de sesión; el optimizador de next/image no la envía
          <img
            src={medio.url}
            alt={medio.fileName ?? "Imagen generada"}
            loading="lazy"
            className="max-h-[60vh] w-full object-contain"
          />
        ) : (
          <div className="flex items-center justify-center p-8">
            <FilmIcon
              aria-hidden="true"
              className="text-muted-foreground size-8"
            />
          </div>
        )}
      </div>
      <figcaption className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
        <a
          href={`${medio.url}${medio.local ? "?download=1" : ""}`}
          download={medio.fileName ?? undefined}
          target="_blank"
          rel="noreferrer"
          className="text-foreground font-medium underline-offset-2 hover:underline"
        >
          Descargar
        </a>
        {medio.sizeBytes !== null ? (
          <span className="tabular-nums">{formatSize(medio.sizeBytes)}</span>
        ) : null}
        {!medio.local ? (
          <Badge
            variant="warning-light"
            title="Sin copia local: este enlace de fal expira"
          >
            Enlace temporal
          </Badge>
        ) : null}
      </figcaption>
    </figure>
  )
}
