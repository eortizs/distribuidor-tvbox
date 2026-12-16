import { pool } from "@/server/db"
import {
  UBICACIONES_LISTA_DEFAULT,
  UBICACIONES_LISTA_MAX,
  UBICACIONES_PROPIAS_TOOL,
  UBICACION_PUSH_NAME_MAX,
  enlaceMapa,
  normalizarTextoUbicacion,
  type UbicacionNormalizada,
  type UbicacionRegistro,
} from "@/lib/wa-ubicacion"

/*
 * Repositorio de UBICACIONES ENVIADAS POR WHATSAPP (`wa_ubicaciones`).
 * Escritura bajo RLS: el tenant sale del contexto ALS (el gateway corre el
 * entrante bajo `runWithTenant` de su sesión) y lo rellena el trigger
 * `set_tenant_id`. Sin contexto el NOT NULL falla (fail-closed) y el gateway
 * responde el error honesto.
 *
 * - Ubicación FIJA: INSERT con dedupe por `(tenant_id, message_id)` en
 *   estáticas (redelivery de Baileys → 0 filas, no se vuelve a confirmar).
 * - Ubicación EN VIVO: UNA fila por usuario (índice único parcial `en_vivo`);
 *   cada actualización hace upsert sobre esa fila e incrementa
 *   `actualizaciones`. `xmax = 0` distingue la inserción inicial.
 *
 * Regla de la casa: todo valor del SQL por placeholder y RETURNING en todo
 * UPDATE cuyo resultado se consuma.
 */

export interface RegistrarUbicacionInput {
  userId: string
  /** Dígitos canónicos del remitente. */
  phone: string
  pushName?: string | null
  /** Stanza id de Baileys (dedupe de redelivery en estáticas). */
  messageId?: string | null
  ubicacion: UbicacionNormalizada
}

export interface RegistrarUbicacionResult {
  id: string
  insertada: boolean
  duplicada: boolean
}

interface UbicacionRow {
  id: string
  user_id: string
  username?: string | null
  phone: string
  push_name: string | null
  lat: number | string
  lng: number | string
  nombre: string | null
  direccion: string | null
  comentario: string | null
  precision_m: number | string | null
  velocidad_mps: number | string | null
  en_vivo: boolean
  actualizaciones: number | string
  created_at: Date | string
  updated_at: Date | string
}

function mapaFila(row: UbicacionRow): UbicacionRegistro {
  const lat = Number(row.lat)
  const lng = Number(row.lng)
  return {
    id: String(row.id),
    userId: String(row.user_id),
    username:
      typeof row.username === "string" && row.username.length > 0
        ? row.username
        : null,
    phone: String(row.phone),
    pushName:
      typeof row.push_name === "string" && row.push_name.length > 0
        ? row.push_name
        : null,
    lat,
    lng,
    nombre:
      typeof row.nombre === "string" && row.nombre.length > 0
        ? row.nombre
        : null,
    direccion:
      typeof row.direccion === "string" && row.direccion.length > 0
        ? row.direccion
        : null,
    comentario:
      typeof row.comentario === "string" && row.comentario.length > 0
        ? row.comentario
        : null,
    precisionM:
      row.precision_m === null || row.precision_m === undefined
        ? null
        : Number(row.precision_m),
    velocidadMps:
      row.velocidad_mps === null || row.velocidad_mps === undefined
        ? null
        : Number(row.velocidad_mps),
    enVivo: row.en_vivo === true,
    actualizaciones: Number(row.actualizaciones ?? 0),
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
    enlaceMapa: enlaceMapa(lat, lng),
  }
}

/**
 * Registra una ubicación del usuario. Estática: dedupe por `message_id`
 * (duplicada = false en `insertada` y no se confirma otra vez). En vivo:
 * upsert sobre la única fila viva del usuario e incremento de
 * `actualizaciones`.
 */
export async function registrarUbicacion(
  input: RegistrarUbicacionInput
): Promise<RegistrarUbicacionResult> {
  const phone = input.phone.replace(/\D+/g, "")
  const pushName = normalizarTextoUbicacion(
    input.pushName,
    UBICACION_PUSH_NAME_MAX
  )
  const messageIdBruto =
    typeof input.messageId === "string" ? input.messageId.trim() : ""
  const messageId =
    messageIdBruto.length > 0 ? messageIdBruto.slice(0, 200) : null
  const u = input.ubicacion

  if (u.enVivo) {
    const result = await pool.query<{ id: string; insertada: boolean }>(
      `INSERT INTO wa_ubicaciones
         (user_id, phone, push_name, message_id, lat, lng, nombre, direccion,
          comentario, precision_m, velocidad_mps, en_vivo, actualizaciones)
       VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, true, 0)
       ON CONFLICT (tenant_id, user_id) WHERE en_vivo DO UPDATE
          SET phone = EXCLUDED.phone,
              push_name = COALESCE(EXCLUDED.push_name, wa_ubicaciones.push_name),
              message_id = EXCLUDED.message_id,
              lat = EXCLUDED.lat,
              lng = EXCLUDED.lng,
              nombre = COALESCE(EXCLUDED.nombre, wa_ubicaciones.nombre),
              direccion = COALESCE(EXCLUDED.direccion, wa_ubicaciones.direccion),
              comentario = COALESCE(EXCLUDED.comentario, wa_ubicaciones.comentario),
              precision_m = EXCLUDED.precision_m,
              velocidad_mps = EXCLUDED.velocidad_mps,
              actualizaciones = wa_ubicaciones.actualizaciones + 1,
              updated_at = now()
       RETURNING id, (xmax = 0) AS insertada`,
      [
        input.userId,
        phone,
        pushName,
        messageId,
        u.lat,
        u.lng,
        u.nombre,
        u.direccion,
        u.comentario,
        u.precisionM,
        u.velocidadMps,
      ]
    )
    const row = result.rows[0]
    if (!row) throw new Error("wa_ubicacion_sin_fila")
    return {
      id: String(row.id),
      insertada: row.insertada === true,
      duplicada: false,
    }
  }

  const result = await pool.query<{ id: string }>(
    `INSERT INTO wa_ubicaciones
       (user_id, phone, push_name, message_id, lat, lng, nombre, direccion,
        comentario, precision_m, velocidad_mps, en_vivo)
     VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, false)
     ON CONFLICT (tenant_id, message_id)
       WHERE message_id IS NOT NULL AND NOT en_vivo
       DO NOTHING
     RETURNING id`,
    [
      input.userId,
      phone,
      pushName,
      messageId,
      u.lat,
      u.lng,
      u.nombre,
      u.direccion,
      u.comentario,
      u.precisionM,
      u.velocidadMps,
    ]
  )
  const row = result.rows[0]
  if (row?.id) {
    return { id: String(row.id), insertada: true, duplicada: false }
  }
  if (messageId === null) {
    // Sin message_id no hay conflicto posible: la ausencia de fila es un fallo real.
    throw new Error("wa_ubicacion_sin_fila")
  }
  const existente = await pool.query<{ id: string }>(
    `SELECT id FROM wa_ubicaciones
      WHERE NOT en_vivo AND message_id = $1
      LIMIT 1`,
    [messageId]
  )
  return {
    id: String(existente.rows[0]?.id ?? ""),
    insertada: false,
    duplicada: true,
  }
}

