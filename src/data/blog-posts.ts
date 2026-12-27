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
  "Seguridad y Control",
  "Casos de Uso",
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
  /** Meta título SEO (≤60 chars) para el `<title>`/SERP; vacío ⇒ `titulo`. */
  seoTitulo?: string
  /** Meta descripción SEO (145–155 chars) para el `<meta description>`; vacío ⇒ `subtitulo`. */
  seoDescripcion?: string
  cuerpo: BlogBloque[]
}

export const BLOG_POSTS: BlogPost[] = [
  {
    slug: "libreta-asistencia-demanda-laboral-stps",
    titulo:
      "¿Tu libreta de asistencia te protege ante una demanda laboral o inspección de la STPS?",
    subtitulo:
      "La perspectiva legal sobre el control de horarios en México, la carga de la prueba del patrón y cómo blindar tu negocio con registros digitales auditables.",
    seoTitulo: "Libreta de asistencia y demanda laboral: ¿te protege?",
    seoDescripcion:
      "Descubre por qué la libreta de asistencia no te protege ante una demanda laboral o inspección de la STPS y cómo blindarte con registros digitales.",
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
    seoTitulo: "¿Microempresas exentas del control de asistencia en 2027?",
    seoDescripcion:
      "La STPS exime a las microempresas de multas en 2027, pero no de perder una demanda por horas extra bajo la jornada de 46 horas. Descubre cómo blindarte.",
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
  {
    slug: "reporte-asistencia-prenomina-contador-pymes",
    titulo:
      "Deja de enviarle fotos de la libreta a tu contador: así se arma una pre-nómina limpia",
    subtitulo:
      "Las fotos de WhatsApp y los mensajes sueltos convierten el cierre de quincena en horas de captura para tu contador y en errores silenciosos que tú pagas. Así le entregas un reporte listo en un clic.",
    seoTitulo: "Cómo armar una pre-nómina limpia sin libreta de asistencia",
    seoDescripcion:
      "Evita errores en el cierre de quincena y pagos de más. Descubre cómo entregarle a tu contador un reporte de asistencia y pre-nómina limpio en un clic.",
    categoria: "Contabilidad y Nómina",
    tiempoLectura: "4 min",
    fechaIso: "2026-12-25",
    autor: "Especialista en Contabilidad y Nómina",
    autorRol: "Contador Público Aliado · Nómina y Cumplimiento Fiscal México",
    autorBio:
      "Contador público especialista en nómina y cumplimiento fiscal para PyMEs en México: cálculo de percepciones y deducciones, timbrado de CFDI de nómina y cuotas obrero-patronales del IMSS (SUA).",
    cuerpo: [
      {
        tipo: "parrafo",
        texto:
          "Si tienes un negocio pequeño o mediano en México, seguramente conoces este ritual de cada día 14 y 29 del mes: tomarle foto a una libreta rayada, reenviar mensajes sueltos de WhatsApp donde alguien avisó que llegaba tarde y mandárselo todo a tu contador con un «ahí te encargo la nómina».",
      },
      {
        tipo: "parrafo",
        texto:
          "Para ti es un pendiente tachado de la lista. Para tu contador, es el inicio de un rompecabezas que le cuesta horas de trabajo manual y a ti te cuesta dinero en errores silenciosos.",
      },
      {
        tipo: "h2",
        texto: "El problema invisible del cierre de quincena",
      },
      {
        tipo: "parrafo",
        texto:
          "Un despacho contable o contador externo suele llevar la operación de decenas de negocios al mismo tiempo. Cuando llega el momento de calcular percepciones y deducciones, el control de asistencia en papel o en hojas de cálculo manuales provoca tres cuellos de botella inmediatos:",
      },
      {
        tipo: "lista",
        ordenada: true,
        items: [
          "**Datos incompletos o ilegibles:** Nombres abreviados, tachones, horas de entrada sin hora de salida o días en blanco donde no queda claro si el trabajador descansó, faltó con permiso o faltó sin justificación.",
          "**Cálculo manual de incidencias:** Traducir minutos de retardo, faltas injustificadas o tiempo extra a pesos y centavos requiere sumar registro por registro. Si la información viene en fotos de WhatsApp, el contador debe transcribirla primero.",
          "**Retrasos en el timbrado:** Cuando las cifras no cuadran, el contador tiene que llamarte para confirmar qué pasó hace diez días. Eso retrasa la dispersión de pagos y el timbrado de los recibos (CFDI de nómina).",
        ],
      },
      {
        tipo: "h2",
        texto: "¿Cuánto te cuestan estos errores como dueño de negocio?",
      },
      {
        tipo: "parrafo",
        texto:
          "El desgaste no es solo administrativo; pega directamente en tu flujo de efectivo:",
      },
      {
        tipo: "lista",
        ordenada: false,
        items: [
          "**Pagos de más sin darte cuenta:** Ante la duda o las prisas por cerrar la quincena, lo más común es pagar turnos completos aunque haya habido retardos acumulados o salidas anticipadas.",
          "**Recálculos y cancelaciones de CFDI:** Corregir un recibo de nómina ya timbrado implica cancelar, volver a emitir y ajustar declaraciones. Muchos despachos cobran honorarios extra por reprocesos constantes.",
          "**Fricción con tu equipo:** Pagar de menos por un error de dedo en una libreta genera desconfianza inmediata en tus empleados y te obliga a hacer ajustes en la siguiente quincena.",
          "**Descuadres en cuotas del IMSS:** Las faltas injustificadas y las incapacidades impactan directamente en el cálculo de las cuotas obrero-patronales (SUA). Si no se reportan con exactitud, terminas pagando cuotas de más o acumulando diferencias.",
        ],
      },
      { tipo: "cta" },
      {
        tipo: "h2",
        texto: "Lo que tu contador realmente necesita recibir",
      },
      {
        tipo: "parrafo",
        texto:
          "Para que tu contador trabaje rápido, sin margen de error y te ayude a proteger fiscalmente tu negocio, no necesita más fotos de libretas. Necesita un reporte consolidado de pre-nómina con tres datos claros por trabajador:",
      },
      {
        tipo: "lista",
        ordenada: false,
        items: [
          "**Días efectivamente laborados** con marca de tiempo verificable.",
          "**Faltas y retardos** calculados automáticamente contra el horario asignado.",
          "**Horas extra reales** respaldadas con registro de entrada y salida.",
        ],
      },
      {
        tipo: "h2",
        texto: "Cómo pasar del caos a un cierre de 5 minutos",
      },
      {
        tipo: "parrafo",
        texto:
          "No necesitas comprar relojes checadores costosos ni obligar a tu equipo a instalar aplicaciones complicadas para darle orden a tu contabilidad.",
      },
      {
        tipo: "parrafo",
        texto:
          "Con PeopleCheck, tus empleados registran su entrada y salida directamente desde WhatsApp compartiendo su ubicación en tiempo real (versión **Lite**, ideal para equipos de hasta 10 personas por $249 MXN/mes) o mediante verificación por proximidad en sucursal (versión **Pro** para equipos más grandes o varias sucursales).",
      },
      {
        tipo: "parrafo",
        texto:
          "Al llegar la quincena, en lugar de revisar hojas sueltas, descargas un reporte limpio con todas las asistencias, retardos e incidencias listas para enviárselas a tu contador en un clic. Él ahorra horas de captura, tú evitas pagos indebidos y tu nómina queda respaldada desde el primer día.",
      },
    ],
  },
  {
    slug: "respaldo-asistencia-nomina-sat-imss-mexico",
    titulo:
      "Asistencia y nómina: el documento fuente que te protege ante el SAT y el IMSS",
    subtitulo:
      "Las incidencias en libretas u hojas de Excel dejan tu nómina sin soporte documental. Así blindas la deducibilidad de tu gasto ante el SAT y el cálculo exacto de tus cuotas ante el IMSS.",
    seoTitulo: "Asistencia y nómina: respaldo documental ante SAT e IMSS",
    seoDescripcion:
      "Protege la deducibilidad de tu nómina ante el SAT y ajusta tus cuotas del IMSS por faltas reales con registros de asistencia digitales e inalterables.",
    categoria: "Contabilidad y Nómina",
    tiempoLectura: "4 min",
    fechaIso: "2026-12-25",
    autor: "Especialista en Contabilidad y Nómina",
    autorRol: "Contador Público Aliado · Nómina y Cumplimiento Fiscal México",
    autorBio:
      "Contador público especialista en nómina y cumplimiento fiscal para PyMEs en México: cálculo de percepciones y deducciones, timbrado de CFDI de nómina y cuotas obrero-patronales del IMSS (SUA).",
    cuerpo: [
      {
        tipo: "parrafo",
        texto:
          "Muchos dueños de negocio creen que el registro de asistencia es solo un tema interno para saber quién llegó tarde. Sin embargo, para tu contador, el control de entradas y salidas es el documento fuente que sostiene dos obligaciones críticas en México: la deducibilidad de tu nómina ante el SAT y el cálculo exacto de tus cuotas ante el IMSS.",
      },
      {
        tipo: "parrafo",
        texto:
          "Cuando las incidencias se llevan en libretas, hojas de Excel editables o mensajes sueltos, cada cierre de mes deja cabos sueltos que pueden salir caros en una revisión.",
      },
      {
        tipo: "h2",
        texto: "El vínculo directo entre asistencia, SAT e IMSS",
      },
      {
        tipo: "parrafo",
        texto:
          "Cada vez que tu contador timbra un recibo de nómina (CFDI) o presenta movimientos en el sistema del IMSS (SUA / IDSE), está declarando ante la autoridad qué días trabajó cada empleado y cuánto se le pagó por ello. Para que esa información sea sólida, el soporte operativo debe coincidir con lo timbrado:",
      },
      {
        tipo: "lista",
        ordenada: true,
        items: [
          "**Deducibilidad del gasto de nómina (SAT):** Para que los sueldos y salarios sean deducibles de ISR, deben corresponder a servicios efectivamente prestados y estar respaldados por CFDI emitidos correctamente. Si pagas horas extra o bonos de puntualidad sin un control claro que los justifique, el gasto pierde soporte documental.",
          "**Ajuste de cuotas obrero-patronales (IMSS):** Conforme a la Ley del Seguro Social, las faltas injustificadas de los trabajadores permiten descontar esos días en el cálculo de ciertas ramas del aseguramiento (hasta por siete días al mes), reduciendo el pago de cuotas patronales. Sin un registro confiable, la mayoría de las PyMEs paga el mes completo de todos sus empleados aunque hayan faltado.",
          "**Consistencia en incapacidades y ausentismos:** Cruzar los certificados de incapacidad del IMSS contra los días realmente trabajados evita pagar salarios dobles o reportar fechas equivocadas en el SUA.",
        ],
      },
      {
        tipo: "h2",
        texto: "El riesgo de los registros «editables»",
      },
      {
        tipo: "parrafo",
        texto:
          "Un error frecuente es pensar que pasar la libreta a una hoja de Excel al final de la quincena resuelve el problema. Desde el punto de vista contable y de auditoría, una tabla escrita a mano tiene dos debilidades:",
      },
      {
        tipo: "lista",
        ordenada: false,
        items: [
          "**Falta de trazabilidad:** Un archivo de Excel puede modificarse en cualquier momento sin dejar rastro de quién registró la entrada ni a qué hora real ocurrió.",
          "**Discrepancias entre lo operado y lo timbrado:** Si el encargado de tienda anota una falta pero olvida avisar al despacho contable, el CFDI sale timbrado por 15 días completos. Corregir ese error después implica cancelar recibos, reemitir y explicar diferencias en las retenciones de ISR.",
        ],
      },
      { tipo: "cta" },
      {
        tipo: "h2",
        texto: "Qué necesita tu contabilidad para estar blindada",
      },
      {
        tipo: "parrafo",
        texto:
          "Para que tu nómina sea 100% defendible tanto ante una revisión del SAT o del IMSS como ante una inspección laboral, el flujo entre tu operación y tu contador debe cumplir tres reglas:",
      },
      {
        tipo: "lista",
        ordenada: false,
        items: [
          "**Registro en tiempo real:** La marca de entrada y salida debe generarse en el momento exacto en que inicia y termina la jornada, no llenarse de memoria el viernes por la tarde.",
          "**Evidencia verificable de ubicación:** Saber que el trabajador estuvo físicamente en el centro de trabajo (o en la ruta asignada) respalda la veracidad de la jornada.",
          "**Historial inalterable y exportable:** Que el contador reciba un resumen estructurado con fechas, horas exactas e incidencias listas para aplicar en el sistema de nómina sin recapturar datos.",
        ],
      },
      {
        tipo: "h2",
        texto: "Digitaliza el soporte de tu nómina sin complicar tu operación",
      },
      {
        tipo: "parrafo",
        texto:
          "Tener este nivel de orden fiscal y contable ya no requiere sistemas empresariales costosos ni relojes checadores de pared que fallan con la luz o el internet.",
      },
      {
        tipo: "parrafo",
        texto:
          "Con PeopleCheck, cada colaborador registra su asistencia desde WhatsApp enviando su ubicación en tiempo real (plan **Lite** para equipos de hasta 10 personas desde $249 MXN/mes) o mediante verificación automática por proximidad en tu local u oficina (plan **Pro** desde $349 MXN/mes para más de 10 empleados o múltiples sucursales).",
      },
      {
        tipo: "parrafo",
        texto:
          "Así, cada quincena tu contador recibe un reporte exacto, auditable y listo para timbrar: pagas exactamente los días laborados, aprovechas los ajustes legales de cuotas ante el IMSS y mantienes tu nómina respaldada ante cualquier revisión.",
      },
    ],
  },
  {
    slug: "guia-contadores-estandarizar-prenomina-clientes-pymes",
    titulo:
      "Guía para contadores de PyMEs: cómo estandarizar el cierre de pre-nómina de tus clientes sin perseguir reportes",
    subtitulo:
      "El tiempo de tu equipo se va en perseguir fotos, audios y libretas cada quincena. Así conviertes el control de asistencia de tus clientes PyME en reportes uniformes, auditables y listos para timbrar.",
    seoTitulo: "Guía para contadores: estandariza la pre-nómina de PyMEs",
    seoDescripcion:
      "Deja de perseguir fotos y chats cada quincena. Estandariza el control de asistencia de tus clientes PyME en México con reportes listos para timbrar.",
    categoria: "Contabilidad y Nómina",
    tiempoLectura: "4 min",
    fechaIso: "2026-12-25",
    autor: "Especialista en Contabilidad y Nómina",
    autorRol: "Contador Público Aliado · Nómina y Cumplimiento Fiscal México",
    autorBio:
      "Contador público especialista en nómina y cumplimiento fiscal para PyMEs en México: cálculo de percepciones y deducciones, timbrado de CFDI de nómina y cuotas obrero-patronales del IMSS (SUA).",
    cuerpo: [
      {
        tipo: "parrafo",
        texto:
          "Si llevas la contabilidad y nómina de varias micro y pequeñas empresas en México, conoces perfectamente el cuello de botella de cada cierre de quincena: el trabajo no se atora en el cálculo fiscal ni en el timbrado, sino en perseguir al cliente para que te mande las incidencias de asistencia.",
      },
      {
        tipo: "parrafo",
        texto:
          "Cada negocio tiene su propio método improvisado. Uno te manda fotos borrosas de una libreta, otro te reenvía audios de WhatsApp explicando quién faltó, y otro te pide que «le pongas los 15 días completos» porque no llevó control, generando errores que después terminan en cancelaciones de CFDI o diferencias en el SUA.",
      },
      {
        tipo: "h2",
        texto: "El costo oculto de la pre-nómina desordenada en tu despacho",
      },
      {
        tipo: "parrafo",
        texto:
          "Para un despacho contable, el tiempo de los auxiliares y contadores es el recurso más valioso. Cuando un cliente entrega sus registros de asistencia sin estructura, tu equipo absorbe tres costos operativos que nadie te paga extra:",
      },
      {
        tipo: "lista",
        ordenada: true,
        items: [
          "**Horas de captura manual:** Transcribir horarios de imágenes o chats a una hoja de trabajo consume tiempo productivo que podrías dedicar a asesoría fiscal o a atender más clientes.",
          "**Reprocesos por información tardía:** Cuando el cliente recuerda dos días después del timbrado que un empleado tuvo una falta injustificada o una incapacidad, hay que cancelar recibos de nómina, reemitir y ajustar movimientos ante el IMSS.",
          "**Riesgo de cumplimiento para tu cliente:** Sin marcas de tiempo ni evidencia verificable de las jornadas trabajadas, tu cliente queda expuesto tanto a ajustes en cuotas obrero-patronales como a contingencias laborales si enfrenta una inspección o demanda.",
        ],
      },
      {
        tipo: "h2",
        texto: "Por qué fracasan las soluciones tradicionales en las PyMEs",
      },
      {
        tipo: "parrafo",
        texto:
          "Muchos contadores intentan pedirle a sus clientes que llenen una plantilla de Excel cada quincena, pero la mayoría la abandona al segundo mes. Por otro lado, recomendar relojes checadores biométricos tradicionales o software empresarial complejo suele chocar con la realidad de una microempresa:",
      },
      {
        tipo: "lista",
        ordenada: false,
        items: [
          "**Costo elevado:** para negocios de 3 a 15 empleados.",
          "**Curva de aprendizaje alta:** para dueños de negocio que operan en mostrador, cocina, taller o ruta.",
          "**Fallas técnicas o resistencias del personal** a descargar aplicaciones pesadas en sus teléfonos.",
        ],
      },
      { tipo: "cta" },
      {
        tipo: "h2",
        texto: "Cómo estandarizar a tus clientes con fricción cero",
      },
      {
        tipo: "parrafo",
        texto:
          "La forma más efectiva de que tus clientes te entreguen una pre-nómina limpia es darles una herramienta que use algo que su equipo ya abre decenas de veces al día: WhatsApp.",
      },
      {
        tipo: "parrafo",
        texto:
          "Con PeopleCheck, puedes estandarizar el control de asistencia de toda tu cartera de PyMEs en cuestión de minutos:",
      },
      {
        tipo: "lista",
        ordenada: false,
        items: [
          "**Para microempresas (1 a 10 empleados) — PeopleCheck Lite ($249 MXN/mes):** Los trabajadores registran su entrada y salida enviando su ubicación en tiempo real directamente por WhatsApp. Sin instalar apps ni comprar hardware.",
          "**Para negocios en crecimiento o varias sucursales (+10 empleados) — PeopleCheck Pro (desde $349 MXN/mes):** Verificación automática por proximidad mediante baliza Bluetooth (Beacon) en el centro de trabajo, con registro válido incluso sin conexión a internet.",
        ],
      },
      {
        tipo: "h2",
        texto: "Qué gana tu despacho al recomendar PeopleCheck",
      },
      {
        tipo: "parrafo",
        texto:
          "Al implementar un estándar único de asistencia en tus clientes, transformas el cierre de quincena:",
      },
      {
        tipo: "lista",
        ordenada: false,
        items: [
          "**Reportes uniformes listos para importar:** Recibes un concentrado digital claro con días laborados, retardos, faltas y tiempo extra ya calculados, sin importar si el cliente tiene una cafetería, una clínica o un taller.",
          "**Cero interpretación de papeles sueltos:** Cada registro cuenta con fecha, hora exacta y validación de ubicación inalterable.",
          "**Mayor valor agregado como asesor:** Ayudas a tus clientes a blindarse ante las reglas de control de jornada de la STPS y a optimizar sus cuotas del IMSS por ausentismos reales, fortaleciendo su confianza en tu despacho.",
        ],
      },
      {
        tipo: "h2",
        texto: "Estándariza tu cartera de clientes hoy",
      },
      {
        tipo: "parrafo",
        texto:
          "Si quieres eliminar el caos de cada quincena en tu despacho y ofrecerle a tus clientes una solución accesible, legalmente sólida y fácil de usar desde el primer día, conoce cómo funciona PeopleCheck y úsalo como el estándar de pre-nómina para todas las PyMEs que asesores.",
      },
    ],
  },
  {
    slug: "reloj-biometrico-vs-app-gps-vs-beacon-ble-asistencia-2027",
    titulo:
      "Reloj biométrico, app con GPS o Beacon BLE: ¿Qué reloj checador conviene más para cumplir con la LFT en 2027?",
    subtitulo:
      "Comparamos el costo real, la prevención de fraudes y la operación diaria de los relojes checadores biométricos, las apps solo con GPS y la tecnología Beacon BLE para cumplir con la LFT en 2027.",
    seoTitulo: "Reloj biométrico vs. App GPS vs. Beacon BLE: ¿Cuál elegir?",
    seoDescripcion:
      "Analizamos el costo real, la seguridad contra fraudes y el cumplimiento con la LFT 2027 de relojes checadores, apps solo con GPS y tecnología Beacon BLE.",
    categoria: "Operación PyME",
    tiempoLectura: "4 min",
    fechaIso: "2026-12-27",
    autor: "Especialista en Operación PyME",
    autorRol: "Consultor(a) Aliado(a) · Operación y Tecnología para PyMEs México",
    autorBio:
      "Especialista en operación y tecnología para micro y pequeñas empresas en México. Asesor(a) en implementación de sistemas de control de asistencia, cobros digitales y procesos administrativos para negocios de mostrador, cocina, taller y sucursal.",
    cuerpo: [
      {
        tipo: "parrafo",
        texto:
          "Con la entrada en vigor de la jornada laboral de 46 horas en 2027 y el aumento en las inspecciones de la Secretaría del Trabajo y Previsión Social (STPS), llevar el control de asistencia en una libreta o en un archivo de Excel editable ya no es una opción segura. Hoy, ante cualquier desacuerdo por horas extra, **la carga de la prueba recae directamente sobre el patrón**.",
      },
      {
        tipo: "parrafo",
        texto:
          "Cuando un dueño de negocio decide digitalizar sus registros, suele encontrarse con tres caminos: comprar el clásico reloj checador de huella para la pared, contratar una aplicación móvil que funciona solo con GPS, o dar el salto a sistemas híbridos con proximidad Bluetooth (BLE).",
      },
      {
        tipo: "parrafo",
        texto:
          "En esta guía comparamos a fondo las tres tecnologías en costo real, prevención de fraudes y operación diaria para que elijas la que mejor protege a tu empresa.",
      },
      {
        tipo: "h2",
        texto: "1. El reloj biométrico tradicional (huella o rostro)",
      },
      {
        tipo: "parrafo",
        texto:
          "Durante años fue el estándar en fábricas y oficinas grandes, pero en la operación diaria de comercios, restaurantes, talleres y sucursales pequeñas presenta fricciones importantes:",
      },
      {
        tipo: "lista",
        ordenada: false,
        items: [
          "**Inversión y mantenimiento:** Un equipo confiable cuesta entre **$3,500 y $12,000 MXN** por sucursal, más la instalación eléctrica y de red. Si tienes tres sucursales, el gasto inicial se dispara antes de registrar la primera asistencia.",
          "**Fallas en entornos reales:** En cocinas, talleres mecánicos, clínicas o comercios donde el personal usa guantes, tiene las manos húmedas o con grasa, los lectores de huella fallan constantemente. Esto obliga al encargado a anotar la entrada «a mano», rompiendo la validez de la bitácora.",
          "**Cuellos de botella:** Cuando 15 o 20 personas entran al mismo turno, se forman filas de hasta 10 minutos frente a la pared. Es tiempo productivo perdido y motivo de fricción sobre quién llegó realmente a tiempo.",
        ],
      },
      {
        tipo: "h2",
        texto: "2. Apps móviles basadas únicamente en GPS o códigos QR",
      },
      {
        tipo: "parrafo",
        texto:
          "Para evitar comprar hardware, muchos negocios migran a aplicaciones en el celular del empleado que piden su ubicación GPS o escanear un código QR en el mostrador. Aunque eliminan los cables, abren nuevas vulnerabilidades:",
      },
      {
        tipo: "lista",
        ordenada: false,
        items: [
          "**El problema del Fake GPS:** Hoy existen decenas de aplicaciones gratuitas que permiten a cualquier usuario falsificar su ubicación satelital. Un empleado puede marcar su entrada desde su casa simulando que ya está en la puerta del negocio.",
          "**Dependencia total de internet:** Si tu local está en una plaza comercial con mala recepción, en un sótano o en una zona donde fallan los datos móviles, el empleado simplemente no puede registrar su turno.",
          "**Precisión limitada en interiores:** El GPS satelital pierde exactitud bajo techo y puede ubicar al trabajador a 50 o 100 metros de distancia, generando dudas sobre si realmente ingresó al establecimiento.",
        ],
      },
      {
        tipo: "h2",
        texto:
          "3. La alternativa híbrida: App nativa + Beacon BLE (PeopleCheck Pro)",
      },
      {
        tipo: "parrafo",
        texto:
          "Un beacon BLE (Bluetooth Low Energy) es un pequeño transmisor inalámbrico del tamaño de una moneda gruesa que emite una señal encriptada de corto alcance. No requiere cables, funciona con una batería que dura años y se coloca en segundos dentro de tu negocio.",
      },
      {
        tipo: "parrafo",
        texto:
          "Al combinar este dispositivo con una aplicación móvil nativa (como lo hace PeopleCheck Pro), se eliminan las desventajas de los dos modelos anteriores:",
      },
      {
        tipo: "lista",
        ordenada: false,
        items: [
          "**Doble candado antifraude:** Para que el sistema valide una entrada o salida, el celular del empleado debe confirmar su ubicación GPS y detectar físicamente la señal Bluetooth del beacon dentro del local. Es imposible engañarlo con Fake GPS desde lejos.",
          "**Modo Offline real:** Si se cae el internet de la sucursal o el empleado no tiene saldo de datos, la aplicación valida la proximidad con el beacon, sella la hora con el reloj certificado del dispositivo y sincroniza el registro automáticamente en cuanto recupera conexión.",
          "**Cero filas y cero obras:** Todos tus empleados registran su entrada al mismo tiempo desde su propio teléfono al cruzar la puerta, sin tocar pantallas compartidas ni esperar turnos.",
        ],
      },
      { tipo: "cta" },
      {
        tipo: "h2",
        texto: "Comparativa rápida frente a frente",
      },
      {
        tipo: "lista",
        ordenada: false,
        items: [
          "**Costo inicial de equipo:** Reloj biométrico: alto ($3,500 a $12,000+ MXN por punto) · App solo GPS / QR: $0 MXN · PeopleCheck Pro (app + Beacon BLE): $0 MXN en planes anuales o +20 empleados (pago único bajo en planes menores).",
          "**Protección contra fraude:** Reloj biométrico: alta (si el sensor no falla) · App solo GPS / QR: baja (vulnerable a Fake GPS) · PeopleCheck Pro: máxima, exige GPS + cercanía física real al beacon.",
          "**Operación sin internet:** Reloj biométrico: guarda local, pero requiere extracción manual · App solo GPS / QR: no permite checar sin datos · PeopleCheck Pro: nativa, registra offline y sincroniza después.",
          "**Tiempos de registro:** Reloj biométrico: lentos (filas en cambios de turno) · App solo GPS / QR: variables según señal GPS · PeopleCheck Pro: instantáneos y simultáneos.",
          "**Evidencia para LFT / STPS:** Reloj biométrico: requiere limpieza manual en Excel · App solo GPS / QR: depende del proveedor · PeopleCheck Pro: automática, reportes inalterables en .PDF, .CSV y .JSON.",
        ],
      },
      {
        tipo: "h2",
        texto: "¿Qué ruta te conviene según el tamaño de tu operación?",
      },
      {
        tipo: "parrafo",
        texto:
          "No todos los negocios necesitan el mismo nivel de infraestructura desde el primer día:",
      },
      {
        tipo: "lista",
        ordenada: true,
        items: [
          "**Si tienes de 1 a 10 empleados en un solo local con buena señal:** No necesitas gastar en hardware ni obligar a tu equipo a descargar aplicaciones. Con **PeopleCheck Lite**, tu personal registra su entrada y salida directamente por WhatsApp compartiendo su ubicación en tiempo real. Puedes probarlo gratis durante todo tu primer mes (después $249 MXN/mes).",
          "**Si tienes más de 10 empleados, varias sucursales o zonas sin internet:** Necesitas blindaje físico y operación sin conexión. **PeopleCheck Pro** ($349 MXN/mes base hasta 10 empleados) te entrega reportes auditables, modo offline y respaldo con beacon BLE (incluido sin costo en planes anuales o equipos de 20 o más colaboradores).",
        ],
      },
      {
        tipo: "h2",
        texto: "Evalúa el costo exacto para tu equipo",
      },
      {
        tipo: "parrafo",
        texto:
          "Deja atrás las libretas y los relojes costosos antes de que inicien las revisiones de 2027. Calcula cuánto pagarías por tu plantilla actual y elige el plan que mejor se adapte a tu operación en peoplecheck.app.",
      },
    ],
  },
  {
    slug: "por-que-beacon-ble-supera-qr-geocerca-gps-control-asistencia",
    titulo:
      "Por qué el Beacon BLE supera al código QR y a la geocerca GPS para evitar el robo de tiempo en tu negocio",
    subtitulo:
      "Las apps que solo usan QR o geocerca GPS dejan abierta la puerta al robo de tiempo y al Fake GPS. Así cierra esas brechas la proximidad Bluetooth (BLE) con respaldo offline.",
    seoTitulo: "Por qué un Beacon BLE supera al QR y al GPS para asistencia",
    seoDescripcion:
      "Descubre cómo evitar el robo de tiempo, el Fake GPS y las fotos de códigos QR en tu negocio utilizando proximidad Bluetooth (BLE) con respaldo offline.",
    categoria: "Seguridad y Control",
    tiempoLectura: "4 min",
    fechaIso: "2026-12-27",
    autor: "Especialista en Seguridad y Control",
    autorRol: "Consultor(a) Aliado(a) · Seguridad y Control de Asistencia México",
    autorBio:
      "Especialista en prevención de fraudes en el registro de asistencia y seguridad operativa para PyMEs en México. Asesor(a) en implementación de control de asistencia con verificación de presencia física, operación offline y cumplimiento laboral.",
    cuerpo: [
      {
        tipo: "parrafo",
        texto:
          "Digitalizar el control de asistencia es uno de los pasos más urgentes para cualquier empresa en México de cara a la jornada de 46 horas de 2027. Sin embargo, muchos dueños de negocio dan el salto a aplicaciones móviles que prometen control total usando únicamente geocercas GPS o códigos QR impresos, solo para descubrir meses después que el «robo de tiempo» sigue ocurriendo frente a sus ojos.",
      },
      {
        tipo: "parrafo",
        texto:
          "Cuando un sistema de asistencia es fácil de burlar, no solo pierdes horas pagadas que no se trabajaron: también debilitas la validez de tus bitácoras ante una revisión de la STPS o una demanda laboral.",
      },
      {
        tipo: "parrafo",
        texto:
          "Aquí te explicamos por qué las soluciones basadas solo en QR o GPS tienen fallas críticas en la operación diaria y cómo la tecnología de proximidad por Beacon BLE cierra esas brechas por completo.",
      },
      {
        tipo: "h2",
        texto: "1. El problema del código QR: se comparte en segundos por WhatsApp",
      },
      {
        tipo: "parrafo",
        texto:
          "Pegar un código QR en el mostrador o en la pared parece la solución más económica para que tu equipo registre su entrada con la cámara del celular. En la práctica, tiene tres debilidades graves:",
      },
      {
        tipo: "lista",
        ordenada: false,
        items: [
          "**La trampa de la foto:** Basta con que un empleado que ya llegó al local le tome una foto al QR y la envíe por WhatsApp al compañero que viene retrasado en el transporte para que este registre su entrada a tiempo desde kilómetros de distancia.",
          "**Desgaste en ambientes reales:** En cocinas, talleres mecánicos, bodegas o mostradores con mucho flujo, los códigos impresos se mojan, se manchan de grasa, se despegan o pierden contraste con el reflejo de la luz, impidiendo que la cámara los lea.",
          "**Filas en hora pico:** Cuando 15 personas entran al mismo turno, se forma un cuello de botella frente al mismo letrero esperando turno para enfocar la pantalla.",
        ],
      },
      {
        tipo: "parrafo",
        texto:
          "**Cómo lo resuelve el Beacon BLE:** Un beacon es un pequeño transmisor inalámbrico encriptado del tamaño de una moneda gruesa. No tiene nada visible que fotografiar ni escanear: el celular del trabajador debe estar físicamente dentro del rango de señal Bluetooth del local para habilitar el botón de entrada, permitiendo que todos registren al mismo tiempo al cruzar la puerta.",
      },
      {
        tipo: "h2",
        texto:
          "2. El problema de la geocerca GPS: fácil de engañar y poco precisa bajo techo",
      },
      {
        tipo: "parrafo",
        texto:
          "Las aplicaciones que dependen exclusivamente de la ubicación satelital (GPS) funcionan bien en espacios abiertos, pero fallan exactamente donde opera tu personal: dentro de un inmueble.",
      },
      {
        tipo: "lista",
        ordenada: false,
        items: [
          "**Vulnerabilidad ante apps de Fake GPS:** Hoy existen decenas de aplicaciones gratuitas que cualquier usuario descarga en segundos para falsificar su ubicación en el mapa. Un empleado puede simular que ya está parado en la puerta de tu negocio mientras sigue en su casa.",
          "**Márgenes de error en interiores:** Cuando un local tiene techo de concreto, lámina o está dentro de una plaza comercial, la señal satelital rebota y pierde exactitud. El sistema puede ubicar al trabajador con un margen de error de hasta 80 metros, permitiéndole checar desde el estacionamiento, la calle o el local vecino.",
          "**Bloqueos por falta de internet:** Si se cae el Wi-Fi de tu sucursal o el empleado se quedó sin datos móviles al final de la quincena, una app de puro GPS se congela y no permite registrar la asistencia.",
        ],
      },
      {
        tipo: "parrafo",
        texto:
          "**Cómo lo resuelve el Beacon BLE:** En PeopleCheck Pro combinamos un doble candado antifraude. El sistema exige que el teléfono valide tanto su ubicación GPS como la cercanía física real al beacon mediante Bluetooth de baja energía (BLE). Además, como la comunicación con el beacon es local, funciona 100 % sin internet: la app valida la presencia, sella la hora con reloj certificado y sincroniza el registro en cuanto vuelve la conexión.",
      },
      {
        tipo: "h2",
        texto: "3. El mito del mantenimiento y la privacidad del equipo",
      },
      {
        tipo: "parrafo",
        texto:
          "Muchos dueños dudan en incorporar dispositivos físicos por temor a instalaciones complicadas o quejas del personal. En realidad, los beacons industriales modernos (como el Teltonika EYE Beacon que integramos en PeopleCheck Pro) están diseñados para olvidarse de ellos:",
      },
      {
        tipo: "lista",
        ordenada: false,
        items: [
          "**Instalación invisible en 10 segundos:** No requiere cables, enchufes ni perforaciones. Se coloca oculto debajo de un mostrador, detrás de un estante o en el techo, y su carcasa resiste agua y polvo (certificación IP67).",
          "**Batería de larga duración:** Funciona durante años sin necesidad de recargarse.",
          "**Cero impacto en el celular del empleado:** Utiliza tecnología Bluetooth Low Energy (la misma de los audífonos inalámbricos) y no rastrea al trabajador fuera de su horario ni de la sucursal; únicamente confirma que está presente en el momento exacto en que presiona «Entrada» o «Salida».",
        ],
      },
      {
        tipo: "h2",
        texto: "Comparativa: ¿Qué tan blindado está tu registro hoy?",
      },
      {
        tipo: "lista",
        ordenada: false,
        items: [
          "**Resistencia a trampas:** Código QR impreso: baja (se envía por foto) · App solo con geocerca GPS: baja (vulnerable a Fake GPS) · PeopleCheck Pro (GPS + Beacon BLE): máxima (exige presencia física real).",
          "**Precisión dentro del local:** Código QR impreso: depende de la cámara y la luz · App solo con geocerca GPS: baja (falla bajo techo o plazas) · PeopleCheck Pro: exacta (delimita el interior del negocio).",
          "**Registro sin internet:** Código QR impreso: no funciona sin red · App solo con geocerca GPS: no funciona sin datos ni Wi-Fi · PeopleCheck Pro: modo Offline nativo con sincronización.",
          "**Control multisucursal:** Código QR impreso: fácil de confundir códigos · App solo con geocerca GPS: imprecisa en locales cercanos · PeopleCheck Pro: identificador único por cada sucursal.",
        ],
      },
      { tipo: "cta" },
      {
        tipo: "h2",
        texto: "Da el salto a un control de asistencia sin fugas",
      },
      {
        tipo: "parrafo",
        texto:
          "Si tienes más de 10 empleados, varias sucursales o zonas con mala señal de internet, depender de un QR o del GPS tradicional deja abierta la puerta a registros falsos y reportes incompletos.",
      },
      {
        tipo: "parrafo",
        texto:
          "Con PeopleCheck Pro obtienes doble candado antifraude, operación offline y reportes auditables en .PDF, .CSV y .JSON listos para cualquier revisión de la LFT, desde $349 MXN/mes (y con tu Teltonika EYE Beacon incluido sin costo en planes anuales o equipos de 20 o más personas).",
      },
      {
        tipo: "parrafo",
        texto:
          "Conoce cómo funciona PeopleCheck Pro y cotiza tu equipo en peoplecheck.app/pro.",
      },
    ],
  },
  {
    slug: "control-asistencia-guardias-seguridad-privada-beacon-ble",
    titulo:
      "Caso de uso: Cómo una empresa de seguridad privada controla 45 guardias en 12 casetas sin instalar cables ni relojes",
    subtitulo:
      "Vigilancia intramuros en fraccionamientos, bodegas y plazas: así controla 45 elementos en 12 casetas con beacons BLE, modo offline y reportes auditables para la LFT 2027.",
    seoTitulo: "Control de asistencia para guardias con Beacons BLE",
    seoDescripcion:
      "Caso real: cómo una empresa de seguridad privada elimina el abandono de puesto, las fotos falsas por WhatsApp y la falta de señal con PeopleCheck Pro.",
    categoria: "Casos de Uso",
    tiempoLectura: "4 min",
    fechaIso: "2026-12-27",
    autor: "Especialista en Seguridad Privada",
    autorRol: "Consultor(a) Aliado(a) · Seguridad Privada y Operación en Campo México",
    autorBio:
      "Especialista en operación de empresas de seguridad privada y vigilancia intramuros en México. Asesor(a) en control de asistencia para guardias en campo, prevención de abandono de puesto y cumplimiento documental ante la LFT 2027.",
    cuerpo: [
      {
        tipo: "parrafo",
        texto:
          "En las empresas de seguridad privada y vigilancia intramuros, la rentabilidad y la reputación del negocio dependen de una sola cosa: que el guardia esté en su puesto a la hora exacta.",
      },
      {
        tipo: "parrafo",
        texto:
          "Sin embargo, controlar relevos de turnos de 12x12 o 24x24 horas en múltiples puntos —como fraccionamientos, bodegas industriales, plazas comerciales o terrenos en obra— suele convertirse en una pesadilla operativa para los supervisores.",
      },
      {
        tipo: "parrafo",
        texto:
          "En este caso de uso analizamos cómo una empresa de seguridad privada con 45 elementos distribuidos en 12 servicios distintos reemplazó las llamadas de confirmación y los reportes por WhatsApp por un sistema auditado con PeopleCheck Pro.",
      },
      {
        tipo: "h2",
        texto:
          "El problema: «Todo sin novedad» por WhatsApp, pero puestos descubiertos",
      },
      {
        tipo: "parrafo",
        texto:
          "Antes de digitalizar su operación, la empresa enfrentaba cuatro fugas críticas cada semana:",
      },
      {
        tipo: "lista",
        ordenada: true,
        items: [
          "**Imposibilidad de instalar relojes biométricos:** Los clientes (condominios, parques industriales y comercios) no permiten perforar paredes, jalar cableado eléctrico ni conectar equipos a su red de Wi-Fi para controlar al personal externo de vigilancia.",
          "**El engaño de la selfie y la ubicación:** Los guardias enviaban su ubicación y fotografía por WhatsApp al iniciar turno. Sin embargo, los supervisores detectaron casos donde el elemento tomaba la foto desde la esquina o usaba aplicaciones de Fake GPS para simular que ya había relevado a su compañero.",
          "**Casetas sin señal o en sótanos:** Varios servicios estaban ubicados en estacionamientos subterráneos, naves industriales con techo de lámina o zonas periféricas con mala recepción móvil, impidiendo que las apps tradicionales de GPS registraran la entrada a tiempo.",
          "**Fricción en el cálculo de turnos dobles y horas extra:** Al cierre de la quincena, reconstruir qué guardia cubrió un descanso o hizo un turno doble a partir de mensajes de chat tomaba más de 10 horas administrativas y generaba errores de nómina.",
        ],
      },
      {
        tipo: "h2",
        texto:
          "La solución: un Beacon BLE en cada caseta y modo offline en el celular",
      },
      {
        tipo: "parrafo",
        texto:
          "La empresa implementó PeopleCheck Pro colocando un Teltonika EYE Beacon en cada uno de sus 12 puntos de vigilancia y configurando la app nativa en los teléfonos de sus 45 guardias. Así transformaron su operación diaria en tres pasos:",
      },
      {
        tipo: "h2",
        texto: "1. Instalación invisible sin pedir permisos ni obras al cliente",
      },
      {
        tipo: "parrafo",
        texto:
          "Cada beacon tiene el tamaño de una moneda gruesa, funciona con batería interna de larga duración y cuenta con certificación IP67 (resistente a lluvia, polvo y humedad). Los supervisores fijaron un beacon oculto dentro de cada caseta, pluma de acceso o cuarto de control en menos de un minuto, sin cables ni conexión eléctrica.",
      },
      {
        tipo: "h2",
        texto: "2. Relevo de turno con doble candado físico",
      },
      {
        tipo: "parrafo",
        texto:
          "Al llegar a su servicio, el guardia abre la aplicación de PeopleCheck y presiona «Entrada». El sistema exige que se cumplan dos condiciones simultáneas:",
      },
      {
        tipo: "lista",
        ordenada: false,
        items: [
          "**Confirmar la ubicación GPS del inmueble.**",
          "**Detectar la señal Bluetooth encriptada del beacon asignado específicamente a esa caseta.**",
        ],
      },
      {
        tipo: "parrafo",
        texto:
          "Si el guardia está en la calle, en el transporte o intentando usar Fake GPS desde su casa, el botón simplemente no valida el registro.",
      },
      {
        tipo: "h2",
        texto: "3. Registro garantizado en sótanos y zonas sin datos",
      },
      {
        tipo: "parrafo",
        texto:
          "En tres de las bodegas industriales donde no entra la señal celular, los guardias registran su entrada y salida sin problema gracias al modo offline nativo. La app valida la proximidad física con el beacon, sella la hora exacta con el reloj certificado del teléfono y sube la evidencia automáticamente en cuanto el guardia sale a una zona con señal.",
      },
      {
        tipo: "h2",
        texto: "Resultados obtenidos en los primeros 60 días",
      },
      {
        tipo: "lista",
        ordenada: false,
        items: [
          "**Cero abandono de puesto no detectado:** El centro de monitoreo visualiza en tiempo real qué casetas ya completaron su relevo y cuáles tienen retraso, permitiendo enviar un cubre-turnos antes de que el cliente reporte una queja.",
          "**Ahorro de $75,000+ MXN en hardware:** Evitaron comprar, instalar y dar mantenimiento a 12 relojes biométricos de pared.",
          "**Pre-nómina lista en 15 minutos:** Al final de la quincena, el área administrativa descarga la bitácora consolidada en .CSV y .PDF con las horas exactas trabajadas por guardia y por servicio, respaldando cada pago y cumpliendo con los requisitos de auditoría de la LFT 2027.",
        ],
      },
      { tipo: "cta" },
      {
        tipo: "h2",
        texto: "¿Gestionas guardias, promotores o personal en campo?",
      },
      {
        tipo: "parrafo",
        texto:
          "Si tu equipo trabaja en distintos puntos de venta, casetas, obras o sucursales sin infraestructura propia, no necesitas gastar miles de pesos en relojes ni resignarte a reportes manuales.",
      },
      {
        tipo: "parrafo",
        texto:
          "Con PeopleCheck Pro obtienes control físico por proximidad BLE, modo offline y reportes inalterables desde $349 MXN/mes (con beacons incluidos sin costo en contratos anuales o equipos de 20 o más elementos).",
      },
      {
        tipo: "parrafo",
        texto:
          "Cotiza tu plantilla de seguridad o personal en campo en peoplecheck.app/pro.",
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
