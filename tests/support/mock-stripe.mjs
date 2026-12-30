// Local stand-in for Stripe (never deployed): tests/unit/stripe.test.ts and tests/e2e/stripe.spec.ts.
// Keeps products, customers, payment pages, subscriptions and invoices in memory, answers the calls
// features/billing/server/stripe.ts makes in the shape of API version 2026-12-16.endive, refuses fields it
// doesn't know, and sends signed notices to the webhook as Stripe does.
//   GET  /pay/<session>            the payment page (its button pays)
//   POST /test/pay/<session>       pays it
//   POST /test/expire/<session>    lets it expire
//   POST /test/renew/<sub>[?fail]  a month passes: the next charge is paid, or refused
//   POST /test/end/<sub>           the subscription ends (after its last failed charge)
//   GET  /test/state               everything, for assertions
//
//   MOCK_STRIPE_PORT=55060 MOCK_STRIPE_WEBHOOK=http://127.0.0.1:3200/api/billing/stripe/webhook \
//     node tests/support/mock-stripe.mjs
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';

export const MOCK_KEY = 'rk_test_mock';
export const MOCK_WEBHOOK_SECRET = 'whsec_mock';
const MONTH = 30 * 86_400;

export const sign = (raw, secret = MOCK_WEBHOOK_SECRET, t = Math.floor(Date.now() / 1000)) =>
  `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}`;

const SESSION_FIELDS =
  /^(mode|customer|client_reference_id|locale|success_url|cancel_url|expires_at|adaptive_pricing\[enabled\]|managed_payments\[enabled\]|allowed_payment_method_types\[0\]|line_items\[0\]\[(quantity|price_data\]\[(currency|unit_amount|product|recurring\]\[interval))\]|((subscription_data|payment_intent_data)\[)?metadata\]?\[\w+\]|payment_intent_data\[statement_descriptor_suffix\]|invoice_creation\[(enabled|invoice_data\]\[metadata\]\[\w+)\])$/;

const SUBSCRIPTION_FIELDS =
  /^(cancel_at_period_end|proration_behavior|metadata\[\w+\]|items\[0\]\[(id|price_data\]\[(currency|unit_amount|product|recurring\]\[interval))\])$/;

const metadataOf = (p, prefix = '') =>
  Object.fromEntries(
    [...p]
      .filter(([k]) => k.startsWith(prefix ? `${prefix}[metadata][` : 'metadata['))
      .map(([k, v]) => [/\[(\w+)\]$/.exec(k)[1], v]),
  );

