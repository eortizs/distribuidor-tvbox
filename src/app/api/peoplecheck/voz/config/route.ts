import { NextResponse, connection, type NextRequest } from "next/server"

import { esFlagVozActiva } from "@/lib/peoplecheck-voz"
import { resolveTenantHost } from "@/server/tenant/hosts"

/*
 * GET /api/peoplecheck/voz/config — configuración pública del micrófono de
 * Celeste en peoplecheck.app. Solo se sirve en el host de peoplecheck.app
 * (el matcher del proxy excluye /api, así que el host se comprueba aquí).
 * No expone el token del piloto ni ninguna clave: únicamente si la voz está
 * encendida y si el cliente necesita presentar token.
 */
function hostDePeticion(request: Request): string {
  const raw =
    request.headers.get("x-forwarded-host")?.split(",")[0] ??
    request.headers.get("host") ??
    ""
  return raw.split(":")[0]?.trim().toLowerCase() ?? ""
}

export async function GET(request: NextRequest) {
  await connection()

  if (resolveTenantHost(hostDePeticion(request)).kind !== "peoplecheck") {
    return new NextResponse("Not Found", {
      status: 404,
      headers: { "Cache-Control": "no-store" },
    })
  }

  const enabled = esFlagVozActiva(process.env.PEOPLECHECK_VOICE_ENABLED)
  const requiereToken =
    (process.env.PEOPLECHECK_VOICE_PILOT_TOKEN ?? "").trim().length > 0

  return NextResponse.json(
    { enabled, requiereToken },
    { headers: { "Cache-Control": "no-store" } }
  )
}
