"use client"

import { useState } from "react"

import { TarjetaPost } from "@/components/peoplecheck/blog/tarjeta-post"
import {
  BLOG_CATEGORIAS,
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
              <TarjetaPost post={post} />
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
