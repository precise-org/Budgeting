/*
 * ตรวจเลย์เอาต์ทั้งเว็บ (Playwright ↔ fake-supabase ↔ Postgres จริง): เปิดทุกหน้าของทุกบทบาท ทั้งจอเดสก์ท็อปและมือถือ แล้วหา
 *   1) กล่อง (บล็อก) ที่ซ้อนทับกับพี่น้องข้างเคียง — เช่น margin ติดลบดึงข้อความไปทับแถบ / การ์ด
 *   2) ข้อความที่พิมพ์ทับกัน (คนละ element)
 *   3) ข้อความที่ถูกตัดขอบ (overflow hidden โดยไม่มี ellipsis) และหน้าที่ล้นจอแนวนอน (เฉพาะมือถือ)
 *   ผลที่เจอแสดงแบบรวมตามหน้า/ชนิด element · ไม่เจอเลย = ผ่าน
 *   PGDATABASE=<db> node web_layout.js     (ฐานข้อมูลต้องรัน shim.sql + schema_v2_all.sql แล้ว)
 *   ใส่ LAYOUT_SHOT=<โฟลเดอร์> เพื่อเก็บภาพหน้าที่มีปัญหา
 */
const path = require('path');
const { chromium } = require('playwright');
const { startFake } = require('./fake-supabase');
const PAGE = 'file://' + path.resolve(__dirname, '../../index.html');

const ROLES = [
  ['business', 'biz@example.com'], ['assistant', 'ast@example.com'], ['controller', 'ctrl@example.com'],
  ['purchasing', 'pur@example.com'], ['accountant', 'acc@example.com'], ['admin', 'admin@example.com']
];
const VIEWPORTS = [['desktop', 1366, 900], ['mobile', 390, 800]];

