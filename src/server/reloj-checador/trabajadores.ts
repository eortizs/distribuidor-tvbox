import { pool, withTransaction } from "@/server/db"
import { AppError } from "@/server/umejson/types"
import { createHash } from "node:crypto"
import { RELOJ_CONSENTIMIENTO_VERSION } from "@/lib/reloj-checador"
import { ACCOUNT_ENTITY_NAME } from "@/server/auth/accounts"

/*
 * Padrón de trabajadores del reloj checador (`reloj_trabajadores`): el dueño
 * da de alta/baja explícitamente a las cuentas del tenant con WhatsApp; el
 * modo BLINDADO solo registra a quien está en el padrón ACTIVO. Cada
 * trabajador lleva el dispositivo enrolado (llave pública ECDSA P-256 en
 * JWK + huella de características), el consentimiento firmado en la PWA y
 * el PIN del kiosco (hash scrypt con bloqueo tras reintentos).
 *
 * RLS acota por tenant; el trigger rellena `tenant_id`. Sin DELETE: la baja
 * es `activo = false` (el historial de la bitácora sigue referenciándolo).
 */

export interface TrabajadorPadron {
  id: string
  userId: string
  username: string
  /** Nombre completo de la entidad Cuenta; null si no fue capturado. */
  nombre: string | null
  role: string
  phone: string
  activo: boolean
  /** El dispositivo ya está enrolado (llave pública guardada). */
  dispositivoEnrolado: boolean
  dispositivoEnroladoAt: string | null
  dispositivoHuella: string | null
  consentimientoAt: string | null
  consentimientoVersion: string | null
  /** Tiene PIN de kiosco asignado (el valor jamás sale del servidor). */
  pinAsignado: boolean
  pinBloqueadoHasta: string | null
  version: number
  createdAt: string
  updatedAt: string
}

/** Nombre de entidad Cuenta como LITERAL SQL seguro (constante interna). */
const ACC_SQL = `'${ACCOUNT_ENTITY_NAME.replace(/'/g, "''")}'`

const PADRON_COLUMNS = `t.id, t.user_id, t.phone, t.activo,
  t.dispositivo_enrolado_at, t.dispositivo_huella,
  t.consentimiento_at, t.consentimiento_version,
  (t.pin_hash IS NOT NULL) AS pin_asignado, t.pin_bloqueado_hasta,
  t.version, t.created_at, t.updated_at,
  u.username, u.role`

/** Nombre completo de la entidad Cuenta (mismo join del post-it). */
const NOMBRE_CUENTA_SQL = `max(acc.doc->'dynamicProperties'->>'fullName')`

interface FilaPadron {
  id: string
  user_id: string
  phone: string
  activo: boolean
  dispositivo_enrolado_at: Date | string | null
  dispositivo_huella: string | null
  consentimiento_at: Date | string | null
  consentimiento_version: string | null
  pin_asignado: boolean
  pin_bloqueado_hasta: Date | string | null
  version: number | string
  created_at: Date | string
  updated_at: Date | string
  username: string
  role: string
  nombre?: string | null
}

function iso(valor: Date | string | null | undefined): string | null {
  return valor === null || valor === undefined
    ? null
    : new Date(valor).toISOString()
}

function trabajadorDe(
  row: FilaPadron,
  nombre: string | null
): TrabajadorPadron {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    username: String(row.username),
    nombre,
    role: String(row.role),
    phone: String(row.phone),
    activo: row.activo === true,
    dispositivoEnrolado: row.dispositivo_enrolado_at !== null,
    dispositivoEnroladoAt: iso(row.dispositivo_enrolado_at),
    dispositivoHuella:
      typeof row.dispositivo_huella === "string" && row.dispositivo_huella.length > 0
        ? row.dispositivo_huella
        : null,
    consentimientoAt: iso(row.consentimiento_at),
    consentimientoVersion: row.consentimiento_version,
    pinAsignado: row.pin_asignado === true,
    pinBloqueadoHasta: iso(row.pin_bloqueado_hasta),
    version: Number(row.version),
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  }
}

const PADRON_SELECT = `
  SELECT ${PADRON_COLUMNS}, ${NOMBRE_CUENTA_SQL} AS nombre
    FROM reloj_trabajadores t
    JOIN users u ON u.id = t.user_id
    LEFT JOIN entities acc
      ON acc.deleted_at IS NULL
     AND acc.entity_name = ${ACC_SQL}
     AND acc.doc->'dynamicProperties'->>'userId' = u.id::text
     AND acc.doc->'dynamicProperties'->>'distribuidorId' = u.id::text
   GROUP BY t.id, u.username, u.role
   ORDER BY t.activo DESC, u.username ASC`

/** Cuentas del tenant AÚN NO en el padrón (para el diálogo de alta). */
export async function listarCuentasFueraDelPadron(): Promise<
  { id: string; username: string; nombre: string | null; whatsappPhone: string }[]
