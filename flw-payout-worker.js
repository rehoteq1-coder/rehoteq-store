/**
 * Rehoteq Stores payout worker (v2.1: adds /debug key-shape self-check).
 *
 * Creates a Flutterwave subaccount (payout account) for a vendor the moment
 * their bank details are saved, verifies the account first, and serves the
 * Nigerian bank list. Secrets live here only, never in browser code:
 *   FLW_SECRET_KEY       required. Flutterwave dashboard > Settings > API > Secret key.
 *   PLATFORM_COMMISSION  optional. Platform share per sale as a decimal (default 0.05 = 5%).
 *
 * Guard: a subaccount is only created when the account number matches the
 * vendor's own saved details, the account resolves at Flutterwave, and no
 * subaccount exists yet.
 */
const FIREBASE_WEB_KEY = 'AIzaSyBAfKalJl3LCkl1s13hALSx4ZYRrfMub5M';
const FIRESTORE = 'https://firestore.googleapis.com/v1/projects/rehoteq-store-v2/databases/(default)/documents';
const ALLOWED_ORIGINS = ['https://shop.rehoteq.com'];

// CBN/NIBSS bank codes, cross-checked against two dated 2026 sources
// (youverify.co Sep 2026; mypryme.com citing Prembly, Oct 2026).
const BANKS = [
  { name: 'Access Bank', code: '044' },
  { name: 'Citibank', code: '023' },
  { name: 'Ecobank', code: '050' },
  { name: 'Fidelity Bank', code: '070' },
  { name: 'First Bank of Nigeria', code: '011' },
  { name: 'FCMB', code: '214' },
  { name: 'GTBank', code: '058' },
  { name: 'Jaiz Bank', code: '301' },
  { name: 'Keystone Bank', code: '082' },
  { name: 'Kuda MFB', code: '50211' },
  { name: 'Moniepoint MFB', code: '50515' },
  { name: 'OPay', code: '999992' },
  { name: 'PalmPay', code: '999991' },
  { name: 'Polaris Bank', code: '076' },
  { name: 'Providus Bank', code: '101' },
  { name: 'Stanbic IBTC', code: '221' },
  { name: 'Standard Chartered', code: '068' },
  { name: 'Sterling Bank', code: '232' },
  { name: 'Titan Trust Bank', code: '102' },
  { name: 'Union Bank', code: '032' },
  { name: 'United Bank for Africa', code: '033' },
  { name: 'Unity Bank', code: '215' },
  { name: 'Wema Bank', code: '035' },
  { name: 'Zenith Bank', code: '057' },
];
const ALIASES = {
  'gt bank': 'GTBank', 'gtbank': 'GTBank', 'uba': 'United Bank for Africa',
  'united bank for africa': 'United Bank for Africa',
  'first city monument bank': 'FCMB', 'fcmb': 'FCMB',
  'kuda': 'Kuda MFB', 'kuda bank': 'Kuda MFB', 'kuda microfinance bank': 'Kuda MFB',
  'moniepoint': 'Moniepoint MFB', 'opay': 'OPay', 'paycom': 'OPay',
  'palmpay': 'PalmPay', 'stanbic ibtc bank': 'Stanbic IBTC', 'stanbic': 'Stanbic IBTC',
  'standard chartered bank': 'Standard Chartered', 'stanbic ibtc': 'Stanbic IBTC',
  'access bank plc': 'Access Bank', 'wema': 'Wema Bank',
};

function norm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim(); }
function codeFor(name) {
  const n = norm(name);
  if (!n) return '';
  const exact = BANKS.find(b => norm(b.name) === n);
  if (exact) return exact.code;
  const alias = ALIASES[n];
  if (alias) { const b = BANKS.find(x => norm(x.name) === norm(alias)); return b ? b.code : ''; }
  const partial = BANKS.find(b => norm(b.name).includes(n) || n.includes(norm(b.name)));
  return partial ? partial.code : '';
}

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
  const text = await res.text();
  try { return JSON.parse(text); }
  catch (e) { return { status: 'error', message: 'Flutterwave returned HTTP ' + res.status + ': ' + text.slice(0, 160) }; }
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
        return json({ status: 'success', banks: BANKS }, 200, allowed);
      }

      if (url.pathname === '/debug' && request.method === 'GET') {
        const k = String(env.FLW_SECRET_KEY || '');
        const prefix = !k ? 'EMPTY'
          : k.startsWith('FLWSECK-') ? 'FLWSECK (secret, correct type)'
          : k.startsWith('FLWPUBK-') ? 'FLWPUBK (public key, wrong for payouts)'
          : 'OTHER (' + k.slice(0, 2) + '...)';
        return json({
          status: 'success',
          keyDefined: k.length > 0,
          keyLength: k.length,
          keyType: prefix,
          hasSpaces: /\s/.test(k),
          hasQuotes: /["'`]/.test(k),
          hasBearerWord: /bearer/i.test(k),
          commission: String(env.PLATFORM_COMMISSION || '')
        }, 200, allowed);
      }

      if (url.pathname === '/resolve' && request.method === 'POST') {
        const body = await request.json();
        const code = codeFor(body.bankName) || String(body.bankCode || '');
        const accountNumber = String(body.accountNumber || '').replace(/\D/g, '');
        if (!code || accountNumber.length !== 10) return json({ status: 'error', message: 'Pick a bank from the list and enter a 10-digit account number' }, 400, allowed);
        const r = await flw(env, 'POST', '/v3/accounts/resolve', { account_number: accountNumber, account_bank: code });
        if (r.data && r.data.account_name) return json({ status: 'success', account_name: r.data.account_name }, 200, allowed);
        return json({ status: 'error', message: r.message || 'Flutterwave could not verify that account' }, 200, allowed);
      }

      if (url.pathname === '/subaccount' && request.method === 'POST') {
        const body = await request.json();
        const vendorId = String(body.vendorId || '');
        const code = codeFor(body.bankName) || String(body.bankCode || '');
        const accountNumber = String(body.accountNumber || '').replace(/\D/g, '');
        const businessName = String(body.businessName || ('Rehoteq Stores vendor ' + vendorId.slice(0, 6))).slice(0, 100);
        const businessMobile = String(body.businessMobile || '').replace(/\D/g, '');
        if (!vendorId || !code || accountNumber.length !== 10) {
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

        // Verify the account exists at the bank before creating anything
        const check = await flw(env, 'POST', '/v3/accounts/resolve', { account_number: accountNumber, account_bank: code });
        if (!(check.data && check.data.account_name)) {
          return json({ status: 'error', message: 'Flutterwave could not verify that account: ' + (check.message || 'unknown reason') }, 200, allowed);
        }

        const created = await flw(env, 'POST', '/v3/subaccounts', {
          account_bank: code,
          account_number: accountNumber,
          business_name: businessName,
          business_mobile: businessMobile || undefined,
          country: 'NG',
          split_type: 'percentage',
          split_value: Number(env.PLATFORM_COMMISSION || 0.05),
        });
        if (created.status === 'success' && created.data && created.data.subaccount_id) {
          return json({ status: 'success', subaccount_id: created.data.subaccount_id, bank_name: created.data.bank_name || check.data.account_name }, 200, allowed);
        }
        return json({ status: 'error', message: created.message || 'Flutterwave rejected the request' }, 502, allowed);
      }

      return json({ status: 'error', message: 'Not found' }, 404, allowed);
    } catch (e) {
      return json({ status: 'error', message: 'Payout service error: ' + (e && e.message ? e.message : 'unknown') }, 500, allowed);
    }
  },
};