/** ทำงานในหน้าเว็บ: คืนรายการปัญหา { kind, a, b, detail } */
function scanInPage() {
  const out = [];
  const root = document.getElementById('app');
  if (!root) return out;
  const cls = (el) => el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).slice(0, 3).join('.') : '');
  const sig = (el) => { const parts = []; for (let e = el, i = 0; e && e !== root && i < 3; e = e.parentElement, i++) parts.unshift(cls(e)); return parts.join(' > '); };
  /** ถูกตัดทิ้งโดยกล่องที่เลื่อนได้ (overflow-y: auto / scroll) — ส่วนที่เลื่อนพ้นกรอบมองไม่เห็นจริง ไม่นับว่าทับกับเนื้อหาข้างนอก */
  const clippedByScroller = (el) => {
    const r = el.getBoundingClientRect();
    for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (['auto', 'scroll'].includes(cs.overflowY) && e.scrollHeight > e.clientHeight + 2) { const b = e.getBoundingClientRect(); if (r.bottom <= b.top + 1 || r.top >= b.bottom - 1) return true; }
    }
    return false;
  };
  const visible = (el) => { if (inClosedDetails(el) || clippedByScroller(el)) return false; const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 1 && r.height > 1 && cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0'; };
  const floating = (el) => { for (let e = el; e && e !== document.body; e = e.parentElement) { const cs = getComputedStyle(e); if (['absolute', 'fixed', 'sticky'].includes(cs.position) || (cs.transform && cs.transform !== 'none')) return true; } return false; };
  // เนื้อหาในกล่องพับ (details) ที่ยังปิดอยู่ ไม่ถูกวาด — ไม่นับ
  const inClosedDetails = (el) => { for (let e = el; e && e !== root; e = e.parentElement) { const d = e.parentElement; if (d && d.tagName === 'DETAILS' && !d.open && e.tagName !== 'SUMMARY') return true; } return false; };
  const SKIP = new Set(['SCRIPT', 'STYLE', 'OPTION', 'BR', 'INPUT', 'TEXTAREA', 'SELECT', 'SVG', 'PATH', 'TEMPLATE', 'COL', 'COLGROUP']);
  const inter = (a, b) => ({ x: Math.min(a.right, b.right) - Math.max(a.left, b.left), y: Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) });

  // 1) กล่องพี่น้องที่ซ้อนทับกัน (แนวตั้งทับกันเกิน 2px และแนวนอนทับกัน)
  root.querySelectorAll('*').forEach((el) => {
    if (SKIP.has(el.tagName.toUpperCase()) || !visible(el) || floating(el)) return;
    if (getComputedStyle(el).display === 'inline') return;
    for (let n = el.nextElementSibling; n; n = n.nextElementSibling) {
      if (SKIP.has(n.tagName.toUpperCase()) || !visible(n) || floating(n) || getComputedStyle(n).display === 'inline') continue;
      const i = inter(el.getBoundingClientRect(), n.getBoundingClientRect());
      if (i.x > 2 && i.y > 2) out.push({ kind: 'box-overlap', a: sig(el), b: sig(n), detail: Math.round(i.y) + 'px ซ้อนแนวตั้ง · "' + (el.textContent || '').trim().slice(0, 30) + '" / "' + (n.textContent || '').trim().slice(0, 30) + '"' });
    }
  });

  // 1b) ข้อความสองกล่องที่เรียงต่อกันแนวตั้งแต่ชิดติดกันเกินไป (ช่องว่าง < 3px · ทั้งคู่มีข้อความ · ไม่นับตาราง / แถวใน grid)
  root.querySelectorAll('*').forEach((el) => {
    const n = el.nextElementSibling;
    if (!n || SKIP.has(el.tagName.toUpperCase()) || SKIP.has(n.tagName.toUpperCase()) || !visible(el) || !visible(n) || floating(el) || floating(n)) return;
    if (!/^(P|H[1-6]|DIV)$/.test(el.tagName.toUpperCase()) || !/^(P|H[1-6]|DIV)$/.test(n.tagName.toUpperCase())) return;
    const cs = getComputedStyle(el), cn = getComputedStyle(n);
    if (cs.display === 'inline' || cn.display === 'inline') return;
    if (!(el.textContent || '').trim() || !(n.textContent || '').trim()) return;
    // เฉพาะเมื่อมีข้อความ "ของตัวเอง" (text node ตรง ๆ) ทั้งคู่ — กล่องที่เป็นแค่ตัวห่อไม่นับ
    const own = (e) => Array.from(e.childNodes).some((c) => c.nodeType === 3 && c.nodeValue.trim());
    if (!own(el) || !own(n)) return;
    const a = el.getBoundingClientRect(), b = n.getBoundingClientRect();
    const gap = b.top - a.bottom, ix = inter(a, b).x;
    if (gap >= -1 && gap < 3 && ix > Math.min(a.width, b.width) * 0.5 && b.top >= a.bottom - 1) out.push({ kind: 'text-too-tight', a: sig(el), b: sig(n), detail: 'ช่องว่าง ' + Math.round(gap) + 'px · "' + el.textContent.trim().slice(0, 24) + '" / "' + n.textContent.trim().slice(0, 24) + '"' });
  });

  // 2) ข้อความทับกันคนละ element
  const texts = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    if (!t.nodeValue.trim()) continue;
    const el = t.parentElement;
    if (!el || SKIP.has(el.tagName.toUpperCase()) || !visible(el) || floating(el)) continue;
    const range = document.createRange(); range.selectNodeContents(t);
    Array.from(range.getClientRects()).forEach((r) => { if (r.width > 1 && r.height > 3) texts.push({ el, r, s: t.nodeValue.trim().slice(0, 24) }); });
  }
  const seen = new Set();
  for (let i = 0; i < texts.length; i++) {
    for (let j = i + 1; j < texts.length; j++) {
      const a = texts[i], b = texts[j];
      if (a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const x = inter(a.r, b.r);
      if (x.x > 2 && x.y > Math.min(a.r.height, b.r.height) * 0.4) {
        const key = sig(a.el) + '|' + sig(b.el);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ kind: 'text-overlap', a: sig(a.el), b: sig(b.el), detail: '"' + a.s + '" ทับ "' + b.s + '"' });
      }
    }
  }

  // 3) ข้อความถูกตัดขอบ
  root.querySelectorAll('*').forEach((el) => {
    if (SKIP.has(el.tagName.toUpperCase()) || !visible(el)) return;
    const cs = getComputedStyle(el);
    if (['hidden', 'clip'].includes(cs.overflowX) && cs.textOverflow !== 'ellipsis' && el.scrollWidth > el.clientWidth + 2 && (el.textContent || '').trim() && !el.querySelector('table, svg')) {
      if (!['BAR', 'SPAN'].includes(el.className) && !/\bbar\b/.test(String(el.className))) out.push({ kind: 'text-clipped', a: sig(el), b: '', detail: '"' + (el.textContent || '').trim().slice(0, 40) + '" กว้างเกินกล่อง ' + (el.scrollWidth - el.clientWidth) + 'px' });
    }
  });
  if (document.documentElement.scrollWidth > window.innerWidth + 2) out.push({ kind: 'page-overflow-x', a: 'document', b: '', detail: 'หน้ากว้าง ' + document.documentElement.scrollWidth + 'px เกินจอ ' + window.innerWidth + 'px' });
  return out;
}

