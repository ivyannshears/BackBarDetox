-- Label photos: NOT YET APPLIED to the real database as of 2026-12-27 (it was paused).
-- Tested on a throwaway copy. Apply once, after the products and product_labels tables.

-- Photos shown on a published label. Every other column is unchanged.
alter table public.product_labels add column photos text[] not null default '{}' check (cardinality(photos) <= 3);

create table public.label_submissions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  brand_name text not null check (length(btrim(brand_name)) between 1 and 80),
  name text not null check (length(btrim(name)) between 1 and 120),
  shade text not null default '' check (length(shade) <= 80),
  size text not null default '' check (length(size) <= 40),
  country text not null default 'US' check (length(country) <= 40),
  parts jsonb not null check (jsonb_typeof(parts) = 'array' and jsonb_array_length(parts) between 1 and 6 and length(parts::text) <= 20000),
  photos text[] not null check (cardinality(photos) between 2 and 3),
  label_date date not null check (label_date > date '2015-01-01'),
  status text not null default 'waiting' check (status in ('waiting','published','rejected')),
  note text not null default '' check (length(note) <= 300),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);
create index label_submissions_status on public.label_submissions (status, created_at);
create index label_submissions_user on public.label_submissions (user_id, created_at);
create table public.label_reads (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  photos int not null default 0,
  primary key (user_id, day)
);
comment on table public.label_submissions is 'Labels stylists sent in. Private: the sender sees their own, the admin sees all. Never editable after sending.';
comment on table public.label_reads is 'Photos read by AI per person per day, for the daily limits.';
alter table public.label_submissions enable row level security;
alter table public.label_reads enable row level security;
revoke all on public.label_submissions, public.label_reads from public, anon, authenticated;
grant select on public.label_submissions to authenticated;

-- An admin counts only when signed in with the two-step code.
create function public.is_label_admin() returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt()->>'aal' = 'aal2', false)
    and exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;
create policy read_own_or_admin on public.label_submissions for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_label_admin()));

-- Asked before every AI read. Counts the photos, so it can't be passed twice at once.
create function public.start_label_read(p_photos int) returns text language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); today date := (now() at time zone 'utc')::date;
begin
  if me is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then raise exception 'sign in' using errcode = '42501'; end if;
  if p_photos is null or p_photos not between 2 and 3 then raise exception 'bad request' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext('label_reads'));
  if (select count(*) from public.label_submissions where status = 'waiting') >= 50 then return 'paused'; end if;
  if not public.is_label_admin() and coalesce((select photos from public.label_reads where user_id = me and day = today), 0) + p_photos > 20 then return 'you'; end if;
  if coalesce((select sum(photos) from public.label_reads where day = today), 0) + p_photos > 100 then return 'everyone'; end if;
  insert into public.label_reads as r (user_id, day, photos) values (me, today, p_photos)
    on conflict (user_id, day) do update set photos = r.photos + excluded.photos;
  return 'ok';
end $$;

create function public.send_label(p_brand text, p_name text, p_shade text, p_size text, p_country text, p_parts jsonb, p_photos text[], p_label_date date)
returns uuid language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); new_id uuid;
begin
  if me is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then raise exception 'sign in' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('label_submissions'));
  if (select count(*) from public.label_submissions where status = 'waiting') >= 50 then raise exception 'paused'; end if;
  if (select count(*) from public.label_submissions where user_id = me and created_at > now() - interval '1 day') >= 20 then raise exception 'daily limit'; end if;
  if p_label_date is null or p_label_date > (now() + interval '1 day')::date then raise exception 'bad date'; end if;
  if (select count(distinct o.name) from storage.objects o where o.bucket_id = 'label-photos' and o.name = any(p_photos) and split_part(o.name, '/', 1) = me::text) is distinct from cardinality(p_photos)::bigint
    then raise exception 'photos missing'; end if;
  if exists (select 1 from public.label_submissions where photos && p_photos) then raise exception 'already sent'; end if;
  if exists (select 1 from jsonb_array_elements(p_parts) x where jsonb_typeof(x->'name') is distinct from 'string' or jsonb_typeof(x->'ingredients') is distinct from 'string' or btrim(x->>'ingredients') = '')
    then raise exception 'bad parts'; end if;
  insert into public.label_submissions (user_id, brand_name, name, shade, size, country, parts, photos, label_date)
    values (me, btrim(p_brand), btrim(p_name), btrim(p_shade), btrim(p_size), btrim(p_country), p_parts, p_photos, p_label_date) returning id into new_id;
  return new_id;
end $$;

