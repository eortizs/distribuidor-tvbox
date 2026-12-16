import { runWithTenant } from "@/server/tenant/context"
import { createRelojAlertaNotification } from "@/server/notifications/service"

/*
 * Campana `reloj_alerta` del modo blindado (aviso al PROPIETARIO): intentos
 * bloqueados (dispositivo no reconocido, velocidad imposible) y
 * enrolamientos de dispositivo nuevos. El throttling de 10 min por
 * trabajador+motivo vive en enlaces.ts; aquí solo el envío bajo el contexto
 * del tenant que llega como parámetro (la campana corre detached y el
 * SELECT de propietarios pasa por RLS).
 */

export interface AlertaRelojInput {
  tenantId: string
  userId: string
  /** Teléfono del trabajador, enmascarado para el texto. */
  phone: string
  motivo: string
  detalle: string
}

function telefonoEnmascarado(phone: string): string {
  const digitos = phone.replace(/\D+/g, "")
  if (digitos.length < 6) return "***"
  return `${digitos.slice(0, 2)}${"*".repeat(Math.max(0, digitos.length - 4))}${digitos.slice(-2)}`
}

/** Mejor esfuerzo: nunca lanza (el caller ya throttlea). */
export async function crearAlertaReloj(input: AlertaRelojInput): Promise<void> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.tenantId)) {
    return
  }
  await runWithTenant(input.tenantId, async () => {
    createRelojAlertaNotification({
      title: "Reloj checador",
      body: `${input.detalle} Trabajador +${telefonoEnmascarado(input.phone)} (motivo: ${input.motivo}).`,
    })
  })
}
