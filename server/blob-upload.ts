import { handleUpload, type HandleUploadBody } from "@vercel/blob/client"
import { ALLOWED_VIDEO_MIME, blobConfigured, MAX_VIDEO_BYTES } from "./photos.js"

/** Node-only Vercel Blob client-upload handshake (not for Edge). */
export async function handleBlobUploadRequest(
  request: Request,
): Promise<Response> {
  if (!blobConfigured()) {
    return Response.json(
      {
        error:
          "Video uploads need a Vercel Blob store. Connect Blob in the Vercel project (sets BLOB_READ_WRITE_TOKEN).",
      },
      { status: 503 },
    )
  }

  try {
    const body = (await request.json()) as HandleUploadBody
    const result = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async () => ({
        allowedContentTypes: [...ALLOWED_VIDEO_MIME],
        maximumSizeInBytes: MAX_VIDEO_BYTES,
        addRandomSuffix: true,
      }),
    })
    return Response.json(result)
  } catch (error) {
    console.error("blob upload handshake failed", error)
    return Response.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Could not start the video upload.",
      },
      { status: 400 },
    )
  }
}
