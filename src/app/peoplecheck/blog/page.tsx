import type { Metadata } from "next"

import { BlogHeader } from "@/components/peoplecheck/blog/blog-header"
import { BlogIndexView } from "@/components/peoplecheck/blog/blog-index-view"
import { SiteFooter } from "@/components/peoplecheck/site-footer"
import { obtenerResumenesBlog } from "@/data/blog-posts"
import { peoplecheckBaseUrl } from "@/lib/peoplecheck-site"

const TITLE = "Blog y Guías LFT — PeopleCheck"
const DESCRIPTION =
  "Guías prácticas de cumplimiento laboral (LFT), nómina y operación para PyMEs en México: registros de asistencia que protegen tu negocio ante demandas e inspecciones de la STPS."

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  metadataBase: new URL(peoplecheckBaseUrl()),
  alternates: { canonical: "/blog" },
  icons: { icon: "/peoplecheck-icon.svg" },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: "/blog",
    siteName: "PeopleCheck",
    locale: "es_MX",
    type: "website",
    images: [
      {
        url: "/peoplecheck-og.png",
        width: 1200,
        height: 630,
        alt: "Blog y Guías LFT — PeopleCheck",
      },
    ],
  },
  twitter: { card: "summary_large_image" },
}

export default function BlogIndexPage() {
  return (
    <>
      <BlogHeader />
      <main className="pb-16">
        <section className="mx-auto w-full max-w-6xl px-4 pt-10 sm:px-6 sm:pt-14 lg:px-10">
          <p className="text-sm font-bold uppercase tracking-wide text-[#0C77AC]">
            PeopleCheck
          </p>
          <h1 className="mt-2 text-3xl font-extrabold leading-tight tracking-tight text-balance text-[#13222C] sm:text-5xl">
            Blog y Guías LFT
          </h1>
          <p className="mt-3 max-w-2xl text-base leading-relaxed text-slate-600 sm:text-lg">
            {DESCRIPTION}
          </p>
        </section>
        <BlogIndexView posts={obtenerResumenesBlog()} />
      </main>
      <SiteFooter />
    </>
  )
}
