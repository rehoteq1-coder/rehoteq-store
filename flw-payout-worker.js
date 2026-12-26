/**
 * Rehoteq Stores payout worker.
 *
 * Creates a Flutterwave subaccount (payout account) for a vendor the moment
 * their bank details are saved, and serves the live Nigerian bank list so the
 * vendor settings form maps bank names to Flutterwave bank codes.
 *
 * Secrets live here only, never in browser code:
 *   FLW_SECRET_KEY       required. Flutterwave dashboard > Settings > API > Secret key.
 *   PLATFORM_COMMISSION  optional. Platform share per sale as a decimal (default 0.05 = 5%).
 *
 * Guard: a subaccount is only created when the account number in the request
 * matches the vendor's own saved bank details, and only when none exists yet.
 */
const FIREBASE_WEB_KEY = 'AIzaSyBAfKalJl3LCkl1s13hALSx4ZYRrfMub5M';
const FIRESTORE = 'https://firestore.googleapis.com/v1/projects/rehoteq-store-v2/databases/(default)/documents';
const ALLOWED_ORIGINS = ['https://shop.rehoteq.com'];

function cors(origin) {
  return {
    'Access-Control-Allow-Origin': origin || ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
  };
}
function json(obj, status, origin) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', ...cors(origin) } });
}
async function flw(env, method, path, body) {
  const res = await fetch('https://api.flutterwave.com' + path, {
    method,
    headers: { Authorization: 'Bearer ' + env.FLW_SECRET_KEY, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.json();
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowed = ALLOWED_ORIGINS.includes(origin) ? origin : '';
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(allowed) });
    if (!allowed) return json({ status: 'error', message: 'Origin not allowed' }, 403, allowed);
    const url = new URL(request.url);

    try {
      if (url.pathname === '/banks' && request.method === 'GET') {
        const r = await flw(env, 'GET', '/v3/banks?country=NG');
        const banks = (r.data || []).map(b => ({ code: b.code, name: b.name }));
        return json({ status: 'success', banks }, 200, allowed);
      }

      if (url.pathname === '/subaccount' && request.method === 'POST') {
        const body = await request.json();
        const vendorId = String(body.vendorId || '');
        const bankCode = String(body.bankCode || '');
        const accountNumber = String(body.accountNumber || '').replace(/\D/g, '');
        const businessName = String(body.businessName || 'Rehoteq Stores vendor').slice(0, 100);
        const businessMobile = String(body.businessMobile || '').replace(/\D/g, '');
        if (!vendorId || !bankCode || accountNumber.length !== 10) {
          return json({ status: 'error', message: 'Missing or invalid bank details' }, 400, allowed);
        }

        const vRes = await fetch(FIRESTORE + '/vendors/' + vendorId + '?key=' + FIREBASE_WEB_KEY);
        if (!vRes.ok) return json({ status: 'error', message: 'Vendor not found' }, 404, allowed);
        const vFields = (await vRes.json()).fields || {};
        const val = k => (vFields[k] || {}).stringValue || '';
        if (val('bankAccountNumber') !== accountNumber) {
          return json({ status: 'error', message: 'Account number does not match the saved store details' }, 400, allowed);
        }
        const existing = val('flwSubaccountId');
        if (existing) return json({ status: 'success', subaccount_id: existing, message: 'Payout account already connected' }, 200, allowed);

        const created = await flw(env, 'POST', '/v3/subaccounts', {
          account_bank: bankCode,
          account_number: accountNumber,
          business_name: businessName,
          business_mobile: businessMobile || undefined,
          country: 'NG',
          split_type: 'percentage',
          split_value: Number(env.PLATFORM_COMMISSION || 0.05),
        });
        if (created.status === 'success' && created.data && created.data.subaccount_id) {
          return json({ status: 'success', subaccount_id: created.data.subaccount_id, bank_name: created.data.bank_name }, 200, allowed);
        }
        return json({ status: 'error', message: created.message || 'Flutterwave rejected the request' }, 502, allowed);
      }

      return json({ status: 'error', message: 'Not found' }, 404, allowed);
    } catch (e) {
      return json({ status: 'error', message: 'Payout service error' }, 500, allowed);
    }
  },
};
