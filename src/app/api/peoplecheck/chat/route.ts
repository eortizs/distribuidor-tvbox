import { NextResponse, connection, type NextRequest } from "next/server"

import { atenderConsultaPeopleCheck } from "@/server/peoplecheck/chat"
import { errorResponse, readJsonBody } from "@/server/http"
import { resolveTenantHost } from "@/server/tenant/hosts"

/*
 * POST /api/peoplecheck/chat — asistente público del sitio PeopleCheck.
 *
 * Solo se sirve en el host de peoplecheck.app (el matcher del proxy excluye
 * /api, así que la comprobación de host va aquí). Sin sesión ni BD: el
 * servicio arma el conocimiento vigente desde los módulos del sitio y lo valida
 * contra la información oficial. Tope de ritmo en memoria por IP real.
 */

const RATE_WINDOW_MS = 60_000
const RATE_MAX = 12
const BUCKET_MAX = 5000
const buckets = new Map<string, { count: number; resetAt: number }>()

function ipReal(request: Request): string {
  const cf = request.headers.get("cf-connecting-ip")?.trim()
  if (cf) return cf
  const forwarded = request.headers.get("x-forwarded-for")
  if (forwarded) {
    const entries = forwarded
      .split(",")
      .map((value) => value.trim())
      .filter((value) => value.length > 0)
    const last = entries[entries.length - 1]
    if (last) return last
  }
  return request.headers.get("x-real-ip")?.trim() || "unknown"
}

function demasiadasPeticiones(ip: string): boolean {
  const now = Date.now()
  if (buckets.size > BUCKET_MAX) {
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(key)
    }
  }
  const bucket = buckets.get(ip)
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS })
    return false
  }
  bucket.count += 1
  return bucket.count > RATE_MAX
}

function hostDePeticion(request: Request): string {
  const raw =
    request.headers.get("x-forwarded-host")?.split(",")[0] ??
    request.headers.get("host") ??
    ""
  return raw.split(":")[0]?.trim().toLowerCase() ?? ""
}

export async function POST(request: NextRequest) {
  await connection()

  if (resolveTenantHost(hostDePeticion(request)).kind !== "peoplecheck") {
    return new NextResponse("Not Found", {
      status: 404,
      headers: { "Cache-Control": "no-store" },
    })
  }

  if (demasiadasPeticiones(ipReal(request))) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "demasiadas_preguntas",
          message:
            "Hiciste muchas preguntas seguidas. Espera un minuto e inténtalo de nuevo.",
        },
      },
      {
        status: 429,
        headers: { "Cache-Control": "no-store", "Retry-After": "60" },
      }
    )
  }

  try {
    const parsed = await readJsonBody(request, 64 * 1024)
    if (!parsed.ok) return parsed.response
    const resultado = await atenderConsultaPeopleCheck(
      parsed.body,
      request.signal
    )
    return NextResponse.json(
      { ok: true, data: resultado },
      { headers: { "Cache-Control": "no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
