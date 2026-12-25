/**
 * Contenido editorial del blog de PeopleCheck (peoplecheck.app/blog).
 * Datos 100% estáticos: prerender en el build, sin BD ni APIs de request.
 * El cuerpo usa `**negrita**` inline que el render convierte a <strong>
 * (un solo mecanismo, sin HTML crudo en los datos).
 */

export const BLOG_CATEGORIAS = [
  "Legal y LFT",
  "Contabilidad y Nómina",
  "Operación PyME",
] as const

export type BlogCategoria = (typeof BLOG_CATEGORIAS)[number]

export type BlogBloque =
  | { tipo: "parrafo"; texto: string }
  | { tipo: "h2"; texto: string }
  | { tipo: "lista"; ordenada: boolean; items: string[] }
  | { tipo: "cta" }

export interface BlogPost {
  slug: string
  titulo: string
  subtitulo: string
  categoria: BlogCategoria
  tiempoLectura: string
  /** Fecha de publicación ISO `YYYY-MM-DD` (se formatea determinista en UTC). */
  fechaIso: string
  autor: string
  autorRol: string
  autorBio: string
  cuerpo: BlogBloque[]
}

export const BLOG_POSTS: BlogPost[] = [
  {
    slug: "libreta-asistencia-demanda-laboral-stps",
    titulo:
      "¿Tu libreta de asistencia te protege ante una demanda laboral o inspección de la STPS?",
    subtitulo:
      "La perspectiva legal sobre el control de horarios en México, la carga de la prueba del patrón y cómo blindar tu negocio con registros digitales auditables.",
    categoria: "Legal y LFT",
    tiempoLectura: "4 min",
    fechaIso: "2026-12-25",
    autor: "Especialista en Derecho Laboral",
    autorRol: "Abogado(a) Aliado(a) · Cumplimiento LFT México",
    autorBio:
      "Abogado(a) especialista en Derecho Laboral y cumplimiento normativo empresarial en México. Asesor(a) externo(a) para PyMEs y despachos: Auditorías de cumplimiento LFT, contratos y prácticas de registro de jornada.",
    cuerpo: [
      {
        tipo: "parrafo",
        texto:
          "En la práctica diaria de los tribunales laborales y durante las inspecciones de la Secretaría del Trabajo y Previsión Social (STPS), existe un error recurrente entre los dueños de micro y pequeñas empresas en México: creer que una libreta escolar con firmas a pluma o una hoja de cálculo editada a mano es suficiente para comprobar los horarios de su personal. La realidad jurídica es muy distinta: cuando surge un conflicto por despido, horas extra no reconocidas o una revisión de condiciones generales de trabajo, el documento en papel suele convertirse en el punto más débil de la defensa del empleador.",
      },
      {
        tipo: "h2",
        texto: "El problema legal: la carga de la prueba recae en el patrón",
      },
      {
        tipo: "parrafo",
        texto:
          "De acuerdo con el **Artículo 784 de la Ley Federal del Trabajo (LFT)**, cuando existe controversia sobre la duración de la jornada laboral, el horario de entrada y salida o las faltas de asistencia, **es el patrón quien tiene la obligación legal de probar su dicho**, no el trabajador. Si un excolaborador demanda el pago de horas extra acumuladas durante todo el año anterior y tú no cuentas con un registro confiable e inalterable, la autoridad laboral suele presumir como ciertos los horarios que afirma el trabajador.",
      },
      {
        tipo: "h2",
        texto: "Por qué fallan las libretas y los registros manuales en un juicio",
      },
      {
        tipo: "lista",
        ordenada: false,
        items: [
          "**Falta de certeza en la fecha y hora:** Una firma en una libreta no demuestra a qué hora exacta ocurrió el registro; pudo haberse llenado días después o de forma retrospectiva.",
          "**Fácil impugnación por alteración:** Las tachaduras, el uso de corrector o los espacios en blanco restan valor probatorio inmediato frente a un juez laboral o inspector.",
          "**Ausencia de ubicación real:** El papel no acredita que el colaborador se encontraba físicamente en el centro de trabajo al momento de registrar su jornada.",
        ],
      },
      { tipo: "cta" },
      {
        tipo: "h2",
        texto: "¿Qué validez tiene un registro electrónico en México?",
      },
      {
        tipo: "parrafo",
        texto:
          "La propia Ley Federal del Trabajo (en su **Artículo 776** y disposiciones sobre medios tecnológicos) reconoce expresamente como pruebas válidas todos aquellos elementos aportados por los descubrimientos de la ciencia y la tecnología, incluidos los registros electrónicos, mensajes de datos y sistemas automatizados de control de asistencia. Para que un registro digital tenga fuerza probatoria sólida en una inspección o litigio, debe cumplir con tres características esenciales:",
      },
      {
        tipo: "lista",
        ordenada: true,
        items: [
          "**Integridad e inalterabilidad:** Que el registro genere una marca de tiempo (timestamp) automática que ni el empleado ni el patrón puedan modificar manualmente después.",
          "**Geolocalización o proximidad verificable:** Que vincule el registro de entrada o salida con la presencia física en el establecimiento (ya sea mediante ubicación en tiempo real o sensores de proximidad en sitio).",
          "**Trazabilidad y exportación:** Que permita generar bitácoras ordenadas, claras y listas para exhibirse ante la autoridad cuando sean requeridas.",
        ],
      },
      {
        tipo: "h2",
        texto: "Conclusión: prevenir cuesta una fracción de un litigio",
      },
      {
        tipo: "parrafo",
        texto:
          "Con el endurecimiento de la vigilancia laboral y los ajustes a las jornadas de trabajo en México, modernizar el control de asistencia dejó de ser un lujo exclusivo de los grandes corporativos. Hoy, cualquier comercio, cafetería, clínica o empresa en crecimiento puede contar con evidencia digital auditable sin invertir en relojes checadores costosos ni sistemas complejos. Documentar bien cada jornada desde el primer día no solo ordena la operación diaria: es el seguro más económico y efectivo para proteger el patrimonio de tu empresa.",
      },
    ],
  },
  {
    slug: "microempresas-exentas-control-asistencia-2027",
    titulo:
      "¿Las microempresas están exentas del control de asistencia en 2027? La trampa legal de la nueva jornada de 46 horas",
    subtitulo:
      "Las reglas de la STPS publicadas en diciembre de 2026 exceptúan a negocios de 1 a 10 empleados de la multa por no tener sistema electrónico, pero NO los salvan de perder una demanda por horas extra.",
    categoria: "Legal y LFT",
    tiempoLectura: "4 min",
    fechaIso: "2026-12-25",
    autor: "Especialista en Derecho Laboral",
    autorRol: "Abogado(a) Aliado(a) en Cumplimiento LFT México",
    autorBio:
      "Especialista en Derecho Laboral y Cumplimiento Normativo en México. Asesor jurídico para PyMEs y despachos contables.",
    cuerpo: [
      {
        tipo: "parrafo",
        texto:
          "Con la publicación de las Disposiciones de carácter general del Registro Electrónico de la Jornada Laboral en el Diario Oficial de la Federación (16 de diciembre de 2026), muchos dueños de pequeños comercios, cafeterías, restaurantes y talleres en México respiraron aliviados al leer una frase: «las microempresas (de 1 a 10 trabajadores) quedan exceptuadas».",
      },
      {
        tipo: "parrafo",
        texto:
          "Sin embargo, interpretar esa excepción como un permiso para seguir llevando el control en libretas de papel —o peor aún, no llevar ningún registro— es uno de los errores más costosos que puede cometer un patrón a partir del 1 de enero de 2027.",
      },
      {
        tipo: "h2",
        texto:
          "La diferencia entre evitar una multa de la STPS y ganar un juicio laboral",
      },
      {
        tipo: "parrafo",
        texto:
          "Para entender el riesgo real, hay que separar dos obligaciones distintas dentro de la Ley Federal del Trabajo (LFT):",
      },
      {
        tipo: "lista",
        ordenada: true,
        items: [
          "**La obligación administrativa (Inspección STPS):** Las reglas de diciembre de 2026 establecen un calendario escalonado por tamaño de empresa y eximen a los centros de trabajo de 1 a 10 personas de la sanción administrativa por no contar con un sistema electrónico obligatorio (multa prevista en el artículo 994, fracción IV Bis).",
          "**La obligación probatoria en juicio (Artículo 784 de la LFT):** Las propias disposiciones de la STPS aclaran que la excepción no modifica los límites de la jornada, los descansos ni el pago de tiempo extraordinario.",
        ],
      },
      {
        tipo: "parrafo",
        texto:
          "En términos legales prácticos: si un empleado te demanda reclamando horas extra, la carga de la prueba sigue siendo 100 % tuya como patrón. Si no tienes un registro confiable e inalterable de sus entradas y salidas, el tribunal laboral dará por ciertos los horarios que afirme el trabajador.",
      },
      {
        tipo: "h2",
        texto: "El efecto multiplicador de la jornada de 46 horas en 2027",
      },
      {
        tipo: "parrafo",
        texto:
          "A partir del 1 de enero de 2027, la jornada máxima semanal baja a 46 horas para todas las empresas en México, sin importar si tienen 3 o 300 empleados.",
      },
      {
        tipo: "parrafo",
        texto:
          "Esto significa que cualquier minuto adicional fuera de ese nuevo límite semanal se convierte automáticamente en tiempo extraordinario (pagado al doble o al triple). Para un negocio pequeño que aún anota horarios a pluma en una libreta con tachaduras —o donde los empleados «avisan por mensaje» sin validación real—, demostrar ante un juez que no se excedieron las 46 horas semanales es prácticamente imposible.",
      },
      { tipo: "cta" },
      {
        tipo: "h2",
        texto: "¿Qué pasa si tienes varias sucursales pequeñas?",
      },
      {
        tipo: "parrafo",
        texto:
          "Otro punto crítico que dejó abierto el texto de diciembre de 2026 es el conteo del personal cuando un mismo patrón opera varios locales chicos (por ejemplo, tres cafeterías o taquerías de 5 empleados cada una). Mientras la definición de microempresa habla de centro de trabajo, el calendario de obligatoriedad se refiere al tamaño de la empresa. Ante esa ambigüedad legal, llevar un registro electrónico estandarizado desde el inicio evita contingencias en caso de inspección.",
      },
      {
        tipo: "h2",
        texto: "¿Qué características blindan realmente un registro ante la ley?",
      },
      {
        tipo: "parrafo",
        texto:
          "Aunque tu negocio entre en la excepción administrativa, si decides adoptar un sistema digital para proteger tu patrimonio, conviene que cumpla con los estándares técnicos que exige la propia STPS:",
      },
      {
        tipo: "lista",
        ordenada: false,
        items: [
          "**Marca de tiempo automática e inalterable:** Fecha y hora exactas registradas por el sistema, sin posibilidad de edición manual posterior.",
          "**Identificación clara del colaborador y presencia real:** Validación de quién registra y de que se encuentra físicamente en el establecimiento (ya sea mediante ubicación en tiempo real o sensores de proximidad en sitio).",
          "**Exportación en formatos oficiales:** Capacidad de descargar los registros en .PDF, .CSV y .JSON para entregarlos de inmediato a tu contador, abogado o autoridad laboral.",
          "**Respaldo sin conexión (Modo Offline):** Un mecanismo confiable que asegure que las entradas y salidas queden registradas incluso si falla el internet o la luz en el local.",
        ],
      },
      {
        tipo: "h2",
        texto: "Conclusión: Estar exceptuado no significa estar protegido",
      },
      {
        tipo: "parrafo",
        texto:
          "La excepción de la STPS evita que te multen por no tener un sistema, pero no te protege si un excolaborador demanda el pago de horas extra acumuladas bajo la nueva jornada de 46 horas. Hoy, blindar tu negocio con registros electrónicos auditables cuesta una fracción mínima frente al costo de un solo litigio laboral.",
      },
    ],
  },
]

