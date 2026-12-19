import { createHash, randomBytes } from "node:crypto"

import { pool, systemPool } from "@/server/db"
import { runWithTenant } from "@/server/tenant/context"
import { isOwnerRole, type UserRole } from "@/server/auth/types"

import { extraerBearer } from "./forma"
import {
  RELOJ_PRO_LOGIN_EMAIL_MAX,
  RELOJ_PRO_LOGIN_IP_MAX,
  RELOJ_PRO_LECTURA_MAX,
  RELOJ_PRO_REGISTRO_MAX,
  claveRate,
  permitir,
} from "./rate"

/*
 * Autenticación de DISPOSITIVO de la app Android «Reloj Checador Pro»
 * (plan 1797623144618-reloj-checador-pro-android.md): el tenant vive EN el
 * token (reloj_pro_devices.tenant_id, via users.tenant_id al emitir), así
 * que las rutas sirven en cualquier host y cada handler envuelve su cuerpo
 * en `runWithTenant(ctx.tenantId, …)` — el lookup NO puede depender del
 * contexto y corre por `systemPool` (lista blanca, igual que
 * `findSessionUser` en src/server/auth/session-lookup.ts).
 *
 * El token es opaco (randomBytes 32, base64url) y vive SOLO como hash
 * sha256 hex en `reloj_pro_devices.token_hash` (UNIQUE). Vigencia 90 días;
 * `revoked_at` lo mata antes. Nada de `sessions` ni cookies: la app es un
 * cliente nativo con `Authorization: Bearer`.
 */

/** Vigencia del token de dispositivo en días. */
export const RELOJ_PRO_TOKEN_VIGENCIA_DIAS = 90

/** Throttle del UPDATE de `last_used_at` (una escritura cada 5 min). */
export const RELOJ_PRO_ULTIMO_USO_THROTTLE_MS = 5 * 60_000

export function hashTokenDispositivo(token: string): string {
  return createHash("sha256").update(token).digest("hex")
}

export interface DispositivoContexto {
  deviceId: string
  userId: string
  username: string
  role: UserRole
  /** WhatsApp de la cuenta (`users.whatsapp_phone`); null → la app no puede registrar. */
  phone: string | null
  tenantId: string
  tenantName: string
  tenantSlug: string
}

export interface DispositivoEmitido {
  token: string
  deviceId: string
  expiresAt: string
}

/**
 * Emite el token de dispositivo (INSERT bajo `runWithTenant(tenantId)`):
 * el trigger `set_tenant_id` rellena la fila y RLS la acota al tenant.
 */
export async function emitirTokenDispositivo(input: {
  tenantId: string
  userId: string
  deviceName?: string | null
  platform?: string | null
  appVersion?: string | null
}): Promise<DispositivoEmitido> {
  const token = randomBytes(32).toString("base64url")
  const insertado = await runWithTenant(input.tenantId, async () =>
    pool.query(
      `INSERT INTO reloj_pro_devices
          (user_id, token_hash, device_name, platform, app_version, expires_at)
        VALUES ($1::uuid, $2, $3, $4, $5,
                now() + ($6 || ' days')::interval)
      RETURNING id, expires_at`,
      [
        input.userId,
        hashTokenDispositivo(token),
        input.deviceName ?? null,
        input.platform ?? "android",
        input.appVersion ?? null,
        String(RELOJ_PRO_TOKEN_VIGENCIA_DIAS),
      ]
    )
  )
  const fila = insertado.rows[0] as
    | { id: unknown; expires_at: unknown }
    | undefined
  if (!fila) {
    throw new Error("reloj_pro_devices: INSERT sin fila de retorno")
  }
  return {
    token,
    deviceId: String(fila.id),
    expiresAt: new Date(String(fila.expires_at)).toISOString(),
  }
}

interface CuentaLoginRow {
  id: string
  username: string
  password_hash: string | null
  role: UserRole
  whatsapp_phone: string | null
  tenant_id: string | null
}

/**
 * Cuenta para el login de la app, por correo y SIN contexto (systemPool:
 * la resolución no puede depender del host — el token lleva el tenant).
 * Solo cuenta con tenant: plataforma/afiliado quedan fuera por diseño.
 */
export async function buscarCuentaParaLogin(
  email: string
): Promise<CuentaLoginRow | null> {
  const result = await systemPool.query(
    `SELECT id, username, password_hash, role, whatsapp_phone, tenant_id
       FROM users
      WHERE username = $1
      LIMIT 1`,
    [email]
  )
  const row = result.rows[0] as CuentaLoginRow | undefined
  if (!row) return null
  return {
    id: String(row.id),
    username: String(row.username),
    password_hash: row.password_hash ?? null,
    role: row.role,
    whatsapp_phone:
      typeof row.whatsapp_phone === "string" && row.whatsapp_phone.length > 0
        ? row.whatsapp_phone
        : null,
    tenant_id: row.tenant_id ?? null,
  }
}

