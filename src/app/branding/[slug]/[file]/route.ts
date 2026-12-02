import { readFile } from "node:fs/promises"
import path from "node:path"

import { NextResponse, connection } from "next/server"

import { isBrandingFile } from "@/lib/branding"
import { createMissLimiter, shortLinkIp } from "@/server/links-pago/short-link-guard"
import { TENANT_SLUG_RE } from "@/server/tenant/hosts"
import { findTenantBySlug } from "@/server/tenant/context"

/*
 * Assets públicos de branding por tenant (`/branding/<slug>/<archivo>.png`,
 * 2026-12-02): los consume el manifest PWA, el splash, la cabecera y el
 * login de ese host — TODO público, sin sesión. El matcher del proxy excluye
 * `*.png` del gate, así que esta ruta es pública por construcción; la
 * defensa es el whitelist estricto del archivo, el estado del tenant y el
 * MISMO anti-abuso de las demás rutas públicas del repo: la forma del slug
 * se valida ANTES de tocar BD y los fallos reales (tenant inexistente,
 * suspendido o sin sello; archivo faltante) se limitan a 30/min por IP real
 * — un atacante con slugs únicos evadiría la caché de 30 s y cargaría
 * systemPool (el pool que atiende la autenticación de todo el panel). Los
 * aciertos NO consumen cupo: una página que carga sus 3-4 assets jamás se
 * limita. `?v=<epoch>` es el cache-busting: al reemplazar el logo la URL
 * cambia.
 */

const MISS_LIMIT = 30
const MISS_WINDOW_MS = 60_000
/** Tope duro del mapa: jamás crece sin límite aunque roten las IPs. */
const MISS_BUCKET_MAX = 5000

const missLimiter = createMissLimiter({
  limit: MISS_LIMIT,
  windowMs: MISS_WINDOW_MS,
  maxKeys: MISS_BUCKET_MAX,
})

export async function GET(
  request: Request,
  { params }: { params: Promise<{ slug: string; file: string }> }
) {
  await connection()
  const { slug, file } = await params
  // Forma antes de BD (y sin consumir cupo: no explora el espacio de slugs).
  if (!isBrandingFile(file) || !TENANT_SLUG_RE.test(slug)) {
    return neutral404()
  }
  const ip = shortLinkIp(request)
  if (missLimiter.limited(ip)) {
    return tooManyRequests()
  }
  const tenant = await findTenantBySlug(slug)
  if (!tenant || tenant.status !== "active" || !tenant.brandingLogoAt) {
    return miss(ip)
  }
  const filePath = path.join("storage", "branding", tenant.id, file)
  let data: Buffer
  try {
    data = await readFile(filePath)
  } catch {
    return miss(ip)
  }
  return new NextResponse(new Uint8Array(data), {
    status: 200,
    headers: {
      "Content-Type": "image/png",
      "Content-Length": String(data.length),
      "Cache-Control": "public, max-age=3600",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
      "X-Robots-Tag": "noindex",
    },
  })
}

/** Registra UN fallo de enumeración y responde 404 (o 429 si agotó cupo). */
function miss(ip: string): NextResponse {
  if (missLimiter.register(ip)) {
    return tooManyRequests()
  }
  return neutral404()
}

function tooManyRequests(): NextResponse {
  return new NextResponse("Too Many Requests", {
    status: 429,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    },
  })
}

function neutral404(): NextResponse {
  return new NextResponse("Not Found", {
    status: 404,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    },
  })
}
