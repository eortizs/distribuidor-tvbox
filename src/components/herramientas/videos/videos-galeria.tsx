"use client"

import * as React from "react"
import {
  DownloadIcon,
  FileAudioIcon,
  FileTextIcon,
  Trash2Icon,
} from "lucide-react"
import { toast } from "sonner"

import { Badge } from "@/components/reui/badge"
import { InfoHint } from "@/components/herramientas/videos/info-hint"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { FilmIcon } from "lucide-react"

interface GaleriaItemUi {
  id: string
  conversationId: string
  conversationTitle: string
  mediaType: string | null
  mimeType: string | null
  fileName: string | null
  sizeBytes: number | null
  url: string | null
  local: boolean
  costUsd: number | null
  costMxn: number | null
  createdAt: string
}

interface GaleriaData {
  items: GaleriaItemUi[]
  total: number
  costoTotalUsd: number
  costoTotalMxn: number | null
  almacenamientoBytes: number
}

type ListState = "loading" | "ready" | "error"

const dateFormatter = new Intl.DateTimeFormat("es", {
  dateStyle: "medium",
  timeStyle: "short",
})

function formatSize(bytes: number | null): string {
  if (bytes === null) return ""
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return `${bytes} B`
}

function formatAlmacenamiento(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(0)} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return `${bytes} B`
}

function costoLabel(item: GaleriaItemUi): string {
  if (item.costMxn !== null) return `${item.costMxn.toFixed(2)} MXN`
  return item.costUsd === null ? "s/d" : `US$${item.costUsd.toFixed(4)}`
}

function isVideo(mimeType: string | null): boolean {
  return Boolean(mimeType?.startsWith("video/"))
}

function isAudio(mimeType: string | null): boolean {
  return Boolean(mimeType?.startsWith("audio/"))
}

function isImage(mimeType: string | null): boolean {
  return Boolean(mimeType?.startsWith("image/"))
}

interface VideosGaleriaProps {
  /** Token que cambia cuando un turno termina (refetch). */
  refetchToken: number
  /** Acción del estado vacío: vuelve a la pestaña de Conversación. */
  onCrear: () => void
}

