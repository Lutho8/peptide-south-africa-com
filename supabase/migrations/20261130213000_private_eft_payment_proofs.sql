insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('eft-payment-proofs', 'eft-payment-proofs', false, 3145728,
        array['application/pdf', 'image/jpeg', 'image/png'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Access goes through the authorized server route and the staff Storage console.
drop policy if exists "Keep payment proofs private" on storage.objects;
create policy "Keep payment proofs private"
on storage.objects as restrictive for all to anon, authenticated
using (bucket_id <> 'eft-payment-proofs')
with check (bucket_id <> 'eft-payment-proofs');
