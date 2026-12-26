import { isOwnerRole, homePathForUser } from "@/server/auth/types"
import { NextResponse, type NextRequest } from "next/server"

import { findSessionUser } from "@/server/auth/session-lookup"
import { systemPool } from "@/server/db"
import { shortLinkHost } from "@/server/site-url"
import {
  cobradorQrShortPath,
  isCobradorQrPath,
  isPaymentLinkCode,
  parseCobradorQrPath,
} from "@/lib/links-pago"
import { handleAffiliateShortRequest } from "@/server/afiliados/proxy"
import { PAIRING_LINK_PATH_PREFIX, parsePairingLinkPath } from "@/lib/whatsapp-pairing-link"
import { isPeoplecheckPublicPath } from "@/lib/peoplecheck-site"
import { BLOG_POSTS } from "@/data/blog-posts"
import {
  modulesForKind,
  routeModuleForPath,
  tenantAllows,
  type TenantModule,
} from "@/lib/tenant-modules"
import { findTenantBySlug } from "@/server/tenant/context"
import {
  isValidTenantSlug,
  resolveTenantHost,
  type TenantHost,
} from "@/server/tenant/hosts"

const SESSION_COOKIE = "reseller_session"
const PUBLIC_PATHS = new Set(["/login", "/register", "/onboarding/continuar"])
/**
 * Páginas sin gate de sesión: las públicas fijas y el enlace del QR de
 * vinculación de WhatsApp (`/vincular-whatsapp/<token>`; la página re-valida
 * el token y el host del tenant). Con sesión NO redirigen al inicio: el
 * dueño puede abrir su propio enlace en el mismo navegador.
 */
function isPublicPage(pathname: string): boolean {
  return (
    PUBLIC_PATHS.has(pathname) ||
    parsePairingLinkPath(pathname) !== null
  )
}
/**
 * Rutas públicas del APEX (spei.link, §4.1): registro, legal y acceso se
 * reescriben a /short/<ruta> ANTES de validar el código de link y sin gate
 * de sesión (el visitante del registro no tiene cuenta).
 */
const SHORT_HOST_PUBLIC_PATHS = new Set(["/registro", "/privacidad", "/terminos", "/acceder"])
const RATE_LIMIT_WINDOW_MS = 60_000
const RATE_LIMIT_MAX_POSTS = 10
const rateBuckets = new Map<string, { count: number; resetAt: number }>()

function clientIp(request: NextRequest): string {
  return (
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    request.headers.get("x-real-ip") ??
    "unknown"
  )
}

function isRateLimited(request: NextRequest): boolean {
  if (request.method !== "POST") return false
  const { pathname } = request.nextUrl
  if (pathname !== "/login" && pathname !== "/register" && pathname !== "/registro") return false

  const now = Date.now()
  if (rateBuckets.size > 1000) {
    for (const [key, bucket] of rateBuckets) {
      if (bucket.resetAt <= now) rateBuckets.delete(key)
    }
  }

  const key = `${pathname}:${clientIp(request)}`
  const bucket = rateBuckets.get(key)
  if (!bucket || bucket.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS })
    return false
  }
  bucket.count += 1
  return bucket.count > RATE_LIMIT_MAX_POSTS
}

async function getSession(token: string) {
  try {
    return await findSessionUser(systemPool, token)
  } catch {
    return null
  }
}

function requestHost(request: NextRequest): string {
  const raw =
    request.headers.get("x-forwarded-host")?.split(",")[0] ??
    request.headers.get("host") ??
    ""
  return raw.split(":")[0]?.trim().toLowerCase() ?? ""
}

function neutral404(): NextResponse {
  return new NextResponse("Not Found", { status: 404 })
}

/**
 * Bloqueo de páginas por módulo del tenant (§4.5): en un host de negocio,
 * todo lo que no es núcleo redirige al inicio (la API responde 403 por su
 * cuenta; esto es la capa de páginas). El legado permite los tres módulos.
 */
