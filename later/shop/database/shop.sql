-- Buying in the app: shops, offers, orders and the money rules.
-- NOT YET APPLIED to the real database (paused). Apply once, after community.sql.
-- Before applying: save a long random password in the vault as 'shop_password' and in Vercel as SHOP_PASSWORD. Never write it here.
--
-- How it is locked: nobody can read or change these tables directly. Customers, stylists and the owner
-- use the functions below, which check who is asking. Functions that start with "shop_" move an order
-- because Stripe said something happened. Only the helpers in api/ can run them, with the password.

create table public.shop_settings (
  one_row boolean primary key default true check (one_row),
  markup_percent int check (markup_percent between 0 and 300),
  min_markup_cents int not null default 0 check (min_markup_cents between 0 and 10000),
  open boolean not null default false,
  tax_on boolean not null default false,
  live boolean not null default false -- false: Stripe's pretend cards, seen only by the admin and stylists
);
insert into public.shop_settings default values;

create table public.shops (
  user_id uuid primary key references auth.users(id) on delete restrict,
  name text not null check (length(btrim(name)) between 2 and 60),
  person text not null check (length(btrim(person)) between 2 and 80),
  license_number text not null check (length(btrim(license_number)) between 2 and 40),
  state text not null check (state ~ '^[A-Z]{2}$'),
  pickup_address text not null default '' check (length(pickup_address) <= 200),
  pickup_zip text not null default '' check (pickup_zip ~ '^([0-9]{5})?$'),
  pickup_city text not null default '' check (length(pickup_city) <= 60),
  status text not null default 'waiting' check (status in ('waiting', 'approved', 'paused', 'rejected')),
  stripe_account text, stripe_live boolean, payouts_ok boolean not null default false,
  owed_cents int not null default 0 check (owed_cents >= 0), -- money we refunded but could not take back
  created_at timestamptz not null default now()
);
create table public.offers (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(user_id) on delete cascade,
  product_id uuid not null references public.products(id) on delete restrict,
  pay_cents int not null check (pay_cents between 100 and 50000),
  stock int not null check (stock between 0 and 999),
  pickup boolean not null default false,
  delivery_cents int check (delivery_cents between 0 and 5000),
  delivery_zips text[] not null default '{}' check (cardinality(delivery_zips) <= 60),
  shipping_cents int check (shipping_cents between 0 and 5000),
  active boolean not null default true,
  paused boolean not null default false,
  unique (shop_id, product_id)
);
create table public.orders (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references auth.users(id) on delete set null,
  shop_id uuid not null references public.shops(user_id) on delete restrict,
  offer_id uuid references public.offers(id) on delete set null,
  brand_key text not null, product text not null,
  quantity int not null check (quantity between 1 and 10),
  method text not null check (method in ('pickup', 'delivery', 'shipping')),
  -- frozen when the order is made, so later price changes never touch it
  pay_cents int not null, item_cents int not null, fee_cents int not null, tax_cents int not null default 0, total_cents int,
  status text not null default 'awaiting' check (status in ('awaiting', 'expired', 'paid', 'accepted', 'ready', 'done', 'refunding', 'refunded')),
  payout text not null default 'none' check (payout in ('none', 'releasing', 'released', 'failed', 'taken_back', 'owed')),
  payout_cents int, debt_cents int not null default 0, payout_tries int not null default 0, payout_at timestamptz,
  person text not null, address jsonb, code text not null, code_tries int not null default 0, tracking text,
  problem text, problem_by text, refund_reason text, disputed boolean not null default false, stock_held boolean not null default true,
  live boolean not null, tax_on boolean not null,
  stripe_session text unique, stripe_payment text, stripe_charge text, stripe_transfer text,
  created_at timestamptz not null default now(), paid_at timestamptz, accepted_at timestamptz, ready_at timestamptz, done_at timestamptz
);
create index orders_customer on public.orders (customer_id, created_at);
create index orders_shop on public.orders (shop_id, created_at);
create index orders_status on public.orders (status);
create table public.order_emails (
  id bigint generated always as identity primary key,
  order_id uuid references public.orders(id) on delete cascade,
  kind text not null, recipient uuid references auth.users(id) on delete cascade,
  tries int not null default 0, claimed_at timestamptz, sent_at timestamptz,
  created_at timestamptz not null default now()
);
create table public.stripe_events (id text primary key, seen_at timestamptz not null default now());

