#!/usr/bin/env node
/**
 * Pruebas del LECTOR DE QR POR WHATSAPP:
 *  - dominio puro (`src/lib/lector-qr.ts`): contrato del generador, textos,
 *    nombre/teléfono visibles, petición cerrada de QR y plan de intentos;
 *  - decodificación real (`src/server/generador-qr/leer-qr.ts`): QR generado
 *    con `qrcode` → PNG/JPEG → round-trip, rotaciones, escala, JPEG de baja
 *    calidad, imagen sin QR y QR con contenido ajeno (URL/JSON).
 *
 * Corre con Node directo (Node 24 elimina tipos al importar .ts):
 *
 *   node scripts/test-lector-qr.mjs
 */
import assert from "node:assert/strict"

import QRCode from "qrcode"
import sharp from "sharp"

import {
  MAX_INTENTOS_QR,
  QR_LECTURAS_MAX_POR_TENANT,
  TEXTO_QR_NO_LEIDO,
  esCadenaDelGenerador,
  nombreVisible,
  pareceSolicitudDeQr,
  planDeIntentos,
  telefonoVisible,
  textoLecturaQr,
} from "../src/lib/lector-qr.ts"
import { generarCadenaQr } from "../src/lib/generador-qr.ts"
import { leerQrDeImagen } from "../src/server/generador-qr/leer-qr.ts"

let passed = 0
async function check(name, run) {
  await run()
  passed += 1
  console.log(`ok ${passed} - ${name}`)
}

const CODIGO = "aB3dE5fG"

async function qrPng(texto = CODIGO, width = 240) {
  return QRCode.toBuffer(texto, {
    type: "png",
    width,
    margin: 4,
    errorCorrectionLevel: "M",
  })
}

/* ------------------------------ dominio puro ------------------------------ */

await check("contrato: acepta cadenas del generador", () => {
  assert.equal(esCadenaDelGenerador(CODIGO), true)
  assert.equal(esCadenaDelGenerador("AaAAAAAA"), true)
  assert.equal(esCadenaDelGenerador("z9Z9z9Z9"), true)
  for (let i = 0; i < 500; i++) {
    assert.equal(esCadenaDelGenerador(generarCadenaQr()), true)
  }
})

await check("contrato: rechaza lo que no es del generador", () => {
  const invalidos = [
    "abcdefgh", // sin mayúscula
    "ABCDEFGH", // sin minúscula
    "12345678", // sin letras
    "abc1234", // 7 caracteres
    "abcdefghi", // 9 caracteres
    "abcd efgh", // espacio
    "abcéefgh", // no ASCII
    "aB3dE5f!", // signo fuera del alfabeto
    "aB3dE5fG\n", // salto de línea
    "",
    "aB3dE5fG ",
    "https://ejemplo.com",
    '{"codigo":"aB3dE5fG"}',
  ]
  for (const cadena of invalidos) {
    assert.equal(esCadenaDelGenerador(cadena), false, JSON.stringify(cadena))
  }
})

await check("telefonoVisible: + y dígitos canónicos", () => {
  assert.equal(telefonoVisible("525540049353"), "+525540049353")
  assert.equal(telefonoVisible("+52 55 4004 9353"), "+525540049353")
  assert.equal(telefonoVisible("5215540049353"), "+5215540049353")
})

await check("nombreVisible: pushName → perfil → Sin nombre", () => {
  assert.equal(
    nombreVisible({ pushName: "Juan Pérez", nombrePerfil: "Perfil" }),
    "Juan Pérez"
  )
  assert.equal(
    nombreVisible({ pushName: "  Ana  ", nombrePerfil: "Perfil" }),
    "Ana"
  )
  assert.equal(
    nombreVisible({ pushName: "   ", nombrePerfil: "  Perfil Real " }),
    "Perfil Real"
  )
  assert.equal(nombreVisible({ pushName: null, nombrePerfil: "" }), "Sin nombre")
  assert.equal(nombreVisible({}), "Sin nombre")
})

