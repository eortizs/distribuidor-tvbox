import {
  AFILIACION_VERSION,
  textoBienvenidaAfiliacion,
  textoYaEresMiembro,
} from "@/lib/recompensas-afiliacion"
import { canonicalWhatsAppDigits } from "@/server/whatsapp/config"
import { normalizePaymentOrderPayerName } from "@/lib/links-pago"
import { rewardsLinkBaseUrl } from "@/server/site-url"
import { nombreNegocioDelTenant } from "@/server/recompensas/service"
import {
  consultarSaldo,
  obtenerConfig,
} from "@/server/recompensas/repository"

import {
  getMemberByPhone,
  insertarAfiliacionVoluntaria,
  reactivarAfiliacion,
  type LoyaltyMember,
} from "./repository"

/*
 * Servicio de AFILIACIÓN VOLUNTARIA por QR (`<negocio>.recompensas.club`):
 * el cliente escanea el QR del mostrador, el shortener abre el chat con la
 * solicitud prellenada y el INTERCEPTOR del gateway (cuello único
 * `handleIncomingMessage`, después del interceptor de lealtad y antes de
 * resolver usuario) la reconoce y afilia. El número de WhatsApp ES el folio.
 *
 * Reglas del alta (decisión del plan):
 *   - sin fila ⇒ INSERT status='active' con consentimiento inmediato
 *     (consent_at = answered_at = now) y la solicitud EXACTA en answer_text.
 *   - invited ⇒ pasa a active (es su propia iniciativa).
 *   - active ⇒ idempotente: responde "ya estás dentro" + saldo.
 *   - declined ⇒ reactiva (lo pidió explícitamente escaneando el QR).
 *   - unsubscribed ⇒ reactiva SOLO con esta frase explícita (regla del plan;
 *     vetable por el dueño) y queda registrado en el log.
 *
 * Nunca lanza: un fallo de infraestructura no rompe el socket ni produce
 * respuesta falsa (el turno se consume sin contestación, como lealtad).
 */

/** Rate limit por teléfono: 5 solicitudes por minuto (bucket en memoria). */
const RATE_LIMIT = 5
const RATE_WINDOW_MS = 60_000
const RATE_MAX_KEYS = 5000
const buckets = new Map<string, { count: number; resetAt: number }>()

function excedeRateLimit(phone: string): boolean {
  const now = Date.now()
  if (buckets.size > RATE_MAX_KEYS) {
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(key)
    }
    while (buckets.size >= RATE_MAX_KEYS) {
      const oldest = buckets.keys().next().value
      if (oldest === undefined) break
      buckets.delete(oldest)
    }
  }
  const bucket = buckets.get(phone)
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(phone, { count: 1, resetAt: now + RATE_WINDOW_MS })
    return false
  }
  bucket.count += 1
  return bucket.count > RATE_LIMIT
}

function maskPhone(phone: string): string {
  return phone.length <= 4 ? phone : `${phone.slice(0, 3)}•••${phone.slice(-3)}`
}

/** Resultado del interceptor (mismo contrato que lealtad/recompensas). */
export interface AfiliacionResult {
  /** true = el turno SE APROPIA (afilió, reactivó o respondió idempotente). */
  handled: boolean
  /** Textos a enviar; vacío = silencio consumido. */
  texts: string[]
}

/** Respuesta de bienvenida con el estado vigente del programa y el saldo. */
async function respuestaBienvenida(
  member: LoyaltyMember
): Promise<string[]> {
  const [config, saldo, negocio] = await Promise.all([
    obtenerConfig().catch(() => null),
    consultarSaldo(member.phone).catch(() => null),
    nombreNegocioDelTenant(),
  ])
  return [
    textoBienvenidaAfiliacion({
      negocio,
      puntos: saldo?.puntos ?? 0,
      mxnPorPunto: config?.mxnPorPunto ?? 10,
      programaActivo: config?.activo === true,
      privacidadUrl: `${rewardsLinkBaseUrl()}/privacidad`,
    }),
  ]
}

function logAfiliacion(
  event: string,
  phone: string,
  status: string,
  text: string
): void {
  console.info(
    JSON.stringify({
      ts: new Date().toISOString(),
      event,
      phone: maskPhone(phone),
      status,
      text: text.slice(0, 40),
    })
  )
}

/**
 * Atiende la solicitud de afiliación (frase cerrada ya validada por
 * `parseSolicitudAfiliacion` en el gateway). Corre bajo el contexto de
 * tenant de la sesión del socket: la fila es del tenant del negocio cuyo QR
 * se escaneó (UNA fila por tenant + teléfono, jamás cruza tenants).
 */
export async function maybeHandleAfiliacion(input: {
  phone: string
  text: string
  pushName?: string | null
}): Promise<AfiliacionResult> {
  // El phone del gateway llega canónico; canonicalizar otra vez es barato y
  // blindaje contra vías futuras (el monedero y la fila viven canónicos).
  const phone = canonicalWhatsAppDigits(input.phone.replace(/[^\d]/g, ""))
  if (!phone) return { handled: true, texts: [] }

  // Rate limit ANTES de tocar BD: un bucle o un spam de reenvíos no consulta.
  if (excedeRateLimit(phone)) {
    logAfiliacion("lealtad.afiliacion_rate_limited", phone, "-", input.text)
    return { handled: true, texts: [] }
  }

  try {
    const nombre = normalizePaymentOrderPayerName(input.pushName)
    const creada = await insertarAfiliacionVoluntaria({
      phone,
      version: AFILIACION_VERSION,
      answerText: input.text,
      name: nombre,
    })
    if (creada) {
      logAfiliacion("lealtad.afiliacion_nueva", phone, "active", input.text)
      return { handled: true, texts: await respuestaBienvenida(creada) }
    }

    // Ya había fila: aplicar la regla por estado.
    const member = await getMemberByPhone(phone)
    if (!member) {
      // Carrera extrema (INSERT chocó pero la relectura no ve la fila):
      // silencio consumido, sin respuesta falsa.
      return { handled: true, texts: [] }
    }

    if (member.status === "active") {
      logAfiliacion("lealtad.afiliacion_idempotente", phone, "active", input.text)
      const [config, saldo, negocio] = await Promise.all([
        obtenerConfig().catch(() => null),
        consultarSaldo(member.phone).catch(() => null),
        nombreNegocioDelTenant(),
      ])
      return {
        handled: true,
        texts: [
          textoYaEresMiembro({
            negocio,
            puntos: saldo?.puntos ?? 0,
            mxnPorPunto: config?.mxnPorPunto ?? 10,
          }),
        ],
      }
    }

    // invited → active (iniciativa propia) · declined → reactiva ·
    // unsubscribed → reactiva SOLO con esta frase explícita.
    const reactivada = await reactivarAfiliacion({
      phone,
      version: AFILIACION_VERSION,
      answerText: input.text,
      name: nombre,
    })
    if (!reactivada) {
      // Carrera (otro turno acaba de procesarla): re-lectura para responder
      // el estado real sin mutar otra vez.
      const vigente = await getMemberByPhone(phone)
      if (vigente && vigente.status === "active") {
        return { handled: true, texts: await respuestaBienvenida(vigente) }
      }
      return { handled: true, texts: [] }
    }
    logAfiliacion(
      `lealtad.afiliacion_reactivada_desde_${member.status}`,
      phone,
      "active",
      input.text
    )
    return { handled: true, texts: await respuestaBienvenida(reactivada) }
  } catch (error) {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        error: `lealtad: afiliacion_error ${maskPhone(phone)}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      })
    )
    return { handled: true, texts: [] }
  }
}