> {
  const result = await pool.query(
    `SELECT u.id, u.username, u.whatsapp_phone,
            ${NOMBRE_CUENTA_SQL} AS nombre
       FROM users u
       LEFT JOIN entities acc
         ON acc.deleted_at IS NULL
        AND acc.entity_name = ${ACC_SQL}
        AND acc.doc->'dynamicProperties'->>'userId' = u.id::text
        AND acc.doc->'dynamicProperties'->>'distribuidorId' = u.id::text
      WHERE u.whatsapp_phone IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM reloj_trabajadores t WHERE t.user_id = u.id
        )
      GROUP BY u.id
      ORDER BY u.username`
  )
  return result.rows.map((row) => {
    const r = row as Record<string, unknown>
    return {
      id: String(r.id),
      username: String(r.username),
      nombre:
        typeof r.nombre === "string" && r.nombre.length > 0 ? r.nombre : null,
      whatsappPhone: String(r.whatsapp_phone),
    }
  })
}

/** Padrón completo del tenant (RLS). */
export async function listarPadron(): Promise<TrabajadorPadron[]> {
  const result = await pool.query<FilaPadron>(PADRON_SELECT)
  return result.rows.map((row) => trabajadorDe(row, (row as { nombre?: string | null }).nombre ?? null))
}

/** Un trabajador del padrón por id; null si no existe (404 sin oráculo). */
export async function obtenerTrabajadorPorId(
  id: string
): Promise<TrabajadorPadron | null> {
  const result = await pool.query<FilaPadron>(
    `SELECT ${PADRON_COLUMNS}, ${NOMBRE_CUENTA_SQL} AS nombre
       FROM reloj_trabajadores t
       JOIN users u ON u.id = t.user_id
       LEFT JOIN entities acc
         ON acc.deleted_at IS NULL
        AND acc.entity_name = ${ACC_SQL}
        AND acc.doc->'dynamicProperties'->>'userId' = u.id::text
        AND acc.doc->'dynamicProperties'->>'distribuidorId' = u.id::text
      WHERE t.id = $1::uuid
      GROUP BY t.id, u.username, u.role
      LIMIT 1`,
    [id]
  )
  const row = result.rows[0]
  return row ? trabajadorDe(row, (row as { nombre?: string | null }).nombre ?? null) : null
}

/** El padrón ACTIVO de un userId (gateway del modo blindado). */
export async function obtenerPadronActivo(
  userId: string
): Promise<TrabajadorPadron | null> {
  const result = await pool.query<FilaPadron>(
    `SELECT ${PADRON_COLUMNS}, ${NOMBRE_CUENTA_SQL} AS nombre
       FROM reloj_trabajadores t
       JOIN users u ON u.id = t.user_id
       LEFT JOIN entities acc
         ON acc.deleted_at IS NULL
        AND acc.entity_name = ${ACC_SQL}
        AND acc.doc->'dynamicProperties'->>'userId' = u.id::text
        AND acc.doc->'dynamicProperties'->>'distribuidorId' = u.id::text
      WHERE t.user_id = $1::uuid AND t.activo
      GROUP BY t.id, u.username, u.role
      LIMIT 1`,
    [userId]
  )
  const row = result.rows[0]
  return row ? trabajadorDe(row, (row as { nombre?: string | null }).nombre ?? null) : null
}

/** Fila cruda del padrón por userId (para enrolamiento, firma y PIN). */
export async function obtenerPadronPorUserId(
  userId: string
): Promise<Record<string, unknown> | null> {
  const result = await pool.query(
    `SELECT id::text AS id, activo, dispositivo_llave_publica,
            dispositivo_huella, consentimiento_at, pin_hash, pin_intentos,
            pin_bloqueado_hasta
       FROM reloj_trabajadores
      WHERE user_id = $1::uuid
      LIMIT 1`,
    [userId]
  )
  const fila = result.rows[0]
  return (fila as unknown as Record<string, unknown> | undefined) ?? null
}

