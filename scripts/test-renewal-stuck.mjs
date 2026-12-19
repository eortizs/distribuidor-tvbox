/**
 * Pruebas de la lógica pura del detector de RENOVACIONES ATASCADAS
 * (src/lib/renewal-stuck.ts): regla «en curso» persistente (racha de
 * `renewal_in_progress` más larga que cualquier compra real del panel — el
 * caso real de la orden c4ef2ec1: 502 del panel, candado colgado y 48
 * reintentos en silencio), regla «pagada sin resolver» (cualquier otra causa,
 * excluyendo los estados sanos: backoff con presupuesto e intento en vuelo),
 * textos del aviso al admin y etiquetas. Corre con Node directo:
 *
 *   node scripts/test-renewal-stuck.mjs
 */
import assert from "node:assert/strict"

import {
  EN_CURSO_ATASCO_TRAS_MS,
  INTENTO_EN_VUELO_MAX_MS,
  SIN_RESOLVER_TRAS_MS,
  clasificarAtasco,
  diagnosticoAtasco,
  etiquetaMeses,
  etiquetaUltimoEvento,
  idCorto,
  textoAvisoAtasco,
} from "../src/lib/renewal-stuck.ts"

let passed = 0
function check(name, run) {
  run()
  passed += 1
}

const MIN = 60_000
const AHORA = Date.parse("2026-12-10T04:00:00Z")
const iso = (ms) => new Date(ms).toISOString()
const hace = (ms) => iso(AHORA - ms)

/** Señal base: orden pagada en la racha «en curso» desde hace `ms`. */
function enCurso(ms, extras = {}) {
  return {
    primer_intento_at: hace(ms + 2 * MIN),
    ultimo_evento: "renewal_in_progress",
    ultimo_evento_at: hace(30_000),
    en_curso_desde: hace(ms),
    intentos_en_curso: Math.floor(ms / (30_000)),
    renewal_retry_count: 1,
    renewal_next_retry_at: hace(ms),
    updated_at: hace(ms + MIN),
    ...extras,
  }
}

// ── Regla 1: racha de «en curso» persistente ────────────────────────────────

check("caso real c4ef2ec1: «en curso» durante 10 min se declara atascada", () => {
  const d = clasificarAtasco(enCurso(EN_CURSO_ATASCO_TRAS_MS), AHORA)
  assert.equal(d?.regla, "en_curso")
  assert.equal(d?.minutos, 10)
  assert.equal(d?.desdeMs, AHORA - EN_CURSO_ATASCO_TRAS_MS)
})

check("a los 25 min reporta 25 min y conserva la regla «en curso»", () => {
  const d = clasificarAtasco(enCurso(25 * MIN), AHORA)
  assert.equal(d?.regla, "en_curso")
  assert.equal(d?.minutos, 25)
})

check("antes del umbral (9 min 59 s) todavía es una compra en curso normal", () => {
  assert.equal(clasificarAtasco(enCurso(EN_CURSO_ATASCO_TRAS_MS - 1_000), AHORA), null)
})

check("si el último resultado ya no es «en curso», la regla 1 no aplica", () => {
  const senal = enCurso(40 * MIN, {
    ultimo_evento: "renewal_retry_scheduled",
    ultimo_evento_at: hace(MIN),
    renewal_retry_count: 2,
    renewal_next_retry_at: iso(AHORA + 3 * MIN),
  })
  assert.equal(clasificarAtasco(senal, AHORA), null)
})

check("una racha reiniciada se mide desde su propio inicio, no desde el episodio", () => {
  // El episodio lleva 40 min, pero la racha ACTUAL de «en curso» empezó hace 11 min.
  const once = clasificarAtasco(enCurso(11 * MIN, { primer_intento_at: hace(40 * MIN) }), AHORA)
  assert.equal(once?.regla, "en_curso")
  assert.equal(once?.minutos, 11)
  // Con 2 min de racha la regla 1 no aplica (solo quedaría la regla 2).
  const dos = clasificarAtasco(enCurso(2 * MIN, { primer_intento_at: hace(40 * MIN) }), AHORA)
  assert.equal(dos?.regla, "sin_resolver")
})

check("«en curso» sin inicio de racha conocido no se declara atascada por la regla 1", () => {
  const d = clasificarAtasco(enCurso(40 * MIN, { en_curso_desde: null }), AHORA)
  // Cae a la regla 2 (40 min sin resolver, fuera de backoff sano).
  assert.equal(d?.regla, "sin_resolver")
})

// ── Estados sanos: el ciclo resuelve solo ───────────────────────────────────

