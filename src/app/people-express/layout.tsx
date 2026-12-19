import type { ReactNode } from "react"
import { Plus_Jakarta_Sans } from "next/font/google"

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-people-express",
  display: "swap",
})

/**
 * Layout del sitio de ventas de People Express (people-express.com):
 * prismas mínimos — tipografía propia y tinta base. Fuera del sistema ReUI
 * del panel (aislamiento de tema, como spei.link y people-rewards.com):
 * colores EXPLÍCITOS en cada pieza, sin tokens del panel ni variante oscura.
 */
export default function PeopleExpressLayout({ children }: { children: ReactNode }) {
  return (
    <div
      className={`${plusJakartaSans.variable} [font-family:var(--font-people-express),system-ui,sans-serif] bg-white text-[#4B4B4B] antialiased`}
    >
      {children}
    </div>
  )
}
