-- Counts recorded in the CRM. Empty denominators mean coverage is unknown.
select count(*) as confirmed_crm_deliveries,
       count(o.id) filter (where nullif(trim(p.tracking_number),'') is not null) as matched_with_waybill
from public.psa_orders p left join public.orders o on o.id=p.unified_order_id
where p.delivered_at is not null;

select count(*) as paid_credit_orders, coalesce(sum(-l.delta_zar),0) as credit_applied_zar
from public.store_credit_ledger l join public.orders o on o.id=l.order_id
where l.reason='redeemed' and o.status='paid';
