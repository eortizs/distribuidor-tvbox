"use client"

import { useEffect, useRef } from "react"

import { PROMO_ENERO_2027 } from "@/lib/peoplecheck-site"

/**
 * Barra de progreso de lectura (fija arriba, sobre el header): escala el fill
 * según el avance del artículo `[data-articulo]` dentro del viewport. Escribe
 * el transform directo en el nodo (sin re-renders por scroll) vía rAF.
 */
export function ReadingProgress() {
  const bar = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let raf = 0
    const update = () => {
      raf = 0
      const el = document.querySelector<HTMLElement>("[data-articulo]")
      const nodo = bar.current
      if (!nodo) return
      if (!el) {
        nodo.style.transform = "scaleX(0)"
        return
      }
      const rect = el.getBoundingClientRect()
      const total = el.offsetHeight - window.innerHeight
      const avanzado = Math.min(Math.max(-rect.top, 0), Math.max(total, 0))
      nodo.style.transform = `scaleX(${total > 0 ? avanzado / total : 0})`
    }
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update)
    }
    update()
    window.addEventListener("scroll", onScroll, { passive: true })
    window.addEventListener("resize", onScroll)
    return () => {
      window.removeEventListener("scroll", onScroll)
      window.removeEventListener("resize", onScroll)
      if (raf) cancelAnimationFrame(raf)
    }
  }, [])

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none fixed inset-x-0 z-[60] h-1 ${
        PROMO_ENERO_2027.activa ? "top-12" : "top-0"
      }`}
    >
      <div
        ref={bar}
        className="h-full w-full origin-left scale-x-0 bg-[#4DB8E6]"
      />
    </div>
  )
}
