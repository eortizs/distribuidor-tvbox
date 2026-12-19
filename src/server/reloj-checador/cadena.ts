import { createHash, randomUUID } from "node:crypto"

import { pool } from "@/server/db"
import {
  centesimasAltitud,
  microGrados,
  type MetodoRegistro,
  type NivelRegistro,
  type TipoRegistro,
} from "@/lib/reloj-checador"

/*
 * Cadena de integridad de la bitácora del reloj checador: cada registro
 * lleva su sha256 encadenado con el del anterior y el ancla vive en
 * `reloj_cadena` (una fila por tenant), de modo que la poda de la bitácora
 * no rompe la verificación — solo hace avanzar el ancla
 * (podar_reloj_registros la actualiza dentro de la poda). Se conserva
 * íntegra en la versión LITE (plan reloj-checador-lite): QR, ubicación y
 * registro manual pasan por aquí.
 *
 * FORMATO (contrato compartido con el backfill SQL de
 * db/reloj-checador-blindado-schema.sql — cambiarlo invalida TODA la
 * cadena): los enteros de coordenadas/altitud se redondean con
 * floor(x + 0.5), el ÚNICO redondeo bit-exact idéntico en PostgreSQL y
 * TypeScript; `registrado_at` se guarda SIEMPRE con precisión de
 * milisegundos (el insert toma now() del servidor, lo formatea ISO ms y lo
 * reinserta) para que `to_char(...'MS"Z"')` y `Date.toISOString()`
 * produzcan el mismo string.
 *
 * Todos los escritores de `reloj_registros` pasan por
 * `insertarRegistroConCadena`: bloquea la fila del ancla (FOR UPDATE), toma
 * now() del servidor, genera el uuid en Node, calcula el hash, inserta y
 * actualiza el ancla. Orden de locks: recurso específico (token/enlace)
 * PRIMERO, cadena después.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Cliente de transacción (mismo tipo lógico que `withTransaction`). */