function pageAllowedForHost(
  resolved: TenantHost,
  pathname: string
): boolean {
  const requiredModule: TenantModule = routeModuleForPath(pathname)
  if (resolved.kind === "platform") {
    // La consola de plataforma (fase 2) define sus propias páginas.
    return true
  }
  return tenantAllows(modulesForKind("business"), requiredModule)
}

export async function proxy(request: NextRequest) {
  const host = requestHost(request)

  // El WebSocket de voz de PeopleCheck (/voz) solo existe en peoplecheck.app,
  // donde Caddy lo rutea directo al relay (puerto 3012). En cualquier otro
  // host del panel (legado, plataforma o negocio) es 404 neutro y nunca cae
  // al gate de sesión (nada de 307 a /login).
  if (
    request.nextUrl.pathname === "/voz" ||
    request.nextUrl.pathname.startsWith("/voz/")
  ) {
    return neutral404()
  }

  // Dominio corto de links de pago (spei.link): reescritura interna al
  // handler /short ANTES del gate de sesión — el pagador externo no tiene
  // cuenta y jamás debe ver /login. La forma del código se valida AQUÍ con
  // el mismo validador del módulo (fuente única): basura o segmentos
  // malformados (% truncado, %2F, multi-segmento) responden 404 en el proxy
  // porque el decodificado de params de Next lanzaría URIError → 500 antes
  // de llegar al handler.
  if (host === shortLinkHost()) {
    const url = request.nextUrl.clone()
    const trimmed =
      url.pathname.length > 1 && url.pathname.endsWith("/")
        ? url.pathname.slice(0, -1)
        : url.pathname
    const segment = trimmed.slice(1)

    // Rutas públicas del apex (registro/legal/acceso): sin gate de sesión y
    // antes de la validación de código de link.
    if (SHORT_HOST_PUBLIC_PATHS.has(trimmed)) {
      url.pathname = `/short${trimmed}`
      return NextResponse.rewrite(url)
    }

    // Afiliados (plan speilink-afiliados §6.4): raíz con cookie de
    // atribución, /afiliado y /afiliado/CÓDIGO — ANTES de la validación de
    // código de link (ese espacio `spei.link/<4>` es de links de pago).
    // El módulo devuelve null cuando la petición no es de afiliados.
    const affiliateResponse = await handleAffiliateShortRequest(request)
    if (affiliateResponse) return affiliateResponse

    // QR FIJO de cobro (spei.link/cobro/<CÓDIGO>): espacio propio dentro del
    // dominio corto, ANTES de la validación de código de link (ese espacio
    // `spei.link/<4>` es de links de pago). La forma se valida aquí con la
    // fuente única del módulo por el mismo motivo que los links: un segmento
    // malformado respondería 404 en el proxy y no URIError → 500 en el
    // handler. Rutas públicas del apex primero (son páginas, no códigos).
    const cobro = parseCobradorQrPath(trimmed)
    if (cobro) {
      url.pathname = `/short${cobradorQrShortPath(cobro)}`
      return NextResponse.rewrite(url)
    }

    // Bajo /cobro sin código válido: mismo 404 que un código de link inválido.
    if (
      isCobradorQrPath(trimmed) ||
      (segment.length > 0 && !isPaymentLinkCode(segment.toUpperCase()))
    ) {
      return new NextResponse("Link no encontrado", {
        status: 404,
        headers: {
          "content-type": "text/plain; charset=utf-8",
          "cache-control": "no-store",
          "x-robots-tag": "noindex",
        },
      })
    }
    url.pathname = `/short${trimmed === "/" ? "" : trimmed}`
    return NextResponse.rewrite(url)
  }

  const resolvedHost = resolveTenantHost(host)

  // Sitio de marketing de People Rewards (people-rewards.com): reescritura
  // interna a /people-rewards ANTES del gate de sesión — el visitante es
  // público y jamás debe ver /login. SOLO existen tres rutas (`/`,
  // `/privacidad`, `/terminos`): cualquier otra devuelve 404 neutro, el
  // panel nunca se sirve en este dominio.
  if (resolvedHost.kind === "marketing") {
    const { pathname } = request.nextUrl
    if (pathname === "/" || pathname === "/privacidad" || pathname === "/terminos") {
      const url = request.nextUrl.clone()
      url.pathname = `/people-rewards${pathname === "/" ? "" : pathname}`
      return NextResponse.rewrite(url)
    }
    return neutral404()
  }

  // Sitio de ventas de People Express (people-express.com): reescritura
  // interna a /people-express ANTES del gate de sesión — el visitante es
  // público y jamás debe ver /login. SOLO existe la raíz (`/`): cualquier
  // otra ruta devuelve 404 neutro, el panel nunca se sirve en este dominio.
  if (resolvedHost.kind === "express") {
    const { pathname } = request.nextUrl
    if (pathname === "/") {
      const url = request.nextUrl.clone()
      url.pathname = "/people-express"
      return NextResponse.rewrite(url)
    }
    return neutral404()
  }

  // Sitio de PeopleCheck (peoplecheck.app): reescritura interna a /peoplecheck ANTES

  // del gate de sesión. SOLO `/` (portada bifurcador), `/lite` (experiencia

  // Lite), `/pro`, `/pricing` (tabla oficial de precios),

  // `/blog` (índice), `/blog/<slug>` (artículo, forma ya validada por

  // isPeoplecheckPublicPath): cualquier otra ruta devuelve

  // 404 neutro; el panel nunca se sirve en este dominio.
  if (resolvedHost.kind === "peoplecheck") {
    const { pathname } = request.nextUrl
    if (!isPeoplecheckPublicPath(pathname)) return neutral404()
    const url = request.nextUrl.clone()
    const trimmed =
      pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname
    if (trimmed === "/") {
      url.pathname = "/peoplecheck"
      return NextResponse.rewrite(url)
    }
    if (trimmed === "/pro") {
      url.pathname = "/peoplecheck/pro"
      return NextResponse.rewrite(url)
    }
    if (trimmed === "/lite") {
      url.pathname = "/peoplecheck/lite"
      return NextResponse.rewrite(url)
    }
    if (trimmed === "/pricing") {
      url.pathname = "/peoplecheck/pricing"
      return NextResponse.rewrite(url)
    }
    // `/blog` (índice) y `/blog/<slug>` (artículo): el slug es kebab-case ASCII
    // (validado arriba) y, además, DEBE existir en BLOG_POSTS — un slug
    // desconocido recibe 404 neutro REAL aquí (con cacheComponents el
    // notFound() de la página sería un 404 suave con estado 200). El 404 no
    // consume BD y no revela si el problema es la forma o la existencia.
    if (trimmed === "/blog") {
      url.pathname = "/peoplecheck/blog"
      return NextResponse.rewrite(url)
    }
    const slugBlog = trimmed.slice("/blog/".length)
    if (!BLOG_POSTS.some((post) => post.slug === slugBlog)) return neutral404()
    url.pathname = `/peoplecheck${trimmed}`
    return NextResponse.rewrite(url)
  }

  // QR de afiliación (recompensas.club): el apex sirve la página mínima
  // (`/` → redirect a people-rewards.com, `/privacidad` → aviso del
  // programa) y `<slug>.recompensas.club` reescribe a `/recompensas/<slug>`
  // (el shortener de afiliación del negocio). La forma del slug ya la
  // validó resolveTenantHost (fuente única); re-verificarla aquí es defensa
  // en profundidad por el mismo motivo que los links: un segmento
  // malformado lanzaría URIError → 500 en el handler. Rutas extra o
  // basura ⇒ 404 neutro.
  if (resolvedHost.kind === "rewards" || resolvedHost.kind === "rewards-tenant") {
    const { pathname } = request.nextUrl
    if (resolvedHost.kind === "rewards") {
      if (pathname === "/" || pathname === "/privacidad") {
        const url = request.nextUrl.clone()
        url.pathname = `/recompensas${pathname === "/" ? "" : pathname}`
        return NextResponse.rewrite(url)
      }
      return neutral404()
    }
    const slug = resolvedHost.slug
    if (pathname === "/" && isValidTenantSlug(slug)) {
      const url = request.nextUrl.clone()
      url.pathname = `/recompensas/${slug}`
      return NextResponse.rewrite(url)
    }
    return neutral404()
  }

  // Fail-closed: host desconocido (o slug inexistente/reservado) en
  // producción ⇒ 404 neutro; jamás sirve el panel en un host ajeno.
  if (resolvedHost.kind === "unknown") {
    return neutral404()
  }

  const token = request.cookies.get(SESSION_COOKIE)?.value
  const lookedUp = token ? await getSession(token) : null

  // Host ↔ sesión (§4.2): la cookie de A en el host de B NO vale ⇒ la
  // petición se trata como anónima del host actual. Un tenant suspendido
  // también pierde su sesión (la lookup ya trae el estado).
  let session = lookedUp
  if (session) {
    if (session.tenantStatus === "suspended") {
      session = null
    } else {
      const { validateSessionHost } = await import("@/server/tenant/identity")
      if (!validateSessionHost(session.tenantId, host)) {
        session = null
      }
    }
  }

  const { pathname } = request.nextUrl

  // La pantalla de clientes vivía en /entities; los enlaces antiguos siguen.
  if (pathname === "/entities") {
    const url = request.nextUrl.clone()
    url.pathname = "/clientes"
    return NextResponse.redirect(url)
  }

  // El hub Herramientas pasó a /modulos; los enlaces antiguos siguen.
  if (pathname === "/herramientas" || pathname.startsWith("/herramientas/")) {
    const url = request.nextUrl.clone()
    url.pathname = pathname.replace(/^\/herramientas/, "/modulos")
    return NextResponse.redirect(url)
  }

  // Enlace PÚBLICO del QR de vinculación de WhatsApp: la forma EXACTA del
  // token se valida aquí, antes de que Next decodifique el param (un
  // segmento malformado como `/%` lanzaría URIError → 500 en la página).
  if (pathname.startsWith(PAIRING_LINK_PATH_PREFIX) && !parsePairingLinkPath(pathname)) {
    return neutral404()
  }

  if (isRateLimited(request)) {
    return new NextResponse("Too Many Requests", { status: 429 })
  }

  // El registro local SOLO existe en el host legado (§4.5).
  if (pathname === "/register" && resolvedHost.kind !== "legacy") {
    return neutral404()
  }

  // Host de tenant de negocio: el slug debe existir y estar activo; en
  // usuarios SIN sesión el login está permitido (contexto = tenant del host).
  if (resolvedHost.kind === "tenant") {
    const tenant = await findTenantBySlug(resolvedHost.slug)
    if (!tenant || tenant.status !== "active") {
      return neutral404()
    }
    if (!isPublicPage(pathname) && !pageAllowedForHost(resolvedHost, pathname)) {
      const url = request.nextUrl.clone()
      url.pathname = "/clientes"
      return NextResponse.redirect(url)
    }
  }

  if (!session && !isPublicPage(pathname)) {
    const url = request.nextUrl.clone()
    url.pathname = "/login"
    return NextResponse.redirect(url)
  }

  if (session && PUBLIC_PATHS.has(pathname)) {
    // Destino por perfil (reestructura de bloques 2026-11-24): plataforma y
    // afiliado → /inicio del host de plataforma, negocios → /clientes.
    const url = request.nextUrl.clone()
    url.pathname = homePathForUser(session)
    return NextResponse.redirect(url)
  }

  if (session && !isOwnerRole(session.role) && pathname.startsWith("/users")) {
    const url = request.nextUrl.clone()
    url.pathname = "/clientes"
    return NextResponse.redirect(url)
  }

  return NextResponse.next()
}

export const config = {
  matcher: [
    // Los medios estáticos de `public/` quedan FUERA del gate (igual que las
    // imágenes): el video explicativo del sitio de marketing se sirve en
    // people-rewards.com, donde el proxy solo reescribe `/`, `/privacidad` y
    // `/terminos` y responde 404 neutro a cualquier otra ruta.
    "/((?!api|eve/|\\.well-known|_next/static|_next/image|favicon.ico|manifest.webmanifest|sw\\.js|.*\\.(?:svg|png|jpg|jpeg|webp|ico|woff2?|mp4)$).*)",
  ],
}
