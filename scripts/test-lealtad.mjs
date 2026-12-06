/**
 * Pruebas del módulo LEALTAD (captación por WhatsApp tras pago de Pedidos):
 *
 * 1. Parser de respuesta (`parseRespuestaLealtad`): token AISLADO — acepta
 *    `1`/`si`/`sí`, rechaza `2`/`no`, baja `baja`/`stop`; tolera espacios y
 *    puntuación final; rechaza vacío, multi-palabra y todo lo demás.
 * 2. Vigencia de la invitación (`invitacionVigente`, TTL 30 días).
 * 3. Textos: la invitación ofrece 1 y 2; la bienvenida menciona contacto,
 *    «pronto» y BAJA; el rechazo y la baja cierran sin promesas.
 *
 * Corre con Node directo (Node 24 elimina tipos al importar .ts):
 *
 *   node scripts/test-lealtad.mjs
 */
import assert from "node:assert/strict"

const {
  parseRespuestaLealtad,
  invitacionVigente,
  textoRechazoLealtad,
  textoBajaLealtad,
  LEALTAD_INVITACION_VERSION,
  LEALTAD_INVITACION_TTL_DIAS,
} = await import("../src/lib/lealtad.ts")

const {
  textoInvitacionLealtadV2,
  textoBienvenidaLealtadV2,
} = await import("../src/lib/recompensas.ts")

let passed = 0

function check(nombre, run) {
  run()
  passed += 1
}

/* ------------------------------- parser ---------------------------------- */

check("parser: «1» acepta", () => {
  assert.equal(parseRespuestaLealtad("1"), "acepta")
})

check("parser: « 1 » con espacios acepta", () => {
  assert.equal(parseRespuestaLealtad(" 1 "), "acepta")
})

check("parser: «1.» con puntuación final acepta", () => {
  assert.equal(parseRespuestaLealtad("1."), "acepta")
})

check("parser: «si» acepta", () => {
  assert.equal(parseRespuestaLealtad("si"), "acepta")
})

check("parser: «sí» con acento acepta", () => {
  assert.equal(parseRespuestaLealtad("sí"), "acepta")
})

check("parser: «SÍ» en mayúsculas acepta", () => {
  assert.equal(parseRespuestaLealtad("SÍ"), "acepta")
})

check("parser: «2» rechaza", () => {
  assert.equal(parseRespuestaLealtad("2"), "rechaza")
})

check("parser: «no» rechaza", () => {
  assert.equal(parseRespuestaLealtad("no"), "rechaza")
})

check("parser: «NO» en mayúsculas rechaza", () => {
  assert.equal(parseRespuestaLealtad("NO"), "rechaza")
})

check("parser: «baja» da de baja", () => {
  assert.equal(parseRespuestaLealtad("baja"), "baja")
})

check("parser: «BAJA» en mayúsculas da de baja", () => {
  assert.equal(parseRespuestaLealtad("BAJA"), "baja")
})

check("parser: «stop» da de baja", () => {
  assert.equal(parseRespuestaLealtad("stop"), "baja")
})

check("parser: «12» se rechaza (no es dígito aislado)", () => {
  assert.equal(parseRespuestaLealtad("12"), null)
})

check("parser: «2 tarjetas» multi-palabra se rechaza", () => {
  assert.equal(parseRespuestaLealtad("2 tarjetas"), null)
})

check("parser: «opción 2» multi-palabra se rechaza", () => {
  assert.equal(parseRespuestaLealtad("opción 2"), null)
})

check("parser: «1 2» multi-palabra se rechaza", () => {
  assert.equal(parseRespuestaLealtad("1 2"), null)
})

check("parser: «hola» texto libre se rechaza", () => {
  assert.equal(parseRespuestaLealtad("hola"), null)
})

check("parser: vacío se rechaza", () => {
  assert.equal(parseRespuestaLealtad(""), null)
  assert.equal(parseRespuestaLealtad("   "), null)
})

check("parser: solo puntuación se rechaza", () => {
  assert.equal(parseRespuestaLealtad("..."), null)
})

check("parser: «cancelar» NO es respuesta de lealtad (choca con el cupón)", () => {
  assert.equal(parseRespuestaLealtad("cancelar"), null)
  assert.equal(parseRespuestaLealtad("cancel"), null)
})

check("parser: «3» no es una opción", () => {
  assert.equal(parseRespuestaLealtad("3"), null)
})

/* --------------------------------- TTL ----------------------------------- */