export function VideosGaleria({ refetchToken, onCrear }: VideosGaleriaProps) {
  const [galeria, setGaleria] = React.useState<GaleriaData | null>(null)
  const [listState, setListState] = React.useState<ListState>("loading")
  const [viewer, setViewer] = React.useState<GaleriaItemUi | null>(null)
  const [confirmDelete, setConfirmDelete] = React.useState(false)
  const [deleting, setDeleting] = React.useState(false)
  /** Recarga local (tras borrar): suma al token de turnos terminados. */
  const [reloadToken, setReloadToken] = React.useState(0)

  const showErrorsRef = React.useRef(true)

  React.useEffect(() => {
    const controller = new AbortController()
    fetch("/api/videos/artifacts", {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        const body = (await response.json()) as {
          ok: boolean
          data?: GaleriaData
          error?: { message?: string }
        }
        if (!response.ok || !body.ok || !body.data) {
          throw new Error(body.error?.message ?? "Error al cargar la galería")
        }
        setGaleria(body.data)
        setListState("ready")
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return
        if (showErrorsRef.current) setListState("error")
      })
    return () => controller.abort()
  }, [refetchToken, reloadToken])

  async function remove(item: GaleriaItemUi) {
    if (deleting) return
    setDeleting(true)
    try {
      const response = await fetch(`/api/videos/artifacts/${item.id}`, {
        method: "DELETE",
      })
      const body = (await response.json()) as { ok: boolean }
      if (!response.ok || !body.ok) {
        toast.error("No se pudo eliminar el medio.")
        return
      }
      setViewer(null)
      setConfirmDelete(false)
      toast.success("Medio eliminado.")
      setReloadToken((token) => token + 1)
    } catch {
      toast.error("No se pudo eliminar el medio.")
    } finally {
      setDeleting(false)
    }
  }

  return (
    <section aria-label="Galería" className="flex min-h-0 flex-col gap-3 pb-2">
      {/* El tab ya nombra el panel: la fila solo lleva el resumen y el costo. */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted-foreground text-xs tabular-nums">
          {listState === "loading"
            ? "Cargando…"
            : `${galeria?.total ?? 0} ${
                (galeria?.total ?? 0) === 1 ? "medio" : "medios"
              } · ${formatAlmacenamiento(galeria?.almacenamientoBytes ?? 0)}`}
        </p>
        <div className="ms-auto flex flex-wrap items-center gap-1.5">
          <span className="text-muted-foreground text-xs">
            Costo acumulado
          </span>
          {listState === "loading" ? (
            <Skeleton className="h-5 w-20" />
          ) : (
            <span className="text-sm font-semibold tabular-nums">
              {galeria?.costoTotalMxn != null
                ? `${galeria.costoTotalMxn.toFixed(2)} MXN`
                : `US$${(galeria?.costoTotalUsd ?? 0).toFixed(4)}`}
            </span>
          )}
        </div>
      </div>

      {listState === "loading" ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {Array.from({ length: 5 }).map((_, index) => (
            <Skeleton key={index} className="aspect-square w-full rounded-xl" />
          ))}
        </div>
      ) : null}

      {listState === "error" ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed p-6 text-center">
          <p className="text-muted-foreground text-sm">
            No pudimos cargar tu galería.
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              showErrorsRef.current = true
              setListState("loading")
              setReloadToken((token) => token + 1)
            }}
          >
            Reintentar
          </Button>
        </div>
      ) : null}

      {listState === "ready" && (galeria?.items.length ?? 0) === 0 ? (
        <Empty className="rounded-xl border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FilmIcon aria-hidden="true" />
            </EmptyMedia>
            <div className="flex items-center justify-center gap-1.5">
              <EmptyTitle>Aún no hay medios</EmptyTitle>
              <InfoHint
                label="Más información sobre la galería"
                titulo="Galería"
              >
                Los videos, imágenes y audios que produzca el agente
                aparecerán aquí con su costo en pesos.
              </InfoHint>
            </div>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="outline" size="sm" onClick={onCrear}>
              Crear un video
            </Button>
          </EmptyContent>
        </Empty>
      ) : null}

      {listState === "ready" && (galeria?.items.length ?? 0) > 0 ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {galeria?.items.map((item) => (
            <figure
              key={item.id}
              className="group relative overflow-hidden rounded-xl bg-muted ring-1 ring-foreground/10"
            >
              <button
                type="button"
                onClick={() => setViewer(item)}
                className="block w-full cursor-zoom-in focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                aria-label={`Ver ${item.fileName ?? "medio"} entregado el ${dateFormatter.format(new Date(item.createdAt))}`}
              >
                {isVideo(item.mimeType) && item.url ? (
                  <video
                    src={item.url}
                    preload="metadata"
                    muted
                    playsInline
                    className="pointer-events-none aspect-square w-full object-cover transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.03]"
                  />
                ) : isAudio(item.mimeType) ? (
                  <div className="flex aspect-square w-full items-center justify-center">
                    <FileAudioIcon
                      aria-hidden="true"
                      className="text-muted-foreground size-10"
                    />
                  </div>
                ) : isImage(item.mimeType) && item.url ? (
                  // eslint-disable-next-line @next/next/no-img-element -- /api/files requiere la cookie de sesión; el optimizador de next/image no la envía
                  <img
                    src={item.url}
                    alt={item.fileName ?? "Medio generado"}
                    loading="lazy"
                    className="aspect-square w-full object-cover transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.03]"
                  />
                ) : (
                  <div className="flex aspect-square w-full items-center justify-center">
                    <FileTextIcon
                      aria-hidden="true"
                      className="text-muted-foreground size-10"
                    />
                  </div>
                )}
              </button>
              <figcaption className="flex flex-col gap-1 px-2.5 py-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground truncate text-xs">
                    {dateFormatter.format(new Date(item.createdAt))}
                  </span>
                  <Badge
                    variant="success-light"
                    size="sm"
                    radius="full"
                    className="tabular-nums"
                    title="Costo del turno que produjo este medio"
                  >
                    {costoLabel(item)}
                  </Badge>
                </div>
                {item.conversationTitle ? (
                  <span className="text-muted-foreground truncate text-xs">
                    {item.conversationTitle}
                  </span>
                ) : null}
              </figcaption>
            </figure>
          ))}
        </div>
      ) : null}

      <Dialog
        open={viewer !== null}
        onOpenChange={(open) => {
          if (!open) {
            setViewer(null)
            setConfirmDelete(false)
          }
        }}
      >
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Medio generado</DialogTitle>
            <DialogDescription>
              {viewer
                ? dateFormatter.format(new Date(viewer.createdAt))
                : null}
            </DialogDescription>
          </DialogHeader>
          {viewer ? (
            <div className="flex flex-col gap-3">
              <div className="overflow-hidden rounded-lg bg-muted">
                {isVideo(viewer.mimeType) && viewer.url ? (
                  <video
                    src={viewer.url}
                    controls
                    preload="metadata"
                    className="max-h-[60vh] w-full bg-black"
                  />
                ) : isAudio(viewer.mimeType) && viewer.url ? (
                  <div className="flex flex-col items-center gap-4 p-8">
                    <FileAudioIcon
                      aria-hidden="true"
                      className="text-muted-foreground size-10"
                    />
                    <audio src={viewer.url} controls className="w-full" />
                  </div>
                ) : isImage(viewer.mimeType) && viewer.url ? (
                  // eslint-disable-next-line @next/next/no-img-element -- /api/files requiere la cookie de sesión; el optimizador de next/image no la envía
                  <img
                    src={viewer.url}
                    alt={viewer.fileName ?? "Medio generado"}
                    className="max-h-[60vh] w-full object-contain"
                  />
                ) : (
                  <div className="flex items-center justify-center p-12">
                    <FileTextIcon
                      aria-hidden="true"
                      className="text-muted-foreground size-10"
                    />
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="success-light" className="tabular-nums">
                  Costo: {costoLabel(viewer)}
                </Badge>
                {!viewer.local ? (
                  <Badge
                    variant="warning-light"
                    title="Sin copia local: este enlace de fal expira"
                  >
                    Enlace temporal
                  </Badge>
                ) : null}
                <span className="text-muted-foreground ms-auto truncate text-xs">
                  {viewer.fileName} {formatSize(viewer.sizeBytes)}
                </span>
              </div>
            </div>
          ) : null}
          <DialogFooter>
            {viewer ? (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  render={
                    <a
                      href={`${viewer.url}${viewer.local ? "?download=1" : ""}`}
                      download={viewer.fileName ?? undefined}
                      target="_blank"
                      rel="noreferrer"
                    />
                  }
                >
                  <DownloadIcon data-icon="inline-start" className="size-3.5" />
                  Descargar
                </Button>
                <AlertDialog
                  open={confirmDelete}
                  onOpenChange={setConfirmDelete}
                >
                  <AlertDialogTrigger
                    render={<Button variant="destructive" size="sm" />}
                  >
                    <Trash2Icon data-icon="inline-start" className="size-3.5" />
                    Eliminar
                  </AlertDialogTrigger>
                  <AlertDialogContent size="sm">
                    <AlertDialogHeader>
                      <AlertDialogMedia>
                        <Trash2Icon aria-hidden="true" />
                      </AlertDialogMedia>
                      <AlertDialogTitle>
                        ¿Eliminar este medio?
                      </AlertDialogTitle>
                      <AlertDialogDescription>
                        Se borrará de tu galería y de tu carpeta de
                        almacenamiento. El costo del turno permanece en los
                        acumulados. Esta acción no se puede deshacer.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel size="sm">Cancelar</AlertDialogCancel>
                      <AlertDialogAction
                        variant="destructive"
                        size="sm"
                        disabled={deleting}
                        onClick={() => void remove(viewer)}
                      >
                        {deleting ? <Spinner className="size-3.5" /> : null}
                        Eliminar
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
