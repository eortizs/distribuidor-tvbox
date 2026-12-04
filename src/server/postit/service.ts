import { randomUUID } from "node:crypto"

import {
  captionPostIt,
  POSTIT_DESTINATARIOS_MAX,
  type PostItDatos,
} from "@/lib/postit"

import { resolvePaymentOrderWhatsAppNumber } from "@/server/links-pago/wa-link"
import {
  enqueueWhatsAppForPhone,
  WHATSAPP_KIND_POSTIT,
} from "@/server/whatsapp/service"
import { shouldMirrorToUser } from "@/server/whatsapp/tenant-routing"

import { listDestinatariosPostIt, type PostItDestinatario } from "./repository"
import { generarPostItImagenParaEnvio } from "./render"

/**
 * Broadcast Post-it: UNA imagen (el mensaje pintado en el template) encolada
 * N veces en `wa_outbox` — una fila por destinatario. El dispatcher de la
 * cola hace el envío real con reintentos, backoff y fallback a texto; este
 * módulo solo valida, captura y encola. Sin tablas ni migraciones nuevas.
 *
 * Guardias: tope de destinatarios por broadcast (Baileys es no oficial:
 * cero bulk), tope de broadcasts por hora por usuario y supresión del
 * auto-chat (el número del propio canal no se escribe a sí mismo — la
 * misma regla del espejo).
 */

const POSTIT_ENVIOS_POR_HORA = 6
const POSTIT_VENTANA_MS = 60 * 60 * 1000

const buckets = new Map<string, { count: number; resetAt: number }>()

export function checkRateLimitPostIt(userId: string): boolean {
  const now = Date.now()
  if (buckets.size > 1000) {
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(key)
    }
  }
  const bucket = buckets.get(userId)
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(userId, { count: 1, resetAt: now + POSTIT_VENTANA_MS })
    return true
  }
  if (bucket.count >= POSTIT_ENVIOS_POR_HORA) return false
  bucket.count += 1
  return true
}

export interface PostItOmitido {
  username: string
  motivo: string
}

export interface EnvioPostItResultado {
  error: string | null
  /** Enviados (encolados): nombre o usuario por destinatario. */
  enviados: string[]
  omitidos: PostItOmitido[]
}

/**
 * Valida y ejecuta el broadcast. Los ids de destinatarios se re-verifican
 * contra el listado del tenant (RLS): un id ajeno o sin WhatsApp simplemente
 * no está en la lista y se ignora.
 */
export async function enviarPostIt(
  userId: string,
  tenantId: string | null,
  datos: PostItDatos,
  destinatarioIds: string[]
): Promise<EnvioPostItResultado> {
  const pedidos = new Set(destinatarioIds)
  const disponibles = await listDestinatariosPostIt()
  const elegidos: PostItDestinatario[] = disponibles.filter((d) => pedidos.has(d.id))
  if (elegidos.length === 0) {
    return {
      error: "Selecciona al menos un destinatario con WhatsApp registrado.",
      enviados: [],
      omitidos: [],
    }
  }
  if (elegidos.length > POSTIT_DESTINATARIOS_MAX) {
    return {
      error: `El broadcast admite hasta ${POSTIT_DESTINATARIOS_MAX} destinatarios por envío.`,
      enviados: [],
      omitidos: [],
    }
  }

  // Supresión auto-chat: el WhatsApp registrado del destinatario igual al
  // número del propio canal no recibe (el socket no se escribe a sí mismo).
  const numeroCanal = await resolvePaymentOrderWhatsAppNumber(tenantId)
  const omitidos: PostItOmitido[] = []
  const destino: PostItDestinatario[] = []
  for (const d of elegidos) {
    if (!shouldMirrorToUser({ userPhone: d.whatsappPhone, tenantNumber: numeroCanal })) {
      omitidos.push({ username: d.username, motivo: "es el número del propio canal de WhatsApp" })
    } else {
      destino.push(d)
    }
  }
  if (destino.length === 0) {
    return {
      error: "Ningún destinatario elegido puede recibir el mensaje (todos coinciden con el número del propio canal).",
      enviados: [],
      omitidos,
    }
  }

  // El cupo se consume SOLO cuando el broadcast va a ejecutarse (con la
  // validación y el supresión ya resueltas): los intentos fallidos por
  // forma o selección no lo gastan.
  if (!checkRateLimitPostIt(userId)) {
    return {
      error: "Demasiados broadcasts en la última hora; espera un poco antes de enviar otro.",
      enviados: [],
      omitidos,
    }
  }

  // La imagen se captura UNA vez y las N filas la referencian por ruta.
  const broadcastId = randomUUID().slice(0, 8)
  let imagen: { filePath: string; fileName: string; mime: string }
  try {
    imagen = await generarPostItImagenParaEnvio(datos, broadcastId)
  } catch (error) {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        error: `postit: render: ${error instanceof Error ? error.message : String(error)}`,
      })
    )
    return {
      error: "No se pudo generar la imagen del post-it (falta Chrome headless o falló la captura); no se envió nada.",
      enviados: [],
      omitidos,
    }
  }

  const caption = captionPostIt(datos)
  const enviados: string[] = []
  for (const d of destino) {
    const ok = await enqueueWhatsAppForPhone({
      userId: d.id,
      phone: d.whatsappPhone,
      kind: WHATSAPP_KIND_POSTIT,
      title: caption,
      body: "",
      attachment: { path: imagen.filePath, name: imagen.fileName, mime: imagen.mime },
    })
    if (ok) {
      enviados.push(d.nombre ?? d.username)
    } else {
      omitidos.push({ username: d.username, motivo: "no se pudo encolar el envío" })
    }
  }

  console.info(
    JSON.stringify({
      ts: new Date().toISOString(),
      event: "postit.broadcast",
      user_id: userId,
      broadcast_id: broadcastId,
      enviados: enviados.length,
      omitidos: omitidos.length,
    })
  )

  return { error: null, enviados, omitidos }
}