alter table public.shop_settings enable row level security;
alter table public.shops enable row level security;
alter table public.offers enable row level security;
alter table public.orders enable row level security;
alter table public.order_emails enable row level security;
alter table public.stripe_events enable row level security;
revoke all on public.shop_settings, public.shops, public.offers, public.orders, public.order_emails, public.stripe_events from public, anon, authenticated;

-- ── small helpers, not callable from outside ──
create function public.x_member() returns uuid language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then raise exception 'sign in' using errcode = '42501'; end if;
  return auth.uid();
end $$;
create function public.x_admin() returns void language plpgsql stable security definer set search_path = '' as $$
begin if not public.is_label_admin() then raise exception 'not allowed' using errcode = '42501'; end if; end $$;
create function public.x_helper(p text) returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if p is null or p is distinct from (select decrypted_secret from vault.decrypted_secrets where name = 'shop_password') or length(p) < 24 then
    raise exception 'not allowed' using errcode = '42501'; end if;
end $$;
create function public.x_price(p_pay int) returns int language sql stable security definer set search_path = '' as $$
  select p_pay + greatest(min_markup_cents, ceil(p_pay * markup_percent / 100.0)::int) from public.shop_settings;
$$;
-- Everything that must be true before a product can be bought
create function public.x_buyable() returns setof public.offers language sql stable security definer set search_path = '' as $$
  select o.* from public.offers o join public.shops s on s.user_id = o.shop_id cross join public.shop_settings t
  where t.open and t.markup_percent is not null and s.status = 'approved' and s.payouts_ok and s.stripe_live = t.live
    and o.active and not o.paused and o.stock > 0
    and (t.live or exists (select 1 from public.profiles where id = auth.uid() and role = 'admin') or exists (select 1 from public.shops where user_id = auth.uid()))
    and (select l.complete from public.product_labels l where l.product_id = o.product_id and not l.withdrawn order by l.label_date desc, l.published_at desc limit 1);
$$;
create function public.x_mail(p_order uuid, p_kind text, p_to uuid) returns void language sql security definer set search_path = '' as $$
  insert into public.order_emails (order_id, kind, recipient) select p_order, p_kind, p_to where p_to is not null;
$$;
create function public.x_mail_owner(p_order uuid, p_kind text) returns void language sql security definer set search_path = '' as $$
  insert into public.order_emails (order_id, kind, recipient) select p_order, p_kind, id from public.profiles where role = 'admin';
$$;
-- Starts a refund. Stock goes back only if the product never left the stylist.
create function public.x_refund(p_order uuid, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare o public.orders;
begin
  select * into o from public.orders where id = p_order for update;
  if o.status in ('refunding', 'refunded') then return; end if;
  if o.status not in ('paid', 'accepted', 'ready', 'done') then raise exception 'nothing to refund'; end if;
  if o.payout = 'releasing' then raise exception 'payment is being released'; end if;
  if o.stock_held and o.status in ('paid', 'accepted') then
    update public.offers set stock = least(999, stock + o.quantity) where id = o.offer_id;
  end if;
  update public.orders set status = 'refunding', refund_reason = p_reason, stock_held = false where id = p_order;
end $$;

-- ── for everyone ──
create function public.product_offers(p_product uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'shop', s.name, 'state', s.state, 'city', s.pickup_city, 'price', public.x_price(o.pay_cents), 'most', least(o.stock, 10),
    'pickup', o.pickup and s.pickup_address <> '', 'delivery', o.delivery_cents, 'zips', case when o.delivery_cents is null then '{}' else o.delivery_zips end, 'shipping', o.shipping_cents)
    order by o.pay_cents), '[]')
  from public.x_buyable() o join public.shops s on s.user_id = o.shop_id where o.product_id = p_product;
$$;

