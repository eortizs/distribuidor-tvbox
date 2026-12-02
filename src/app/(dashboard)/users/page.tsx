import { CreateUserButton, UsersManager } from "@/components/auth/users-list"
import { navSections } from "@/components/dashboard/nav-config"
import { requireRole } from "@/server/auth/guards"
import { listDeniedSectionsByUser } from "@/server/auth/permissions"
import { listUsers } from "@/server/auth/users"
import { couponQaDailyLimit, couponQaMonthlyLimit } from "@/server/mercadopago/config"
import { effectiveTenantModules } from "@/server/tenant/modules"
import { sectionKeysForModules } from "@/lib/tenant-modules"

export const metadata = {
  title: "Usuarios",
}

function formatDate(date: Date): string {
  return new Intl.DateTimeFormat("en", { dateStyle: "medium" }).format(date)
}

export default async function UsersPage() {
  const session = await requireRole("propietario", "core")
  const [users, deniedByUser, tenantModules] = await Promise.all([
    listUsers(),
    listDeniedSectionsByUser(),
    effectiveTenantModules(),
  ])

  return (
    <div className="flex flex-1 flex-col gap-6 p-4 md:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h1 className="text-lg font-semibold tracking-tight">Usuarios</h1>
          <p className="text-muted-foreground text-sm">
            Admin and distributor accounts with access to this dashboard.
          </p>
        </div>
        <CreateUserButton />
      </div>
      <UsersManager
        users={users.map((user) => ({
          id: user.id,
          username: user.username,
          role: user.role,
          entityCount: user.entityCount,
          distribuidorName: user.distribuidorName,
          whatsappPhone: user.whatsappPhone,
          deniedSections: deniedByUser.get(user.id) ?? [],
          hiddenModules: [],
          couponDailyLimit: user.couponDailyLimit,
          couponMonthlyLimit: user.couponMonthlyLimit,
          googleLinked: user.googleLinked,
          saldoCupones: user.saldoCupones,
          saldoTokens: user.saldoTokens,
          createdAt: user.createdAt.toISOString(),
          createdAtLabel: formatDate(user.createdAt),
        }))}
        currentUserId={session.id}
        couponDailyLimitDefault={couponQaDailyLimit()}
        couponMonthlyLimitDefault={couponQaMonthlyLimit()}
        sectionKeys={sectionKeysForModules(navSections, tenantModules)}
      />
    </div>
  )
}
