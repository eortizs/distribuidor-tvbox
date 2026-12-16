import { pool, withTransaction } from "@/server/db"
import { AppError } from "@/server/umejson/types"
import { insertarRegistroConCadena } from "@/server/reloj-checador/cadena"
import {
  RELOJ_INTERVALO_MIN_MS,
  RELOJ_LISTA_DEFAULT,
  RELOJ_LISTA_MAX,
  RELOJ_PUNTOS_MAX,
  RELOJ_REGISTROS_MAX,
  RELOJ_REUTILIZACION_MS,
  RELOJ_TOKEN_USOS_MAX,
  RELOJ_UBICACION_ENFRIAMIENTO_MS,
  RELOJ_VIGENCIA_MS,
  distanciaMetros,
  elegirPuntoCercano,
  esTokenReloj,
  filaBitacoraDe,
  folioCorto,
  generarCodigoPunto,
  generarTokenReloj,
  puntoMasCercano,
  type FilaBitacora,
  type FiltrosBitacoraNormalizados,
  type MetodoRegistro,
  type PuntoCandidato,
  type PuntoCercanoInfo,
  type PuntoInputValido,
} from "@/lib/reloj-checador"

/*
 * Repositorio del «Reloj checador» versión LITE: puntos de acceso (con
 * geocerca opcional), tokens de QR y bitácora de registros. Todo corre bajo
 * RLS (el tenant sale del contexto ALS: el gateway corre el entrante bajo
 * `runWithTenant` y las rutas API bajo la sesión del usuario). Las escrituras
 * de tokens/registros aplican los topes en transacción con advisory lock por
 * tenant y publican el evento realtime `reloj_checador` SIEMPRE tras el
 * COMMIT.
 *
 * LITE (plan reloj-checador-lite; doble factor y blindado retirados):
 *   - el QR registra SOLO (la ubicación en vivo fresca del teléfono se
 *     guarda como EVIDENCIA —coords, precisión, distancia/radio incluso
 *     fuera del radio— y JAMÁS rechaza);
 *   - la ubicación en vivo SOLA registra en el punto activo con coordenadas
 *     más cercano dentro de su radio (`registrarPorUbicacion`: 1 vez por
 *     sesión de ubicación y 1 vez cada 2 h por punto);
 *   - `registrarManual` cubre los casos sin GPS con motivo.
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
  radioM: number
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
    radioM: Number(r.radio_m ?? 150),
    activo: r.activo === true,
    version: Number(r.version),
    createdAt: new Date(String(r.created_at)).toISOString(),
    updatedAt: new Date(String(r.updated_at)).toISOString(),
  }
}

// La columna `modo_validacion` de la tabla se conserva (Lite la deja en
// 'simple' por el CHECK; puerta abierta a Pro) y ya no viaja en los SELECT.
const PUNTO_COLUMNS =
  "id, codigo, nombre, lat, lng, radio_m, activo, version, created_at, updated_at"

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
              (codigo, nombre, lat, lng, radio_m, activo, created_by, updated_by)
            VALUES ($1, $2, $3, $4, $5, $6, $7::uuid, $7::uuid)
            RETURNING ${PUNTO_COLUMNS}`,
          [
            codigo,
            input.nombre,
            input.lat,
            input.lng,
            input.radioM,
            input.activo,
            userId,
          ]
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
            radio_m = $5,
            activo = $6,
            version = version + 1,
            updated_by = $7::uuid,
            updated_at = now()
      WHERE id = $1::uuid
        AND version = $8
      RETURNING ${PUNTO_COLUMNS}`,
    [id, input.nombre, input.lat, input.lng, input.radioM, input.activo, userId, version]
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
    // En Lite las coordenadas son opcionales: un punto sin ubicación sigue
    // emitiendo QR (solo el QR registra; la ubicación sola es para puntos
    // con coordenadas).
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
  | {
      tipo: "registrado"
      id: string
      folio: string
      punto: string
      /** Distancia medida (null sin coordenadas del punto o del trabajador). */
      distanciaM: number | null
      registradoAt: string
    }
  | { tipo: "ya_registrado" }
  | { tipo: "vencido" }
  | { tipo: "agotado" }
  | {
      tipo: "invalido"
      motivo: "desconocido" | "punto_inactivo"
    }
  | { tipo: "muy_pronto" }

/** Resultados que SOLO produce el registro por UBICACIÓN SOLA. */
export type ResultadoRegistroUbicacion =
  | ResultadoRegistroQr
  | { tipo: "sin_punto"; cercano: PuntoCercanoInfo | null }
  | { tipo: "enfriamiento"; minutos: number; punto: string }

