'use strict';
(() => {
// ============ أدوات عامة ============
const $ = s => document.querySelector(s);
let lang = 'ar';
try { lang = localStorage.getItem('lang') === 'en' ? 'en' : 'ar'; } catch (_) {}
const L = (a, e) => lang === 'en' ? e : a;
const E = (a, e) => new Error(L(a, e));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const H = h => ({ h });                       // خلية HTML موثوقة
const MONTHS = [['يناير', 'Jan'], ['فبراير', 'Feb'], ['مارس', 'Mar'], ['أبريل', 'Apr'], ['مايو', 'May'], ['يونيو', 'Jun'],
  ['يوليو', 'Jul'], ['أغسطس', 'Aug'], ['سبتمبر', 'Sep'], ['أكتوبر', 'Oct'], ['نوفمبر', 'Nov'], ['ديسمبر', 'Dec']];
const TYPES = { asset: ['أصول', 'Assets'], liability: ['خصوم', 'Liabilities'], equity: ['حقوق ملكية', 'Equity'],
  revenue: ['إيرادات', 'Revenue'], expense: ['مصروفات', 'Expenses'] };
const tname = t => L(...TYPES[t]);
const pad = n => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

function fils(s) {
  s = String(s || '').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[,\s]/g, '').replace('٫', '.');
  if (!s) return 0;
  if (!/^\d{1,13}(\.\d*)?$/.test(s)) throw E('مبلغ غير صحيح: ' + s.slice(0, 20), 'Invalid amount: ' + s.slice(0, 20));
  const [i, f0 = ''] = s.split('.'), f = f0 + '000';
  return Number(i) * 100 + Number(f.slice(0, 2)) + (f[2] >= '5' ? 1 : 0);
}
const money = n => {
  n = n || 0; const a = Math.abs(n);
  const s = Math.floor(a / 100).toLocaleString('en-US') + '.' + pad(a % 100);
  return n < 0 ? `(${s})` : s;
};
function validDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '') || isNaN(Date.parse(s)) || new Date(s).toISOString().slice(0, 10) !== s) throw E('تاريخ غير صحيح', 'Invalid date');
  return s;
}

// ============ التشفير والتخزين ============
const enc = new TextEncoder(), dec = new TextDecoder();
const ITER = 600000;
const toB64 = u => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
const fromB64 = b => Uint8Array.from(atob(b), c => c.charCodeAt(0));
// ملاحظة: اسم قاعدة البيانات الداخلية 'aurex' يبقى كما هو حتى لا تضيع بيانات المستخدمين الحاليين
const idb = () => new Promise((res, rej) => { const r = indexedDB.open('aurex', 1); r.onupgradeneeded = () => r.result.createObjectStore('k'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const idbGet = async k => { const d = await idb(); return new Promise((res, rej) => { const q = d.transaction('k').objectStore('k').get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); };
const idbPut = async (k, v) => { const d = await idb(); return new Promise((res, rej) => { const t = d.transaction('k', 'readwrite'); t.objectStore('k').put(v, k); t.oncomplete = () => res(); t.onerror = () => rej(t.error); }); };
const idbDel = async k => { const d = await idb(); return new Promise((res, rej) => { const t = d.transaction('k', 'readwrite'); t.objectStore('k').delete(k); t.oncomplete = () => res(); t.onerror = () => rej(t.error); }); };

async function deriveKey(pw, salt, iter) {
  const base = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function seal(key, salt, iter, data) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(data))));
  return { v: 1, salt, iter, iv, ct };
}
async function open(key, rec) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: rec.iv }, key, rec.ct);
  return JSON.parse(dec.decode(pt));
}

let db = null, key = null, vault = null, mode = 'boot', flash = '', flashErr = false, saveQ = Promise.resolve();
function save() {
  saveQ = saveQ.then(async () => { vault = await seal(key, vault.salt, vault.iter, db); await idbPut('vault', vault); });
  return saveQ;
}
function freshDB() {
  const accounts = CHART.map((c, i) => ({ id: i + 1, code: c[0], ar: c[1], en: c[2], type: c[3], cash: !!c[4] }));
  return { v: 1, settings: { company: '', trn: '', vat: '5' }, accounts, projects: [], entries: [],
    seq: { acc: accounts.length + 1, proj: 1, entry: 1 } };
}
let accById = new Map(), accByCode = new Map();
function index() {
  db.accounts.sort((a, b) => a.code < b.code ? -1 : a.code > b.code ? 1 : 0);
  accById = new Map(db.accounts.map(a => [a.id, a])); accByCode = new Map(db.accounts.map(a => [a.code, a]));
}
const acc = id => accById.get(id);
const aid = code => accByCode.get(code).id;
const aname = a => L(a.ar, a.en);
function validate(d) {            // فحص ملف النسخة الاحتياطية قبل قبوله
  if (!d || d.v !== 1 || !Array.isArray(d.accounts) || !Array.isArray(d.entries) || !Array.isArray(d.projects) || !d.settings || !d.seq) throw E('ملف غير صالح', 'Invalid file');
  const ids = new Set(d.accounts.map(a => a.id));
  for (const a of d.accounts) if (!Number.isInteger(a.id) || !TYPES[a.type] || typeof a.code !== 'string') throw E('ملف غير صالح', 'Invalid file');
  for (const en of d.entries) {
    let x = 0, y = 0;
    for (const [i, dr, cr] of en.lines) { if (!ids.has(i) || !Number.isSafeInteger(dr) || !Number.isSafeInteger(cr) || dr < 0 || cr < 0) throw E('ملف غير صالح', 'Invalid file'); x += dr; y += cr; }
    if (x !== y) throw E('ملف غير صالح', 'Invalid file');
  }
  return d;
}

// ============ المحاسبة ============
function postEntry(date, memo, lines, party = '', project = null, reverses = null) {
  lines = lines.filter(l => l[1] || l[2]);
  if (!String(memo).trim()) throw E('اكتب البيان', 'Enter a description');
  if (lines.length < 2) throw E('القيد يحتاج سطرين على الأقل', 'An entry needs at least two lines');
  if (lines.some(l => l[1] && l[2])) throw E('السطر الواحد إما مدين أو دائن', 'A line is either debit or credit');
  if (lines.some(l => !accById.has(l[0]))) throw E('حساب غير موجود', 'Unknown account');
  const d = lines.reduce((s, l) => s + l[1], 0), c = lines.reduce((s, l) => s + l[2], 0);
  if (d !== c) throw E(`القيد غير متوازن: مدين ${money(d)} ، دائن ${money(c)}`, `Entry not balanced: debit ${money(d)}, credit ${money(c)}`);
  validDate(date);
  const pr = db.projects.some(p => p.id === Number(project)) ? Number(project) : null;
  const id = db.seq.entry++;
  db.entries.push({ id, date, memo: String(memo).trim().slice(0, 300), party: String(party || '').trim().slice(0, 120), project: pr, reverses, user: '', lines: lines.map(l => [l[0], l[1], l[2]]) });
  return id;
}
function balances(s = '0000-01-01', e = '9999-12-31', proj = null) {
  const m = new Map(db.accounts.map(a => [a.id, { a, d: 0, cr: 0 }]));
  for (const en of db.entries) {
    if (en.date < s || en.date > e || (proj && en.project !== proj)) continue;
    for (const [i, d, c] of en.lines) { const r = m.get(i); r.d += d; r.cr += c; }
  }
  return [...m.values()];
}
const net = r => r.d - r.cr;
function totals(rows) {
  let rev = 0, exp = 0, cash = 0;
  for (const r of rows) {
    if (r.a.type === 'revenue') rev += r.cr - r.d;
    if (r.a.type === 'expense') exp += r.d - r.cr;
    if (r.a.cash) cash += r.d - r.cr;
  }
  return { rev, exp, cash };
}
const vatBp = () => Math.round(parseFloat(db.settings.vat || '0') * 100) || 0;
const mulDiv = (a, b, c) => { const x = BigInt(a) * BigInt(b), y = BigInt(c); return Number((2n * x + y) / (2n * y)); };

