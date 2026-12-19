/**
 * Datos del sitio de ventas de People Express (people-express.com): número
 * de ventas y de demo de WhatsApp, precio y los enlaces de los CTAs. El
 * sitio es ESTÁTICO (prerenderizado en el build): los números se HORNEAN
 * aquí — cambiarlos exige `npm run build` + `pm2 reload
 * distribuidor-tvbox`, no basta con editar el `.env`.
 *
 * Sin imports de runtime: lo consumen las páginas prerenderizadas.
 */

/** Número de ventas (solo dígitos con código de país). Vacío = sin CTA vivo. */
export function salesWhatsappNumber(): string {
  return (process.env.PEOPLE_EXPRESS_SALES_WHATSAPP || "").replace(/\D/g, "")
}

/** Número de la demo; cae al de ventas cuando no hay uno propio. */
export function demoWhatsappNumber(): string {
  return (
    process.env.PEOPLE_EXPRESS_DEMO_WHATSAPP || salesWhatsappNumber()
  ).replace(/\D/g, "")
}

/** Texto prellenado del CTA de ventas (activo la cuenta desde el sitio). */
export const SALES_WA_TEXT =
  "Hola, vi people-express.com y quiero activar pedidos por WhatsApp en mi negocio."

/** Texto prellenado del CTA de la demo (probar el menú por WhatsApp). */
export const DEMO_WA_TEXT =
  "Hola, quiero probar la demo de People Express para ver cómo llega un pedido por WhatsApp."

/** Enlace `wa.me` del CTA de ventas; null = sin número configurado (apagado). */
export function salesWaUrl(): string | null {
  const number = salesWhatsappNumber()
  if (!number) return null
  return `https://wa.me/${number}?text=${encodeURIComponent(SALES_WA_TEXT)}`
}

/** Enlace `wa.me` del CTA de la demo; null = sin número (apagado). */
export function demoWaUrl(): string | null {
  const number = demoWhatsappNumber()
  if (!number) return null
  return `https://wa.me/${number}?text=${encodeURIComponent(DEMO_WA_TEXT)}`
}

/** Precio de la mensualidad (MXN). */
export const PRECIO_MXN = 249