-- The only way a label becomes public.
create function public.publish_label(p_id uuid, p_brand_key text, p_name text, p_shade text, p_size text, p_country text, p_parts jsonb, p_complete boolean, p_photos text[])
returns uuid language plpgsql security definer set search_path = '' as $$
declare s public.label_submissions; product uuid;
begin
  if not public.is_label_admin() then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into s from public.label_submissions where id = p_id for update;
  if s.id is null or s.status <> 'waiting' then raise exception 'already reviewed'; end if;
  if exists (select 1 from jsonb_array_elements(p_parts) x where jsonb_typeof(x->'name') is distinct from 'string' or jsonb_typeof(x->'ingredients') is distinct from 'string' or btrim(x->>'ingredients') = '')
    then raise exception 'bad parts'; end if;
  if (select count(distinct o.name) from storage.objects o where o.bucket_id = 'label-published' and o.name = any(p_photos)) is distinct from cardinality(p_photos)::bigint
    then raise exception 'photos missing'; end if;
  select id into product from public.products where brand_key = p_brand_key and lower(name) = lower(btrim(p_name)) and lower(shade) = lower(btrim(p_shade)) and lower(size) = lower(btrim(p_size)) and lower(country) = lower(btrim(p_country));
  if product is null then
    insert into public.products (brand_key, name, shade, size, country) values (p_brand_key, btrim(p_name), btrim(p_shade), btrim(p_size), btrim(p_country)) returning id into product;
  end if;
  insert into public.product_labels (product_id, parts, complete, label_date, photos)
    values (product, p_parts, coalesce(p_complete, false) and p_parts::text not ilike '%unreadable%', s.label_date, p_photos);
  update public.label_submissions set status = 'published', reviewed_at = now() where id = p_id;
  return product;
end $$;

create function public.reject_label(p_id uuid, p_note text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_label_admin() then raise exception 'not allowed' using errcode = '42501'; end if;
  update public.label_submissions set status = 'rejected', note = left(coalesce(p_note, ''), 300), reviewed_at = now() where id = p_id and status = 'waiting';
  if not found then raise exception 'already reviewed'; end if;
end $$;

-- Takes a published list off the site. The product goes too, if it has no other list.
create function public.hide_label(p_label uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_label_admin() then raise exception 'not allowed' using errcode = '42501'; end if;
  update public.product_labels set withdrawn = true where id = p_label;
end $$;

-- Photos: one private folder for photos waiting, one public folder for published ones.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('label-photos', 'label-photos', false, 3145728, array['image/jpeg']),
  ('label-published', 'label-published', true, 3145728, array['image/jpeg']);
create function public.can_upload_label_photo() returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and not coalesce((auth.jwt()->>'is_anonymous')::boolean, false)
    and (select count(*) from public.label_submissions where status = 'waiting') < 50
    and (public.is_label_admin() or (select count(*) from storage.objects where bucket_id = 'label-photos' and name like auth.uid()::text || '/%' and created_at > now() - interval '1 day') < 30);
$$;
create policy label_photo_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'label-photos' and name ~ ('^' || (select auth.uid())::text || '/[0-9a-f-]{36}\.jpg$') and (select public.can_upload_label_photo()));
create policy label_photo_read on storage.objects for select to authenticated
  using (bucket_id = 'label-photos' and (split_part(name, '/', 1) = (select auth.uid())::text or (select public.is_label_admin())));
create policy label_admin_delete on storage.objects for delete to authenticated
  using (bucket_id in ('label-photos', 'label-published') and (select public.is_label_admin()));
create policy label_admin_publish on storage.objects for insert to authenticated
  with check (bucket_id = 'label-published' and name ~ '^[0-9a-f-]{36}\.jpg$' and (select public.is_label_admin()));
create policy label_admin_read_published on storage.objects for select to authenticated
  using (bucket_id = 'label-published' and (select public.is_label_admin()));

revoke all on function public.is_label_admin(), public.start_label_read(int), public.can_upload_label_photo(), public.reject_label(uuid, text), public.hide_label(uuid),
  public.send_label(text, text, text, text, text, jsonb, text[], date), public.publish_label(uuid, text, text, text, text, text, jsonb, boolean, text[]) from public, anon, authenticated;
grant execute on function public.is_label_admin(), public.start_label_read(int), public.can_upload_label_photo(), public.reject_label(uuid, text), public.hide_label(uuid),
  public.send_label(text, text, text, text, text, jsonb, text[], date), public.publish_label(uuid, text, text, text, text, text, jsonb, boolean, text[]) to authenticated;
