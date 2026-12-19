alter table public.orders add column review_credit_id uuid;
-- Service-only suppression list. A new order cannot clear a STOP.
create table public.whatsapp_suppressions (
  phone text primary key check (phone ~ '^27[6-8][0-9]{8}$'),
  stopped_at timestamptz not null default now()
);
alter table public.whatsapp_suppressions enable row level security;
revoke all on public.whatsapp_suppressions from public, anon, authenticated;
grant select, insert on public.whatsapp_suppressions to service_role;

create function public.whatsapp_is_suppressed(p_phone text)
returns boolean language sql stable set search_path='' as $$
  select exists(select from public.whatsapp_suppressions where phone=p_phone)
    or exists(select from public.psa_customers where phone_opt_out and
      regexp_replace(regexp_replace(phone,'[^0-9]','','g'),'^0','27')=p_phone)
$$;
revoke all on function public.whatsapp_is_suppressed(text) from public,anon,authenticated;
grant execute on function public.whatsapp_is_suppressed(text) to service_role;

-- The emailed claim code identifies a private credit ledger entry. The store
-- checks the order email as well. Reserve the credit in the order transaction.
create unique index orders_one_active_review_credit on public.orders(review_credit_id)
  where review_credit_id is not null and status not in ('cancelled','canceled','failed','voided','refunded');

create function public.record_review_credit_use() returns trigger language plpgsql set search_path='' as $$
declare owner_email text;
begin
  if new.review_credit_id is null then return new; end if;
  if tg_op='INSERT' then
    select customer_email into owner_email from public.store_credit_ledger
    where id=new.review_credit_id and reason='honest_review' and delta_zar=30 for update;
    if owner_email is null or owner_email is distinct from lower(new.customer_email) then
      raise exception 'Credit unavailable' using errcode='P0030';
    end if;
    insert into public.store_credit_ledger(customer_email,user_id,delta_zar,reason,order_id)
    values(owner_email,new.user_id,-30,'redeemed',new.id);
  elsif new.status in ('cancelled','canceled','failed','voided','refunded')
    and old.status not in ('cancelled','canceled','failed','voided','refunded') then
    insert into public.store_credit_ledger(customer_email,user_id,delta_zar,reason,order_id)
    values(lower(new.customer_email),new.user_id,30,'reversed',new.id);
  elsif old.status in ('cancelled','canceled','failed','voided','refunded') and new.status not in ('cancelled','canceled','failed','voided','refunded') then
    raise exception 'Create a new order after a credit reservation is released';
  end if;
  return new;
end $$;
create trigger record_review_credit_use after insert or update of status on public.orders
for each row execute function public.record_review_credit_use();
create or replace function public.issue_honest_review_credit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  o record;
  credit_id uuid;
begin
  if new.status <> 'published' or old.status = 'published' or new.order_id is null or not new.verified_purchase then
    return new;
  end if;
  select id, user_id, lower(customer_email) as email, customer_name into o from public.orders where id = new.order_id;
  if o.id is null or o.email is null then return new; end if;
  insert into public.store_credit_ledger (customer_email, user_id, delta_zar, reason, review_id, order_id)
  values (o.email, o.user_id, 30, 'honest_review', new.id, new.order_id)
  on conflict do nothing returning id into credit_id;
  if found then
    new.store_credit_zar := 30;
    insert into public.email_outbox (user_id, recipient_email, template, payload, idempotency_key, status, send_at)
    values (o.user_id, o.email, 'review_credit_issued', jsonb_build_object(
      'order_id', new.order_id, 'review_id', new.id,
      'subject', 'Thank you for your review: R30 store credit added',
      'text', concat_ws(E'\n',
        'Hi' || coalesce(' ' || split_part(o.customer_name, ' ', 1), '') || ',', '',
        'Thank you for your honest review. It is now published on our website, marked "Received R30 store credit".', '',
        'Use this private R30 code at checkout with the email address that received it: ' || credit_id::text || '. Keep this code private.', '',
        '— Peptide South Africa')
    ), 'review_credit:' || new.id::text, 'queued', now())
    on conflict do nothing;
  end if;
  return new;
end $$;
revoke all on function public.issue_honest_review_credit() from public, anon, authenticated;

