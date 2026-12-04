import { mkdir, readFile, rename, rm, stat, readdir, writeFile } from "node:fs/promises"
import path from "node:path"

import {
  componerPostItHtml,
  fechaMetaPostIt,
  type PostItDatos,
} from "@/lib/postit"

import { generarImagenJpeg } from "@/server/tickets/ticket-imagen"

/*
 * Render del Post-it: el template autocontenido `assets/post-it.html` del
 * dueño + los datos del mensaje → JPEG de entrega para WhatsApp, con el
 * MISMO núcleo de captura de los tickets de compra (Chrome headless vía
 * CDP + sharp q80, JPEG BASELINE — jamás WebP: las apps del teléfono no
 * despliegan un WebP enviado como foto). El template se lee del disco en
 * cada render: el dueño puede retocar el diseño sin recompilar.
 *
 * Ancho de captura: el template centra la tarjeta de 480 px en un lienzo
 * con 24 px de padding por lado (528 px); el ALTO se mide sobre el
 * documento (el post-it crece hacia abajo con el texto).
 */

const TEMPLATE_PATH = path.join(process.cwd(), "assets", "post-it.html")
/** Ancho CSS de la captura: tarjeta 480 + padding del lienzo 24×2. */
export const POSTIT_ANCHO_PX = 528
const POSTIT_DIR = path.join(process.cwd(), "storage", "postit")
const RETENCION_POSTIT_DIAS = 14

/** Lee el template del disco; lanza con motivo claro si falta. */
export async function leerTemplatePostIt(): Promise<string> {
  try {
    return await readFile(TEMPLATE_PATH, "utf8")
  } catch {
    throw new Error("postit_template_faltante")
  }
}

/**
 * Captura el JPEG del post-it con los datos dados. El núcleo de tickets
 * deja el archivo con nombre aleatorio en storage/tickets y devuelve su
 * ruta exacta: el llamador decide (leer+borrar para la vista previa,
 * trasladar a storage/postit para el envío). El nombre base viaja dentro
 * de `generarImagenJpeg`, que ya lo sanea.
 */
async function capturarPostIt(datos: PostItDatos): Promise<{ filePath: string }> {
  const template = await leerTemplatePostIt()
  const html = componerPostItHtml(template, datos, fechaMetaPostIt())
  const generada = await generarImagenJpeg({
    html,
    nombreBase: `postit-${crypto.randomUUID().replace(/-/g, "")}`,
    anchoPx: POSTIT_ANCHO_PX,
    medirDocumento: true,
  })
  return { filePath: generada.filePath }
}

/**
 * Genera el JPEG del post-it y lo devuelve como data URL (vista previa del
 * panel). El archivo de captura se borra al terminar: la vista previa es
 * efímera; el envío real usa `generarPostItImagenParaEnvio`.
 */
export async function previsualizarPostItImagen(
  datos: PostItDatos
): Promise<{ dataUrl: string; bytes: number }> {
  const { filePath } = await capturarPostIt(datos)
  try {
    const jpeg = await readFile(filePath)
    return {
      dataUrl: `data:image/jpeg;base64,${jpeg.toString("base64")}`,
      bytes: jpeg.length,
    }
  } finally {
    await rm(filePath, { force: true }).catch(() => {})
  }
}

/**
 * Genera el JPEG del post-it y lo deja en `storage/postit/<base>.jpg` para
 * que las filas de `wa_outbox` lo referencien por ruta (los reintentos del
 * dispatcher releen del disco; sobreviven a un reinicio del proceso).
 */
export async function generarPostItImagenParaEnvio(
  datos: PostItDatos,
  nombreBase: string
): Promise<{ filePath: string; fileName: string; mime: "image/jpeg" }> {
  const seguro = nombreBase.replace(/[^A-Za-z0-9._-]/g, "").slice(0, 80)
  if (!seguro) throw new Error("postit_nombre_invalido")
  const { filePath } = await capturarPostIt(datos)
  await mkdir(POSTIT_DIR, { recursive: true })
  const destino = path.join(POSTIT_DIR, `${seguro}.jpg`)
  await rename(filePath, destino).catch(async () => {
    const contenido = await readFile(filePath)
    await writeFile(destino, contenido)
    await rm(filePath, { force: true }).catch(() => {})
  })
  return { filePath: destino, fileName: `${seguro}.jpg`, mime: "image/jpeg" }
}

/** Poda las imágenes de envíos antiguos (mantenimiento horario de la cola). */
export async function podarPostitsViejos(): Promise<void> {
  const nombres = await readdir(POSTIT_DIR).catch(() => [])
  if (nombres.length === 0) return
  const limite = Date.now() - RETENCION_POSTIT_DIAS * 24 * 60 * 60 * 1000
  for (const nombre of nombres) {
    const completo = path.join(POSTIT_DIR, nombre)
    const info = await stat(completo).catch(() => null)
    if (info && info.mtimeMs < limite) {
      await rm(completo, { force: true }).catch(() => {})
    }
  }
}
