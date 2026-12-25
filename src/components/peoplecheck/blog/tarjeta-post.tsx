import Link from "next/link"
import { ArrowRightIcon, ClockIcon } from "lucide-react"

import { fechaBlogLarga, type BlogPostResumen } from "@/data/blog-posts"

/**
 * Tarjeta de artículo del blog, compartida por el índice (/blog) y la vista
 * previa de la portada. Sin estado: server-compatible y usable desde componentes
 * cliente. El título admite h2 (índice) o h3 (secciones con H2 propio).
 */
export function TarjetaPost({
  post,
  tituloTag: TituloTag = "h2",
}: {
  post: BlogPostResumen
  tituloTag?: "h2" | "h3"
}) {
  return (
    <Link
      href={`/blog/${post.slug}`}
      className="group flex h-full min-h-[44px] flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-5 transition-colors hover:border-[#4DB8E6]"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center rounded-full bg-[#4DB8E6]/15 px-2.5 py-1 text-xs font-bold text-[#0C77AC]">
          {post.categoria}
        </span>
        <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500">
          <ClockIcon className="size-3.5 shrink-0" aria-hidden="true" />
          {post.tiempoLectura}
        </span>
      </div>
      <TituloTag className="text-lg font-extrabold leading-snug tracking-tight text-balance text-[#13222C]">
        {post.titulo}
      </TituloTag>
      <p className="line-clamp-3 text-sm leading-relaxed text-slate-600">
        {post.subtitulo}
      </p>
      <div className="mt-auto flex items-center justify-between gap-2 pt-2">
        <span className="text-xs font-medium text-slate-500">
          {fechaBlogLarga(post.fechaIso)}
        </span>
        <span className="inline-flex items-center gap-1 text-sm font-bold text-[#0C77AC] group-hover:underline">
          Leer guía
          <ArrowRightIcon className="size-4 shrink-0" aria-hidden="true" />
        </span>
      </div>
    </Link>
  )
}
