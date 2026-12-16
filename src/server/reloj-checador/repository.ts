import { pool, withTransaction } from "@/server/db"
import { AppError } from "@/server/umejson/types"
import {
  RELOJ_INTERVALO_MIN_MS,
  RELOJ_LISTA_DEFAULT,
  RELOJ_LISTA_MAX,
  RELOJ_PUNTOS_MAX,
  RELOJ_REGISTROS_MAX,
  RELOJ_REUTILIZACION_MS,
  RELOJ_TOKEN_USOS_MAX,
  RELOJ_VIGENCIA_MS,
  esTokenReloj,
  filaBitacoraDe,
  folioCorto,
  generarCodigoPunto,
  generarTokenReloj,
  type FilaBitacora,
  type FiltrosBitacoraNormalizados,
  type PuntoInputValido,
} from "@/lib/reloj-checador"

/*
 * Repositorio del «Reloj checador»: puntos de acceso, tokens de QR y
 * bitácora de registros. Todo corre bajo RLS (el tenant sale del contexto
 * ALS: el gateway corre el entrante bajo `runWithTenant` y las rutas API
 * bajo la sesión del usuario). Las escrituras de tokens/registros aplican
 * los topes en transacción con advisory lock por tenant y publican el
 * evento realtime `reloj_checador` SIEMPRE tras el COMMIT.
 *
 * REGLAS de la casa: todo valor del SQL por placeholder y RETURNING en todo
 * UPDATE cuyo resultado se consuma; en consultas dinámicas el helper
 * `p(valor)` es la ÚNICA vía de entrada de parámetros.
 */

export interface PuntoAcceso {
  id: string
  codigo: string
  nombre: string
  lat: number | null
  lng: number | null
  activo: boolean
  version: number
  createdAt: string
  updatedAt: string
}

function puntoDeRow(row: unknown): PuntoAcceso {
  const r = (row ?? {}) as Record<string, unknown>
  const lat = r.lat === null || r.lat === undefined ? null : Number(r.lat)
  const lng = r.lng === null || r.lng === undefined ? null : Number(r.lng)
  return {
    id: String(r.id),
    codigo: String(r.codigo),
    nombre: String(r.nombre),
    lat: lat !== null && Number.isFinite(lat) ? lat : null,
    lng: lng !== null && Number.isFinite(lng) ? lng : null,
    activo: r.activo === true,
    version: Number(r.version),
    createdAt: new Date(String(r.created_at)).toISOString(),
    updatedAt: new Date(String(r.updated_at)).toISOString(),
  }
}

const PUNTO_COLUMNS =
  "id, codigo, nombre, lat, lng, activo, version, created_at, updated_at"

/** Puntos de acceso del tenant (RLS), activos primero y por nombre. */
export async function listarPuntos(): Promise<PuntoAcceso[]> {
  const result = await pool.query(
    `SELECT ${PUNTO_COLUMNS}
       FROM reloj_puntos_acceso
      ORDER BY activo DESC, nombre ASC, created_at ASC`
  )
  return result.rows.map(puntoDeRow)
}

/** Un punto por id; null si no existe en este tenant (RLS, sin oráculo). */
export async function obtenerPunto(id: string): Promise<PuntoAcceso | null> {
  const result = await pool.query(
    `SELECT ${PUNTO_COLUMNS}
       FROM reloj_puntos_acceso
      WHERE id = $1::uuid
      LIMIT 1`,
    [id]
  )
  const row = result.rows[0]
  return row ? puntoDeRow(row) : null
}

/**
 * Crea un punto con el tope de 100 por tenant: advisory lock por tenant +
 * count en la misma transacción (mismo patrón que artículos/notas). El
 * código de soporte se reintenta ante una colisión del índice único global.
 */
