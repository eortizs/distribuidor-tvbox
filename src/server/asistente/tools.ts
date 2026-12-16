import { isOwnerRole } from "@/server/auth/types"
import { EXPENSE_CATEGORIES } from "@/lib/finanzas"
import {
  esArticuloIdValido,
  mezclarCambiosArticulo,
  umEtiqueta,
  validarArticuloInput,
  type Articulo,
  type CambiosArticulo,
} from "@/lib/articulos"
import { isRenewalMonths } from "@/lib/flujotv"
import type { FlujoClient, RenewalMonths } from "@/lib/flujotv"
import { foldTerm, formatFlujoDate } from "@/lib/flujotv"
import {
  isPaqueteMonths,
  PAQUETE_COUPON_CODE,
  PAQUETES,
  paqueteBonusMonths,
} from "@/lib/paquetes"
import type { PaqueteMonths } from "@/lib/paquetes"
import { POSTIT_DESTINATARIOS_MAX, validarPostItDatos } from "@/lib/postit"
import {
  esUuidPromocion,
  estadoPromocion,
  validarComboInput,
  validarPromocionInput,
  type Combo,
  type PromocionArticulo,
} from "@/lib/promociones"
import { getAccountDistribuidorName } from "@/server/auth/accounts"
import type { AuthUser, UserRole } from "@/server/auth/types"
import {
  actualizarArticulo,
  crearArticulo,
  listarArticulos,
  listarCategorias,
  obtenerArticulo,
  obtenerArticuloPorSku,
  type EstadoFiltro,
} from "@/server/articulos/repository"
import { pool } from "@/server/db"
import { FLUJO_PURCHASE_TIMEOUT_MS } from "@/server/flujotv/client"
import { FlujoApiError } from "@/server/flujotv/errors"
import {
  fetchFlujoClientNames,
  getFlujoClient,
  getFlujoUserResellers,
  listFlujoClients,
} from "@/server/flujotv/service"
import {
  clientDistributor,
  assertFlujoPurchaseScope,
  resolveClientScope,
  scopeFlujoClients,
} from "@/server/flujotv/scope"
import {
  createExpense,
  listExpenses,
  summarizeExpenses,
  validateExpenseInput,
} from "@/server/finanzas/gastos"
import { MercadoPagoError } from "@/server/mercadopago/errors"
import { isCouponQaEnabled, licensePriceMxnOrNull } from "@/server/mercadopago/config"
import { clientLicensePriceMxnOrNull } from "@/server/clientes/metadata"
import { createCouponOrder, getMpOrder } from "@/server/mercadopago/service"
import { getSaldosActual } from "@/server/saldo/service"
import { getHiddenModules } from "@/server/modulos/visibility"
import {
  listDestinatariosPostIt,
  listEnviosPostIt,
} from "@/server/postit/repository"
import { enviarPostIt } from "@/server/postit/service"
import {
  actualizarCombo,
  actualizarPromocion,
  crearCombo,
  crearPromocion,
  listarCombos,
  listarPromociones,
} from "@/server/recompensas/promociones"
import {
  UBICACIONES_PROPIAS_TOOL,
  formatearFechaCdmx,
} from "@/lib/wa-ubicacion"
import {
  modoEtiqueta,
  normalizarModo,
} from "@/lib/reloj-checador"
import {
  actualizarModoDeTodos,
  actualizarPunto,
  listarPuntos,
  type PuntoAcceso,
} from "@/server/reloj-checador/repository"
import { ultimasUbicacionesDeUsuario } from "@/server/whatsapp/ubicaciones"
import { resolvePaymentOrderWhatsAppNumber } from "@/server/links-pago/wa-link"
import { listarVista } from "@/server/tickets/service"
import { AppError } from "@/server/umejson/types"

/*
 * Data tools for the assistant. The session user id is injected server-side on
 * every execution, so the model can never read or write another user's
 * expenses: tool arguments only ever carry expense data, never identity.
 *
 * Business tools (saldos, clientes FlujoTV, vencimientos, tickets, paquetes,
 * órdenes y renovaciones pagadas con cupones) comparten esta capa con el
 * agente de WhatsApp: misma validación, mismo alcance (el distribuidor solo
 * ve/opera sus clientes) y errores como JSON para el modelo. El canje de
 * renovaciones exige confirmación explícita (`confirmar: true`) y usa el
 * mismo guard de alcance y la misma createCouponOrder idempotente que las
 * rutas HTTP.
 *
 * Catálogo de artículos (módulo Artículos/Servicios): mismas funciones del
 * repositorio que las rutas /api/articulos (RLS del tenant aplica igual) con
 * el gating de visibilidad del hub — el propietario siempre puede, la
 * sucursal solo con el módulo visible y las cuentas sin negocio no tocan el
 * catálogo. La edición mezcla en el servidor (mezclarCambiosArticulo): el
 * modelo cambia solo los campos pedidos sin pisar el resto con datos
 * truncados del listado.
 *
 * Post-it (módulo /modulos/post-it): broadcast por WhatsApp operado con el
 * MISMO servicio `enviarPostIt` de la acción del panel — mismas guardias
 * (tope de destinatarios, tope horario, supresión auto-chat) y el mismo
 * gating de visibilidad del hub que el catálogo.
 */

const DAY_DESC =
  "Fecha del gasto en formato YYYY-MM-DD (calendario de Ciudad de México). Resuelve fechas relativas con la fecha actual del sistema."

/** Presupuesto propio de las tools para la guarda de alcance contra el panel. */
const TOOL_FLUJO_TIMEOUT_MS = 15_000