-- ── for customers ──
-- Works out the price and holds the stock, both in one step. Nothing is sold until Stripe confirms payment.
create function public.start_order(p_offer uuid, p_quantity int, p_method text, p_address jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare me uuid := public.x_member(); o public.offers; s public.shops; t public.shop_settings; fee int; new_id uuid; p public.products; a jsonb; k text;
begin
  -- free anything held by a checkout that never reached Stripe
  with gone as (update public.orders set status = 'expired', stock_held = false where status = 'awaiting' and stripe_session is null and created_at < now() - interval '10 minutes' returning offer_id, quantity),
    n as (select offer_id, sum(quantity)::int q from gone group by offer_id)
  update public.offers f set stock = least(999, f.stock + n.q) from n where f.id = n.offer_id;
  perform pg_advisory_xact_lock(hashtext('order ' || me::text));
  if (select count(*) from public.orders where customer_id = me and status = 'awaiting') >= 3 then raise exception 'too many open'; end if;
  if (select count(*) from public.orders where customer_id = me and created_at > now() - interval '1 day') >= 20 then raise exception 'too many open'; end if;
  if p_quantity is null or p_quantity not between 1 and 10 then raise exception 'bad request'; end if;
  select * into o from public.x_buyable() where id = p_offer;
  if o.id is null then raise exception 'sold out'; end if;
  if o.shop_id = me then raise exception 'own shop'; end if;
  select * into s from public.shops where user_id = o.shop_id; select * into t from public.shop_settings; select * into p from public.products where id = o.product_id;
  foreach k in array array['person', 'line1', 'line2', 'city', 'state', 'zip'] loop
    if jsonb_typeof(p_address->k) is distinct from 'string' or length(p_address->>k) > 100 then raise exception 'bad address'; end if;
  end loop;
  if length(btrim(p_address->>'person')) < 2 then raise exception 'bad address'; end if;
  if p_method = 'pickup' and o.pickup and s.pickup_address <> '' then fee := 0;
  else
    if btrim(p_address->>'line1') = '' or btrim(p_address->>'city') = '' or p_address->>'state' !~ '^[A-Z]{2}$' or p_address->>'zip' !~ '^[0-9]{5}$' then raise exception 'bad address'; end if;
    a := jsonb_build_object('line1', p_address->>'line1', 'line2', p_address->>'line2', 'city', p_address->>'city', 'state', p_address->>'state', 'zip', p_address->>'zip');
    if p_method = 'delivery' and o.delivery_cents is not null then
      if not (p_address->>'zip' = any(o.delivery_zips)) then raise exception 'outside area'; end if;
      fee := o.delivery_cents;
    elsif p_method = 'shipping' and o.shipping_cents is not null then fee := o.shipping_cents;
    else raise exception 'bad method'; end if;
  end if;
  update public.offers set stock = stock - p_quantity where id = p_offer and stock >= p_quantity;
  if not found then raise exception 'sold out'; end if;
  insert into public.orders (customer_id, shop_id, offer_id, brand_key, product, quantity, method, pay_cents, item_cents, fee_cents, person, address, code, live, tax_on)
    values (me, o.shop_id, o.id, p.brand_key, concat_ws(', ', p.name, nullif(p.shade, ''), nullif(p.size, '')), p_quantity, p_method, o.pay_cents, public.x_price(o.pay_cents), fee,
      btrim(p_address->>'person'), a, lpad((('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 7))::bit(28)::int % 1000000)::text, 6, '0'), t.live, t.tax_on)
    returning id into new_id;
  return new_id;
end $$;
create function public.my_orders() returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'shop', s.name, 'brand_key', o.brand_key, 'product', o.product, 'quantity', o.quantity, 'method', o.method, 'item', o.item_cents, 'fee', o.fee_cents, 'tax', o.tax_cents, 'total', o.total_cents,
    'status', o.status, 'problem', o.problem, 'tracking', o.tracking, 'reason', o.refund_reason, 'created_at', o.created_at,
    'code', case when o.method <> 'shipping' and o.status in ('accepted', 'ready') then o.code end,
    'pickup', case when o.method = 'pickup' and o.status in ('accepted', 'ready') then concat_ws(', ', s.pickup_address, s.pickup_city, s.state || ' ' || s.pickup_zip) end,
    'can_report', o.status in ('paid', 'accepted', 'ready', 'done') and o.payout in ('none', 'failed') and o.problem is null) order by o.created_at desc), '[]')
  from (select * from public.orders where customer_id = auth.uid() and status not in ('expired') order by created_at desc limit 50) o join public.shops s on s.user_id = o.shop_id;
$$;
create function public.report_order(p_order uuid, p_text text) returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := public.x_member();
begin
  if length(btrim(coalesce(p_text, ''))) not between 3 and 500 then raise exception 'say more'; end if;
  update public.orders set problem = btrim(p_text), problem_by = 'customer' where id = p_order and customer_id = me and status in ('paid', 'accepted', 'ready', 'done') and payout in ('none', 'failed') and problem is null;
  if not found then raise exception 'too late'; end if;
  perform public.x_mail_owner(p_order, 'problem');
  perform public.x_mail(p_order, 'problem', (select shop_id from public.orders where id = p_order));
end $$;
create function public.got_order(p_order uuid) returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := public.x_member();
begin
  update public.orders set status = 'done', done_at = now() where id = p_order and customer_id = me and method = 'shipping' and status = 'ready';
  if not found then raise exception 'not possible'; end if;
end $$;

-- ── for stylists ──
create function public.apply_shop(p_name text, p_person text, p_license text, p_state text) returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := public.x_member();
begin
  insert into public.shops (user_id, name, person, license_number, state) values (me, btrim(p_name), btrim(p_person), btrim(p_license), p_state)
    on conflict (user_id) do update set name = excluded.name, person = excluded.person, license_number = excluded.license_number, state = excluded.state, status = 'waiting' where shops.status in ('waiting', 'rejected');
  if not found then raise exception 'not possible'; end if;
  if not exists (select 1 from public.order_emails where kind = 'shop' and created_at > now() - interval '1 hour') then perform public.x_mail_owner(null, 'shop'); end if;
end $$;
create function public.save_pickup(p_address text, p_city text, p_zip text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if btrim(p_address) <> '' and (btrim(p_city) = '' or p_zip !~ '^[0-9]{5}$') then raise exception 'bad address'; end if;
  update public.shops set pickup_address = btrim(p_address), pickup_city = btrim(p_city), pickup_zip = p_zip where user_id = public.x_member();
end $$;
create function public.save_offer(p_product uuid, p_pay int, p_stock int, p_pickup boolean, p_delivery int, p_zips text[], p_shipping int, p_active boolean) returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := public.x_member();
begin
  if not exists (select 1 from public.shops where user_id = me and status = 'approved') then raise exception 'not approved'; end if;
  if exists (select 1 from unnest(coalesce(p_zips, '{}')) z where z is null or z !~ '^[0-9]{5}$') then raise exception 'bad zip'; end if;
  if p_delivery is not null and coalesce(cardinality(p_zips), 0) = 0 then raise exception 'bad zip'; end if;
  if not (coalesce(p_pickup, false) or p_delivery is not null or p_shipping is not null) then raise exception 'pick a way'; end if;
  if (select count(*) from public.offers where shop_id = me) >= 200 then raise exception 'too many'; end if;
  insert into public.offers (shop_id, product_id, pay_cents, stock, pickup, delivery_cents, delivery_zips, shipping_cents, active)
    values (me, p_product, p_pay, p_stock, coalesce(p_pickup, false), p_delivery, coalesce(p_zips, '{}'), p_shipping, coalesce(p_active, true))
    on conflict (shop_id, product_id) do update set pay_cents = excluded.pay_cents, stock = excluded.stock, pickup = excluded.pickup, delivery_cents = excluded.delivery_cents, delivery_zips = excluded.delivery_zips, shipping_cents = excluded.shipping_cents, active = excluded.active;
end $$;
-- The stylist never sees the customer's code, and sees an address only while they need it
create function public.my_shop() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('name', s.name, 'status', s.status, 'payouts_ok', s.payouts_ok and s.stripe_live = (select live from public.shop_settings), 'pickup_address', s.pickup_address, 'pickup_city', s.pickup_city, 'pickup_zip', s.pickup_zip, 'state', s.state, 'owed', s.owed_cents,
    'offers', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'product_id', o.product_id, 'brand_key', p.brand_key, 'product', concat_ws(', ', p.name, nullif(p.shade, ''), nullif(p.size, '')), 'pay', o.pay_cents, 'price', public.x_price(o.pay_cents), 'stock', o.stock, 'pickup', o.pickup, 'delivery', o.delivery_cents, 'zips', o.delivery_zips, 'shipping', o.shipping_cents, 'active', o.active, 'paused', o.paused) order by p.name), '[]') from public.offers o join public.products p on p.id = o.product_id where o.shop_id = s.user_id),
    'orders', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'brand_key', o.brand_key, 'product', o.product, 'quantity', o.quantity, 'method', o.method, 'pay', o.pay_cents * o.quantity + o.fee_cents, 'status', o.status, 'payout', o.payout, 'problem', o.problem, 'tracking', o.tracking, 'paid_at', o.paid_at, 'done_at', o.done_at,
      'person', case when o.status in ('paid', 'accepted', 'ready') then o.person end, 'address', case when o.status in ('paid', 'accepted', 'ready') then o.address end) order by o.paid_at desc), '[]')
      from (select * from public.orders where shop_id = s.user_id and paid_at is not null order by paid_at desc limit 100) o))
  from public.shops s where s.user_id = auth.uid();
