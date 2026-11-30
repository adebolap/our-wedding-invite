-- Videos (and future large media) live in object storage; Postgres keeps metadata.
-- Existing photo rows keep bytes; new video rows use storage_url.

alter table guest_photos
  alter column bytes drop not null;

alter table guest_photos
  add column if not exists storage_url text;

alter table guest_photos
  drop constraint if exists guest_photos_payload_check;

alter table guest_photos
  add constraint guest_photos_payload_check
  check (
    (bytes is not null and storage_url is null)
    or (bytes is null and storage_url is not null)
  );
