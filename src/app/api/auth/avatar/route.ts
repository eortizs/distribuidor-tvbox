import { createHash } from "node:crypto"

import { requireApiUser, unauthorizedResponse } from "@/server/auth/api"

/**
 * GET /api/auth/avatar → la foto de Google del PROPIO usuario, servida desde
 * el origen del panel. El cliente (Base UI Avatar.Image) sondea la imagen
 * con `new Image()` DESPUÉS de hidratar y solo muestra la foto si ese
 * pedido al CDN de Google (`lh3.googleusercontent.com`) tiene éxito en el
 * dispositivo: bloqueadores/DNS que la filtran o un fallo puntual dejan las
 * iniciales para siempre aunque el resto del panel funcione. Sirviéndola por
 * nuestra propia ruta la foto no depende de que el cliente alcance Google.
 *
 * Sin parámetros: SOLO la foto de la sesión (jamás un id/URL ajeno, sin
 * oráculo). El upstream está en lista blanca (subdominios de
 * googleusercontent.com/ggpht.com, https) y la respuesta se cachea en
 * memoria (12 h) y en el navegador (1 h); la URL cambia en cada inicio de
 * sesión si Google la renovó, así que la clave incluye su hash. Si el
 * upstream falla se redirige a la URL directa (comportamiento previo).
 */

const UPSTREAM_TIMEOUT_MS = 10_000
const MAX_BYTES = 1_000_000
const CACHE_TTL_MS = 12 * 60 * 60 * 1000
const CACHE_MAX_ENTRIES = 500

interface CachedAvatar {
  data: Buffer
  contentType: string
  fetchedAt: number
}

const cache = new Map<string, CachedAvatar>()

/** Subdominios de imagen de perfil de Google; https obligatorio. */
function esUrlDeAvatarGoogle(url: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol !== "https:") return false
  const host = parsed.hostname.toLowerCase()
  return (
    host === "googleusercontent.com" ||
    host.endsWith(".googleusercontent.com") ||
    host === "ggpht.com" ||
    host.endsWith(".ggpht.com")
  )
}

function cacheGet(key: string): CachedAvatar | null {
  const hit = cache.get(key)
  if (!hit) return null
  if (Date.now() - hit.fetchedAt > CACHE_TTL_MS) {
    cache.delete(key)
    return null
  }
  return hit
}

function cacheSet(key: string, value: CachedAvatar): void {
  cache.set(key, value)
  while (cache.size > CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    cache.delete(oldest)
  }
}

export async function GET() {
  const user = await requireApiUser("core")
  if (!user) return unauthorizedResponse()

  const picture = user.googlePicture
  // El RSC ya decidió renderizar el avatar solo con foto presente: llegar
  // aquí sin URL es una carrera tras cambiar de cuenta → 404 sin oráculo.
  if (!picture || !esUrlDeAvatarGoogle(picture)) {
    return new Response("Not Found", {
      status: 404,
      headers: { "Cache-Control": "private, no-store" },
    })
  }

  const key = `${user.id}:${createHash("sha256").update(picture).digest("hex").slice(0, 16)}`
  const hit = cacheGet(key)
  if (hit) {
    return new Response(new Uint8Array(hit.data), {
      headers: {
        "Content-Type": hit.contentType,
        "Cache-Control": "private, max-age=3600",
      },
    })
  }

  let upstream: Response
  try {
    upstream = await fetch(picture, {
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      // La ruta es el origen de la foto para el cliente: el referrer no
      // aporta y Google no la exige.
      headers: { "User-Agent": "SPEILink-Avatar/1.0" },
    })
  } catch (error) {
    console.warn(
      JSON.stringify({
        ts: new Date().toISOString(),
        event: "avatar.upstream_error",
        detail: error instanceof Error ? error.message : String(error),
      })
    )
    return Response.redirect(picture, 302)
  }

  if (!upstream.ok) {
    return Response.redirect(picture, 302)
  }
  const contentType = upstream.headers.get("content-type") ?? ""
  if (!contentType.startsWith("image/")) {
    return Response.redirect(picture, 302)
  }
  const buffer = Buffer.from(await upstream.arrayBuffer())
  if (buffer.length === 0 || buffer.length > MAX_BYTES) {
    return Response.redirect(picture, 302)
  }

  cacheSet(key, { data: buffer, contentType, fetchedAt: Date.now() })
  return new Response(new Uint8Array(buffer), {
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "private, max-age=3600",
    },
  })
}
