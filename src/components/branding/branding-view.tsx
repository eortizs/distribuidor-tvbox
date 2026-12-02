"use client"

import { useRouter } from "next/navigation"
import { useRef, useState, useTransition } from "react"
import { ImagePlusIcon, Loader2Icon, Trash2Icon } from "lucide-react"
import { toast } from "sonner"

import {
  clearBrandingLogoAction,
  saveBrandingLogoAction,
  type BrandingState,
} from "@/app/actions/branding"
import {
  Frame,
  FrameDescription,
  FrameFooter,
  FrameHeader,
  FramePanel,
  FrameTitle,
} from "@/components/reui/frame"
import { Badge } from "@/components/reui/badge"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Input } from "@/components/ui/input"

/**
 * Branding del negocio (2026-12-02): el propietario sube su logo en SVG y
 * la app lo usa en splash, cabecera, login e iconos de la PWA. El SVG se
 * previsualiza en el cliente (object URL) y el servidor lo rasteriza a PNG —
 * el vector jamás se sirve. Las acciones corren en transiciones directas
 * (patrón «Quitar token» de profile-form): el resultado llega en el callback
 * y el estado local se ajusta AHÍ — sin setState en efectos (regla del lint
 * react-hooks/set-state-in-effect).
 */

const INITIAL_STATE: BrandingState = { error: null, success: null }

export function BrandingView({
  tenantName,
  logoUrl,
}: {
  tenantName: string
  /** URL pública del logo vigente (con ?v=); null = sin logo. */
  logoUrl: string | null
}) {
  const router = useRouter()
  const [saveState, setSaveState] = useState<BrandingState>(INITIAL_STATE)
  const [isPending, startSaveTransition] = useTransition()
  const [isClearPending, startClearTransition] = useTransition()
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  /** URL de objeto local para revocar en el siguiente cambio. */
  const objectUrlRef = useRef<string | null>(null)

  /** Suelta el archivo seleccionado (input + object URL + preview). */
  function limpiarSeleccion() {
    if (fileRef.current) fileRef.current.value = ""
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current)
      objectUrlRef.current = null
    }
    setPreviewUrl(null)
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const formData = new FormData(event.currentTarget)
    startSaveTransition(async () => {
      const result = await saveBrandingLogoAction(INITIAL_STATE, formData)
      if (result.error) {
        setSaveState({ error: result.error, success: null })
        toast.error(result.error)
        return
      }
      setSaveState(INITIAL_STATE)
      toast.success(result.success)
      limpiarSeleccion()
      router.refresh()
    })
  }

  function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current)
      objectUrlRef.current = null
    }
    if (!file) {
      setPreviewUrl(null)
      return
    }
    const url = URL.createObjectURL(file)
    objectUrlRef.current = url
    setPreviewUrl(url)
  }

  function handleQuitar() {
    startClearTransition(async () => {
      const result = await clearBrandingLogoAction()
      if (result.error) {
        toast.error(result.error)
        return
      }
      toast.success(result.success)
      limpiarSeleccion()
      router.refresh()
    })
  }

  /** El preview local (sin guardar) gana sobre el logo vigente del servidor. */
  const shownUrl = previewUrl ?? logoUrl

  return (
    <Frame>
      <FramePanel className="flex flex-col gap-4">
        <FrameHeader>
          <FrameTitle>Logo del negocio</FrameTitle>
          <FrameDescription>
            Aparece en el splash de carga, la cabecera, el inicio de sesión y
            los iconos de la PWA.
          </FrameDescription>
        </FrameHeader>

        <div className="flex flex-col gap-3">
          {shownUrl ? (
            <div className="flex items-center gap-4">
              <div className="flex size-24 shrink-0 items-center justify-center rounded-lg border bg-white p-2 dark:bg-white">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={shownUrl}
                  alt={`Logo de ${tenantName}`}
                  className="max-h-full max-w-full object-contain"
                />
              </div>
              <div className="flex min-w-0 flex-col gap-1">
                <span className="text-sm font-medium">
                  {previewUrl ? "Logo seleccionado" : "Logo actual"}
                </span>
                {previewUrl ? (
                  <Badge variant="warning-light" size="sm">
                    Sin guardar
                  </Badge>
                ) : (
                  <span className="text-muted-foreground text-xs">
                    Se muestra en toda la app.
                  </span>
                )}
              </div>
            </div>
          ) : (
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <ImagePlusIcon aria-hidden="true" />
                </EmptyMedia>
                <EmptyTitle>Sin logo personalizado</EmptyTitle>
                <EmptyDescription>
                  La app usa la marca de la casa. Sube tu SVG para
                  personalizarla.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}

          <form onSubmit={handleSubmit} className="flex flex-col gap-2">
            <Input
              ref={fileRef}
              type="file"
              name="logo"
              accept=".svg,image/svg+xml"
              onChange={handleFileChange}
              aria-label="Archivo SVG del logo"
            />
            {saveState.error ? (
              <p className="text-destructive text-xs font-medium">{saveState.error}</p>
            ) : null}
            <ul className="text-muted-foreground list-disc pl-4 text-xs">
              <li>Formato SVG (vectorial), hasta 256 KB. Un logo cuadrado se ve mejor en los iconos.</li>
              <li>
                La cabecera y el splash se actualizan al recargar; el icono y
                el nombre de la PWA instalada se aplican al reinstalar la app
                en el teléfono.
              </li>
            </ul>
            <FrameFooter className="flex-row items-center justify-end gap-2 px-0 pb-0">
              {logoUrl ? (
                <AlertDialog>
                  <AlertDialogTrigger
                    render={
                      <Button
                        type="button"
                        variant="outline"
                        size="lg"
                        disabled={isPending || isClearPending}
                        className="text-destructive"
                      >
                        <Trash2Icon aria-hidden="true" />
                        Quitar logo
                      </Button>
                    }
                  />
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>¿Quitar el logo?</AlertDialogTitle>
                      <AlertDialogDescription>
                        La app volverá a usar la marca de la casa en splash,
                        cabecera, login e iconos de la PWA.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Cancelar</AlertDialogCancel>
                      <AlertDialogAction
                        variant="destructive"
                        onClick={() => void handleQuitar()}
                        disabled={isClearPending}
                      >
                        {isClearPending ? (
                          <Loader2Icon aria-hidden="true" className="animate-spin" />
                        ) : null}
                        Quitar
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              ) : null}
              <Button
                type="submit"
                size="lg"
                disabled={isPending || isClearPending || !previewUrl}
              >
                {isPending ? (
                  <Loader2Icon aria-hidden="true" className="animate-spin" />
                ) : null}
                Guardar logo
              </Button>
            </FrameFooter>
          </form>
        </div>
      </FramePanel>
    </Frame>
  )
}
