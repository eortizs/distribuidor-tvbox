"use client"

import { useEffect, useState } from "react"

import { cn } from "cn"
import { Spinner } from "@/components/ui/spinner"
import { SpeilinkLogo } from "@/components/speilink-logo"
import { TvboxWordmark } from "@/components/tvbox-wordmark"

/** Tiempo mínimo en pantalla: evita que el splash parpadee en cargas rápidas. */
const MIN_VISIBLE_MS = 800
/** Duración del desvanecido de salida. */
const FADE_MS = 300
/** Red de seguridad: si nada confirma que la app está lista, el splash se retira solo. */
const MAX_VISIBLE_MS = 5000

/**
 * Marca del splash (reestructura de bloques 2026-11-24): en el HOST DE
 * PLATAFORMA el panel viste SPEILink; el legado y los negocios conservan la
 * marca TVBOX. El layout resuelve el host y pasa la variante. El BRANDING
 * del negocio (2026-12-02) gana sobre la variante: `logoSrc` es el PNG del
 * logo propio servido por /branding/<slug>/logo.png.
 */
export function AppSplash({
  logo = "tvbox",
  logoSrc = null,
}: {
  logo?: "tvbox" | "speilink"
  /** Logo propio del negocio (URL PNG); null = marca de la casa. */
  logoSrc?: string | null
}) {
  const [phase, setPhase] = useState<"visible" | "leaving" | "hidden">("visible")

  useEffect(() => {
    const startedAt = performance.now()
    let timer: ReturnType<typeof setTimeout> | undefined
    let leaving = false
    let seenLoading = document.querySelector("[data-app-loading]") !== null

    const leave = () => {
      if (leaving) return
      leaving = true
      timer = setTimeout(() => {
        setPhase("leaving")
        timer = setTimeout(() => setPhase("hidden"), FADE_MS)
      }, Math.max(0, MIN_VISIBLE_MS - (performance.now() - startedAt)))
    }

    // La ruta está lista cuando su estado de carga sale del DOM: el fallback de
    // `loading.tsx` desaparece en el mismo commit que trae el contenido.
    const observer = new MutationObserver(() => {
      if (document.querySelector("[data-app-loading]")) {
        seenLoading = true
        return
      }
      if (seenLoading) leave()
    })

    observer.observe(document.body, { childList: true, subtree: true })
    window.addEventListener("load", leave)
    const failsafe = setTimeout(leave, MAX_VISIBLE_MS)

    if (document.readyState === "complete") leave()

    return () => {
      observer.disconnect()
      window.removeEventListener("load", leave)
      clearTimeout(failsafe)
      if (timer) clearTimeout(timer)
    }
  }, [])

  if (phase === "hidden") return null

  return (
    <div
      role="status"
      aria-live="polite"
      data-app-splash
      className={cn(
        "bg-background fixed inset-0 z-[100] flex flex-col items-center justify-center gap-6",
        "transition-opacity duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
        phase === "leaving" && "pointer-events-none opacity-0"
      )}
    >
      <div className="splash-enter flex flex-col items-center">
        {logoSrc ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={logoSrc} alt="" className="h-32 w-auto object-contain" />
        ) : logo === "speilink" ? (
          <SpeilinkLogo className="h-32 w-auto" />
        ) : (
          <TvboxWordmark className="h-32 w-auto" />
        )}
      </div>
      <div className="flex flex-col items-center gap-2">
        <Spinner className="size-5 opacity-60" aria-hidden="true" />
        <span className="text-muted-foreground text-sm">Cargando…</span>
      </div>
    </div>
  )
}
