import { PROMO_PRIMER_MES } from "@/lib/peoplecheck-site"

export const OSCURO = "#13222C" // fondo de marca (cierre / contrastes)
export const AZUL = "#4DB8E6" // acento: rellenos, píldoras, iconos, texto sobre OSCURO
export const AZUL_TEXTO_CLARO = "#0C77AC" // texto destacado sobre blanco/#F8FAFC (4.93:1)
export const CLARO = "#FFFFFF"
export const GRIS = "#F8FAFC"
export const ROJO = "#EF4444" // alerta (decorativo / texto grande)
export const ROJO_TEXTO = "#991B1B" // texto de badge rojo sobre #FEE2E2
export const VERDE = "#25D366" // WhatsApp (burbujas, CTA, iconos)
export const VERDE_TEXTO = "#15803D" // texto verde pequeño sobre claro (5.02:1)
export const DORADO = "#F59E0B" // candado/sello (siempre sobre chip OSCURO)

/** Escala tipográfica fluida (clamp sin operadores + ni -). */
export const H1 = "text-[clamp(2.25rem,7vw,4rem)] font-extrabold leading-[1.05] tracking-tight text-balance hyphens-auto break-words"
export const H2 = "text-[clamp(1.75rem,5vw,3rem)] font-extrabold leading-[1.12] tracking-tight text-balance hyphens-auto break-words"
export const H2_COMPACTO = "text-[clamp(1.5rem,min(5vw,9svh),2.5rem)] font-extrabold leading-[1.12] tracking-tight text-balance hyphens-none" // Escena 3 (altura limitada), sin cortar palabras
export const LEAD = "text-[clamp(1rem,2.2vw,1.25rem)] leading-relaxed text-balance hyphens-auto break-words"
/** H1 del hero (Escena 1) — escala fija mobile-first del ajuste 01. */
export const H1_HERO =
  "text-3xl sm:text-5xl font-extrabold leading-tight tracking-tight text-balance hyphens-auto break-words"
/** H2 de la Escena 4 — escala fija mobile-first del ajuste 01 (la alineación va en la escena). */
export const H2_CUMPLIMIENTO =
  "text-2xl sm:text-4xl font-extrabold leading-[1.12] tracking-tight text-balance hyphens-auto break-words"
export const CONTENEDOR = "mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-10"
export const SECCION = "relative w-full min-h-[100svh] py-16 md:py-24" // escenas 1,2,4,5,6

/**
 * Offsets del sitio cuando la barra promocional (h-12 = 48px) va fija arriba
 * del header (56px base / 64px desde sm). Sin promo quedan los offsets
 * históricos. Las clases se escriben literales para que Tailwind las genere.
 */
const PROMO_BAR = PROMO_PRIMER_MES.activa

/** Top de las barras de progreso fijas: justo debajo de la barra + header. */
export const CHROME_TOP = PROMO_BAR
  ? "top-[105px] sm:top-[113px]"
  : "top-14 sm:top-16"

/** Padding superior de páginas con header fijo (pricing). */
export const CHROME_PT = PROMO_BAR
  ? "pt-[105px] sm:pt-[113px]"
  : "pt-14 sm:pt-16"

/** Scroll margin de las anclas (#rutas, #calculadora, #promo-primer-mes). */
export const SCROLL_MT_CHROME = PROMO_BAR
  ? "scroll-mt-[105px] sm:scroll-mt-[113px]"
  : "scroll-mt-14 sm:scroll-mt-16"

/** Escena 1 (hero): arranca el contenido bajo la barra + header. */
export const SECCION_HERO = PROMO_BAR
  ? "relative w-full min-h-[100svh] pb-16 pt-28 md:pb-24 md:pt-32"
  : "relative w-full min-h-[100svh] py-16 md:py-24"

/** Altura mínima del contenido interno del hero (mantiene el alto de 100svh en móvil). */
export const HERO_INNER_MIN_H = PROMO_BAR
  ? "min-h-[calc(100svh-11rem)]"
  : "min-h-[calc(100svh-8rem)]"

/** Escena 3 (pineada a top top): deja libre la barra + header. */
export const PINNED_PT = PROMO_BAR ? "pt-[105px] sm:pt-[113px]" : "pt-14 md:pt-16"

/**
 * En móvil con poca altura (p. ej. 360x640) el texto de apoyo de la escena 3
 * no cabe con la barra promocional: se oculta SOLO el párrafo descriptivo del
 * paso activo (los pasos rotulados y el celular siguen visibles).
 */
export const PINNED_STEP_TEXTS = PROMO_BAR
  ? "[@media(max-height:730px)]:hidden"
  : ""

/** Cierres a pantalla completa (última sección): deja libre la barra + header. */
export const CIERRE_PT = PROMO_BAR ? "pt-[105px] sm:pt-[113px]" : "pt-16"
