import { gsap, ScrollTrigger } from "@/components/peoplecheck/gsap"
import { AZUL, OSCURO } from "@/components/peoplecheck/theme"

/**
 * Coreografía móvil (<768px) del sitio Pro: misma narrativa de 6 escenas que
 * Lite, con la coreografía ampliada (candados en la escena 3, tarjetas del
 * beacon que acompañan el scroll y sellos de evidencia).
 *
 * Reglas:
 * - Solo se animan `transform`, `opacity`/`visibility` y `display` (swap de textos).
 * - GSAP es el ÚNICO que fija estados iniciales: nada se oculta en CSS, así que
 *   sin JS —y en `prefers-reduced-motion` o viewport bajo, donde este módulo NO
 *   se invoca— el DOM queda en el estado final visible.
 * - El escritorio no pasa por aquí: su coreografía vive intacta en `pro-landing.tsx`.
 */
export function crearMotionMovilPro(root: HTMLElement): void {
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
    .from(`${e1} [data-scroll-hint]`, { autoAlpha: 0, duration: 0.35 }, "-=0.25")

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
  // Pista de deslizamiento: rebote sutil y desvanecer al primer scroll real.
  const reboteHint = gsap.to(`${e1} [data-scroll-hint]`, {
    y: 6,
    duration: 0.7,
    ease: "sine.inOut",
    repeat: -1,
    yoyo: true,
  })
  // El tween vive DENTRO del context (scoping + revert); el trigger solo lo dispara.
  // Al empezar a desvanecer el rebote se mata: dos tweens en `y` pugnarían y el
  // bucle infinito seguiría animando un elemento ya oculto para siempre.
  const desvanecerPista = gsap.to(`${e1} [data-scroll-hint]`, {
    autoAlpha: 0,
    y: -10,
    duration: 0.35,
    ease: "power1.out",
    paused: true,
    onStart: () => reboteHint.kill(),
  })
  ScrollTrigger.create({
    start: 140,
    end: "max",
    once: true,
    onEnter: () => desvanecerPista.play(),
  })

  // — Escena 2 · la solución: celular que entra deslizando, levita y las
  //   tarjetas del beacon acompañan el scroll con parallax —
  const e2 = "[data-escena-2]"
  gsap.from(`${e2} [data-copy] > *`, {
    y: 28,
    autoAlpha: 0,
    stagger: 0.1,
    duration: 0.6,
    ease: "power2.out",
    scrollTrigger: { trigger: e2, start: "top 72%", once: true },
  })
  gsap.from(`${e2} [data-phone]`, {
    x: 48,
    rotate: -4,
    autoAlpha: 0,
    duration: 0.7,
    ease: "power2.out",
    scrollTrigger: { trigger: e2, start: "top 70%", once: true },
  })
  gsap.from(`${e2} [data-tarjeta-flotante]`, {
    scale: 0.86,
    autoAlpha: 0,
    stagger: 0.12,
    duration: 0.55,
    ease: "back.out(1.7)",
    scrollTrigger: { trigger: e2, start: "top 68%", once: true },
  })
  const levitaTelefono = gsap.to(`${e2} [data-phone]`, {
    y: -10,
    duration: 2.4,
    ease: "sine.inOut",
    repeat: -1,
    yoyo: true,
    paused: true,
  })
  // El bucle infinito solo corre con su escena en el viewport (ahorra rAF en móvil).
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
  gsap.to(`${e2} [data-parallax="rapido"]`, { y: -18, ease: "none", scrollTrigger: { ...parallaxEscena2 } })
  gsap.to(`${e2} [data-parallax="lento"]`, { y: -8, ease: "none", scrollTrigger: { ...parallaxEscena2 } })
  gsap.to(`${e2} [data-particula]`, {
    y: (i: number) => (i % 2 === 0 ? -16 : -8),
    x: (i: number) => (i % 3 === 0 ? 6 : -6),
    ease: "none",
    scrollTrigger: { ...parallaxEscena2 },
  })
  gsap.to(`${e2} [data-flotante]`, { yPercent: -6, ease: "none", scrollTrigger: { ...parallaxEscena2 } })

  // — Escena 3 · cómo funciona: pin con 3 fases, candados que aparecen uno a
  //   uno dentro del "doble candado", teléfono que se inclina, píldora activa
  //   que se eleva y barra de progreso de pasos —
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
      `${e3} [data-candado]`,
      { autoAlpha: 0, x: -8 },
      { autoAlpha: 1, x: 0, stagger: 0.1, duration: 0.3, ease: "power1.out" },
      1.45,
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

  // — Escena video · video explicativo (entre «Cómo funciona» y «Cumplimiento») —
  const eVideo = "[data-escena-video]"
  gsap.from(`${eVideo} [data-video-copy] > *`, {
    y: 24,
    autoAlpha: 0,
    stagger: 0.1,
    duration: 0.55,
    ease: "power2.out",
    scrollTrigger: { trigger: eVideo, start: "top 75%", once: true },
  })
  gsap.from(`${eVideo} [data-video-frame]`, {
    y: 36,
    scale: 0.94,
    autoAlpha: 0,
    duration: 0.65,
    ease: "power2.out",
    scrollTrigger: { trigger: eVideo, start: "top 70%", once: true },
  })
  // La sección es oscura: en vez de fundir a blanco (como las claras), el
  // reproductor acompaña el scroll con un parallax leve.
  gsap.to(`${eVideo} [data-video-frame]`, {
    yPercent: -6,
    ease: "none",
    scrollTrigger: {
      trigger: eVideo,
      start: "top bottom",
      end: "bottom top",
      scrub: true,
      invalidateOnRefresh: true,
    },
  })

  // — Escena 4 · cumplimiento: filas desde la derecha, sello con caída —
  const e4 = "[data-escena-4]"
  gsap.from(`${e4} [data-fila]`, {
    x: 24,
    autoAlpha: 0,
    stagger: 0.07,
    duration: 0.45,
    ease: "power2.out",
    scrollTrigger: { trigger: e4, start: "top 70%", once: true },
  })
  gsap.from(`${e4} [data-fila] svg`, {
    scale: 0,
    stagger: 0.07,
    duration: 0.35,
    ease: "back.out(2)",
    scrollTrigger: { trigger: e4, start: "top 70%", once: true },
  })
  gsap.fromTo(
    `${e4} [data-sello]`,
    { y: -56, autoAlpha: 0, rotate: -30, scale: 1.3 },
    {
      y: 0,
      autoAlpha: 1,
      rotate: 0,
      scale: 1,
      duration: 0.8,
      ease: "back.out(1.8)",
      scrollTrigger: { trigger: e4, start: "top 60%", once: true },
    },
  )
  gsap.from(`${e4} [data-reporte]`, {
    y: 16,
    scale: 0.92,
    autoAlpha: 0,
    duration: 0.5,
    ease: "back.out(1.5)",
    scrollTrigger: { trigger: e4, start: "center 75%", once: true },
  })

  // — Escena 5 · sin complicaciones: cada tarjeta entra de derecha a izquierda
  //   una por una, ligada al scroll (scrub propio por tarjeta, con icono que
  //   se asienta dentro de la misma ventana) —
  const e5 = "[data-escena-5]"
  gsap.from(`${e5} [data-copy] > *`, {
    y: 24,
    autoAlpha: 0,
    stagger: 0.1,
    duration: 0.55,
    ease: "power2.out",
    scrollTrigger: { trigger: e5, start: "top 75%", once: true },
  })
  gsap.utils.toArray<HTMLElement>(`${e5} [data-pildora]`).forEach((tarjeta) => {
    const icono = tarjeta.querySelector<HTMLElement>(":scope > span:first-child")
    const tl = gsap.timeline({
      scrollTrigger: {
        trigger: tarjeta,
        start: "top 95%",
        end: "top 55%",
        scrub: 0.4,
        invalidateOnRefresh: true,
      },
    })
    tl.from(tarjeta, { x: 72, autoAlpha: 0, ease: "power1.out" }, 0)
    if (icono) {
      tl.from(icono, { scale: 0.5, rotate: -24, ease: "back.out(1.6)" }, 0.12)
    }
  })

  // — Escena 6 · cierre: brillo que pulsa tras el precio, entrada escalonada —
  const e6 = "[data-escena-6]"
  gsap.from(`${e6} [data-copy] > :not([data-precio-wrap])`, {
    y: 24,
    autoAlpha: 0,
    stagger: 0.08,
    duration: 0.55,
    ease: "power2.out",
    scrollTrigger: { trigger: e6, start: "top 75%", once: true },
  })
  const pulsoGlow = gsap.fromTo(
    `${e6} [data-glow]`,
    { scale: 0.8, autoAlpha: 0.4 },
    {
      scale: 1.15,
      autoAlpha: 0.9,
      duration: 1.6,
      ease: "sine.inOut",
      repeat: -1,
      yoyo: true,
      paused: true,
      scrollTrigger: { trigger: e6, start: "top 70%", once: true },
    },
  )
  // El bucle infinito solo corre con su escena en el viewport (ahorra rAF en móvil);
  // la ventana parte del MISMO punto que el disparo para no adelantar el pulso.
  // Última sección: su borde inferior jamás cruza el viewport top (no hay más
  // contenido), así que la ventana termina en el máximo del documento; volver
  // a subir por la línea de arranque la desactiva y pausa el bucle.
  ScrollTrigger.create({
    trigger: e6,
    start: "top 70%",
    end: "max",
    onToggle: (s) => (s.isActive ? pulsoGlow.play() : pulsoGlow.pause()),
  })
  const tl6 = gsap.timeline({
    scrollTrigger: { trigger: e6, start: "top 70%", once: true },
    paused: true,
  })
  tl6.fromTo(
    `${e6} [data-precio]`,
    { scale: 0.6, autoAlpha: 0 },
    { scale: 1, autoAlpha: 1, duration: 0.7, ease: "back.out(2.2)" },
  ).to(`${e6} [data-precio]`, {
    scale: 1.04,
    duration: 1.2,
    ease: "sine.inOut",
    repeat: -1,
    yoyo: true,
  })
  ScrollTrigger.create({
    trigger: e6,
    start: "top 70%",
    end: "max",
    onToggle: (s) => (s.isActive ? tl6.play() : tl6.pause()),
  })

  // — Transiciones de salida: cada sección se desvanece al dejar el viewport —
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
  salida(e4)
  salida(e5)
}