export async function crearPunto(
  input: PuntoInputValido,
  userId: string
): Promise<PuntoAcceso> {
  return withTransaction(async (client) => {
    await client.query(
      `SELECT pg_advisory_xact_lock(
         hashtextextended(COALESCE(current_setting('app.tenant_id', true), ''), 0)
       )`
    )
    const conteo = await client.query(
      "SELECT count(*)::int AS count FROM reloj_puntos_acceso"
    )
    if (Number(conteo.rows[0]?.count ?? 0) >= RELOJ_PUNTOS_MAX) {
      throw new AppError(
        422,
        "limite_puntos",
        `Alcanzaste el máximo de ${RELOJ_PUNTOS_MAX} puntos de acceso. Desactiva uno para crear otro.`
      )
    }
    for (let intento = 0; intento < 5; intento++) {
      const codigo = generarCodigoPunto()
      try {
        const insertado = await client.query(
          `INSERT INTO reloj_puntos_acceso
             (codigo, nombre, lat, lng, activo, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6::uuid, $6::uuid)
           RETURNING ${PUNTO_COLUMNS}`,
          [codigo, input.nombre, input.lat, input.lng, input.activo, userId]
        )
        return puntoDeRow(insertado.rows[0])
      } catch (error) {
        // Colisión del código (índice único GLOBAL): nuevo sorteo.
        if ((error as { code?: string }).code === "23505" && intento < 4) {
          continue
        }
        throw error
      }
    }
    throw new AppError(
      500,
      "codigo_punto_agotado",
      "No se pudo generar el código del punto. Intenta de nuevo."
    )
  })
}

/**
 * Actualiza un punto con compare-and-swap por `version`: 409 con la fila
 * vigente si cambió en otro dispositivo; 404 sin oráculo para ids ajenos.
 */
export async function actualizarPunto(
  id: string,
  input: PuntoInputValido,
  version: number,
  userId: string
): Promise<PuntoAcceso> {
  const actualizado = await pool.query(
    `UPDATE reloj_puntos_acceso
        SET nombre = $2,
            lat = $3,
            lng = $4,
            activo = $5,
            version = version + 1,
            updated_by = $6::uuid,
            updated_at = now()
      WHERE id = $1::uuid
        AND version = $7
      RETURNING ${PUNTO_COLUMNS}`,
    [id, input.nombre, input.lat, input.lng, input.activo, userId, version]
  )
  const row = actualizado.rows[0]
  if (row) return puntoDeRow(row)
  const vigente = await obtenerPunto(id)
  if (!vigente) {
    throw new AppError(404, "not_found", "El punto de acceso no existe.")
  }
  throw new AppError(409, "version_conflict", "El punto cambió en otro dispositivo.", {
    punto: vigente,
  })
}

/* --------------------------------- tokens --------------------------------- */

export interface TokenEmitido {
  token: string
  emitidoAt: string
  expiraAt: string
  punto: PuntoAcceso
}

/**
 * Emite el token del QR del punto (transacción): si el punto tiene un token
 * emitido hace < 30 s y vigente lo REUTILIZA (dos pantallas del mismo punto
 * muestran el mismo QR y se escriben menos filas); si no, inserta uno nuevo
 * con vigencia de 10 min y poda los expirados en la misma transacción (con
 * savepoint: un fallo de la poda nunca rompe la emisión). Rechaza puntos
 * inactivos (422) e ids ajenos (404, RLS sin oráculo).
 */
