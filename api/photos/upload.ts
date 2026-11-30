import type { VercelRequest, VercelResponse } from "@vercel/node"
import { handleBlobUploadRequest } from "../../server/blob-upload.js"

export const config = {
  runtime: "nodejs",
  maxDuration: 30,
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method === "OPTIONS") {
    res.status(204).end()
    return
  }
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed." })
    return
  }

  const host = req.headers.host || "localhost"
  const proto = String(req.headers["x-forwarded-proto"] || "https")
  const url = `${proto}://${host}${req.url || "/api/photos/upload"}`
  const headers = new Headers()
  for (const [key, value] of Object.entries(req.headers)) {
    if (typeof value === "string") headers.set(key, value)
    else if (Array.isArray(value)) headers.set(key, value.join(","))
  }

  const request = new Request(url, {
    method: "POST",
    headers,
    body: JSON.stringify(req.body ?? {}),
  })

  const response = await handleBlobUploadRequest(request)
  const text = await response.text()
  res.status(response.status)
  response.headers.forEach((value, key) => {
    if (key.toLowerCase() === "content-encoding") return
    res.setHeader(key, value)
  })
  res.send(text)
}
