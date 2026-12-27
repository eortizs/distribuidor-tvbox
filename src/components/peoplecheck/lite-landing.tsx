"use client"
import { useRef } from "react"
import { gsap, ScrollTrigger } from "@/components/peoplecheck/gsap"
import { useIsomorphicLayoutEffect } from "@/components/peoplecheck/use-isomorphic-layout-effect"
import { SiteHeader } from "@/components/peoplecheck/site-header"
import { SiteFooter } from "@/components/peoplecheck/site-footer"
import { crearMotionMovil } from "@/components/peoplecheck/lite/movil-motion"
import { Escena1Problema } from "@/components/peoplecheck/lite/escena-1-problema"
import { Escena2Solucion } from "@/components/peoplecheck/lite/escena-2-solucion"
import { Escena3ComoFunciona } from "@/components/peoplecheck/lite/escena-3-como-funciona"
import { EscenaVideo } from "@/components/peoplecheck/lite/escena-video"
import { Escena4Cumplimiento } from "@/components/peoplecheck/lite/escena-4-cumplimiento"
import { Escena5SinComplicaciones } from "@/components/peoplecheck/lite/escena-5-sin-complicaciones"
import { EscenaPromoPrimerMes } from "@/components/peoplecheck/lite/escena-promo-primer-mes"
import { Escena6Cierre } from "@/components/peoplecheck/lite/escena-6-cierre"
import { CHROME_TOP } from "@/components/peoplecheck/theme"

