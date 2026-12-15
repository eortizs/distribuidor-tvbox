/**
 * Pruebas de la lógica pura del Generador QR (src/lib/generador-qr.ts):
 * longitud/alfabeto, mayúscula y minúscula garantizadas, rechazo de sesgo,
 * QR siempre versión 1 (21×21) en casos normales y peores, y round-trip de
 * la ruta SVG contra la matriz. Corre con Node directo (Node 24 elimina tipos
 * al importar .ts):
 *
 *   node scripts/test-generador-qr.mjs
 */
import assert from "node:assert/strict"

import {
  generarCadenaQr,
  matrizQr,
  QR_ALFABETO,
  QR_ECC,
  QR_LONGITUD,
  QR_REFRESCO_MS,
  QR_VERSION,
  QR_ZONA_QUIETA,
  rutaSvgQr,
} from "../src/lib/generador-qr.ts"
import { routeModuleForPath } from "../src/lib/tenant-modules.ts"

let passed = 0
function check(name, run) {
  run()
  passed += 1
  console.log(`ok ${passed} - ${name}`)
}

/** Fuente aleatoria inyectable que llena el destino con un byte constante. */
function fuenteConstante(byte) {
  return (destino) => {
    destino.fill(byte)
    return destino
  }
}

/** Fuente aleatoria inyectable que repite una secuencia de bytes. */
function fuenteSecuencia(secuencia) {
  let indice = 0
  return (destino) => {
    for (let i = 0; i < destino.length; i++) {
      destino[i] = secuencia[indice % secuencia.length]
      indice += 1
    }
    return destino
  }
}

const tieneMayuscula = (cadena) => /[A-Z]/.test(cadena)
const tieneMinuscula = (cadena) => /[a-z]/.test(cadena)
const esDelAlfabeto = (cadena) =>
  [...cadena].every((caracter) => QR_ALFABETO.includes(caracter))

/* ------------------------------ constantes ------------------------------ */

check("constantes del contrato", () => {
  assert.equal(QR_VERSION, 1)
  assert.equal(QR_ECC, "M")
  assert.equal(QR_LONGITUD, 8)
  assert.equal(QR_ZONA_QUIETA, 4)
  assert.equal(QR_REFRESCO_MS, 1000)
  assert.equal(QR_ALFABETO.length, 62)
  assert.equal(new Set(QR_ALFABETO).size, 62)
  assert.match(QR_ALFABETO, /^[A-Za-z0-9]+$/)
})

/* --------------------------- generación de cadena --------------------------- */

check("longitud 8 y solo caracteres del alfabeto en miles de muestras", () => {
  for (let i = 0; i < 3000; i++) {
    const cadena = generarCadenaQr()
    assert.equal(cadena.length, 8)
    assert.ok(esDelAlfabeto(cadena), cadena)
  }
})

check("≥1 mayúscula y ≥1 minúscula en miles de muestras", () => {
  for (let i = 0; i < 3000; i++) {
    const cadena = generarCadenaQr()
    assert.ok(tieneMayuscula(cadena), cadena)
    assert.ok(tieneMinuscula(cadena), cadena)
  }
})

check("generador inyectado solo-minúsculas fuerza mayúscula", () => {
  const cadena = generarCadenaQr({ aleatorio: fuenteConstante(26) })
  assert.ok(tieneMayuscula(cadena), cadena)
  assert.ok(tieneMinuscula(cadena), cadena)
  assert.equal(cadena, "Aaaaaaaa")
})

check("generador inyectado solo-mayúsculas fuerza minúscula", () => {
  const cadena = generarCadenaQr({ aleatorio: fuenteConstante(0) })
  assert.ok(tieneMayuscula(cadena), cadena)
  assert.ok(tieneMinuscula(cadena), cadena)
  assert.equal(cadena, "AaAAAAAA")
})

check("generador inyectado determinista cumple en muchas llamadas", () => {
  for (let i = 0; i < 200; i++) {
    const cadena = generarCadenaQr({ aleatorio: fuenteConstante(26) })
    assert.ok(esDelAlfabeto(cadena))
    assert.ok(tieneMayuscula(cadena))
    assert.ok(tieneMinuscula(cadena))
  }
})

check("nunca igual a distintaDe (cadena aleatoria encadenada)", () => {
  let anterior = generarCadenaQr()
  for (let i = 0; i < 500; i++) {
    const siguiente = generarCadenaQr({ distintaDe: anterior })
    assert.notEqual(siguiente, anterior)
    assert.ok(tieneMayuscula(siguiente), siguiente)
    assert.ok(tieneMinuscula(siguiente), siguiente)
    anterior = siguiente
  }
})

check("nunca igual a distintaDe con fuente degenerada", () => {
  const cadena = generarCadenaQr({
    aleatorio: fuenteConstante(0),
    distintaDe: "AaAAAAAA",
  })
  assert.notEqual(cadena, "AaAAAAAA")
  assert.ok(tieneMayuscula(cadena), cadena)
  assert.ok(tieneMinuscula(cadena), cadena)
})

