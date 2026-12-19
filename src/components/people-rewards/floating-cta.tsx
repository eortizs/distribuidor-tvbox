"use client"

import { useEffect, useState } from "react"
import { MessageCircleIcon } from "lucide-react"

const SHOW_AFTER_SCROLL_PX = 450
/** Default: el pie de People Rewards (su cierre ya trae el CTA). */
const DEFAULT_HIDE_IDS = ["people-rewards-footer"]

/**
 * CTA fijo inferior en móvil (patrón FloatingCommissionBadge de la landing
 * de spei.link): aparece tras el primer scroll y desaparece cuando alguno de
 * los elementos de `hideWhenVisibleIds` entra al viewport (el pie trae su
 * propio CTA de cierre; en People Express también el video, para no tapar
 * los controles del reproductor). El `href` llega horneado del build —
 * null = sin número configurado: no se monta.
 */
export function FloatingCta({
  waUrl,
  label,
  hideWhenVisibleIds = DEFAULT_HIDE_IDS,
}: {
  waUrl: string | null
  label: string
  hideWhenVisibleIds?: string[]
}) {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (!waUrl) return
    let frame = 0

    const update = () => {
      const algunoVisible = hideWhenVisibleIds.some((id) => {
        const el = document.getElementById(id)
        return el !== null && el.getBoundingClientRect().top <= window.innerHeight
      })
      setVisible(window.scrollY > SHOW_AFTER_SCROLL_PX && !algunoVisible)
    }

    const onScroll = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(update)
    }

    update()
    window.addEventListener("scroll", onScroll, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener("scroll", onScroll)
    }
  }, [waUrl, hideWhenVisibleIds])

  if (!waUrl) return null

  return (
    <div
      className={`fixed inset-x-4 bottom-[calc(1.25rem+env(safe-area-inset-bottom))] z-40 transition-[opacity,translate] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:translate-y-0 sm:hidden ${
        visible ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-2 opacity-0"
      }`}
    >
      <a
        href={waUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="flex min-h-13 w-full items-center justify-center gap-2.5 rounded-full bg-[#14232C] px-5 text-sm font-semibold text-white shadow-[0_18px_36px_-12px_rgba(8,34,47,0.6)] ring-1 ring-white/10 transition-[background-color,scale] duration-150 hover:bg-[#22343E] active:scale-[0.98] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#14618F] focus-visible:ring-offset-2"
      >
        <MessageCircleIcon aria-hidden="true" className="size-4 text-[#4CB8E6]" />
        {label}
      </a>
    </div>
  )
}