export interface RegistrarPorQrInput {
  token: string
  phone: string
  userId: string
  /**
   * Coordenadas del trabajador (ubicación en vivo): EVIDENCIA opcional en
   * Lite — null registra igual y jamás rechaza.
   */
  lat: number | null
  lng: number | null
  /** Precisión del GPS del trabajador en metros (null si WhatsApp no la trae). */
  precisionM: number | null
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
 * Registra un acceso por QR en UNA transacción (Lite): dedupe de redelivery
 * por `message_id` → fila del token con `FOR UPDATE` → punto activo →
 * vigente → tope de usos → sin registro previo de ese teléfono con ese
 * código → intervalo mínimo de 60 s por teléfono → INSERT + `usos + 1`.
 *
 * Las coordenadas del trabajador son EVIDENCIA opcional: con coordenadas
 * del punto y del trabajador guarda distancia/radio (aunque quede fuera del
 * radio — la geocerca nunca rechaza por QR); sin ellas guarda NULL.
 *
 * Devuelve un resultado discriminado; jamás lanza por reglas de negocio
 * (solo por fallo de infraestructura, que el gateway traduce a aviso
 * honesto).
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
  const latTrabajador = input.lat === null ? null : Number(input.lat)
  const lngTrabajador = input.lng === null ? null : Number(input.lng)
  const conUbicacionTrabajador =
    latTrabajador !== null &&
    lngTrabajador !== null &&
    Number.isFinite(latTrabajador) &&
    Number.isFinite(lngTrabajador)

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
                p.lng AS punto_lng,
                p.radio_m AS punto_radio_m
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
            punto_radio_m: unknown
          }
        | undefined
      if (!fila) return { tipo: "invalido", motivo: "desconocido" }
      if (fila.punto_activo !== true) {
        return { tipo: "invalido", motivo: "punto_inactivo" }
      }
      const latPunto =
        fila.punto_lat === null || fila.punto_lat === undefined
          ? null
          : Number(fila.punto_lat)
      const lngPunto =
        fila.punto_lng === null || fila.punto_lng === undefined
          ? null
          : Number(fila.punto_lng)
      const puntoConCoordenadas = latPunto !== null && lngPunto !== null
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

      // Evidencia de geocerca: solo con coordenadas del punto Y del
      // trabajador. En Lite JAMÁS rechaza por ubicación — la distancia y el
      // radio del punto quedan como dato de la bitácora.
      let distanciaM: number | null = null
      let radioM: number | null = null
      if (puntoConCoordenadas && conUbicacionTrabajador) {
        const medida = distanciaMetros(
          latTrabajador as number,
          lngTrabajador as number,
          latPunto as number,
          lngPunto as number
        )
        radioM = Number(fila.punto_radio_m ?? 150)
        distanciaM = medida
      }

      try {
        const insertado = await insertarRegistroConCadena(client, {
          puntoId: String(fila.punto_acceso_id),
          metodo: "qr",
          nivel: "simple",
          token,
          qrEmitidoAt: new Date(String(fila.emitido_at)).toISOString(),
          userId: input.userId,
          phone,
          pushName,
          username,
          lat: conUbicacionTrabajador ? latTrabajador : null,
          lng: conUbicacionTrabajador ? lngTrabajador : null,
          precisionM: input.precisionM,
          altitudM: null,
          distanciaM,
          radioAplicadoM: radioM,
          messageId,
          motivoManual: null,
          registradoPor: null,
          ipPais: null,
          ipLat: null,
          ipLng: null,
          ipDistanciaM: null,
          anomalias: [],
          selfieSha256: null,
        })
        await client.query(
          "UPDATE reloj_tokens SET usos = usos + 1 WHERE id = $1::uuid",
          [String(fila.id)]
        )
        await revisarTopeRegistros(client)
        return {
          tipo: "registrado",
          id: insertado.id,
          folio: folioCorto(insertado.id),
          punto: String(fila.punto_nombre),
          distanciaM,
          registradoAt: insertado.registradoAt,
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

export interface RegistrarManualInput {
  /** Cuenta del TRABAJADOR a quien se registra el acceso. */
  userId: string
  puntoId: string
  motivo: string
  /** Cuenta del PROPIETARIO que registra a mano (`registrado_por`). */
  autorId: string
}

export interface ResultadoRegistroManual {
  id: string
  folio: string
  punto: string
  registradoAt: string
}

/**
 * Registro MANUAL del propietario (casos sin GPS): INSERT `metodo='manual'`,
 * token NULL, coords NULL, motivo obligatorio y `registrado_por` = autor.
 * Sin intervalo ni tope de usos. 404 sin oráculo para punto o trabajador
 * ajenos (RLS); el usuario ajeno se re-checa aquí aunque la ruta ya validó
 * la fuente de destinatarios del post-it (defensa en profundidad).
 */
export async function registrarManual(
  input: RegistrarManualInput
): Promise<ResultadoRegistroManual> {
  const punto = await obtenerPunto(input.puntoId)
  if (!punto) {
    throw new AppError(404, "not_found", "El punto de acceso no existe.")
  }
  const resultado = await withTransaction(async (client) => {
    const trabajador = await client.query(
      `SELECT whatsapp_phone FROM users WHERE id = $1::uuid AND whatsapp_phone IS NOT NULL LIMIT 1`,
      [input.userId]
    )
    const phone = (trabajador.rows[0] as { whatsapp_phone?: unknown } | undefined)
      ?.whatsapp_phone
    if (typeof phone !== "string" || phone.length === 0) {
      throw new AppError(
        404,
        "not_found",
        "El trabajador indicado no existe o no tiene WhatsApp registrado."
      )
    }
    // El registro manual no valida ningún factor: nivel NULL (histórico).
    const insertado = await insertarRegistroConCadena(client, {
      puntoId: punto.id,
      metodo: "manual",
      nivel: null,
      token: null,
      qrEmitidoAt: null,
      userId: input.userId,
      phone: phone.replace(/\D+/g, ""),
      pushName: null,
      username: null,
      lat: null,
      lng: null,
      precisionM: null,
      altitudM: null,
      distanciaM: null,
      radioAplicadoM: null,
      messageId: null,
      motivoManual: input.motivo,
      registradoPor: input.autorId,
      ipPais: null,
      ipLat: null,
      ipLng: null,
      ipDistanciaM: null,
      anomalias: [],
      selfieSha256: null,
    })
    await revisarTopeRegistros(client)
    return insertado
  })
  notificarRelojCambiado()
  return {
    id: resultado.id,
    folio: folioCorto(resultado.id),
    punto: punto.nombre,
    registradoAt: resultado.registradoAt,
  }
}

export interface RegistrarPorUbicacionInput {
  phone: string
  userId: string
  lat: number
  lng: number
  precisionM: number | null
  pushName?: string | null
  username?: string | null
  messageId?: string | null
}

/**
 * Registro por UBICACIÓN SOLA en UNA transacción:
 * dedupe por `message_id` → candidatos (activos, con coordenadas) →
 * `elegirPuntoCercano` (radio + tolerancia del GPS) → sin punto →
 * `sin_punto` con el más cercano → enfriamiento de 2 h por (teléfono,
 * punto) contando SOLO registros `metodo='ubicacion'` → intervalo de 60 s
 * por teléfono → INSERT `metodo='ubicacion'`, token NULL, punto asignado y
 * coords DEL TRABAJADOR con su distancia/radio. Publica el evento realtime
 * tras el COMMIT. Jamás lanza por reglas de negocio.
 */
export async function registrarPorUbicacion(
  input: RegistrarPorUbicacionInput
): Promise<ResultadoRegistroUbicacion> {
  const phone = input.phone.replace(/\D+/g, "")
  const pushName = acotarPushName(input.pushName)
  const username = acotarUsername(input.username)
  const messageId = acotarMessageId(input.messageId)

  const resultado = await withTransaction(
    async (client): Promise<ResultadoRegistroUbicacion> => {
      // Redelivery de la misma ubicación: ya quedó registrada.
      if (messageId !== null) {
        const repetido = await client.query(
          `SELECT id FROM reloj_registros
            WHERE message_id = $1
            LIMIT 1`,
          [messageId]
        )
        if (repetido.rows.length > 0) return { tipo: "ya_registrado" }
      }

      const candidatos = await client.query(
        `SELECT id, nombre, lat, lng, radio_m
            FROM reloj_puntos_acceso
           WHERE activo
             AND lat IS NOT NULL AND lng IS NOT NULL`
      )
      const lista: PuntoCandidato[] = candidatos.rows.map((row) => {
        const r = row as Record<string, unknown>
        return {
          id: String(r.id),
          nombre: String(r.nombre),
          lat: r.lat === null || r.lat === undefined ? null : Number(r.lat),
          lng: r.lng === null || r.lng === undefined ? null : Number(r.lng),
          radioM: Number(r.radio_m ?? 150),
          activo: true,
        }
      })
      const elegido = elegirPuntoCercano(
        lista,
        input.lat,
        input.lng,
        input.precisionM
      )
      if (!elegido) {
        const cercano = puntoMasCercano(lista, input.lat, input.lng)
        return { tipo: "sin_punto", cercano }
      }
      const punto = elegido.punto

      // Enfriamiento de 2 h por (teléfono, punto) SOLO por este método:
      // el QR no consume (ni respeta) esta ventana.
      const ultimoUbicacion = await client.query(
        `SELECT EXTRACT(EPOCH FROM (now() - max(registrado_at))) AS segundos
           FROM reloj_registros
          WHERE phone = $1 AND punto_acceso_id = $2::uuid AND metodo = 'ubicacion'`,
        [phone, punto.id]
      )
      const segundosUbicacion = ultimoUbicacion.rows[0]?.segundos
      if (
        segundosUbicacion !== null &&
        segundosUbicacion !== undefined &&
        Number(segundosUbicacion) * 1000 < RELOJ_UBICACION_ENFRIAMIENTO_MS
      ) {
        const restanteMs =
          RELOJ_UBICACION_ENFRIAMIENTO_MS - Number(segundosUbicacion) * 1000
        return {
          tipo: "enfriamiento",
          minutos: Math.max(1, Math.ceil(restanteMs / 60_000)),
          punto: punto.nombre,
        }
      }

      const segundos = await segundosDesdeUltimoRegistro(client, phone)
      if (
        segundos !== null &&
        segundos * 1000 < RELOJ_INTERVALO_MIN_MS
      ) {
        return { tipo: "muy_pronto" }
      }

      try {
        const insertado = await insertarRegistroConCadena(client, {
          puntoId: punto.id,
          metodo: "ubicacion",
          nivel: "simple",
          token: null,
          qrEmitidoAt: null,
          userId: input.userId,
          phone,
          pushName,
          username,
          lat: input.lat,
          lng: input.lng,
          precisionM: input.precisionM,
          altitudM: null,
          distanciaM: elegido.distanciaM,
          radioAplicadoM: punto.radioM,
          messageId,
          motivoManual: null,
          registradoPor: null,
          ipPais: null,
          ipLat: null,
          ipLng: null,
          ipDistanciaM: null,
          anomalias: [],
          selfieSha256: null,
        })
        await revisarTopeRegistros(client)
        return {
          tipo: "registrado",
          id: insertado.id,
          folio: folioCorto(insertado.id),
          punto: punto.nombre,
          distanciaM: elegido.distanciaM,
          registradoAt: insertado.registradoAt,
        }
      } catch (error) {
        // Carrera de redelivery: otro turno insertó el mismo message_id.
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

/**
 * Resumen de puntos ACTIVOS: `total` = «el tenant usa el reloj» (pista de
 * ubicación suelta) y `conCoordenadas` = hay puntos que registran con la
 * ubicación en vivo sola.
 */
export async function resumenPuntosActivos(): Promise<{
  total: number
  conCoordenadas: number
}> {
  const result = await pool.query(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE lat IS NOT NULL AND lng IS NOT NULL)::int AS con_coordenadas
       FROM reloj_puntos_acceso
      WHERE activo`
  )
  const row = (result.rows[0] ?? {}) as Record<string, unknown>
  return {
    total: Number(row.total ?? 0),
    conCoordenadas: Number(row.con_coordenadas ?? 0),
  }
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
  metodo: MetodoRegistro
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
  distancia_m: number | string | null
  radio_aplicado_m: number | string | null
  motivo_manual: string | null
  qr_emitido_at: Date | string | null
  nivel: string | null
  anomalias: unknown
  hash: string | null
  ip_pais: string | null
  ip_distancia_m: number | string | null
  altitud_m: number | string | null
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
  if (filtros.soloAnomalias) {
    condiciones.push("cardinality(r.anomalias) > 0")
  }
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
            r.lat, r.lng, r.precision_m, r.distancia_m, r.radio_aplicado_m,
            r.motivo_manual, r.qr_emitido_at,
            r.nivel, r.anomalias, r.hash,
            r.ip_pais, r.ip_distancia_m, r.altitud_m
       FROM reloj_registros r
       LEFT JOIN reloj_puntos_acceso p ON p.id = r.punto_acceso_id
      ${condiciones.length > 0 ? `WHERE ${condiciones.join(" AND ")}` : ""}
      ORDER BY r.registrado_at DESC, r.id DESC
      LIMIT ${`$${params.push(limit)}`} OFFSET ${`$${params.push(offset)}`}`,
    params
  )
  return result.rows.map((row) => filaBitacoraDe(row))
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
