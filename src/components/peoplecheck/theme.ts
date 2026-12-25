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
