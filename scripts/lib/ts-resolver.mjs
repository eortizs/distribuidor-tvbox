/**
 * Resolver de módulos para las pruebas Node-directo (patrón del repo:
 * `node scripts/test-*.mjs` con Node 24 eliminando tipos al importar .ts).
 * Node resuelve el import raíz con extensión `.ts`, pero NO los imports
 * INTERNOS sin extensión de los propios módulos TS (`./chrome-print`) NI el
 * alias de rutas del proyecto (`@/lib/postit`). Este hook reintenta el
 * specifier con `.ts` cuando el módulo relativo no existe tal cual y mapea
 * el alias `@/` al `src/` del proyecto; todo lo demás pasa intacto por el
 * resolver normal.
 */
import { pathToFileURL } from "node:url"
import path from "node:path"
import { fileURLToPath } from "node:url"

// Raíz del proyecto anclada a ESTE archivo (scripts/lib/../../): el alias
// funciona igual sin importar el cwd del proceso que registra el hook.
const RAIZ_SRC = pathToFileURL(
  path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "src") + path.sep
).href

export async function resolve(specifier, context, nextResolve) {
  // Alias `@/…` → src/… (mismo significado que en tsconfig).
  if (specifier.startsWith("@/")) {
    const destino = new URL(specifier.slice(2), RAIZ_SRC)
    try {
      return await nextResolve(destino.href, context)
    } catch (error) {
      if (error?.code === "ERR_MODULE_NOT_FOUND") {
        return nextResolve(`${destino.href}.ts`, context)
      }
      throw error
    }
  }
  try {
    return await nextResolve(specifier, context)
  } catch (error) {
    const relativo =
      specifier.startsWith("./") || specifier.startsWith("../")
    if (error?.code === "ERR_MODULE_NOT_FOUND" && relativo && !specifier.endsWith(".ts")) {
      return nextResolve(`${specifier}.ts`, context)
    }
    throw error
  }
}