// ============ عناصر الواجهة ============
const opt = (items, s) => items.map(([v, t]) => `<option value="${esc(v)}"${String(v) === String(s) ? ' selected' : ''}>${esc(t)}</option>`).join('');
const fld = (label, name, type = 'text', val = '', x = '') => `<label>${esc(label)}<input type="${type}" name="${name}" value="${esc(val)}" ${x}></label>`;
const sel = (label, name, items, s = '') => `<label>${esc(label)}<select name="${name}">${opt(items, s)}</select></label>`;
const card = (title, inner) => `<div class="card"><h2>${esc(title)}</h2>${inner}</div>`;
const form = (name, inner, btn) => `<form data-form="${name}"><div class="grid">${inner}</div><button>${esc(btn || L('حفظ', 'Save'))}</button></form>`;
const none = L => L('لا توجد بيانات', 'No data');
function tbl(head, rows, total) {
  const cell = v => v && v.h !== undefined ? `<td>${v.h}</td>` : `<td${/^[\d(]/.test(String(v)) ? ' class="n"' : ''}>${esc(v)}</td>`;
  let o = '<table><tr>' + head.map(h => `<th>${esc(h)}</th>`).join('') + '</tr>' + rows.map(r => '<tr>' + r.map(cell).join('') + '</tr>').join('');
  if (!rows.length) o += `<tr><td colspan="${head.length}">${esc(none(L))}</td></tr>`;
  if (total) o += '<tr class="total">' + total.map(cell).join('') + '</tr>';
  return o + '</table>';
}
let lastTable = null;
const rep = (title, head, rows, total) => { lastTable = [head, ...rows, ...(total ? [total] : [])].map(r => r.map(v => v && v.h !== undefined ? String(v.h).replace(/<[^>]*>/g, '') : String(v))); return card(title, tbl(head, rows, total)); };
const accOptions = filter => Object.keys(TYPES).map(t => {
  const items = db.accounts.filter(a => a.type === t && (!filter || filter(a)));
  return items.length ? `<optgroup label="${esc(tname(t))}">${opt(items.map(a => [a.id, aname(a)]))}</optgroup>` : '';
}).join('');
const accSel = (label, name, filter) => `<label>${esc(label)}<select name="${name}">${accOptions(filter)}</select></label>`;
const projOpts = () => [['', L('— بدون مشروع —', '— No project —')], ...db.projects.map(p => [p.id, p.name])];

function period(q, extra = '') {
  const y = new Date().getFullYear();
  const s = validDate(q.from || `${y}-01-01`), e = validDate(q.to || `${y}-12-31`);
  return [s, e, `<form class="card" data-nav="${esc(currentPath())}"><div class="grid">${fld(L('من', 'From'), 'from', 'date', s)}${fld(L('إلى', 'To'), 'to', 'date', e)}${extra}</div>
    <button>${L('عرض', 'Show')}</button> <button type="button" data-act="print">${L('طباعة / PDF', 'Print / PDF')}</button> <button name="csv" value="1">${L('تصدير Excel', 'Export Excel')}</button></form>`];
}

function lineChart(series, labels) {
  const top = Math.max(100, ...series.flatMap(s => s[0]));
  let o = '<svg viewBox="0 0 360 200" width="100%" direction="ltr">';
  for (let i = 0; i < 5; i++) { const y = 160 - i * 35; o += `<line x1="45" x2="350" y1="${y}" y2="${y}" stroke="#dbe6f7"/><text x="2" y="${y + 4}" font-size="9">${(top * i / 4 / 100000).toFixed(1)}k</text>`; }
  const xs = labels.map((_, i) => 60 + i * 55);
  for (const [vals, color] of series) {
    const pts = vals.map((v, i) => [xs[i], 160 - Math.max(v, 0) / top * 140]);
    o += `<polyline fill="none" stroke="${color}" stroke-width="2.5" points="${pts.map(p => p[0] + ',' + p[1].toFixed(1)).join(' ')}"/>` + pts.map(p => `<circle cx="${p[0]}" cy="${p[1].toFixed(1)}" r="3.5" fill="${color}"/>`).join('');
  }
  o += labels.map((l, i) => `<text x="${xs[i]}" y="180" font-size="10" text-anchor="middle">${esc(l)}</text>`).join('');
  return o + `</svg><div><span class="c0">●</span> ${L('الإيرادات', 'Revenue')} &nbsp; <span class="c2">●</span> ${L('المصروفات', 'Expenses')}</div>`;
}
function donut(items) {
  items = items.filter(i => i[1] > 0).sort((a, b) => b[1] - a[1]);
  const total = items.reduce((s, i) => s + i[1], 0);
  if (!total) return `<p>${L('لا توجد بيانات بعد', 'Nothing to show yet')}</p>`;
  if (items.length > 4) items = [...items.slice(0, 3), [L('أخرى', 'Other'), items.slice(3).reduce((s, i) => s + i[1], 0)]];
  const col = ['#0a7cff', '#ffa51f', '#18b957', '#8b3cf7'];
  let svg = '<svg viewBox="0 0 42 42" width="170">', off = 25, leg = '';
  items.forEach(([n, v], i) => {
    const p = v * 100 / total;
    svg += `<circle cx="21" cy="21" r="15.915" fill="none" stroke="${col[i]}" stroke-width="7" stroke-dasharray="${p.toFixed(3)} ${(100 - p).toFixed(3)}" stroke-dashoffset="${off.toFixed(3)}"/>`;
    off -= p; leg += `<div><span class="c${i}">●</span> ${esc(n)} ${Math.round(p)}%</div>`;
  });
  return `<div class="legend">${svg}<text x="21" y="22" text-anchor="middle" font-size="3.6">${money(total)}</text></svg><div>${leg}</div></div>`;
}

// ============ الصفحات ============
const MENU = () => [['/', '🏠', 'الرئيسية', 'Home'], ['/operation', '➕', 'عملية جديدة', 'New Transaction'], ['/journal', '📝', 'القيود اليومية', 'Journal Entries'],
  ['/accounts', '⚖️', 'الحسابات العامة', 'General Accounts'], ['/ledger', '📖', 'دفتر الأستاذ', 'Ledger'], ['/projects', '👷', 'المشاريع', 'Projects'],
  ['/cash', '💼', 'حسابات الصندوق', 'Cash Accounts'], ['/flows', '🔁', 'المصروفات والإيرادات', 'Expenses & Revenue'], ['/vat', '🧾', 'ضريبة القيمة المضافة', 'VAT'],
  ['/reports', '📊', 'التقارير المالية', 'Financial Reports'], ['/settings', '⚙️', 'الإعدادات', 'Settings'], ['/backup', '💾', 'النسخ الاحتياطي والأمان', 'Backup & Security'],
  ['/about', 'ℹ️', 'حول البرنامج', 'About']];
const tiles = () => `<div class="grid">${[['/journal', 'القيود اليومية', 'Journal Entries'], ['/trial', 'ميزان المراجعة', 'Trial Balance'], ['/ledger', 'دفتر الأستاذ العام', 'General Ledger'],
  ['/cashflow', 'التدفقات النقدية', 'Cash Flows'], ['/balance', 'قائمة المركز المالي', 'Balance Sheet'], ['/income', 'قائمة الدخل', 'Income Statement'],
  ['/cash', 'تقرير حسابات الصندوق', 'Cash Accounts Report'], ['/monthly', 'التقرير الشهري والسنوي', 'Monthly & Yearly Report'], ['/analytics', 'التقارير التحليلية', 'Analytics'],
  ['/flows', 'المصروفات والإيرادات', 'Expenses & Revenue'], ['/vat', 'تقرير ضريبة القيمة المضافة', 'VAT Report'], ['/projects', 'المشاريع وأرباحها', 'Project Profitability'],
  ['/party', 'كشف حساب عميل / مورد', 'Customer / Supplier Statement']].map(([p, a, e]) => `<a class="tile" href="#${p}">${L(a, e)}</a>`).join('')}</div>`;

