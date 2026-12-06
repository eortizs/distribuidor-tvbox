import type { ReactNode } from "react"
import { Plus_Jakarta_Sans } from "next/font/google"

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-people-rewards",
  display: "swap",
})

/**
 * Layout del sitio de marketing de People Rewards (people-rewards.com):
 * prismas mínimos — tipografía propia y tinta base. Fuera del sistema ReUI
 * del panel (aislamiento de tema, como la landing de spei.link): colores
 * EXPLÍCITOS en cada pieza, sin tokens del panel ni variante oscura.
 */
export default function PeopleRewardsLayout({ children }: { children: ReactNode }) {
  return (
    <div
      className={`${plusJakartaSans.variable} [font-family:var(--font-people-rewards),system-ui,sans-serif] bg-white text-[#4B4B4B] antialiased`}
    >
      {children}
    </div>
  )
}
