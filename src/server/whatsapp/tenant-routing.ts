/*
 * Reglas PURAS de enrutamiento del canal WhatsApp por tenant (§4.5 2B del
 * plan). Las consumen el gateway (entrante), el service (espejo) y el
 * outbox (despacho); las pruebas de Node las cargan directo.
 */
import type { WhatsAppStatus } from "./session.ts"

/** Ramas del entrante de un negocio con usuario registrado. */
export type BusinessUserRoute =
  | "payment_order_text"
  | "silent"

/**
 * Usuario DEL tenant escribiendo al número del negocio: SOLO la intercepción
 * de «Solicito un link de pago…» (texto). Adjuntos, en silencio — el número
 * del negocio no es un asistente (sin LLM, sin cortesía).
 */
export function routeBusinessUserTurn(input: {
  hasMedia: boolean
  hasText: boolean
}): BusinessUserRoute {
  if (!input.hasMedia && input.hasText) return "payment_order_text"
  return "silent"
}

/** Ramas del entrante de un negocio con número NO registrado. */
export type BusinessUnknownRoute =
  | "payment_order"
  | "silent"

/**
 * Número ajeno al panel: flujo de pagadores completo (texto y comprobante);
 * sin orden → SILENCIO (sin cortesía de «no registrado»: es el número del
 * negocio).
 */
export function routeBusinessUnknownTurn(input: {
  paymentOrderHandled: boolean
}): BusinessUnknownRoute {
  return input.paymentOrderHandled ? "payment_order" : "silent"
}

/**
 * AUTO-CHAT (§4.5 2B): el WhatsApp registrado de un usuario que ES el número
 * de su tenant no recibe espejo — el socket no puede entregarse un mensaje a
 * sí mismo. Comparación en canónico (el registro y el número declarado ya
 * viven canónicos; la igualdad directa cubre el resto).
 */
export function shouldMirrorToUser(input: {
  userPhone: string
  tenantNumber: string | null
}): boolean {
  if (!input.tenantNumber) return true
  return input.userPhone !== input.tenantNumber
}

/** El dispatcher SOLO reclama con la sesión del tenant ABIERTA. */
export function shouldDispatchTenant(sessionStatus: string | null): boolean {
  return sessionStatus === "open"
}

/**
 * «Mostrar QR» ARRANCA el socket de la sesión cuando hace falta (caso
 * esmeralda, 2026-12-02): un negocio que declaró su número pero nunca se
 * vinculó no tiene socket — el arranque no lo abre sin credenciales y, antes
 * del fix, solo el código de emparejamiento lo creaba —, así que leer el QR
 * sin más respondía «No hay QR activo». No arranca nada con una sesión
 * `open` (ya vinculada: no hay QR que mostrar) ni `revoked` (re-vincular
 * exige «Reestablecer sesión», que borra a propósito la carpeta inválida),
 * ni sin número declarado.
 */
export function shouldStartPairingSocket(input: {
  status: WhatsAppStatus | null
  hasNumber: boolean
}): boolean {
  if (!input.hasNumber) return false
  return input.status !== "open" && input.status !== "revoked"
}

/**
 * Guardia de identidad al ABRIRSE la sesión (2026-12-02): para un NEGOCIO el
 * número declarado (`tenants.whatsapp_number`) es la identidad del socket —
 * el QR no verifica quién escanea, así que un escaneo ajeno (p. ej. un
 * enlace público filtrado) vincularía OTRA cuenta al flujo de cobros. Solo
 * actúa con ambas señales certeras (número declarado y cuenta legible) y
 * cuando difieren; el legado conserva su comportamiento.
 */
export function ownAccountMismatch(input: {
  kind: "legacy" | "business"
  declared: string | null
  linked: string | null
}): boolean {
  if (input.kind !== "business") return false
  if (input.declared === null || input.linked === null) return false
  return input.declared !== input.linked
}
