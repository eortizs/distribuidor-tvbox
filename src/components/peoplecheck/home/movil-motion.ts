import { gsap, ScrollTrigger } from "@/components/peoplecheck/gsap"
import { AZUL, OSCURO } from "@/components/peoplecheck/theme"

/**
 * Coreografía móvil (<768px) de la portada scrollytelling de PeopleCheck:
 * 9 escenas (problema → solución → cómo funciona → rutas Lite/Pro →
 * cumplimiento → sin complicaciones → precios → blog → cierre).
 *
 * Reglas (las mismas de Lite/Pro):
 * - Solo se animan `transform`, `opacity`/`visibility` y `display` (swap de textos).
 * - GSAP es el ÚNICO que fija estados iniciales: nada se oculta en CSS, así que
 *   sin JS —y en `prefers-reduced-motion` o viewport bajo, donde este módulo NO
 *   se invoca— el DOM queda en el estado final visible.
 * - Los bucles infinitos (levitación, glow, pulso del precio) nacen pausados y
 *   un ScrollTrigger de visibilidad los acota: nunca animan fuera de pantalla.
 * - El escritorio no pasa por aquí: su coreografía vive en `home-landing.tsx`.
 */
export function crearMotionMovilHome(root: HTMLElement): void {
  // UX: barra de progreso de lectura bajo el header (2 px, decorativa).
  gsap.fromTo(
    "[data-progreso]",
    { scaleX: 0 },
    {
      scaleX: 1,
      ease: "none",
      scrollTrigger: {
        trigger: root,
        start: "top top",
        end: "bottom bottom",
        scrub: 0.3,
        invalidateOnRefresh: true,
      },
    },
  )

  // — Escena 1 · el problema: entrada escalonada + subrayado que se dibuja —
  const e1 = "[data-escena-1]"
  gsap
    .timeline()
    .from(`${e1} [data-hero-copy] > *`, {
      y: 24,
      autoAlpha: 0,
      stagger: 0.08,
      duration: 0.6,
      ease: "power2.out",
    })
    .fromTo(
      `${e1} [data-subrayado]`,
      { scaleX: 0 },
      { scaleX: 1, duration: 0.5, ease: "power2.inOut" },
      "-=0.35",
    )
    .from(
      `${e1} [data-hero-visual]`,
      { y: 40, autoAlpha: 0, duration: 0.7, ease: "power2.out" },
      "-=0.3",
    )

  gsap.to(`${e1} [data-hero-visual]`, {
    yPercent: -8,
    scale: 1.07,
    rotate: -2,
    ease: "none",
    scrollTrigger: {
      trigger: e1,
      start: "top top",
      end: "bottom top",
      scrub: true,
      invalidateOnRefresh: true,
    },
  })
  gsap.to(`${e1} [data-hero-copy]`, {
    yPercent: -18,
    autoAlpha: 0.1,
    ease: "none",
    scrollTrigger: {
      trigger: e1,
      start: "center top",
      end: "bottom top",
      scrub: true,
      invalidateOnRefresh: true,
    },
  })

  // — Escena 2 · la solución: celular que entra deslizando y levita —
  const e2 = "[data-escena-2]"
  gsap.from(`${e2} [data-copy] > *`, {
    y: 28,
    autoAlpha: 0,
    stagger: 0.1,
    duration: 0.6,
    ease: "power2.out",
    scrollTrigger: { trigger: e2, start: "top 72%", once: true },
  })
  gsap.from(`${e2} [data-movil] [data-phone]`, {
    x: 48,
    rotate: -4,
    autoAlpha: 0,
    duration: 0.7,
    ease: "power2.out",
    scrollTrigger: { trigger: e2, start: "top 70%", once: true },
  })
  const levitaTelefono = gsap.to(`${e2} [data-movil] [data-phone]`, {
    y: -10,
    duration: 2.4,
    ease: "sine.inOut",
    repeat: -1,
    yoyo: true,
    paused: true,
  })
  ScrollTrigger.create({
    trigger: e2,
    start: "top bottom",
    end: "bottom top",
    onToggle: (s) => (s.isActive ? levitaTelefono.play() : levitaTelefono.pause()),
  })
  const parallaxEscena2 = {
    trigger: e2,
    start: "top bottom",
    end: "bottom top",
    scrub: true,
    invalidateOnRefresh: true,
  } as const
  gsap.to(`${e2} [data-parallax="rapido"]`, {
    y: -18,
    ease: "none",
    scrollTrigger: { ...parallaxEscena2 },
  })
  gsap.to(`${e2} [data-parallax="lento"]`, {
    y: -8,
    ease: "none",
    scrollTrigger: { ...parallaxEscena2 },
  })
  gsap.to(`${e2} [data-movil] [data-particula]`, {
    y: (i: number) => (i % 2 === 0 ? -16 : -8),
    x: (i: number) => (i % 3 === 0 ? 6 : -6),
    ease: "none",
    scrollTrigger: { ...parallaxEscena2 },
  })
  gsap.to(`${e2} [data-flotante]`, {
    yPercent: -6,
    ease: "none",
    scrollTrigger: { ...parallaxEscena2 },
  })

  // — Escena 3 · cómo funciona: pin con 3 fases marcadas, teléfono que se
  //   inclina, píldora activa que se eleva y barra de progreso de pasos —
  const e3 = "[data-escena-3]"
  const t1 = `${e3} [data-step-text-1]`
  const t2 = `${e3} [data-step-text-2]`
  const t3 = `${e3} [data-step-text-3]`
  gsap.set([t2, t3], { display: "none" }) // estado inicial: SOLO lo pone GSAP
  const tl = gsap.timeline({
    scrollTrigger: {
      trigger: e3,
      start: "top top",
      end: () => `+=${Math.round(window.innerHeight * 2.8)}`,
      pin: true,
      scrub: 0.25,
      anticipatePin: 1,
      invalidateOnRefresh: true,
    },
  })
  tl.fromTo(
    `${e3} [data-phone]`,
    { y: 28, autoAlpha: 0, scale: 0.96 },
    { y: 0, autoAlpha: 1, scale: 1, duration: 0.6, ease: "power2.out" },
    0,
  )
    .fromTo(
      `${e3} [data-bubble-1]`,
      { autoAlpha: 0, x: 32 },
      { autoAlpha: 1, x: 0, duration: 1, ease: "power2.out" },
      0.4,
    )
    .fromTo(
      `${e3} [data-bubble-2]`,
      { autoAlpha: 0, y: 16 },
      { autoAlpha: 1, y: 0, duration: 1, ease: "power2.out" },
      1.4,
    )
    .fromTo(
      `${e3} [data-bubble-3]`,
      { autoAlpha: 0, scale: 0.9, transformOrigin: "50% 100%" },
      { autoAlpha: 1, scale: 1, duration: 1, ease: "back.out(1.7)" },
      2.4,
    )
    // Inclinación del teléfono durante las fases (transform, sin tocar el layout).
    .to(`${e3} [data-phone]`, { rotate: -1.5, duration: 1, ease: "sine.inOut" }, 0.8)
    .to(`${e3} [data-phone]`, { rotate: 0, duration: 1, ease: "sine.inOut" }, 2)
    // Paso activo: badge con color + pop y píldora que se eleva.
    .to(
      `${e3} [data-step-badge-1]`,
      { backgroundColor: AZUL, color: OSCURO, scale: 1.2, duration: 0.3 },
      0.4,
    )
    .to(`${e3} [data-step-1]`, { borderColor: AZUL, y: -4, scale: 1.04, duration: 0.3 }, 0.4)
    .to(`${e3} [data-step-badge-1]`, { scale: 1, duration: 0.3 }, 1.4)
    .to(`${e3} [data-step-1]`, { y: 0, scale: 1, duration: 0.3 }, 1.4)
    .to(
      `${e3} [data-step-badge-2]`,
      { backgroundColor: AZUL, color: OSCURO, scale: 1.2, duration: 0.3 },
      1.4,
    )
    .to(`${e3} [data-step-2]`, { borderColor: AZUL, y: -4, scale: 1.04, duration: 0.3 }, 1.4)
    .to(`${e3} [data-step-badge-2]`, { scale: 1, duration: 0.3 }, 2.4)
    .to(`${e3} [data-step-2]`, { y: 0, scale: 1, duration: 0.3 }, 2.4)
    .to(
      `${e3} [data-step-badge-3]`,
      { backgroundColor: AZUL, color: OSCURO, scale: 1.2, duration: 0.3 },
      2.4,
    )
    .to(`${e3} [data-step-3]`, { borderColor: AZUL, y: -4, scale: 1.04, duration: 0.3 }, 2.4)
    // Barra de progreso de los 3 pasos, continua a lo largo del pin.
    .fromTo(
      `${e3} [data-step-progress-fill]`,
      { scaleX: 0 },
      { scaleX: 1, duration: 3.4, ease: "none" },
      0,
    )
  // Solo móvil: el texto del paso activo (GSAP es el único que oculta/muestra).
  tl.set(t1, { display: "none" }, 1.4)
    .set(t2, { display: "block" }, 1.4)
    .fromTo(t2, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.3, ease: "power1.out" }, 1.4)
    .set(t2, { display: "none" }, 2.4)
    .set(t3, { display: "block" }, 2.4)
    .fromTo(t3, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.3, ease: "power1.out" }, 2.4)

  // — Escena 4 · rutas Lite/Pro: cada tarjeta entra de derecha a izquierda
  //   ligada a su propio scroll, con el icono que se asienta en la misma ventana —
  const e4 = "[data-escena-4]"
  gsap.from(`${e4} [data-copy] > *`, {
    y: 24,
    autoAlpha: 0,
    stagger: 0.08,
    duration: 0.55,
    ease: "power2.out",
    scrollTrigger: { trigger: e4, start: "top 75%", once: true },
  })
  gsap.utils.toArray<HTMLElement>(`${e4} [data-ruta]`).forEach((tarjeta) => {
    const icono = tarjeta.querySelector<HTMLElement>("[data-ruta-icono]")
    const tlr = gsap.timeline({
      scrollTrigger: {
        trigger: tarjeta,
        start: "top 95%",
        end: "top 55%",
        scrub: 0.4,
        invalidateOnRefresh: true,
      },
    })
    tlr.from(tarjeta, { x: 72, autoAlpha: 0, ease: "power1.out" }, 0)
    if (icono) {
      tlr.from(icono, { scale: 0.5, rotate: -24, ease: "back.out(1.6)" }, 0.12)
    }
  })
  gsap.from(`${e4} [data-copy-pie]`, {
    y: 12,
    autoAlpha: 0,
    duration: 0.45,
    ease: "power2.out",
    scrollTrigger: { trigger: `${e4} [data-copy-pie]`, start: "top 95%", once: true },
  })

  // — Escena 5 · cumplimiento: filas desde la derecha, sello con caída —
  const e5 = "[data-escena-5]"
  gsap.from(`${e5} [data-fila]`, {
    x: 24,
    autoAlpha: 0,
    stagger: 0.07,
    duration: 0.45,
    ease: "power2.out",
    scrollTrigger: { trigger: e5, start: "top 70%", once: true },
  })
  gsap.from(`${e5} [data-fila] svg`, {
    scale: 0,
    stagger: 0.07,
    duration: 0.35,
    ease: "back.out(2)",
    scrollTrigger: { trigger: e5, start: "top 70%", once: true },
  })
  gsap.fromTo(
    `${e5} [data-sello]`,
    { y: -56, autoAlpha: 0, rotate: -30, scale: 1.3 },
    {
      y: 0,
      autoAlpha: 1,
      rotate: 0,
      scale: 1,
      duration: 0.8,
      ease: "back.out(1.8)",
      scrollTrigger: { trigger: e5, start: "top 60%", once: true },
    },
  )
  gsap.from(`${e5} [data-reporte]`, {
    y: 16,
    scale: 0.92,
    autoAlpha: 0,
    duration: 0.5,
    ease: "back.out(1.5)",
    scrollTrigger: { trigger: e5, start: "center 75%", once: true },
  })

  // — Escena 6 · sin complicaciones: cada tarjeta entra de derecha a izquierda
  //   una por una, ligada al scroll (scrub propio por tarjeta) —
  const e6 = "[data-escena-6]"
  gsap.from(`${e6} [data-copy] > *`, {
    y: 24,
    autoAlpha: 0,
    stagger: 0.1,
    duration: 0.55,
    ease: "power2.out",
    scrollTrigger: { trigger: e6, start: "top 75%", once: true },
  })
  gsap.utils.toArray<HTMLElement>(`${e6} [data-pildora]`).forEach((tarjeta) => {
    const icono = tarjeta.querySelector<HTMLElement>(":scope > span:first-child")
    const tl6 = gsap.timeline({
      scrollTrigger: {
        trigger: tarjeta,
        start: "top 95%",
        end: "top 55%",
        scrub: 0.4,
        invalidateOnRefresh: true,
      },
    })
    tl6.from(tarjeta, { x: 72, autoAlpha: 0, ease: "power1.out" }, 0)
    if (icono) {
      tl6.from(icono, { scale: 0.5, rotate: -24, ease: "back.out(1.6)" }, 0.12)
    }
  })

  // — Escena 7 · precios: calculadora y enlace a /pricing —
  const e7 = "[data-escena-7]"
  gsap.from(`${e7} [data-copy] > *`, {
    y: 24,
    autoAlpha: 0,
    stagger: 0.1,
    duration: 0.55,
    ease: "power2.out",
    scrollTrigger: { trigger: e7, start: "top 78%", once: true },
  })
  gsap.from(`${e7} [data-calc]`, {
    y: 28,
    scale: 0.97,
    autoAlpha: 0,
    duration: 0.6,
    ease: "power2.out",
    scrollTrigger: { trigger: e7, start: "top 72%", once: true },
  })
  gsap.from(`${e7} [data-pricing-link]`, {
    y: 12,
    autoAlpha: 0,
    duration: 0.45,
    ease: "power2.out",
    scrollTrigger: { trigger: `${e7} [data-pricing-link]`, start: "top 95%", once: true },
  })

  // — Escena 8 · respaldo legal: tarjetas del blog y enlace —
  const e8 = "[data-escena-8]"
  gsap.from(`${e8} [data-copy] > *`, {
    y: 24,
    autoAlpha: 0,
    stagger: 0.1,
    duration: 0.55,
    ease: "power2.out",
    scrollTrigger: { trigger: e8, start: "top 78%", once: true },
  })
  gsap.from(`${e8} [data-post]`, {
    y: 24,
    autoAlpha: 0,
    stagger: 0.1,
    duration: 0.55,
    ease: "power2.out",
    scrollTrigger: { trigger: e8, start: "top 72%", once: true },
  })
  gsap.from(`${e8} [data-blog-link]`, {
    y: 12,
    autoAlpha: 0,
    duration: 0.45,
    ease: "power2.out",
    scrollTrigger: { trigger: `${e8} [data-blog-link]`, start: "top 95%", once: true },
  })

  // — Escena 9 · cierre: brillo que pulsa tras los precios + entrada escalonada —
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
  // Última sección: su borde inferior jamás cruza el viewport top, así que la
  // ventana termina en el máximo del documento; volver a subir por la línea de
  // arranque la desactiva y pausa el bucle.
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

  // — Transiciones de salida: cada sección CLARA se desvanece al dejar el
  //   viewport (las oscuras —rutas y cierre— no funden a blanco) —
  const salida = (seccion: string) => {
    gsap.to(seccion, {
      yPercent: -5,
      autoAlpha: 0.35,
      ease: "none",
      scrollTrigger: {
        trigger: seccion,
        start: "bottom 55%",
        end: "bottom 12%",
        scrub: true,
        invalidateOnRefresh: true,
      },
    })
  }
  salida(e2)
  salida(e5)
  salida(e6)
  salida(e8)
}
