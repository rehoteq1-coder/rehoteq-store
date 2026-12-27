/**
 * Rehoteq Stores payout worker (v3).
 *
 * Creates a Flutterwave subaccount (payout account) for a vendor the moment
 * their bank details are saved, verifies the account first, and serves the
 * Nigerian bank list. Bank codes come from Flutterwave's own list, fetched
 * with the secret key and cached for six hours, so codes always match what
 * Flutterwave's resolve and subaccount endpoints actually expect; the table
 * below is only the fallback. Secrets live here only, never in browser code:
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

// Fallback only. Flutterwave's live list wins whenever it loads.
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

// Short or colloquial names mapped to the phrase that identifies the bank in
// Flutterwave's list.
const ALIASES = {
  'gt bank': 'guaranty trust', 'gtb': 'guaranty trust', 'gtbank': 'guaranty trust',
  'uba': 'united bank for africa',
  'fcmb': 'first city monument', 'first city monument bank': 'first city monument',
  'first bank': 'first bank of nigeria',
  'access bank plc': 'access bank',
  'kuda': 'kuda', 'kuda bank': 'kuda', 'kuda microfinance bank': 'kuda',
  'moniepoint': 'moniepoint', 'moniepoint mfb': 'moniepoint',
  'moniepoint microfinance bank': 'moniepoint',
  'opay': 'opay', 'paycom': 'opay',
  'palmpay': 'palmpay', 'palm pay': 'palmpay',
  'stanbic': 'stanbic', 'stanbic ibtc': 'stanbic', 'stanbic ibtc bank': 'stanbic',
  'zenith': 'zenith', 'wema': 'wema', 'union': 'union bank',
  'sterling': 'sterling', 'jaiz': 'jaiz', 'keystone': 'keystone',
  'polaris': 'polaris', 'providus': 'providus', 'titan': 'titan trust',
  'citibank': 'citibank', 'ecobank': 'ecobank', 'fidelity': 'fidelity',
};

// Generic words that do not identify a bank.
const STOP = { bank: 1, microfinance: 1, mfb: 1, plc: 1, limited: 1, ltd: 1,
  nigeria: 1, nig: 1, of: 1, and: 1, the: 1, digital: 1, services: 1, company: 1 };

// Tokens that pick the banks shown in the settings dropdown, in order.
const CURATED = ['access bank', 'citibank', 'ecobank', 'fidelity', 'first bank',
  'first city monument', 'guaranty trust', 'jaiz', 'keystone', 'kuda',
  'moniepoint', 'opay', 'palmpay', 'polaris', 'providus', 'stanbic',
  'standard chartered', 'sterling', 'titan trust', 'union bank',
  'united bank for africa', 'unity bank', 'wema', 'zenith', 'parallex',
  'suntrust', 'globus', 'coronation', 'premium trust', 'vfd', 'signature',
  'rand merchant', 'taj', 'nova bank', 'hasal', 'fairmoney', 'renmoney'];

function norm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim(); }
function tokens(s) { return norm(s).split(' ').filter(t => t && !STOP[t]); }

function lookupStatic(name) {
  const n = norm(name);
  if (!n) return null;
  let b = BANKS.find(x => norm(x.name) === n);
  if (!b) { const a = ALIASES[n]; if (a) b = BANKS.find(x => norm(x.name).indexOf(a) > -1); }
  if (!b) b = BANKS.find(x => norm(x.name).indexOf(n) > -1 || n.indexOf(norm(x.name)) > -1);
  return b || null;
}

// Flutterwave bank list, cached at module scope on the warm isolate.
let fwCache = null;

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

async function fwBanks(env) {
  const now = Date.now();
  if (fwCache && now - fwCache.at < 6 * 60 * 60 * 1000) return fwCache;
  try {
    const r = await flw(env, 'GET', '/v3/banks?country=NG');
    const rows = r && r.status === 'success' && Array.isArray(r.data) ? r.data : null;
    if (!rows || rows.length < 10) throw new Error('unexpected bank list');
    const list = rows
      .map(b => ({ name: String(b.name || '').trim(), code: String(b.code || '').trim() }))
      .filter(b => b.name && b.code && norm(b.name));
    const byName = new Map();
    for (const b of list) if (!byName.has(norm(b.name))) byName.set(norm(b.name), b);
    fwCache = { at: now, list: list, byName: byName, live: true };
  } catch (e) {
    if (!fwCache || !fwCache.live) fwCache = { at: now, list: BANKS.slice(), byName: null, live: false };
    fwCache.at = now - 6 * 60 * 60 * 1000 + 10 * 60 * 1000; // retry in ~10 min
  }
  return fwCache;
}

// Ordered candidate codes for a bank name: exact Flutterwave entry, alias,
// token match, then the built-in table.
async function bankCandidates(env, name) {
  const n = norm(name);
  if (!n) return [];
  const fw = await fwBanks(env);
  const out = [];
  const push = b => { if (b && b.code && !out.some(c => c.code === b.code)) out.push(b); };
  if (fw.byName) {
    push(fw.byName.get(n) || null);
    const tk = tokens(name);
    let matches = tk.length ? fw.list.filter(b => tk.some(t => norm(b.name).indexOf(t) > -1)) : [];
    const aliasKey = ALIASES[n];
    if (aliasKey) matches = matches.concat(fw.list.filter(b => norm(b.name).indexOf(aliasKey) > -1));
    matches.sort((x, y) => tokens(x.name).length - tokens(y.name).length);
    matches.forEach(push);
  }
  const s = lookupStatic(name);
  if (s) push({ name: s.name, code: s.code });
  return out.slice(0, 4);
}

// Verify an account at Flutterwave, trying candidate bank codes in order when
// only the code is rejected. Read-only: creates nothing.
async function resolveAccount(env, bankName, providedCode, accountNumber) {
  const cands = await bankCandidates(env, bankName);
  const prov = String(providedCode || '').replace(/\D/g, '');
  if (prov && !cands.some(c => c.code === prov)) cands.push({ name: String(bankName || ''), code: prov });
  if (!cands.length) return { ok: false, message: 'Pick a bank from the list' };
  let lastMsg = '';
  for (const c of cands) {
    const r = await flw(env, 'POST', '/v3/accounts/resolve', { account_number: accountNumber, account_bank: c.code });
    if (r.data && r.data.account_name) return { ok: true, code: c.code, bankName: c.name, accountName: r.data.account_name };
    lastMsg = r.message || lastMsg;
    if (!/unknown bank|invalid bank/i.test(String(lastMsg))) break; // code was fine; the account itself failed
  }
  return { ok: false, message: lastMsg || 'Flutterwave could not verify that account' };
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

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowed = ALLOWED_ORIGINS.includes(origin) ? origin : '';
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(allowed) });
    if (!allowed) return json({ status: 'error', message: 'Origin not allowed' }, 403, allowed);
    const url = new URL(request.url);

    try {
      if (url.pathname === '/banks' && request.method === 'GET') {
        const fw = await fwBanks(env);
        let list = BANKS;
        let source = 'builtin';
        if (fw.byName) {
          const seen = new Set();
          list = [];
          for (const t of CURATED) {
            const m = fw.list
              .filter(b => norm(b.name).indexOf(t) > -1 && !seen.has(b.code))
              .sort((x, y) => tokens(x.name).length - tokens(y.name).length);
            if (m[0]) { seen.add(m[0].code); list.push(m[0]); }
          }
          source = 'flutterwave';
        }
        return json({ status: 'success', banks: list, source: source }, 200, allowed);
      }

      if (url.pathname === '/debug' && request.method === 'GET') {
        const k = String(env.FLW_SECRET_KEY || '');
        const prefix = !k ? 'EMPTY'
          : k.indexOf('FLWSECK-') === 0 ? 'FLWSECK (secret, correct type)'
          : k.indexOf('FLWPUBK-') === 0 ? 'FLWPUBK (public key, wrong for payouts)'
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
        const accountNumber = String(body.accountNumber || '').replace(/\D/g, '');
        if (accountNumber.length !== 10) return json({ status: 'error', message: 'Enter a 10-digit account number' }, 400, allowed);
        const r = await resolveAccount(env, body.bankName, body.bankCode, accountNumber);
        if (r.ok) return json({ status: 'success', account_name: r.accountName, bank_name: r.bankName }, 200, allowed);
        return json({ status: 'error', message: r.message }, 200, allowed);
      }

      if (url.pathname === '/subaccount' && request.method === 'POST') {
        const body = await request.json();
        const vendorId = String(body.vendorId || '');
        const accountNumber = String(body.accountNumber || '').replace(/\D/g, '');
        const businessName = String(body.businessName || ('Rehoteq Stores vendor ' + vendorId.slice(0, 6))).slice(0, 100);
        const businessMobile = String(body.businessMobile || '').replace(/\D/g, '');
        if (!vendorId || accountNumber.length !== 10) {
          return json({ status: 'error', message: 'Missing or invalid bank details' }, 400, allowed);
        }

        const vRes = await fetch(FIRESTORE + '/vendors/' + vendorId + '?key=' + FIREBASE_WEB_KEY);
        if (!vRes.ok) return json({ status: 'error', message: 'Vendor not found' }, 404, allowed);
        const vFields = (await vRes.json()).fields || {};
        const val = k => (vFields[k] || {}).stringValue || '';
        const vEmail = val('email');
        if (!vEmail) return json({ status: 'error', message: 'Save your store email in settings first' }, 400, allowed);
        if (val('bankAccountNumber') !== accountNumber) {
          return json({ status: 'error', message: 'Account number does not match the saved store details' }, 400, allowed);
        }
        const existing = val('flwSubaccountId');
        if (existing) return json({ status: 'success', subaccount_id: existing, message: 'Payout account already connected' }, 200, allowed);

        // Verify the account exists at the bank before creating anything
        const check = await resolveAccount(env, body.bankName, body.bankCode, accountNumber);
        if (!check.ok) {
          return json({ status: 'error', message: 'Flutterwave could not verify that account: ' + check.message }, 200, allowed);
        }

        const created = await flw(env, 'POST', '/v3/subaccounts', {
          account_bank: check.code,
          account_number: accountNumber,
          business_name: businessName,
          business_email: vEmail,
          business_mobile: businessMobile || undefined,
          country: 'NG',
          split_type: 'percentage',
          split_value: Number(env.PLATFORM_COMMISSION || 0.05),
        });
        if (created.status === 'success' && created.data && created.data.subaccount_id) {
          return json({ status: 'success', subaccount_id: created.data.subaccount_id, bank_name: created.data.bank_name || check.bankName }, 200, allowed);
        }
        return json({ status: 'error', message: created.message || 'Flutterwave rejected the request' }, 502, allowed);
      }

      return json({ status: 'error', message: 'Not found' }, 404, allowed);
    } catch (e) {
      return json({ status: 'error', message: 'Payout service error: ' + (e && e.message ? e.message : 'unknown') }, 500, allowed);
    }
  },
};