const qayd = lines => [...lines].sort((a, b) => (b[1] > 0) - (a[1] > 0)).map(([i, d, c]) =>
  `<tr><td class="n">${d ? money(d) : ''}</td><td class="n">${c ? money(c) : ''}</td><td class="${d ? 'dr' : 'cr'}">${d ? L('من ح/', 'Dr.') : L('إلى ح/', 'Cr.')} ${esc(aname(acc(i)))}</td></tr>`).join('');
const QHEAD = () => `<table class="qayd"><tr><th>${L('مدين', 'Debit')}</th><th>${L('دائن', 'Credit')}</th><th>${L('البيان', 'Description')}</th></tr>`;

function dash() {
  const rows = balances(), { rev, exp, cash } = totals(rows);
  const k = [['k1', '💰', L('إجمالي الإيرادات', 'Total Revenue'), money(rev)], ['k2', '👛', L('إجمالي المصروفات', 'Total Expenses'), money(exp)],
    ['k3', '🏦', L('الرصيد النقدي', 'Cash Balance'), money(cash)], ['k4', '👷', L('إجمالي المشاريع', 'Total Projects'), db.projects.length]];
  const t = new Date(), labels = [], rs = [], es = [];
  for (let b = 5; b >= 0; b--) {
    const idx = t.getFullYear() * 12 + t.getMonth() - b, y = Math.floor(idx / 12), m = idx % 12;
    const r = totals(balances(`${y}-${pad(m + 1)}-01`, `${y}-${pad(m + 1)}-31`));
    labels.push(L(...MONTHS[m])); rs.push(r.rev); es.push(r.exp);
  }
  const last = db.entries.slice(-5).reverse();
  return `<div class="hero"><b>Mizanly</b> ميزانلي<br>${L('إدارة مالية متكاملة .. لنمو أعمالك بثقة', 'Complete financial management, grow with confidence')}</div>
  <div class="grid">${k.map(([c, i, tt, v]) => `<div class="kpi ${c}">${i} ${esc(tt)}<strong>${esc(v)}</strong></div>`).join('')}</div>
  <div class="grid wide">${card(L('أداء الأعمال', 'Business Performance'), lineChart([[rs, '#0a7cff'], [es, '#12a13a']], labels))}
  ${card(L('توزيع المصروفات', 'Expense Breakdown'), donut(rows.filter(r => r.a.type === 'expense').map(r => [aname(r.a), r.d - r.cr])))}
  ${card(L('آخر العمليات', 'Recent Transactions'), tbl([L('التاريخ', 'Date'), L('البيان', 'Description')], last.map(e => [e.date, H(`<a href="#/entry?id=${e.id}">${esc(e.memo)}</a>`)])))}</div>
  ${card(L('التقارير الرئيسية', 'Main Reports'), tiles())}`;
}

function operation() {
  const common = fld(L('التاريخ', 'Date'), 'date', 'date', today(), 'required') + fld(L('المبلغ', 'Amount'), 'amount', 'text', '', 'inputmode="decimal" required')
    + fld(L('البيان', 'Description'), 'memo', 'text', '', 'required maxlength="300"') + fld(L('اسم العميل / المورد', 'Customer / supplier name'), 'party', 'text', '', 'maxlength="120"') + sel(L('المشروع', 'Project'), 'project', projOpts());
  const vat = sel(L('الضريبة', 'Tax'), 'vat', [['none', L('بدون ضريبة', 'No tax')], ['incl', L('المبلغ شامل الضريبة', 'Amount includes VAT')], ['excl', L('تضاف الضريبة على المبلغ', 'Add VAT to amount')]]);
  const hid = k => `<input type="hidden" name="kind" value="${k}">`;
  return card(L('💰 إيراد (قبض نقدي أو فاتورة آجلة)', '💰 Income (cash or credit invoice)'), form('operation', hid('income')
      + accSel(L('حساب الإيراد', 'Revenue account'), 'main', a => a.type === 'revenue')
      + accSel(L('التحصيل', 'Collected into'), 'other', a => a.cash || ['1200', '1205'].includes(a.code)) + common + vat))
    + card(L('👛 مصروف / شراء (نقدي أو آجل)', '👛 Expense / purchase (cash or credit)'), form('operation', hid('expense')
      + accSel(L('حساب المصروف أو الأصل', 'Expense or asset account'), 'main', a => a.type === 'expense' || (a.type === 'asset' && ['14', '15', '16'].includes(a.code.slice(0, 2))))
      + accSel(L('الدفع', 'Paid from'), 'other', a => a.cash || ['2100', '2105', '2110', '2120', '2300', '2340'].includes(a.code)) + common + vat))
    + card(L('🔁 تحويل / تحصيل من عميل / سداد مورد / رأس مال', '🔁 Transfer / customer receipt / supplier payment / capital'), form('operation', hid('transfer')
      + accSel(L('من حساب (دائن)', 'From account (credit)'), 'main') + accSel(L('إلى حساب (مدين)', 'To account (debit)'), 'other') + common));
}
function doOperation(f) {
  let amount = fils(f.amount);
  if (!amount) throw E('أدخل المبلغ', 'Enter the amount');
  const main = Number(f.main), other = Number(f.other), bp = vatBp();
  let tax = 0;
  if (f.vat === 'excl') tax = mulDiv(amount, bp, 10000);
  else if (f.vat === 'incl') { tax = mulDiv(amount, bp, 10000 + bp); amount -= tax; }
  const gross = amount + tax; let lines;
  if (f.kind === 'income') lines = [[other, gross, 0], [main, 0, amount], [aid('2200'), 0, tax]];
  else if (f.kind === 'expense') lines = [[main, amount, 0], [aid('1300'), tax, 0], [other, 0, gross]];
  else if (f.kind === 'transfer' && main !== other) lines = [[other, amount, 0], [main, 0, amount]];
  else throw E('اختر حسابين مختلفين', 'Choose two different accounts');
  const id = postEntry(f.date, f.memo, lines, f.party, f.project);
  return [`/entry?id=${id}`, L(`تم حفظ القيد رقم ${id}`, `Entry ${id} saved`)];
}

