-- Post-order onboarding (vial guides, supply checks, honest-review store credit).
-- Mirrors supabase/schemas/public/post_order_onboarding.sql plus column additions in
-- supabase/schemas/public/tables/{checkout_consents,customer_reviews}.sql.

alter table public.checkout_consents add column whatsapp_consent boolean not null default false;

alter table public.customer_reviews
  add column order_id uuid references public.orders(id) on delete set null,
  add column product_slug text,
  add column store_credit_zar numeric(10,2) not null default 0;
alter table public.customer_reviews
  add constraint customer_reviews_product_slug_check check (product_slug is null or product_slug ~ '^[a-z0-9-]{1,80}$'),
  add constraint customer_reviews_store_credit_zar_check check (store_credit_zar >= 0);
create unique index customer_reviews_one_per_order_product on public.customer_reviews (order_id, coalesce(product_slug, '')) where order_id is not null;
grant select (store_credit_zar, product_slug) on public.customer_reviews to anon, authenticated;
comment on table public.customer_reviews is 'First-party customer review submissions. Public UI shows published rows only; verified_purchase is set only after internal order checks. Order-linked reviews earn R30 store credit on publication regardless of rating; store_credit_zar is shown with the review. Moderate for authenticity and abuse only, never for rating.';

create table public.post_order_touchpoints (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  touchpoint text not null check (touchpoint in ('delivered_guide','day3_checkin','day7_plan','review_invite','supply_check','supply_reminder')),
  product_slug text check (product_slug is null or product_slug ~ '^[a-z0-9-]{1,80}$'),
  sequence integer not null default 1 check (sequence between 1 and 50),
  due_at timestamptz not null,
  status text not null default 'scheduled' check (status in ('scheduled','sent','skipped','cancelled','failed')),
  email_status text check (email_status is null or char_length(email_status) <= 80),
  whatsapp_status text check (whatsapp_status is null or char_length(whatsapp_status) <= 80),
  whatsapp_message_id text check (whatsapp_message_id is null or char_length(whatsapp_message_id) <= 200),
  attempt_count integer not null default 0,
  last_error text check (last_error is null or char_length(last_error) <= 500),
  processed_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index post_order_touchpoints_key on public.post_order_touchpoints (order_id, touchpoint, coalesce(product_slug, ''), sequence);
create index post_order_touchpoints_due on public.post_order_touchpoints (due_at) where status = 'scheduled';
alter table public.post_order_touchpoints enable row level security;
revoke all on public.post_order_touchpoints from public, anon, authenticated;
grant all on public.post_order_touchpoints to service_role;
comment on table public.post_order_touchpoints is 'Scheduled post-order messages per order. Delivery-timed rows come from shipments.delivered_at; supply reminders only from a customer answer.';

create table public.supply_check_responses (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  product_slug text not null check (product_slug ~ '^[a-z0-9-]{1,80}$'),
  answer text not null check (answer in ('more_than_4_weeks','two_to_4_weeks','under_2_weeks','reorder_now')),
  channel text not null default 'email' check (channel in ('email','whatsapp')),
  next_action text not null check (next_action in ('reask','remind','reorder')),
  next_at timestamptz,
  answered_at timestamptz not null default now()
);
create index supply_check_responses_order_idx on public.supply_check_responses (order_id, product_slug, answered_at desc);
alter table public.supply_check_responses enable row level security;
revoke all on public.supply_check_responses from public, anon, authenticated;
grant all on public.supply_check_responses to service_role;
comment on table public.supply_check_responses is 'Customer answers to "how much do you have left?". The only source of run-out timing.';

create table public.store_credit_ledger (
  id uuid primary key default gen_random_uuid(),
  customer_email text not null check (customer_email = lower(customer_email) and char_length(customer_email) between 3 and 320),
  user_id uuid references auth.users(id) on delete set null,
  delta_zar numeric(10,2) not null check (delta_zar <> 0),
  reason text not null check (reason in ('honest_review','redeemed','reversed','manual')),
  review_id uuid unique references public.customer_reviews(id) on delete restrict,
  order_id uuid references public.orders(id) on delete set null,
  note text check (note is null or char_length(note) <= 300),
  created_at timestamptz not null default now(),
  check (reason <> 'honest_review' or (review_id is not null and order_id is not null and delta_zar > 0))
);
create unique index store_credit_one_review_credit_per_order on public.store_credit_ledger (order_id) where reason = 'honest_review';
create index store_credit_ledger_email_idx on public.store_credit_ledger (customer_email, created_at desc);
alter table public.store_credit_ledger enable row level security;
revoke all on public.store_credit_ledger from public, anon, authenticated;
grant all on public.store_credit_ledger to service_role;
grant select on public.store_credit_ledger to authenticated;
create policy "store_credit_owner_or_admin_select" on public.store_credit_ledger
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.has_role((select auth.uid()), 'admin'::public.app_role)));
comment on table public.store_credit_ledger is 'Store credit in ZAR keyed by order email so guests are included. Not yet redeemable at checkout.';