$$;
create function public.accept_order(p_order uuid) returns void language plpgsql security definer set search_path = '' as $$
declare o public.orders;
begin
  update public.orders set status = 'accepted', accepted_at = now() where id = p_order and shop_id = public.x_member() and status = 'paid' returning * into o;
  if o.id is null then raise exception 'not possible'; end if;
  perform public.x_mail(o.id, 'accepted', o.customer_id);
end $$;
create function public.decline_order(p_order uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.orders where id = p_order and shop_id = public.x_member() and status in ('paid', 'accepted')) then raise exception 'not possible'; end if;
  perform public.x_refund(p_order, 'The stylist could not fill this order.');
end $$;
-- Ready for pickup, on the way, or shipped (needs a tracking number)
create function public.ready_order(p_order uuid, p_tracking text) returns void language plpgsql security definer set search_path = '' as $$
declare o public.orders;
begin
  update public.orders set status = 'ready', ready_at = now(), tracking = nullif(btrim(coalesce(p_tracking, '')), '')
    where id = p_order and shop_id = public.x_member() and status = 'accepted' and (method <> 'shipping' or btrim(coalesce(p_tracking, '')) ~ '^[A-Za-z0-9 -]{8,40}$') returning * into o;
  if o.id is null then raise exception 'tracking needed'; end if;
  perform public.x_mail(o.id, 'ready', o.customer_id);
