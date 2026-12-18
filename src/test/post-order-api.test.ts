import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import supplyCheck from '../../api/supply-check';
import orderReview from '../../api/order-review';
import { signLifecycleToken } from '../../supabase/functions/_shared/post-order';

type Op = { table: string; op: string; value?: unknown; filters: [string, unknown][] };

const db = vi.hoisted(() => ({
  ops: [] as Op[],
  rows: {} as Record<string, unknown>,
  lists: {} as Record<string, unknown[]>,
  insertError: null as null | { code: string; message: string },
  rpc: vi.fn(async () => ({ data: true, error: null })),
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    rpc: db.rpc,
    from(table: string) {
      const op: Op = { table, op: 'select', filters: [] };
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: (c: string, v: unknown) => { op.filters.push([c, v]); return chain; },
        in: (c: string, v: unknown) => { op.filters.push([c, v]); return chain; },
        order: () => chain,
        limit: () => chain,
        insert: (value: unknown) => { op.op = 'insert'; op.value = value; db.ops.push(op); return chain; },
        update: (value: unknown) => { op.op = 'update'; op.value = value; db.ops.push(op); return chain; },
        maybeSingle: async () => ({ data: db.rows[table] ?? null, error: null }),
        then: (resolve: (v: unknown) => unknown) =>
          Promise.resolve(op.op === 'insert' ? { error: db.insertError } : op.op === 'update' ? { error: null } : { data: db.lists[table] ?? [], error: null }).then(resolve),
      };
      return chain;
    },
  }),
}));

const ORDER_ID = '7f0c2a52-8a51-4b9e-9a77-2f0d5d0e8a11';
const SECRET = 'l'.repeat(40);
const order = {
  id: ORDER_ID, customer_email: 'Thandi@Example.com', customer_name: 'Thandi Mokoena', public_ref: 'PSA-261218-X',
  order_items: [{ kind: 'item', slug: 'rt3-reta', name: 'GGG-3' }, { kind: 'item', slug: 'bpc-tb500-blend', name: 'Blend' }],
};

beforeEach(() => {
  vi.stubEnv('SUPABASE_URL', 'https://supabase.example.invalid');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service');
  vi.stubEnv('LIFECYCLE_LINK_SECRET', SECRET);
  db.ops = []; db.rows = { orders: order, psa_orders: { payment_reference: 'PSA-AB12CD' } }; db.lists = {}; db.insertError = null;
});
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });

const post = (handler: (r: Request) => Promise<Response>, body: unknown) =>
  handler(new Request('https://www.peptide-south-africa.com/api/x', { method: 'POST', body: JSON.stringify(body) }));

