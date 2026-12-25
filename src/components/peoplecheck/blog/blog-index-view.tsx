"use client"

import { useState } from "react"
import Link from "next/link"
import { ArrowRightIcon, ClockIcon } from "lucide-react"

import {
  BLOG_CATEGORIAS,
  fechaBlogLarga,
  type BlogCategoria,
  type BlogPostResumen,
} from "@/data/blog-posts"

type Filtro = BlogCategoria | "Todos"

const FILTROS: Filtro[] = ["Todos", ...BLOG_CATEGORIAS]

/** Índice del blog con filtro por categoría (chips táctiles de 44 px, flex-wrap: cero overflow-x). */
export function BlogIndexView({ posts }: { posts: BlogPostResumen[] }) {
  const [filtro, setFiltro] = useState<Filtro>("Todos")
  const visibles =
    filtro === "Todos" ? posts : posts.filter((post) => post.categoria === filtro)

  return (
    <div className="mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-10">
      <div
        role="group"
        aria-label="Filtrar guías por categoría"
        className="flex flex-wrap gap-2 pt-8"
      >
        {FILTROS.map((f) => (
          <button
            key={f}
            type="button"
            aria-pressed={filtro === f}
            onClick={() => setFiltro(f)}
            className={`inline-flex min-h-[44px] items-center rounded-full border px-4 text-sm font-semibold transition-colors ${
              filtro === f
                ? "border-[#13222C] bg-[#13222C] text-white"
                : "border-slate-300 bg-white text-[#13222C] hover:border-[#4DB8E6]"
            }`}
          >
            {f}
          </button>
        ))}
      </div>

      {visibles.length === 0 ? (
        <p className="py-16 text-center text-base text-slate-500">
          Aún no hay guías en esta categoría. Muy pronto habrá más contenido.
        </p>
      ) : (
        <ul className="grid grid-cols-1 gap-4 py-8 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3">
          {visibles.map((post) => (
            <li key={post.slug} className="min-w-0">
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
                <h2 className="text-lg font-extrabold leading-snug tracking-tight text-balance text-[#13222C]">
                  {post.titulo}
                </h2>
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
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
