#!/usr/bin/env node
/**
 * Pruebas puras del ENLACE PÚBLICO del QR de vinculación de WhatsApp
 * (2026-12-02): forma de la ruta y del token, el registro en memoria (un
 * enlace vivo por tenant, vigencia, sellado, tope duro) y la guardia de
 * identidad de la cuenta que se vincula.
 * Corre con Node directo:
 *
 *   node scripts/test-whatsapp-pairing-link.mjs
 */
import assert from "node:assert/strict"

import {
  PAIRING_LINK_PATH_PREFIX,
  PAIRING_LINK_TTL_MS,
  formatWhatsAppDisplay,
  isPairingLinkToken,
  pairingLinkMinutesLeft,
  pairingLinkPath,
  parsePairingLinkPath,
} from "../src/lib/whatsapp-pairing-link.ts"
import {
  createPairingLink,
  findPairingLink,
  sealPairingLinks,
} from "../src/server/whatsapp/pairing-link.ts"
import { ownAccountMismatch } from "../src/server/whatsapp/tenant-routing.ts"

let passed = 0
function check(name, run) {
  run()
  passed += 1
}

const T0 = 1_762_072_800_000 // 2025-11-02T12:00:00Z (fijo: vigencias deterministas)
const A = "11111111-1111-4111-8111-111111111111"
const B = "22222222-2222-4222-8222-222222222222"

// Forma del enlace: 43 chars base64url (32 bytes); cualquier otra cosa, null.
check("la ruta pública solo acepta un token de forma exacta", () => {
  const token = "A".repeat(43)
  assert.equal(parsePairingLinkPath(`${PAIRING_LINK_PATH_PREFIX}${token}`), token)
  assert.equal(isPairingLinkToken(token), true)
  assert.equal(isPairingLinkToken(`${token}-`), false)
  assert.equal(isPairingLinkToken("A".repeat(42)), false)
  assert.equal(isPairingLinkToken("A".repeat(44)), false)
  assert.equal(parsePairingLinkPath(`${PAIRING_LINK_PATH_PREFIX}%`), null)
  assert.equal(parsePairingLinkPath(`${PAIRING_LINK_PATH_PREFIX}${token}/extra`), null)
  assert.equal(parsePairingLinkPath(PAIRING_LINK_PATH_PREFIX), null)
  assert.equal(parsePairingLinkPath("/modulos/whatsapp"), null)
  assert.equal(parsePairingLinkPath("/"), null)
})

check("pairingLinkPath reconstruye la ruta que parsePairingLinkPath lee", () => {
  const token = "abCD0123_-".repeat(4) + "abc"
  assert.equal(isPairingLinkToken(token), true)
  assert.equal(parsePairingLinkPath(pairingLinkPath(token)), token)
})

check("formato del número para la pantalla", () => {
  assert.equal(formatWhatsAppDisplay("525511122233"), "+52 55 1112 2233")
  assert.equal(formatWhatsAppDisplay("12345"), "+12345")
})

check("minutos de vigencia: techo y mínimo 1", () => {
  assert.equal(pairingLinkMinutesLeft(T0 + PAIRING_LINK_TTL_MS, T0), 10)
  assert.equal(pairingLinkMinutesLeft(T0 + 9 * 60_000 + 1, T0), 10)
  assert.equal(pairingLinkMinutesLeft(T0 + 30_000, T0), 1)
  assert.equal(pairingLinkMinutesLeft(T0 - 1, T0), 1)
})

// Registro en memoria (mapa aislado por prueba).
check("emitir un enlace: token de 43 chars, 10 minutos, sin sellar", () => {
  const store = new Map()
  const link = createPairingLink(A, { now: T0, store })
  assert.equal(isPairingLinkToken(link.token), true)
  assert.equal(link.tenantId, A)
  assert.equal(link.expiresAt - link.createdAt, PAIRING_LINK_TTL_MS)
  assert.equal(link.outcome, null)
  assert.equal(findPairingLink(link.token, { now: T0 + 1, store }), link)
})

check("un enlace vencido ya no resuelve (y se purga)", () => {
  const store = new Map()
  const link = createPairingLink(A, { now: T0, store })
  assert.equal(findPairingLink(link.token, { now: link.expiresAt, store }), null)
  assert.equal(store.has(link.token), false)
})

