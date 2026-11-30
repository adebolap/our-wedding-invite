import { Hono } from "hono"
import { cors } from "hono/cors"
import {
  hasValidAlbumSession,
  lockAlbum,
  requireAlbumAccess,
  unlockAlbum,
} from "./auth.js"
import {
  ALLOWED_MIME,
  createGuestPhoto,
  getGuestPhoto,
  listGuestPhotos,
  MAX_PHOTO_BYTES,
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
    allowHeaders: ["Content-Type", "X-Guest-Pin"],
    credentials: true,
  }),
)

app.get("/health", (c) => c.json({ ok: true }))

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

function photoJson(created: {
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
  }
}

// Uploads are open to everyone. Viewing the album requires the PIN.
app.post("/photos", async (c) => {
  try {
    const form = await c.req.parseBody({ all: true })
    const files = collectPhotoFiles(form.photo)
    if (files.length === 0) {
      return c.json({ error: "Choose at least one photo to share." }, 400)
    }
    if (files.length > MAX_UPLOAD_FILES) {
      return c.json(
        { error: `Share up to ${MAX_UPLOAD_FILES} photos at a time.` },
        400,
      )
    }

    const guestName =
      typeof form.guestName === "string" ? form.guestName : ""
    const caption = typeof form.caption === "string" ? form.caption : ""
    const createdPhotos = []

    for (const file of files) {
      if (!ALLOWED_MIME.has(file.type)) {
        return c.json({ error: "Use JPEG, PNG, or WebP photos." }, 400)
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
      createdPhotos.push(photoJson(created))
    }

    return c.json(
      {
        // Keep singular `photo` for older clients uploading one file.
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
    return c.json({ error: "Could not save those photos." }, 500)
  }
})
app.get("/photos", requireAlbumAccess, async (c) => {
  try {
    const photos = await listGuestPhotos()
    return c.json({
      photos: photos.map((photo) => ({
        id: photo.id,
        guestName: photo.guest_name,
        caption: photo.caption,
        mimeType: photo.mime_type,
        createdAt: photo.created_at,
        url: `/api/photos/${photo.id}`,
      })),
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
