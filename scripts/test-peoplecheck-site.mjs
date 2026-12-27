/**
 * Pruebas puras del sitio de PeopleCheck (src/lib/peoplecheck-site.ts).
 * Corre con Node directo (Node 24 elimina tipos al importar .ts):
 *
 *   node scripts/test-peoplecheck-site.mjs
 */
import assert from "node:assert/strict"

import {
  BEACON_INCLUIDO_DESDE,
  CALCULADORA_EMPLEADOS_MAX,
  beaconIncluido,
  calcularMensualidadMxn,
  isPeoplecheckPublicPath,
  peoplecheckBaseUrl,
  PEOPLECHECK_PUBLIC_PATHS,
  PLANES_PEOPLECHECK,
  PRECIO_MXN,
  PROMO_PRIMER_MES,
  promoAplicaLite,
  promoHref,
  SALES_WA_TEXT,
  salesWaText,
  salesWaTextEquipo,
  salesWaUrl,
  salesWaUrlConNumero,
  salesWhatsappNumber,
} from "../src/lib/peoplecheck-site.ts"
import { BLOG_POSTS, ultimosResumenesBlog } from "../src/data/blog-posts.ts"

let passed = 0
function check(name, run) {
  run()
  passed += 1
}

function withEnv(env, fn) {
  const old = {}
  for (const [k, v] of Object.entries(env)) {
    old[k] = process.env[k]
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
  try {
    fn()
  } finally {
    for (const [k, v] of Object.entries(old)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
}

check("el precio es $249 MXN", () => {
  assert.equal(PRECIO_MXN, 249)
})

check("las rutas públicas son exactamente /, /lite y /pro", () => {
  assert.deepEqual([...PEOPLECHECK_PUBLIC_PATHS], ["/", "/lite", "/pro"])
})

check("isPeoplecheckPublicPath acepta las tres rutas (con o sin barra final)", () => {
  assert.equal(isPeoplecheckPublicPath("/"), true)
  assert.equal(isPeoplecheckPublicPath("/lite"), true)
  assert.equal(isPeoplecheckPublicPath("/pro"), true)
  assert.equal(isPeoplecheckPublicPath("/pro/"), true)
  assert.equal(isPeoplecheckPublicPath("/lite/"), true)
})

check("isPeoplecheckPublicPath acepta /blog y /blog/<slug> en kebab-case", () => {
  assert.equal(isPeoplecheckPublicPath("/blog"), true)
  assert.equal(isPeoplecheckPublicPath("/blog/"), true)
  assert.equal(
    isPeoplecheckPublicPath("/blog/libreta-asistencia-demanda-laboral-stps"),
    true
  )
  assert.equal(isPeoplecheckPublicPath("/blog/guia-2x1"), true)
})

check("isPeoplecheckPublicPath acepta /pricing (con o sin barra final)", () => {
  assert.equal(isPeoplecheckPublicPath("/pricing"), true)
  assert.equal(isPeoplecheckPublicPath("/pricing/"), true)
})

check("isPeoplecheckPublicPath rechaza hijos y variantes de /pricing", () => {
  for (const ruta of ["/pricing/x", "/pricing/a/b", "/pricingabc", "/precios", "/pricing%2Fx"]) {
    assert.equal(isPeoplecheckPublicPath(ruta), false, ruta)
  }
})

check("la tabla oficial de precios coincide con la Tabla Oficial", () => {
  assert.equal(PLANES_PEOPLECHECK.length, 2)
  const [lite, pro] = PLANES_PEOPLECHECK
  assert.equal(lite.id, "lite")
  assert.equal(lite.nombre, "PeopleCheck Lite")
  assert.equal(lite.modalidad, "100 % WhatsApp")
  assert.equal(lite.precioMensualMxn, 249)
  assert.equal(lite.empleadosIncluidos, "Hasta 10 empleados")
  assert.equal(lite.empleadoAdicional, "+$25 MXN/mes c/u")
  assert.equal(lite.hardware, "No requiere hardware")
  assert.equal(pro.id, "pro")
  assert.equal(pro.nombre, "PeopleCheck Pro")
  assert.equal(pro.modalidad, "App + Proximidad BLE")
  assert.equal(pro.precioMensualMxn, 349)
  assert.equal(pro.empleadosIncluidos, "Hasta 10 empleados")
  assert.equal(pro.empleadoAdicional, "+$35 MXN/mes c/u")
  assert.equal(
    pro.hardware,
    `Incluido sin costo en planes anuales o equipos de ${BEACON_INCLUIDO_DESDE}+ empleados (pago único en planes menores)`
  )
  // El precio base de Lite y el export histórico no pueden divergir.
  assert.equal(lite.precioMensualMxn, PRECIO_MXN)
  // Campos numéricos de la calculadora (portada) alineados con la tabla.
  assert.equal(lite.empleadosMaxBase, 10)
  assert.equal(lite.precioEmpleadoAdicionalMxn, 25)
  assert.equal(pro.empleadosMaxBase, 10)
  assert.equal(pro.precioEmpleadoAdicionalMxn, 35)
})

check("la calculadora cobra base + excedente según la Tabla Oficial", () => {
  // Dentro de la base (hasta 10): solo el precio base.
  assert.equal(calcularMensualidadMxn("lite", 1), 249)
  assert.equal(calcularMensualidadMxn("lite", 10), 249)
  assert.equal(calcularMensualidadMxn("pro", 10), 349)
  // Excedente lineal: 11 → +1, 20 → +10, 100 → +90 empleados extra.
  assert.equal(calcularMensualidadMxn("lite", 11), 249 + 25)
  assert.equal(calcularMensualidadMxn("lite", 20), 249 + 10 * 25)
  assert.equal(calcularMensualidadMxn("lite", 100), 249 + 90 * 25)
  assert.equal(calcularMensualidadMxn("pro", 11), 349 + 35)
  assert.equal(calcularMensualidadMxn("pro", 20), 349 + 10 * 35)
  assert.equal(calcularMensualidadMxn("pro", 100), 349 + 90 * 35)
})

check("la calculadora acota entradas fuera de dominio (fail-closed)", () => {
  assert.equal(calcularMensualidadMxn("lite", 0), 249)
  assert.equal(calcularMensualidadMxn("lite", -5), 249)
  assert.equal(calcularMensualidadMxn("lite", 150), 249 + 90 * 25)
  // Fracciones se redondean a piso antes de calcular.
  assert.equal(calcularMensualidadMxn("lite", 12.9), 249 + 2 * 25)
  // No finito cae al tope de la base.
  assert.equal(calcularMensualidadMxn("pro", NaN), 349)
  assert.equal(calcularMensualidadMxn("pro", Infinity), 349)
})

check("el beacon va incluido sin costo a partir de 20 empleados", () => {
  assert.equal(BEACON_INCLUIDO_DESDE, 20)
  assert.equal(CALCULADORA_EMPLEADOS_MAX, 100)
  assert.equal(beaconIncluido(10), false)
  assert.equal(beaconIncluido(19), false)
  assert.equal(beaconIncluido(20), true)
  assert.equal(beaconIncluido(100), true)
  assert.equal(beaconIncluido(NaN), false)
})

check("ultimosResumenesBlog entrega los últimos posts sin serializar el cuerpo", () => {
  const resumenes = ultimosResumenesBlog(2)
  assert.ok(resumenes.length > 0 && resumenes.length <= 2)
  for (const post of resumenes) {
    assert.ok(!("cuerpo" in post))
    assert.equal(typeof post.slug, "string")
    assert.equal(typeof post.fechaIso, "string")
  }
  // Orden fecha desc (los dos actuales comparten fecha: orden estable).
  if (resumenes.length === 2) {
    assert.ok(resumenes[0].fechaIso >= resumenes[1].fechaIso)
    assert.notEqual(resumenes[0].slug, resumenes[1].slug)
  }
})

check("todos los posts traen slug y metadatos SEO válidos", () => {
  const slugs = new Set()
  const titulos = new Set()
  for (const post of BLOG_POSTS) {
    assert.match(post.slug, /^[a-z0-9]+(?:-[a-z0-9]+)*$/, post.slug)
    assert.ok(post.slug.length <= 60, `slug largo: ${post.slug}`)
    assert.ok(!slugs.has(post.slug), `slug repetido: ${post.slug}`)
    slugs.add(post.slug)
    assert.ok(post.seoTitulo && post.seoTitulo.length <= 60, `seoTitulo: ${post.slug}`)
    assert.ok(!titulos.has(post.seoTitulo), `seoTitulo repetido: ${post.seoTitulo}`)
    titulos.add(post.seoTitulo)
    assert.ok(
      post.seoDescripcion && post.seoDescripcion.length >= 145 && post.seoDescripcion.length <= 155,
      `seoDescripcion (${post.seoDescripcion?.length}): ${post.slug}`
    )
  }
})

check("PROMO_PRIMER_MES tiene la oferta permanente y el copy vigente", () => {
  const promo = PROMO_PRIMER_MES
  assert.equal(promo.activa, true)
  assert.equal(promo.ancla, "promo-primer-mes")
  assert.equal(promo.dias, 30)
  assert.equal(promo.quincenas, 2)
  assert.equal(promo.empleadosMax, 10)
  assert.equal(
    promo.barra.completa.acento + promo.barra.completa.resto,
    "Promoción permanente: Tu primer mes de PeopleCheck Lite va por nuestra cuenta (hasta 10 empleados)."
  )
  assert.equal(promo.barra.cta, "Activar mi primer mes gratis")
  assert.equal(
    promo.home.titulo,
    "Primer mes gratis en PeopleCheck Lite"
  )
  assert.deepEqual([...promo.home.bullets], [
    "Hoy pagas: $0 MXN (todo el primer mes)",
    "Después: $249 MXN/mes · Cancela en un clic cuando quieras",
  ])
  assert.equal(
    promo.lite.titulo,
    "Prueba PeopleCheck Lite gratis tu primer mes"
  )
  assert.equal(promo.lite.pasos.length, 3)
  assert.match(promo.lite.condiciones, /Incluye hasta 10 empleados en una sucursal/)
  assert.match(promo.lite.condiciones, /a partir del segundo mes se aplica la tarifa normal de \$249 MXN\/mes/)
  assert.equal(
    promo.precioLite.completa,
    "$0 MXN el primer mes (luego $249 MXN/mes)"
  )
  assert.match(promo.notaPricing, /Promoción permanente/)
  assert.match(promo.notaPricing, /sin costo el primer mes/)
  // La promoción es permanente: el copy ya no ata la oferta a enero ni a 2 quincenas.
  for (const texto of [
    promo.barra.corta.acento + promo.barra.corta.resto,
    promo.barra.media.acento + promo.barra.media.resto,
    promo.barra.completa.acento + promo.barra.completa.resto,
    promo.home.titulo,
    promo.home.cuerpo,
    promo.lite.titulo,
    promo.lite.cuerpo,
    promo.lite.condiciones,
    promo.notaPricing,
    promo.precioLite.completa,
  ]) {
    assert.doesNotMatch(texto, /[eE]nero|quincena|Arranque 2027/, texto)
  }
})

check("promoAplicaLite cubre solo equipos de 1 a 10 empleados", () => {
  assert.equal(promoAplicaLite(1), true)
  assert.equal(promoAplicaLite(10), true)
  assert.equal(promoAplicaLite(11), false)
  assert.equal(promoAplicaLite(20), false)
  assert.equal(promoAplicaLite(0), false)
  assert.equal(promoAplicaLite(-3), false)
  assert.equal(promoAplicaLite(Number.NaN), false)
  assert.equal(promoAplicaLite(Infinity), false)
})

check("promoHref usa el wa.me si existe y si no el bloque de /lite", () => {
  assert.equal(promoHref(null), "/lite#promo-primer-mes")
  assert.equal(promoHref("https://wa.me/525512345678"), "https://wa.me/525512345678")
})

check("isPeoplecheckPublicPath rechaza slugs de blog malformados", () => {
  for (const ruta of [
    "/blog/Xyz",
    "/blog/a/b",
    "/blog/-x",
    "/blog/x-",
    "/blog/a_b",
    "/blog/a%2Fb",
    "/blogistica",
  ]) {
    assert.equal(isPeoplecheckPublicPath(ruta), false, ruta)
  }
})

check("isPeoplecheckPublicPath rechaza todo lo demás (el panel jamás se sirve)", () => {
  for (const ruta of ["/login", "/clientes", "/modulos", "/users", "/api/x", "/peoplecheck", "/pro/x", ""]) {
    assert.equal(isPeoplecheckPublicPath(ruta), false, ruta)
  }
})

withEnv({ PEOPLECHECK_SALES_WHATSAPP: undefined }, () => {
  check("sin variable de entorno no hay número de ventas (fail-closed)", () => {
    assert.equal(salesWhatsappNumber(), "")
    assert.equal(salesWaUrl("lite"), null)
    assert.equal(salesWaUrl("pro"), null)
  })
})

withEnv({ PEOPLECHECK_SALES_WHATSAPP: "+52 (55) 1234-5678" }, () => {
  check("el número se reduce a dígitos con código de país", () => {
    assert.equal(salesWhatsappNumber(), "525512345678")
  })

  check("salesWaUrl lite arma el wa.me con el texto del primer mes gratis", () => {
    assert.equal(salesWaText("lite"), SALES_WA_TEXT.promoLite)
    assert.equal(
      salesWaUrl("lite"),
      `https://wa.me/525512345678?text=${encodeURIComponent(SALES_WA_TEXT.promoLite)}`
    )
    assert.match(salesWaUrl("lite"), /text=Hola%2C%20vi%20peoplecheck\.app/)
    assert.match(SALES_WA_TEXT.promoLite, /primer mes gratis/)
    assert.doesNotMatch(SALES_WA_TEXT.promoLite, /enero|30 días/)
  })

  check("salesWaUrl pro arma el wa.me con el texto exacto", () => {
    assert.equal(
      salesWaUrl("pro"),
      `https://wa.me/525512345678?text=${encodeURIComponent(SALES_WA_TEXT.pro)}`
    )
    assert.equal(SALES_WA_TEXT.pro, "Hola, quiero información de PeopleCheck Pro.")
  })

  check("salesWaUrlConNumero normaliza el número y codifica el texto", () => {
    assert.equal(
      salesWaUrlConNumero("+52 (55) 1234-5678", "Hola mundo"),
      "https://wa.me/525512345678?text=Hola%20mundo"
    )
    assert.equal(salesWaUrlConNumero("", "Hola"), null)
    assert.equal(salesWaUrlConNumero("---", "Hola"), null)
  })

  check("salesWaTextEquipo de la calculadora refleja la promo y el total mostrado", () => {
    assert.equal(
      salesWaTextEquipo("lite", 10),
      "Hola, vi peoplecheck.app y quiero activar mi primer mes gratis de PeopleCheck Lite para 10 empleados."
    )
    assert.equal(
      salesWaTextEquipo("lite", 1),
      "Hola, vi peoplecheck.app y quiero activar mi primer mes gratis de PeopleCheck Lite para 1 empleado."
    )
    // Más de 10 empleados: la promo no aplica y vuelve el mensaje con el total real.
    assert.equal(
      salesWaTextEquipo("lite", 20),
      "Hola, vi peoplecheck.app y quiero activar PeopleCheck Lite para 20 empleados ($499 MXN/mes)."
    )
    assert.equal(
      salesWaTextEquipo("lite", 11),
      "Hola, vi peoplecheck.app y quiero activar PeopleCheck Lite para 11 empleados ($274 MXN/mes)."
    )
    assert.equal(
      salesWaTextEquipo("pro", 20),
      "Hola, vi peoplecheck.app y quiero información de PeopleCheck Pro para 20 empleados ($699 MXN/mes)."
    )
    assert.equal(
      salesWaTextEquipo("pro", 1),
      "Hola, vi peoplecheck.app y quiero información de PeopleCheck Pro para 1 empleado ($349 MXN/mes)."
    )
  })

  check("salesWaTextEquipo acota el equipo al dominio de la calculadora (1–100)", () => {
    assert.match(
      salesWaTextEquipo("lite", 0),
      /para 1 empleado\.$/
    )
    assert.match(salesWaTextEquipo("lite", 150), /para 100 empleados \(\$2499 MXN\/mes\)\.$/)
    assert.match(salesWaTextEquipo("pro", Number.NaN), /para 10 empleados \(\$349 MXN\/mes\)\.$/)
  })
})

withEnv({ PEOPLECHECK_BASE_URL: undefined }, () => {
  check("peoplecheckBaseUrl cae al default", () => {
    assert.equal(peoplecheckBaseUrl(), "https://peoplecheck.app")
  })
})

withEnv({ PEOPLECHECK_BASE_URL: "https://peoplecheck.app/" }, () => {
  check("peoplecheckBaseUrl respeta la variable configurada", () => {
    assert.equal(peoplecheckBaseUrl(), "https://peoplecheck.app/")
  })
})

console.log(`\n${passed} pruebas del sitio de PeopleCheck pasaron.`)
