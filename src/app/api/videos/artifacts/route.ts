import { requireApiUser, unauthorizedResponse } from "@/server/auth/api"
import { errorResponse } from "@/server/http"
import { listarGaleria } from "@/server/videos/repository"

/** Galería: todos los medios generados + totales. */
export async function GET() {
  try {
    const user = await requireApiUser("general")
    if (!user) return unauthorizedResponse()

    const galeria = await listarGaleria(user.id)
    return Response.json(
      {
        ok: true,
        data: {
          items: galeria.items.map((item) => ({
            id: item.id,
            turnId: item.turnId,
            conversationId: item.conversationId,
            conversationTitle: item.conversationTitle,
            mediaType: item.mediaType,
            mimeType: item.mimeType,
            fileName: item.fileName,
            sizeBytes: item.sizeBytes,
            url: item.fileId && !item.copyPurgedAt
              ? `/api/files/${item.fileId}`
              : item.sourceUrl,
            local: Boolean(item.fileId) && !item.copyPurgedAt,
            costUsd: item.costUsd,
            costMxn: item.costMxn,
            createdAt: item.createdAt,
          })),
          total: galeria.total,
          costoTotalUsd: galeria.costoTotalUsd,
          costoTotalMxn: galeria.costoTotalMxn,
          almacenamientoBytes: galeria.almacenamientoBytes,
        },
      },
      { headers: { "Cache-Control": "no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
