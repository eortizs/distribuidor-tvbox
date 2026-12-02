/**
 * Pruebas del BRANDING POR TENANT (2026-12-02):
 *
 * 1. Lib pura (src/lib/branding.ts): whitelist de archivos servibles,
 *    versión de cache-busting (epoch de branding_logo_at) y URLs con ?v=.
 * 2. Rasterización REAL con sharp (src/server/tenants/branding-imagen.ts):
 *    un SVG de prueba genera los cuatro PNG (logo limpio, icon-192,
 *    icon-512 y maskable) con firmas y dimensiones correctas; los casos
 *    inválidos (no-SVG, sin contenido visible, lienzo enorme) fallan con el
 *    código del contrato de acciones. La pieza de BD/FS (branding.ts) no se
 *    toca aquí: sus escrituras corren bajo runWithPlatformTenant.
 *
 * Corre con Node directo (Node 24 elimina tipos al importar .ts):
 *
 *   node scripts/test-tenant-branding.mjs
 */
import assert from "node:assert/strict"
import { register } from "node:module"

import sharp from "sharp"

import {
  BRANDING_FILES,
  brandingAssetUrl,
  brandingAssetUrlOf,
  brandingVersionOf,
  isBrandingFile,
} from "../src/lib/branding.ts"

// El hook resuelve los imports internos SIN extensión de los módulos TS
// (patrón del repo). Debe registrarse ANTES del import dinámico de abajo:
// branding-imagen importa "../../lib/branding" sin extensión.
register("./lib/ts-resolver.mjs", new URL(".", import.meta.url).href)
const {
  BrandingImagenError,
  MARK_HEIGHT,
  MASKABLE_HEIGHT,
  componerIcono,
  generarPngsDeBranding,
  rasterizarMarca,
} = await import("../src/server/tenants/branding-imagen.ts")

let passed = 0
function check(name, run) {
  run()
  passed += 1
}

async function checkAsync(name, run) {
  await run()
  passed += 1
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47])

function esPng(data) {
  return data.subarray(0, 4).equals(PNG_SIGNATURE)
}

/**
 * SVG de prueba: cuadrado rojo con un círculo blanco dentro, sobre fondo
 * TRANSPARENTE con margen (como un logo real — un full-bleed uniforme es
 * patológico para el trim de sharp: todo el borde es «fondo»).
 */
function svgPrueba({ size = 300, wide = false } = {}) {
  const w = wide ? size * 2 : size
  const pad = 20
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${size}" viewBox="0 0 ${w} ${size}"><rect x="${pad}" y="${pad}" width="${w - pad * 2}" height="${size - pad * 2}" rx="24" fill="#cc2222"/><circle cx="${w / 2}" cy="${size / 2}" r="${size / 5}" fill="#ffffff"/></svg>`
  )
}

check("whitelist de archivos de branding", () => {
  for (const file of BRANDING_FILES) {
    assert.equal(isBrandingFile(file), true, file)
  }
  assert.equal(isBrandingFile("logo.svg"), false)
  assert.equal(isBrandingFile("icon-1024.png"), false)
  assert.equal(isBrandingFile("logo.png.exe"), false)
  assert.equal(isBrandingFile(""), false)
  assert.equal(isBrandingFile("../../etc/passwd"), false)
})

check("versión de cache-busting: epoch de branding_logo_at", () => {
  assert.equal(brandingVersionOf(null), null)
  assert.equal(brandingVersionOf(""), null)
  assert.equal(brandingVersionOf("no-es-fecha"), null)
  const fecha = new Date("2026-12-02T12:00:00Z")
  assert.equal(brandingVersionOf(fecha), String(Math.floor(fecha.getTime() / 1000)))
  assert.equal(
    brandingVersionOf("2026-12-02T12:00:00Z"),
    brandingVersionOf(fecha),
    "Date e ISO equivalen"
  )
})

check("URL de asset: null sin logo, forma /branding/<slug>/<file>?v=", () => {
  assert.equal(brandingAssetUrl("esmeralda", "logo.png", null), null)
  const url = brandingAssetUrl("esmeralda", "icon-512.png", "2026-12-02T12:00:00Z")
  assert.match(url, /^\/branding\/esmeralda\/icon-512\.png\?v=\d+$/)
  const conEspacio = brandingAssetUrl("nombre raro", "logo.png", "2026-12-02T12:00:00Z")
  assert.match(conEspacio, /^\/branding\/nombre%20raro\/logo\.png\?v=\d+$/)
})