function journal(q) {
  const [s, e, f] = period(q);
  const list = db.entries.filter(x => x.date >= s && x.date <= e).sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id);
  let td = 0, tc = 0, body = QHEAD(); const flat = [];
  for (const en of list) {
    body += `<tr class="total"><td colspan="3"><a href="#/entry?id=${en.id}">${L('قيد', 'Entry')} ${en.id}</a> · ${esc(en.date)} · ${esc(en.memo)}</td></tr>` + qayd(en.lines);
    for (const [i, d, c] of en.lines) { td += d; tc += c; flat.push([String(en.id), en.date, en.memo, aname(acc(i)), money(d), money(c)]); }
  }
  if (!list.length) body += `<tr><td colspan="3">${L('لا توجد قيود', 'No entries')}</td></tr>`;
  body += `<tr class="total"><td class="n">${money(td)}</td><td class="n">${money(tc)}</td><td>${L('الإجمالي', 'Total')}</td></tr></table>`;
  lastTable = [[L('رقم', 'No.'), L('التاريخ', 'Date'), L('البيان', 'Description'), L('الحساب', 'Account'), L('مدين', 'Debit'), L('دائن', 'Credit')], ...flat];
  const row = (side, i) => `<div class="qrow"><b>${side === 'd' ? L('من ح/', 'Dr.') : L('إلى ح/', 'Cr.')}</b><select name="${side}a${i}"><option value="">${L('— اختر الحساب —', '— Select account —')}</option>${accOptions()}</select><input name="${side}v${i}" inputmode="decimal" placeholder="${L('المبلغ', 'Amount')}"></div>`;
  const side = (s_, title) => `<div class="side"><h3>${title}</h3>${row(s_, 1)}${row(s_, 2)}<details><summary>${L('+ سطور إضافية', '+ More lines')}</summary>${[3, 4, 5, 6].map(i => row(s_, i)).join('')}</details></div>`;
  const rate = esc(db.settings.vat);
  const nf = `<form class="card noprint" data-form="journal"><h2>${L('قيد يومية جديد', 'New Journal Entry')}</h2>
    <div class="grid">${fld(L('التاريخ', 'Date'), 'date', 'date', today())}${fld(L('البيان', 'Description'), 'memo', 'text', '', 'required maxlength="300"')}</div>
    ${side('d', L('الجانب المدين', 'Debit side'))}${side('c', L('الجانب الدائن', 'Credit side'))}
    ${sel(L('ضريبة القيمة المضافة', 'VAT'), 'vat', [['none', L('بدون ضريبة', 'No tax')], ['in', L(`مشتريات ${rate}% (تضاف في المدين)`, `Purchases ${rate}% (added to debit)`)], ['out', L(`مبيعات ${rate}% (تضاف في الدائن)`, `Sales ${rate}% (added to credit)`)]])}
    <p class="hint">${L('اكتب المبلغ قبل الضريبة، واترك مبلغ الطرف المقابل فارغاً ليُحسب تلقائياً.', "Enter amounts before VAT and leave the opposite side's amount empty to calculate it automatically.")}</p>
    <details><summary>${L('عميل / مورد / مشروع', 'Customer / supplier / project')}</summary><div class="grid">${fld(L('العميل / المورد', 'Customer / supplier'), 'party', 'text', '', 'maxlength="120"')}${sel(L('المشروع', 'Project'), 'project', projOpts())}</div></details><br>
    <button>${L('حفظ القيد', 'Save Entry')}</button></form>`;
  return nf + f + card(L('القيود اليومية', 'Journal Entries'), body);
}
function doJournal(f) {
  const lines = [], blanks = [];
  for (const sd of 'dc') for (let i = 1; i <= 6; i++) {
    const a = f[`${sd}a${i}`], v = fils(f[`${sd}v${i}`]);
    if (v && !a) throw E('اختر الحساب لكل مبلغ كتبته', 'Choose an account for every amount');
    if (a && v) lines.push([Number(a), sd === 'd' ? v : 0, sd === 'c' ? v : 0]);
    else if (a) blanks.push([sd, Number(a)]);
  }
  if (f.vat === 'in' || f.vat === 'out') {
    const bs = f.vat === 'in' ? 'd' : 'c', col = f.vat === 'in' ? 1 : 2;
    const base = lines.reduce((s, l) => s + l[col], 0);
    if (!base || blanks.some(b => b[0] === bs)) throw E('اكتب المبلغ قبل الضريبة في ' + (bs === 'd' ? 'الجانب المدين' : 'الجانب الدائن'), 'Enter the amount before VAT on the ' + (bs === 'd' ? 'debit' : 'credit') + ' side');
    const l = [aid(f.vat === 'in' ? '1300' : '2200'), 0, 0]; l[col] = mulDiv(base, vatBp(), 10000); lines.push(l);
  }
  if (blanks.length > 1) throw E('اترك مبلغاً واحداً فقط فارغاً', 'Leave only one amount empty');
  if (blanks.length) {
    const [sd, a] = blanks[0], diff = lines.reduce((s, l) => s + l[1] - l[2], 0), v = sd === 'd' ? -diff : diff;
    if (v <= 0) throw E('تعذر حساب المبلغ الفارغ، راجع المبالغ', 'Cannot calculate the empty amount, check the figures');
    lines.push([a, sd === 'd' ? v : 0, sd === 'c' ? v : 0]);
  }
  const id = postEntry(f.date, f.memo, lines, f.party, f.project);
  return [`/entry?id=${id}`, L(`تم حفظ القيد رقم ${id}`, `Entry ${id} saved`)];
}
function entry(q) {
  const e = db.entries.find(x => x.id === Number(q.id));
  if (!e) throw E('القيد غير موجود', 'Entry not found');
  let b = `<p>${esc(e.date)} — ${esc(e.memo)} ${esc(e.party)}</p>` + QHEAD() + qayd(e.lines) + '</table>';
  const done = db.entries.find(x => x.reverses === e.id);
  if (done) b += `<p>⚠️ ${L(`تم عكس هذا القيد بالقيد رقم ${done.id}`, `This entry was reversed by entry ${done.id}`)}</p>`;
  else if (!e.reverses) b += `<br><button class="danger" data-act="reverse" data-id="${e.id}">${L('عكس (إلغاء) القيد', 'Reverse (cancel) entry')}</button>`;
  return card(`${L('قيد رقم', 'Entry')} ${e.id}`, b);
}
function reverse(id) {
  const e = db.entries.find(x => x.id === id);
  if (!e || e.reverses || db.entries.some(x => x.reverses === e.id)) throw E('لا يمكن عكس هذا القيد', 'This entry cannot be reversed');
  const n = postEntry(e.date, L(`عكس القيد ${e.id}: ${e.memo}`, `Reversal of entry ${e.id}: ${e.memo}`), e.lines.map(([i, d, c]) => [i, c, d]), e.party, e.project, e.id);
  return [`/entry?id=${n}`, L('تم عكس القيد', 'Entry reversed')];
}

function accounts() {
  const rows = balances().map(r => [r.a.code, H(`<a href="#/ledger?account=${r.a.id}">${esc(aname(r.a))}</a>`), tname(r.a.type), money(['asset', 'expense'].includes(r.a.type) ? r.d - r.cr : r.cr - r.d)]);
  return card(L('حساب جديد', 'New account'), form('account', fld(L('الرمز', 'Code'), 'code', 'text', '', 'required maxlength="12"') + fld(L('اسم الحساب', 'Account name'), 'name', 'text', '', 'required maxlength="80"')
      + sel(L('النوع', 'Type'), 'type', Object.keys(TYPES).map(t => [t, tname(t)])) + sel(L('حساب نقدي (صندوق/بنك)؟', 'Cash or bank account?'), 'cash', [['0', L('لا', 'No')], ['1', L('نعم', 'Yes')]])))
    + card(L('دليل الحسابات وأرصدتها', 'Chart of Accounts & Balances'), tbl([L('الرمز', 'Code'), L('الحساب', 'Account'), L('النوع', 'Type'), L('الرصيد', 'Balance')], rows));
}
function doAccount(f) {
  const code = (f.code || '').trim(), name = (f.name || '').trim();
  if (!code || !name || !TYPES[f.type]) throw E('أكمل بيانات الحساب', 'Complete the account details');
  if (accByCode.has(code)) throw E('رمز الحساب مستخدم', 'Account code already used');
  db.accounts.push({ id: db.seq.acc++, code, ar: name, en: name, type: f.type, cash: f.type === 'asset' && f.cash === '1' });
  index();
  return ['/accounts', L('تمت إضافة الحساب', 'Account added')];
}

