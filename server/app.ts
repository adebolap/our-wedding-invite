import { handleUpload, type HandleUploadBody } from "@vercel/blob/client"
import { Hono } from "hono"
import { cors } from "hono/cors"
import {
  hasValidAlbumSession,
  lockAlbum,
  requireAlbumAccess,
  unlockAlbum,
} from "./auth.js"
import {
  ALLOWED_IMAGE_MIME,
  ALLOWED_MIME,
  ALLOWED_VIDEO_MIME,
  blobConfigured,
  createGuestPhoto,
  getGuestPhoto,
  isVideoMime,
  listGuestPhotos,
  MAX_PHOTO_BYTES,
  MAX_VIDEO_BYTES,
  PhotoError,
} from "./photos.js"

const app = new Hono().basePath("/api")

const ALLOWED_ORIGINS = new Set([
  "https://www.kellyandseun.xyz",
  "https://kellyandseun.xyz",
  "http://127.0.0.1:5173",
  "http://localhost:5173",
])

app.use(
  "*",
  cors({
    origin: (origin) => (origin && ALLOWED_ORIGINS.has(origin) ? origin : ""),
    allowMethods: ["GET", "POST", "OPTIONS"],
    allowHeaders: ["Content-Type", "X-Guest-Pin", "x-vercel-blob-client-payload"],
    credentials: true,
  }),
)

app.get("/health", (c) =>
  c.json({
    ok: true,
    blob: blobConfigured(),
  }),
)

app.get("/photos/session", async (c) =>
  c.json({ unlocked: await hasValidAlbumSession(c) }),
)

app.post("/photos/unlock", async (c) => {
  const body = await c.req.json().catch(() => ({}))
  const pin = typeof body?.pin === "string" ? body.pin.trim() : ""
  if (!pin) return c.json({ error: "Enter the guest album PIN." }, 400)
  if (!(await unlockAlbum(c, pin))) {
    return c.json({ error: "That PIN is not correct." }, 401)
  }
  return c.json({ unlocked: true })
})

app.post("/photos/lock", (c) => {
  lockAlbum(c)
  return c.json({ unlocked: false })
})

const MAX_UPLOAD_FILES = 50

function collectPhotoFiles(value: unknown): File[] {
  if (value instanceof File) return [value]
  if (Array.isArray(value)) {
    return value.filter((entry): entry is File => entry instanceof File)
  }
  return []
}

function mediaJson(created: {
  id: string
  guest_name: string
  caption: string
  mime_type: string
  created_at: string
}) {
  return {
    id: created.id,
    guestName: created.guest_name,
    caption: created.caption,
    mimeType: created.mime_type,
    createdAt: created.created_at,
    url: `/api/photos/${created.id}`,
    kind: isVideoMime(created.mime_type) ? "video" : "image",
  }
}

/** Client-side video upload handshake for Vercel Blob. */
app.post("/photos/upload", async (c) => {
  if (!blobConfigured()) {
    return c.json(
      {
        error:
          "Video uploads need a Vercel Blob store. Connect Blob in the Vercel project (sets BLOB_READ_WRITE_TOKEN).",
      },
      503,
    )
  }

  try {
    const body = (await c.req.json()) as HandleUploadBody
    const result = await handleUpload({
      body,
      request: c.req.raw,
      onBeforeGenerateToken: async () => ({
        allowedContentTypes: [...ALLOWED_VIDEO_MIME],
        maximumSizeInBytes: MAX_VIDEO_BYTES,
        addRandomSuffix: true,
      }),
    })
    return c.json(result)
  } catch (error) {
    console.error("blob upload handshake failed", error)
    return c.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Could not start the video upload.",
      },
      400,
    )
  }
})

