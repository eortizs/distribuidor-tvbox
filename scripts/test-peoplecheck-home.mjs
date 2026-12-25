/**
 * Pruebas puras de los datos de la portada scrollytelling de PeopleCheck
 * (src/lib/peoplecheck-home.ts): las rutas Lite/Pro deben derivar precio,
 * modalidad y cupo base de PLANES_PEOPLECHECK (fuente única) y exponer la
 * bifurcación correcta (/lite y /pro).
 *
 * Corre con Node directo:
 *
 *   node scripts/test-peoplecheck-home.mjs
 */
import assert from "node:assert/strict"

const { register } = await import("node:module")
register("./lib/ts-resolver.mjs", new URL(".", import.meta.url).href)

const { RUTAS_HOME } = await import("../src/lib/peoplecheck-home.ts")
const { PLANES_PEOPLECHECK } = await import("../src/lib/peoplecheck-site.ts")

let passed = 0
function check(name, run) {
  run()
  passed += 1
}

check("hay exactamente dos rutas: Lite y Pro", () => {
  assert.equal(RUTAS_HOME.length, 2)
  assert.equal(RUTAS_HOME[0].id, "lite")
  assert.equal(RUTAS_HOME[1].id, "pro")
  assert.equal(RUTAS_HOME[0].href, "/lite")
  assert.equal(RUTAS_HOME[1].href, "/pro")
  assert.equal(RUTAS_HOME[0].etiqueta, "LITE")
  assert.equal(RUTAS_HOME[1].etiqueta, "PRO")
})

check("precio, modalidad y cupo salen de la Tabla Oficial (PLANES_PEOPLECHECK)", () => {
  for (const ruta of RUTAS_HOME) {
    const plan = PLANES_PEOPLECHECK.find((p) => p.id === ruta.id)
    assert.ok(plan, `plan ${ruta.id}`)
    assert.equal(ruta.nombre, plan.nombre)
    assert.equal(ruta.modalidad, plan.modalidad)
    assert.equal(ruta.precioDesdeMxn, plan.precioMensualMxn)
    assert.equal(ruta.cupoBase, plan.empleadosMaxBase)
    assert.equal(ruta.precioEmpleadoAdicionalMxn, plan.precioEmpleadoAdicionalMxn)
  }
  const [lite, pro] = RUTAS_HOME
  assert.equal(lite.precioDesdeMxn, 249)
  assert.equal(pro.precioDesdeMxn, 349)
  assert.equal(lite.precioEmpleadoAdicionalMxn, 25)
  assert.equal(pro.precioEmpleadoAdicionalMxn, 35)
})

check("los textos de cupo/empleado adicional se derivan de la tabla (sin literales)", () => {
  for (const ruta of RUTAS_HOME) {
    const plan = PLANES_PEOPLECHECK.find((p) => p.id === ruta.id)
    const esperado = `Hasta ${plan.empleadosMaxBase} empleados incluidos · +$${plan.precioEmpleadoAdicionalMxn}/mes c/u`
    assert.ok(
      ruta.beneficios.includes(esperado),
      `beneficio de cupo en ${ruta.id}: ${esperado}`
    )
  }
})

check("cada ruta tiene encabezado, ideal, CTA y al menos 4 beneficios no vacíos", () => {
  for (const ruta of RUTAS_HOME) {
    assert.ok(ruta.encabezado.length > 0)
    assert.ok(ruta.ideal.length > 20)
    assert.ok(ruta.cta.length > 0)
    assert.ok(ruta.beneficios.length >= 4)
    for (const beneficio of ruta.beneficios) {
      assert.ok(beneficio.trim().length > 0)
    }
  }
})

check("encabezados y beneficios describen la modalidad de cada ruta", () => {
  const [lite, pro] = RUTAS_HOME
  assert.equal(lite.encabezado, "1 a 10 empleados")
  assert.equal(pro.encabezado, "+10 empleados o sucursales")
  assert.ok(lite.beneficios.some((b) => b.includes("100 % WhatsApp")))
  assert.ok(lite.beneficios.some((b) => b === "No requiere hardware"))
  assert.ok(pro.beneficios.some((b) => b.includes("beacon")))
  assert.ok(pro.beneficios.some((b) => b.includes("Doble candado")))
  assert.notEqual(lite.cta, pro.cta)
})

console.log(`\n${passed} pruebas de la portada PeopleCheck pasaron.`)
