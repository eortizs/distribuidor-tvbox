/*
 * Vista previa (Open Graph) del QR de afiliación de un negocio
 * (`<slug>.recompensas.club`): cuando el cliente comparte el enlace por
 * WhatsApp, el rastreador arma la tarjeta de People Rewards con el nombre
 * del negocio. Mismo patrón que la tarjeta de los links de pago
 * (src/lib/links-pago-og.ts): etiquetas OG para el rastreador y, debajo,
 * la misma explicación en pantalla con el botón para continuar — sin
 * scripts (un rastreador que ejecutara JS seguiría el redirect).
 *
 * Módulo PURO: lo usa el shortener (`/recompensas/[slug]`) y lo prueban
 * los scripts de Node sin build.
 */

/** Nombre del sitio en la tarjeta (og:site_name). */
export const AFILIACION_OG_SITE_NAME = "People Rewards"

export const AFILIACION_OG_IMAGE_ALT =
  "People Rewards — Programa de recompensas por WhatsApp"

/** Título de la tarjeta: el programa del negocio. */
export function afiliacionOgTitle(negocio: string): string {
  const nombre = negocio.trim() || "tu negocio"
  return `Programa de recompensas de ${nombre}`
}

/** Explicación breve de cómo se afilia (lo que lee el cliente en la tarjeta). */
export const AFILIACION_OG_DESCRIPTION =
  "Escanea el QR, escríbenos por WhatsApp y queda afiliado al programa de recompensas: acumula puntos con cada compra y canjéalos en el mostrador."

/** Escapa los valores dinámicos que se inyectan en el HTML. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

export interface AfiliacionOgInput {
  /** Nombre del negocio (tenant); va en el título y el encabezado. */
  negocio: string
  /** URL canónica del QR (https://<slug>.recompensas.club). */
  canonicalUrl: string
  /** URL ABSOLUTA de la imagen de la tarjeta (people-rewards.com). */
  imageUrl: string
  /** Destino del botón: el chat de WhatsApp con la solicitud prellenada. */
  waUrl: string
}

export function buildAfiliacionOgHtml(input: AfiliacionOgInput): string {
  const title = escapeHtml(afiliacionOgTitle(input.negocio))
  const description = escapeHtml(AFILIACION_OG_DESCRIPTION)
  const canonicalUrl = escapeHtml(input.canonicalUrl)
  const imageUrl = escapeHtml(input.imageUrl)
  const waUrl = escapeHtml(input.waUrl)
  const negocio = escapeHtml(input.negocio.trim() || "el negocio")

  return `<!doctype html>
<html lang="es-MX">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex" />
    <title>${title}</title>
    <link rel="canonical" href="${canonicalUrl}" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="${AFILIACION_OG_SITE_NAME}" />
    <meta property="og:locale" content="es_MX" />
    <meta property="og:title" content="${title}" />
    <meta property="og:description" content="${description}" />
    <meta property="og:url" content="${canonicalUrl}" />
    <meta property="og:image" content="${imageUrl}" />
    <meta property="og:image:type" content="image/png" />
    <meta property="og:image:width" content="480" />
    <meta property="og:image:height" content="480" />
    <meta property="og:image:alt" content="${escapeHtml(AFILIACION_OG_IMAGE_ALT)}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${title}" />
    <meta name="twitter:description" content="${description}" />
    <meta name="twitter:image" content="${imageUrl}" />
    <style>
      :root { color-scheme: light; }
      body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #f2f9fd; color: #25313a; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
      .card { background: #ffffff; border: 1px solid #dceef8; border-radius: 16px; box-shadow: 0 10px 30px rgba(20, 97, 143, .10); padding: 28px 24px; max-width: 22rem; text-align: center; margin: 16px; }
      .marca { width: 150px; height: auto; }
      h1 { font-size: 1.15rem; line-height: 1.35; margin: 16px 0 20px; }
      ol { text-align: left; margin: 0 0 24px; padding-left: 20px; color: #4b4b4b; font-size: .95rem; line-height: 1.6; }
      ol li { margin-bottom: 8px; }
      .cta { display: block; background: #3d3d3d; color: #ffffff; text-decoration: none; font-weight: 600; border-radius: 999px; padding: 13px 16px; }
      .pie { color: #5a6b75; font-size: .75rem; margin: 16px 0 0; }
    </style>
  </head>
  <body>
    <main class="card">
      <img class="marca" src="${imageUrl}" width="150" height="150" alt="${escapeHtml(AFILIACION_OG_IMAGE_ALT)}" />
      <h1>${escapeHtml(input.negocio.trim() ? `Programa de recompensas de ${negocio}` : "Programa de recompensas")}</h1>
      <ol>
        <li>Escanea el QR con la cámara de tu celular.</li>
        <li>Se abre WhatsApp con tu solicitud lista para enviar.</li>
        <li>Acumula puntos con cada compra y canjéalos en el mostrador.</li>
      </ol>
      <a class="cta" href="${waUrl}">Unirme por WhatsApp</a>
      <p class="pie">People Rewards · con tecnología de SPEILink</p>
    </main>
  </body>
</html>`
}