export function LiteLanding({ waUrl }: { waUrl: string | null }) {
  const root = useRef<HTMLDivElement>(null)

  useIsomorphicLayoutEffect(() => {
    const el = root.current
    if (!el) return
    const ctx = gsap.context(() => {
      const mm = gsap.matchMedia()
      mm.add(
        {
          escritorio: "(min-width: 768px) and (min-height: 520px)",
          movil: "(max-width: 767px) and (min-height: 520px)",
          reducido: "(prefers-reduced-motion: reduce)",
          bajo: "(max-height: 519px)",
        },
        (context) => {
          const { escritorio, movil, reducido, bajo } = context.conditions as Record<
            string,
            boolean
          >
          if (reducido || bajo) return // sin animación ni pin: el DOM visible es el estado final
          if (movil) {
            // Coreografía móvil completa (motion + UX) vive en su propio módulo.
            crearMotionMovil(el)
            return
          }
          if (!escritorio) return

          // Escena 1 — el problema: entrada del visual + scrub del zoom y del copy.
          gsap.from("[data-escena-1] [data-hero-visual]", {
            scale: 0.94,
            y: 24,
            duration: 0.8,
            ease: "power2.out",
          })
          gsap.to("[data-escena-1] [data-hero-visual]", {
            scale: 1.08,
            ease: "none",
            scrollTrigger: {
              trigger: "[data-escena-1]",
              start: "top top",
              end: "bottom top",
              scrub: true,
              invalidateOnRefresh: true,
            },
          })
          gsap.to("[data-escena-1] [data-hero-copy]", {
            yPercent: -14,
            autoAlpha: 0.15,
            ease: "none",
            scrollTrigger: {
              trigger: "[data-escena-1]",
              start: "center top",
              end: "bottom top",
              scrub: true,
              invalidateOnRefresh: true,
            },
          })

          // Escena 2 — la solución: variante de escritorio (DOM duplicado) con
          // selectores escopados; el grupo flotante es el mismo elemento.
          gsap.from("[data-escena-2] [data-escritorio] [data-phone]", {
            y: 32,
            autoAlpha: 0,
            stagger: 0.12,
            duration: 0.6,
            ease: "power2.out",
            scrollTrigger: { trigger: "[data-escena-2]", start: "top 75%", once: true },
          })
          gsap.from("[data-escena-2] [data-escritorio] [data-particula]", {
            scale: 0,
            autoAlpha: 0,
            stagger: 0.05,
            duration: 0.4,
            ease: "back.out(2)",
            scrollTrigger: { trigger: "[data-escena-2]", start: "top 75%", once: true },
          })
          gsap.to("[data-escena-2] [data-flotante]", {
            yPercent: -10,
            ease: "none",
            scrollTrigger: {
              trigger: "[data-escena-2]",
              start: "top bottom",
              end: "bottom top",
              scrub: true,
              invalidateOnRefresh: true,
            },
          })

          // Escena 3 — pin + scrub: burbuja por burbuja, paso activo sincronizado.
          const seccion = "[data-escena-3]"
          const tl = gsap.timeline({
            scrollTrigger: {
              trigger: seccion,
              start: "top top",
              end: () => `+=${Math.round(window.innerHeight * 2.4)}`,
              pin: true,
              scrub: true,
              anticipatePin: 1,
              invalidateOnRefresh: true,
            },
          })
          tl.fromTo(
            "[data-escena-3] [data-bubble-1]",
            { autoAlpha: 0, y: 12 },
            { autoAlpha: 1, y: 0, duration: 1, ease: "power1.out" },
            0,
          )
            .fromTo(
              "[data-escena-3] [data-bubble-2]",
              { autoAlpha: 0, y: 12 },
              { autoAlpha: 1, y: 0, duration: 1, ease: "power1.out" },
              1,
            )
            .fromTo(
              "[data-escena-3] [data-bubble-3]",
              { autoAlpha: 0, scale: 0.92, transformOrigin: "50% 100%" },
              { autoAlpha: 1, scale: 1, duration: 1, ease: "back.out(1.6)" },
              2,
            )
            .to(
              "[data-escena-3] [data-step-badge-1]",
              { backgroundColor: "#4DB8E6", color: "#13222C", duration: 0.4 },
              0,
            )
            .to("[data-escena-3] [data-step-1]", { borderColor: "#4DB8E6", duration: 0.4 }, 0)
            .to(
              "[data-escena-3] [data-step-badge-2]",
              { backgroundColor: "#4DB8E6", color: "#13222C", duration: 0.4 },
              1,
            )
            .to("[data-escena-3] [data-step-2]", { borderColor: "#4DB8E6", duration: 0.4 }, 1)
            .to(
              "[data-escena-3] [data-step-badge-3]",
              { backgroundColor: "#4DB8E6", color: "#13222C", duration: 0.4 },
              2,
            )
            .to("[data-escena-3] [data-step-3]", { borderColor: "#4DB8E6", duration: 0.4 }, 2)

          // Escena video — entrada del reproductor.
          gsap.from("[data-escena-video] [data-video-frame]", {
            y: 32,
            scale: 0.95,
            autoAlpha: 0,
            duration: 0.6,
            ease: "power2.out",
            scrollTrigger: { trigger: "[data-escena-video]", start: "top 70%", once: true },
          })

          // Escena 4 — cumplimiento: filas entran, el sello baja con el scroll.
          gsap.from("[data-escena-4] [data-fila]", {
            x: 16,
            autoAlpha: 0,
            stagger: 0.06,
            duration: 0.4,
            ease: "power1.out",
            scrollTrigger: { trigger: "[data-escena-4]", start: "top 75%", once: true },
          })
          gsap.fromTo(
            "[data-escena-4] [data-sello]",
            { y: -40, autoAlpha: 0, rotate: -14, scale: 1.15 },
            {
              y: 0,
              autoAlpha: 1,
              rotate: 0,
              scale: 1,
              ease: "power2.inOut",
              scrollTrigger: {
                trigger: "[data-escena-4]",
                start: "top 70%",
                end: "center center",
                scrub: true,
                invalidateOnRefresh: true,
              },
            },
          )
          gsap.from("[data-escena-4] [data-reporte]", {
            scale: 0.94,
            autoAlpha: 0,
            duration: 0.5,
            ease: "power2.out",
            scrollTrigger: { trigger: "[data-escena-4]", start: "center 70%", once: true },
          })

          // Escena 5 — píldoras.
          gsap.from("[data-escena-5] [data-pildora]", {
            y: 24,
            autoAlpha: 0,
            stagger: 0.12,
            duration: 0.5,
            ease: "power2.out",
            scrollTrigger: { trigger: "[data-escena-5]", start: "top 75%", once: true },
          })

          // Escena 6 — cierre: la píldora de precio entra y luego pulsa.
          // El pulso es `repeat: -1`: la timeline nace `paused` y un
          // ScrollTrigger de visibilidad la acota (patrón de pro-landing) —
          // sin él el rAF de GSAP seguiría tickando para siempre al salir
          // la escena por arriba.
          const tl6 = gsap.timeline({
            scrollTrigger: { trigger: "[data-escena-6]", start: "top 70%", once: true },
            paused: true,
          })
          tl6.fromTo(
            "[data-escena-6] [data-precio]",
            { scale: 0.6, autoAlpha: 0 },
            { scale: 1, autoAlpha: 1, duration: 0.7, ease: "back.out(2.2)" },
          ).to(
            "[data-escena-6] [data-precio]",
            { scale: 1.04, duration: 1.2, ease: "sine.inOut", repeat: -1, yoyo: true },
          )
          ScrollTrigger.create({
            trigger: "[data-escena-6]",
            start: "top 70%",
            end: "max",
            onToggle: (s) => (s.isActive ? tl6.play() : tl6.pause()),
          })
        },
      )
    }, root)

    // Las fuentes cambian alturas: recalcular una vez cargadas.
    document.fonts?.ready?.then(() => ScrollTrigger.refresh())
    return () => ctx.revert()
  }, [])

  return (
    <div ref={root} className="relative w-full overflow-x-hidden">
      {/* Barra de progreso de lectura (solo móvil; GSAP anima su scaleX). */}
      <div
        data-progreso
        aria-hidden="true"
        className={`pointer-events-none fixed inset-x-0 z-50 h-0.5 origin-left scale-x-0 bg-[#4DB8E6] md:hidden motion-reduce:hidden ${CHROME_TOP}`}
      />
      <SiteHeader variante="lite" waUrl={waUrl} waPromo={waUrl} />
      <main>
        <Escena1Problema />
        <Escena2Solucion />
        <Escena3ComoFunciona />
        <EscenaVideo />
        <Escena4Cumplimiento />
        <Escena5SinComplicaciones />
        <EscenaPromoPrimerMes waUrl={waUrl} />
        <Escena6Cierre waUrl={waUrl} />
      </main>
      <SiteFooter />
    </div>
  )
}