function statement(rows, sign, opening) {
  let bal = opening; const out = [['', L('رصيد أول المدة', 'Opening balance'), '', '', money(opening)]];
  for (const r of rows) { bal += sign * (r.d - r.c); out.push([r.date, r.memo, money(r.d), money(r.c), money(bal)]); }
  return out;
}
function accLines(pred, s, e) {                   // سطور حساب ما بين تاريخين، مع الرصيد قبلها
  let before = 0; const rows = [];
  for (const en of db.entries) for (const [i, d, c] of en.lines) {
    if (!pred(en, i)) continue;
    if (en.date < s) before += d - c; else if (en.date <= e) rows.push({ id: en.id, date: en.date, memo: en.memo, d, c });
  }
  rows.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id);
  return [before, rows];
}
function ledger(q) {
  const a = acc(Number(q.account)) || db.accounts[0];
  const [s, e, f] = period(q, sel(L('الحساب', 'Account'), 'account', db.accounts.map(x => [x.id, `${x.code} ${aname(x)}`]), a.id));
  const sign = ['asset', 'expense'].includes(a.type) ? 1 : -1, [before, rows] = accLines((en, i) => i === a.id, s, e);
  return f + rep(L('دفتر الأستاذ: ', 'Ledger: ') + aname(a), [L('التاريخ', 'Date'), L('البيان', 'Description'), L('مدين', 'Debit'), L('دائن', 'Credit'), L('الرصيد', 'Balance')], statement(rows, sign, sign * before));
}
function party(q) {
  const names = [...new Set(db.entries.map(e => e.party).filter(Boolean))].sort();
  const name = q.name || names[0] || '', kind = ['1200', '2100', '2110'].includes(q.kind) ? q.kind : '1200';
  const [s, e, f] = period(q, sel(L('الاسم', 'Name'), 'name', names.map(n => [n, n]), name) + sel(L('نوع الكشف', 'Statement type'), 'kind', [['1200', L('عميل', 'Customer')], ['2100', L('مورد', 'Supplier')], ['2110', L('دائن آخر', 'Other creditor')]], kind));
  const sign = kind === '1200' ? 1 : -1, id = aid(kind), [before, rows] = accLines((en, i) => i === id && en.party === name, s, e);
  return f + rep(L('كشف حساب: ', 'Statement: ') + name, [L('التاريخ', 'Date'), L('البيان', 'Description'), L('مدين', 'Debit'), L('دائن', 'Credit'), L('الرصيد المستحق', 'Balance due')], statement(rows, sign, sign * before));
}
function trial(q) {
  const [s, e, f] = period(q); let td = 0, tc = 0; const data = [];
  for (const r of balances('0000-01-01', e)) { const n = net(r); if (n) { data.push([r.a.code, aname(r.a), money(Math.max(n, 0)), money(Math.max(-n, 0))]); td += Math.max(n, 0); tc += Math.max(-n, 0); } }
  return f + rep(L('ميزان المراجعة حتى ', 'Trial balance as of ') + e, [L('الرمز', 'Code'), L('الحساب', 'Account'), L('مدين', 'Debit'), L('دائن', 'Credit')], data, ['', L('الإجمالي', 'Total'), money(td), money(tc)]);
}
function income(q) {
  const [s, e, f] = period(q), rows = balances(s, e), { rev, exp } = totals(rows);
  const data = [...rows.filter(r => r.a.type === 'revenue' && r.cr !== r.d).map(r => [tname('revenue'), aname(r.a), money(r.cr - r.d)]), ['', L('إجمالي الإيرادات', 'Total Revenue'), money(rev)],
    ...rows.filter(r => r.a.type === 'expense' && r.cr !== r.d).map(r => [tname('expense'), aname(r.a), money(r.d - r.cr)]), ['', L('إجمالي المصروفات', 'Total Expenses'), money(exp)]];
  return f + rep(L('قائمة الدخل (الأرباح والخسائر)', 'Income Statement (Profit & Loss)'), [L('القسم', 'Section'), L('البند', 'Item'), L('المبلغ', 'Amount')], data, ['', L('صافي الربح / (الخسارة)', 'Net profit / (loss)'), money(rev - exp)]);
}
function balance(q) {
  const [s, e, f] = period(q), rows = balances('0000-01-01', e), { rev, exp } = totals(rows); let data = []; const sums = {};
  for (const [t, sg] of [['asset', 1], ['liability', -1], ['equity', -1]]) {
    const items = rows.filter(r => r.a.type === t && r.d !== r.cr).map(r => [tname(t), aname(r.a), sg * (r.d - r.cr)]);
    if (t === 'equity') items.push([tname(t), L('صافي الأرباح المتراكمة (غير المقفلة)', 'Accumulated net profit (unclosed)'), rev - exp]);
    sums[t] = items.reduce((s2, i) => s2 + i[2], 0);
    data = data.concat(items.map(([a, b, v]) => [a, b, money(v)]), [['', L('إجمالي ', 'Total ') + tname(t), money(sums[t])]]);
  }
  return f + rep(L('قائمة المركز المالي في ', 'Balance sheet as of ') + e, [L('القسم', 'Section'), L('البند', 'Item'), L('المبلغ', 'Amount')], data, ['', L('الخصوم + حقوق الملكية', 'Liabilities + Equity'), money(sums.liability + sums.equity)]);
}
function cashflow(q) {
  const [s, e, f] = period(q), sums = new Map();
  for (const en of db.entries) {
    if (en.date < s || en.date > e || !en.lines.some(l => acc(l[0]).cash)) continue;
    for (const [i, d, c] of en.lines) if (!acc(i).cash) sums.set(i, (sums.get(i) || 0) + c - d);
  }
  const grp = a => a.type === 'asset' && ['15', '16', '17'].includes(a.code.slice(0, 2)) ? 1 : (a.type === 'equity' || a.code.startsWith('25')) ? 2 : 0;
  const names = [[L('تشغيلية', 'Operating'), L('صافي التدفقات التشغيلية', 'Net operating cash flow')], [L('استثمارية', 'Investing'), L('صافي التدفقات الاستثمارية', 'Net investing cash flow')], [L('تمويلية', 'Financing'), L('صافي التدفقات التمويلية', 'Net financing cash flow')]];
  const data = []; let all = 0;
  names.forEach(([g, tot], gi) => {
    const items = [...sums].filter(([i, v]) => v && grp(acc(i)) === gi).sort((a, b) => acc(a[0]).code < acc(b[0]).code ? -1 : 1);
    items.forEach(([i, v]) => data.push([g, aname(acc(i)), money(v)])); const t = items.reduce((x, y) => x + y[1], 0); all += t; data.push(['', tot, money(t)]);
  });
  const opening = balances('0000-01-01', new Date(Date.parse(s) - 864e5).toISOString().slice(0, 10)).filter(r => r.a.cash).reduce((x, r) => x + net(r), 0);
  data.push(['', L('النقد أول المدة', 'Opening cash'), money(opening)]);
  return f + rep(L('قائمة التدفقات النقدية', 'Cash Flow Statement'), [L('النشاط', 'Activity'), L('البند', 'Item'), L('المبلغ', 'Amount')], data, ['', L('النقد آخر المدة', 'Closing cash'), money(opening + all)]);
}
function cash(q) {
  const [s, e, f] = period(q), prev = new Map(balances('0000-01-01', new Date(Date.parse(s) - 864e5).toISOString().slice(0, 10)).map(r => [r.a.id, net(r)]));
  const data = balances(s, e).filter(r => r.a.cash).map(r => [aname(r.a), money(prev.get(r.a.id)), money(r.d), money(r.cr), money(prev.get(r.a.id) + r.d - r.cr)]);
  return f + rep(L('الحسابات في الصندوق والبنك', 'Cash & Bank Accounts'), [L('الحساب', 'Account'), L('أول المدة', 'Opening'), L('مقبوضات', 'Receipts'), L('مدفوعات', 'Payments'), L('الرصيد', 'Balance')], data);
}
function flows(q) {
  const [s, e, f] = period(q), rows = balances(s, e), { rev, exp } = totals(rows);
  const data = rows.filter(r => ['revenue', 'expense'].includes(r.a.type) && r.d !== r.cr).map(r => [tname(r.a.type), aname(r.a), money(r.a.type === 'revenue' ? r.cr - r.d : r.d - r.cr)]);
  return f + rep(L('المصروفات والإيرادات', 'Expenses & Revenue'), [L('النوع', 'Type'), L('الحساب', 'Account'), L('المبلغ', 'Amount')], data, ['', L('الصافي', 'Net'), money(rev - exp)]);
}
function vat(q) {
  const [s, e, f] = period(q), rows = new Map(balances(s, e).map(r => [r.a.code, r])), o = rows.get('2200'), i = rows.get('1300');
  const out = o.cr - o.d, inp = i.d - i.cr;
  return f + `<p>${L('الرقم الضريبي TRN: ', 'TRN: ')}${esc(db.settings.trn || '—')} · ${L('النسبة', 'Rate')} ${esc(db.settings.vat)}%</p>`
    + rep(L('تقرير ضريبة القيمة المضافة', 'VAT Report'), [L('البند', 'Item'), L('المبلغ', 'Amount')], [[L('ضريبة المخرجات (المبيعات)', 'Output VAT (sales)'), money(out)], [L('ضريبة المدخلات (المشتريات)', 'Input VAT (purchases)'), money(inp)]], [L('صافي المستحق / (القابل للاسترداد)', 'Net payable / (refundable)'), money(out - inp)])
    + `<p class="hint">${L('تقرير داخلي للمراجعة، وليس إقراراً ضريبياً. إذا سجلت سداد الضريبة على حسابيها فاختر فترة لا تشمل قيد السداد.', 'Internal review report, not a tax return. If you posted a VAT payment to these accounts, choose a period that excludes it.')}</p>`;
}
function monthly(q) {
  const y = /^\d{4}$/.test(q.year || '') ? Number(q.year) : new Date().getFullYear(); let tr = 0, te = 0; const data = [];
  for (let m = 1; m <= 12; m++) { const r = totals(balances(`${y}-${pad(m)}-01`, `${y}-${pad(m)}-31`)); data.push([L(...MONTHS[m - 1]), money(r.rev), money(r.exp), money(r.rev - r.exp)]); tr += r.rev; te += r.exp; }
  return `<form class="card" data-nav="/monthly">${fld(L('السنة', 'Year'), 'year', 'number', y)}<br><button>${L('عرض', 'Show')}</button> <button name="csv" value="1">${L('تصدير Excel', 'Export Excel')}</button></form>`
    + rep(`${L('التقرير الشهري والسنوي', 'Monthly report')} ${y}`, [L('الشهر', 'Month'), L('الإيرادات', 'Revenue'), L('المصروفات', 'Expenses'), L('الصافي', 'Net')], data, [L('إجمالي السنة', 'Year total'), money(tr), money(te), money(tr - te)]);
}
function analytics(q) {
  const [s, e, f] = period(q), rows = balances(s, e), { rev, exp } = totals(rows);
  return f + card(L('هامش صافي الربح', 'Net profit margin'), `<h1>${rev ? ((rev - exp) * 100 / rev).toFixed(1) + '%' : '—'}</h1>`)
    + card(L('توزيع المصروفات', 'Expense Breakdown'), donut(rows.filter(r => r.a.type === 'expense').map(r => [aname(r.a), r.d - r.cr])))
    + card(L('توزيع الإيرادات', 'Revenue Breakdown'), donut(rows.filter(r => r.a.type === 'revenue').map(r => [aname(r.a), r.cr - r.d])));
}
const ST = () => [['جاري', 'Ongoing'], ['مكتمل', 'Completed'], ['متوقف', 'On hold']];
function projects() {
  const data = db.projects.map(p => { const r = totals(balances('0000-01-01', '9999-12-31', p.id)); const st = ST().find(x => x[0] === p.status); return [p.name, p.client || '', st ? L(...st) : p.status, money(p.value), money(r.rev), money(r.exp), money(r.rev - r.exp)]; });
  return card(L('مشروع جديد / تحديث حالة (بنفس الاسم)', 'New project / update (same name)'), form('project', fld(L('اسم المشروع', 'Project name'), 'name', 'text', '', 'required maxlength="100"')
      + fld(L('العميل', 'Client'), 'client', 'text', '', 'maxlength="100"') + fld(L('قيمة العقد', 'Contract value'), 'value', 'text', '', 'inputmode="decimal"') + sel(L('الحالة', 'Status'), 'status', ST().map(x => [x[0], L(...x)]))))
    + rep(L('المشاريع وأرباحها', 'Project Profitability'), [L('المشروع', 'Project'), L('العميل', 'Client'), L('الحالة', 'Status'), L('قيمة العقد', 'Contract value'), L('الإيرادات', 'Revenue'), L('التكاليف', 'Costs'), L('الربح', 'Profit')], data)
    + `<button data-act="csv">${L('تصدير Excel', 'Export Excel')}</button>`;
}
function doProject(f) {
  const name = (f.name || '').trim(); if (!name) throw E('اكتب اسم المشروع', 'Enter the project name');
  const old = db.projects.find(p => p.name === name), status = ST().some(x => x[0] === f.status) ? f.status : 'جاري';
  if (old) { old.client = (f.client || '').trim() || old.client; if (f.value) old.value = fils(f.value); old.status = status; }
  else db.projects.push({ id: db.seq.proj++, name, client: (f.client || '').trim(), value: fils(f.value), status });
  return ['/projects', L('تم حفظ المشروع', 'Project saved')];
}