check("token desconocido o de otro tenant jamás resuelve", () => {
  const store = new Map()
  createPairingLink(A, { now: T0, store })
  assert.equal(findPairingLink("z".repeat(43), { now: T0 + 1, store }), null)
  assert.equal(findPairingLink("corto", { now: T0 + 1, store }), null)
})

check("un enlace VIVO por tenant: emitir otro invalida el anterior", () => {
  const store = new Map()
  const first = createPairingLink(A, { now: T0, store })
  const second = createPairingLink(A, { now: T0 + 1_000, store })
  assert.notEqual(first.token, second.token)
  assert.equal(findPairingLink(first.token, { now: T0 + 2_000, store }), null)
  assert.equal(findPairingLink(second.token, { now: T0 + 2_000, store }), second)
  assert.equal(store.size, 1)
})

check("dos tenants conservan cada uno su enlace", () => {
  const store = new Map()
  const a = createPairingLink(A, { now: T0, store })
  const b = createPairingLink(B, { now: T0 + 1_000, store })
  assert.equal(findPairingLink(a.token, { now: T0 + 2_000, store }), a)
  assert.equal(findPairingLink(b.token, { now: T0 + 2_000, store }), b)
})

check("sellar solo marca los enlaces del MISMO tenant", () => {
  const store = new Map()
  const a = createPairingLink(A, { now: T0, store })
  const b = createPairingLink(B, { now: T0, store })
  sealPairingLinks(A, "linked", { now: T0 + 1_000, store })
  assert.equal(a.outcome, "linked")
  assert.equal(b.outcome, null)
  sealPairingLinks(B, "revoked", { now: T0 + 1_000, store })
  assert.equal(b.outcome, "revoked")
  assert.equal(a.outcome, "linked")
})

check("un enlace sellado sigue resolviendo hasta vencer (la página muestra el cierre)", () => {
  const store = new Map()
  const a = createPairingLink(A, { now: T0, store })
  sealPairingLinks(A, "linked", { now: T0 + 1_000, store })
  assert.equal(findPairingLink(a.token, { now: T0 + 2_000, store })?.outcome, "linked")
  assert.equal(findPairingLink(a.token, { now: a.expiresAt, store }), null)
})

check("emitir purga los enlaces vencidos de otros tenants", () => {
  const store = new Map()
  const viejo = createPairingLink(B, { now: T0 - PAIRING_LINK_TTL_MS - 1, store })
  createPairingLink(A, { now: T0, store })
  assert.equal(store.has(viejo.token), false)
  assert.equal(store.size, 1)
})

check("tope duro del registro: nunca crece por encima del máximo", () => {
  const store = new Map()
  for (let i = 0; i < 505; i += 1) {
    createPairingLink(`tenant-${i}`, { now: T0, store })
  }
  assert.equal(store.size, 500)
  // Los más viejos salieron primero; el último emitido sigue.
  assert.equal([...store.values()].at(-1)?.tenantId, "tenant-504")
  assert.equal([...store.values()].some((link) => link.tenantId === "tenant-0"), false)
})

check("el token no se repite entre enlaces", () => {
  const store = new Map()
  const tokens = new Set()
  for (let i = 0; i < 200; i += 1) {
    tokens.add(createPairingLink(`tenant-${i}`, { now: T0, store }).token)
  }
  assert.equal(tokens.size, 200)
})

// Guardia de identidad: en un negocio la cuenta vinculada debe ser el número declarado.
check("guardia de identidad: solo negocios y solo con cuenta distinta", () => {
  assert.equal(
    ownAccountMismatch({ kind: "business", declared: "525511122233", linked: "525599998888" }),
    true
  )
  assert.equal(
    ownAccountMismatch({ kind: "business", declared: "525511122233", linked: "525511122233" }),
    false
  )
  // Cuenta ilegible (JID LID sin mapa): no hay señal certera, no actúa.
  assert.equal(
    ownAccountMismatch({ kind: "business", declared: "525511122233", linked: null }),
    false
  )
  assert.equal(
    ownAccountMismatch({ kind: "business", declared: null, linked: "525599998888" }),
    false
  )
  // El legado conserva su comportamiento.
  assert.equal(
    ownAccountMismatch({ kind: "legacy", declared: "525540049353", linked: "525599998888" }),
    false
  )
})

if (process.exitCode) {
  console.error(`\n${passed} pruebas OK, con fallos`)
  process.exit(1)
}
console.log(`${passed} pruebas OK`)
