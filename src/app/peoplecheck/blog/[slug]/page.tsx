import type { Metadata } from "next"
import { notFound } from "next/navigation"

import { ArticuloVista } from "@/components/peoplecheck/blog/articulo-vista"
import { BlogHeader } from "@/components/peoplecheck/blog/blog-header"
import { ReadingProgress } from "@/components/peoplecheck/blog/reading-progress"
import { SiteFooter } from "@/components/peoplecheck/site-footer"
import { BLOG_POSTS, obtenerBlogPost } from "@/data/blog-posts"
import { peoplecheckBaseUrl, salesWaUrl } from "@/lib/peoplecheck-site"

interface Props {
  params: Promise<{ slug: string }>
}

export function generateStaticParams() {
  return BLOG_POSTS.map((post) => ({ slug: post.slug }))
}

// Nota: `dynamicParams` NO es compatible con `cacheComponents`; los slugs
// desconocidos los corta el PROXY con 404 neutro real (compara contra
// BLOG_POSTS) y el `notFound()` de abajo es defensa en profundidad.

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params
  const post = obtenerBlogPost(slug)
  if (!post) return {}
  const url = `/blog/${post.slug}`
  // El título/description de SERP usan los campos SEO (≤60 / 145–155 chars);
  // el OG comparte el título publicado (lo que se ve al compartir en redes).
  const tituloSeo = post.seoTitulo ?? post.titulo
  const descripcionSeo = post.seoDescripcion ?? post.subtitulo
  return {
    title: tituloSeo,
    description: descripcionSeo,
    metadataBase: new URL(peoplecheckBaseUrl()),
    alternates: { canonical: url },
    icons: { icon: "/peoplecheck-icon.svg" },
    openGraph: {
      title: post.titulo,
      description: post.subtitulo,
      url,
      siteName: "PeopleCheck",
      locale: "es_MX",
      type: "article",
      publishedTime: post.fechaIso,
      authors: [post.autor],
      images: [
        {
          url: "/peoplecheck-og.png",
          width: 1200,
          height: 630,
          alt: post.titulo,
        },
      ],
    },
    twitter: { card: "summary_large_image" },
  }
}

export default async function ArticuloPage({ params }: Props) {
  const { slug } = await params
  const post = obtenerBlogPost(slug)
  if (!post) notFound()
  // El href se hornea en el prerender (la env no existe en el bundle cliente).
  return (
    <>
      <ReadingProgress />
      <BlogHeader />
      <main className="pb-4">
        <ArticuloVista post={post} waUrl={salesWaUrl("lite")} />
      </main>
      <SiteFooter />
    </>
  )
}