check("TTL: invitación recién creada está vigente", () => {
  const now = new Date("2026-12-04T18:00:00Z")
  assert.equal(invitacionVigente(new Date("2026-12-04T17:00:00Z"), now), true)
})

check("TTL: 29 días sigue vigente", () => {
  const now = new Date("2026-12-04T18:00:00Z")
  assert.equal(invitacionVigente(new Date("2026-11-05T18:00:00Z"), now), true)
})

check("TTL: a 30 días exactos ya NO está vigente", () => {
  const now = new Date("2026-12-04T18:00:00Z")
  assert.equal(invitacionVigente(new Date("2026-11-04T18:00:00Z"), now), false)
})

check("TTL: más de 30 días NO está vigente", () => {
  const now = new Date("2026-12-04T18:00:00Z")
  assert.equal(invitacionVigente(new Date("2026-10-01T18:00:00Z"), now), false)
})

check("TTL: acepta ISO string", () => {
  const now = new Date("2026-12-04T18:00:00Z")
  assert.equal(invitacionVigente("2026-12-01T18:00:00Z", now), true)
})

check("TTL: fecha inválida NO está vigente (fail-closed)", () => {
  const now = new Date("2026-12-04T18:00:00Z")
  assert.equal(invitacionVigente("no-es-fecha", now), false)
})

/* ------------------------------- textos ---------------------------------- */

check("constantes de dominio expuestas", () => {
  assert.equal(LEALTAD_INVITACION_VERSION, "v2")
  assert.equal(LEALTAD_INVITACION_TTL_DIAS, 30)
})

/*
 * v2 (2026-12): la invitación y la bienvenida viven en
 * `src/lib/recompensas.ts` (textoInvitacionLealtadV2/textoBienvenidaLealtadV2)
 * porque explican la regla del programa de puntos — la fuente única.
 */

check("invitación v2: ofrece las opciones 1 y 2 con sus etiquetas", () => {
  const texto = textoInvitacionLealtadV2({
    puntosGanados: 0,
    programaActivo: false,
    mxnPorPunto: 10,
  })
  assert.match(texto, /\*1\* - Sí, quiero unirme/)
  assert.match(texto, /\*2\* - No, gracias/)
  assert.match(texto, /Responde con el número de tu opción/)
})

check("invitación v2 activa: opcional; menciona puntos solo si ganó", () => {
  const con = textoInvitacionLealtadV2({
    puntosGanados: 12,
    programaActivo: true,
    mxnPorPunto: 10,
  })
  assert.match(con, /Es opcional/)
  assert.match(con, /12 puntos/)

  const sin = textoInvitacionLealtadV2({
    puntosGanados: 0,
    programaActivo: true,
    mxnPorPunto: 10,
  })
  assert.match(sin, /Es opcional/)
  assert.doesNotMatch(sin, /ganaste/)
})

check("bienvenida v2: pide guardar el contacto y menciona BAJA", () => {
  const texto = textoBienvenidaLealtadV2({
    negocio: "Miscelánea",
    puntos: 5,
    mxnPorPunto: 10,
    programaActivo: true,
  })
  assert.match(texto, /Guárdanos como contacto/)
  assert.match(texto, /\*BAJA\*/)
})

check("bienvenida v2 activa: explica la regla y ya NO promete «pronto»", () => {
  const texto = textoBienvenidaLealtadV2({
    negocio: "Miscelánea",
    puntos: 25,
    mxnPorPunto: 10,
    programaActivo: true,
  })
  assert.match(texto, /\$10\.00/)
  assert.match(texto, /25 puntos/)
  assert.match(texto, /\*PUNTOS\*/)
  assert.doesNotMatch(texto, /pronto/i)
})

check("bienvenida v2 apagada: sin regla concreta ni promesa de fecha", () => {
  const texto = textoBienvenidaLealtadV2({
    negocio: "Miscelánea",
    puntos: 0,
    mxnPorPunto: 10,
    programaActivo: false,
  })
  assert.doesNotMatch(texto, /\$10\.00/)
  assert.match(texto, /BAJA/)
})

check("rechazo: cierra sin mensajes futuros", () => {
  const texto = textoRechazoLealtad()
  assert.match(texto, /no te enviaremos mensajes del Plan de Lealtad/)
})

check("baja: confirma y cierra", () => {
  const texto = textoBajaLealtad()
  assert.match(texto, /No te enviaremos más mensajes/)
})

console.log(`test-lealtad: ${passed} pruebas OK`)