export async function emitirToken(puntoAccesoId: string): Promise<TokenEmitido> {
  const vigenciaSegundos = Math.round(RELOJ_VIGENCIA_MS / 1000)
  const reutilizacionSegundos = Math.round(RELOJ_REUTILIZACION_MS / 1000)
  return withTransaction(async (client) => {
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))`,
      [puntoAccesoId]
    )
    const puntoRow = await client.query(
      `SELECT ${PUNTO_COLUMNS}
         FROM reloj_puntos_acceso
        WHERE id = $1::uuid
        LIMIT 1`,
      [puntoAccesoId]
    )
    const puntoFila = puntoRow.rows[0]
    if (!puntoFila) {
      throw new AppError(404, "not_found", "El punto de acceso no existe.")
    }
    const punto = puntoDeRow(puntoFila)
    if (punto.activo !== true) {
      throw new AppError(
        422,
        "punto_inactivo",
        "El punto de acceso está desactivado; actívalo para mostrar su QR."
      )
    }
    const reutilizable = await client.query(
      `SELECT token, emitido_at, expira_at
         FROM reloj_tokens
        WHERE punto_acceso_id = $1::uuid
          AND emitido_at > now() - ($2 || ' seconds')::interval
          AND expira_at > now()
        ORDER BY emitido_at DESC, id DESC
        LIMIT 1`,
      [puntoAccesoId, String(reutilizacionSegundos)]
    )
    const previo = reutilizable.rows[0] as
      | { token: unknown; emitido_at: unknown; expira_at: unknown }
      | undefined
    if (previo) {
      return {
        token: String(previo.token),
        emitidoAt: new Date(String(previo.emitido_at)).toISOString(),
        expiraAt: new Date(String(previo.expira_at)).toISOString(),
        punto,
      }
    }
    for (let intento = 0; intento < 3; intento++) {
      const token = generarTokenReloj()
      try {
        const insertado = await client.query(
          `INSERT INTO reloj_tokens (punto_acceso_id, token, expira_at)
           VALUES ($1::uuid, $2, now() + ($3 || ' seconds')::interval)
           RETURNING token, emitido_at, expira_at`,
          [puntoAccesoId, token, String(vigenciaSegundos)]
        )
        const fila = insertado.rows[0] as
          | { token: unknown; emitido_at: unknown; expira_at: unknown }
          | undefined
        if (fila) {
          // Poda de expirados en la misma transacción, protegida por
          // savepoint: un fallo aquí no debe anular la emisión.
          try {
            await client.query("SAVEPOINT poda_reloj_tokens")
            await client.query("SELECT podar_reloj_tokens()")
            await client.query("RELEASE SAVEPOINT poda_reloj_tokens")
          } catch {
            await client
              .query("ROLLBACK TO SAVEPOINT poda_reloj_tokens")
              .catch(() => undefined)
          }
          return {
            token: String(fila.token),
            emitidoAt: new Date(String(fila.emitido_at)).toISOString(),
            expiraAt: new Date(String(fila.expira_at)).toISOString(),
            punto,
          }
        }
      } catch (error) {
        // Colisión del token (índice único GLOBAL): nuevo sorteo.
        if ((error as { code?: string }).code === "23505" && intento < 2) {
          continue
        }
        throw error
      }
    }
    throw new AppError(
      500,
      "token_agotado",
      "No se pudo emitir el código. Intenta de nuevo."
    )
  })
}

/* ------------------------------- registros -------------------------------- */

export type ResultadoRegistroQr =
  | { tipo: "registrado"; id: string; folio: string; punto: string; registradoAt: string }
  | { tipo: "ya_registrado" }
  | { tipo: "vencido" }
  | { tipo: "agotado" }
  | { tipo: "invalido"; motivo: "desconocido" | "punto_inactivo" }
  | { tipo: "muy_pronto" }

export interface RegistrarPorQrInput {
  token: string
  phone: string
  userId: string
  pushName?: string | null
  username?: string | null
  messageId?: string | null
}

function acotarPushName(pushName?: string | null): string | null {
  const limpio = typeof pushName === "string" ? pushName.trim() : ""
  if (limpio.length === 0) return null
  return limpio.slice(0, 80) || null
}

function acotarUsername(username?: string | null): string | null {
  const limpio = typeof username === "string" ? username.trim() : ""
  if (limpio.length === 0) return null
  return limpio.slice(0, 200) || null
}

function acotarMessageId(messageId?: string | null): string | null {
  const limpio = typeof messageId === "string" ? messageId.trim() : ""
  return limpio.length > 0 ? limpio.slice(0, 200) : null
}

/** Segundos desde el último registro del teléfono (null si nunca). */
async function segundosDesdeUltimoRegistro(
  client: { query: (text: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> },
  phone: string
): Promise<number | null> {
  const ultimo = await client.query(
    `SELECT EXTRACT(EPOCH FROM (now() - max(registrado_at))) AS segundos
       FROM reloj_registros
      WHERE phone = $1`,
    [phone]
  )
  const valor = ultimo.rows[0]?.segundos
  return valor === null || valor === undefined ? null : Number(valor)
}

/**
 * Revisión del tope de registros por tenant, THROTTLEADA en memoria (una
 * vez por minuto por tenant y proceso): el count sobre una bitácora grande
 * no puede pagar cada insert. La poda es best-effort: si falla, el siguiente
 * turno del throttle reintenta.
 */
const globalForTope = globalThis as typeof globalThis & {
  __relojTopeRevisado?: Map<string, number>
}

async function revisarTopeRegistros(
  client: { query: (text: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> }
): Promise<void> {
  const contexto = await client.query(
    "SELECT COALESCE(current_setting('app.tenant_id', true), '') AS tenant"
  )
  const tenant = String(contexto.rows[0]?.tenant ?? "")
  const ahora = Date.now()
  const mapa = (globalForTope.__relojTopeRevisado ??= new Map())
  const ultima = mapa.get(tenant) ?? 0
  if (ahora - ultima < 60_000) return
  mapa.set(tenant, ahora)
  try {
    const conteo = await client.query(
      "SELECT count(*)::int AS count FROM reloj_registros"
    )
    if (Number(conteo.rows[0]?.count ?? 0) > RELOJ_REGISTROS_MAX) {
      await client.query("SELECT podar_reloj_registros($1)", [RELOJ_REGISTROS_MAX])
    }
  } catch {
    // Best-effort: la bitácora sigue funcionando sin poda.
  }
}

/**
 * Registra un acceso por QR en UNA transacción: dedupe de redelivery por
 * `message_id` → fila del token con `FOR UPDATE` → punto activo → vigente →
 * tope de usos → sin registro previo de ese teléfono con ese código →
 * intervalo mínimo de 60 s por teléfono → INSERT + `usos + 1`. Devuelve un
 * resultado discriminado; jamás lanza por reglas de negocio (solo por fallo
 * de infraestructura, que el gateway traduce a aviso honesto).
 */
export async function registrarPorQr(
  input: RegistrarPorQrInput
): Promise<ResultadoRegistroQr> {
  const token = typeof input.token === "string" ? input.token.trim() : ""
  if (!esTokenReloj(token)) {
    return { tipo: "invalido", motivo: "desconocido" }
  }
  const phone = input.phone.replace(/\D+/g, "")
  const pushName = acotarPushName(input.pushName)
  const username = acotarUsername(input.username)
  const messageId = acotarMessageId(input.messageId)

  const resultado = await withTransaction(
    async (client): Promise<ResultadoRegistroQr> => {
      // Redelivery de Baileys (misma foto reenviada): ya quedó registrado.
      if (messageId !== null) {
        const repetido = await client.query(
          `SELECT id FROM reloj_registros
            WHERE message_id = $1
            LIMIT 1`,
          [messageId]
        )
        if (repetido.rows.length > 0) return { tipo: "ya_registrado" }
      }

      const filaToken = await client.query(
        `SELECT t.id, t.token, t.emitido_at, t.expira_at, t.usos,
                t.punto_acceso_id,
                p.activo AS punto_activo,
                p.nombre AS punto_nombre,
                p.lat AS punto_lat,
                p.lng AS punto_lng
           FROM reloj_tokens t
           JOIN reloj_puntos_acceso p ON p.id = t.punto_acceso_id
          WHERE t.token = $1
          LIMIT 1
          FOR UPDATE OF t`,
        [token]
      )
      const fila = filaToken.rows[0] as
        | {
            id: unknown
            punto_acceso_id: unknown
            emitido_at: unknown
            expira_at: unknown
            usos: unknown
            punto_activo: unknown
            punto_nombre: unknown
            punto_lat: unknown
            punto_lng: unknown
          }
        | undefined
      if (!fila) return { tipo: "invalido", motivo: "desconocido" }
      if (fila.punto_activo !== true) {
        return { tipo: "invalido", motivo: "punto_inactivo" }
      }
      if (new Date(String(fila.expira_at)).getTime() <= Date.now()) {
        return { tipo: "vencido" }
      }
      if (Number(fila.usos) >= RELOJ_TOKEN_USOS_MAX) {
        return { tipo: "agotado" }
      }

      const repetido = await client.query(
        `SELECT id FROM reloj_registros
          WHERE token = $1 AND phone = $2
          LIMIT 1`,
        [token, phone]
      )
      if (repetido.rows.length > 0) return { tipo: "ya_registrado" }

      const segundos = await segundosDesdeUltimoRegistro(client, phone)
      if (
        segundos !== null &&
        segundos * 1000 < RELOJ_INTERVALO_MIN_MS
      ) {
        return { tipo: "muy_pronto" }
      }

      const lat =
        fila.punto_lat === null || fila.punto_lat === undefined
          ? null
          : Number(fila.punto_lat)
      const lng =
        fila.punto_lng === null || fila.punto_lng === undefined
          ? null
          : Number(fila.punto_lng)

      try {
        const insertado = await client.query(
          `INSERT INTO reloj_registros
             (punto_acceso_id, metodo, token, qr_emitido_at, user_id, phone,
              push_name, username, lat, lng, message_id)
           VALUES ($1::uuid, 'qr', $2, $3, $4::uuid, $5, $6, $7, $8, $9, $10)
           RETURNING id, registrado_at`,
          [
            String(fila.punto_acceso_id),
            token,
            new Date(String(fila.emitido_at)).toISOString(),
            input.userId,
            phone,
            pushName,
            username,
            lat,
            lng,
            messageId,
          ]
        )
        await client.query(
          "UPDATE reloj_tokens SET usos = usos + 1 WHERE id = $1::uuid",
          [String(fila.id)]
        )
        await revisarTopeRegistros(client)
        const row = insertado.rows[0] as
          | { id: unknown; registrado_at: unknown }
          | undefined
        if (!row) throw new Error("reloj_registro_sin_fila")
        const id = String(row.id)
        return {
          tipo: "registrado",
          id,
          folio: folioCorto(id),
          punto: String(fila.punto_nombre),
          registradoAt: new Date(String(row.registrado_at)).toISOString(),
        }
      } catch (error) {
        // Carrera: otro turno del mismo teléfono ganó el índice único.
        if ((error as { code?: string }).code === "23505") {
          return { tipo: "ya_registrado" }
        }
        throw error
      }
    }
  )

  if (resultado.tipo === "registrado") notificarRelojCambiado()
  return resultado
}

export type ResultadoRegistroUbicacion =
  | { tipo: "registrado"; id: string }
  | { tipo: "omitido"; motivo: "sin_reloj" | "muy_pronto" | "duplicada" }

export interface RegistrarPorUbicacionInput {
  phone: string
  userId: string
  pushName?: string | null
  username?: string | null
  messageId?: string | null
  lat: number
  lng: number
  precisionM?: number | null
}

/**
 * Registra un acceso POR UBICACIÓN (registro libre, sin punto de acceso):
 * solo si el tenant tiene ≥ 1 punto activo (si no usa el reloj, se omite),
 * con el intervalo mínimo de 60 s por teléfono y dedupe de redelivery por
 * `message_id`. Silencioso por diseño: el gateway no cambia la confirmación
 * de ubicación que ya recibe el trabajador.
 */
export async function registrarPorUbicacion(
  input: RegistrarPorUbicacionInput
): Promise<ResultadoRegistroUbicacion> {
  const phone = input.phone.replace(/\D+/g, "")
  const pushName = acotarPushName(input.pushName)
  const username = acotarUsername(input.username)
  const messageId = acotarMessageId(input.messageId)
  const lat = Number(input.lat)
  const lng = Number(input.lng)
  const precisionM =
    typeof input.precisionM === "number" && Number.isFinite(input.precisionM) && input.precisionM >= 0
      ? Math.trunc(input.precisionM)
      : null

  const resultado = await withTransaction(
    async (client): Promise<ResultadoRegistroUbicacion> => {
      await client.query(
        `SELECT pg_advisory_xact_lock(
           hashtextextended(COALESCE(current_setting('app.tenant_id', true), ''), 0)
         )`
      )
      const usaReloj = await client.query(
        "SELECT EXISTS (SELECT 1 FROM reloj_puntos_acceso WHERE activo) AS activo"
      )
      if (usaReloj.rows[0]?.activo !== true) {
        return { tipo: "omitido", motivo: "sin_reloj" }
      }
      if (messageId !== null) {
        const repetido = await client.query(
          `SELECT id FROM reloj_registros
            WHERE message_id = $1
            LIMIT 1`,
          [messageId]
        )
        if (repetido.rows.length > 0) {
          return { tipo: "omitido", motivo: "duplicada" }
        }
      }
      const segundos = await segundosDesdeUltimoRegistro(client, phone)
      if (segundos !== null && segundos * 1000 < RELOJ_INTERVALO_MIN_MS) {
        return { tipo: "omitido", motivo: "muy_pronto" }
      }
      const insertado = await client.query(
        `INSERT INTO reloj_registros
           (metodo, user_id, phone, push_name, username, lat, lng,
            precision_m, message_id)
         VALUES ('ubicacion', $1::uuid, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (tenant_id, message_id)
           WHERE message_id IS NOT NULL
         DO NOTHING
         RETURNING id, registrado_at`,
        [input.userId, phone, pushName, username, lat, lng, precisionM, messageId]
      )
      if (insertado.rows.length === 0) {
        return { tipo: "omitido", motivo: "duplicada" }
      }
      await revisarTopeRegistros(client)
      return { tipo: "registrado", id: String(insertado.rows[0].id) }
    }
  )

  if (resultado.tipo === "registrado") notificarRelojCambiado()
  return resultado
}

/* -------------------------------- bitácora -------------------------------- */

export interface OpcionesBitacora {
  limit?: number
  offset?: number
  /** null = todo el tenant (propietario); uuid = solo ese usuario (sucursal). */
  soloUserId?: string | null
  /**
   * Tope del clamp del limit (default RELOJ_LISTA_MAX). Solo el PDF lo
   * sube (RELOJ_PDF_MAX_FILAS): la UI jamás pide más que el listado.
   */
  limitMax?: number
}

interface BitacoraRow {
  id: string
  metodo: string
  registrado_at: Date | string
  user_id: string
  phone: string
  push_name: string | null
  username: string | null
  punto_acceso_id: string | null
  punto_nombre: string | null
  punto_codigo: string | null
  lat: number | string | null
  lng: number | string | null
  precision_m: number | string | null
  qr_emitido_at: Date | string | null
}

function condicionesBitacora(
  filtros: FiltrosBitacoraNormalizados,
  opciones: OpcionesBitacora,
  params: unknown[]
): string[] {
  const condiciones: string[] = []
  const p = (valor: unknown): string => `$${params.push(valor)}`

  if (filtros.nombre) {
    // REGLA de la casa: el valor SIEMPRE por placeholder (p()) — el patrón
    // con % interpolado directo rompe el SQL («syntax error at or near "%"»).
    const patron = p(`%${filtros.nombre.replace(/[\\%_]/g, (m) => `\\${m}`)}%`)
    condiciones.push(`(r.push_name ILIKE ${patron} OR r.username ILIKE ${patron})`)
  }
  if (filtros.desdeIso) condiciones.push(`r.registrado_at >= ${p(filtros.desdeIso)}`)
  if (filtros.hastaIso) condiciones.push(`r.registrado_at < ${p(filtros.hastaIso)}`)
  if (filtros.puntoId) condiciones.push(`r.punto_acceso_id = ${p(filtros.puntoId)}::uuid`)
  if (filtros.metodo) condiciones.push(`r.metodo = ${p(filtros.metodo)}`)
  if (opciones.soloUserId) {
    condiciones.push(`r.user_id = ${p(opciones.soloUserId)}::uuid`)
  }
  return condiciones
}

/**
 * Lista la bitácora con filtros ya normalizados (RLS acota por tenant).
 * `soloUserId` acota a los registros de una sola cuenta (sucursal).
 */
export async function listarBitacora(
  filtros: FiltrosBitacoraNormalizados,
  opciones: OpcionesBitacora = {}
): Promise<FilaBitacora[]> {
  const params: unknown[] = []
  const condiciones = condicionesBitacora(filtros, opciones, params)

  const bruto = Number.isFinite(opciones.limit)
    ? Math.trunc(opciones.limit as number)
    : RELOJ_LISTA_DEFAULT
  const tope = opciones.limitMax ?? RELOJ_LISTA_MAX
  const limit = Math.min(Math.max(bruto, 1), Math.max(1, tope))
  const offset = Math.max(0, Math.trunc(Number(opciones.offset) || 0))

  const result = await pool.query<BitacoraRow>(
    `SELECT r.id, r.metodo, r.registrado_at, r.user_id, r.phone,
            r.push_name, r.username, r.punto_acceso_id,
            p.nombre AS punto_nombre, p.codigo AS punto_codigo,
            r.lat, r.lng, r.precision_m, r.qr_emitido_at
       FROM reloj_registros r
       LEFT JOIN reloj_puntos_acceso p ON p.id = r.punto_acceso_id
      ${condiciones.length > 0 ? `WHERE ${condiciones.join(" AND ")}` : ""}
      ORDER BY r.registrado_at DESC, r.id DESC
      LIMIT ${`$${params.push(limit)}`} OFFSET ${`$${params.push(offset)}`}`,
    params
  )
  return result.rows.map((row) =>
    filaBitacoraDe({
      id: row.id,
      metodo: row.metodo === "ubicacion" ? "ubicacion" : "qr",
      registrado_at: row.registrado_at,
      user_id: row.user_id,
      username: row.username,
      phone: row.phone,
      push_name: row.push_name,
      punto_id: row.punto_acceso_id,
      punto_nombre: row.punto_nombre,
      punto_codigo: row.punto_codigo,
      lat: row.lat,
      lng: row.lng,
      precision_m: row.precision_m,
      qr_emitido_at: row.qr_emitido_at,
    })
  )
}

/** Total de filas que produce el mismo filtro (paginación y avisos). */
export async function contarBitacora(
  filtros: FiltrosBitacoraNormalizados,
  opciones: OpcionesBitacora = {}
): Promise<number> {
  const params: unknown[] = []
  const condiciones = condicionesBitacora(filtros, opciones, params)
  const result = await pool.query<{ count: number }>(
    `SELECT count(*)::int AS count
       FROM reloj_registros r
      ${condiciones.length > 0 ? `WHERE ${condiciones.join(" AND ")}` : ""}`,
    params
  )
  return Number(result.rows[0]?.count ?? 0)
}

/** Total de registros del tenant (aviso del 80 % del tope). */
export async function contarRegistrosTenant(): Promise<number> {
  const result = await pool.query<{ count: number }>(
    "SELECT count(*)::int AS count FROM reloj_registros"
  )
  return Number(result.rows[0]?.count ?? 0)
}

/** Filas para el PDF (propietario), acotadas al tope del documento. */
export async function filasParaPdf(
  filtros: FiltrosBitacoraNormalizados,
  maxFilas: number
): Promise<{ filas: FilaBitacora[]; total: number }> {
  const total = await contarBitacora(filtros)
  const filas = await listarBitacora(filtros, {
    limit: maxFilas,
    limitMax: maxFilas,
  })
  return { filas, total }
}

/** Tiempo real: las pantallas de bitácora refrescan en vivo. */
function notificarRelojCambiado(): void {
  import("@/server/realtime/bus")
    .then(({ publishRealtimeDetached }) =>
      publishRealtimeDetached({ kind: "reloj_checador" })
    )
    .catch(() => undefined)
}