end $$;
-- Pickup and delivery finish with the customer's code. Ten wrong tries lock it for the owner to sort out.
create function public.finish_order(p_order uuid, p_code text) returns boolean language plpgsql security definer set search_path = '' as $$
declare o public.orders;
begin
  select * into o from public.orders where id = p_order and shop_id = public.x_member() and status in ('accepted', 'ready') and method <> 'shipping' for update;
  if o.id is null then raise exception 'not possible'; end if;
  if o.code_tries >= 10 then raise exception 'locked'; end if;
  if o.code is distinct from btrim(p_code) then update public.orders set code_tries = code_tries + 1 where id = o.id; return false; end if;
  update public.orders set status = 'done', done_at = now() where id = o.id;
  return true;
end $$;
create function public.returned_order(p_order uuid) returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := public.x_member();
begin
  update public.orders set problem = left(coalesce(problem || ' | ', '') || 'The stylist says the product came back. Please refund.', 700), problem_by = 'stylist'
    where id = p_order and shop_id = me and status = 'done' and coalesce(problem, '') not like '%came back. Please refund.%';
  if not found then raise exception 'not possible'; end if;
  perform public.x_mail_owner(p_order, 'problem');
end $$;

-- ── for the owner, with the two-step code ──
create function public.owner_shop() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.x_admin();
  return jsonb_build_object('settings', (select to_jsonb(t) - 'one_row' from public.shop_settings t),
    'shops', (select coalesce(jsonb_agg(jsonb_build_object('id', s.user_id, 'name', s.name, 'person', s.person, 'license', s.license_number, 'state', s.state, 'status', s.status, 'payouts_ok', s.payouts_ok, 'owed', s.owed_cents) order by s.status = 'waiting' desc, s.created_at desc), '[]') from public.shops s),
    'offers', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'shop', s.name, 'product', p.name, 'brand_key', p.brand_key, 'pay', o.pay_cents, 'price', public.x_price(o.pay_cents), 'stock', o.stock, 'paused', o.paused) order by s.name, p.name), '[]') from public.offers o join public.shops s on s.user_id = o.shop_id join public.products p on p.id = o.product_id where o.active),
    'unsent', (select count(*) from public.order_emails where sent_at is null and created_at < now() - interval '10 minutes'),
    'orders', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'shop', s.name, 'brand_key', o.brand_key, 'product', o.product, 'quantity', o.quantity, 'method', o.method, 'pay', o.pay_cents * o.quantity + o.fee_cents, 'item', o.item_cents, 'fee', o.fee_cents, 'tax', o.tax_cents, 'total', o.total_cents, 'status', o.status, 'payout', o.payout, 'problem', o.problem, 'disputed', o.disputed, 'live', o.live, 'tracking', o.tracking, 'paid_at', o.paid_at,
      'late', o.status = 'accepted' and o.accepted_at < now() - interval '7 days', 'release_on', o.done_at + interval '7 days',
      'can_release', o.status = 'done' and o.payout in ('none', 'failed') and o.problem is null and not o.disputed and o.done_at < now() - interval '7 days') order by o.paid_at desc), '[]')
      from (select * from public.orders where paid_at is not null order by paid_at desc limit 200) o join public.shops s on s.user_id = o.shop_id));
