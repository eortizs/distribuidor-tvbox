"use server"

import { requireUser } from "@/server/auth/guards"
import {
  validarPostItDatos,
  type PostItDatos,
} from "@/lib/postit"

import { enviarPostIt, type EnvioPostItResultado } from "@/server/postit/service"

/**
 * Acción del módulo Post-it (cuenta con el módulo visible): valida el
 * mensaje, captura el JPEG del template y encola una fila por destinatario.
 * El contrato de retorno es el del panel ({ error } sin throws al cliente).
 */
export async function enviarPostItAction(input: {
  titulo: string
  dato: string
  contenido: string
  destinatarioIds: string[]
}): Promise<EnvioPostItResultado> {
  const user = await requireUser("core")

  const { datos, error } = validarPostItDatos(input)
  if (error) {
    return { error, enviados: [], omitidos: [] }
  }

  const ids = Array.isArray(input.destinatarioIds)
    ? input.destinatarioIds.filter((id): id is string => typeof id === "string")
    : []

  return enviarPostIt(user.id, user.tenantId ?? null, datos as PostItDatos, ids)
}
