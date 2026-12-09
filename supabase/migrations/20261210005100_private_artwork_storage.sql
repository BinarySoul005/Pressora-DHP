insert into storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
values (
  'pressora-artwork',
  'pressora-artwork',
  false,
  20971520,
  array[
    'application/pdf',
    'application/postscript',
    'image/svg+xml',
    'image/png',
    'image/jpeg'
  ]
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Users upload own Pressora artwork" on storage.objects;
create policy "Users upload own Pressora artwork"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'pressora-artwork'
  and (
    (storage.foldername(name))[1] = auth.uid()::text
    or public.is_admin()
  )
);

drop policy if exists "Users read own Pressora artwork" on storage.objects;
create policy "Users read own Pressora artwork"
on storage.objects for select to authenticated
using (
  bucket_id = 'pressora-artwork'
  and (
    (storage.foldername(name))[1] = auth.uid()::text
    or public.is_admin()
  )
);

drop policy if exists "Users update own Pressora artwork" on storage.objects;
create policy "Users update own Pressora artwork"
on storage.objects for update to authenticated
using (
  bucket_id = 'pressora-artwork'
  and (
    (storage.foldername(name))[1] = auth.uid()::text
    or public.is_admin()
  )
)
with check (
  bucket_id = 'pressora-artwork'
  and (
    (storage.foldername(name))[1] = auth.uid()::text
    or public.is_admin()
  )
);

drop policy if exists "Users delete own Pressora artwork" on storage.objects;
create policy "Users delete own Pressora artwork"
on storage.objects for delete to authenticated
using (
  bucket_id = 'pressora-artwork'
  and (
    (storage.foldername(name))[1] = auth.uid()::text
    or public.is_admin()
  )
);