end $$;
create function public.save_shop_settings(p_percent int, p_min int, p_open boolean, p_tax boolean) returns void language plpgsql security definer set search_path = '' as $$
begin perform public.x_admin(); update public.shop_settings set markup_percent = p_percent, min_markup_cents = p_min, open = p_open and p_percent is not null, tax_on = p_tax where one_row; end $$;
create function public.set_shop_status(p_shop uuid, p_status text) returns void language plpgsql security definer set search_path = '' as $$
begin perform public.x_admin(); update public.shops set status = p_status where user_id = p_shop; if p_status in ('approved', 'rejected') then perform public.x_mail(null, 'shop_' || p_status, p_shop); end if; end $$;
create function public.pause_offer(p_offer uuid, p_paused boolean) returns void language plpgsql security definer set search_path = '' as $$
begin perform public.x_admin(); update public.offers set paused = p_paused where id = p_offer; end $$;
create function public.solve_problem(p_order uuid) returns void language plpgsql security definer set search_path = '' as $$
begin perform public.x_admin(); update public.orders set problem = null, problem_by = null, code_tries = 0 where id = p_order; end $$;
-- For when the customer has the product but never gave the code. The 7-day wait still starts from here.
create function public.owner_done(p_order uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.x_admin();
  update public.orders set status = 'done', done_at = now() where id = p_order and status in ('accepted', 'ready');
  if not found then raise exception 'not possible'; end if;
end $$;
create function public.owner_refund(p_order uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.x_admin();
  if exists (select 1 from public.orders where id = p_order and disputed) then raise exception 'disputed'; end if; -- the bank decides, so never pay twice
  perform public.x_refund(p_order, 'Refunded by BackBar Detox.');
end $$;
-- Locks the order for payment. Money owed from an earlier refund is taken off first.
create function public.owner_release(p_order uuid) returns void language plpgsql security definer set search_path = '' as $$
declare o public.orders; due int; debt int;
begin
  perform public.x_admin();
  select * into o from public.orders where id = p_order for update;
  if o.payout = 'releasing' then return; end if; -- pressed again: the helper finds out what happened to the first try
  if o.id is null or o.status <> 'done' or o.payout not in ('none', 'failed') or o.problem is not null or o.disputed or o.done_at > now() - interval '7 days' then raise exception 'not yet'; end if;
  due := o.pay_cents * o.quantity + o.fee_cents;
  select least(owed_cents, due) into debt from public.shops where user_id = o.shop_id for update;
  update public.shops set owed_cents = owed_cents - debt where user_id = o.shop_id;
  update public.orders set payout = 'releasing', payout_cents = due - debt, debt_cents = debt, payout_at = now() where id = p_order;
end $$;

-- ── for the helpers in api/, with the password ──
create function public.shop_order(p_password text, p_order uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.x_helper(p_password);
  return (select to_jsonb(o) - 'code' || jsonb_build_object('shop_account', s.stripe_account, 'shop_live', s.stripe_live, 'shop_name', s.name,
    'pickup_to', jsonb_build_object('line1', s.pickup_address, 'line2', '', 'city', s.pickup_city, 'state', s.state, 'zip', s.pickup_zip), 'customer_email', u.email)
    from public.orders o join public.shops s on s.user_id = o.shop_id left join auth.users u on u.id = o.customer_id where o.id = p_order);
end $$;
create function public.shop_session(p_password text, p_order uuid, p_session text) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.x_helper(p_password);
  update public.orders set stripe_session = p_session where id = p_order and status = 'awaiting' and stripe_session is null;
  if not found then raise exception 'not possible'; end if;
end $$;
-- Stripe says the payment page closed, or it could not be opened
create function public.shop_expired(p_password text, p_order uuid) returns void language plpgsql security definer set search_path = '' as $$
declare o public.orders;
begin
  perform public.x_helper(p_password);
  update public.orders set status = 'expired' where id = p_order and status = 'awaiting' returning * into o;
  if o.id is not null and o.stock_held then
    update public.offers set stock = least(999, stock + o.quantity) where id = o.offer_id;
    update public.orders set stock_held = false where id = o.id;
  end if;
end $$;
-- Stripe says it was paid. Returns 'paid', 'seen' (already handled) or 'refund' (too late and sold out, or the amounts are wrong).
create function public.shop_paid(p_password text, p_order uuid, p_session text, p_payment text, p_charge text, p_subtotal int, p_tax int, p_total int, p_live boolean) returns text language plpgsql security definer set search_path = '' as $$
declare o public.orders; good boolean;
begin
  perform public.x_helper(p_password);
  select * into o from public.orders where id = p_order for update;
  if o.id is null or o.live is distinct from p_live or (o.stripe_session is not null and o.stripe_session is distinct from p_session) then raise exception 'does not match'; end if;
  if o.status not in ('awaiting', 'expired') then return 'seen'; end if;
  good := p_subtotal = o.item_cents * o.quantity + o.fee_cents and p_total = p_subtotal + p_tax and p_tax >= 0;
  if good and not o.stock_held then
    update public.offers set stock = stock - o.quantity where id = o.offer_id and stock >= o.quantity;
    good := found;
    if good then o.stock_held := true; end if;
  end if;
  update public.orders set status = 'paid', stripe_session = p_session, stripe_payment = p_payment, stripe_charge = p_charge, tax_cents = p_tax, total_cents = p_total, paid_at = now(), stock_held = o.stock_held where id = o.id;
  if not good then perform public.x_refund(o.id, 'Sorry, this sold out before your payment arrived.'); return 'refund'; end if;
  perform public.x_mail(o.id, 'new_order', o.shop_id);
  perform public.x_mail(o.id, 'paid', o.customer_id);
  return 'paid';
end $$;
-- p_back: null = the stylist was never paid, 'taken_back' or 'owed'
create function public.shop_refunded(p_password text, p_order uuid, p_back text) returns void language plpgsql security definer set search_path = '' as $$
declare o public.orders;
begin
  perform public.x_helper(p_password);
  update public.orders set status = 'refunded', payout = coalesce(p_back, payout) where id = p_order and status = 'refunding' returning * into o;
  if o.id is null then return; end if;
  -- what they really received (payout) or had taken off an old debt (debt) must be made good again
  update public.shops set owed_cents = owed_cents + case when p_back = 'owed' then coalesce(o.payout_cents, 0) + o.debt_cents when p_back = 'taken_back' then o.debt_cents else 0 end where user_id = o.shop_id;
  perform public.x_mail(o.id, 'refunded', o.customer_id);
  perform public.x_mail(o.id, 'refunded_shop', o.shop_id);
end $$;
create function public.shop_released(p_password text, p_order uuid, p_transfer text) returns void language plpgsql security definer set search_path = '' as $$
declare o public.orders;
begin
  perform public.x_helper(p_password);
  update public.orders set payout = 'released', stripe_transfer = p_transfer where id = p_order and payout = 'releasing' returning * into o;
  if o.id is not null then perform public.x_mail(o.id, 'released', o.shop_id); end if;
end $$;
-- Stripe clearly refused the payment, so it can be tried again
create function public.shop_release_failed(p_password text, p_order uuid) returns void language plpgsql security definer set search_path = '' as $$
declare o public.orders;
begin
  perform public.x_helper(p_password);
  update public.orders set payout = 'failed', payout_tries = payout_tries + 1 where id = p_order and payout = 'releasing' returning * into o;
  if o.id is not null then
    update public.shops set owed_cents = owed_cents + o.debt_cents where user_id = o.shop_id;
    update public.orders set debt_cents = 0 where id = o.id;
  end if;
end $$;
create function public.shop_disputed(p_password text, p_payment text, p_open boolean) returns void language plpgsql security definer set search_path = '' as $$
declare o public.orders;
begin
  perform public.x_helper(p_password);
  update public.orders set disputed = p_open where stripe_payment = p_payment returning * into o;
  if o.id is not null and p_open then perform public.x_mail_owner(o.id, 'disputed'); end if;
end $$;
-- Someone refunded it on Stripe's own site
create function public.shop_refund_seen(p_password text, p_payment text) returns uuid language plpgsql security definer set search_path = '' as $$
declare o public.orders;
begin
  perform public.x_helper(p_password);
  select * into o from public.orders where stripe_payment = p_payment;
  if o.id is null or o.status = 'refunded' then return null; end if;
  if o.status <> 'refunding' then perform public.x_refund(o.id, 'Refunded by BackBar Detox.'); end if;
  return o.id;
end $$;
create function public.shop_event_new(p_password text, p_event text) returns boolean language plpgsql security definer set search_path = '' as $$
begin perform public.x_helper(p_password); return not exists (select 1 from public.stripe_events where id = p_event); end $$;
create function public.shop_event_done(p_password text, p_event text) returns void language plpgsql security definer set search_path = '' as $$
begin perform public.x_helper(p_password); insert into public.stripe_events (id) values (p_event) on conflict do nothing; end $$;
create function public.shop_account(p_password text, p_user uuid, p_account text, p_live boolean, p_ok boolean) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform public.x_helper(p_password);
  if p_account is not null then update public.shops set stripe_account = p_account, stripe_live = p_live, payouts_ok = p_ok where user_id = p_user and (stripe_account is null or stripe_account = p_account or stripe_live is distinct from p_live); end if;
  return (select jsonb_build_object('account', s.stripe_account, 'live', s.stripe_live, 'status', s.status, 'email', u.email) from public.shops s join auth.users u on u.id = s.user_id where s.user_id = p_user);
end $$;
-- Once a day: refund what nobody accepted, finish what was left half done, forget old addresses
create function public.shop_daily(p_password text, p_live boolean) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  perform public.x_helper(p_password);
  for r in select id from public.orders where status = 'paid' and live = p_live and paid_at < now() - interval '2 days' loop perform public.x_refund(r.id, 'The stylist did not answer in time.'); end loop;
  for r in select id, offer_id, quantity from public.orders where status = 'awaiting' and stripe_session is null and created_at < now() - interval '10 minutes' for update loop
    update public.orders set status = 'expired', stock_held = false where id = r.id; update public.offers set stock = least(999, stock + r.quantity) where id = r.offer_id; end loop;
  update public.orders set status = 'done', done_at = now() where status = 'ready' and method = 'shipping' and live = p_live and ready_at < now() - interval '10 days' and problem is null;
  for r in select id from public.orders o where status = 'accepted' and accepted_at < now() - interval '7 days' and not exists (select 1 from public.order_emails e where e.order_id = o.id and e.kind = 'late') loop perform public.x_mail_owner(r.id, 'late'); end loop;
  update public.orders set address = null, person = '' where person <> '' and status in ('refunded', 'expired', 'done') and created_at < now() - interval '90 days';
  delete from public.orders where status = 'expired' and created_at < now() - interval '30 days';
  delete from public.stripe_events where seen_at < now() - interval '60 days';
  return jsonb_build_object('refunding', (select coalesce(jsonb_agg(id), '[]') from (select id from public.orders where status = 'refunding' and live = p_live limit 20) x),
    'releasing', (select coalesce(jsonb_agg(id), '[]') from (select id from public.orders where payout = 'releasing' and live = p_live and payout_at < now() - interval '10 minutes' limit 20) x),
    'waiting', (select coalesce(jsonb_agg(id), '[]') from (select id from public.orders where status = 'awaiting' and stripe_session is not null and live = p_live and created_at < now() - interval '40 minutes' limit 20) x));
end $$;
create function public.shop_next_emails(p_password text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare batch jsonb;
begin
  perform public.x_helper(p_password);
  with next as (select id from public.order_emails where sent_at is null and tries < 5 and (claimed_at is null or claimed_at < now() - interval '10 minutes') order by id limit 10 for update skip locked),
    mine as (update public.order_emails e set claimed_at = now(), tries = tries + 1 from next where e.id = next.id returning e.*)
    select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'kind', m.kind, 'to', u.email, 'product', o.product, 'quantity', o.quantity, 'method', o.method, 'order', left(o.id::text, 8))), '[]') into batch
    from mine m join auth.users u on u.id = m.recipient left join public.orders o on o.id = m.order_id;
  return batch;
end $$;
create function public.shop_email_sent(p_password text, p_id bigint) returns void language plpgsql security definer set search_path = '' as $$
begin perform public.x_helper(p_password); update public.order_emails set sent_at = now() where id = p_id; end $$;

-- ── who may run what ──
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig, p.proname as n from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'x\_%' or p.proname like 'shop\_%' or p.proname in
    ('product_offers', 'start_order', 'my_orders', 'report_order', 'got_order', 'apply_shop', 'save_pickup', 'save_offer', 'my_shop', 'accept_order', 'decline_order', 'ready_order', 'finish_order', 'returned_order', 'owner_shop', 'save_shop_settings', 'set_shop_status', 'pause_offer', 'solve_problem', 'owner_done', 'owner_refund', 'owner_release'))
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.n like 'shop\_%' then execute format('grant execute on function %s to anon', f.sig);
    elsif f.n = 'product_offers' then execute format('grant execute on function %s to anon, authenticated', f.sig);
    elsif f.n not like 'x\_%' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
