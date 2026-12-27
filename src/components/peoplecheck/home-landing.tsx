"use client"

import { useRef } from "react"

import { gsap, ScrollTrigger } from "@/components/peoplecheck/gsap"
import { useIsomorphicLayoutEffect } from "@/components/peoplecheck/use-isomorphic-layout-effect"
import { HomeHeader } from "@/components/peoplecheck/home-header"
import { SiteFooter } from "@/components/peoplecheck/site-footer"
import { crearMotionMovilHome } from "@/components/peoplecheck/home/movil-motion"
import { HomeEscena1Problema } from "@/components/peoplecheck/home/escena-1-problema"
import { PromoPrimerMesHome } from "@/components/peoplecheck/home/promo-primer-mes-home"
import { HomeEscena2Solucion } from "@/components/peoplecheck/home/escena-2-solucion"
import { HomeEscena3ComoFunciona } from "@/components/peoplecheck/home/escena-3-como-funciona"
import { HomeEscena4Rutas } from "@/components/peoplecheck/home/escena-4-rutas"
import { HomeEscena5Cumplimiento } from "@/components/peoplecheck/home/escena-5-cumplimiento"
import { HomeEscena6SinComplicaciones } from "@/components/peoplecheck/home/escena-6-sin-complicaciones"
import { HomeEscena7Precios } from "@/components/peoplecheck/home/escena-7-precios"
import { HomeEscena8Blog } from "@/components/peoplecheck/home/escena-8-blog"
import { HomeEscena9Cierre } from "@/components/peoplecheck/home/escena-9-cierre"
import type { BlogPostResumen } from "@/data/blog-posts"
import { CHROME_TOP } from "@/components/peoplecheck/theme"

/**
 * Portada scrollytelling de peoplecheck.app: 9 escenas que cuentan la historia
 * completa (problema → solución → cómo funciona → bifurcación Lite/Pro →
 * cumplimiento → sin complicaciones → precios → respaldo legal → cierre).
 *
 * El escritorio usa la coreografía GSAP de este archivo; el móvil delega en
 * `home/movil-motion.ts`. En `prefers-reduced-motion` o viewport bajo NO se
 * crea ninguna animación ni pin: el DOM visible es el estado final.
 */