function settings() {
  return card(L('إعدادات النظام', 'System Settings'), form('settings', fld(L('اسم الشركة', 'Company name'), 'company', 'text', db.settings.company, 'maxlength="100"')
      + fld(L('الرقم الضريبي TRN', 'Tax number (TRN)'), 'trn', 'text', db.settings.trn, 'maxlength="30"') + fld(L('نسبة الضريبة %', 'VAT rate %'), 'vat', 'text', db.settings.vat, 'inputmode="decimal"')))
    + card(L('تغيير كلمة المرور', 'Change password'), form('password', fld(L('كلمة المرور الحالية', 'Current password'), 'old', 'password', '', 'required autocomplete="current-password"')
      + fld(L('الجديدة (8 خانات على الأقل)', 'New (min. 8 characters)'), 'new', 'password', '', 'required autocomplete="new-password"') + fld(L('تأكيد الجديدة', 'Confirm new'), 'new2', 'password', '', 'required autocomplete="new-password"'), L('تغيير', 'Change')));
}
function doSettings(f) {
  const r = fils(f.vat) / 100; if (r > 100) throw E('نسبة ضريبة غير صحيحة', 'Invalid VAT rate');
  db.settings = { company: (f.company || '').trim().slice(0, 100), trn: (f.trn || '').trim().slice(0, 30), vat: String(r) };
  return ['/settings', L('تم الحفظ', 'Saved')];
}
async function doPassword(f) {
  try { await open(await deriveKey(f.old, vault.salt, vault.iter), vault); } catch (_) { throw E('كلمة المرور الحالية خطأ', 'Current password is wrong'); }
  checkPw(f.new, f.new2);
  const salt = crypto.getRandomValues(new Uint8Array(16)); key = await deriveKey(f.new, salt, ITER); vault = { ...vault, salt, iter: ITER };
  return ['/settings', L('تم تغيير كلمة المرور', 'Password changed')];
}
function checkPw(a, b) {
  if ((a || '').length < 8) throw E('كلمة المرور 8 خانات على الأقل', 'Password must be at least 8 characters');
  if (a !== b) throw E('كلمتا المرور غير متطابقتين', 'Passwords do not match');
}