check("esperar en backoff con presupuesto es sano aunque lleve 40 min", () => {
  const senal = enCurso(40 * MIN, {
    ultimo_evento: "renewal_retry_scheduled",
    ultimo_evento_at: hace(MIN),
    renewal_retry_count: 3,
    renewal_next_retry_at: iso(AHORA + 9 * MIN),
  })
  assert.equal(clasificarAtasco(senal, AHORA), null)
})

check("un intento en vuelo (iniciado hace 5 min) es sano", () => {
  const senal = enCurso(40 * MIN, {
    ultimo_evento: "renewal_started",
    ultimo_evento_at: hace(5 * MIN),
    renewal_next_retry_at: hace(20 * MIN),
  })
  assert.equal(clasificarAtasco(senal, AHORA), null)
})

check("un intento «en vuelo» más viejo que el máximo deja de ser sano", () => {
  const senal = enCurso(40 * MIN, {
    ultimo_evento: "renewal_started",
    ultimo_evento_at: hace(INTENTO_EN_VUELO_MAX_MS + 1_000),
    renewal_next_retry_at: hace(20 * MIN),
  })
  assert.equal(clasificarAtasco(senal, AHORA)?.regla, "sin_resolver")
})

check("backoff con el presupuesto agotado ya no es un estado sano", () => {
  const senal = enCurso(40 * MIN, {
    ultimo_evento: "renewal_retry_scheduled",
    ultimo_evento_at: hace(MIN),
    renewal_retry_count: 4,
    renewal_next_retry_at: iso(AHORA + 5 * MIN),
  })
  assert.equal(clasificarAtasco(senal, AHORA)?.regla, "sin_resolver")
})

// ── Regla 2: pagada sin resolver por cualquier otra causa ───────────────────

check("bucle de «cerrojo ocupado» de 31 min se declara sin resolver", () => {
  const senal = {
    primer_intento_at: hace(31 * MIN),
    ultimo_evento: "renewal_skipped_busy",
    ultimo_evento_at: hace(30_000),
    en_curso_desde: null,
    intentos_en_curso: 0,
    renewal_retry_count: 0,
    renewal_next_retry_at: null,
    updated_at: hace(31 * MIN),
  }
  const d = clasificarAtasco(senal, AHORA)
  assert.equal(d?.regla, "sin_resolver")
  assert.equal(d?.minutos, 31)
})

check("sin intentos registrados, la edad se mide desde el último cambio de la orden", () => {
  const senal = {
    primer_intento_at: null,
    ultimo_evento: null,
    ultimo_evento_at: null,
    en_curso_desde: null,
    intentos_en_curso: 0,
    renewal_retry_count: 0,
    renewal_next_retry_at: null,
    updated_at: hace(SIN_RESOLVER_TRAS_MS),
  }
  const d = clasificarAtasco(senal, AHORA)
  assert.equal(d?.regla, "sin_resolver")
  assert.equal(d?.desdeMs, AHORA - SIN_RESOLVER_TRAS_MS)
})

check("antes de 30 min sin resolver (sin racha «en curso») todavía no avisa", () => {
  const senal = {
    primer_intento_at: hace(29 * MIN),
    ultimo_evento: "renewal_skipped_busy",
    ultimo_evento_at: hace(30_000),
    en_curso_desde: null,
    intentos_en_curso: 0,
    renewal_retry_count: 0,
    renewal_next_retry_at: null,
    updated_at: hace(29 * MIN),
  }
  assert.equal(clasificarAtasco(senal, AHORA), null)
})

check("un inicio de racha ilegible no provoca un falso «en curso»", () => {
  const senal = enCurso(40 * MIN, {
    en_curso_desde: "no-es-fecha",
    renewal_retry_count: 2,
    renewal_next_retry_at: iso(AHORA + 5 * MIN),
  })
  // La regla 1 cae por la fecha ilegible y la 2 no aplica (backoff sano).
  assert.equal(clasificarAtasco(senal, AHORA), null)
})

check("un inicio de episodio ilegible cae al último cambio de la orden", () => {
  const senal = {
    primer_intento_at: "no-es-fecha",
    ultimo_evento: "renewal_skipped_busy",
    ultimo_evento_at: hace(MIN),
    en_curso_desde: null,
    intentos_en_curso: 0,
    renewal_retry_count: 0,
    renewal_next_retry_at: null,
    updated_at: hace(35 * MIN),
  }
  const d = clasificarAtasco(senal, AHORA)
  assert.equal(d?.regla, "sin_resolver")
  assert.equal(d?.minutos, 35)
})

// ── Etiquetas y textos ──────────────────────────────────────────────────────

