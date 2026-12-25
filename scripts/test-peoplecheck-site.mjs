/**
 * Pruebas puras del sitio de PeopleCheck (src/lib/peoplecheck-site.ts).
 * Corre con Node directo (Node 24 elimina tipos al importar .ts):
 *
 *   node scripts/test-peoplecheck-site.mjs
 */
import assert from "node:assert/strict"

import {
  isPeoplecheckPublicPath,
  peoplecheckBaseUrl,
  PEOPLECHECK_PUBLIC_PATHS,
  PLANES_PEOPLECHECK,
  PRECIO_MXN,
  SALES_WA_TEXT,
  salesWaUrl,
  salesWhatsappNumber,
} from "../src/lib/peoplecheck-site.ts"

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
    "Incluido sin costo en planes anuales o equipos de 20+ empleados (pago único en planes menores)"
  )
  // El precio base de Lite y el export histórico no pueden divergir.
  assert.equal(lite.precioMensualMxn, PRECIO_MXN)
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

  check("salesWaUrl lite arma el wa.me con el texto exacto", () => {
    assert.equal(
      salesWaUrl("lite"),
      `https://wa.me/525512345678?text=${encodeURIComponent(SALES_WA_TEXT.lite)}`
    )
    assert.match(salesWaUrl("lite"), /text=Hola%2C%20vi%20peoplecheck\.app/)
  })

  check("salesWaUrl pro arma el wa.me con el texto exacto", () => {
    assert.equal(
      salesWaUrl("pro"),
      `https://wa.me/525512345678?text=${encodeURIComponent(SALES_WA_TEXT.pro)}`
    )
    assert.equal(SALES_WA_TEXT.pro, "Hola, quiero información de PeopleCheck Pro.")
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
