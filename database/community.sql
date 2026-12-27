-- Votes, the owner's reports page, and two small safety fixes.
-- NOT YET APPLIED to the real database (paused). Apply once, after label-photos.sql.

-- One current vote per person per brand. Changing your mind replaces the old vote.
create unique index brand_flags_one_vote on public.brand_flags (user_id, brand_key);
create function public.cast_vote(p_brand_key text, p_brand_name text, p_type text) returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then raise exception 'sign in' using errcode = '42501'; end if;
  if p_brand_key !~ '^[a-z0-9-]{1,80}$' or length(btrim(p_brand_name)) not between 1 and 80 or p_type not in ('confirm', 'flag') then raise exception 'bad request' using errcode = '22023'; end if;
  insert into public.brand_flags (user_id, brand_key, brand_name, flag_type, status) values (me, p_brand_key, btrim(p_brand_name), p_type, 'new')
    on conflict (user_id, brand_key) do update set flag_type = excluded.flag_type, brand_name = excluded.brand_name, status = 'new', created_at = now();
end $$;

-- How many people confirmed each brand since its ownership was last checked: {"redken":"2026-12-26"} in, {"redken":12} out.
-- Only the number is public, never who voted.
create function public.count_confirmations(p_since jsonb) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(brand_key, n), '{}') from (
    select f.brand_key, count(distinct f.user_id) n from public.brand_flags f
      join (select key, value from jsonb_each_text(case when length(p_since::text) <= 8000 then p_since else '{}' end)) s on s.key = f.brand_key
    where f.flag_type = 'confirm' and f.status <> 'dismissed' and f.created_at >= s.value::date group by f.brand_key) x;
$$;
-- Votes go through cast_vote only.
revoke insert on public.brand_flags from public, anon, authenticated;
revoke all on function public.cast_vote(text, text, text), public.count_confirmations(jsonb) from public, anon, authenticated;
grant execute on function public.cast_vote(text, text, text) to authenticated;
grant execute on function public.count_confirmations(jsonb) to anon, authenticated;

-- The admin sees and answers claims and flags only when signed in with the two-step code.
alter policy admin_select_claims on public.brand_claims to authenticated using ((select public.is_label_admin()));
alter policy admin_update_claims on public.brand_claims to authenticated using ((select public.is_label_admin()));
alter policy admin_select_flags on public.brand_flags to authenticated using ((select public.is_label_admin()));
alter policy admin_update_flags on public.brand_flags to authenticated using ((select public.is_label_admin()));
alter policy admin_select_edits on public.brand_card_edits to authenticated using ((select public.is_label_admin()));
alter policy admin_update_edits on public.brand_card_edits to authenticated using ((select public.is_label_admin()));

-- The sign-up helper is only ever run by the database itself.
alter function public.handle_new_user() set search_path = '';
revoke all on function public.handle_new_user() from public, anon, authenticated;