await check("textoLecturaQr: línea exacta acordada", () => {
  assert.equal(
    textoLecturaQr({
      nombre: "Juan Pérez",
      telefono: "525540049353",
      codigo: CODIGO,
    }),
    "Juan Pérez con número: +525540049353, el código registrado es aB3dE5fG"
  )
  assert.equal(
    textoLecturaQr({
      nombre: "Sin nombre",
      telefono: "525540049353",
      codigo: "AaAAAAAA",
    }),
    "Sin nombre con número: +525540049353, el código registrado es AaAAAAAA"
  )
})

await check("pareceSolicitudDeQr: frases cerradas sí, oraciones libres no", () => {
  const si = [
    "qr",
    "QR",
    "código qr",
    "codigo QR.",
    "¡Lee este QR!",
    "lee el qr",
    "lee este qr",
    "leeme este qr",
    "escanea este qr",
    "Escanea el QR",
    "scan qr",
    "  código   qr  ",
  ]
  for (const texto of si) {
    assert.equal(pareceSolicitudDeQr(texto), true, JSON.stringify(texto))
  }
  const no = [
    "",
    "hola",
    "no entiendo ese qr",
    "esta foto es un qr",
    "lee este qr por favor",
    "quiero que leas el código qr",
    "mi qr de banco",
    "qr code",
    "cancela",
  ]
  for (const texto of no) {
    assert.equal(pareceSolicitudDeQr(texto), false, JSON.stringify(texto))
  }
})

await check("TEXTO_QR_NO_LEIDO: guía clara no vacía", () => {
  assert.ok(TEXTO_QR_NO_LEIDO.startsWith("No pude leer el código QR"))
  assert.ok(TEXTO_QR_NO_LEIDO.length > 30)
})

await check("planDeIntentos: acotado, con rotaciones, escalas y recortes", () => {
  const plan = planDeIntentos()
  assert.ok(plan.length > 0 && plan.length <= MAX_INTENTOS_QR)
  assert.ok(MAX_INTENTOS_QR <= 16)
  const rotaciones = new Set(plan.map((i) => i.rotacion))
  assert.deepEqual([...rotaciones].sort((a, b) => a - b), [0, 90, 180, 270])
  assert.ok(plan.some((i) => i.escala === 2 && i.escalaSoloSiChica))
  assert.ok(plan.some((i) => i.gris && i.normalizar))
  assert.ok(
    plan.some(
      (i) =>
        typeof i.reduccion === "number" &&
        i.reduccion > 0 &&
        i.reduccion < 1 &&
        i.desenfoque === 1
    )
  )
  assert.ok(plan.some((i) => i.recorte === "centro"))
  for (const recorte of ["sup-izq", "sup-der", "inf-izq", "inf-der"]) {
    assert.ok(plan.some((i) => i.recorte === recorte), recorte)
  }
  // Copia nueva: mutar la lista devuelta no contamina la siguiente llamada.
  plan[0].rotacion = 270
  assert.equal(planDeIntentos()[0].rotacion, 0)
  assert.ok(QR_LECTURAS_MAX_POR_TENANT >= 1000)
})

/* ---------------------------- decodificación real --------------------------- */

await check("decodifica un QR PNG del generador", async () => {
  const png = await qrPng()
  assert.equal(await leerQrDeImagen(png, "image/png"), CODIGO)
})

await check("decodifica un QR JPEG (calidad baja incluida)", async () => {
  const png = await qrPng()
  const jpeg = await sharp(png).jpeg({ quality: 90 }).toBuffer()
  assert.equal(await leerQrDeImagen(jpeg, "image/jpeg"), CODIGO)
  const baja = await sharp(png).jpeg({ quality: 30 }).toBuffer()
  assert.equal(await leerQrDeImagen(baja, "image/jpeg"), CODIGO)
})

await check("decodifica QR rotado 90/180/270 (foto girada)", async () => {
  const png = await qrPng()
  for (const angle of [90, 180, 270]) {
    const rotado = await sharp(png).rotate(angle).png().toBuffer()
    assert.equal(
      await leerQrDeImagen(rotado, "image/png"),
      CODIGO,
      `rotación ${angle}`
    )
  }
})

