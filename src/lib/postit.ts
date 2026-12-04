/**
 * Dominio PURO del módulo Post-it (`/modulos/post-it`): composición del
 * mensaje sobre el template `assets/post-it.html`, validación y límites.
 * Sin BD ni Next — lo consumen el cliente (vista previa viva en iframe),
 * el servidor (render JPEG para WhatsApp) y las pruebas de Node.
 *
 * El template se llena vía `window.POSTIT` (mecanismo documentado en el
 * propio archivo): cada hueco es un elemento con `data-slot` y el script del
 * template limpia y rellena cada uno con los datos dados; un hueco vacío se
 * quita solo. SIEMPRE se pasan los CUATRO slots (string vacío cuando no
 * aplica): sin eso, los huecos no enviados conservarían su contenido de
 * ejemplo («$1,250.00», «Folio ORD104»).
 */

export const POSTIT_TITULO_MAX = 80
export const POSTIT_DATO_MAX = 40
export const POSTIT_CONTENIDO_MAX = 2000
/** Tope de destinatarios por broadcast (Baileys es no oficial: cero bulk). */
export const POSTIT_DESTINATARIOS_MAX = 50

export interface PostItDatos {
  /** Título del post-it (opcional). */
  titulo: string
  /** Cifra destacada (opcional): la línea grande del template. */
  dato: string
  /** Texto libre: línea en blanco = párrafo nuevo (el template lo arma). */
  contenido: string
}

/** Los cuatro slots del template SIEMPRE presentes (vacío = hueco oculto). */
export interface PostItSlots {
  titulo: string
  dato: string
  contenido: string
  meta: string
}

export interface PostItDatosValidos {
  datos: PostItDatos
  error: string | null
}

function limpiar(valor: unknown): string {
  return typeof valor === "string" ? valor.replace(/\r\n/g, "\n").trim() : ""
}

/**
 * Valida la forma del post-it: al menos un hueco con contenido real y
 * ninguno por encima de su tope. `contenido` se valida por texto limpio
 * (sin contar espacios de sobra), pero se devuelve SIN recortar: los
 * saltos y la indentación son parte del mensaje.
 */
export function validarPostItDatos(input: unknown): PostItDatosValidos {
  const raw = (input ?? {}) as Record<string, unknown>
  const titulo = limpiar(raw.titulo)
  const dato = limpiar(raw.dato)
  const contenido = limpiar(raw.contenido)

  if (titulo.length > POSTIT_TITULO_MAX) {
    return {
      datos: { titulo, dato, contenido },
      error: `El título no puede pasar de ${POSTIT_TITULO_MAX} caracteres.`,
    }
  }
  if (dato.length > POSTIT_DATO_MAX) {
    return {
      datos: { titulo, dato, contenido },
      error: `La cifra destacada no puede pasar de ${POSTIT_DATO_MAX} caracteres.`,
    }
  }
  if (contenido.length > POSTIT_CONTENIDO_MAX) {
    return {
      datos: { titulo, dato, contenido },
      error: `El mensaje no puede pasar de ${POSTIT_CONTENIDO_MAX} caracteres.`,
    }
  }
  if (!titulo && !dato && !contenido) {
    return {
      datos: { titulo, dato, contenido },
      error: "Escribe al menos el título, una cifra o el mensaje del post-it.",
    }
  }
  return { datos: { titulo, dato, contenido }, error: null }
}

/**
 * Fecha corta de CDMX para el pie del post-it (meta): determinista — el
 * mismo formato en servidor (render JPEG) y cliente (vista previa).
 */
export function fechaMetaPostIt(fecha: Date = new Date()): string {
  return new Intl.DateTimeFormat("es-MX", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "America/Mexico_City",
  }).format(fecha)
}

/**
 * HTML completo del post-it con los datos inyectados: el template de
 * `assets/post-it.html` con un `window.POSTIT` prependido. El JSON se
 * escapa (`<` → `\u003c`) para que un mensaje con `</script>` no rompa la
 * etiqueta. Lo consumen el iframe de la vista previa (cliente) y la
 * captura JPEG (servidor): UNA sola composición, cero divergencia.
 */
export function componerPostItHtml(templateHtml: string, datos: PostItDatos, meta: string): string {
  const slots: PostItSlots = {
    titulo: datos.titulo,
    dato: datos.dato,
    contenido: datos.contenido,
    meta,
  }
  const inyeccion = `<script>window.POSTIT = ${JSON.stringify(slots).replace(/</g, "\\u003c")};</script>`
  const ancla = templateHtml.indexOf("<body>")
  if (ancla === -1) return `${inyeccion}\n${templateHtml}`
  const corte = ancla + "<body>".length
  return `${templateHtml.slice(0, corte)}${inyeccion}${templateHtml.slice(corte)}`
}

/** Caption de la imagen en WhatsApp: «Post-it» + título si hay. */
export function captionPostIt(datos: PostItDatos): string {
  const titulo = datos.titulo.trim()
  return titulo.length > 0 ? `Post-it · ${titulo}` : "Post-it"
}