function backup() {
  return card(L('النسخ الاحتياطي', 'Backup'), `<p>${L('البيانات مخزنة مشفرة داخل هذا الجهاز فقط. إذا حذفت بيانات المتصفح أو تغيّر الجهاز تضيع، فاحفظ نسخة احتياطية بانتظام (الملف مشفر بكلمة مرورك).', 'Data is stored encrypted on this device only. Clearing browser data or changing device loses it, so save backups regularly (the file is encrypted with your password).')}</p>
      <button data-act="export">${L('تنزيل نسخة احتياطية مشفرة', 'Download encrypted backup')}</button>`)
    + card(L('استرجاع نسخة', 'Restore a backup'), `<form data-form="import"><div class="grid">${fld(L('ملف النسخة (.mizanly)', 'Backup file (.mizanly)'), 'file', 'file', '', 'accept=".mizanly,.aurex,application/json" required')
      + fld(L('كلمة مرور النسخة', 'Backup password'), 'pw', 'password', '', 'required autocomplete="off"')}</div><p class="hint">${L('⚠️ الاسترجاع يستبدل كل البيانات الحالية، وتصبح كلمة مرور النسخة هي كلمة المرور.', '⚠️ Restoring replaces all current data, and the backup password becomes your password.')}</p><button class="danger">${L('استرجاع', 'Restore')}</button></form>`)
    + card(L('الأمان', 'Security'), `<p>${L('🔒 التشفير AES-256 والقفل التلقائي بعد 5 دقائق بلا استخدام. لا يتصل التطبيق بأي سيرفر.', '🔒 AES-256 encryption with auto-lock after 5 idle minutes. The app never contacts any server.')}</p>
      <button data-act="lock">${L('قفل الآن', 'Lock now')}</button>`)
    + card(L('حذف كل البيانات', 'Erase all data'), `<form data-form="wipe"><p>${L('اكتب كلمة', 'Type the word')} <b>${L('حذف', 'DELETE')}</b> ${L('للتأكيد. لا يمكن التراجع.', 'to confirm. This cannot be undone.')}</p><div class="grid">${fld('', 'word', 'text', '', 'autocomplete="off"')}</div><button class="danger">${L('حذف كل شيء', 'Erase everything')}</button></form>`);
}
function exportBackup() {
  const j = JSON.stringify({ aurex: 1, salt: toB64(vault.salt), iter: vault.iter, iv: toB64(vault.iv), ct: toB64(vault.ct) });
  download(`mizanly-backup-${today()}.mizanly`, j, 'application/json');
}
async function doImport(f) {
  const file = f.file; if (!(file instanceof File) || file.size > 50e6) throw E('ملف غير صالح', 'Invalid file');
  let r; try { r = JSON.parse(await file.text()); const rec = { v: 1, salt: fromB64(r.salt), iter: Number(r.iter), iv: fromB64(r.iv), ct: fromB64(r.ct) };
    if (!(rec.iter >= 100000 && rec.iter <= 5000000)) throw 0;
    const k = await deriveKey(f.pw, rec.salt, rec.iter); let d; try { d = await open(k, rec); } catch (_) { throw E('كلمة مرور النسخة خطأ', 'Wrong backup password'); }
    db = validate(d); key = k; vault = rec; index();
  } catch (x) { if (x instanceof Error && x.message) throw x; throw E('ملف غير صالح', 'Invalid file'); }
  return ['/', L('تم استرجاع النسخة', 'Backup restored')];
}
async function doWipe(f) {
  if ((f.word || '').trim().toUpperCase() !== L('حذف', 'DELETE')) throw E('اكتب كلمة التأكيد', 'Type the confirmation word');
  await idbDel('vault'); db = null; key = null; vault = null; mode = 'setup'; return null;
}
const about = () => card(L('حول البرنامج', 'About'), `<p>${L('ميزانلي Mizanly · الإصدار 2.1.0', 'Mizanly · Version 2.1.0')}<br>${L('نظام محاسبة بالقيد المزدوج. شريكك في النجاح.', 'Double-entry accounting system. Your partner in success.')}</p><p>${L('الدعم عبر واتساب', 'WhatsApp support')}: <a href="https://wa.me/971545014823" target="_blank" rel="noopener noreferrer" dir="ltr">+971 54 501 4823</a></p>`);
const reports = () => card(L('التقارير المالية', 'Financial Reports'), tiles());

const ROUTES = { '/': dash, '/operation': operation, '/journal': journal, '/entry': entry, '/accounts': accounts, '/ledger': ledger, '/party': party, '/trial': trial, '/income': income,
  '/balance': balance, '/cashflow': cashflow, '/cash': cash, '/flows': flows, '/vat': vat, '/monthly': monthly, '/analytics': analytics, '/projects': projects, '/reports': reports,
  '/settings': settings, '/backup': backup, '/about': about };
const ACTIONS = { operation: doOperation, journal: doJournal, account: doAccount, project: doProject, settings: doSettings, password: doPassword, import: doImport, wipe: doWipe };

