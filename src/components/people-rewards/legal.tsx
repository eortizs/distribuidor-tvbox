import Link from "next/link"
import { ArrowLeftIcon } from "lucide-react"

/**
 * Contenedor de las páginas legales de People Rewards (people-rewards.com y
 * recompensas.club/privacidad): mismo estilo del sitio (colores explícitos de
 * marca, sin tokens del panel), lectura larga y prerender estático. El
 * contenido es el texto DEL DUEÑO adaptado de assets/legaales.md — el copy
 * legal no se reescribe.
 */
export function LegalShellPeopleRewards({
  title,
  updated,
  children,
}: {
  title: string
  updated: string
  children: React.ReactNode
}) {
  return (
    <div className="flex min-h-svh flex-col bg-white text-[#4B4B4B]">
      <header className="sticky top-0 z-30 border-b border-[#E9F1F6] bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 w-full max-w-3xl items-center justify-between gap-3 px-5 sm:px-6">
          <Link
            href="/"
            aria-label="People Rewards, inicio"
            className="flex min-h-11 shrink-0 items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#14618F]"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/people-rewards-logo.svg"
              alt="People Rewards"
              className="h-9 w-auto"
            />
          </Link>
          <Link
            href="/"
            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full bg-[#F3F8FC] px-4 text-sm font-semibold text-[#14618F] ring-1 ring-[#E3EEF5] transition-colors duration-150 hover:bg-[#E9F5FC] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#14618F]"
          >
            <ArrowLeftIcon aria-hidden="true" className="size-4" />
            Volver al inicio
          </Link>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl flex-1 px-5 py-10 sm:px-6 sm:py-14">
        <h1 className="text-[1.75rem] leading-[1.15] font-extrabold tracking-[-0.025em] text-pretty text-[#16242E] sm:text-4xl sm:leading-[1.1]">
          {title}
        </h1>
        <p className="mt-2 text-sm font-medium text-[#5A6B75]">{updated}</p>
        <div className="mt-8 flex flex-col gap-6">{children}</div>
      </main>

      <footer className="border-t border-[#E9F1F6] bg-white py-6">
        <p className="mx-auto max-w-3xl px-5 text-xs leading-relaxed text-[#5A6B75] sm:px-6">
          People Rewards · con tecnología de SPEILink. No estamos afiliados ni
          patrocinados por WhatsApp, Meta ni Mercado Pago.
        </p>
      </footer>
    </div>
  )
}

export function SeccionLegal({ title }: { title: string }) {
  return (
    <h2 className="text-lg leading-snug font-bold text-[#16242E] sm:text-xl">{title}</h2>
  )
}

export function ParrafoLegal({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-[15px] leading-relaxed text-pretty text-[#4B4B4B] sm:text-base">
      {children}
    </p>
  )
}

export function ListaLegal({ items }: { items: React.ReactNode[] }) {
  return (
    <ul className="flex flex-col gap-2 pl-5">
      {items.map((item, index) => (
        <li
          key={index}
          className="list-disc text-[15px] leading-relaxed text-pretty text-[#4B4B4B] marker:text-[#4CB8E6] sm:text-base"
        >
          {item}
        </li>
      ))}
    </ul>
  )
}

export function SubseccionLegal({ title }: { title: string }) {
  return (
    <h3 className="text-base leading-snug font-bold text-[#16242E]">{title}</h3>
  )
}

export function NotaLegal({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-2xl bg-[#F3F8FC] px-4 py-3 text-[15px] leading-relaxed text-pretty text-[#16242E] ring-1 ring-[#E3EEF5] sm:text-base">
      {children}
    </p>
  )
}

export function EnlaceLegal({
  href,
  children,
}: {
  href: string
  children: React.ReactNode
}) {
  return (
    <a
      href={href}
      className="font-semibold text-[#14618F] underline underline-offset-2"
    >
      {children}
    </a>
  )
}