(async () => {
  const fake = await startFake({ database: process.env.PGDATABASE || 'sp' });
  const sql = (q, p) => fake.admin('sql', { sql: q, params: p });
  await sql('truncate public.v2_master, public.v2_master_history, public.v2_docs, public.v2_log, public.v2_counters');
  await sql('delete from public.v2_profiles'); await sql('delete from auth.users');
  await sql(`insert into public.v2_master (key, items) values ('companies', '[{"code":"PBI","name":"บริษัทสมมติ"}]'), ('departments', '[{"code":"ฝ่าย","name":"ฝ่ายทดสอบ"}]')`);
  const ids = {};
  const mk = async (k, email, name, role) => {
    const u = await fake.admin('user', { email, password: 'Passw0rd1' });
    await sql("insert into public.v2_profiles (id, email, name, role, companies, password_set_at) values ($1,$2,$3,$4,'{PBI}',now())", [u.id, email, name, role]);
    ids[k] = u.id;
  };
  await mk('admin', 'admin@example.com', 'แอดมิน', 'admin');
  await mk('biz', 'biz@example.com', 'บิส', 'business');
  await mk('ast', 'ast@example.com', 'ธุรการ', 'assistant');
  await mk('ctrl', 'ctrl@example.com', 'คุมงบ', 'controller');
  await mk('pur', 'pur@example.com', 'จัดซื้อ', 'purchasing');
  await mk('acc', 'acc@example.com', 'บัญชี', 'accountant');
  await sql("update public.v2_profiles set departments = $1, department = $2 where id = any($3::uuid[])", [['ฝ่าย'], 'ฝ่าย', [ids.biz, ids.ast]]);

  const now = new Date().toISOString(); const year = new Date().getFullYear();
  const bkk = new Date(Date.now() + 7 * 3600 * 1000);
  const ym = (n) => { const t = bkk.getUTCFullYear() * 12 + bkk.getUTCMonth() + n; return Math.floor(t / 12) + '-' + String((t % 12) + 1).padStart(2, '0'); };
  const bud = (id, type, code, state, extra) => Object.assign({ id, type, code, name: 'งบ ' + code + ' ชื่อโครงการยาวๆ เพื่อทดสอบการตัดบรรทัดของข้อความ', company: 'PBI', fiscalYear: year, department: 'ฝ่าย', ownerId: ids.biz, structure: 'items', state,
    items: [{ id: id + 'i', code: type === 'CBS' ? '1' : code + '-01', name: 'รายการ', qty: '', unit: '', amount: 1000000, vat: 0, glCode: '', glName: '' }],
    history: [{ at: now, by: ids.biz, action: 'สร้างงบ', note: 'หมายเหตุ' }], attachments: [], meeting: {}, createdBy: ids.biz, createdAt: now, financeOwner: '', submittedAt: state === 'draft' ? undefined : now,
    revisions: ['active', 'open_review', 'pending_open'].includes(state) && state === 'active' ? [{ no: 0, at: now, by: ids.ctrl, note: '', total: 1000000, items: [] }] : [], activatedAt: state === 'active' ? now : undefined }, extra || {});
  const put = (b) => sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('budget',$1,'PBI',$2::text,'','','ฝ่าย',$3::jsonb,1,false,$2::uuid)", [b.id, ids.biz, JSON.stringify(b)]);
  await put(bud('oa', 'CBS', 'OPX-ACTIVE', 'active'));
  await put(bud('orv', 'CBS', 'OPX-REVIEW', 'review'));
  await put(bud('odr', 'CBS', 'OPX-DRAFT', 'draft'));
  await put(bud('ca', 'CAPEX', 'CPX-ACTIVE', 'active', { cashflow: { [ym(-1)]: 100000, [ym(0)]: 300000, [ym(1)]: 600000 }, openMemo: { no: 'M-1', files: [], createdAt: now, submittedAt: now } }));
  await put(bud('ccl', 'CAPEX', 'CPX-CLOSED', 'closed', { revisions: [{ no: 0, at: now, by: ids.ctrl, note: '', total: 1000000, items: [] }], activatedAt: now, closedAt: now, closedBy: ids.ctrl, closeNote: 'จบโครงการ งบที่เหลือไม่ได้ใช้ (ข้อความยาวเพื่อทดสอบการตัดบรรทัดของเหตุผลการปิดงบ)',
    closeAssets: [{ code: 'FA-0001', name: 'เครื่องจักรสายการผลิตใหม่ชื่อยาวมากเพื่อทดสอบการตัดบรรทัดในตาราง Asset', amount: 1250000.5 }, { code: 'FA-0002', name: 'ระบบไฟฟ้า', amount: 380000 }] }));
  await put(bud('cpo', 'CAPEX', 'CPX-WAIT', 'pending_open', { setup: true, openMemo: { no: 'M-2', files: [{ id: 'f', name: 'memo.pdf', size: 10, type: 'application/pdf' }], createdAt: now } }));
  await put(bud('cor', 'CAPEX', 'CPX-OPENREV', 'open_review', { openMemo: { no: 'M-3', files: [], createdAt: now, submittedAt: now }, cashflow: { [ym(0)]: 1000000 } }));
  const req = (id, useType, status, extra) => Object.assign({ id, no: 'REQ-' + id, docNo: status === 'pending' ? undefined : 'CAPEX-2026-' + id, budgetId: 'ca', type: 'CAPEX', itemId: 'cai', useType, requesterId: ids.biz, createdAt: now, status, cutRule: 2, purpose: 'วัตถุประสงค์ทดสอบ', payee: 'ผู้รับเงิน',
    lines: [{ itemId: 'cai', description: 'รายการ', amountBeforeVat: 5000, vat: 0, amount: 5000, supplier: 'ผู้รับเงิน' }], amountBeforeVat: 5000, vat: 0, amount: 5000,
    paymentPlan: { mode: 'single', installments: [] }, paymentTerms: 'จ่ายครั้งเดียว', payments: [], cuts: status === 'approved' ? [{ itemId: 'cai', amount: 5000, date: ym(-1) + '-10', at: ym(-1) + '-10' }] : [], attachments: [], history: [], events: [], steps: [{ key: 'ctl', label: 'ผู้คุมงบตรวจสอบ', role: 'controller', status: 'waiting' }] }, extra || {});
  const putReq = (r) => sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('request',$1,'PBI',$2::text,$2::text,'ca','ฝ่าย',$3::jsonb,1,false,$2::uuid)", [r.id, ids.biz, JSON.stringify(r)]);
  await putReq(req('rq1', 'direct', 'pending'));
  await putReq(req('rq2', 'prpo', 'approved'));
  await putReq(req('rq3', 'advance', 'approved', { advance: { amount: 5000, auto: true } }));

  const ROUTES = ['#/dashboard', '#/budget-summary', '#/budgets', '#/my-budgets', '#/budget/new', '#/budget/import', '#/requests', '#/tasks', '#/tasks?tab=cashflow', '#/tasks?tab=open', '#/tasks?tab=waiting', '#/history', '#/log', '#/gl', '#/export', '#/account',
    '#/adjust', '#/admin', '#/admin?tab=roles', '#/master/companies', '#/master/departments', '#/master/suppliers', '#/master/listGroups', '#/master/priorityGroups',
    ...['oa', 'orv', 'odr', 'ca', 'cpo', 'cor', 'ccl'].flatMap((id) => ['#/budget/' + id, '#/budget/' + id + '/close', '#/budget/' + id + '/edit', '#/budget/' + id + '/items', '#/budget/' + id + '/cashflow', '#/budget/' + id + '/memo', '#/budget/' + id + '/gl', '#/budget/' + id + '/info', '#/timeline/budget/' + id, '#/request/new/' + id, '#/change/new/' + id]),
    ...['rq1', 'rq2', 'rq3'].flatMap((id) => ['#/request/' + id, '#/request/' + id + '/edit', '#/request/' + id + '/memo', '#/timeline/request/' + id, '#/doc/' + id])];

  const b = await chromium.launch();
  // LAYOUT_SNAP="biz:#/budget/ca/cashflow:390,ctrl:#/budgets:1366" LAYOUT_SHOT=<โฟลเดอร์> → ถ่ายภาพหน้านั้นๆ แล้วจบ (ไม่สแกน)
  if (process.env.LAYOUT_SNAP) {
    const users = { biz: 'biz@example.com', ast: 'ast@example.com', ctrl: 'ctrl@example.com', pur: 'pur@example.com', acc: 'acc@example.com', admin: 'admin@example.com' };
    let n = 0;
    for (const spec of process.env.LAYOUT_SNAP.split(',')) {
      const [who, route, w] = spec.split(/:(?=#)|:(?=\d+$)/);
      const ctx = await b.newContext({ viewport: { width: Number(w) || 1366, height: 900 } });
      await ctx.addInitScript((cfg) => { window.PROCUREMENT_CONFIG = cfg; }, { supabaseUrl: fake.url, supabaseAnonKey: fake.anonKey });
      const p = await ctx.newPage();
      await p.goto(PAGE);
      await p.fill('[name=email]', users[who]); await p.fill('[name=password]', 'Passw0rd1');
      await p.click('#authForm button[type=submit]');
      await p.waitForSelector('#userBtn', { state: 'attached' }); await p.waitForTimeout(1200);
      await p.evaluate((x) => { location.hash = x; }, route); await p.waitForTimeout(900);
      await p.screenshot({ path: path.join(process.env.LAYOUT_SHOT || '.', 'snap_' + (++n) + '.png'), fullPage: true });
      await ctx.close();
    }
    await b.close(); await fake.close();
    return;
  }
  const found = new Map(); // key -> { kind, a, b, detail, where:Set, count }
  let pages = 0;
  for (const [vname, w, h] of VIEWPORTS) {
    for (const [role, email] of ROLES) {
      const ctx = await b.newContext({ viewport: { width: w, height: h } });
      await ctx.addInitScript((cfg) => { window.PROCUREMENT_CONFIG = cfg; }, { supabaseUrl: fake.url, supabaseAnonKey: fake.anonKey });
      const p = await ctx.newPage(); p.setDefaultTimeout(6000);
      const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('dialog', (d) => d.accept());
      await p.goto(PAGE);
      await p.fill('[name=email]', email); await p.fill('[name=password]', 'Passw0rd1');
      await p.click('#authForm button[type=submit]');
      await p.waitForSelector('#userBtn', { state: 'visible' }); await p.waitForTimeout(1200);
      for (const route of ROUTES) {
        await p.evaluate((x) => { location.hash = x; }, route); await p.waitForTimeout(350);
        pages++;
        const issues = await p.evaluate(scanInPage);
        for (const it of issues) {
          const key = [it.kind, it.a, it.b, vname].join('|');
          const rec = found.get(key) || { ...it, vname, where: new Set(), count: 0 };
          rec.where.add(role + ' ' + route); rec.count++;
          found.set(key, rec);
        }
        if (issues.length && process.env.LAYOUT_SHOT) {
          const file = path.join(process.env.LAYOUT_SHOT, (vname + '_' + role + '_' + route.replace(/[^a-z0-9]+/gi, '_')).slice(0, 120) + '.png');
          await p.screenshot({ path: file, fullPage: true }).catch(() => {});
        }
      }
      if (errs.length) console.log('JS error', role, vname, errs.slice(0, 2).join(' | '));
      await ctx.close();
    }
  }
  await b.close(); await fake.close();
  const list = Array.from(found.values()).sort((x, y) => x.kind.localeCompare(y.kind) || y.count - x.count);
  list.forEach((r) => console.log('[' + r.kind + '] (' + r.vname + ') ' + r.a + (r.b ? '  ⟷  ' + r.b : '') + '\n    ' + r.detail + '\n    เจอ ' + r.count + ' ครั้ง เช่น ' + Array.from(r.where).slice(0, 3).join(' · ')));
  console.log(list.length ? 'LAYOUT ISSUES ' + list.length + ' แบบ (สแกน ' + pages + ' หน้า)' : 'LAYOUT OK (สแกน ' + pages + ' หน้า)');
  process.exit(list.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
