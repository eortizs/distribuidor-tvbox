import Link from "next/link"
import { ArrowRightIcon } from "lucide-react"

import { TarjetaPost } from "@/components/peoplecheck/blog/tarjeta-post"
import { CONTENEDOR, H2, LEAD, SECCION } from "@/components/peoplecheck/theme"
import type { BlogPostResumen } from "@/data/blog-posts"

export function HomeEscena8Blog({ posts }: { posts: BlogPostResumen[] }) {
  return (
    <section data-escena-8 className={`${SECCION} scroll-mt-14 bg-white sm:scroll-mt-16`}>
      <div className={`${CONTENEDOR} flex flex-col gap-8`}>
        <div data-copy className="flex flex-col gap-3">
          <p className="text-sm font-bold uppercase tracking-wide text-[#0C77AC]">
            Respaldo legal
          </p>
          <h2 className={H2}>Antes de decidir, lee a los expertos.</h2>
          <p className={`max-w-2xl ${LEAD} text-slate-600`}>
            Guías con perspectiva de abogados y contadores: qué exige la LFT,
            qué revisa la STPS y qué te protege de verdad en un juicio.
          </p>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {posts.map((post) => (
            <div key={post.slug} data-post className="min-w-0">
              <TarjetaPost post={post} tituloTag="h3" />
            </div>
          ))}
        </div>
        <div data-blog-link className="flex justify-center">
          <Link
            href="/blog"
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full border border-slate-300 bg-white px-5 text-sm font-semibold text-[#13222C] transition-colors hover:border-[#4DB8E6] hover:text-[#0C77AC]"
          >
            Ver todo el blog
            <ArrowRightIcon aria-hidden="true" className="size-4 shrink-0" />
          </Link>
        </div>
      </div>
    </section>
  )
}