export async function startMockStripe({ port = 0, webhook = null } = {}) {
  const db = { products: {}, customers: {}, sessions: {}, subscriptions: {}, invoices: {}, portals: {} };
  const requests = [];
  const events = [];
  let n = 0;
  let down = false;
  const id = (prefix) => `${prefix}_${++n}`;
  const now = () => Math.floor(Date.now() / 1000);

  /** A notice; delivered to `webhook` when there is one. Returns it signed. */
  const notice = async (type, object) => {
    const raw = JSON.stringify({ id: id('evt'), object: 'event', type, livemode: false, data: { object } });
    const event = { type, raw, signature: sign(raw) };
    if (webhook) {
      const res = await fetch(webhook, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'stripe-signature': event.signature },
        body: raw,
      });
      event.answer = { status: res.status, body: await res.text() };
    }
    events.push(event);
    return event;
  };
  const paper = (i, customer, paid) =>
    Object.assign(i, {
      customer,
      created: now(),
      status_transitions: { paid_at: paid ? now() : null },
      invoice_pdf: `${test.base}/invoice/${i.id}/pdf`,
    });
  const invoice = (sub, reason, status) => {
    const i = {
      id: id('in'),
      object: 'invoice',
      status,
      billing_reason: reason,
      amount_due: sub.amount,
      amount_paid: status === 'paid' ? sub.amount : 0,
      attempt_count: 1,
      parent: {
        type: 'subscription_details',
        subscription_details: { subscription: sub.id, metadata: sub.metadata },
      },
    };
    return (db.invoices[i.id] = paper(i, sub.customer, status === 'paid'));
  };
  const test = {
    async pay(sid) {
      const s = db.sessions[sid];
      Object.assign(s, { status: 'complete', payment_status: 'paid' });
      if (s.mode === 'subscription') {
        const sub = {
          id: id('sub'),
          object: 'subscription',
          status: 'active',
          customer: s.customer,
          metadata: s.sub_metadata,
          cancel_at_period_end: false,
          amount: s.amount_total,
          items: { data: [{ id: id('si'), current_period_end: now() + MONTH }] },
        };
        db.subscriptions[sub.id] = sub;
        s.subscription = sub.id;
        invoice(sub, 'subscription_create', 'paid');
      } else {
        s.payment_intent = id('pi');
        if (s.invoice_metadata) {
          const i = { id: id('in'), object: 'invoice', status: 'paid', billing_reason: 'manual' };
          Object.assign(i, { amount_paid: s.amount_total, metadata: s.invoice_metadata, parent: null });
          db.invoices[i.id] = paper(i, s.customer, true);
        }
      }
      return notice('checkout.session.completed', s);
    },
    expire(sid) {
      db.sessions[sid].status = 'expired';
      return notice('checkout.session.expired', db.sessions[sid]);
    },
    renew(subId, fail = false) {
      const sub = db.subscriptions[subId];
      sub.status = fail ? 'past_due' : 'active';
      sub.items.data[0].current_period_end += MONTH;
      const i = invoice(sub, 'subscription_cycle', fail ? 'open' : 'paid');
      return notice(fail ? 'invoice.payment_failed' : 'invoice.paid', i);
    },
    end(subId) {
      db.subscriptions[subId].status = 'canceled';
      return notice('customer.subscription.deleted', db.subscriptions[subId]);
    },
  };

  const api = (method, path, p) => {
    const bad = (status, code, param = null) => [status, { error: { code, param, message: code } }];
    const [a, b, c] = path.split('/');
    if (a === 'products' && method === 'POST') {
      const texts = { name: p.get('name'), description: p.get('description') };
      if (b)
        return db.products[b] ? [200, Object.assign(db.products[b], texts)] : bad(404, 'resource_missing');
      if (db.products[p.get('id')]) return bad(400, 'resource_already_exists');
      return [200, (db.products[p.get('id')] = { id: p.get('id'), ...texts, metadata: metadataOf(p) })];
    }
    if (a === 'customers' && b)
      return db.customers[b] ? [200, db.customers[b]] : bad(404, 'resource_missing', 'id');
    if (a === 'customers' && method === 'POST') {
      const o = {
        id: id('cus'),
        name: p.get('name'),
        email: p.get('email'),
        metadata: metadataOf(p),
        'preferred_locales[0]': p.get('preferred_locales[0]'),
      };
      return [200, (db.customers[o.id] = o)];
    }
    if (a === 'checkout' && b === 'sessions') {
      if (method === 'GET')
        return db.sessions[c] ? [200, db.sessions[c]] : bad(404, 'resource_missing', 'id');
      for (const k of p.keys()) if (!SESSION_FIELDS.test(k)) return bad(400, 'parameter_unknown', k);
      if (!db.customers[p.get('customer')]) return bad(400, 'resource_missing', 'customer');
      if (!db.products[p.get('line_items[0][price_data][product]')])
        return bad(400, 'resource_missing', 'line_items[0][price_data][product]');
      const sid = id('cs_test');
      return [
        200,
        (db.sessions[sid] = {
          id: sid,
          object: 'checkout.session',
          url: `${test.base}/pay/${sid}`,
          status: 'open',
          payment_status: 'unpaid',
          mode: p.get('mode'),
          locale: p.get('locale'),
          customer: p.get('customer'),
          amount_total: Number(p.get('line_items[0][price_data][unit_amount]')),
          currency: p.get('line_items[0][price_data][currency]'),
          subscription: null,
          payment_intent: null,
          success_url: p.get('success_url'),
          cancel_url: p.get('cancel_url'),
          metadata: metadataOf(p),
          sub_metadata: metadataOf(p, 'subscription_data'),
          invoice_metadata:
            p.get('invoice_creation[enabled]') === 'true'
              ? metadataOf(p, 'invoice_creation[invoice_data]')
              : null,
        }),
      ];
    }
    if (a === 'subscriptions' && !b)
      return [
        200,
        {
          data: Object.values(db.subscriptions).filter(
            (s) => s.customer === p.get('customer') && s.status !== 'canceled',
          ),
        },
      ];
    if (a === 'subscriptions') {
      const s = db.subscriptions[b];
      if (!s) return bad(404, 'resource_missing', 'id');
      if (method === 'DELETE') s.status = 'canceled';
      if (method === 'POST') {
        for (const k of p.keys()) if (!SUBSCRIPTION_FIELDS.test(k)) return bad(400, 'parameter_unknown', k);
        s.cancel_at_period_end = p.get('cancel_at_period_end') === 'true';
        const price = p.get('items[0][price_data][unit_amount]');
        if (price) {
          if (p.get('items[0][id]') !== s.items.data[0].id)
            return bad(400, 'resource_missing', 'items[0][id]');
          if (!db.products[p.get('items[0][price_data][product]')])
            return bad(400, 'resource_missing', 'items[0][price_data][product]');
          // without it Stripe gives money back for the rest of the month
          if (p.get('proration_behavior') !== 'none') return bad(400, 'mock_expects_no_proration');
          s.amount = Number(price);
        }
        Object.assign(s.metadata, metadataOf(p));
      }
      return [200, s];
    }
    if (a === 'invoices' && !b)
      return [
        200,
        {
          data: Object.values(db.invoices).filter(
            (i) => i.customer === p.get('customer') && i.status === p.get('status'),
          ),
        },
      ];
    if (a === 'invoices') return db.invoices[b] ? [200, db.invoices[b]] : bad(404, 'resource_missing', 'id');
    if (path === 'billing_portal/configurations') {
      if (method === 'GET') return [200, { data: Object.values(db.portals) }];
      const o = { id: id('bpc'), metadata: metadataOf(p) };
      return [200, (db.portals[o.id] = o)];
    }
    if (path === 'billing_portal/sessions')
      return [
        200,
        { url: `${test.base}/portal/${p.get('customer')}?configuration=${p.get('configuration')}` },
      ];
    return bad(404, 'unknown_path');
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://mock');
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const json = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const [, top, second, third] = url.pathname.split('/');
    if (top === 'v1') {
      const path = url.pathname.slice(4);
      const p = req.method === 'GET' ? url.searchParams : new URLSearchParams(raw);
      requests.push({ method: req.method, path, params: Object.fromEntries(p), headers: req.headers });
      if (down) return json(500, { error: { message: 'down' } });
      if (req.headers.authorization !== `Bearer ${MOCK_KEY}`)
        return json(401, { error: { message: 'bad key' } });
      return json(...api(req.method, path, p));
    }
    if (top === 'test' && second === 'state') return json(200, { ...db, events, requests });
    if (top === 'test') return json(200, await test[second](third, url.searchParams.has('fail')));
    if (top === 'pay') {
      const s = db.sessions[second];
      if (req.method === 'POST') {
        await test.pay(second);
        res.writeHead(303, { location: s.success_url });
        return res.end();
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(
        `<!doctype html><meta charset="utf-8"><p data-testid="sum">${s.amount_total / 100} ${s.currency}</p><form method="post"><button data-testid="pay">Pay</button></form><a data-testid="back" href="${s.cancel_url.replace(/&/g, '&amp;')}">Back</a>`,
      );
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<!doctype html><p data-testid="portal">portal</p>');
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  test.base = `http://127.0.0.1:${server.address().port}`;
  return {
    base: test.base,
    db,
    events,
    requests,
    test,
    notice,
    setDown: (v) => (down = v),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const mock = await startMockStripe({
    port: Number(process.env.MOCK_STRIPE_PORT || 55060),
    webhook: process.env.MOCK_STRIPE_WEBHOOK || null,
  });
  console.log(`Stripe stand-in on ${mock.base}`);
}