// ============ التشغيل والأمان ============
const parseHash = () => { const [p, qs = ''] = (location.hash.slice(1) || '/').split('?'); return { path: p, q: Object.fromEntries(new URLSearchParams(qs)) }; };
const currentPath = () => parseHash().path;
const go = (path, params) => { const u = '#' + path + (params && [...params].length ? '?' + new URLSearchParams(params) : ''); if (location.hash === u) draw(); else location.hash = u; };
function download(name, text, type) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
// تصدير Excel حقيقي (.xlsx) بدون مكتبات: ملف ZIP بدون ضغط + XML. النصوص تُكتب كنص فقط فلا تُنفَّذ كمعادلات.
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = b => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function zipStore(files) {
  const enc = new TextEncoder(), parts = [], cen = []; let off = 0;
  const u16 = n => [n & 255, (n >> 8) & 255], u32 = n => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
  for (const [name, text] of files) {
    const nb = enc.encode(name), d = enc.encode(text), c = crc32(d);
    const lh = new Uint8Array([0x50, 0x4b, 3, 4, 20, 0, 0, 8, 0, 0, 0, 0, 0x21, 0, ...u32(c), ...u32(d.length), ...u32(d.length), ...u16(nb.length), 0, 0]);
    parts.push(lh, nb, d);
    cen.push(new Uint8Array([0x50, 0x4b, 1, 2, 20, 0, 20, 0, 0, 8, 0, 0, 0, 0, 0x21, 0, ...u32(c), ...u32(d.length), ...u32(d.length), ...u16(nb.length), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...u32(off)]), nb);
    off += lh.length + nb.length + d.length;
  }
  const csz = cen.reduce((a, b) => a + b.length, 0);
  const end = new Uint8Array([0x50, 0x4b, 5, 6, 0, 0, 0, 0, ...u16(files.length), ...u16(files.length), ...u32(csz), ...u32(off), 0, 0]);
  return new Blob([...parts, ...cen, end], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
function xlsxDownload(name) {
  if (!lastTable) return;
  const X = v => String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const col = i => String.fromCharCode(65 + i % 26), numRe = /^-?\d{1,3}(,\d{3})*(\.\d+)?$|^-?\d+(\.\d+)?$/;
  const rows = lastTable.map((r, ri) => `<row r="${ri + 1}">` + r.map((v, ci) => {
    const ref = col(ci) + (ri + 1), t = String(v).trim();
    if (ri > 0 && numRe.test(t) && !/^0\d/.test(t) && t.replace(/[,.-]/g, '').length < 16) return `<c r="${ref}"><v>${t.replace(/,/g, '')}</v></c>`;
    return `<c r="${ref}" t="inlineStr"${ri === 0 ? ' s="1"' : ''}><is><t xml:space="preserve">${X(v)}</t></is></c>`;
  }).join('') + '</row>').join('');
  const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"', hd = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const files = [
    ['[Content_Types].xml', hd + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'],
    ['_rels/.rels', hd + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
    ['xl/workbook.xml', hd + `<workbook ${ns} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Mizanly" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', hd + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'],
    ['xl/styles.xml', hd + `<styleSheet ${ns}><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
    ['xl/worksheets/sheet1.xml', hd + `<worksheet ${ns}><sheetViews><sheetView rightToLeft="${lang === 'ar' ? 1 : 0}" workbookViewId="0"/></sheetViews><cols><col min="1" max="8" width="20" customWidth="1"/></cols><sheetData>${rows}</sheetData></worksheet>`]
  ];
  const a = document.createElement('a'); a.href = URL.createObjectURL(zipStore(files)); a.download = `mizanly-${name}.xlsx`; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
const csvDownload = xlsxDownload;
const FAILS = 'aurex_fails';
const failState = () => { try { return JSON.parse(localStorage.getItem(FAILS)) || { n: 0, t: 0 }; } catch (_) { return { n: 0, t: 0 }; } };
const waitMs = s => s.n >= 3 ? Math.min(3600e3, 30e3 * 2 ** (s.n - 3)) : 0;
const setFail = s => { try { localStorage.setItem(FAILS, JSON.stringify(s)); } catch (_) {} };

async function unlock(f) {
  const st = failState(), left = st.t + waitMs(st) - Date.now();
  if (left > 0) throw E(`حاول بعد ${Math.ceil(left / 1000)} ثانية`, `Try again in ${Math.ceil(left / 1000)} seconds`);
  try {
    const k = await deriveKey(f.pw || '', vault.salt, vault.iter);
    db = await open(k, vault); key = k; index(); mode = 'app'; setFail({ n: 0, t: 0 }); return ['/', ''];
  } catch (_) { st.n++; st.t = Date.now(); setFail(st); throw E('كلمة المرور خطأ', 'Wrong password'); }
}
async function setup(f) {
  checkPw(f.pw, f.pw2);
  const salt = crypto.getRandomValues(new Uint8Array(16)); key = await deriveKey(f.pw, salt, ITER);
  db = freshDB(); index(); vault = { v: 1, salt, iter: ITER }; await save(); mode = 'app'; return ['/', L('تم إنشاء التطبيق', 'Created')];
}
function lockNow() { db = null; key = null; accById = new Map(); accByCode = new Map(); mode = 'lock'; draw(); }

const langBtn = `<button class="hb" data-act="lang">عربي / EN</button>`;
function draw() {
  document.documentElement.lang = lang; document.documentElement.dir = lang === 'en' ? 'ltr' : 'rtl';
  const app = $('#app'); let msg = '';
  if (flash) { msg = `<div class="msg${flashErr ? ' err' : ''}">${esc(flash)}</div>`; flash = ''; }
  if (mode === 'boot') return;
  if (mode !== 'app') {
    const first = mode === 'setup';
    app.innerHTML = `<header><span>Mizanly</span><span>${langBtn}</span></header><div class="lock">${msg}${card(first ? L('إنشاء كلمة مرور التطبيق', 'Create your app password') : L('فتح التطبيق', 'Unlock'),
      `<form data-form="${first ? 'setup' : 'unlock'}">${fld(L('كلمة المرور', 'Password'), 'pw', 'password', '', `required autocomplete="${first ? 'new-password' : 'current-password'}"`)}${first ? '<br>' + fld(L('تأكيد كلمة المرور', 'Confirm password'), 'pw2', 'password', '', 'required autocomplete="new-password"') + `<p class="hint">${L('⚠️ كلمة المرور تشفّر بياناتك. إذا نسيتها فلا يمكن استرجاع البيانات. اختر 8 خانات أو أكثر.', '⚠️ Your password encrypts your data. If you forget it, the data cannot be recovered. Use 8+ characters.')}</p>` : ''}<br><button>${first ? L('إنشاء', 'Create') : L('فتح', 'Unlock')}</button></form>`)}</div>`;
    return;
  }
  const { path, q } = parseHash(); let body;
  try { lastTable = null; const fn = ROUTES[path]; body = fn ? fn(q) : card(L('غير موجود', 'Not found'), ''); } catch (x) { body = `<div class="msg err">${esc(x.message)}</div>`; }
  const co = db.settings.company ? `<span>🏢 ${esc(db.settings.company)}</span>` : '';
  app.innerHTML = `<header><span>📅 ${today()}</span>${co}<span><button class="hb" data-act="lock">🔒</button>${langBtn}</span></header><div class="wrap"><nav>${MENU().map(([p, i, a, e]) => `<a class="${p === path ? 'on' : ''}" href="#${p}">${i} ${L(a, e)}</a>`).join('')}</nav><main>${msg}${body}</main></div>`;
  window.scrollTo(0, 0);
}

document.addEventListener('click', async ev => {
  const t = ev.target.closest('[data-act]'); if (!t) return; const a = t.dataset.act;
  try {
    if (a === 'lang') { lang = lang === 'en' ? 'ar' : 'en'; try { localStorage.setItem('lang', lang); } catch (_) {} draw(); }
    else if (a === 'lock') lockNow();
    else if (a === 'print') window.print();
    else if (a === 'export') exportBackup();
    else if (a === 'csv') csvDownload(currentPath().slice(1) || 'report');
    else if (a === 'reverse') { if (!confirm(L('عكس هذا القيد؟', 'Reverse this entry?'))) return; const [to, m] = reverse(Number(t.dataset.id)); await save(); flash = m; go(to); }
  } catch (x) { flash = x.message; flashErr = true; draw(); flashErr = false; }
});
document.addEventListener('submit', async ev => {
  const f = ev.target; ev.preventDefault();
  if (f.dataset.nav) {
    const p = new URLSearchParams(); for (const [k, v] of new FormData(f)) if (k !== 'csv' && v !== '') p.set(k, v);
    if (ev.submitter && ev.submitter.name === 'csv') { try { ROUTES[currentPath()](Object.fromEntries(p)); csvDownload(currentPath().slice(1)); } catch (x) { flash = x.message; flashErr = true; draw(); flashErr = false; } return; }
    return go(f.dataset.nav, p);
  }
  const name = f.dataset.form; if (!name) return;
  const data = Object.fromEntries(new FormData(f)), btn = f.querySelector('button:not([type=button])'); if (btn) btn.disabled = true;
  try {
    const fn = name === 'setup' ? setup : name === 'unlock' ? unlock : ACTIONS[name];
    const r = await fn(data);
    if (name !== 'setup' && name !== 'unlock' && db) await save();
    if (name === 'wipe') { flash = L('تم حذف كل البيانات', 'All data erased'); return draw(); }
    flash = r[1]; mode === 'app' && (name === 'setup' || name === 'unlock') ? go('/') : go(r[0]);
    if (name === 'unlock' || name === 'setup') draw();
  } catch (x) { flash = x.message || String(x); flashErr = true; draw(); flashErr = false; }
});
window.addEventListener('hashchange', () => { if (mode === 'app') draw(); });

// القفل التلقائي
let idle = Date.now(), hiddenAt = 0;
['pointerdown', 'keydown', 'touchstart'].forEach(e => document.addEventListener(e, () => { idle = Date.now(); }, { passive: true }));
setInterval(() => { if (mode === 'app' && Date.now() - idle > 300e3) lockNow(); }, 10000);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hiddenAt = Date.now();
  else if (mode === 'app' && hiddenAt && Date.now() - hiddenAt > 120e3) lockNow();
});
if (window.top !== window.self) document.documentElement.style.display = 'none';   // منع التضمين داخل إطار

(async () => {
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (_) {}
  try { if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js'); } catch (_) {}
  vault = await idbGet('vault'); mode = vault ? 'lock' : 'setup'; draw();
})();
})();