create or replace function public.get_store_credit_balance(p_email text)
returns numeric language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role'
     and lower(coalesce((select auth.jwt() ->> 'email'), '')) <> lower(coalesce(p_email, ''))
     and not public.has_role((select auth.uid()), 'admin'::public.app_role) then
    raise exception 'Not allowed';
  end if;
  return coalesce((select sum(delta_zar) from public.store_credit_ledger where customer_email = lower(p_email)), 0);
end $$;
revoke all on function public.get_store_credit_balance(text) from public, anon;
grant execute on function public.get_store_credit_balance(text) to authenticated, service_role;

create or replace function public.schedule_post_order_touchpoints()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.web_order_id is null or new.delivered_at is null then return new; end if;
  if tg_op = 'UPDATE' and old.delivered_at is not null then return new; end if;
  insert into public.post_order_touchpoints (order_id, touchpoint, due_at)
  select new.web_order_id, s.touchpoint, new.delivered_at + make_interval(days => s.offset_days)
  from (values ('delivered_guide', 0), ('day3_checkin', 3), ('day7_plan', 7), ('review_invite', 14), ('supply_check', 21)) as s(touchpoint, offset_days)
  where new.delivered_at + make_interval(days => s.offset_days) > now() - interval '2 days'
  on conflict do nothing;
  return new;
end $$;
revoke all on function public.schedule_post_order_touchpoints() from public, anon, authenticated;

create trigger trg_schedule_post_order_touchpoints
  after insert or update of status, delivered_at on public.shipments
  for each row execute function public.schedule_post_order_touchpoints();

create or replace function public.issue_honest_review_credit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  o record;
begin
  if new.status <> 'published' or old.status = 'published' or new.order_id is null or not new.verified_purchase then
    return new;
  end if;
  select id, user_id, lower(customer_email) as email, customer_name into o from public.orders where id = new.order_id;
  if o.id is null or o.email is null then return new; end if;
  insert into public.store_credit_ledger (customer_email, user_id, delta_zar, reason, review_id, order_id)
  values (o.email, o.user_id, 30, 'honest_review', new.id, new.order_id)
  on conflict do nothing;
  if found then
    new.store_credit_zar := 30;
    insert into public.email_outbox (user_id, recipient_email, template, payload, idempotency_key, status, send_at)
    values (o.user_id, o.email, 'review_credit_issued', jsonb_build_object(
      'order_id', new.order_id, 'review_id', new.id,
      'subject', 'Thank you for your review: R30 store credit added',
      'text', concat_ws(E'\n',
        'Hi' || coalesce(' ' || split_part(o.customer_name, ' ', 1), '') || ',', '',
        'Thank you for your honest review. It is now published on our website, marked "Received R30 store credit".', '',
        'We have added R30 store credit to your account for your next order. Reply to this email if you have any questions.', '',
        '— Peptide South Africa')
    ), 'review_credit:' || new.id::text, 'queued', now())
    on conflict do nothing;
  end if;
  return new;
end $$;
revoke all on function public.issue_honest_review_credit() from public, anon, authenticated;

create trigger trg_issue_honest_review_credit
  before update of status on public.customer_reviews
  for each row execute function public.issue_honest_review_credit();
