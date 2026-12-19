-- Run against an isolated schema with the review and redemption migrations.
begin;
do $$
declare
  source_order uuid;
  second_order uuid;
  code uuid;
  award uuid;
  parcel uuid;
  arrival timestamptz := now();
  offsets integer[];
begin
  insert into public.orders(customer_email, total, status) values ('buyer@example.invalid',1250,'paid') returning id into source_order;
  insert into public.shipments(order_ref,web_order_id) values ('fixture',source_order) returning id into parcel;
  -- Replay an already confirmed delivery timestamp without manufacturing packing records.
  update public.shipments set delivered_at=arrival where id=parcel;
  update public.shipments set delivered_at=arrival where id=parcel;
  select array_agg(extract(day from due_at-arrival)::integer order by due_at) into offsets
  from public.post_order_touchpoints where order_id=source_order;
  if offsets is distinct from array[0,3,7,14,21] then raise exception 'delivery replay failed'; end if;

  insert into public.customer_reviews(display_name,email,rating,review,order_id,verified_purchase,consent_publish)
  values ('Buyer','buyer@example.invalid',1,'Synthetic verified review',source_order,true,true) returning id into award;
  update public.customer_reviews set status='published' where id=award;
  select id into strict code from public.store_credit_ledger where review_id=award;
  if not exists(select from public.email_outbox where payload->>'text' like '%'||code::text||'%') then raise exception 'missing claim code'; end if;
  begin
    insert into public.orders(customer_email,total,status,review_credit_id) values ('other@example.invalid',1220,'pending',code);
    raise exception 'wrong owner accepted';
  exception when sqlstate 'P0030' then null; end;
  insert into public.orders(customer_email,total,status,review_credit_id) values ('buyer@example.invalid',1220,'pending',code) returning id into second_order;
  begin
    insert into public.orders(customer_email,total,status,review_credit_id) values ('buyer@example.invalid',1220,'pending',code);
    raise exception 'duplicate reservation accepted';
  exception when unique_violation then null; end;
  if (select count(*) from public.store_credit_ledger where order_id=second_order and delta_zar=-30)<>1 then raise exception 'incorrect debit count'; end if;
  update public.orders set status='cancelled' where id=second_order;
  insert into public.orders(customer_email,total,status,review_credit_id) values ('buyer@example.invalid',1220,'pending',code);
  if (select sum(delta_zar) from public.store_credit_ledger where customer_email='buyer@example.invalid')<>0 then raise exception 'incorrect closing balance'; end if;
end $$;
rollback;