await check("decodifica QR pequeño (entra el intento de escala ×2)", async () => {
  const chico = await qrPng(CODIGO, 56)
  assert.equal(await leerQrDeImagen(chico, "image/png"), CODIGO)
})

await check("decodifica QR pequeño dentro de una foto grande", async () => {
  const qr = await sharp(await qrPng(CODIGO, 140))
    .png()
    .toBuffer()
  const foto = await sharp({
    create: {
      width: 1600,
      height: 1200,
      channels: 3,
      background: "#ffffff",
    },
  })
    .composite([{ input: qr, left: 30, top: 30 }])
    .png()
    .toBuffer()
  assert.equal(await leerQrDeImagen(foto, "image/png"), CODIGO)
})

await check("decodifica foto de pantalla con rejilla/moiré y JPEG", async () => {
  // Foto tomada con cámara a un monitor: QR + texto + rejilla fina de
  // píxeles (moiré), ligero desenfoque, inclinación y JPEG de calidad media.
  const qr = await qrPng(CODIGO, 360)
  const fondo = await sharp({
    create: {
      width: 720,
      height: 1280,
      channels: 3,
      background: "#e8e6e2",
    },
  })
    .composite([{ input: qr, left: 180, top: 260 }])
    .png()
    .toBuffer()
  const rejilla = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="1280">
      <defs>
        <pattern id="p" width="2" height="2" patternUnits="userSpaceOnUse">
          <rect x="0" y="0" width="1" height="2" fill="#000" fill-opacity="0.22"/>
          <rect x="0" y="0" width="2" height="1" fill="#000" fill-opacity="0.17"/>
        </pattern>
      </defs>
      <rect width="720" height="1280" fill="url(#p)"/>
      <text x="360" y="720" font-family="monospace" font-size="36" fill="#111" text-anchor="middle">${CODIGO}</text>
    </svg>`
  )
  const foto = await sharp(fondo)
    .composite([{ input: rejilla }])
    .blur(0.8)
    .rotate(1.5, { background: "#e8e6e2" })
    .jpeg({ quality: 60 })
    .toBuffer()
  assert.equal(await leerQrDeImagen(foto, "image/jpeg"), CODIGO)
})

await check("imagen sin QR devuelve null", async () => {
  const blanca = await sharp({
    create: {
      width: 300,
      height: 300,
      channels: 3,
      background: "#ffffff",
    },
  })
    .png()
    .toBuffer()
  assert.equal(await leerQrDeImagen(blanca, "image/png"), null)
})

await check("QR ajeno (URL/JSON) decodifica pero el contrato lo rechaza", async () => {
  const url = await qrPng("https://ejemplo.com/pago/123")
  const contenidoUrl = await leerQrDeImagen(url, "image/png")
  assert.equal(contenidoUrl, "https://ejemplo.com/pago/123")
  assert.equal(esCadenaDelGenerador(contenidoUrl), false)

  const json = await qrPng('{"cuenta":"1234567890","monto":250}')
  const contenidoJson = await leerQrDeImagen(json, "image/png")
  assert.equal(contenidoJson, '{"cuenta":"1234567890","monto":250}')
  assert.equal(esCadenaDelGenerador(contenidoJson), false)

  const soloMayus = await qrPng("ABCDEFGH")
  const contenidoMayus = await leerQrDeImagen(soloMayus, "image/png")
  assert.equal(contenidoMayus, "ABCDEFGH")
  assert.equal(esCadenaDelGenerador(contenidoMayus), false)
})

await check("solo image/*: un PDF o bytes vacíos devuelven null", async () => {
  const png = await qrPng()
  assert.equal(await leerQrDeImagen(png, "application/pdf"), null)
  assert.equal(await leerQrDeImagen(new Uint8Array(0), "image/png"), null)
  assert.equal(await leerQrDeImagen(new Uint8Array([1, 2, 3]), "image/png"), null)
})

console.log(`\n${passed} pruebas OK`)