check("etiqueta del último evento", () => {
  assert.equal(etiquetaUltimoEvento("renewal_skipped_busy"), "otra renovación de la misma orden sigue en curso")
  assert.equal(etiquetaUltimoEvento("renewal_retry_scheduled"), "reintento agendado")
  assert.equal(etiquetaUltimoEvento("renewal_started"), "intento iniciado")
  assert.equal(etiquetaUltimoEvento(null), "sin intentos registrados")
  assert.equal(etiquetaUltimoEvento("renewal_nuevo"), "renewal_nuevo")
})

check("etiqueta de meses", () => {
  assert.equal(etiquetaMeses(1, 0), "+1 mes")
  assert.equal(etiquetaMeses(3, 0), "+3 meses")
  assert.equal(etiquetaMeses(3, 1), "+3 meses + 1 mes de regalo")
})

check("id corto", () => {
  assert.equal(idCorto("c4ef2ec1-26f1-4532-8e18-8b80a4e46dec"), "c4ef2ec1")
})

const baseTexto = {
  userName: "tv3cosa1805",
  months: 1,
  bonusMonths: 0,
  orderId: "c4ef2ec1-26f1-4532-8e18-8b80a4e46dec",
  otraOrderId: null,
}

check("aviso «en curso»: usuario, minutos, dónde resolver y orden", () => {
  const d = clasificarAtasco(enCurso(12 * MIN), AHORA)
  const texto = textoAvisoAtasco({
    ...baseTexto,
    diagnostico: d,
    intentosEnCurso: 24,
    ultimoEvento: "renewal_in_progress",
  })
  assert.equal(texto.title, "Renovación sin aplicar")
  assert.ok(texto.title.length <= 22, "el título cabe completo en la campana junto al badge")
  assert.match(texto.body, /tv3cosa1805 \(\+1 mes\): el pago quedó registrado, pero la renovación no se ha aplicado\./)
  assert.match(texto.body, /lleva 12 min reportando la compra «en curso»/)
  assert.match(texto.body, /Clientes → Renovaciones atascadas/)
  assert.match(texto.body, /Orden c4ef2ec1\./)
  assert.doesNotMatch(texto.body, /reembolso/)
})

const sinResolver = {
  primer_intento_at: hace(40 * MIN),
  ultimo_evento: "renewal_skipped_busy",
  ultimo_evento_at: hace(30_000),
  en_curso_desde: null,
  intentos_en_curso: 0,
  renewal_retry_count: 0,
  renewal_next_retry_at: null,
  updated_at: hace(40 * MIN),
}

check("aviso «sin resolver» cita el último resultado", () => {
  const d = clasificarAtasco(sinResolver, AHORA)
  const texto = textoAvisoAtasco({
    ...baseTexto,
    diagnostico: d,
    intentosEnCurso: 0,
    ultimoEvento: "renewal_skipped_busy",
  })
  assert.equal(d?.regla, "sin_resolver")
  assert.match(texto.body, /Lleva 40 min sin completarse \(último resultado: otra renovación de la misma orden sigue en curso\)\./)
})

check("con otra orden que ya renovó al cliente, el aviso sugiere reembolso", () => {
  const d = clasificarAtasco(enCurso(12 * MIN), AHORA)
  const texto = textoAvisoAtasco({
    ...baseTexto,
    diagnostico: d,
    intentosEnCurso: 24,
    ultimoEvento: "renewal_in_progress",
    otraOrderId: "b061a761-1810-4791-bfc1-433cf51c7231",
  })
  assert.match(texto.body, /Otra orden \(b061a761\) ya renovó a tv3cosa1805 después de este pago: si esta no se aplicó, corresponde reembolso\./)
})

check("diagnóstico corto para la sección del admin", () => {
  const enCurso12 = clasificarAtasco(enCurso(12 * MIN), AHORA)
  assert.equal(
    diagnosticoAtasco({ ...baseTexto, diagnostico: enCurso12, intentosEnCurso: 1, ultimoEvento: "renewal_in_progress" }),
    "El panel de FlujoTV lleva 12 min reportando la compra «en curso» (1 intento)."
  )
  const cuarenta = clasificarAtasco({ ...sinResolver, ultimo_evento: "renewal_started", ultimo_evento_at: hace(16 * MIN) }, AHORA)
  assert.equal(
    diagnosticoAtasco({ ...baseTexto, diagnostico: cuarenta, intentosEnCurso: 0, ultimoEvento: "renewal_started" }),
    "Lleva 40 min sin completarse. Último resultado: intento iniciado."
  )
})

console.log(`test-renewal-stuck: ${passed} casos OK`)
