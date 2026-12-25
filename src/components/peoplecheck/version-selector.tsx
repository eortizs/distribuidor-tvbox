import Link from "next/link"

const PILL = (activo: boolean) =>
  activo
    ? "flex h-11 items-center rounded-full bg-[#4DB8E6] px-3 text-xs font-bold text-[#13222C] md:px-3.5 md:text-sm"
    : "flex h-11 items-center rounded-full px-3 text-xs font-semibold text-[#13222C]/70 transition-colors hover:text-[#13222C] md:px-3.5 md:text-sm"

/**
 * Píldora Lite | Pro, fija en la parte superior derecha del header en todas
 * las vistas: el usuario puede cambiar de versión en cualquier momento.
 * Altura 44 px en ambos pills (zona táctil mínima). La experiencia Lite vive
 * en /lite (la portada / es el bifurcador entre rutas).
 */
export function VersionSelector({ variante }: { variante: "lite" | "pro" }) {
  return (
    <nav
      aria-label="Versiones"
      className="inline-flex shrink-0 items-center rounded-full bg-slate-100 p-0.5"
    >
      <Link
        href="/lite"
        aria-current={variante === "lite" ? "page" : undefined}
        className={PILL(variante === "lite")}
      >
        Lite
      </Link>
      <Link
        href="/pro"
        aria-current={variante === "pro" ? "page" : undefined}
        className={PILL(variante === "pro")}
      >
        Pro
      </Link>
    </nav>
  )
}