export function obtenerBlogPost(slug: string): BlogPost | null {
  return BLOG_POSTS.find((post) => post.slug === slug) ?? null
}

/**
 * Resumen de tarjeta del índice: los ÚNICOS campos que `BlogIndexView`
 * renderiza. El índice es un Client Component — pasar `BlogPost` completo
 * serializaría todos los cuerpos (~9 KB por post de más) en el flight data.
 */
export interface BlogPostResumen {
  slug: string
  titulo: string
  subtitulo: string
  categoria: BlogCategoria
  tiempoLectura: string
  fechaIso: string
}

function resumenDe(post: BlogPost): BlogPostResumen {
  return {
    slug: post.slug,
    titulo: post.titulo,
    subtitulo: post.subtitulo,
    categoria: post.categoria,
    tiempoLectura: post.tiempoLectura,
    fechaIso: post.fechaIso,
  }
}

export function obtenerResumenesBlog(): BlogPostResumen[] {
  return BLOG_POSTS.map(resumenDe)
}

/**
 * Últimos `cantidad` posts por fecha de publicación (ISO desc), para la vista
 * previa del blog en la portada. Con menos posts disponibles devuelve los que
 * haya (nunca rellena).
 */
export function ultimosResumenesBlog(cantidad: number): BlogPostResumen[] {
  return [...BLOG_POSTS]
    .sort((a, b) => (a.fechaIso < b.fechaIso ? 1 : a.fechaIso > b.fechaIso ? -1 : 0))
    .slice(0, Math.max(0, cantidad))
    .map(resumenDe)
}

/** Fecha larga determinista (mediodía UTC ⇒ mismo HTML en build y servidor). */
export function fechaBlogLarga(fechaIso: string): string {
  return new Intl.DateTimeFormat("es-MX", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${fechaIso}T12:00:00Z`))
}
