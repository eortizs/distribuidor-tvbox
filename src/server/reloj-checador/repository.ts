import { pool, withTransaction } from "@/server/db"
import { AppError } from "@/server/umejson/types"
import { insertarRegistroConCadena } from "@/server/reloj-checador/cadena"
import {
  RELOJ_INTERVALO_MIN_MS,
  RELOJ_LISTA_DEFAULT,
  RELOJ_LISTA_MAX,
  RELOJ_PUNTOS_MAX,
  RELOJ_REGISTROS_MAX,
  RELOJ_TIPO_DUPLICADO_MS,
  RELOJ_UBICACION_ENFRIAMIENTO_MS,
  elegirPuntoCercano,
  filaBitacoraDe,
  folioCorto,
  generarCodigoPunto,
  puntoMasCercano,
  type FilaBitacora,
  type FiltrosBitacoraNormalizados,
  type MetodoRegistro,
  type PuntoCandidato,
  type PuntoCercanoInfo,
  type PuntoInputValido,
  type TipoRegistro,
} from "@/lib/reloj-checador"

/*
 * Repositorio del «Reloj checador» versión LITE (ENTRADA/SALIDA): puntos de
 * acceso (con geocerca OBLIGATORIA para activar) y bitácora de registros.
 * Todo corre bajo RLS (el tenant sale del contexto ALS: el gateway corre el
 * entrante bajo `runWithTenant` y las rutas API bajo la sesión del usuario).
 * Las escrituras de registros aplican los topes en transacción con advisory
 * lock por tenant y publican el evento realtime `reloj_checador` SIEMPRE
 * tras el COMMIT.
 *
 * ENTRADA/SALIDA (plan reloj-checador-entrada-salida-ubicacion; el QR y sus
 * tokens fueron RETIRADOS del panel — Pro los comparte desde
 * /home/peoplecheck-pro):
 *   - `registrarPorPalabra`: el trabajador comparte su UBICACIÓN EN TIEMPO
 *     REAL (≤ 15 min) y escribe ENTRADA o SALIDA; el servidor registra en el
 *     punto activo con coordenadas más cercano dentro de su radio (geocerca
 *     bloqueante), con intervalo de 60 s por teléfono y duplicado del mismo
 *     tipo en 15 min;
 *   - `registrarPorUbicacion` es SOLO de Pro (API de dispositivos): punto
 *     más cercano dentro del radio, 1 vez por sesión y 1 vez cada 2 h por
 *     (teléfono, punto, tipo) — la app puede mandar `tipo` (entrada/salida)
 *     y el enfriamiento se acota AL MISMO tipo;
 *   - `registrarManual` cubre los casos sin GPS con motivo y tipo.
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

/* ------------------------------- registros -------------------------------- */

/** Resultados que comparten los registros por UBICACIÓN (Pro y palabra Lite). */
type ResultadoRegistroComun =
  | {
      tipo: "registrado"
      id: string
      folio: string
      punto: string
      /** Distancia medida al punto (siempre presente: la geocerca es bloqueante). */
      distanciaM: number | null
      registradoAt: string
    }
  | { tipo: "ya_registrado" }
  | { tipo: "muy_pronto" }

/** Resultados que SOLO produce el registro por UBICACIÓN SOLA (Pro, sin tipo). */
export type ResultadoRegistroUbicacion =
  | ResultadoRegistroComun
  | { tipo: "sin_punto"; cercano: PuntoCercanoInfo | null }
  | { tipo: "enfriamiento"; minutos: number; punto: string }

/** Resultados del registro por PALABRA (ENTRADA/SALIDA, flujo Lite). */
export type ResultadoRegistroPalabra =
  | {
      tipo: "registrado"
      /** La palabra registrada (ENTRADA o SALIDA). */
      palabra: TipoRegistro
      id: string
      folio: string
      punto: string
      /** Distancia medida al punto (siempre presente: la geocerca es bloqueante). */
      distanciaM: number | null
      registradoAt: string
    }
  | { tipo: "ya_registrado" }
  | { tipo: "muy_pronto" }
  | {
      tipo: "duplicado"
      /** El tipo repetido dentro de la ventana de 15 min. */
      palabra: TipoRegistro
      minutos: number
    }
  | { tipo: "sin_punto"; cercano: PuntoCercanoInfo | null }