/** Da de alta a una cuenta del tenant (con WhatsApp) en el padrón. */
export async function darDeAlta(
  userId: string,
  autorId: string
): Promise<TrabajadorPadron> {
  return withTransaction(async (client) => {
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))`,
      [userId]
    )
    const usuario = await client.query(
      `SELECT username, whatsapp_phone FROM users WHERE id = $1::uuid LIMIT 1`,
      [userId]
    )
    const fila = usuario.rows[0] as
      | { username: string; whatsapp_phone: string | null }
      | undefined
    if (!fila) {
      throw new AppError(404, "not_found", "La cuenta indicada no existe.")
    }
    if (!fila.whatsapp_phone) {
      throw new AppError(
        422,
        "sin_whatsapp",
        "La cuenta no tiene WhatsApp registrado; regístralo en Perfil primero."
      )
    }
    const existente = await client.query(
      `SELECT id, activo FROM reloj_trabajadores WHERE user_id = $1::uuid LIMIT 1`,
      [userId]
    )
    if (existente.rows.length > 0) {
      const previo = existente.rows[0] as { id: string; activo: boolean }
      if (previo.activo) {
        throw new AppError(
          409,
          "ya_en_padron",
          "Esta cuenta ya está dada de alta en el padrón."
        )
      }
      // Re-activación del alta previa.
      const reactivado = await client.query(
        `UPDATE reloj_trabajadores
            SET activo = true, version = version + 1,
                updated_by = $2::uuid, updated_at = now()
          WHERE id = $1::uuid
        RETURNING id`,
        [previo.id, autorId]
      )
      if (reactivado.rows.length === 0) {
        throw new AppError(409, "version_conflict", "El trabajador cambió en otro dispositivo.")
      }
    } else {
      await client.query(
        `INSERT INTO reloj_trabajadores (user_id, phone, activo, created_by, updated_by)
         VALUES ($1::uuid, $2, true, $3::uuid, $3::uuid)`,
        [userId, fila.whatsapp_phone.replace(/\D+/g, ""), autorId]
      )
    }
    const padron = await obtenerPadronPorUserIdTx(client, userId)
    return padron
  })
}

async function obtenerPadronPorUserIdTx(
  client: { query: (text: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> },
  userId: string
): Promise<TrabajadorPadron> {
  const result = await client.query(
    `SELECT ${PADRON_COLUMNS}, ${NOMBRE_CUENTA_SQL} AS nombre
       FROM reloj_trabajadores t
       JOIN users u ON u.id = t.user_id
       LEFT JOIN entities acc
         ON acc.deleted_at IS NULL
        AND acc.entity_name = ${ACC_SQL}
        AND acc.doc->'dynamicProperties'->>'userId' = u.id::text
        AND acc.doc->'dynamicProperties'->>'distribuidorId' = u.id::text
      WHERE t.user_id = $1::uuid
      GROUP BY t.id, u.username, u.role
      LIMIT 1`,
    [userId]
  )
  const row = result.rows[0] as unknown as FilaPadron | undefined
  if (!row) throw new AppError(500, "padron_sin_fila", "No se pudo leer el padrón.")
  return trabajadorDe(row, (row as { nombre?: string | null }).nombre ?? null)
}

/** Activa/desactiva un trabajador (baja = activo false; CAS por version). */
export async function cambiarEstatus(
  id: string,
  activo: boolean,
  version: number,
  autorId: string
): Promise<TrabajadorPadron> {
  const actualizado = await pool.query(
    `UPDATE reloj_trabajadores
        SET activo = $2, version = version + 1,
            updated_by = $3::uuid, updated_at = now()
      WHERE id = $1::uuid AND version = $4
      RETURNING user_id::text AS user_id`,
    [id, activo, autorId, version]
  )
  if (actualizado.rows.length === 0) {
    const vigente = await obtenerTrabajadorPorId(id)
    if (!vigente) {
      throw new AppError(404, "not_found", "El trabajador no existe.")
    }
    throw new AppError(409, "version_conflict", "El trabajador cambió en otro dispositivo.", {
      trabajador: vigente,
    })
  }
  return (await obtenerTrabajadorPorId(id))!
}

/** Rehabilita el dispositivo (el trabajador cambió de teléfono): TOFU otra vez. */
export async function restablecerDispositivo(
  id: string,
  version: number,
  autorId: string
): Promise<TrabajadorPadron> {
  const actualizado = await pool.query(
    `UPDATE reloj_trabajadores
        SET dispositivo_llave_publica = NULL,
            dispositivo_huella = NULL,
            dispositivo_enrolado_at = NULL,
            version = version + 1,
            updated_by = $3::uuid, updated_at = now()
      WHERE id = $1::uuid AND version = $2
      RETURNING id`,
    [id, version, autorId]
  )
  if (actualizado.rows.length === 0) {
    const vigente = await obtenerTrabajadorPorId(id)
    if (!vigente) {
      throw new AppError(404, "not_found", "El trabajador no existe.")
    }
    throw new AppError(409, "version_conflict", "El trabajador cambió en otro dispositivo.", {
      trabajador: vigente,
    })
  }
  return (await obtenerTrabajadorPorId(id))!
}

/** Registra el consentimiento (fecha, versión del texto e IP). */
export async function registrarConsentimiento(
  userId: string,
  ip: string | null,
  versionTexto: string = RELOJ_CONSENTIMIENTO_VERSION
): Promise<void> {
  const result = await pool.query(
    `UPDATE reloj_trabajadores
        SET consentimiento_at = now(),
            consentimiento_version = $2,
            consentimiento_ip = $3
      WHERE user_id = $1::uuid
      RETURNING id`,
    [userId, versionTexto, ip]
  )
  if (result.rows.length === 0) {
    throw new AppError(404, "not_found", "El trabajador no está en el padrón.")
  }
}

/* ---------------------- dispositivo (TOCU + firma) ------------------------ */

/** Huella de características del dispositivo (recortada y normalizada). */
export function huellaDeCaracteristicas(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length === 0) return null
  const limpio = raw.trim().slice(0, 128)
  return limpio.length >= 16 ? limpio : null
}

/** sha256 corto de la huella (para comparar sin guardar el valor crudo). */
export function hashHuella(huella: string): string {
  return createHash("sha256").update(huella, "utf8").digest("hex").slice(0, 32)
}

/**
 * Enrola el dispositivo del trabajador (TOCU — Trust On First Use): solo
 * acepta la llave si NO hay una enrolada; con una distinta responde 409
 * `dispositivo_distinto` (el dueño rehabilita desde el panel).
 * `llavePublica` es un JWK ECDSA P-256.
 */
export async function enrolarDispositivo(
  userId: string,
  llavePublica: { kty: string; crv: string; x: string; y: string },
  huella: string | null
): Promise<{ enrolado: boolean; huellaCoincide: boolean }> {
  const fila = await obtenerPadronPorUserId(userId)
  if (!fila) {
    throw new AppError(404, "not_found", "El trabajador no está en el padrón.")
  }
  if (fila.dispositivo_llave_publica !== null && fila.dispositivo_llave_publica !== undefined) {
    const guardada = fila.dispositivo_llave_publica as Record<string, unknown>
    const coincide =
      guardada.kty === llavePublica.kty &&
      guardada.crv === llavePublica.crv &&
      guardada.x === llavePublica.x &&
      guardada.y === llavePublica.y
    if (coincide) {
      const huellaCoincide =
        huella === null ||
        fila.dispositivo_huella === null ||
        hashHuella(huella) === fila.dispositivo_huella
      return { enrolado: true, huellaCoincide }
    }
    throw new AppError(
      409,
      "dispositivo_distinto",
      "Este dispositivo no está autorizado para este trabajador."
    )
  }
  await pool.query(
    `UPDATE reloj_trabajadores
        SET dispositivo_llave_publica = $2::jsonb,
            dispositivo_huella = $3,
            dispositivo_enrolado_at = now()
      WHERE user_id = $1::uuid AND dispositivo_llave_publica IS NULL`,
    [userId, JSON.stringify(llavePublica), huella === null ? null : hashHuella(huella)]
  )
  return { enrolado: true, huellaCoincide: true }
}

/** Lee el JWK público enrolado (null = sin dispositivo). */
export async function llavePublicaDe(
  userId: string
): Promise<{ kty: string; crv: string; x: string; y: string } | null> {
  const fila = await obtenerPadronPorUserId(userId)
  const jwk = fila?.dispositivo_llave_publica
  if (!jwk || typeof jwk !== "object") return null
  const j = jwk as Record<string, unknown>
  if (j.kty !== "EC" || j.crv !== "P-256") return null
  return { kty: "EC", crv: "P-256", x: String(j.x), y: String(j.y) }
}

/**
 * Verifica la firma ECDSA P-256 (SHA-256) del paquete canónico contra una
 * JWK pública concreta. El navegador (WebCrypto) firma en formato RAW
 * `r‖s` de 64 bytes; `crypto.subtle` de Node la verifica sin conversión.
 * Fail-closed: JWK ajeno, firma con forma incorrecta o fallo → false.
 */
export async function verificarFirmaConJwk(
  jwk: { kty: string; crv: string; x: string; y: string },
  paqueteCanonico: string,
  firmaBase64url: string
): Promise<boolean> {
  if (jwk.kty !== "EC" || jwk.crv !== "P-256") return false
  const base64 = firmaBase64url.replace(/-/g, "+").replace(/_/g, "/")
  const firma = Buffer.from(base64, "base64")
  // La firma RAW de P-256 son exactamente 64 bytes (r‖s de 32 cada uno).
  if (firma.length !== 64) return false
  try {
    const key = await crypto.subtle.importKey(
      "jwk",
      { ...jwk, key_ops: ["verify"] },
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"]
    )
    return await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      key,
      firma,
      Buffer.from(paqueteCanonico, "utf8")
    )
  } catch {
    return false
  }
}

/** Verifica la firma contra la llave ENROLADA del trabajador. */
export async function verificarFirmaDispositivo(
  userId: string,
  paqueteCanonico: string,
  firmaBase64url: string
): Promise<boolean> {
  const jwk = await llavePublicaDe(userId)
  if (!jwk) return false
  return verificarFirmaConJwk(jwk, paqueteCanonico, firmaBase64url)
}