/** Register a video already stored in Blob. */
app.post("/photos/register", async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}))
    const storageUrl =
      typeof body?.storageUrl === "string" ? body.storageUrl.trim() : ""
    const mimeType =
      typeof body?.mimeType === "string" ? body.mimeType.trim() : ""
    const guestName =
      typeof body?.guestName === "string" ? body.guestName : ""
    const caption = typeof body?.caption === "string" ? body.caption : ""

    if (!storageUrl || !mimeType) {
      return c.json({ error: "Missing video upload details." }, 400)
    }
    if (!ALLOWED_VIDEO_MIME.has(mimeType)) {
      return c.json({ error: "Use an MP4, WebM, or MOV video." }, 400)
    }

    const created = await createGuestPhoto({
      guestName,
      caption,
      mimeType,
      storageUrl,
    })

    return c.json({ photo: mediaJson(created), photos: [mediaJson(created)] }, 201)
  } catch (error) {
    if (error instanceof PhotoError) {
      return c.json({ error: error.message }, error.status)
    }
    console.error("register media failed", error)
    return c.json({ error: "Could not save that video." }, 500)
  }
})

// Image uploads (and tiny local fallbacks) go through multipart.
// Videos should use /photos/upload + /photos/register via Blob.
app.post("/photos", async (c) => {
  try {
    const form = await c.req.parseBody({ all: true })
    const files = collectPhotoFiles(form.photo)
    if (files.length === 0) {
      return c.json({ error: "Choose at least one photo or video to share." }, 400)
    }
    if (files.length > MAX_UPLOAD_FILES) {
      return c.json(
        { error: `Share up to ${MAX_UPLOAD_FILES} items at a time.` },
        400,
      )
    }

    const guestName =
      typeof form.guestName === "string" ? form.guestName : ""
    const caption = typeof form.caption === "string" ? form.caption : ""
    const createdPhotos = []

    for (const file of files) {
      if (!ALLOWED_MIME.has(file.type)) {
        return c.json(
          { error: "Use JPEG/PNG/WebP photos or MP4/WebM/MOV videos." },
          400,
        )
      }

      if (isVideoMime(file.type)) {
        if (!blobConfigured()) {
          // Local/dev without Blob: allow small videos into Postgres.
          if (file.size > Math.min(MAX_VIDEO_BYTES, 4_000_000)) {
            return c.json(
              {
                error:
                  "Video uploads need Vercel Blob in production. Locally, keep clips under about 4 MB.",
              },
              503,
            )
          }
          const created = await createGuestPhoto({
            guestName,
            caption,
            mimeType: file.type,
            bytes: new Uint8Array(await file.arrayBuffer()),
          })
          createdPhotos.push(mediaJson(created))
          continue
        }
        return c.json(
          {
            error:
              "Videos upload via Blob storage. Use the Share page video flow.",
          },
          400,
        )
      }

      if (!ALLOWED_IMAGE_MIME.has(file.type)) {
        return c.json({ error: "Use a JPEG, PNG, or WebP photo." }, 400)
      }
      if (file.size > MAX_PHOTO_BYTES) {
        return c.json({ error: "Keep each photo under about 900 KB." }, 400)
      }

      const created = await createGuestPhoto({
        guestName,
        caption,
        mimeType: file.type,
        bytes: new Uint8Array(await file.arrayBuffer()),
      })
      createdPhotos.push(mediaJson(created))
    }

    return c.json(
      {
        photo: createdPhotos[0],
        photos: createdPhotos,
      },
      201,
    )
  } catch (error) {
    if (error instanceof PhotoError) {
      return c.json({ error: error.message }, error.status)
    }
    console.error("create photo failed", error)
    return c.json({ error: "Could not save those files." }, 500)
  }
})

app.get("/photos", requireAlbumAccess, async (c) => {
  try {
    const photos = await listGuestPhotos()
    return c.json({
      photos: photos.map((photo) => mediaJson(photo)),
    })
  } catch (error) {
    console.error("list photos failed", error)
    return c.json({ error: "Could not load guest photos." }, 500)
  }
})

app.get("/photos/:id", requireAlbumAccess, async (c) => {
  try {
    const photo = await getGuestPhoto(c.req.param("id"))
    if (!photo) return c.json({ error: "Photo not found." }, 404)

    if (photo.storage_url) {
      // Keep PIN gate on the API path; browser then loads Blob media.
      return c.redirect(photo.storage_url, 302)
    }

    if (!photo.bytes) return c.json({ error: "Photo not found." }, 404)

    return new Response(photo.bytes, {
      headers: {
        "Content-Type": photo.mime_type,
        "Cache-Control": "private, max-age=3600",
      },
    })
  } catch (error) {
    console.error("get photo failed", error)
    return c.json({ error: "Could not load that photo." }, 500)
  }
})

export default app