export interface ClienteTx {
  query: (text: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>
}

/** Datos que entran al hash (exactamente los del formato compartido). */
export interface DatosParaHash {
  tenantId: string
  registroId: string
  userId: string
  phone: string
  metodo: MetodoRegistro
  nivel: NivelRegistro | null
  puntoId: string | null
  token: string | null
  lat: number | null
  lng: number | null
  precisionM: number | null
  altitudM: number | null
  distanciaM: number | null
  /** ISO UTC con milisegundos (misma forma que `Date.toISOString()`). */
  registradoAt: string
  selfieSha256: string | null
}

function texto(valor: string | null): string {
  return valor === null || valor === undefined ? "" : String(valor)
}

/**
 * Cadena canónica `v1|...` de un registro. Los valores jamás contienen «|»
 * (uuids, dígitos, literales fijos, enteros e ISO).
 */
export function canonicalDeHash(datos: DatosParaHash): string {
  return [
    "v1",
    texto(datos.tenantId),
    texto(datos.registroId),
    texto(datos.userId),
    texto(datos.phone),
    texto(datos.metodo),
    texto(datos.nivel),
    texto(datos.puntoId),
    texto(datos.token),
    datos.lat === null ? "" : String(microGrados(datos.lat)),
    datos.lng === null ? "" : String(microGrados(datos.lng)),
    datos.precisionM === null || datos.precisionM === undefined
      ? ""
      : String(Math.trunc(datos.precisionM)),
    datos.altitudM === null || datos.altitudM === undefined
      ? ""
      : String(centesimasAltitud(datos.altitudM)),
    datos.distanciaM === null || datos.distanciaM === undefined
      ? ""
      : String(Math.trunc(datos.distanciaM)),
    texto(datos.registradoAt),
    texto(datos.selfieSha256),
  ].join("|")
}

/** sha256 hex de la cadena canónica + el hash del registro anterior. */
export function hashRegistro(
  datos: DatosParaHash,
  hashAnterior: string | null
): string {
  const canon = `${canonicalDeHash(datos)}|${texto(hashAnterior)}`
  return createHash("sha256").update(canon, "utf8").digest("hex")
}

/** Entrada de `insertarRegistroConCadena` (todo lo que se persiste). */
export interface RegistroConCadena
  extends Omit<DatosParaHash, "tenantId" | "registroId" | "registradoAt"> {
  /** Tipo ENTRADA/SALIDA del flujo Lite; NULL = histórico, manual o Pro.
   * NO entra al canon del hash (el canon no cambia de formato). */
  tipo: TipoRegistro | null
  qrEmitidoAt: Date | string | null
  radioAplicadoM: number | null
  messageId: string | null
  pushName: string | null
  username: string | null
  motivoManual: string | null
  registradoPor: string | null
  ipPais: string | null
  ipLat: number | null
  ipLng: number | null
  ipDistanciaM: number | null
  anomalias: string[]
}

export interface RegistroInsertado {
  id: string
  registradoAt: string
  hash: string
}

/**
 * Inserta un registro ENCADENADO en la transacción del escritor: crea el
 * ancla si falta, la bloquea (FOR UPDATE — exclusión mutua con la poda y
 * con otros escritores), toma now() del servidor, calcula el hash sobre el
 * ISO ms exacto que se inserta, y actualiza el ancla tras el INSERT.
 */
export async function insertarRegistroConCadena(
  client: ClienteTx,
  datos: RegistroConCadena
): Promise<RegistroInsertado> {
  const contexto = await client.query(
    "SELECT COALESCE(current_setting('app.tenant_id', true), '') AS tenant"
  )
  const tenantId = String(contexto.rows[0]?.tenant ?? "")
  if (!UUID_RE.test(tenantId)) {
    throw new Error("reloj_cadena_sin_tenant")
  }

  await client.query(
    `INSERT INTO reloj_cadena (tenant_id) VALUES ($1::uuid)
     ON CONFLICT (tenant_id) DO NOTHING`,
    [tenantId]
  )
  const ancla = await client.query(
    `SELECT ultimo_hash FROM reloj_cadena WHERE tenant_id = $1::uuid FOR UPDATE`,
    [tenantId]
  )
  const hashAnterior =
    ancla.rows[0]?.ultimo_hash === null || ancla.rows[0]?.ultimo_hash === undefined
      ? null
      : String(ancla.rows[0].ultimo_hash)

  const ahora = await client.query("SELECT now() AS ahora")
  const registradoAt = new Date(String(ahora.rows[0]?.ahora)).toISOString()
  const id = randomUUID()
  const hash = hashRegistro(
    {
      tenantId,
      registroId: id,
      userId: datos.userId,
      phone: datos.phone,
      metodo: datos.metodo,
      nivel: datos.nivel,
      puntoId: datos.puntoId,
      token: datos.token,
      lat: datos.lat,
      lng: datos.lng,
      precisionM: datos.precisionM,
      altitudM: datos.altitudM,
      distanciaM: datos.distanciaM,
      registradoAt,
      selfieSha256: datos.selfieSha256,
    },
    hashAnterior
  )

  await client.query(
    `INSERT INTO reloj_registros (
       id, registrado_at, punto_acceso_id, metodo, tipo, token, qr_emitido_at,
       user_id, phone, push_name, username, lat, lng, precision_m,
       altitud_m, distancia_m, radio_aplicado_m, message_id, motivo_manual,
       registrado_por, nivel,
       ip_pais, ip_lat, ip_lng, ip_distancia_m, anomalias,
       selfie_sha256, hash, hash_anterior
     ) VALUES (
       $1::uuid, $2::timestamptz, $3::uuid, $4, $29, $5, $6::timestamptz,
       $7::uuid, $8, $9, $10, $11, $12, $13,
       $14, $15, $16, $17, $18,
       $19::uuid, $20,
       $21, $22, $23, $24, $25::text[],
       $26, $27, $28
     )`,
    [
      id,
      registradoAt,
      datos.puntoId,
      datos.metodo,
      datos.token,
      datos.qrEmitidoAt === null
        ? null
        : new Date(String(datos.qrEmitidoAt)).toISOString(),
      datos.userId,
      datos.phone,
      datos.pushName,
      datos.username,
      datos.lat,
      datos.lng,
      datos.precisionM,
      datos.altitudM,
      datos.distanciaM,
      datos.radioAplicadoM,
      datos.messageId,
      datos.motivoManual,
      datos.registradoPor,
      datos.nivel,
      datos.ipPais,
      datos.ipLat,
      datos.ipLng,
      datos.ipDistanciaM,
      datos.anomalias,
      datos.selfieSha256,
      hash,
      hashAnterior,
      datos.tipo,
    ]
  )

  await client.query(
    `UPDATE reloj_cadena
        SET ultimo_id = $2::uuid,
            ultimo_hash = $3,
            total = total + 1,
            updated_at = now()
      WHERE tenant_id = $1::uuid`,
    [tenantId, id, hash]
  )

  return { id, registradoAt, hash }
}

/* ------------------------------- verificación ------------------------------ */

export interface ResultadoVerificacionCadena {
  /** La porción verificada es íntegra. */
  ok: boolean
  /** Registros verificados en esta corrida. */
  total: number
  /** Quedan más registros después de esta porción. */
  completa: boolean
  /** Último id verificado (para retomar la verificación partida). */
  ultimoId: string | null
  /** Descripción del primer defecto encontrado (null si ok). */
  primerError: string | null
  /** Ancla leída al iniciar (null si el tenant aún no tiene cadena). */
  ancla: {
    ultimoId: string | null
    ultimoHash: string | null
    total: number
    podados: number
  } | null
}

/** Fila cruda de la bitácora para re-derivación del hash. */
interface FilaCadena {
  id: string
  registrado_at: Date | string
  user_id: string
  phone: string
  metodo: string
  nivel: string | null
  punto_acceso_id: string | null
  token: string | null
  lat: number | string | null
  lng: number | string | null
  precision_m: number | string | null
  altitud_m: number | string | null
  distancia_m: number | string | null
  selfie_sha256: string | null
  hash: string | null
  hash_anterior: string | null
}

function numeroDe(valor: unknown): number | null {
  return valor === null || valor === undefined ? null : Number(valor)
}

function nivelValido(valor: unknown): NivelRegistro | null {
  return valor === "simple" ||
    valor === "doble" ||
    valor === "blindado" ||
    valor === "kiosco"
    ? valor
    : null
}

function metodoValido(valor: unknown): MetodoRegistro {
  return valor === "ubicacion" || valor === "manual" || valor === "kiosco"
    ? valor
    : "qr"
}

function folioDe(id: string): string {
  return id.replace(/-/g, "").slice(0, 8).toUpperCase()
}

/**
 * ISO ms exacto de un `registrado_at` leído de la BD. El driver entrega
 * Date con precisión de milisegundos: NUNCA pasa por `String()` — el
 * texto de un Date no trae milisegundos y el ida-y-vuelta los perdería
 * (el hash no coincidiría con el backfill SQL).
 */
function isoDe(valor: Date | string): string {
  const fecha = valor instanceof Date ? valor : new Date(valor)
  return fecha.toISOString()
}

async function tenantActual(): Promise<string> {
  const result = await pool.query(
    "SELECT COALESCE(current_setting('app.tenant_id', true), '') AS tenant"
  )
  return String(result.rows[0]?.tenant ?? "")
}

/**
 * Verifica una PORCIÓN de la cadena del tenant en orden (registrado_at, id):
 * re-deriva el hash de cada fila desde su contenido y comprueba el
 * encadenamiento con la fila anterior (o con el ANCLA, si la porción empieza
 * justo después de una poda). Con `desde` retoma una verificación partida:
 * el hash esperado del primer renglón es el de su registro predecesor. La
 * poda se reporta en el ancla (`podados`), jamás como rotura.
 */
export async function verificarCadena(
  opciones: { desde?: string | null; limite?: number } = {}
): Promise<ResultadoVerificacionCadena> {
  const tenantId = await tenantActual()
  if (!UUID_RE.test(tenantId)) {
    throw new Error("reloj_cadena_sin_tenant")
  }

  const anclaRow = await pool.query(
    `SELECT ultimo_id, ultimo_hash, total, podados
       FROM reloj_cadena
      WHERE tenant_id = $1::uuid`,
    [tenantId]
  )
  const filaAncla = anclaRow.rows[0] as Record<string, unknown> | undefined
  const ancla = filaAncla
    ? {
        ultimoId:
          filaAncla.ultimo_id === null ? null : String(filaAncla.ultimo_id),
        ultimoHash:
          filaAncla.ultimo_hash === null
            ? null
            : String(filaAncla.ultimo_hash),
        total: Number(filaAncla.total ?? 0),
        podados: Number(filaAncla.podados ?? 0),
      }
    : null
  const podados = ancla?.podados ?? 0
  const ultimoHashAncla = ancla?.ultimoHash ?? null

  const limite = Math.min(
    Math.max(Math.trunc(Number(opciones.limite) || 5_000), 1),
    50_000
  )
  const desde =
    opciones.desde && UUID_RE.test(opciones.desde) ? opciones.desde : null

  /*
   * Hash esperado del hash_anterior del PRIMER renglón de la porción:
   *  - porción desde el principio: el hash del ancla si hubo poda (el
   *    ancla apunta a la fila más nueva borrada); NULL si el renglón es el
   *    PRIMER registro absoluto del tenant.
   *  - porción partida (`desde`): el hash del registro predecesor.
   */
  let esperadoPrimero: string | null = null
  if (desde === null) {
    esperadoPrimero = podados > 0 ? ultimoHashAncla : null
  } else {
    const previo = await pool.query(
      `SELECT hash FROM reloj_registros
        WHERE (registrado_at, id) <
              ((SELECT registrado_at FROM reloj_registros WHERE id = $1::uuid), $1::uuid)
        ORDER BY registrado_at DESC, id DESC
        LIMIT 1`,
      [desde]
    )
    const filaPrevia = previo.rows[0] as Record<string, unknown> | undefined
    esperadoPrimero =
      filaPrevia?.hash != null
        ? String(filaPrevia.hash)
        : podados > 0
          ? ultimoHashAncla
          : null
  }

  const params: unknown[] = []
  let desdeClause = ""
  if (desde !== null) {
    params.push(desde)
    desdeClause = `AND (r.registrado_at, r.id) >
      ((SELECT registrado_at FROM reloj_registros WHERE id = $${params.length}::uuid),
       $${params.length}::uuid)`
  }
  params.push(limite)

  const resultado = await pool.query(
    `SELECT r.id, r.registrado_at, r.user_id, r.phone, r.metodo, r.nivel,
            r.punto_acceso_id, r.token, r.lat, r.lng, r.precision_m,
            r.altitud_m, r.distancia_m, r.selfie_sha256, r.hash,
            r.hash_anterior
       FROM reloj_registros r
      WHERE true ${desdeClause}
      ORDER BY r.registrado_at ASC, r.id ASC
      LIMIT $${params.length}`,
    params
  )
  const filas = (resultado.rows ?? []) as unknown as FilaCadena[]

  // ¿Quedan filas después de la porción? Una página NO llena significa
  // que no hay más filas (completa = true); una página llena exige la
  // comprobación explícita de continuación.
  let completa = filas.length < limite
  const ultima = filas[filas.length - 1]
  if (!completa && ultima) {
    const quedan = await pool.query(
      `SELECT 1 FROM reloj_registros r
        WHERE (r.registrado_at, r.id) > ($1::timestamptz, $2::uuid)
        LIMIT 1`,
      [isoDe(ultima.registrado_at), ultima.id]
    )
    completa = (quedan.rows ?? []).length > 0
  }

  let total = 0
  let hashPrevio = esperadoPrimero
  for (const fila of filas) {
    total += 1
    const registradoAt = isoDe(fila.registrado_at)
    const hashGuardado =
      fila.hash === null ? null : String(fila.hash)
    const anteriorGuardado =
      fila.hash_anterior === null ? null : String(fila.hash_anterior)

    if (hashGuardado === null) {
      return {
        ok: false,
        total,
        completa,
        ultimoId: fila.id === null ? null : String(fila.id),
        primerError: `El registro ${folioDe(String(fila.id))} no tiene hash.`,
        ancla,
      }
    }
    if (anteriorGuardado !== hashPrevio) {
      return {
        ok: false,
        total,
        completa,
        ultimoId: null,
        primerError: `El registro ${folioDe(String(fila.id))} no encadena con el anterior.`,
        ancla,
      }
    }
    const recalculado = hashRegistro(
      {
        tenantId,
        registroId: String(fila.id),
        userId: String(fila.user_id),
        phone: String(fila.phone),
        metodo: metodoValido(fila.metodo),
        nivel: nivelValido(fila.nivel),
        puntoId:
          fila.punto_acceso_id === null ? null : String(fila.punto_acceso_id),
        token: fila.token === null ? null : String(fila.token),
        lat: numeroDe(fila.lat),
        lng: numeroDe(fila.lng),
        precisionM: numeroDe(fila.precision_m),
        altitudM: numeroDe(fila.altitud_m),
        distanciaM: numeroDe(fila.distancia_m),
        registradoAt,
        selfieSha256:
          fila.selfie_sha256 === null ? null : String(fila.selfie_sha256),
      },
      anteriorGuardado
    )
    if (recalculado !== hashGuardado) {
      return {
        ok: false,
        total,
        completa,
        ultimoId: null,
        primerError: `El hash del registro ${folioDe(String(fila.id))} no coincide con su contenido.`,
        ancla,
      }
    }
    hashPrevio = hashGuardado
  }

  return {
    ok: true,
    total,
    completa,
    ultimoId: ultima && total > 0 ? String(ultima.id) : null,
    primerError: null,
    ancla,
  }
}