export function HomeLanding({
  waLite,
  waNumber,
  posts,
}: {
  waLite: string | null
  waNumber: string
  posts: BlogPostResumen[]
}) {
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
            crearMotionMovilHome(el)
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

          // Escena 4 — rutas: bifurcación Lite (desde la izquierda) / Pro (desde
          // la derecha), con iconos y precios que se asientan al entrar.
          gsap.from("[data-escena-4] [data-copy] > *", {
            y: 24,
            autoAlpha: 0,
            stagger: 0.08,
            duration: 0.55,
            ease: "power2.out",
            scrollTrigger: { trigger: "[data-escena-4]", start: "top 75%", once: true },
          })
          gsap.from('[data-ruta-tipo="lite"]', {
            x: -56,
            autoAlpha: 0,
            duration: 0.7,
            ease: "power2.out",
            scrollTrigger: { trigger: "[data-escena-4]", start: "top 70%", once: true },
          })
          gsap.from('[data-ruta-tipo="pro"]', {
            x: 56,
            autoAlpha: 0,
            duration: 0.7,
            ease: "power2.out",
            scrollTrigger: { trigger: "[data-escena-4]", start: "top 70%", once: true },
          })
          gsap.from("[data-escena-4] [data-ruta-icono]", {
            scale: 0.4,
            rotate: -24,
            autoAlpha: 0,
            stagger: 0.1,
            duration: 0.45,
            ease: "back.out(1.8)",
            scrollTrigger: { trigger: "[data-escena-4]", start: "top 68%", once: true },
          })
          gsap.from("[data-escena-4] [data-ruta-precio]", {
            scale: 0.85,
            autoAlpha: 0,
            stagger: 0.1,
            duration: 0.5,
            ease: "back.out(1.8)",
            scrollTrigger: { trigger: "[data-escena-4]", start: "top 66%", once: true },
          })
          gsap.from("[data-escena-4] [data-copy-pie]", {
            y: 12,
            autoAlpha: 0,
            duration: 0.5,
            ease: "power2.out",
            scrollTrigger: { trigger: "[data-escena-4] [data-copy-pie]", start: "top 92%", once: true },
          })

          // Escena 5 — cumplimiento: filas entran, el sello baja con el scroll.
          gsap.from("[data-escena-5] [data-fila]", {
            x: 16,
            autoAlpha: 0,
            stagger: 0.06,
            duration: 0.4,
            ease: "power1.out",
            scrollTrigger: { trigger: "[data-escena-5]", start: "top 75%", once: true },
          })
          gsap.fromTo(
            "[data-escena-5] [data-sello]",
            { y: -40, autoAlpha: 0, rotate: -14, scale: 1.15 },
            {
              y: 0,
              autoAlpha: 1,
              rotate: 0,
              scale: 1,
              ease: "power2.inOut",
              scrollTrigger: {
                trigger: "[data-escena-5]",
                start: "top 70%",
                end: "center center",
                scrub: true,
                invalidateOnRefresh: true,
              },
            },
          )
          gsap.from("[data-escena-5] [data-reporte]", {
            scale: 0.94,
            autoAlpha: 0,
            duration: 0.5,
            ease: "power2.out",
            scrollTrigger: { trigger: "[data-escena-5]", start: "center 70%", once: true },
          })

          // Escena 6 — sin complicaciones: píldoras + iconos que se asientan.
          gsap.from("[data-escena-6] [data-copy] > *", {
            y: 24,
            autoAlpha: 0,
            stagger: 0.08,
            duration: 0.55,
            ease: "power2.out",
            scrollTrigger: { trigger: "[data-escena-6]", start: "top 75%", once: true },
          })
          gsap.from("[data-escena-6] [data-pildora]", {
            y: 24,
            autoAlpha: 0,
            stagger: 0.12,
            duration: 0.5,
            ease: "power2.out",
            scrollTrigger: { trigger: "[data-escena-6]", start: "top 72%", once: true },
          })
          gsap.from("[data-escena-6] [data-pildora] svg", {
            scale: 0,
            rotate: -24,
            stagger: 0.12,
            duration: 0.4,
            ease: "back.out(2)",
            scrollTrigger: { trigger: "[data-escena-6]", start: "top 72%", once: true },
          })

          // Escena 7 — precios: calculadora, tabla oficial y enlace a /pricing.
          gsap.from("[data-escena-7] [data-copy] > *", {
            y: 24,
            autoAlpha: 0,
            stagger: 0.08,
            duration: 0.55,
            ease: "power2.out",
            scrollTrigger: { trigger: "[data-escena-7]", start: "top 78%", once: true },
          })
          gsap.from("[data-escena-7] [data-calc]", {
            y: 32,
            scale: 0.97,
            autoAlpha: 0,
            duration: 0.65,
            ease: "power2.out",
            scrollTrigger: { trigger: "[data-escena-7]", start: "top 72%", once: true },
          })
          gsap.from("[data-escena-7] [data-tabla]", {
            y: 24,
            autoAlpha: 0,
            duration: 0.55,
            ease: "power2.out",
            scrollTrigger: { trigger: "[data-escena-7] [data-tabla]", start: "top 85%", once: true },
          })
          gsap.from("[data-escena-7] [data-pricing-link]", {
            y: 12,
            autoAlpha: 0,
            duration: 0.45,
            ease: "power2.out",
            scrollTrigger: {
              trigger: "[data-escena-7] [data-pricing-link]",
              start: "top 92%",
              once: true,
            },
          })

          // Escena 8 — respaldo legal: tarjetas del blog y enlace.
          gsap.from("[data-escena-8] [data-copy] > *", {
            y: 24,
            autoAlpha: 0,
            stagger: 0.08,
            duration: 0.55,
            ease: "power2.out",
            scrollTrigger: { trigger: "[data-escena-8]", start: "top 78%", once: true },
          })
          gsap.from("[data-escena-8] [data-post]", {
            y: 24,
            autoAlpha: 0,
            stagger: 0.1,
            duration: 0.55,
            ease: "power2.out",
            scrollTrigger: { trigger: "[data-escena-8]", start: "top 72%", once: true },
          })
          gsap.from("[data-escena-8] [data-blog-link]", {
            y: 12,
            autoAlpha: 0,
            duration: 0.45,
            ease: "power2.out",
            scrollTrigger: {
              trigger: "[data-escena-8] [data-blog-link]",
              start: "top 92%",
              once: true,
            },
          })

          // Escena 9 — cierre: precios que entran y pulsan, con glow acotado al
          // viewport (los bucles infinitos nacen pausados: patrón de Lite/Pro).
          const e9 = "[data-escena-9]"
          gsap.from(`${e9} [data-copy] > :not([data-precio-wrap])`, {
            y: 24,
            autoAlpha: 0,
            stagger: 0.08,
            duration: 0.55,
            ease: "power2.out",
            scrollTrigger: { trigger: e9, start: "top 75%", once: true },
          })
          const pulsoGlow = gsap.fromTo(
            `${e9} [data-glow]`,
            { scale: 0.8, autoAlpha: 0.4 },
            {
              scale: 1.15,
              autoAlpha: 0.9,
              duration: 1.6,
              ease: "sine.inOut",
              repeat: -1,
              yoyo: true,
              paused: true,
            },
          )
          ScrollTrigger.create({
            trigger: e9,
            start: "top 70%",
            end: "max",
            onToggle: (s) => (s.isActive ? pulsoGlow.play() : pulsoGlow.pause()),
          })
          const tl9 = gsap.timeline({
            scrollTrigger: { trigger: e9, start: "top 70%", once: true },
            paused: true,
          })
          tl9.fromTo(
            `${e9} [data-precio]`,
            { scale: 0.6, autoAlpha: 0 },
            { scale: 1, autoAlpha: 1, duration: 0.7, ease: "back.out(2.2)" },
          ).to(`${e9} [data-precio]`, {
            scale: 1.04,
            duration: 1.2,
            ease: "sine.inOut",
            repeat: -1,
            yoyo: true,
          })
          ScrollTrigger.create({
            trigger: e9,
            start: "top 70%",
            end: "max",
            onToggle: (s) => (s.isActive ? tl9.play() : tl9.pause()),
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
      <HomeHeader waPromo={waLite} />
      <main>
        <HomeEscena1Problema />
        <PromoPrimerMesHome waUrl={waLite} />
        <HomeEscena2Solucion />
        <HomeEscena3ComoFunciona />
        <HomeEscena4Rutas />
        <HomeEscena5Cumplimiento />
        <HomeEscena6SinComplicaciones />
        <HomeEscena7Precios waNumber={waNumber} />
        <HomeEscena8Blog posts={posts} />
        <HomeEscena9Cierre waLite={waLite} />
      </main>
      <SiteFooter />
    </div>
  )
}
