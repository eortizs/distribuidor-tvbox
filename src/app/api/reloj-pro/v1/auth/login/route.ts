import { connection } from "next/server"

import { errorResponse, readJsonBody } from "@/server/http"
import { AppError } from "@/server/umejson/types"
import { isValidEmail, normalizeEmail } from "@/server/auth/types"
import { verifyPassword } from "@/server/auth/password"
import { moduleUnavailableResponse } from "@/server/auth/api"
import { findTenantById } from "@/server/tenant/context"
import { tenantAllows } from "@/lib/tenant-modules"
import {
  buscarCuentaParaLogin,
  emitirTokenDispositivo,
  nombreDeCuenta,
  permitirLoginEmail,
  permitirLoginIp,
} from "@/server/reloj-pro/auth"
import {
  acotarNombreDispositivo,
  acotarPlataforma,
  acotarVersionApp,
  ipRealDeEncabezados,
} from "@/server/reloj-pro/forma"

const NO_STORE = { headers: { "Cache-Control": "private, no-store" } } as const

function respuesta429(): Response {
  return Response.json(
    {
      ok: false,
      error: {
        code: "muchas_solicitudes",
        message: "Demasiados intentos. Espera un minuto y vuelve a intentar.",
      },
    },
    { status: 429 }
  )
}

/**
 * POST /api/reloj-pro/v1/auth/login { email, password, deviceName,
 * platform?, appVersion? } → { token, expiresAt, user, tenant }.
 *
 * Login PÚBLICO de la app Android: crea un TOKEN DE DISPOSITIVO (90 días,
 * vive solo como hash) ligado a la cuenta del panel. El tenant sale de la
 * cuenta (`users.tenant_id`) y viaja en el token — por eso esta ruta sirve
 * en cualquier host. Rechazos: 401 credenciales (genérico, sin oráculo),
 * 409 cuenta solo-Google sin contraseña, 403 cuenta sin negocio /
 * negocio suspendido / módulo core bloqueado, 429 por tope por IP (10/min)
 * y por correo (5/min).
 */
export async function POST(request: Request) {
  try {
    await connection()

    const ip = ipRealDeEncabezados(request.headers) ?? "desconocida"
    if (!permitirLoginIp(ip)) return respuesta429()

    const body = await readJsonBody(request)
    if (!body.ok) return body.response
    const data = (body.body ?? {}) as Record<string, unknown>

    const email = normalizeEmail(
      typeof data.email === "string" ? data.email : ""
    )
    if (!email || !isValidEmail(email)) {
      throw new AppError(
        422,
        "email_invalido",
        "Ingresa un correo electrónico válido."
      )
    }
    if (!permitirLoginEmail(email)) return respuesta429()

    const password = typeof data.password === "string" ? data.password : ""
    const cuenta = await buscarCuentaParaLogin(email)
    if (!cuenta || !password) {
      throw new AppError(
        401,
        "credenciales_invalidas",
        "Correo o contraseña incorrectos."
      )
    }
    if (!cuenta.password_hash) {
      // Cuenta solo-Google: verifyPassword jamás recibe un nulo.
      throw new AppError(
        409,
        "cuenta_sin_contrasena",
        "Esta cuenta inicia sesión con Google. Fija una contraseña desde el panel (Usuarios) para entrar a la app."
      )
    }
    if (!(await verifyPassword(password, cuenta.password_hash))) {
      throw new AppError(
        401,
        "credenciales_invalidas",
        "Correo o contraseña incorrectos."
      )
    }

    const tenantId = cuenta.tenant_id
    if (!tenantId) {
      throw new AppError(
        403,
        "cuenta_sin_negocio",
        "Esta cuenta no pertenece a ningún negocio."
      )
    }
    const tenant = await findTenantById(tenantId)
    if (!tenant) {
      throw new AppError(
        403,
        "cuenta_sin_negocio",
        "Esta cuenta no pertenece a ningún negocio."
      )
    }
    if (tenant.status !== "active") {
      throw new AppError(
        403,
        "negocio_suspendido",
        "El negocio está suspendido. Contacta a soporte."
      )
    }
    if (!tenantAllows(tenant.modules, "core")) {
      return moduleUnavailableResponse()
    }

    const dispositivo = await emitirTokenDispositivo({
      tenantId,
      userId: cuenta.id,
      deviceName: acotarNombreDispositivo(data.deviceName),
      platform: acotarPlataforma(data.platform),
      appVersion: acotarVersionApp(data.appVersion),
    })

    const nombre = await nombreDeCuenta(tenantId, cuenta.id)

    return Response.json(
      {
        ok: true,
        data: {
          token: dispositivo.token,
          expiresAt: dispositivo.expiresAt,
          user: {
            id: cuenta.id,
            email: cuenta.username,
            role: cuenta.role,
            phone: cuenta.whatsapp_phone,
            nombre,
          },
          tenant: { id: tenant.id, name: tenant.name, slug: tenant.slug },
        },
      },
      NO_STORE
    )
  } catch (error) {
    return errorResponse(error)
  }
}