/** `dynamicProperties.fullName` de la entidad Cuenta del usuario (RLS). */
export async function nombreDeCuenta(
  tenantId: string,
  userId: string
): Promise<string | null> {
  return runWithTenant(tenantId, async () => {
    const result = await pool.query(
      `SELECT doc->'dynamicProperties'->>'fullName' AS nombre
         FROM entities
        WHERE deleted_at IS NULL
          AND entity_name = 'Cuenta'
          AND doc->'dynamicProperties'->>'userId' = $1
          AND doc->'dynamicProperties'->>'distribuidorId' = $1
        LIMIT 1`,
      [userId]
    )
    const nombre = (result.rows[0] as { nombre?: unknown } | undefined)?.nombre
    return typeof nombre === "string" && nombre.length > 0 ? nombre : null
  })
}

interface DispositivoRow {
  device_id: string
  tenant_id: string
  user_id: string
  username: string
  role: UserRole
  whatsapp_phone: string | null
  user_tenant_id: string | null
  tenant_name: string
  tenant_slug: string
  tenant_status: string
}

function dispositivoDeRow(row: DispositivoRow): DispositivoContexto | null {
  // Tenant suspendido: el dispositivo queda rechazado (sin datos).
  if (row.tenant_status !== "active") return null
  // Cuenta sin tenant (plataforma/afiliado) o movida: rechazo sin oráculo.
  if (row.user_tenant_id === null || row.user_tenant_id !== row.tenant_id) {
    return null
  }
  return {
    deviceId: String(row.device_id),
    userId: String(row.user_id),
    username: String(row.username),
    role: row.role,
    phone:
      typeof row.whatsapp_phone === "string" && row.whatsapp_phone.length > 0
        ? row.whatsapp_phone
        : null,
    tenantId: String(row.tenant_id),
    tenantName: String(row.tenant_name),
    tenantSlug: String(row.tenant_slug),
  }
}

/**
 * Resuelve el dispositivo por el Bearer de la petición (systemPool, lista
 * blanca). null si falta el token, el hash no existe, está revocado,
 * expiró, el tenant no está activo o la cuenta dejó de pertenecer al
 * tenant del dispositivo.
 */
export async function resolverDispositivo(
  request: Request
): Promise<DispositivoContexto | null> {
  const token = extraerBearer(request.headers.get("authorization"))
  if (!token) return null
  const result = await systemPool.query(
    `SELECT d.id AS device_id, d.tenant_id, d.user_id,
            u.username, u.role, u.whatsapp_phone,
            u.tenant_id AS user_tenant_id,
            t.name AS tenant_name, t.slug AS tenant_slug, t.status AS tenant_status
       FROM reloj_pro_devices d
       JOIN users u ON u.id = d.user_id
       JOIN tenants t ON t.id = d.tenant_id
      WHERE d.token_hash = $1
        AND d.revoked_at IS NULL
        AND d.expires_at > now()
      LIMIT 1`,
    [hashTokenDispositivo(token)]
  )
  const row = result.rows[0] as DispositivoRow | undefined
  if (!row) return null
  return dispositivoDeRow(row)
}

const globalForTouch = globalThis as typeof globalThis & {
  __relojProUltimoUso?: Map<string, number>
}

function ultimoUsoMap(): Map<string, number> {
  const mapa = (globalForTouch.__relojProUltimoUso ??= new Map())
  if (mapa.size > 5_000) {
    const ahora = Date.now()
    for (const [deviceId, marca] of mapa) {
      if (ahora - marca > RELOJ_PRO_ULTIMO_USO_THROTTLE_MS) mapa.delete(deviceId)
    }
  }
  return mapa
}

/**
 * `last_used_at` bajo contexto, con throttle de 5 min en memoria por
 * proceso. Best-effort: un fallo de escritura jamás rompe la petición.
 */
export function tocarUltimoUso(deviceId: string, tenantId: string): void {
  const mapa = ultimoUsoMap()
  const ahora = Date.now()
  const ultima = mapa.get(deviceId) ?? 0
  if (ahora - ultima < RELOJ_PRO_ULTIMO_USO_THROTTLE_MS) return
  mapa.set(deviceId, ahora)
  void runWithTenant(tenantId, () =>
    pool.query(
      "UPDATE reloj_pro_devices SET last_used_at = now() WHERE id = $1::uuid",
      [deviceId]
    )
  ).catch(() => undefined)
}