describe('supply-check API', () => {
  it('rejects unsigned or wrong-purpose links', async () => {
    expect((await post(supplyCheck, { token: 'nope', answer: 'under_2_weeks' })).status).toBe(404);
    const reviewToken = await signLifecycleToken({ orderId: ORDER_ID, productSlug: 'rt3-reta', purpose: 'review' }, SECRET);
    expect((await post(supplyCheck, { token: reviewToken, answer: 'under_2_weeks' })).status).toBe(404);
  });

  it('returns the product question when no answer is given yet', async () => {
    const token = await signLifecycleToken({ orderId: ORDER_ID, productSlug: 'rt3-reta', purpose: 'supply' }, SECRET);
    expect(await (await post(supplyCheck, { token })).json()).toEqual({ product: { slug: 'rt3-reta', name: 'GGG-3 10 mg' } });
    expect(db.ops).toHaveLength(0);
  });

  it('records the answer and schedules a reminder only from it', async () => {
    const token = await signLifecycleToken({ orderId: ORDER_ID, productSlug: 'rt3-reta', purpose: 'supply' }, SECRET);
    const res = await post(supplyCheck, { token, answer: 'two_to_4_weeks' });
    const body = await res.json();
    expect(body).toMatchObject({ action: 'remind', product: { slug: 'rt3-reta' } });
    const inserts = db.ops.filter((o) => o.op === 'insert');
    expect(inserts.map((o) => o.table)).toEqual(['supply_check_responses', 'post_order_touchpoints']);
    expect(inserts[0].value).toMatchObject({ answer: 'two_to_4_weeks', next_action: 'remind', product_slug: 'rt3-reta' });
    expect(inserts[1].value).toMatchObject({ touchpoint: 'supply_reminder', product_slug: 'rt3-reta', sequence: 1 });
    const due = new Date((inserts[1].value as { due_at: string }).due_at).getTime() - Date.now();
    expect(Math.round(due / 86400000)).toBe(10);
    expect(db.ops.find((o) => o.op === 'update')?.value).toMatchObject({ status: 'cancelled' });
  });

  it('sends “reorder now” straight to the exact product without scheduling', async () => {
    const token = await signLifecycleToken({ orderId: ORDER_ID, productSlug: 'bpc-tb500-blend', purpose: 'supply' }, SECRET);
    const body = await (await post(supplyCheck, { token, answer: 'reorder_now' })).json();
    expect(body.reorderUrl).toBe('https://www.peptide-south-africa.com/product/bpc-tb500-blend?utm_source=psa_lifecycle&utm_medium=email&utm_campaign=reorder_bpc-tb500-blend');
    expect(db.ops.filter((o) => o.table === 'post_order_touchpoints' && o.op === 'insert')).toHaveLength(0);
  });

  it('fails closed without the link secret', async () => {
    vi.stubEnv('LIFECYCLE_LINK_SECRET', '');
    expect((await post(supplyCheck, { token: 'x' })).status).toBe(503);
  });
});

describe('verified review API', () => {
  const valid = { rating: 2, review: 'Delivery was slow but the guide was clear.', displayName: 'Thandi M', consentPublish: true, honest: true };

  it('loads the products from the order for the review form', async () => {
    const token = await signLifecycleToken({ orderId: ORDER_ID, productSlug: null, purpose: 'review' }, SECRET);
    expect(await (await post(orderReview, { token, action: 'context' })).json()).toEqual({
      firstName: 'Thandi', products: [{ slug: 'rt3-reta', name: 'GGG-3 10 mg' }, { slug: 'bpc-tb500-blend', name: 'BPC/TB-500 Blend 10 mg' }], reviewed: [],
    });
  });

  it('queues an honest low-rating review as a verified, order-linked submission', async () => {
    const token = await signLifecycleToken({ orderId: ORDER_ID, productSlug: null, purpose: 'review' }, SECRET);
    const res = await post(orderReview, { token, productSlug: 'rt3-reta', ...valid });
    expect(res.status).toBe(200);
    const insert = db.ops.find((o) => o.table === 'customer_reviews' && o.op === 'insert')!.value;
    expect(insert).toMatchObject({
      email: 'thandi@example.com', order_id: ORDER_ID, product_slug: 'rt3-reta', rating: 2,
      verified_purchase: true, status: 'pending', order_ref: 'PSA-AB12CD', product_type: 'GGG-3 10 mg',
    });
  });

  it('requires the honesty and publication confirmations', async () => {
    const token = await signLifecycleToken({ orderId: ORDER_ID, productSlug: null, purpose: 'review' }, SECRET);
    expect((await post(orderReview, { token, ...valid, honest: false })).status).toBe(400);
    expect((await post(orderReview, { token, ...valid, consentPublish: false })).status).toBe(400);
  });

  it('allows one review per product per order', async () => {
    db.insertError = { code: '23505', message: 'duplicate' };
    const token = await signLifecycleToken({ orderId: ORDER_ID, productSlug: null, purpose: 'review' }, SECRET);
    expect((await post(orderReview, { token, productSlug: 'rt3-reta', ...valid })).status).toBe(409);
  });
});
