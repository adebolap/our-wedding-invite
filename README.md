# Our Wedding Invite

A celebration site for **Kelly & Seun**, with a guest photo & video album backed by Postgres (+ Vercel Blob for videos).

## Customize

Edit [`src/site.config.ts`](src/site.config.ts) to set:

- Partner names and monogram
- Date, time, venue, and map link
- Story copy, schedule, dress code
- Images under `public/`
- Guest share QR target (`share.publicUrl`)

## Guest photo & video album

Guests can scan the Share QR code or open `/share` to upload photos and short videos (legacy `#share` still works).

- Schema: `migrations/001_guest_photos.sql`, `migrations/002_guest_media_storage.sql`
- Photos stay in Postgres (`bytea`); videos go to **Vercel Blob** with metadata in Postgres
- API: `GET/POST /api/photos`, `POST /api/photos/upload` (Blob handshake), `POST /api/photos/register`, `GET /api/photos/:id`
- On Vercel: Neon for `DATABASE_URL`, plus a **Blob** store so `BLOB_READ_WRITE_TOKEN` is set (required for production video uploads)
- Locally the API uses in-memory PGlite when `DATABASE_URL` is unset; tiny local videos may store in DB, production videos need Blob
- Set `GUEST_ALBUM_PIN` in Vercel (and in `.env.local` for local `npm run dev`) so guests can unlock album viewing. If the PIN contains `#`, quote it in env files: `GUEST_ALBUM_PIN="#your-pin#"`
- Migrations run automatically during `npm run build`

## Develop

```bash
npm install
npm run dev
```

This starts Vite and the guest-photo API together.

## Build

```bash
npm run build
npm run preview
```

Built with Vite + React + TypeScript + Hono + Postgres.