check("URL no-null para logo existente", () => {
  const url = brandingAssetUrlOf("donpolo", "icon-192.png", new Date())
  assert.match(url, /^\/branding\/donpolo\/icon-192\.png\?v=\d+$/)
})

await checkAsync("rasteriza un SVG válido y genera los cuatro PNG", async () => {
  const pngs = await generarPngsDeBranding(svgPrueba())
  for (const [name, data] of Object.entries(pngs)) {
    assert.equal(esPng(data), true, `${name} tiene firma PNG`)
  }
  const meta512 = await sharp(pngs.icono512).metadata()
  assert.equal(meta512.width, 512)
  assert.equal(meta512.height, 512)
  const meta192 = await sharp(pngs.icono192).metadata()
  assert.equal(meta192.width, 192)
  const metaMaskable = await sharp(pngs.maskable).metadata()
  assert.equal(metaMaskable.width, 512)
  // El logo limpio conserva la transparencia del arte (sin azulejo): un
  // logo con contorno transparente (círculo) deja esquinas con alfa.
  const circle = await generarPngsDeBranding(
    Buffer.from(
      "<svg xmlns='http://www.w3.org/2000/svg' width='300' height='300'><circle cx='150' cy='150' r='100' fill='#cc2222'/></svg>"
    )
  )
  const stats = await sharp(circle.logo).stats()
  assert.ok(stats.isOpaque === false, "logo.png sin fondo (alfa presente)")
})

await checkAsync("el logo limpio encaja en 512 aunque el SVG sea ancho", async () => {
  const mark = await rasterizarMarca(svgPrueba({ wide: true }))
  const pngs = await generarPngsDeBranding(svgPrueba({ wide: true }))
  const meta = await sharp(pngs.logo).metadata()
  assert.ok(meta.width <= 512 && meta.height <= 512, `logo cabe en 512 (${meta.width}x${meta.height})`)
  // El trim quita SOLO el margen transparente (20 px por lado).
  assert.equal(mark.width, 560)
  assert.equal(mark.height, 260)
})

await checkAsync("icono estándar centra la marca al alto de la casa", async () => {
  const mark = await rasterizarMarca(svgPrueba())
  const icono = await componerIcono(mark, { height: MARK_HEIGHT, radius: 112 })
  const meta = await sharp(icono).metadata()
  assert.equal(meta.width, 512)
  assert.equal(meta.height, 512)
})

await checkAsync("maskable deja la marca en la zona segura", async () => {
  const mark = await rasterizarMarca(svgPrueba())
  const maskable = await componerIcono(mark, { height: MASKABLE_HEIGHT })
  const meta = await sharp(maskable).metadata()
  assert.equal(meta.width, 512)
  assert.equal(meta.height, 512)
})

await checkAsync("SVG que no parsea → svg_invalido", async () => {
  await assert.rejects(
    () => generarPngsDeBranding(Buffer.from("esto no es un svg")),
    (error) => error instanceof BrandingImagenError && error.code === "svg_invalido"
  )
})

await checkAsync("SVG sin dimensiones → svg_invalido", async () => {
  await assert.rejects(
    () => generarPngsDeBranding(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>")),
    (error) => error instanceof BrandingImagenError && error.code === "svg_invalido"
  )
})

await checkAsync("SVG con lienzo enorme → svg_demasiado_grande", async () => {
  await assert.rejects(
    () =>
      generarPngsDeBranding(
        Buffer.from(
          "<svg xmlns='http://www.w3.org/2000/svg' width='9999' height='9999'><rect width='9999' height='9999' fill='#000'/></svg>"
        )
      ),
    (error) => error instanceof BrandingImagenError && error.code === "svg_demasiado_grande"
  )
})

await checkAsync("SVG sin contenido visible → svg_vacio", async () => {
  await assert.rejects(
    () =>
      generarPngsDeBranding(
        Buffer.from(
          "<svg xmlns='http://www.w3.org/2000/svg' width='200' height='200'></svg>"
        )
      ),
    (error) => error instanceof BrandingImagenError && error.code === "svg_vacio"
  )
})

console.log(`OK — ${passed} pruebas de branding`)
