import { requireApiUser, unauthorizedResponse } from "@/server/auth/api"
import { errorResponse } from "@/server/http"
import { deleteUserFile } from "@/server/storage/user-files"
import { AppError } from "@/server/umejson/types"
import { borrarArtefacto } from "@/server/videos/repository"

type RouteContext = { params: Promise<{ id: string }> }

/** Baja suave del artefacto + borrado de la copia local (y variantes). */
export async function DELETE(_request: Request, ctx: RouteContext) {
  try {
    const user = await requireApiUser("general")
    if (!user) return unauthorizedResponse()

    const { id } = await ctx.params
    const resultado = await borrarArtefacto(user.id, id)
    if (!resultado) {
      throw new AppError(404, "not_found", "El medio no existe.")
    }
    if (resultado.fileId) {
      await deleteUserFile(user.id, resultado.fileId).catch(() => {})
    }
    return Response.json(
      { ok: true, data: { id } },
      { headers: { "Cache-Control": "no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
