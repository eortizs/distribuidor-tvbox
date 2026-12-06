/**
 * Datos del sitio de marketing de People Rewards (people-rewards.com):
 * número de ventas de WhatsApp, precio y el enlace del CTA único. El sitio
 * es ESTÁTICO (prerenderizado en el build): el número se HORNEA aquí —
 * cambiarlo exige `npm run build` + `pm2 reload distribuidor-tvbox`, no
 * basta con editar el `.env`.
 *
 * Sin imports de runtime: lo consumen las páginas prerenderizadas.
 */

/** Número de ventas (solo dígitos con código de país). Vacío = sin CTA vivo. */
export function salesWhatsappNumber(): string {
  return (process.env.PEOPLE_REWARDS_SALES_WHATSAPP || "").replace(/\D/g, "")
}

/** Texto prellenado del CTA único del sitio (verbatim del plan). */
export const SALES_WA_TEXT =
  "Hola, vi people-rewards.com y quiero información del programa de recompensas para mi negocio."

/** Enlace `wa.me` del CTA único; null = sin número configurado (CTA apagado). */
export function salesWaUrl(): string | null {
  const number = salesWhatsappNumber()
  if (!number) return null
  return `https://wa.me/${number}?text=${encodeURIComponent(SALES_WA_TEXT)}`
}

/** Microtexto bajo el CTA (verbatim del plan). */
export const MICROTEXTO_CTA =
  "$299 MXN al mes + IVA · Todo incluido · Sin comisiones de nuestra parte"

/** Microtexto del cierre (verbatim del plan). */
export const MICROTEXTO_CIERRE =
  "Sin contratos forzosos · Todo incluido · $299 MXN al mes + IVA"