export const ASSISTANT_TOOLS = [
  {
    type: "function",
    function: {
      name: "registrar_gasto",
      description:
        "Registra un gasto del usuario. Úsala cuando el usuario pida anotar, registrar o guardar un gasto. Devuelve el gasto guardado con su equivalente en MXN.",
      parameters: {
        type: "object",
        properties: {
          descripcion: {
            type: "string",
            maxLength: 300,
            description: "Descripción breve del gasto (ej. 'Compra de 10 TVBox').",
          },
          categoria: {
            type: "string",
            enum: [...EXPENSE_CATEGORIES],
            description: "Categoría del gasto. Si el usuario no la indica, infiere la más adecuada.",
          },
          monto: {
            type: "number",
            exclusiveMinimum: 0,
            description: "Monto del gasto, mayor a 0.",
          },
          moneda: {
            type: "string",
            enum: ["MXN", "USD"],
            description: "Moneda en que se pagó el gasto.",
          },
          fecha: {
            type: "string",
            pattern: "^\\d{4}-\\d{2}-\\d{2}$",
            description: DAY_DESC,
          },
          notas: {
            type: "string",
            maxLength: 1000,
            description: "Notas opcionales (proveedor, método de pago, contexto).",
          },
        },
        required: ["descripcion", "categoria", "monto", "moneda", "fecha"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "consultar_gastos",
      description:
        "Consulta los gastos del usuario con filtros opcionales. Devuelve la lista de gastos con montos, monedas y equivalentes en MXN.",
      parameters: {
        type: "object",
        properties: {
          desde: {
            type: "string",
            pattern: "^\\d{4}-\\d{2}-\\d{2}$",
            description: `Fecha inicial del rango (inclusive). ${DAY_DESC}`,
          },
          hasta: {
            type: "string",
            pattern: "^\\d{4}-\\d{2}-\\d{2}$",
            description: `Fecha final del rango (inclusive). ${DAY_DESC}`,
          },
          categoria: {
            type: "string",
            enum: [...EXPENSE_CATEGORIES],
            description: "Filtra por una sola categoría.",
          },
          texto: {
            type: "string",
            maxLength: 100,
            description: "Texto a buscar dentro de la descripción o notas.",
          },
          limite: {
            type: "integer",
            minimum: 1,
            maximum: 50,
            description: "Cantidad máxima de gastos a devolver (por defecto 20).",
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "resumen_gastos",
      description:
        "Genera el resumen (estado de cuenta) de gastos del usuario en un periodo: total en MXN, desglose por categoría y por mes, y USD pendiente de conversión. Úsala para reportes, totales y cálculos del estado de cuenta.",
      parameters: {
        type: "object",
        properties: {
          desde: {
            type: "string",
            pattern: "^\\d{4}-\\d{2}-\\d{2}$",
            description: `Inicio del periodo (inclusive). Por defecto, el 1 de enero del año en curso. ${DAY_DESC}`,
          },
          hasta: {
            type: "string",
            pattern: "^\\d{4}-\\d{2}-\\d{2}$",
            description: `Fin del periodo (inclusive). Por defecto, hoy. ${DAY_DESC}`,
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "consultar_saldos",
      description:
        "Consulta el saldo vigente de la cuenta: pesos en cupones (billetera para renovaciones de licencias FlujoTV) y en tokens (herramientas con APIs de pago).",
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "buscar_clientes",
      description:
        "Busca clientes de FlujoTV del alcance de la cuenta con la MISMA fuente y campos que el módulo Clientes de la app (los mismos que ve en la GUI). Sin filtro devuelve los primeros del listado; con filtro busca por usuario, correo o nombre. Cada cliente viene con la tarjeta completa de la GUI: usuario, nombre, correo, estado, dias_restantes y dias_compacto («13d», «—» sin dato), vence ya formateado («13 nov 2026»), socio y plan. Para responder «¿cuándo vence X?» cita exactamente: vence <vence> (<dias_compacto>) y, si existe, socio: <socio>.",
      parameters: {
        type: "object",
        properties: {
          filtro: {
            type: "string",
            maxLength: 80,
            description:
              "Texto de búsqueda opcional (usuario, correo o nombre; sin acentos también coincide).",
          },
          limite: {
            type: "integer",
            minimum: 1,
            maximum: 50,
            description: "Cantidad máxima de clientes a devolver (por defecto 20).",
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "proximos_vencimientos",
      description:
        "Lista los clientes de FlujoTV del alcance de la cuenta que vencen en los próximos N días (default 7; acepta 1 a 90), el más próximo primero. Cada cliente trae la misma tarjeta que el módulo Clientes: usuario, nombre, estado, dias_compacto («13d»), vence ya formateado («13 nov 2026»), socio y plan.",
      parameters: {
        type: "object",
        properties: {
          dias: {
            type: "integer",
            minimum: 1,
            maximum: 90,
            description: "Ventana en días (por defecto 7).",
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "consultar_tickets",
      description:
        "Lista los tickets de compra (Altas de tickets) de la cuenta con su estado de revisión y los datos extraídos (comercio, fecha, total).",
      parameters: {
        type: "object",
        properties: {
          estado: {
            type: "string",
            enum: ["borrador", "revision", "confirmado"],
            description: "Filtra por estado; sin filtro devuelve todos.",
          },
          limite: {
            type: "integer",
            minimum: 1,
            maximum: 20,
            description: "Cantidad máxima de tickets a devolver (por defecto 10).",
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "consultar_paquetes",
      description:
        "Catálogo de paquetes de renovación FlujoTV (3, 6 y 12 meses con meses gratis) y su precio en MXN pagado con cupón. Úsala para informar costos de paquetes.",
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "ultimas_ordenes",
      description:
        "Lista las últimas órdenes de pago/renovación de esta cuenta (Mercado Pago, transferencia, cupón y abonos de saldo), la más nueva primero.",
      parameters: {
        type: "object",
        properties: {
          limite: {
            type: "integer",
            minimum: 1,
            maximum: 15,
            description: "Cantidad máxima de órdenes a devolver (por defecto 8).",
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "estado_orden",
      description:
        "Consulta el estado detallado de una orden propia por su id: pago, renovación (en curso, aplicada o fallida), meses y monto. Úsala para saber si una renovación ya se aplicó.",
      parameters: {
        type: "object",
        properties: {
          order_id: {
            type: "string",
            description: "Id de la orden (el que devolvió canjear_renovacion o ultimas_ordenes).",
          },
        },
        required: ["order_id"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "cotizar_renovacion",
      description:
        "Cotiza una renovación de licencia FlujoTV pagada con cupones: valida que el cliente esté en tu alcance, calcula el costo en MXN y lo compara con el saldo en cupones. NO gasta nada: siempre cotiza antes de canjear.",
      parameters: {
        type: "object",
        properties: {
          user_name: {
            type: "string",
            maxLength: 100,
            description: "Usuario de la licencia FlujoTV a renovar.",
          },
          months: {
            type: "integer",
            enum: [1, 3, 6, 12],
            description: "Meses a pagar (paquete: solo 3, 6 o 12, con meses gratis).",
          },
          paquete: {
            type: "boolean",
            description:
              "true = canje como paquete (3/6/12 meses + meses gratis, cupón 1010); false u omitido = renovación individual.",
          },
        },
        required: ["user_name", "months"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "canjear_renovacion",
      description:
        "Ejecuta una renovación de licencia FlujoTV debitando el saldo en cupones de la cuenta. Requiere confirmar=true y SOLO se llama después de cotizar y de que el usuario confirme explícitamente en el chat. La renovación se aplica en segundo plano; devuelve el id de la orden para seguimiento con estado_orden.",
      parameters: {
        type: "object",
        properties: {
          user_name: {
            type: "string",
            maxLength: 100,
            description: "Usuario de la licencia FlujoTV a renovar.",
          },
          months: {
            type: "integer",
            enum: [1, 3, 6, 12],
            description: "Meses a pagar (paquete: solo 3, 6 o 12, con meses gratis).",
          },
          paquete: {
            type: "boolean",
            description:
              "true = canje como paquete (3/6/12 meses + meses gratis); false u omitido = renovación individual.",
          },
          confirmar: {
            type: "boolean",
            description:
              "Debe ser true solo tras confirmación explícita del usuario en el chat después de ver la cotización.",
          },
        },
        required: ["user_name", "months", "confirmar"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "mi_perfil",
      description:
        "Datos de la cuenta actual: usuario (correo), perfil (admin o distribuidor), reseller FlujoTV ligado y saldo vigente.",
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "mi_ubicacion",
      description:
        "Consulta las últimas ubicaciones que el propio usuario ha enviado por WhatsApp (fijas o en tiempo real), la más reciente primero, con fecha, coordenadas, nombre/dirección y enlace de Google Maps. Solo devuelve las ubicaciones del usuario actual.",
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "consultar_articulos",
      description:
        "Busca y lista el catálogo de artículos/servicios del negocio (módulo Artículos/Servicios). Devuelve sku, nombre, unidad de medida, precio unitario en MXN, categoría, disponibilidad y estado; la descripción puede venir recortada (usa detalle_articulo para el texto completo).",
      parameters: {
        type: "object",
        properties: {
          texto: {
            type: "string",
            maxLength: 80,
            description:
              "Texto a buscar en sku, nombre, descripción o categoría (mínimo 2 caracteres; sin acentos también coincide).",
          },
          estado: {
            type: "string",
            enum: ["active", "archived", "all"],
            description:
              "Filtra por estado: active (vigentes, default), archived (archivados) o all (todos).",
          },
          categoria: {
            type: "string",
            maxLength: 60,
            description: "Filtra por una categoría exacta.",
          },
          disponible: {
            type: "boolean",
            description: "Filtra por disponibilidad para la venta.",
          },
          limite: {
            type: "integer",
            minimum: 1,
            maximum: 30,
            description: "Cantidad máxima de artículos a devolver (por defecto 15).",
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "detalle_articulo",
      description:
        "Lee un artículo completo por su id o SKU exacto: descripción íntegra, precio, categoría, disponibilidad, estado y versión. Úsala para confirmar los datos vigentes antes de editar.",
      parameters: {
        type: "object",
        properties: {
          articulo: {
            type: "string",
            maxLength: 60,
            description: "Id (uuid) o SKU exacto del artículo.",
          },
        },
        required: ["articulo"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "crear_articulo",
      description:
        "Crea un artículo o servicio en el catálogo del negocio. Requiere sku, nombre, unidad de medida (um) y precio unitario; descripción, categoría y disponible son opcionales (disponible=true por defecto). Si al usuario le falta un dato esencial, pregúntalo antes de crear; nunca inventes precios ni SKUs.",
      parameters: {
        type: "object",
        properties: {
          sku: {
            type: "string",
            maxLength: 40,
            description:
              "SKU único del artículo (se guarda en MAYÚSCULAS; máximo 40).",
          },
          nombre: {
            type: "string",
            maxLength: 120,
            description: "Nombre del artículo o servicio.",
          },
          descripcion: {
            type: "string",
            maxLength: 2000,
            description: "Descripción opcional.",
          },
          um: {
            type: "string",
            maxLength: 30,
            description:
              "Unidad de medida: pieza, servicio, hora, kg, g, l, ml, m, cm, caja o paquete; también se acepta el nombre sin acentos («pieza») o un texto libre corto («bulto»).",
          },
          precio_unitario: {
            type: "number",
            minimum: 0,
            description: "Precio unitario en MXN (hasta 2 decimales).",
          },
          categoria: {
            type: "string",
            maxLength: 60,
            description: "Categoría opcional.",
          },
          disponible: {
            type: "boolean",
            description: "Disponible para la venta (por defecto sí).",
          },
        },
        required: ["sku", "nombre", "um", "precio_unitario"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "editar_articulo",
      description:
        "Cambia un artículo existente del catálogo: envía SOLO los campos a cambiar (el resto se conserva) y `articulo` con el id o SKU actual del artículo a modificar. `sku` como campo cambia el SKU del artículo (renombra). `estado: \"archived\"` archiva (equivale a eliminar: el catálogo nunca borra) y `active` restaura. El cambio es real e inmediato para todo el negocio.",
      parameters: {
        type: "object",
        properties: {
          articulo: {
            type: "string",
            maxLength: 60,
            description: "Id (uuid) o SKU ACTUAL del artículo a cambiar.",
          },
          sku: {
            type: "string",
            maxLength: 40,
            description: "SKU nuevo (solo para renombrar el SKU del artículo).",
          },
          nombre: {
            type: "string",
            maxLength: 120,
            description: "Nombre nuevo.",
          },
          descripcion: {
            type: "string",
            maxLength: 2000,
            description: "Descripción nueva (envíala completa: sustituye la anterior).",
          },
          um: {
            type: "string",
            maxLength: 30,
            description: "Unidad de medida nueva (misma lista que crear_articulo).",
          },
          precio_unitario: {
            type: "number",
            minimum: 0,
            description: "Precio unitario nuevo en MXN.",
          },
          categoria: {
            type: "string",
            maxLength: 60,
            description: "Categoría nueva; texto vacío («») para quitarla.",
          },
          disponible: {
            type: "boolean",
            description: "Disponibilidad nueva.",
          },
          estado: {
            type: "string",
            enum: ["active", "archived"],
            description: "«archived» archiva el artículo; «active» lo restaura.",
          },
        },
        required: ["articulo"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "categorias_articulos",
      description:
        "Lista las categorías ya usadas en el catálogo del negocio (para responder «qué categorías tengo» o sugerir al clasificar).",
      parameters: {
        type: "object",
        properties: {
          estado: {
            type: "string",
            enum: ["active", "archived", "all"],
            description: "Estado de los artículos cuyas categorías listar (default active).",
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "contactos_postit",
      description:
        "Lista las cuentas del negocio con WhatsApp registrado que pueden recibir un post-it (módulo Post-it): id, nombre, usuario, rol y WhatsApp. Llámala SIEMPRE antes de enviar_postit: los ids de destinatarios salen de esta lista.",
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "enviar_postit",
      description:
        "Envía un post-it por WhatsApp (módulo Post-it): la app compone la imagen —título opcional, cifra destacada opcional y mensaje; un renglón en blanco («\\n\\n») separa párrafos— y la encola UNA por destinatario. Envío real e inmediato: usa SOLO ids exactos de contactos_postit (nunca inventes ids) y si el usuario no dijo a quién, muestra la lista y pregunta antes de enviar.",
      parameters: {
        type: "object",
        properties: {
          titulo: {
            type: "string",
            maxLength: 80,
            description: "Título opcional del post-it.",
          },
          dato: {
            type: "string",
            maxLength: 40,
            description:
              "Cifra destacada opcional: la línea grande del post-it (ej. «$1,250.00», «48 h», «3 sucursales»).",
          },
          contenido: {
            type: "string",
            maxLength: 2000,
            description:
              "Mensaje del post-it; un renglón en blanco separa párrafos.",
          },
          destinatarios: {
            type: "array",
            items: { type: "string" },
            maxItems: 50,
            description:
              "Ids de las cuentas que reciben el post-it (exactos de contactos_postit; «a todos» = todos los ids del listado).",
          },
        },
        required: ["destinatarios"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "envios_postit",
      description:
        "Estado de entrega de los últimos post-its de la cola de WhatsApp (pending/sending/sent/failed) con destinatario y hora. Úsala para confirmar si un envío ya salió después de enviar_postit.",
      parameters: {
        type: "object",
        properties: {
          limite: {
            type: "integer",
            minimum: 1,
            maximum: 20,
            description: "Cantidad máxima de envíos a devolver (por defecto 10).",
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "consultar_promociones",
      description:
        "Lista las promociones por artículo del negocio (módulo Recompensas): 2x1, 3x2 u otro «lleva N, paga M», con el artículo, el cupo de unidades («los siguientes 100»), la vigencia y su estado real (activa, pausada, fuera de vigencia, cupo agotado). Úsala antes de configurar para saber qué ya existe.",
      parameters: {
        type: "object",
        properties: {
          solo_activas: {
            type: "boolean",
            description: "Devuelve solo las promociones que hoy se aplican (por defecto todas).",
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "configurar_promocion",
      description:
        "Asigna o cambia la promoción de un artículo del catálogo (módulo Recompensas): tipo «2x1» o «3x2», cupo de unidades que entran a la promoción y vigencia. Si el artículo ya tiene promoción la EDITA (solo cambias lo que envías). Es real e inmediato: aplica a las comandas del módulo Pedidos. Ej. «los siguientes 100 artículos de Coca entran al 2x1» → articulo: SKU o id, tipo: \"2x1\", unidades_max: 100.",
      parameters: {
        type: "object",
        properties: {
          articulo: {
            type: "string",
            maxLength: 120,
            description:
              "Id (uuid), SKU exacto o nombre del artículo a promocional (si el nombre coincide con varios, la herramienta pide aclarar).",
          },
          tipo: {
            type: "string",
            maxLength: 10,
            description:
              "«2x1» o «3x2» (también «4x3» y formas «lleva N, paga M» con N de 2 a 10).",
          },
          unidades_max: {
            type: ["number", "null"],
            description:
              "Cupo: cuántas unidades entran a la promoción (ej. 100 = «los siguientes 100 artículos»). null o vacío = sin límite.",
          },
          desde: {
            type: ["string", "null"],
            description: "Inicio de la vigencia en YYYY-MM-DD; null o vacío = sin fecha inicial.",
          },
          hasta: {
            type: ["string", "null"],
            description: "Fin de la vigencia en YYYY-MM-DD («vigencia hasta …»); null o vacío = sin fecha final.",
          },
          activa: {
            type: "boolean",
            description: "false pausa la promoción (no hay borrado: pausar es la forma de quitarla).",
          },
        },
        required: ["articulo"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "consultar_combos",
      description:
        "Lista los combos/paquetes del negocio (módulo Recompensas): nombre, artículos con cantidad, precio del paquete, ahorro frente a comprar los artículos sueltos, cupo, vigencia y estado.",
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "crear_combo",
      description:
        "Crea un combo/paquete (módulo Recompensas): nombre, lista de artículos con cantidad y el precio fijo del paquete; opcionalmente cupo de unidades y vigencia. Es real e inmediato: el combo aparece en el módulo Pedidos para armarlo en la comanda. Nunca inventes precios ni artículos: resuelve cada artículo con consultar_articulos antes.",
      parameters: {
        type: "object",
        properties: {
          nombre: {
            type: "string",
            maxLength: 120,
            description: "Nombre del combo (ej. «Combo familiar»).",
          },
          items: {
            type: "array",
            maxItems: 20,
            description: "Artículos del combo con su cantidad.",
            items: {
              type: "object",
              properties: {
                articulo: {
                  type: "string",
                  maxLength: 120,
                  description: "Id (uuid), SKU exacto o nombre del artículo.",
                },
                cantidad: {
                  type: "number",
                  description: "Cantidad de ese artículo dentro del combo (mayor a cero).",
                },
              },
              required: ["articulo", "cantidad"],
              additionalProperties: false,
            },
          },
          precio: {
            type: "number",
            description: "Precio fijo del paquete en MXN (lo que paga el cliente).",
          },
          unidades_max: {
            type: ["number", "null"],
            description: "Cupo de combos que se pueden vender a ese precio; null = sin límite.",
          },
          desde: {
            type: ["string", "null"],
            description: "Inicio de la vigencia en YYYY-MM-DD.",
          },
          hasta: {
            type: ["string", "null"],
            description: "Fin de la vigencia en YYYY-MM-DD.",
          },
        },
        required: ["nombre", "items", "precio"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "editar_combo",
      description:
        "Cambia un combo existente (módulo Recompensas): envía SOLO lo que cambia (nombre, descripción, artículos con cantidad, precio, cupo, vigencia o pausarlo con activo: false). Si envías `items`, la lista COMPLETA sustituye a la anterior.",
      parameters: {
        type: "object",
        properties: {
          combo: {
            type: "string",
            maxLength: 120,
            description: "Id (uuid) o nombre EXACTO del combo a cambiar.",
          },
          nombre: { type: "string", maxLength: 120, description: "Nombre nuevo." },
          descripcion: {
            type: ["string", "null"],
            maxLength: 500,
            description: "Descripción nueva; null o vacío la quita.",
          },
          items: {
            type: "array",
            maxItems: 20,
            description: "Lista COMPLETA de artículos del combo (sustituye la anterior).",
            items: {
              type: "object",
              properties: {
                articulo: { type: "string", maxLength: 120 },
                cantidad: { type: "number" },
              },
              required: ["articulo", "cantidad"],
              additionalProperties: false,
            },
          },
          precio: { type: "number", description: "Precio fijo nuevo del paquete en MXN." },
          unidades_max: {
            type: ["number", "null"],
            description: "Cupo nuevo de unidades; null = sin límite.",
          },
          desde: { type: ["string", "null"], description: "Inicio de vigencia YYYY-MM-DD." },
          hasta: { type: ["string", "null"], description: "Fin de vigencia YYYY-MM-DD." },
          activo: {
            type: "boolean",
            description: "false pausa el combo (no hay borrado).",
          },
        },
        required: ["combo"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "consultar_puntos_reloj",
      description:
        "Lista los puntos de acceso del reloj checador (módulo Reloj checador): nombre, código de soporte, modo de validación (doble factor / factor simple / blindado), si está activo, radio de la geocerca y si tiene coordenadas, más un resumen. Llámala SIEMPRE antes de configurar_modo_reloj para resolver el punto exacto.",
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "configurar_modo_reloj",
      description:
        "Cambia el MODO de validación de un punto de acceso del reloj checador o de TODOS (es un cambio de seguridad: solo cuando el usuario lo pida de forma explícita). «doble» = el trabajador registra con la foto del QR Y su ubicación en tiempo real (el punto exige coordenadas); «simple» = registra con cualquiera de los dos (coordenadas opcionales; la ubicación sola 1 vez cada 2 h por punto); «blindado» = el MODO MÁS ESTRICTO: el QR entrega un enlace de un solo uso y el registro se completa en una página con selfie en vivo, GPS y dispositivo autorizado — exige coordenadas Y el trabajador dado de alta en el padrón (pestaña Trabajadores). Sin `punto` aplica a TODOS los puntos.",
      parameters: {
        type: "object",
        properties: {
          modo: {
            type: "string",
            enum: ["doble", "simple", "blindado"],
            description: "Modo de validación a aplicar.",
          },
          punto: {
            type: "string",
            maxLength: 120,
            description:
              "Id (uuid), código de soporte de 6 o nombre EXACTO del punto (si el nombre coincide con varios, la herramienta pide aclarar). Sin punto = todos los puntos del negocio.",
          },
        },
        required: ["modo"],
        additionalProperties: false,
      },
    },
  },
] as const

type ToolCallArgs = Record<string, unknown>

function defaultSummaryRange(): { desde: string; hasta: string } {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Mexico_City",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date())
  return { desde: `${today.slice(0, 4)}-01-01`, hasta: today }
}

/*
 * Models occasionally echo an argument under its English alias even though
 * the schema declares Spanish names; accept both instead of failing the call.
 */
function pickArg(args: ToolCallArgs, key: string, ...aliases: string[]): unknown {
  if (args[key] !== undefined) return args[key]
  for (const alias of aliases) {
    if (args[alias] !== undefined) return args[alias]
  }
  return undefined
}

function normalizeArgs(args: ToolCallArgs): ToolCallArgs {
  return {
    description: pickArg(args, "descripcion", "description"),
    category: pickArg(args, "categoria", "category"),
    amount: pickArg(args, "monto", "amount"),
    currency: pickArg(args, "moneda", "currency"),
    spentOn: pickArg(args, "fecha", "date", "spentOn"),
    notes: pickArg(args, "notas", "notes"),
  }
}

async function registrarGasto(args: ToolCallArgs, userId: string) {
  const expense = await createExpense(
    userId,
    validateExpenseInput(normalizeArgs(args)),
    "asistente"
  )
  return {
    ok: true,
    gasto: {
      id: expense.id,
      descripcion: expense.description,
      categoria: expense.category,
      monto: expense.amount,
      moneda: expense.currency,
      fecha: expense.spentOn,
      notas: expense.notes,
      tipo_cambio: expense.exchangeRate,
      equivalente_mxn: expense.mxnEquivalent,
    },
  }
}

async function consultarGastos(args: ToolCallArgs, userId: string) {
  const normalized = {
    desde: pickArg(args, "desde", "from"),
    hasta: pickArg(args, "hasta", "to"),
    categoria: pickArg(args, "categoria", "category"),
    texto: pickArg(args, "texto", "query", "q"),
    limite: pickArg(args, "limite", "limit"),
  }
  const limiteRaw = Number(normalized.limite ?? 20)
  const result = await listExpenses(userId, {
    from: typeof normalized.desde === "string" ? normalized.desde : undefined,
    to: typeof normalized.hasta === "string" ? normalized.hasta : undefined,
    category: typeof normalized.categoria === "string" ? normalized.categoria : undefined,
    q: typeof normalized.texto === "string" ? normalized.texto : undefined,
    limit: Number.isFinite(limiteRaw) ? limiteRaw : 20,
  })
  return {
    ok: true,
    total_encontrados: result.total,
    devueltos: result.items.length,
    gastos: result.items.map((expense) => ({
      id: expense.id,
      descripcion: expense.description,
      categoria: expense.category,
      monto: expense.amount,
      moneda: expense.currency,
      fecha: expense.spentOn,
      notas: expense.notes,
      tipo_cambio: expense.exchangeRate,
      equivalente_mxn: expense.mxnEquivalent,
    })),
  }
}

async function resumenGastos(args: ToolCallArgs, userId: string) {
  const defaults = defaultSummaryRange()
  const desde = pickArg(args, "desde", "from")
  const hasta = pickArg(args, "hasta", "to")
  const summary = await summarizeExpenses(userId, {
    from: typeof desde === "string" ? desde : defaults.desde,
    to: typeof hasta === "string" ? hasta : defaults.hasta,
  })
  return {
    ok: true,
    periodo: { desde: summary.from, hasta: summary.to },
    cantidad_gastos: summary.count,
    total_mxn: summary.totalMxn,
    usd_pendiente_conversion: {
      monto_usd: summary.usdPending,
      cantidad: summary.usdPendingCount,
      nota:
        summary.usdPendingCount > 0
          ? "Estos gastos en USD se registraron sin tipo de cambio disponible; no están incluidos en total_mxn."
          : null,
    },
    por_categoria: summary.byCategory.map((bucket) => ({
      categoria: bucket.key,
      cantidad: bucket.count,
      total_mxn: bucket.totalMxn,
      usd_pendiente: bucket.usdPending,
    })),
    por_mes: summary.byMonth.map((bucket) => ({
      mes: bucket.key,
      cantidad: bucket.count,
      total_mxn: bucket.totalMxn,
      usd_pendiente: bucket.usdPending,
    })),
  }
}

/* ------------------------- Negocio: lecturas ------------------------------ */

/** AuthUser mínimo desde el id de sesión; null si la cuenta ya no existe. */
async function loadAuthUser(userId: string): Promise<AuthUser | null> {
  const result = await pool.query<{
    id: string
    username: string
    role: UserRole
    tenant_id: string | null
  }>(
    "SELECT id, username, role, tenant_id FROM users WHERE id = $1::uuid",
    [userId]
  )
  const row = result.rows[0]
  return row
    ? {
        id: row.id,
        username: row.username,
        role: row.role,
        tenantId: row.tenant_id,
      }
    : null
}

/**
 * Listado de clientes FlujoTV del alcance de la cuenta con el MISMO flujo
 * del módulo /clientes: listado + mapa de nombres (/client_names) en
 * paralelo, alcance aplicado y búsqueda local foldTerm sobre
 * usuario/correo/nombre (la GUI nunca re-consulta el panel por el cuadro de
 * búsqueda).
 *
 * Compartida con los slash commands del Asistente (src/server/asistente/
 * commands.ts): misma fuente y mismo alcance que las herramientas de lectura.
 */
export async function listClientsInScope(
  userId: string
): Promise<{
  clients: Awaited<ReturnType<typeof scopeFlujoClients>>
  total: number | null
  names: Record<string, string>
  userResellers: Record<string, string>
}> {
  const user = await loadAuthUser(userId)
  if (!user) {
    return { clients: [], total: null, names: {}, userResellers: {} }
  }
  const scope = await resolveClientScope(user)
  if (scope.kind === "none") {
    return { clients: [], total: null, names: {}, userResellers: {} }
  }
  const [result, names] = await Promise.all([
    listFlujoClients({ limit: 200 }),
    clientNamesSafe(),
  ])
  const scoped = await scopeFlujoClients(result.clients, scope)
  const userResellers = await getFlujoUserResellers().catch(
    () => ({}) as Record<string, string>
  )
  return {
    clients: scoped,
    total: scope.kind === "all" ? result.total : scoped.length,
    names: names ?? {},
    userResellers,
  }
}

/** Búsqueda del módulo Clientes: usuario, correo o nombre, sin acentos. */
function searchClients(
  clients: Awaited<ReturnType<typeof scopeFlujoClients>>,
  names: Record<string, string>,
  filtro: string
): Awaited<ReturnType<typeof scopeFlujoClients>> {
  const term = foldTerm(filtro)
  if (!term) return clients
  return clients.filter(
    (c) =>
      foldTerm(c.userName).includes(term) ||
      foldTerm(c.email ?? "").includes(term) ||
      foldTerm(names[c.userName.trim().toLowerCase()] ?? "").includes(term)
  )
}

/*
 * Nombre propio de los clientes (columna Notas del panel vía /client_names)
 * y mapa usuario→reseller para el «socio»: las MISMAS fuentes que alimenta
 * la tarjeta de /clientes. Si el panel va lento o falla se degrada a null
 * (la tarjeta del panel también pierde el nombre) sin tirar la consulta.
 */
async function clientNamesSafe(): Promise<Record<string, string> | null> {
  const slow = new Promise<null>((resolve) => {
    const timer = setTimeout(() => resolve(null), 15_000)
    timer.unref?.()
  })
  try {
    const result = await Promise.race([fetchFlujoClientNames(), slow])
    return result?.clientNames ?? null
  } catch {
    return null
  }
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

/**
 * Resumen del cliente con los MISMOS campos y formato de la tarjeta de
 * /clientes: usuario, nombre (mapa /client_names), estado, días («0d»),
 * vence («13 nov 2026», es-MX), socio (distribuidor crudo o mapa) y plan.
 */
function clienteResumen(
  c: FlujoClient,
  names: Record<string, string>,
  userResellers: Record<string, string>
) {
  const usuario = c.userName.trim().toLowerCase()
  return {
    usuario: c.userName,
    nombre: names[usuario] ?? null,
    correo: c.email ?? null,
    estado: c.statusLabel,
    dias_restantes: c.daysRemaining,
    dias_compacto:
      c.daysRemaining === null ? "—" : `${c.daysRemaining}d`,
    vence: formatFlujoDate(c.expiresAt),
    socio: clientDistributor(c, userResellers) || null,
    plan: c.plan ?? null,
  }
}

async function consultarSaldos(userId: string) {
  const saldos = await getSaldosActual(userId)
  return {
    ok: true,
    saldo_cupones: round2(saldos.cupones),
    nota_cupones:
      "Billetera exclusiva para renovaciones de licencias FlujoTV pagadas con cupón.",
    saldo_tokens: round2(saldos.tokens),
  }
}

async function buscarClientes(args: ToolCallArgs, userId: string) {
  const filtro =
    typeof pickArg(args, "filtro", "query", "q") === "string"
      ? String(pickArg(args, "filtro", "query", "q")).trim()
      : ""
  const limiteRaw = Number(pickArg(args, "limite", "limit") ?? 20)
  const limite = Number.isFinite(limiteRaw) ? Math.min(Math.max(limiteRaw, 1), 50) : 20
  const { clients, total, names, userResellers } = await listClientsInScope(userId)
  // Mismo orden del listado plano de la GUI: A→Z por usuario (es).
  const sorted = [...clients].sort((a, b) =>
    a.userName.localeCompare(b.userName, "es")
  )
  const filtered = searchClients(sorted, names, filtro)
  return {
    ok: true,
    filtro: filtro || null,
    total_encontrados: filtered.length,
    total_panel: total,
    clientes: filtered
      .slice(0, limite)
      .map((c) => clienteResumen(c, names, userResellers)),
  }
}

async function proximosVencimientos(args: ToolCallArgs, userId: string) {
  const diasRaw = Number(pickArg(args, "dias", "days") ?? 7)
  const dias = Number.isFinite(diasRaw) ? Math.min(Math.max(diasRaw, 1), 90) : 7
  const { clients, names, userResellers } = await listClientsInScope(userId)
  const porVencer = clients
    .filter(
      (c) =>
        c.daysRemaining !== null && c.daysRemaining >= 0 && c.daysRemaining <= dias
    )
    .sort((a, b) => (a.daysRemaining ?? 0) - (b.daysRemaining ?? 0))
  return {
    ok: true,
    ventana_dias: dias,
    cantidad: porVencer.length,
    clientes: porVencer
      .slice(0, 50)
      .map((c) => clienteResumen(c, names, userResellers)),
  }
}

async function consultarTickets(args: ToolCallArgs, userId: string) {
  const estado = pickArg(args, "estado", "status")
  const limiteRaw = Number(pickArg(args, "limite", "limit") ?? 10)
  const limite = Number.isFinite(limiteRaw) ? Math.min(Math.max(limiteRaw, 1), 20) : 10
  const { items, total } = await listarVista(userId, {
    estado:
      estado === "borrador" || estado === "revision" || estado === "confirmado"
        ? estado
        : undefined,
    limit: limite,
  })
  return {
    ok: true,
    total_encontrados: total,
    tickets: items.map((t) => ({
      id: t.entityId,
      estado: t.estado,
      scan_estado: t.scanEstado,
      comercio: t.datos?.comercio?.nombre ?? null,
      fecha_ticket: t.datos?.fecha ?? null,
      total: t.datos?.total ?? null,
      folio: t.datos?.folio ?? null,
      confirmable: t.confirmable,
      campos_faltantes: t.camposFaltantes,
      advertencias: t.advertencias.length,
      actualizado: t.updatedAt,
    })),
  }
}

async function consultarPaquetes(userId: string) {
  const price = licensePriceMxnOrNull()
  const saldos = await getSaldosActual(userId)
  return {
    ok: true,
    precio_mes_mxn: price,
    saldo_cupones: round2(saldos.cupones),
    cupon_paquete: PAQUETE_COUPON_CODE,
    paquetes: PAQUETES.map((p) => ({
      meses_pagados: p.months,
      meses_gratis: paqueteBonusMonths(p.months),
      meses_totales: p.months + paqueteBonusMonths(p.months),
      precio_mxn: price === null ? null : round2(price * p.months),
    })),
    nota:
      price === null
        ? "El precio de la licencia no está configurado en el servidor."
        : null,
  }
}

const ORDENES_SQL = `SELECT id, user_name, status, method, months, bonus_months, amount, currency, error, created_at, renewed_at
   FROM mp_orders
  WHERE buyer_user_id = $1::uuid
  ORDER BY created_at DESC
  LIMIT $2`

async function ultimasOrdenes(args: ToolCallArgs, userId: string) {
  const limiteRaw = Number(pickArg(args, "limite", "limit") ?? 8)
  const limite = Number.isFinite(limiteRaw) ? Math.min(Math.max(limiteRaw, 1), 15) : 8
  const result = await pool.query<{
    id: string
    user_name: string | null
    status: string
    method: string | null
    months: number | null
    bonus_months: number | null
    amount: string | null
    currency: string | null
    error: string | null
    created_at: Date
    renewed_at: Date | null
  }>(ORDENES_SQL, [userId, limite])
  return {
    ok: true,
    ordenes: result.rows.map((row) => ({
      order_id: row.id,
      cliente: row.user_name,
      metodo: row.method,
      meses: row.months,
      meses_gratis: row.bonus_months ?? 0,
      monto: row.amount !== null ? Number(row.amount) : null,
      moneda: row.currency,
      estado: row.status,
      error: row.error,
      creada: row.created_at.toISOString(),
      renovada: row.renewed_at?.toISOString() ?? null,
    })),
  }
}

async function estadoOrden(args: ToolCallArgs, userId: string) {
  const orderId = pickArg(args, "order_id", "id")
  if (typeof orderId !== "string" || orderId.trim().length === 0) {
    throw new AppError(422, "validation_error", "Falta el id de la orden.")
  }
  const user = await loadAuthUser(userId)
  if (!user) {
    throw new AppError(401, "unauthorized", "La cuenta ya no está disponible.")
  }
  const row = await getMpOrder(orderId.trim())
  // Solo el comprador (o un admin) ve la orden; a nadie más se le confirma
  // siquiera su existencia.
  if (!row || (row.buyer_user_id !== user.id && !isOwnerRole(user.role))) {
    throw new AppError(404, "not_found", "No encontré esa orden en tu cuenta.")
  }
  return {
    ok: true,
    order_id: row.id,
    cliente: row.user_name,
    metodo: row.method,
    meses: row.months,
    meses_gratis: row.bonus_months ?? 0,
    monto: row.amount,
    moneda: row.currency,
    estado: row.status,
    error: row.error,
    creada: row.created_at,
    renovada: row.renewed_at,
    vencimiento_verificado: row.renewal_verified_expires_at,
    proximo_reintento: row.renewal_next_retry_at,
  }
}

async function miPerfil(userId: string) {
  const user = await loadAuthUser(userId)
  if (!user) {
    throw new AppError(401, "unauthorized", "La cuenta ya no está disponible.")
  }
  const reseller = await getAccountDistribuidorName(user.id)
  const saldos = await getSaldosActual(user.id)
  return {
    ok: true,
    usuario: user.username,
    perfil: isOwnerRole(user.role) ? "propietario" : "sucursal",
    reseller_flujotv: reseller,
    saldo_cupones: round2(saldos.cupones),
    saldo_tokens: round2(saldos.tokens),
  }
}

async function miUbicacion(userId: string) {
  const ubicaciones = await ultimasUbicacionesDeUsuario(
    userId,
    UBICACIONES_PROPIAS_TOOL
  )
  if (ubicaciones.length === 0) {
    return {
      ok: true,
      total: 0,
      ubicaciones: [],
      mensaje: "Aún no has enviado ninguna ubicación por WhatsApp.",
    }
  }
  return {
    ok: true,
    total: ubicaciones.length,
    ubicaciones: ubicaciones.map((ubicacion) => ({
      fecha: formatearFechaCdmx(ubicacion.updatedAt),
      tipo: ubicacion.enVivo ? "en_vivo" : "fija",
      latitud: ubicacion.lat,
      longitud: ubicacion.lng,
      nombre: ubicacion.nombre,
      direccion: ubicacion.direccion,
      enlace_mapa: ubicacion.enlaceMapa,
    })),
  }
}

/* --------------------- Negocio: renovación con cupones -------------------- */

/**
 * Valida el objetivo de la renovación con el MISMO guard de alcance de las
 * rutas HTTP: sin distribuidor ligado no se compra y el distribuidor solo
 * compra para clientes de su reseller.
 */
async function assertRenewalTarget(
  user: AuthUser,
  userName: string
): Promise<void> {
  const scope = await resolveClientScope(user)
  if (scope.kind === "none") {
    throw new AppError(
      403,
      "forbidden",
      "Tu cuenta no tiene un distribuidor ligado: no puedes comprar renovaciones."
    )
  }
  if (scope.kind === "distributor") {
    const target = await getFlujoClient(userName, {
      timeoutMs: Math.min(FLUJO_PURCHASE_TIMEOUT_MS, TOOL_FLUJO_TIMEOUT_MS),
    })
    await assertFlujoPurchaseScope({ userName, target, scope })
  }
}

interface RenewalQuote {
  user: AuthUser
  userName: string
  months: number
  paquete: boolean
  bonusMonths: number
  totalMeses: number
  monto: number
  saldo: number
  suficiente: boolean
  canjeHabilitado: boolean
}

async function quoteRenewal(
  args: ToolCallArgs,
  userId: string
): Promise<RenewalQuote> {
  const user = await loadAuthUser(userId)
  if (!user) {
    throw new AppError(401, "unauthorized", "La cuenta ya no está disponible.")
  }
  const userNameRaw = pickArg(args, "user_name", "usuario", "username")
  const userName = typeof userNameRaw === "string" ? userNameRaw.trim() : ""
  if (userName.length === 0) {
    throw new AppError(
      422,
      "validation_error",
      "Falta el nombre de usuario de la licencia."
    )
  }
  const paquete = pickArg(args, "paquete") === true
  const months = Number(pickArg(args, "months", "meses"))
  if (paquete ? !isPaqueteMonths(months) : !isRenewalMonths(months)) {
    throw new AppError(
      422,
      "validation_error",
      paquete
        ? "Los meses del paquete deben ser 3, 6 o 12."
        : "Los meses deben ser 1, 3, 6 o 12."
    )
  }
  // Precio vigente del cliente: el especial si lo tiene (client_metadata),
  // o el general del servidor; los paquetes no tienen precio por cliente.
  const price = paquete
    ? licensePriceMxnOrNull()
    : await clientLicensePriceMxnOrNull(userName)
  if (price === null) {
    throw new AppError(
      503,
      "not_configured",
      "El precio de la licencia no está configurado en el servidor."
    )
  }
  await assertRenewalTarget(user, userName)
  const saldos = await getSaldosActual(user.id)
  const bonusMonths = paquete ? paqueteBonusMonths(months as PaqueteMonths) : 0
  const monto = round2(price * months)
  return {
    user,
    userName,
    months,
    paquete,
    bonusMonths,
    totalMeses: months + bonusMonths,
    monto,
    saldo: round2(saldos.cupones),
    suficiente: saldos.cupones >= monto,
    canjeHabilitado: paquete || isCouponQaEnabled(),
  }
}

function quotePayload(quote: RenewalQuote) {
  return {
    ok: true,
    cliente: quote.userName,
    meses_pagados: quote.months,
    meses_gratis: quote.bonusMonths,
    meses_totales: quote.totalMeses,
    monto_mxn: quote.monto,
    saldo_cupones: quote.saldo,
    saldo_suficiente: quote.suficiente,
    canje_habilitado: quote.canjeHabilitado,
  }
}

async function cotizarRenovacion(args: ToolCallArgs, userId: string) {
  return quotePayload(await quoteRenewal(args, userId))
}

/*
 * request_id determinista por intención (comprador + cliente + plazo + hora
 * de Ciudad de México): un reintento dentro de la hora devuelve la orden
 * original en lugar de crear otra y volver a debitar (createCouponOrder es
 * idempotente por request_id). Una renovación deliberada más tarde abre una
 * intención nueva. Compartido con el canje por slash command (`/tv3 -c`) para
 * que ambas vías replaysen la MISMA intención dentro de la hora.
 */
export function assistantRenewalRequestId(input: {
  userId: string
  userName: string
  months: number
  paquete: boolean
}): string {
  const stamp = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Mexico_City",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hour12: false,
  })
    .format(new Date())
    .replace(/[^0-9]/g, "")
    .slice(0, 10)
  const cliente = input.userName.toLowerCase().replace(/[^a-z0-9]/g, "")
  return `asistente-${input.userId.slice(0, 8)}-${cliente}-${input.months}${input.paquete ? "p" : ""}-${stamp}`
}

function renewalRequestId(quote: RenewalQuote): string {
  return assistantRenewalRequestId({
    userId: quote.user.id,
    userName: quote.userName,
    months: quote.months,
    paquete: quote.paquete,
  })
}

async function canjearRenovacion(args: ToolCallArgs, userId: string) {
  if (pickArg(args, "confirmar") !== true) {
    const quote = await quoteRenewal(args, userId)
    return {
      ok: false,
      error: {
        code: "confirmacion_requerida",
        message:
          "No se canjeó nada: cotiza con cotizar_renovacion, muéstrale el costo al usuario y solo canjea tras su confirmación explícita llamando de nuevo con confirmar=true.",
      },
      cotizacion: quotePayload(quote),
    }
  }

  const quote = await quoteRenewal(args, userId)
  const result = await createCouponOrder({
    userName: quote.userName,
    months: quote.months as RenewalMonths,
    buyerUserId: quote.user.id,
    code: quote.paquete ? PAQUETE_COUPON_CODE : "0000",
    requestId: renewalRequestId(quote),
    bonusMonths: quote.bonusMonths,
  })
  return {
    ok: true,
    order_id: result.orderId,
    estado: result.status,
    monto_mxn: result.amount,
    moneda: result.currency,
    meses_totales: quote.totalMeses,
    cliente: quote.userName,
    transaction_id: result.transactionId,
    repetida: result.replayed,
    nota:
      "La renovación se aplica en segundo plano y puede tardar unos minutos. Para saber si ya quedó, consulta estado_orden con order_id.",
  }
}

/* ------------------- Catálogo: Artículos/Servicios ------------------------ */

const ARTICULOS_MODULE_HREF = "/modulos/alta-de-articulos"

/**
 * Gate del catálogo con las MISMAS reglas de visibilidad del hub:
 * cuentas sin negocio (plataforma/afiliado) no tienen catálogo; el
 * propietario siempre puede (el hub ignora la matriz para él); la sucursal
 * solo con el módulo visible (Usuarios → Módulos). Devuelve el usuario
 * (los escritores auditan created_by/updated_by con su id).
 */
async function assertAccesoCatalogo(userId: string): Promise<AuthUser> {
  const user = await loadAuthUser(userId)
  if (!user) {
    throw new AppError(401, "unauthorized", "La cuenta ya no está disponible.")
  }
  if (!user.tenantId) {
    throw new AppError(
      403,
      "sin_negocio",
      "Tu cuenta no tiene un negocio con catálogo de artículos."
    )
  }
  if (!isOwnerRole(user.role)) {
    const ocultos = await getHiddenModules(userId)
    if (ocultos.includes(ARTICULOS_MODULE_HREF)) {
      throw new AppError(
        403,
        "modulo_oculto",
        "El módulo Artículos/Servicios no está visible para tu cuenta: el propietario debe activarlo en Usuarios → Módulos para que puedas usarlo aquí."
      )
    }
  }
  return user
}

/** Serializa el artículo para el modelo (formato estable y compacto). */
function articuloPayload(a: Articulo) {
  return {
    id: a.id,
    sku: a.sku,
    nombre: a.nombre,
    descripcion: a.descripcion,
    um: a.um,
    um_etiqueta: umEtiqueta(a.um),
    precio_unitario: a.precioUnitario,
    categoria: a.categoria,
    disponible: a.disponible,
    estado: a.status,
    version: a.version,
    actualizado: a.updatedAt,
  }
}

/** Resuelve id (uuid) o SKU exacto; error con guía si no existe. */
async function resolverArticulo(ref: string): Promise<Articulo> {
  if (esArticuloIdValido(ref)) return obtenerArticulo(ref)
  const porSku = await obtenerArticuloPorSku(ref)
  if (porSku) return porSku
  throw new AppError(
    404,
    "articulo_no_encontrado",
    "No encontré ese artículo por id ni por SKU exacto: usa consultar_articulos para ver los SKU vigentes (los archivados requieren estado archived)."
  )
}

function estadoDeArgs(raw: unknown): EstadoFiltro {
  return raw === "archived" || raw === "all" ? raw : "active"
}

function textoDeArgs(args: ToolCallArgs, key: string, ...aliases: string[]): string {
  const valor = pickArg(args, key, ...aliases)
  return typeof valor === "string" ? valor.trim() : ""
}

async function consultarArticulos(args: ToolCallArgs, userId: string) {
  await assertAccesoCatalogo(userId)
  const texto = textoDeArgs(args, "texto", "q", "busqueda")
  const estado = estadoDeArgs(pickArg(args, "estado", "status"))
  const categoria = textoDeArgs(args, "categoria")
  const disponibleRaw = pickArg(args, "disponible")
  const limiteRaw = Number(pickArg(args, "limite", "limit") ?? 15)
  const limite = Number.isFinite(limiteRaw)
    ? Math.min(Math.max(Math.floor(limiteRaw), 1), 30)
    : 15
  const { articulos, total } = await listarArticulos({
    q: texto || undefined,
    status: estado,
    categoria: categoria || undefined,
    disponible:
      typeof disponibleRaw === "boolean" ? disponibleRaw : undefined,
    page: 1,
    pageSize: limite,
    sort: "updatedAt",
    dir: "desc",
  })
  return {
    ok: true,
    estado,
    texto: texto || null,
    total_encontrados: total,
    devueltos: articulos.length,
    articulos: articulos.map(articuloPayload),
  }
}

async function detalleArticulo(args: ToolCallArgs, userId: string) {
  await assertAccesoCatalogo(userId)
  const ref = textoDeArgs(args, "articulo", "id", "sku")
  if (!ref) {
    throw new AppError(422, "validation_error", "Falta el id o el SKU del artículo.")
  }
  const articulo = await resolverArticulo(ref)
  return { ok: true, articulo: articuloPayload(articulo) }
}

async function crearArticuloTool(args: ToolCallArgs, userId: string) {
  const user = await assertAccesoCatalogo(userId)
  const bruto = {
    sku: pickArg(args, "sku"),
    nombre: pickArg(args, "nombre"),
    descripcion: pickArg(args, "descripcion"),
    um: pickArg(args, "um", "unidad"),
    precioUnitario: pickArg(args, "precio_unitario", "precioUnitario", "precio"),
    categoria: pickArg(args, "categoria"),
    disponible: pickArg(args, "disponible"),
  }
  const validacion = validarArticuloInput(bruto)
  if (!validacion.ok) {
    throw new AppError(422, validacion.code, validacion.error)
  }
  const articulo = await crearArticulo(validacion.articulo, user.id)
  return { ok: true, articulo: articuloPayload(articulo) }
}

async function editarArticuloTool(args: ToolCallArgs, userId: string) {
  const user = await assertAccesoCatalogo(userId)
  const ref = textoDeArgs(args, "articulo", "id")
  if (!ref) {
    throw new AppError(
      422,
      "validation_error",
      "Falta `articulo`: el id o el SKU actual del artículo a cambiar."
    )
  }
  const actual = await resolverArticulo(ref)
  const cambios: CambiosArticulo = {
    sku: pickArg(args, "sku", "sku_nuevo"),
    nombre: pickArg(args, "nombre"),
    descripcion: pickArg(args, "descripcion"),
    um: pickArg(args, "um", "unidad"),
    precio_unitario: pickArg(args, "precio_unitario", "precioUnitario", "precio"),
    categoria: pickArg(args, "categoria"),
    disponible: pickArg(args, "disponible"),
    estado: pickArg(args, "estado", "status"),
  }
  const mezcla = mezclarCambiosArticulo(actual, cambios)
  if (!mezcla.ok) {
    throw new AppError(422, mezcla.code, mezcla.error)
  }
  try {
    const articulo = await actualizarArticulo(
      actual.id,
      mezcla.input,
      actual.version,
      user.id,
      mezcla.estado
    )
    return { ok: true, articulo: articuloPayload(articulo) }
  } catch (error) {
    if (
      error instanceof AppError &&
      error.code === "version_conflict"
    ) {
      throw new AppError(
        409,
        "version_conflict",
        "El artículo acaba de cambiar en otro dispositivo o pestaña: consúltalo de nuevo con detalle_articulo y repite la edición con los datos vigentes."
      )
    }
    throw error
  }
}

async function categoriasArticulos(args: ToolCallArgs, userId: string) {
  await assertAccesoCatalogo(userId)
  const estado = estadoDeArgs(pickArg(args, "estado", "status"))
  const categorias = await listarCategorias(estado)
  return { ok: true, estado, categorias }
}

/* ------------------------- Post-it: broadcast WhatsApp -------------------- */

const POSTIT_MODULE_HREF = "/modulos/post-it"

/**
 * Gate del Post-it con las MISMAS reglas que el catálogo: cuentas sin
 * negocio (plataforma/afiliado) no tienen el módulo; el propietario siempre
 * puede (el hub ignora la matriz para él); la sucursal solo con el módulo
 * visible (Usuarios → Módulos). La página y /api/postit/* solo exigen el
 * módulo `core` del tenant — aquí se añade la visibilidad del hub para que
 * el asistente no opere algo que la cuenta no ve.
 */
async function assertAccesoPostIt(userId: string): Promise<AuthUser> {
  const user = await loadAuthUser(userId)
  if (!user) {
    throw new AppError(401, "unauthorized", "La cuenta ya no está disponible.")
  }
  if (!user.tenantId) {
    throw new AppError(
      403,
      "sin_negocio",
      "Tu cuenta no pertenece a un negocio con módulo Post-it."
    )
  }
  if (!isOwnerRole(user.role)) {
    const ocultos = await getHiddenModules(userId)
    if (ocultos.includes(POSTIT_MODULE_HREF)) {
      throw new AppError(
        403,
        "modulo_oculto",
        "El módulo Post-it no está visible para tu cuenta: el propietario debe activarlo en Usuarios → Módulos para que puedas usarlo aquí."
      )
    }
  }
  return user
}

async function contactosPostIt(userId: string) {
  await assertAccesoPostIt(userId)
  const contactos = await listDestinatariosPostIt()
  return {
    ok: true,
    cantidad: contactos.length,
    contactos: contactos.map((c) => ({
      id: c.id,
      nombre: c.nombre,
      usuario: c.username,
      rol: c.role,
      whatsapp: c.whatsappPhone,
    })),
  }
}

function idsDeDestinatarios(args: ToolCallArgs): string[] {
  const raw = pickArg(
    args,
    "destinatarios",
    "destinatario_ids",
    "destinatariosIds",
    "recipients"
  )
  if (!Array.isArray(raw)) return []
  return raw
    .filter((id): id is string => typeof id === "string")
    .map((id) => id.trim())
    .filter((id) => id.length > 0)
}

async function enviarPostItTool(args: ToolCallArgs, userId: string) {
  const user = await assertAccesoPostIt(userId)
  const validacion = validarPostItDatos({
    titulo: pickArg(args, "titulo", "title"),
    dato: pickArg(args, "dato", "cifra"),
    contenido: pickArg(args, "contenido", "mensaje", "message"),
  })
  if (validacion.error) {
    throw new AppError(422, "validation_error", validacion.error)
  }
  const ids = idsDeDestinatarios(args)
  if (ids.length === 0) {
    throw new AppError(
      422,
      "validation_error",
      "Falta `destinatarios`: los ids exactos de contactos_postit a quienes enviar (consulta contactos_postit primero)."
    )
  }
  if (ids.length > POSTIT_DESTINATARIOS_MAX) {
    throw new AppError(
      422,
      "validation_error",
      `El broadcast admite hasta ${POSTIT_DESTINATARIOS_MAX} destinatarios por envío.`
    )
  }
  // El canal es el mismo del módulo: sin vínculo los envíos quedan en cola
  // sin salir — se permite (igual que la GUI, que solo advierte) pero el
  // resultado lo dice para que el modelo lo comunique.
  const numeroCanal = await resolvePaymentOrderWhatsAppNumber(
    user.tenantId ?? null
  )
  const resultado = await enviarPostIt(
    user.id,
    user.tenantId ?? null,
    validacion.datos,
    ids
  )
  if (resultado.error) {
    throw new AppError(422, "postit_error", resultado.error)
  }
  return {
    ok: true,
    enviados: resultado.enviados,
    omitidos: resultado.omitidos,
    canal_whatsapp: numeroCanal ? "vinculado" : "sin_vincular",
    nota:
      numeroCanal === null
        ? "El canal de WhatsApp no está vinculado: los mensajes quedaron en cola y saldrán cuando se vincule (Módulos → WhatsApp)."
        : "La imagen sale por la cola de WhatsApp en unos momentos: confirma la entrega con envios_postit.",
  }
}

async function enviosPostIt(args: ToolCallArgs, userId: string) {
  await assertAccesoPostIt(userId)
  const limiteRaw = Number(pickArg(args, "limite", "limit") ?? 10)
  const limite = Number.isFinite(limiteRaw)
    ? Math.min(Math.max(Math.floor(limiteRaw), 1), 20)
    : 10
  const envios = await listEnviosPostIt(limite)
  return {
    ok: true,
    envios: envios.map((e) => ({
      destinatario: e.destinatario,
      whatsapp: e.phone,
      titulo: e.title,
      estado: e.status,
      intentos: e.attempts,
      error: e.lastError,
      creada: e.createdAt,
      enviada: e.sentAt,
    })),
  }
}

/* ---------------- Recompensas: promociones (2x1/3x2) y combos ------------- */

const RECOMPENSAS_MODULE_HREF = "/modulos/recompensas"

/**
 * Gate de promociones/combos con las MISMAS reglas de visibilidad del hub:
 * cuentas sin negocio no tienen catálogo; la sucursal solo con el módulo
 * visible (Usuarios → Módulos) y SOLO LECTURA; el propietario configura.
 */
async function assertAccesoRecompensas(userId: string): Promise<AuthUser> {
  const user = await loadAuthUser(userId)
  if (!user) {
    throw new AppError(401, "unauthorized", "La cuenta ya no está disponible.")
  }
  if (!user.tenantId) {
    throw new AppError(
      403,
      "sin_negocio",
      "Tu cuenta no pertenece a un negocio con catálogo de artículos."
    )
  }
  if (!isOwnerRole(user.role)) {
    const ocultos = await getHiddenModules(userId)
    if (ocultos.includes(RECOMPENSAS_MODULE_HREF)) {
      throw new AppError(
        403,
        "modulo_oculto",
        "El módulo Recompensas no está visible para tu cuenta: el propietario debe activarlo en Usuarios → Módulos para que puedas usarlo aquí."
      )
    }
  }
  return user
}

/** Configurar promociones y combos cambia PRECIOS: solo el propietario. */
async function assertConfiguraRecompensas(userId: string): Promise<AuthUser> {
  const user = await assertAccesoRecompensas(userId)
  if (!isOwnerRole(user.role)) {
    throw new AppError(
      403,
      "solo_propietario",
      "Solo el propietario del negocio puede configurar promociones y combos."
    )
  }
  return user
}

function promocionPayload(p: PromocionArticulo, hoyIso: string) {
  const estado = estadoPromocion(p, {
    hoyIso,
    articuloActivo: p.articuloActivo,
  })
  return {
    id: p.id,
    articulo_id: p.articuloId,
    sku: p.sku,
    nombre: p.nombre,
    precio_unitario: p.precioUnitario,
    tipo: p.etiqueta,
    lleva: p.lleva,
    paga: p.paga,
    unidades_max: p.unidadesMax,
    unidades_usadas: p.unidadesUsadas,
    unidades_restantes: estado.unidadesRestantes,
    desde: p.desde,
    hasta: p.hasta,
    activa: p.activa,
    disponible: estado.disponible,
    estado: estado.motivo,
    version: p.version,
  }
}

function comboPayload(c: Combo, hoyIso: string) {
  const estado = estadoPromocion(
    {
      activa: c.activo,
      desde: c.desde,
      hasta: c.hasta,
      unidadesMax: c.unidadesMax,
      unidadesUsadas: c.unidadesUsadas,
    },
    {
      hoyIso,
      articuloActivo: c.items.every((item) => item.articuloActivo),
    }
  )
  return {
    id: c.id,
    nombre: c.nombre,
    descripcion: c.descripcion,
    precio: c.precio,
    precio_lista: c.precioLista,
    ahorro: c.ahorro,
    items: c.items.map((item) => ({
      articulo_id: item.articuloId,
      sku: item.sku,
      nombre: item.nombre,
      cantidad: item.cantidad,
      precio_unitario: item.precioUnitario,
    })),
    unidades_max: c.unidadesMax,
    unidades_usadas: c.unidadesUsadas,
    unidades_restantes: estado.unidadesRestantes,
    desde: c.desde,
    hasta: c.hasta,
    activo: c.activo,
    disponible: estado.disponible,
    estado: estado.motivo,
    version: c.version,
  }
}

/**
 * Resuelve un artículo por id, SKU exacto o —si no hay coincidencia exacta—
 * por búsqueda: un único resultado se acepta; varios piden aclarar el SKU.
 */
async function resolverArticuloFlexible(ref: string): Promise<Articulo> {
  if (esArticuloIdValido(ref)) return obtenerArticulo(ref)
  const porSku = await obtenerArticuloPorSku(ref)
  if (porSku) return porSku
  const { articulos } = await listarArticulos({
    q: ref,
    status: "active",
    page: 1,
    pageSize: 30,
  })
  if (articulos.length === 1) return articulos[0]
  if (articulos.length > 1) {
    throw new AppError(
      409,
      "articulo_ambiguo",
      `«${ref}» coincide con ${articulos.length} artículos (${articulos
        .slice(0, 5)
        .map((a) => `${a.nombre} — SKU ${a.sku}`)
        .join("; ")}). Indica el SKU exacto.`
    )
  }
  throw new AppError(
    404,
    "articulo_no_encontrado",
    `No encontré «${ref}» en el catálogo: usa consultar_articulos para ver los SKU vigentes.`
  )
}

async function consultarPromocionesTool(args: ToolCallArgs, userId: string) {
  await assertAccesoRecompensas(userId)
  const { items, hoyIso } = await listarPromociones()
  const soloActivas = pickArg(args, "solo_activas") === true
  const promociones = items.map((item) => promocionPayload(item, hoyIso))
  return {
    ok: true,
    total: promociones.length,
    promociones: soloActivas
      ? promociones.filter((promocion) => promocion.disponible)
      : promociones,
  }
}

async function configurarPromocionTool(args: ToolCallArgs, userId: string) {
  const user = await assertConfiguraRecompensas(userId)
  const ref = textoDeArgs(args, "articulo", "id", "sku", "nombre")
  if (!ref) {
    throw new AppError(
      422,
      "validation_error",
      "Falta `articulo`: el id, SKU o nombre del artículo a promocional."
    )
  }
  const articulo = await resolverArticuloFlexible(ref)
  const { items, hoyIso } = await listarPromociones()
  const existente = items.find((item) => item.articuloId === articulo.id) ?? null

  // Mezcla en el servidor: el modelo solo cambia lo que envía.
  const cambios: Record<string, unknown> = {
    articuloId: articulo.id,
    tipo: existente ? existente.etiqueta : "2x1",
    unidadesMax: existente ? existente.unidadesMax : null,
    desde: existente ? existente.desde : null,
    hasta: existente ? existente.hasta : null,
    activa: existente ? existente.activa : true,
  }
  const tipo = pickArg(args, "tipo", "promocion")
  if (tipo !== undefined) cambios.tipo = tipo
  const cupo = pickArg(args, "unidades_max", "unidadesMax", "cupo")
  if (cupo !== undefined) cambios.unidadesMax = cupo
  const desde = pickArg(args, "desde")
  if (desde !== undefined) cambios.desde = desde
  const hasta = pickArg(args, "hasta")
  if (hasta !== undefined) cambios.hasta = hasta
  const activa = pickArg(args, "activa", "activo")
  if (typeof activa === "boolean") cambios.activa = activa

  const validacion = validarPromocionInput(cambios)
  if (!validacion.ok) {
    throw new AppError(422, validacion.code, validacion.error)
  }

  try {
    const promocion = existente
      ? await actualizarPromocion(
          existente.id,
          validacion.valor,
          existente.version,
          user.id
        )
      : await crearPromocion(validacion.valor, user.id)
    return {
      ok: true,
      accion: existente ? "actualizada" : "creada",
      promocion: promocionPayload(promocion, hoyIso),
      nota: "La promoción aplica desde ya a las comandas del módulo Pedidos.",
    }
  } catch (error) {
    if (error instanceof AppError && error.code === "version_conflict") {
      throw new AppError(
        409,
        "version_conflict",
        "La promoción acaba de cambiar en otro dispositivo o pestaña: consúltala de nuevo con consultar_promociones y repite el cambio."
      )
    }
    throw error
  }
}

async function consultarCombosTool(userId: string) {
  await assertAccesoRecompensas(userId)
  const { items, hoyIso } = await listarCombos()
  return {
    ok: true,
    total: items.length,
    combos: items.map((combo) => comboPayload(combo, hoyIso)),
  }
}

/** Renglones del combo que envió el modelo, con cada artículo ya resuelto. */
async function itemsDeComboDeArgs(
  args: ToolCallArgs
): Promise<{ articuloId: string; cantidad: unknown }[]> {
  const raw = pickArg(args, "items", "articulos", "renglones")
  if (!Array.isArray(raw)) return []
  const items: { articuloId: string; cantidad: unknown }[] = []
  for (const entrada of raw) {
    if (!entrada || typeof entrada !== "object" || Array.isArray(entrada)) {
      throw new AppError(
        422,
        "validation_error",
        "Cada renglón del combo debe ser un objeto { articulo, cantidad }."
      )
    }
    const item = entrada as Record<string, unknown>
    const ref =
      typeof item.articulo === "string"
        ? item.articulo
        : typeof item.articuloId === "string"
          ? item.articuloId
          : typeof item.sku === "string"
            ? item.sku
            : ""
    if (!ref.trim()) {
      throw new AppError(
        422,
        "validation_error",
        "Cada renglón del combo debe traer `articulo` (id, SKU o nombre) y `cantidad`."
      )
    }
    const articulo = await resolverArticuloFlexible(ref.trim())
    items.push({ articuloId: articulo.id, cantidad: item.cantidad })
  }
  return items
}

async function crearComboTool(args: ToolCallArgs, userId: string) {
  const user = await assertConfiguraRecompensas(userId)
  const items = await itemsDeComboDeArgs(args)
  const validacion = validarComboInput({
    nombre: pickArg(args, "nombre"),
    descripcion: pickArg(args, "descripcion"),
    items,
    precio: pickArg(args, "precio"),
    unidadesMax: pickArg(args, "unidades_max", "unidadesMax", "cupo"),
    desde: pickArg(args, "desde"),
    hasta: pickArg(args, "hasta"),
    activo: pickArg(args, "activo"),
  })
  if (!validacion.ok) {
    throw new AppError(422, validacion.code, validacion.error)
  }
  const { hoyIso } = await listarCombos()
  const combo = await crearCombo(validacion.valor, user.id)
  return {
    ok: true,
    combo: comboPayload(combo, hoyIso),
    nota: "El combo ya aparece en el módulo Pedidos para armarlo en la comanda.",
  }
}

async function editarComboTool(args: ToolCallArgs, userId: string) {
  const user = await assertConfiguraRecompensas(userId)
  const ref = textoDeArgs(args, "combo", "id", "nombre")
  if (!ref) {
    throw new AppError(
      422,
      "validation_error",
      "Falta `combo`: el id o el nombre exacto del combo a cambiar."
    )
  }
  const { items: combos, hoyIso } = await listarCombos()
  const actual = esUuidPromocion(ref)
    ? combos.find((combo) => combo.id === ref)
    : combos.find((combo) => combo.nombre === ref)
  if (!actual) {
    throw new AppError(
      404,
      "combo_no_encontrado",
      `No encontré el combo «${ref}»: usa consultar_combos para ver los nombres exactos.`
    )
  }

  // Mezcla en el servidor: solo cambia lo que el modelo envía.
  const cambios: Record<string, unknown> = {
    nombre: actual.nombre,
    descripcion: actual.descripcion,
    items: actual.items.map((item) => ({
      articuloId: item.articuloId,
      cantidad: item.cantidad,
    })),
    precio: actual.precio,
    unidadesMax: actual.unidadesMax,
    desde: actual.desde,
    hasta: actual.hasta,
    activo: actual.activo,
  }
  const nombre = pickArg(args, "nombre")
  if (nombre !== undefined) cambios.nombre = nombre
  const descripcion = pickArg(args, "descripcion")
  if (descripcion !== undefined) cambios.descripcion = descripcion
  if (pickArg(args, "items", "articulos", "renglones") !== undefined) {
    cambios.items = await itemsDeComboDeArgs(args)
  }
  const precio = pickArg(args, "precio")
  if (precio !== undefined) cambios.precio = precio
  const cupo = pickArg(args, "unidades_max", "unidadesMax", "cupo")
  if (cupo !== undefined) cambios.unidadesMax = cupo
  const desde = pickArg(args, "desde")
  if (desde !== undefined) cambios.desde = desde
  const hasta = pickArg(args, "hasta")
  if (hasta !== undefined) cambios.hasta = hasta
  const activo = pickArg(args, "activo", "activa")
  if (typeof activo === "boolean") cambios.activo = activo

  const validacion = validarComboInput(cambios)
  if (!validacion.ok) {
    throw new AppError(422, validacion.code, validacion.error)
  }
  try {
    const combo = await actualizarCombo(
      actual.id,
      validacion.valor,
      actual.version,
      user.id
    )
    return { ok: true, combo: comboPayload(combo, hoyIso) }
  } catch (error) {
    if (error instanceof AppError && error.code === "version_conflict") {
      throw new AppError(
        409,
        "version_conflict",
        "El combo acaba de cambiar en otro dispositivo o pestaña: consúltalo de nuevo con consultar_combos y repite el cambio."
      )
    }
    throw error
  }
}

/* ----------------- Reloj checador: modo de validación --------------------- */

const RELOJ_MODULE_HREF = "/modulos/reloj-checador"

/**
 * Gate del Reloj checador con las MISMAS reglas de visibilidad del hub
 * (patrón Post-it/Recompensas): cuentas sin negocio no tienen el módulo;
 * el propietario siempre puede; la sucursal solo con el módulo visible.
 */
async function assertAccesoReloj(userId: string): Promise<AuthUser> {
  const user = await loadAuthUser(userId)
  if (!user) {
    throw new AppError(401, "unauthorized", "La cuenta ya no está disponible.")
  }
  if (!user.tenantId) {
    throw new AppError(
      403,
      "sin_negocio",
      "Tu cuenta no pertenece a un negocio con módulo Reloj checador."
    )
  }
  if (!isOwnerRole(user.role)) {
    const ocultos = await getHiddenModules(userId)
    if (ocultos.includes(RELOJ_MODULE_HREF)) {
      throw new AppError(
        403,
        "modulo_oculto",
        "El módulo Reloj checador no está visible para tu cuenta: el propietario debe activarlo en Usuarios → Módulos para que puedas usarlo aquí."
      )
    }
  }
  return user
}

/** Cambiar el modo de validación es una decisión de seguridad: solo dueño. */
async function assertConfiguraReloj(userId: string): Promise<AuthUser> {
  const user = await assertAccesoReloj(userId)
  if (!isOwnerRole(user.role)) {
    throw new AppError(
      403,
      "solo_propietario",
      "Solo el propietario del negocio puede cambiar el modo de validación de los puntos."
    )
  }
  return user
}

function puntoRelojPayload(punto: PuntoAcceso) {
  return {
    id: punto.id,
    codigo: punto.codigo,
    nombre: punto.nombre,
    modo: punto.modo,
    modo_etiqueta: modoEtiqueta(punto.modo),
    activo: punto.activo,
    radio_m: punto.radioM,
    con_coordenadas: punto.lat !== null && punto.lng !== null,
    version: punto.version,
  }
}

async function consultarPuntosReloj(userId: string) {
  await assertAccesoReloj(userId)
  const puntos = await listarPuntos()
  return {
    ok: true,
    total: puntos.length,
    resumen: {
      activos: puntos.filter((punto) => punto.activo).length,
      doble: puntos.filter((punto) => punto.modo === "doble").length,
      simple: puntos.filter((punto) => punto.modo === "simple").length,
      blindado: puntos.filter((punto) => punto.modo === "blindado").length,
      sin_coordenadas: puntos.filter(
        (punto) => punto.lat === null || punto.lng === null
      ).length,
    },
    puntos: puntos.map(puntoRelojPayload),
  }
}

/**
 * Resuelve el punto pedido por id (uuid), código de soporte de 6 o nombre
 * EXACTO: un único resultado se acepta; varios piden aclarar (sin oráculo
 * para datos ajenos: la lista ya viene acotada por RLS).
 */
async function resolverPuntoRelojFlexible(
  ref: string,
  puntos: PuntoAcceso[]
): Promise<PuntoAcceso> {
  const limpio = ref.trim()
  const porId = puntos.find(
    (punto) => punto.id.toLowerCase() === limpio.toLowerCase()
  )
  if (porId) return porId
  const porCodigo = puntos.find(
    (punto) => punto.codigo.toLowerCase() === limpio.toLowerCase()
  )
  if (porCodigo) return porCodigo
  const porNombre = puntos.filter((punto) => punto.nombre === limpio)
  if (porNombre.length === 1) return porNombre[0]
  if (porNombre.length > 1) {
    throw new AppError(
      409,
      "punto_ambiguo",
      `«${limpio}» coincide con ${porNombre.length} puntos (${porNombre
        .slice(0, 5)
        .map((punto) => `${punto.nombre} — código ${punto.codigo}`)
        .join("; ")}). Indica el código de soporte exacto.`
    )
  }
  throw new AppError(
    404,
    "punto_no_encontrado",
    `No encontré el punto «${limpio}»: usa consultar_puntos_reloj para ver los nombres y códigos vigentes.`
  )
}

async function configurarModoRelojTool(args: ToolCallArgs, userId: string) {
  const user = await assertConfiguraReloj(userId)
  const modo = normalizarModo(pickArg(args, "modo"))
  if (!modo) {
    throw new AppError(
      422,
      "validation_error",
      "Falta `modo`: el modo de validación a aplicar (doble, simple o blindado)."
    )
  }
  const puntos = await listarPuntos()
  if (puntos.length === 0) {
    throw new AppError(
      422,
      "sin_puntos",
      "El negocio aún no tiene puntos de acceso: créalos en Reloj checador → Puntos de acceso."
    )
  }
  const ref = textoDeArgs(args, "punto", "id", "codigo", "nombre")
  if (ref) {
    const punto = await resolverPuntoRelojFlexible(ref, puntos)
    // Misma guardia que la acción masiva y `validarPuntoInput`: ir a doble
    // o blindado con el punto sin coordenadas lo dejaría bloqueado (422 al
    // emitir QR).
    if (modo !== "simple" && (punto.lat === null || punto.lng === null)) {
      throw new AppError(
        422,
        "puntos_sin_coordenadas",
        `«${punto.nombre}» no tiene coordenadas y el modo ${modoEtiqueta(modo)} las exige. Configura su enlace de Google Maps en Reloj checador antes de cambiarlo, o aplica factor simple.`
      )
    }
    // Mezcla en el servidor: solo cambia el modo, nada más.
    const actualizado = await actualizarPunto(
      punto.id,
      {
        nombre: punto.nombre,
        lat: punto.lat,
        lng: punto.lng,
        radioM: punto.radioM,
        activo: punto.activo,
        modo,
      },
      punto.version,
      user.id
    )
    return {
      ok: true,
      accion: "punto_actualizado",
      punto: puntoRelojPayload(actualizado),
      nota:
        modo === "doble"
          ? "El punto vuelve a exigir la foto del QR y la ubicación en tiempo real dentro de su radio."
          : "El punto ahora registra con la foto del QR o con la ubicación en tiempo real (esta última 1 vez cada 2 h por punto).",
    }
  }
  // Sin punto: acción MASIVA sobre todos (con la guardia de coordenadas
  // del repositorio para ir a doble).
  const resultado = await actualizarModoDeTodos(modo, user.id)
  return {
    ok: true,
    accion: "todos_actualizados",
    modo,
    actualizados: resultado.actualizados,
    nota:
      modo === "doble"
        ? "Todos los puntos exigen ahora la foto del QR y la ubicación en tiempo real dentro de su radio."
        : "Todos los puntos registran ahora con la foto del QR o con la ubicación en tiempo real (esta última 1 vez cada 2 h por punto).",
  }
}

const TOOL_TIMEOUT_MS = 20_000
/** El envío de post-it captura el JPEG con Chrome headless: presupuesto mayor. */
const POSTIT_TIMEOUT_MS = 45_000

function withTimeout<T>(promise: Promise<T>, ms = TOOL_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("La operación de datos tardó demasiado.")),
      ms
    )
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error)
      }
    )
  })
}

export interface AssistantToolCall {
  id: string
  name: string
  arguments: string
}

/*
 * Executes one tool call. Errors are returned as JSON payloads (never thrown)
 * so the model can explain the problem to the user instead of breaking the
 * turn. Identity comes exclusively from the authenticated session.
 */
export async function executeAssistantTool(
  call: AssistantToolCall,
  userId: string
): Promise<string> {
  let args: ToolCallArgs = {}
  try {
    const parsed = JSON.parse(call.arguments || "{}") as unknown
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new Error("Argumentos inválidos")
    }
    args = parsed as ToolCallArgs
  } catch {
    return JSON.stringify({
      ok: false,
      error: "Los argumentos de la herramienta no son un objeto JSON válido.",
    })
  }

  try {
    switch (call.name) {
      case "registrar_gasto":
        return JSON.stringify(await withTimeout(registrarGasto(args, userId)))
      case "consultar_gastos":
        return JSON.stringify(await withTimeout(consultarGastos(args, userId)))
      case "resumen_gastos":
        return JSON.stringify(await withTimeout(resumenGastos(args, userId)))
      case "consultar_saldos":
        return JSON.stringify(await withTimeout(consultarSaldos(userId)))
      case "buscar_clientes":
        return JSON.stringify(await withTimeout(buscarClientes(args, userId)))
      case "proximos_vencimientos":
        return JSON.stringify(
          await withTimeout(proximosVencimientos(args, userId))
        )
      case "consultar_tickets":
        return JSON.stringify(await withTimeout(consultarTickets(args, userId)))
      case "consultar_paquetes":
        return JSON.stringify(await withTimeout(consultarPaquetes(userId)))
      case "ultimas_ordenes":
        return JSON.stringify(await withTimeout(ultimasOrdenes(args, userId)))
      case "estado_orden":
        return JSON.stringify(await withTimeout(estadoOrden(args, userId)))
      case "mi_perfil":
        return JSON.stringify(await withTimeout(miPerfil(userId)))
      case "mi_ubicacion":
        return JSON.stringify(await withTimeout(miUbicacion(userId)))
      case "cotizar_renovacion":
        return JSON.stringify(await withTimeout(cotizarRenovacion(args, userId)))
      case "canjear_renovacion":
        return JSON.stringify(await withTimeout(canjearRenovacion(args, userId)))
      case "consultar_articulos":
        return JSON.stringify(await withTimeout(consultarArticulos(args, userId)))
      case "detalle_articulo":
        return JSON.stringify(await withTimeout(detalleArticulo(args, userId)))
      case "crear_articulo":
        return JSON.stringify(await withTimeout(crearArticuloTool(args, userId)))
      case "editar_articulo":
        return JSON.stringify(await withTimeout(editarArticuloTool(args, userId)))
      case "categorias_articulos":
        return JSON.stringify(await withTimeout(categoriasArticulos(args, userId)))
      case "contactos_postit":
        return JSON.stringify(await withTimeout(contactosPostIt(userId)))
      case "enviar_postit":
        return JSON.stringify(
          await withTimeout(enviarPostItTool(args, userId), POSTIT_TIMEOUT_MS)
        )
      case "envios_postit":
        return JSON.stringify(await withTimeout(enviosPostIt(args, userId)))
      case "consultar_promociones":
        return JSON.stringify(
          await withTimeout(consultarPromocionesTool(args, userId))
        )
      case "configurar_promocion":
        return JSON.stringify(
          await withTimeout(configurarPromocionTool(args, userId))
        )
      case "consultar_combos":
        return JSON.stringify(await withTimeout(consultarCombosTool(userId)))
      case "crear_combo":
        return JSON.stringify(await withTimeout(crearComboTool(args, userId)))
      case "editar_combo":
        return JSON.stringify(await withTimeout(editarComboTool(args, userId)))
      case "consultar_puntos_reloj":
        return JSON.stringify(await withTimeout(consultarPuntosReloj(userId)))
      case "configurar_modo_reloj":
        return JSON.stringify(
          await withTimeout(configurarModoRelojTool(args, userId))
        )
      default:
        return JSON.stringify({
          ok: false,
          error: `Herramienta desconocida: ${call.name}.`,
        })
    }
  } catch (error) {
    const message =
      error instanceof AppError ||
      error instanceof MercadoPagoError ||
      error instanceof FlujoApiError
        ? error.message
        : "No se pudo completar la operación de datos. Inténtalo de nuevo."
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        error: `asistente: tool ${call.name} failed: ${error instanceof Error ? error.message : String(error)}`,
      })
    )
    return JSON.stringify({ ok: false, error: message })
  }
}