check("bytes ≥ 248 se descartan sin sesgo de módulo", () => {
  // 250 % 62 = 2 ('C') y 255 % 62 = 7 ('H') serían caracteres espurios si se
  // aceptaran; solo 0 ('A') y 26 ('a') son < 248 en la secuencia.
  const fuente = fuenteSecuencia([250, 255, 0, 26])
  const cadena = generarCadenaQr({ aleatorio: fuente })
  assert.equal(cadena, "AaAaAaAa")
  assert.ok(!cadena.includes("C"))
  assert.ok(!cadena.includes("H"))
})

check("el byte 247 sí se acepta (último índice del alfabeto)", () => {
  const cadena = generarCadenaQr({ aleatorio: fuenteConstante(247) })
  // 247 % 62 = 61 ('9'); la construcción forzada añade A/a sin cambiar el resto.
  assert.equal(cadena, "Aa999999")
})

/* ------------------------------- matriz QR ------------------------------- */

check("matrizQr: versión 1 y lado 21 para 2000 cadenas aleatorias", () => {
  for (let i = 0; i < 2000; i++) {
    const cadena = generarCadenaQr()
    const qr = matrizQr(cadena)
    assert.equal(qr.version, 1, cadena)
    assert.equal(qr.size, 21, cadena)
    assert.equal(qr.datos.length, 21 * 21)
  }
})

check("matrizQr: casos peores (minúsculas, mayúsculas, dígitos, mezcla)", () => {
  const casos = [
    "abcdefgh",
    "ABCDEFGH",
    "12345678",
    "aB3dE5fG",
    "aaaaaaaa",
    "AAAAAAAA",
    "00000000",
    "Zz0Zz0Zz",
  ]
  for (const cadena of casos) {
    const qr = matrizQr(cadena)
    assert.equal(qr.version, 1, cadena)
    assert.equal(qr.size, 21, cadena)
    assert.equal(qr.datos.length, 441)
    for (const modulo of qr.datos) {
      assert.ok(modulo === 0 || modulo === 1)
    }
  }
})

/* ------------------------------ ruta SVG ------------------------------ */

/**
 * Parsea el `d` generado (M x y h ancho v1 h-ancho z) a una rejilla de
 * celdas oscuras y la compara celda por celda contra la matriz desplazada
 * por la zona quieta.
 */
function verificarRuta(qr, zonaQuieta, ruta) {
  const lado = qr.size + zonaQuieta * 2
  const celdas = new Set()
  const patron = /M(\d+) (\d+)h(\d+)v1h-\3z/g
  let tramos = 0
  for (const coincidencia of ruta.matchAll(patron)) {
    tramos += 1
    const x = Number(coincidencia[1])
    const y = Number(coincidencia[2])
    const ancho = Number(coincidencia[3])
    assert.ok(x >= zonaQuieta && x + ancho <= lado - zonaQuieta)
    assert.ok(y >= zonaQuieta && y < lado - zonaQuieta)
    for (let paso = 0; paso < ancho; paso++) {
      const clave = `${x + paso},${y}`
      assert.ok(!celdas.has(clave), `celda repetida ${clave}`)
      celdas.add(clave)
    }
  }
  assert.equal(ruta.replace(patron, ""), "", "quedaron tramos sin parsear")
  assert.ok(tramos > 0)

  let oscuros = 0
  for (let fila = 0; fila < lado; fila++) {
    for (let columna = 0; columna < lado; columna++) {
      const enDatos =
        fila >= zonaQuieta &&
        fila < zonaQuieta + qr.size &&
        columna >= zonaQuieta &&
        columna < zonaQuieta + qr.size
      const esperado = enDatos
        ? qr.datos[(fila - zonaQuieta) * qr.size + (columna - zonaQuieta)] !== 0
        : false
      const pintado = celdas.has(`${columna},${fila}`)
      assert.equal(pintado, esperado, `celda ${columna},${fila}`)
      if (esperado) oscuros += 1
    }
  }
  assert.ok(oscuros > 0)
}

check("rutaSvgQr: round-trip parseado contra la matriz y zona quieta vacía", () => {
  for (const cadena of ["aB3dE5fG", "abcdefgh", "ABCDEFGH", "12345678"]) {
    const qr = matrizQr(cadena)
    const ruta = rutaSvgQr(qr.datos, qr.size, QR_ZONA_QUIETA)
    verificarRuta(qr, QR_ZONA_QUIETA, ruta)
  }
})

check("rutaSvgQr: determinismo (misma cadena → misma ruta)", () => {
  const cadena = "aB3dE5fG"
  const a = matrizQr(cadena)
  const b = matrizQr(cadena)
  const rutaA = rutaSvgQr(a.datos, a.size, QR_ZONA_QUIETA)
  const rutaB = rutaSvgQr(b.datos, b.size, QR_ZONA_QUIETA)
  assert.equal(rutaA, rutaB)
  assert.equal(rutaSvgQr(a.datos, a.size, QR_ZONA_QUIETA), rutaA)
})

check("rutaSvgQr: rechaza una matriz incompleta", () => {
  assert.throws(() => rutaSvgQr(new Uint8Array(10), 21, 4))
})

/* -------------------- clasificación de ruta (tenant) -------------------- */

check("la ruta del módulo pertenece a core", () => {
  assert.equal(routeModuleForPath("/modulos/generador-qr"), "core")
})

console.log(`\n${passed} pruebas OK`)
