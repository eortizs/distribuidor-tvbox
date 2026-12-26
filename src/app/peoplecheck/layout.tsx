import type { ReactNode } from "react"
import { Inter } from "next/font/google"

import { PeopleCheckChat } from "@/components/peoplecheck/chat/peoplecheck-chat"

const inter = Inter({ subsets: ["latin"], variable: "--font-peoplecheck", display: "swap" })

export default function PeopleCheckLayout({ children }: { children: ReactNode }) {
  return (
    <div
      lang="es"
      className={`${inter.variable} flex min-h-svh w-full flex-col bg-white text-[#13222C] antialiased [font-family:var(--font-peoplecheck),system-ui,sans-serif]`}
    >
      {children}
      <PeopleCheckChat fontFamily={inter.style.fontFamily} />
    </div>
  )
}
