import { sql } from "./db.js"

export const MAX_PHOTO_BYTES = 900_000
export const MAX_VIDEO_BYTES = 40 * 1024 * 1024

export const ALLOWED_IMAGE_MIME = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
])

export const ALLOWED_VIDEO_MIME = new Set([
  "video/mp4",
  "video/webm",
  "video/quicktime",
])

export const ALLOWED_MIME = new Set([
  ...ALLOWED_IMAGE_MIME,
  ...ALLOWED_VIDEO_MIME,
])

export type GuestPhotoMeta = {
  id: string
  guest_name: string
  caption: string
  mime_type: string
  created_at: string
  storage_url: string | null
}

type GuestPhotoRow = {
  mime_type: string
  bytes: unknown
  storage_url: string | null
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ""
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!)
  }
  return btoa(binary)
}

function coerceBytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value
  if (typeof Buffer !== "undefined" && Buffer.isBuffer(value)) {
    return new Uint8Array(value)
  }
  if (typeof value === "string") {
    if (value.startsWith("\\x")) {
      const hex = value.slice(2)
      const out = new Uint8Array(hex.length / 2)
      for (let i = 0; i < out.length; i += 1) {
        out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16)
      }
      return out
    }
    const binary = atob(value)
    const out = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i)
    }
    return out
  }
  throw new PhotoError(500, "Could not read that photo.")
}

export function isVideoMime(mimeType: string): boolean {
  return mimeType.startsWith("video/") || ALLOWED_VIDEO_MIME.has(mimeType)
}

export function blobConfigured(): boolean {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN?.trim())
}

export async function listGuestPhotos(limit = 48): Promise<GuestPhotoMeta[]> {
  const safeLimit = Math.min(Math.max(limit, 1), 96)
  return sql<GuestPhotoMeta>(
    `select id::text, guest_name, caption, mime_type, created_at::text, storage_url
     from guest_photos
     order by created_at desc
     limit $1`,
    [safeLimit],
  )
}

export async function getGuestPhoto(id: string): Promise<{
  mime_type: string
  bytes: Uint8Array | null
  storage_url: string | null
} | null> {
  const rows = await sql<GuestPhotoRow>(
    `select mime_type, bytes, storage_url from guest_photos where id = $1::uuid`,
    [id],
  )
  const row = rows[0]
  if (!row) return null
  return {
    mime_type: row.mime_type,
    bytes: row.bytes == null ? null : coerceBytes(row.bytes),
    storage_url: row.storage_url,
  }
}

export async function createGuestPhoto(input: {
  guestName: string
  caption: string
  mimeType: string
  bytes?: Uint8Array
  storageUrl?: string
}): Promise<GuestPhotoMeta> {
  if (!ALLOWED_MIME.has(input.mimeType)) {
    throw new PhotoError(400, "Use a JPEG, PNG, WebP photo or an MP4/WebM/MOV video.")
  }

  const guestName = input.guestName.trim().slice(0, 60)
  const caption = input.caption.trim().slice(0, 140)
  const storageUrl = input.storageUrl?.trim() || null
  const bytes = input.bytes

  if (storageUrl) {
    if (!/^https:\/\//i.test(storageUrl)) {
      throw new PhotoError(400, "Invalid media storage URL.")
    }
    if (isVideoMime(input.mimeType) && !blobConfigured()) {
      throw new PhotoError(
        503,
        "Video uploads need Vercel Blob storage configured on the server.",
      )
    }

    const rows = await sql<GuestPhotoMeta>(
      `insert into guest_photos (guest_name, caption, mime_type, bytes, storage_url)
       values ($1, $2, $3, null, $4)
       returning id::text, guest_name, caption, mime_type, created_at::text, storage_url`,
      [guestName, caption, input.mimeType, storageUrl],
    )
    const created = rows[0]
    if (!created) throw new PhotoError(500, "Could not save that media.")
    return created
  }

  if (!bytes || bytes.byteLength === 0) {
    throw new PhotoError(400, "Choose a photo or video to share.")
  }

  if (isVideoMime(input.mimeType)) {
    if (bytes.byteLength > MAX_VIDEO_BYTES) {
      throw new PhotoError(400, "Keep each video under about 40 MB.")
    }
  } else if (bytes.byteLength > MAX_PHOTO_BYTES) {
    throw new PhotoError(400, "Keep each photo under about 900 KB.")
  }

  const payload = bytesToBase64(bytes)
  const rows = await sql<GuestPhotoMeta>(
    `insert into guest_photos (guest_name, caption, mime_type, bytes, storage_url)
     values ($1, $2, $3, decode($4, 'base64'), null)
     returning id::text, guest_name, caption, mime_type, created_at::text, storage_url`,
    [guestName, caption, input.mimeType, payload],
  )
  const created = rows[0]
  if (!created) throw new PhotoError(500, "Could not save that photo.")
  return created
}

export class PhotoError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}