interface RegistroPalabraInput {
  /** La palabra interpretada por `parsePalabraRegistro` en el gateway. */
  tipo: TipoRegistro
  phone: string
  userId: string
  /** Coordenadas de la UBICACIÓN EN VIVO vigente (obligatorias: el gateway
   * responde la guía cuando no las hay). */
  lat: number
  lng: number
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
 * Registra un acceso por PALABRA (ENTRADA/SALIDA) en UNA transacción:
 * dedupe de redelivery por `message_id` → candidatos (activos, con
 * coordenadas) → `elegirPuntoCercano` (radio + tolerancia del GPS;
 * geocerca BLOQUEANTE: fuera → `sin_punto` con el más cercano) → ÚLTIMO
 * registro del teléfono: hace < 60 s → `muy_pronto`; mismo tipo hace <
 * 15 min → `duplicado` (sin alternancia: el tipo contrario se registra) →
 * INSERT `metodo='ubicacion'`, `nivel='simple'`, `tipo`, token NULL, coords
 * DEL TRABAJADOR con su distancia/radio. Publica el evento realtime tras el
 * COMMIT. Jamás lanza por reglas de negocio (solo por fallo de
 * infraestructura, que el gateway traduce a aviso honesto).
 */
export async function registrarPorPalabra(
  input: RegistroPalabraInput
): Promise<ResultadoRegistroPalabra> {
  const phone = input.phone.replace(/\D+/g, "")
  const pushName = acotarPushName(input.pushName)
  const username = acotarUsername(input.username)
  const messageId = acotarMessageId(input.messageId)
  const palabra = input.tipo

  const resultado = await withTransaction(
    async (client): Promise<ResultadoRegistroPalabra> => {
      // Redelivery de Baileys (mismo mensaje reenviado): ya quedó registrado.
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

      // ÚLTIMO registro del teléfono: intervalo mínimo de 60 s y duplicado
      // del MISMO tipo dentro de 15 min (el tipo contrario nunca es
      // duplicado: una SALIDA sin ENTRADA previa se registra).
      const ultimo = await client.query(
        `SELECT EXTRACT(EPOCH FROM (now() - registrado_at)) AS segundos, tipo
           FROM reloj_registros
          WHERE phone = $1
          ORDER BY registrado_at DESC
          LIMIT 1`,
        [phone]
      )
      const ultimaFila = ultimo.rows[0] as
        | { segundos: unknown; tipo: unknown }
        | undefined
      if (ultimaFila) {
        const ms = Number(ultimaFila.segundos ?? 0) * 1000
        if (ms < RELOJ_INTERVALO_MIN_MS) return { tipo: "muy_pronto" }
        if (
          (ultimaFila.tipo === "entrada" || ultimaFila.tipo === "salida") &&
          ultimaFila.tipo === palabra &&
          ms < RELOJ_TIPO_DUPLICADO_MS
        ) {
          return {
            tipo: "duplicado",
            palabra,
            minutos: Math.max(1, Math.ceil(ms / 60_000)),
          }
        }
      }

      try {
        const insertado = await insertarRegistroConCadena(client, {
          puntoId: punto.id,
          metodo: "ubicacion",
          nivel: "simple",
          tipo: palabra,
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
          palabra,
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

export interface RegistrarManualInput {
  /** Cuenta del TRABAJADOR a quien se registra el acceso. */
  userId: string
  puntoId: string
  motivo: string
  /** ENTRADA/SALIDA del registro manual (opcional; null = sin tipo). */
  tipo?: TipoRegistro | null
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
    // El tipo (ENTRADA/SALIDA) llega validado de la ruta; por omisión NULL.
    const insertado = await insertarRegistroConCadena(client, {
      puntoId: punto.id,
      metodo: "manual",
      nivel: null,
      tipo: input.tipo ?? null,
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
  /** ENTRADA/SALIDA que manda la app de Pro (opcional; null = sin tipo). */
  tipo?: TipoRegistro | null
  pushName?: string | null
  username?: string | null
  messageId?: string | null
}

/**
 * Registro por UBICACIÓN SOLA en UNA transacción (SOLO Pro, API de
 * dispositivos):
 * dedupe por `message_id` → candidatos (activos, con coordenadas) →
 * `elegirPuntoCercano` (radio + tolerancia del GPS) → sin punto →
 * `sin_punto` con el más cercano → enfriamiento de 2 h por (teléfono,
 * punto, tipo) contando SOLO registros `metodo='ubicacion'` — con `tipo`
 * la ventana se acota AL MISMO tipo, así que una entrada no bloquea la
 * salida del mismo turno → intervalo de 60 s
 * por teléfono → INSERT `metodo='ubicacion'`, `tipo` del input (o NULL),
 * token NULL, punto asignado y coords DEL TRABAJADOR con su distancia/radio.
 * Publica el evento realtime tras el COMMIT. Jamás lanza por reglas de
 * negocio.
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

      // Enfriamiento de 2 h por (teléfono, punto, tipo) SOLO por este
      // método: el flujo LITE (ENTRADA/SALIDA) no consume ni respeta esta
      // ventana y, con `tipo`, la ventana se acota AL MISMO tipo — una
      // entrada registrada por la app no bloquea la salida del mismo turno.
      const tipoRegistro = input.tipo ?? null
      const ultimoUbicacion = await client.query(
        `SELECT EXTRACT(EPOCH FROM (now() - max(registrado_at))) AS segundos
            FROM reloj_registros
           WHERE phone = $1 AND punto_acceso_id = $2::uuid AND metodo = 'ubicacion'
             AND tipo IS NOT DISTINCT FROM $3`,
        [phone, punto.id, tipoRegistro]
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
          tipo: tipoRegistro,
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
 * ubicación en vivo (palabra ENTRADA/SALIDA o la API de Pro).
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
  tipo: string | null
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
  if (filtros.tipo) condiciones.push(`r.tipo = ${p(filtros.tipo)}`)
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
    `SELECT r.id, r.metodo, r.tipo, r.registrado_at, r.user_id, r.phone,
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