export type ResultadoDispositivo =
  | { ok: true; ctx: DispositivoContexto }
  | { ok: false; response: Response }

/**
 * Guard de dispositivo para las rutas `/api/reloj-pro/v1/*`: 401 sin
 * token / token inválido / revocado / expirado / tenant suspendido; 403
 * cuando `owner` pide propietario y el rol no lo es. El CALLER envuelve el
 * resto del handler en `runWithTenant(ctx.tenantId, …)` (el contexto no
 * cruza de forma fiable los awaits de Next).
 */
export async function requireDispositivo(
  request: Request,
  opciones: { owner?: boolean } = {}
): Promise<ResultadoDispositivo> {
  const ctx = await resolverDispositivo(request)
  if (!ctx) {
    return {
      ok: false,
      response: Response.json(
        {
          ok: false,
          error: {
            code: "unauthorized",
            message: "Dispositivo no autorizado.",
          },
        },
        { status: 401 }
      ),
    }
  }
  if (opciones.owner === true && !isOwnerRole(ctx.role)) {
    return {
      ok: false,
      response: Response.json(
        {
          ok: false,
          error: {
            code: "forbidden",
            message: "Solo el propietario puede hacer esto.",
          },
        },
        { status: 403 }
      ),
    }
  }
  tocarUltimoUso(ctx.deviceId, ctx.tenantId)
  return { ok: true, ctx }
}

/* ----------------------------- dispositivos ------------------------------ */

export interface DispositivoListado {
  id: string
  userId: string
  username: string
  deviceName: string | null
  platform: string
  appVersion: string | null
  createdAt: string
  lastUsedAt: string | null
  expiresAt: string
  revokedAt: string | null
}

/** Dispositivos del tenant (RLS), SIN `token_hash` jamás. */
export async function listarDispositivosDeTenant(
  tenantId: string
): Promise<DispositivoListado[]> {
  return runWithTenant(tenantId, async () => {
    const result = await pool.query(
      `SELECT d.id, d.user_id, u.username, d.device_name, d.platform,
              d.app_version, d.created_at, d.last_used_at, d.expires_at,
              d.revoked_at
         FROM reloj_pro_devices d
         JOIN users u ON u.id = d.user_id
        ORDER BY d.created_at DESC, d.id DESC`
    )
    return result.rows.map((raw) => {
      const row = raw as Record<string, unknown>
      return {
        id: String(row.id),
        userId: String(row.user_id),
        username: String(row.username),
        deviceName:
          typeof row.device_name === "string" && row.device_name.length > 0
            ? row.device_name
            : null,
        platform: String(row.platform),
        appVersion:
          typeof row.app_version === "string" && row.app_version.length > 0
            ? row.app_version
            : null,
        createdAt: new Date(String(row.created_at)).toISOString(),
        lastUsedAt: row.last_used_at
          ? new Date(String(row.last_used_at)).toISOString()
          : null,
        expiresAt: new Date(String(row.expires_at)).toISOString(),
        revokedAt: row.revoked_at
          ? new Date(String(row.revoked_at)).toISOString()
          : null,
      }
    })
  })
}

/** Revoca un dispositivo del tenant (RLS acota); false si ya no existe o ya estaba revocado. */
export async function revocarDispositivo(
  tenantId: string,
  deviceId: string
): Promise<boolean> {
  return runWithTenant(tenantId, async () => {
    const result = await pool.query(
      `UPDATE reloj_pro_devices
          SET revoked_at = now()
        WHERE id = $1::uuid
          AND revoked_at IS NULL
      RETURNING id`,
      [deviceId]
    )
    return (result.rowCount ?? 0) > 0
  })
}

/** ¿Pasa el tope de login por IP? */
export function permitirLoginIp(ip: string): boolean {
  return permitir(claveRate("login-ip", ip), RELOJ_PRO_LOGIN_IP_MAX)
}

/** ¿Pasa el tope de login por correo? */
export function permitirLoginEmail(email: string): boolean {
  return permitir(claveRate("login-email", email), RELOJ_PRO_LOGIN_EMAIL_MAX)
}

/** ¿Pasa el tope de registros del dispositivo? */
export function permitirRegistroDispositivo(deviceId: string): boolean {
  return permitir(claveRate("registro", deviceId), RELOJ_PRO_REGISTRO_MAX)
}

/** ¿Pasa el tope de lecturas del dispositivo? */
export function permitirLecturaDispositivo(deviceId: string): boolean {
  return permitir(claveRate("lectura", deviceId), RELOJ_PRO_LECTURA_MAX)
}