/**
 * Ubicaciones recientes del tenant para el panel (solo propietario). El
 * filtro por tenant lo aplica RLS; el orden usa el índice
 * `(tenant_id, updated_at DESC)`.
 */
export async function listarUbicacionesRecientes(
  limit: number = UBICACIONES_LISTA_DEFAULT
): Promise<UbicacionRegistro[]> {
  const bruto = Number.isFinite(limit)
    ? Math.trunc(limit)
    : UBICACIONES_LISTA_DEFAULT
  const capped = Math.min(Math.max(bruto, 1), UBICACIONES_LISTA_MAX)
  const result = await pool.query<UbicacionRow>(
    `SELECT w.id, w.user_id, u.username, w.phone, w.push_name, w.lat, w.lng,
            w.nombre, w.direccion, w.comentario, w.precision_m,
            w.velocidad_mps, w.en_vivo, w.actualizaciones, w.created_at,
            w.updated_at
       FROM wa_ubicaciones w
       LEFT JOIN users u ON u.id = w.user_id
      ORDER BY w.updated_at DESC, w.id DESC
      LIMIT $1`,
    [capped]
  )
  return result.rows.map(mapaFila)
}

/**
 * Últimas ubicaciones del PROPIO usuario para la herramienta del asistente.
 * SIEMPRE filtrado por `user_id`: la identidad la pone el servidor y la
 * herramienta no acepta ids.
 */
export async function ultimasUbicacionesDeUsuario(
  userId: string,
  limit: number = UBICACIONES_PROPIAS_TOOL
): Promise<UbicacionRegistro[]> {
  const bruto = Number.isFinite(limit)
    ? Math.trunc(limit)
    : UBICACIONES_PROPIAS_TOOL
  const capped = Math.min(Math.max(bruto, 1), UBICACIONES_PROPIAS_TOOL)
  const result = await pool.query<UbicacionRow>(
    `SELECT id, user_id, phone, push_name, lat, lng, nombre, direccion,
            comentario, precision_m, velocidad_mps, en_vivo, actualizaciones,
            created_at, updated_at
       FROM wa_ubicaciones
      WHERE user_id = $1::uuid
      ORDER BY updated_at DESC, id DESC
      LIMIT $2`,
    [userId, capped]
  )
  return result.rows.map((row) => mapaFila({ ...row, username: null }))
}

export interface UbicacionVivaReciente {
  lat: number
  lng: number
  precisionM: number | null
  /** ISO de la última actualización de la fila viva. */
  updatedAt: string
}

/**
 * La ubicación EN VIVO del usuario si sigue fresca dentro de la ventana
 * (`updated_at > now() - ventana`): el doble factor del reloj checador la
 * usa como prueba de sesión — WhatsApp actualiza la fila viva mientras la
 * persona comparte; con el teléfono quieto la fila envejece y vence.
 * Solo lectura y sin locks; null si no hay fila viva o está vencida.
 */
export async function ubicacionVivaReciente(
  userId: string,
  ventanaMs: number
): Promise<UbicacionVivaReciente | null> {
  const segundos = Math.max(0, Math.round(ventanaMs / 1000))
  const result = await pool.query<{
    lat: number | string
    lng: number | string
    precision_m: number | string | null
    updated_at: Date | string
  }>(
    `SELECT lat, lng, precision_m, updated_at
       FROM wa_ubicaciones
      WHERE user_id = $1::uuid
        AND en_vivo
        AND updated_at > now() - ($2 || ' seconds')::interval
      ORDER BY updated_at DESC
      LIMIT 1`,
    [userId, String(segundos)]
  )
  const row = result.rows[0]
  if (!row) return null
  const lat = Number(row.lat)
  const lng = Number(row.lng)
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  return {
    lat,
    lng,
    precisionM:
      row.precision_m === null || row.precision_m === undefined
        ? null
        : Number(row.precision_m),
    updatedAt: new Date(row.updated_at).toISOString(),
  }
}
