/*
 * ช่องที่ต้องกรอก (*) และไฟล์แนบที่ใช้ตรวจ / อนุมัติ — บนหน้าเว็บจริง (Playwright ↔ fake-supabase ↔ Postgres จริง)
 *   ส่วน A  ไฟล์แนบที่ผู้ขอแนบเพื่อให้อีกคนตรวจ / อนุมัติ ต้อง (1) มี * แดงที่ป้ายช่อง / หัวข้อขั้น (2) ปุ่มส่งกดไม่ได้ถ้าไม่มีไฟล์
 *           (3) ข้ามปุ่มที่ล็อกแล้วก็ยังถูกกันตอน submit (ข้อความไทย · ไม่เขียนลงฐานข้อมูล) (4) แนบแล้วปุ่มกดได้
 *           + ไฟล์ที่ "ไม่ใช่" ไฟล์ตรวจอนุมัติ (Import Excel / CSV · Import Asset · โลโก้) ต้องไม่มี *
 *           + ไฟล์ PO ที่จัดซื้อแนบ = บังคับ (มี *) · ไฟล์ใบเสร็จ / หลักฐานการจ่ายของฟอร์มตัดงบแบบเก่า = ไม่บังคับ (เจ้าของระบบยังไม่สั่งเปลี่ยน)
 *   ส่วน B  ตารางฟิลด์ (table-driven): ช่องที่ระบบบังคับ = มี * · ช่องไม่บังคับ = ไม่มี * (ทุกฟอร์มที่สำรวจ)
 *   ส่วน C  กวาดทุกหน้า: ช่อง [required] ที่มองเห็นทุกช่องต้องมี * (กันลืมเวลาเพิ่มฟอร์มใหม่)
 *   PGDATABASE=<db> node web_required.js
 */
const path = require('path');
const { chromium } = require('playwright');
const { startFake } = require('./fake-supabase');
const PAGE = 'file://' + path.resolve(__dirname, '../../index.html');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };

/** ทำงานในหน้าเว็บ: ช่อง / หัวข้อนี้มี * แดงหรือไม่ (ดูจาก ::after ของป้าย หรือ .req-mark ที่มองเห็น) */
function starFnSource() {
  window.__starOf = (el) => {
    const css = (n) => !!n && /\*/.test(getComputedStyle(n, '::after').content);
    const mark = (n) => !!n && Array.from(n.querySelectorAll('.req-mark')).some((m) => !m.closest('[hidden]') && m.getClientRects().length > 0);
    const has = (n) => css(n) || mark(n);
    if (!el) return null;
    if (el.matches('th, strong, h2, h3, legend, .section-title, .pick-label, .lbl')) return has(el);
    const fld = el.closest('.field');
    if (fld) return has(fld.querySelector(':scope > span:first-child'));
    const rw = el.closest('.req-wrap');
    if (rw) return mark(rw);
    const blk = el.closest('.memo-sign-block');
    if (blk) return has(blk.querySelector('h2'));
    const td = el.closest('td');
    if (td && td.closest('table')) {
      const idx = Array.from(td.parentElement.children).indexOf(td);
      const head = td.closest('table').querySelector('thead tr:last-child');
      if (head && head.children[idx]) return has(head.children[idx]);
    }
    const mh = el.closest('.mh-row');
    if (mh) return has(mh.querySelector(':scope > .lbl'));
    const prev = el.previousElementSibling;
    if (prev && prev.matches('h2.memo-h')) return has(prev);
    return false;
  };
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
  const bud = (id, type, code, state, extra) => Object.assign({ id, type, code, name: 'งบ ' + code, company: 'PBI', fiscalYear: year, department: 'ฝ่าย', ownerId: ids.biz, structure: 'items', state,
    items: [{ id: id + 'i', code: type === 'CBS' ? '1' : code + '-01', name: 'รายการ', qty: '', unit: '', amount: 1000000, vat: 0, glCode: '', glName: '' }],
    history: [{ at: now, by: ids.biz, action: 'สร้างงบ', note: '' }], attachments: [], meeting: {}, createdBy: ids.biz, createdAt: now, financeOwner: '', submittedAt: state === 'draft' ? undefined : now,
    revisions: state === 'active' ? [{ no: 0, at: now, by: ids.ctrl, note: '', total: 1000000, items: [] }] : [], activatedAt: state === 'active' ? now : undefined }, extra || {});
  const putBud = (b) => sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('budget',$1,'PBI',$2::text,'','','ฝ่าย',$3::jsonb,1,false,$2::uuid)", [b.id, ids.biz, JSON.stringify(b)]);
  const FILE = (id, name) => ({ id, name, size: 10, type: 'application/pdf', by: ids.biz, at: now });
  await putBud(bud('oa', 'CBS', 'OPX-ACTIVE', 'active'));
  await putBud(bud('orv', 'CBS', 'OPX-REVIEW', 'review', { apprMemo: { no: 'MEMO-1', doc: {}, createdAt: now }, attachments: [FILE('fa', 'memo.pdf')] }));
  await putBud(bud('od', 'CBS', 'OPX-DRAFT-MEMO', 'draft', { apprMemo: { no: 'MEMO-2', doc: {}, createdAt: now } })); // ทำ Memo แล้ว ยังไม่แนบไฟล์ที่เซ็น
  await putBud(bud('cd', 'CAPEX', 'CPX-DRAFT', 'draft'));
  await putBud(bud('ca', 'CAPEX', 'CPX-ACTIVE', 'active', { cashflow: { [ym(-1)]: 100000, [ym(0)]: 300000, [ym(1)]: 600000 } }));
  await putBud(bud('cpo', 'CAPEX', 'CPX-WAIT', 'pending_open', { setup: true, cashflow: { [ym(0)]: 1000000 }, openMemo: { no: 'M-2', files: [], createdAt: now } })); // ทำ Memo ขอเปิดใช้งบแล้ว ยังไม่แนบไฟล์ที่เซ็น
  await putBud(bud('ob', 'CBS', 'OPX-PROJECT', 'pending_open', { setup: true, structure: 'project' })); // งบรวมรอ Business ลง Item
  const req = (id, useType, status, extra) => Object.assign({ id, no: 'REQ-' + id, docNo: status === 'pending' ? undefined : 'CAPEX-2026-' + id, budgetId: 'ca', type: 'CAPEX', itemId: 'cai', useType, requesterId: ids.biz, createdAt: now, status, cutRule: 2, purpose: 'วัตถุประสงค์ทดสอบ', payee: 'ผู้รับเงิน',
    lines: [{ itemId: 'cai', description: 'รายการ', amountBeforeVat: 5000, vat: 0, amount: 5000, supplier: 'ผู้รับเงิน' }], amountBeforeVat: 5000, vat: 0, amount: 5000,
    paymentPlan: { mode: 'single', installments: [] }, paymentTerms: 'จ่ายครั้งเดียว', payments: [], cuts: [], attachments: [FILE('fr', 'a.pdf')], history: [], events: [], steps: [{ key: 'ctl', label: 'ผู้คุมงบตรวจสอบ', role: 'controller', status: 'waiting' }] }, extra || {});
  const putReq = (r) => sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('request',$1,'PBI',$2::text,$2::text,$3,'ฝ่าย',$4::jsonb,1,false,$2::uuid)", [r.id, ids.biz, r.budgetId, JSON.stringify(r)]);
  const adv = { amount: 5000, auto: true, date: now.slice(0, 10), by: ids.ctrl };
  await putReq(req('rq1', 'direct', 'pending'));
  await putReq(req('rq2', 'prpo', 'approved'));
  await putReq(req('rq3', 'advance', 'approved', { advance: adv }));
  await putReq(req('rq6', 'direct', 'approved'));
  await putReq(req('rq8', 'prpo', 'approved', { paymentPlan: { mode: 'installments', installments: [{ pct: 50, note: '' }, { pct: 50, note: '' }] }, paymentTerms: '2 งวด: 50% / 50%' })); // PR/PO แบ่งจ่าย: ช่อง "งวดที่" ของฟอร์ม PO
  const ch = (id, state, extra) => Object.assign({ id, no: 'INC-' + id, budgetId: 'ca', state, reason: 'เหตุผล', lines: [{ itemId: 'cai', amount: 1000 }], meeting: {}, attachments: [], createdBy: ids.biz, createdAt: now, history: [] }, extra || {});
  const putCh = (c) => sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('change',$1,'PBI',$2::text,'',$3,'ฝ่าย',$4::jsonb,1,false,$2::uuid)", [c.id, ids.biz, c.budgetId, JSON.stringify(c)]);
  await putCh(ch('ch1', 'draft'));
  await putCh(ch('ch3', 'draft', { budgetId: 'oa', lines: [{ itemId: 'oai', amount: 1000 }] }));
  const version = async (kind, id) => { const r = (await sql('select version, data from public.v2_docs where kind = $1 and id = $2', [kind, id]))[0]; return r ? r.version + ':' + JSON.stringify(r.data).length : ''; };

  const b = await chromium.launch();
  const sessions = {};
  const EMAIL = { biz: 'biz@example.com', ast: 'ast@example.com', ctrl: 'ctrl@example.com', pur: 'pur@example.com', acc: 'acc@example.com', admin: 'admin@example.com' };
  const open = async (role) => {
    if (sessions[role]) return sessions[role];
    const ctx = await b.newContext({ viewport: { width: 1366, height: 900 } });
    await ctx.addInitScript((cfg) => { window.PROCUREMENT_CONFIG = cfg; }, { supabaseUrl: fake.url, supabaseAnonKey: fake.anonKey });
    await ctx.addInitScript(starFnSource);
    const p = await ctx.newPage(); p.setDefaultTimeout(6000);
    const s = { ctx, p, errs: [], dialogs: [] };
    p.on('pageerror', (e) => s.errs.push(e.message));
    p.on('dialog', (d) => { s.dialogs.push(d.message()); d.accept().catch(() => {}); });
    await p.goto(PAGE);
    await p.fill('[name=email]', EMAIL[role]); await p.fill('[name=password]', 'Passw0rd1');
    await p.click('#authForm button[type=submit]');
    await p.waitForSelector('#userBtn', { state: 'visible' }); await p.waitForTimeout(1200);
    return (sessions[role] = s);
  };
  const go = async (s, h) => { await s.p.keyboard.press('Escape'); await s.p.evaluate((x) => { location.hash = x; }, h); await s.p.waitForTimeout(800); };
  const star = (s, sel) => s.p.evaluate((x) => window.__starOf(document.querySelector(x)), sel);
  const txt = (s, sel) => s.p.textContent(sel).then((t) => (t || '').replace(/\s+/g, ' ').trim());
  const disabled = (s, sel) => s.p.$eval(sel, (e) => e.disabled);
  const PDF = { name: 'signed.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test') };
  /** ข้ามปุ่มที่ล็อกไว้ แล้วกดส่ง → คืนข้อความที่ระบบแจ้ง (alert หรือ #formError) */
  const forceSubmit = async (s, btn) => {
    s.dialogs.length = 0;
    await s.p.evaluate((x) => { const b = document.querySelector(x); b.disabled = false; if (b.form) b.form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); else b.click(); }, btn);
    await s.p.waitForTimeout(700);
    const fe = await s.p.$('#formError');
    return s.dialogs.join(' | ') + ' | ' + (fe ? await txt(s, '#formError') : '');
  };

  // ================= ส่วน A: ไฟล์แนบที่ใช้ตรวจ / อนุมัติ
  // { name, role, route, label: ตัวชี้ป้าย/หัวข้อที่ต้องมี *, btn, hint: ข้อความที่ปุ่ม (title) ต้องบอก, force: ข้อความตอนข้าม guard, doc: [kind,id], fill, attach, attachRoute }
  const ATTACH = [
    { name: 'มติ/เอกสารอนุมัติของงบ CAPEX (budgetFiles)', role: 'biz', route: '#/budget/cd', lbl: '#submitBudget .field:has(#budgetFiles) > span:first-child', btn: '#submitBudget button[type=submit]', hint: /ไฟล์มติ/, force: /แนบไฟล์มติที่ประชุม/, doc: ['budget', 'cd'], fill: { '#submitBudget [name=meetingNo]': 'มติที่ 1/2569' }, attach: '#budgetFiles' },
    { name: 'Memo ที่เซ็นแล้วของงบ OPEX (budgetFiles โหมด Memo)', role: 'biz', route: '#/budget/od', lbl: '#submitBudget .open-steps > li:nth-child(2) > strong', btn: '#submitBudget button[type=submit]', hint: /Memo ที่เซ็นแล้ว/, force: /แนบไฟล์ Memo ที่ผู้อนุมัติเซ็นแล้ว/, doc: ['budget', 'od'], attach: '#budgetFiles' },
    { name: 'Memo ขอเปิดใช้งบ CAPEX (openMemoFile)', role: 'biz', route: '#/budget/cpo', lbl: '.open-steps > li:nth-child(2) > strong', btn: '#submitOpenMemo', force: /แนบไฟล์ Memo ที่ผู้บริหารเซ็นแล้ว/, doc: ['budget', 'cpo'], attach: '#openMemoFile' },
    { name: 'เอกสารประกอบใบเบิกใช้งบ (reqFileInput)', role: 'biz', route: '#/request/new/ca', lbl: '#requestForm .field:has(#reqFileInput) > span:first-child', btn: '#requestForm button[type=submit]', hint: /เอกสารประกอบ/, force: /กรุณาแนบเอกสารประกอบอย่างน้อย 1 ไฟล์/ },
    { name: 'เอกสารของคำขอเพิ่มงบ (changeFiles)', role: 'biz', route: '#/change/ch1', lbl: '#submitChange .field:has(#changeFiles) > span:first-child', btn: '#submitChange button[type=submit]', hint: /ไฟล์มติ/, force: /แนบไฟล์มติที่ประชุม/, doc: ['change', 'ch1'], fill: { '#submitChange [name=meetingNo]': 'มติที่ 2/2569' }, attach: '#changeFiles' },
    { name: 'เอกสารของคำขอเพิ่มงบ OPEX (changeFiles · เอกสารอนุมัติผู้บริหาร)', role: 'biz', route: '#/change/ch3', lbl: '#submitChange .field:has(#changeFiles) > span:first-child', btn: '#submitChange button[type=submit]', hint: /ไฟล์เอกสารอนุมัติ/, force: /แนบไฟล์เอกสารอนุมัติ/, doc: ['change', 'ch3'], fill: { '#submitChange [name=meetingNo]': 'MD-1', '#submitChange [name=meetingBy]': 'กรรมการ' }, attach: '#changeFiles' },
    { name: 'เอกสารเพิ่มงบตรง (incFileInput)', role: 'ctrl', route: '#/adjust?tab=inc', lbl: '#incBudgetForm .field:has(#incFileInput) > span:first-child', btn: '#incBudgetForm button[type=submit]', hint: /แนบไฟล์/, force: /กรุณาแนบเอกสารประกอบการเพิ่มงบอย่างน้อย 1 ไฟล์/,
      select: { '#incBudgetForm [name=target]': 'ca|cai' }, fill: { '#incBudgetForm [name=amount]': '1000', '#incBudgetForm [name=reason]': 'ทดสอบ' }, attach: '#incFileInput', noReload: true },
    { name: 'หลักฐานเคลียร์เงินทดรอง (clearForm)', role: 'biz', route: '#/request/rq3', lbl: '#clearForm .field:has([name=files]) > span:first-child', btn: '#clearForm button[type=submit]', hint: /หลักฐาน/, force: /แนบหลักฐานการเคลียร์/, doc: ['request', 'rq3'], fill: { '#clearForm [name=amount]': '4000' }, attach: '#clearForm [name=files]', noReload: true },
    { name: 'ไฟล์ PO ที่จัดซื้อบันทึก (cutForm)', role: 'pur', route: '#/request/rq2', lbl: '#cutForm .field:has([name=files]) > span:first-child', btn: '#cutForm button[type=submit]', hint: /ไฟล์ PO/, force: /แนบไฟล์ PO/, doc: ['request', 'rq2'],
      fill: { '#cutForm [name=prNo]': 'PR-T1', '#cutForm [name=poNo]': 'PO-T1' }, attach: '#cutForm [name=files]', noReload: true },
  ];
  for (const a of ATTACH) {
    const s = await open(a.role);
    await go(s, a.route);
    ok(!!(await s.p.$(a.btn)), a.name + ': เปิดหน้า / พบปุ่มส่ง');
    ok((await star(s, a.lbl)) === true, a.name + ': ป้ายช่องแนบ / หัวข้อขั้นมีดาวแดง (*)');
    for (const [sel, v] of Object.entries(a.select || {})) await s.p.selectOption(sel, v);
    for (const [sel, v] of Object.entries(a.fill || {})) await s.p.fill(sel, v);
    await s.p.waitForTimeout(300);
    ok(await disabled(s, a.btn), a.name + ': ไม่มีไฟล์ → ปุ่มส่งกดไม่ได้');
    if (a.hint) ok(a.hint.test((await s.p.$eval(a.btn, (e) => e.title)) || ''), a.name + ': ปุ่มบอกว่ายังขาดไฟล์ — ' + (await s.p.$eval(a.btn, (e) => e.title)));
    const before = a.doc ? await version(a.doc[0], a.doc[1]) : '';
    const msg = await forceSubmit(s, a.btn);
    ok(a.force.test(msg), a.name + ': ข้ามปุ่มที่ล็อก → ถูกกันตอน submit ด้วยข้อความไทย: ' + msg);
    if (a.doc) ok((await version(a.doc[0], a.doc[1])) === before, a.name + ': ไม่มีไฟล์ → ไม่เขียนฐานข้อมูล');
    if (a.attach) {
      // แนบแล้วปุ่มกดได้ (หน้าที่แนบแล้ววาดใหม่ ช่องที่กรอกไว้ถูกเก็บไว้ในฟอร์มก่อน — ฟอร์มแบบ noReload ต้องเติมช่องไว้ก่อนแนบ)
      await go(s, a.route);
      for (const [sel, v] of Object.entries(a.select || {})) await s.p.selectOption(sel, v);
      for (const [sel, v] of Object.entries(a.fill || {})) await s.p.fill(sel, v);
      await s.p.setInputFiles(a.attach, PDF); await s.p.waitForTimeout(1500);
      for (const [sel, v] of Object.entries(a.fill || {})) if (!a.noReload) ok((await s.p.inputValue(sel)) === v, a.name + ': หลังแนบไฟล์ ช่องที่กรอกไว้ไม่หาย ' + sel);
      ok(!(await disabled(s, a.btn)), a.name + ': แนบไฟล์ครบ → ปุ่มส่งกดได้');
    }
  }

  // ---- ไม่ใช่ไฟล์ตรวจอนุมัติ → ต้องไม่มีดาวแดง
  {
    const s = await open('ctrl');
    await go(s, '#/budget/import');
    ok(!!(await s.p.$('#importFile')) && (await star(s, '#importFileBtn')) === false && !(await s.p.$('#importFileBtn.req, .field.req:has(#importFile)')), 'Import งบ (Excel / CSV): ไม่มีดาวแดง');
    await go(s, '#/budget/ca/close');
    ok(!!(await s.p.$('#assetFile')) && (await star(s, '#assetFileBtn')) === false && !(await s.p.$('.field.req:has(#assetFile)')), 'Import Asset: ไม่มีดาวแดง · ไม่บังคับแนบ');
    const a = await open('admin');
    await go(a, '#/master/companies');
    ok(!!(await a.p.$('[data-logo-file]')) && (await star(a, '[data-logo-file]')) === false, 'โลโก้บริษัท: ไม่มีดาวแดง');
  }
  // ---- ไฟล์ PO ที่จัดซื้อแนบ = บังคับ (มี *) · ไฟล์ใบเสร็จ / หลักฐานการจ่ายของฟอร์มตัดงบแบบเก่า = ไม่บังคับ (เจ้าของระบบยังไม่สั่งเปลี่ยน)
  {
    const s = await open('pur');
    await go(s, '#/request/rq2');
    ok(!!(await s.p.$('#cutForm [name=files]')) && (await star(s, '#cutForm [name=files]')) === true, 'ไฟล์ PO (จัดซื้อ): บังคับแนบ · มีดาวแดง');
    const c = await open('ctrl');
    await go(c, '#/request/rq6');
    ok(!!(await c.p.$('#cutForm [name=files]')) && (await star(c, '#cutForm [name=files]')) === false, 'ไฟล์ใบเสร็จ / หลักฐานการจ่ายของฟอร์มตัดงบ: ไม่บังคับ · ไม่มีดาว');
  }

  // ================= ส่วน B: ตารางฟิลด์ [บทบาท, หน้า, selector, ต้องมีดาว?, (ขั้นตอนก่อนตรวจ)]
  const click = (sel) => async (s) => { await s.p.waitForSelector(sel, { timeout: 8000 }); await s.p.click(sel); await s.p.waitForTimeout(400); };
  const check = (sel) => async (s) => { await s.p.check(sel); await s.p.waitForTimeout(300); };
  const T = true, F = false;
  const FIELDS = [
    // ---- งบ: สร้าง / แก้ (CAPEX)
    ['biz', '#/budget/new?type=CAPEX', '#budgetForm [name=code]', T], ['biz', '#/budget/new?type=CAPEX', '#budgetForm [name=name]', T],
    ['biz', '#/budget/new?type=CAPEX', '#budgetForm [name=company]', T], ['biz', '#/budget/new?type=CAPEX', '#budgetForm [name=department]', T],
    ['biz', '#/budget/new?type=CAPEX', '#budgetForm [name=fiscalYear]', T], ['biz', '#/budget/new?type=CAPEX', '#budgetForm [name=priorityGroup]', F],
    ['biz', '#/budget/new?type=CAPEX', '#budgetForm [name=investGroup]', F], ['biz', '#/budget/new?type=CAPEX', '#budgetForm [name=listGroup]', F],
    ['biz', '#/budget/new?type=CAPEX', '#budgetForm [name=priorityReason]', F], ['biz', '#/budget/new?type=CAPEX', '#budgetForm [name=financeOwner]', F],
    ['biz', '#/budget/new?type=CAPEX', '#budgetForm [name=note]', F],
    ['biz', '#/budget/new?type=CAPEX', '#itemRows [name=itCode]', T], ['biz', '#/budget/new?type=CAPEX', '#itemRows [name=itName]', T], ['biz', '#/budget/new?type=CAPEX', '#itemRows [name=itAmount]', T],
    ['ctrl', '#/budget/new', '#budgetForm [name=ownerId]', T], ['ctrl', '#/budget/new', '#budgetForm [name=meetingNo]', F],
    ['ctrl', '#/budget/ca/info', '#budgetInfoForm [name=code]', T], ['ctrl', '#/budget/ca/info', '#budgetInfoForm [name=name]', T], ['ctrl', '#/budget/ca/info', '#budgetInfoForm [name=company]', T],
    ['ctrl', '#/budget/ca/info', '#budgetInfoForm [name=department]', T], ['ctrl', '#/budget/ca/info', '#budgetInfoForm [name=ownerId]', T], ['ctrl', '#/budget/ca/info', '#budgetInfoForm [name=fiscalYear]', T],
    ['ctrl', '#/budget/ca/info', '#budgetInfoForm [name=meetingNo]', F], ['ctrl', '#/budget/ca/info', '#budgetInfoForm [name=note]', F], ['ctrl', '#/budget/ca/info', '#budgetInfoForm [name=priorityReason]', F],
    // ---- Item ย่อย / ลงรายการ Item
    ['biz', '#/budget/ob/breakdown', '#bdRows [name=bdCode]', T], ['biz', '#/budget/ob/breakdown', '#bdRows [name=bdName]', T], ['biz', '#/budget/ob/breakdown', '#bdRows [name=bdAmt]', T],
    ['biz', '#/budget/oa/items', '.sub-sec tbody [name=siCode]', T, click('[data-add-sub]')], ['biz', '#/budget/oa/items', '.sub-sec tbody [name=siName]', T, click('[data-add-sub]')],
    // ---- หลักฐานอนุมัติงบ (ส่งตรวจ)
    ['biz', '#/budget/cd', '#submitBudget [name=meetingNo]', T], ['biz', '#/budget/cd', '#submitBudget [name=meetingDate]', F], ['biz', '#/budget/cd', '#submitBudget [name=meetingNote]', F],
    ['biz', '#/change/ch3', '#submitChange [name=meetingNo]', T], ['biz', '#/change/ch3', '#submitChange [name=meetingBy]', T], ['biz', '#/change/ch3', '#submitChange [name=meetingDate]', F],
    // ---- Memo (งบ OPEX / ขอเปิดใช้งบ CAPEX)
    ...['#/budget/od/memo', '#/budget/cpo/memo'].flatMap((r) => [
      ['biz', r, '#memoDocForm [name=md_to]', T], ['biz', r, '#memoDocForm [name=md_subject]', T], ['biz', r, '#memoDocForm [name=md_background]', T], ['biz', r, '#memoDocForm [name=md_approvers]', T],
      ['biz', r, '#memoDocForm [name=md_date]', F], ['biz', r, '#memoDocForm [name=md_ref]', F], ['biz', r, '#memoDocForm [name=md_consider]', F], ['biz', r, '#memoDocForm [name=md_propose]', F],
      ['biz', r, '#memoDocForm [name=md_doaSize]', F], ['biz', r, '#memoDocForm [name=md_signerName]', F], ['biz', r, '#memoDocForm [name=md_reviewers]', F]]),
    ['biz', '#/budget/cd/form?edit=1', '#formSignForm [name=fs_signerName]', F], ['biz', '#/budget/cd/form?edit=1', '#formSignForm [name=fs_approvers]', F],
    // ---- Plan Cashflow (เว้นว่างได้)
    ['biz', '#/budget/ca/cashflow', '#cashflowForm [name=cf]', F],
    // ---- ใบเบิกใช้งบ
    ['biz', '#/request/new/ca', '#requestForm .section-title', T], ['biz', '#/request/new/ca', '#requestForm [name=deliveryDate]', T], ['biz', '#/request/new/ca', '#requestForm [name=payDueDate]', T],
    ['biz', '#/request/new/ca', '#requestForm [name=lnItem]', T], ['biz', '#/request/new/ca', '#requestForm [name=grpPurpose]', T], ['biz', '#/request/new/ca', '#requestForm [name=lnDesc]', T],
    ['biz', '#/request/new/ca', '#requestForm [name=lnAmount]', T], ['biz', '#/request/new/ca', '#requestForm [name=lnVat]', F], ['biz', '#/request/new/ca', '#requestForm [name=lnSupplier]', F],
    ['biz', '#/request/new/ca', '#requestForm [name=lnSupplier]', T, check('#requestForm [name=useType][value=direct]')],
    ['biz', '#/request/new/ca', '#requestForm [name=planPct]', T, async (s) => { await s.p.check('#requestForm [name=useType][value=prpo]'); await s.p.check('#requestForm [name=payMode][value=installments]'); }],
    ['biz', '#/request/new/ca', '#requestForm [name=planNote]', F, async (s) => { await s.p.check('#requestForm [name=useType][value=prpo]'); await s.p.check('#requestForm [name=payMode][value=installments]'); }],
    ['biz', '#/request/new/oa', '#requestForm [name=lnItem]', T], ['biz', '#/request/new/oa', '#requestForm [name=lnDesc]', T],
    // ---- ผู้คุมงบตรวจ: ช่องเหตุผลบังคับเฉพาะตอนส่งกลับ — คงข้อความ "(จำเป็น…)" ไม่ใส่ดาวถาวร
    ['ctrl', '#/request/rq1', '#decisionForm [name=comment]', F], ['ctrl', '#/budget/orv', '#verifyBudget [name=comment]', F],
    // ---- เคลียร์เงินทดรอง / ตัดงบ / PO
    ['biz', '#/request/rq3', '#clearForm [name=ref]', F], ['biz', '#/request/rq3', '#clearForm [name=date]', T], ['biz', '#/request/rq3', '#clearForm [name=amount]', T], ['biz', '#/request/rq3', '#clearForm [name=note]', F], ['biz', '#/request/rq3', '#clearForm [name=files]', T],
    ['pur', '#/request/rq8', '#cutForm [name=inst]', T],
    ['pur', '#/request/rq2', '#cutForm [name=prNo]', T], ['pur', '#/request/rq2', '#cutForm [name=poNo]', T], ['pur', '#/request/rq2', '#cutForm [name=date]', T], ['pur', '#/request/rq2', '#cutForm [name=amount]', T], ['pur', '#/request/rq2', '#cutForm [name=note]', F], ['pur', '#/request/rq2', '#cutForm [name=files]', T],
    ['ctrl', '#/request/rq6', '#cutForm [name=ref]', F], ['ctrl', '#/request/rq6', '#cutForm [name=date]', T], ['ctrl', '#/request/rq6', '#cutForm [name=amount]', T], ['ctrl', '#/request/rq6', '#cutForm [name=asset]', F], ['ctrl', '#/request/rq6', '#cutForm [name=expense]', F],
    // ---- คำขอเพิ่มงบ / ปรับปรุงงบ
    ['biz', '#/change/new/ca', '#changeForm [name=reason]', T], ['biz', '#/change/new/ca', '#changeForm [name=chAmount]', T],
    ['biz', '#/change/new/ca', '#chRows [name=chCode]', T, click('#addCh')], ['biz', '#/change/new/ca', '#chRows [name=chName]', T, click('#addCh')],
    ['ctrl', '#/adjust', '#moveForm [name=from]', T], ['ctrl', '#/adjust', '#moveForm [name=to]', T], ['ctrl', '#/adjust', '#moveForm [name=amount]', T], ['ctrl', '#/adjust', '#moveForm [name=reason]', T],
    ['ctrl', '#/adjust?tab=inc', '#incBudgetForm [name=target]', T], ['ctrl', '#/adjust?tab=inc', '#incBudgetForm [name=amount]', T], ['ctrl', '#/adjust?tab=inc', '#incBudgetForm [name=reason]', T], ['ctrl', '#/adjust?tab=inc', '#incFileInput', T],
    ['ctrl', '#/adjust?tab=dec', '#cutBudgetForm [name=target]', T], ['ctrl', '#/adjust?tab=dec', '#cutBudgetForm [name=amount]', T], ['ctrl', '#/adjust?tab=dec', '#cutBudgetForm [name=reason]', T],
    // ---- ปิดงบ + Asset · GL Code
    ['ctrl', '#/budget/ca/close', '#budgetCloseForm [name=closeNote]', T],
    ['ctrl', '#/budget/ca/close', '#assetBody [name=asCode]', T, click('#assetAdd')], ['ctrl', '#/budget/ca/close', '#assetBody [name=asName]', T, click('#assetAdd')], ['ctrl', '#/budget/ca/close', '#assetBody [name=asAmount]', T, click('#assetAdd')],
    ['acc', '#/budget/oa/gl', '#glForm [name=gl]', F], ['acc', '#/budget/oa/gl', '#glForm [name=glName]', F],
    // ---- ผู้ใช้ / บทบาท
    ['admin', '#/admin', '#userForm [name=email]', T, click('[data-user-add]')], ['admin', '#/admin', '#userForm [name=name]', T, click('[data-user-add]')], ['admin', '#/admin', '#userForm [name=title]', F, click('[data-user-add]')],
    ['admin', '#/admin', '#userForm [name=company]', F, click('[data-user-add]')], // บริษัทสังกัด = ข้อมูลผู้ใช้ ไม่บังคับ (บริษัทที่มีสิทธิ์ของ Business บังคับ — ดูด้านล่าง)
    ['admin', '#/admin', '#coLabel', T, async (s) => { await s.p.click('[data-user-add]'); await s.p.waitForTimeout(300); await s.p.check('#userForm [name=roles][value=business]'); await s.p.waitForTimeout(300); }], // Business: บริษัทที่มีสิทธิ์ บังคับ
    ['admin', '#/admin', '#userForm .form-section:nth-of-type(2) .section-title', T, click('[data-user-add]')],
    ['admin', '#/admin', '#coLabel', T, async (s) => { await s.p.click('[data-user-add]'); await s.p.waitForTimeout(300); await s.p.check('#userForm [name=roles][value=controller]'); await s.p.waitForTimeout(300); }],
    // หน้าบทบาท (โหมด Supabase เปิดใช้งานจริง = ฟอร์มสร้างบทบาทแบบ Modal) · ฟอร์ม #newRole / ตารางชื่อบทบาท เป็นโค้ดของโหมด REMOTE ที่ไม่ได้ใช้
    ['admin', '#/admin?tab=roles', '#roleForm [name=name]', T, click('[data-role-new]')], ['admin', '#/admin?tab=roles', '#roleForm [name=copy]', F, click('[data-role-new]')],
    // ---- ข้อมูลหลัก: คอลัมน์แรก (รหัส / ชื่อ) บังคับ · คอลัมน์อื่นไม่บังคับ
    ['admin', '#/master/companies', '.master-form [data-k=code]', T], ['admin', '#/master/companies', '.master-form [data-k=name]', F], ['admin', '#/master/companies', '.master-form [data-logo-file]', F],
    ['admin', '#/master/departments', '.master-form [data-k=code]', T], ['admin', '#/master/departments', '.master-form [data-k=name]', F],
    ['admin', '#/master/suppliers', '.master-form [data-k=name]', T], ['admin', '#/master/listGroups', '.master-form [data-m-add]', F],
    ['admin', '#/master/priorityGroups', '.master-form [data-k=name]', T],
    // ---- รหัสผ่าน · ตัวกรอง / ส่งออก (ไม่มีดาว)
    ['biz', '#/account', '#pwForm [name=current]', T], ['biz', '#/account', '#pwForm [name=next]', T], ['biz', '#/account', '#pwForm [name=confirm]', T],
    ['ctrl', '#/export', '#exportForm [name=year]', F], ['ctrl', '#/export', '#exportForm [name=company]', F], ['ctrl', '#/export', '#exportForm [name=type]', F],
    ['admin', '#/log', '#logFilter [name=q]', F], ['admin', '#/log', '#logFilter [name=by]', F]
  ];
  let seen = 0;
  for (const [role, route, sel, want, pre] of FIELDS) {
    const s = await open(role);
    await go(s, route);
    if (pre) { try { await pre(s); } catch (e) { ok(false, 'เตรียมหน้า ' + route + ' ไม่สำเร็จ: ' + e.message.split('\n')[0]); continue; } }
    await s.p.waitForSelector(sel, { state: 'attached', timeout: 4000 }).catch(() => {});
    const found = await s.p.$(sel);
    if (!found) { ok(false, role + ' ' + route + ': ไม่พบช่อง ' + sel); continue; }
    seen++;
    const got = await star(s, sel);
    ok(got === want, role + ' ' + route + ' ' + sel + (pre ? ' (หลังจัดหน้า)' : '') + ': ' + (want ? 'ต้องมีดาวแดง แต่ไม่มี' : 'ไม่บังคับ ต้องไม่มีดาว แต่มี'));
  }

  // ---- หน้าเข้าสู่ระบบ (ก่อนล็อกอิน): อีเมล / รหัสผ่านทุกโหมดมีดาว
  {
    const ctx = await b.newContext({ viewport: { width: 1366, height: 900 } });
    await ctx.addInitScript((cfg) => { window.PROCUREMENT_CONFIG = cfg; }, { supabaseUrl: fake.url, supabaseAnonKey: fake.anonKey });
    await ctx.addInitScript(starFnSource);
    const p = await ctx.newPage(); p.setDefaultTimeout(6000);
    await p.goto(PAGE); await p.waitForSelector('#authForm');
    const st = (sel) => p.evaluate((x) => window.__starOf(document.querySelector(x)), sel);
    ok((await st('#authForm [name=email]')) && (await st('#authForm [name=password]')), 'เข้าสู่ระบบ: อีเมล / รหัสผ่านมีดาว');
    for (const [mode, fields] of [['activate', ['email']], ['forgot', ['email']]]) {
      await p.click('[data-auth-mode=' + mode + ']'); await p.waitForTimeout(400);
      for (const f of fields) ok(await st('#authForm [name=' + f + ']'), 'โหมด ' + mode + ': ช่อง ' + f + ' มีดาว');
      await p.click('[data-auth-mode=login]').catch(() => {}); await p.waitForTimeout(400);
    }
    await ctx.close();
  }

  // ================= ส่วน C: กวาดทุกหน้า — ช่อง [required] ที่มองเห็นต้องมีดาวทุกช่อง
  const SWEEP = [
    ['biz', ['#/account', '#/budget/new?type=CAPEX', '#/budget/new?type=CBS', '#/budget/cd/edit', '#/budget/od', '#/budget/od/memo', '#/budget/cpo', '#/budget/ob/breakdown', '#/budget/oa/items', '#/budget/ca/cashflow',
      '#/request/new/ca', '#/request/new/oa', '#/request/rq3', '#/change/new/ca', '#/change/new/oa', '#/change/ch1', '#/change/ch1/edit', '#/change/ch3']],
    ['ctrl', ['#/budget/new', '#/budget/ca/info', '#/budget/orv', '#/budget/ca/close', '#/request/rq1', '#/request/rq6', '#/adjust', '#/adjust?tab=inc', '#/adjust?tab=dec', '#/budget/import', '#/export', '#/budget-summary', '#/dashboard']],
    ['pur', ['#/request/rq2', '#/request/rq8']], ['acc', ['#/budget/oa/gl', '#/gl']], ['ast', ['#/request/new/ca', '#/request/rq3']],
    ['admin', ['#/admin', '#/admin?tab=roles', '#/master/companies', '#/master/departments', '#/master/suppliers', '#/master/listGroups', '#/master/priorityGroups', '#/log']]
  ];
  let swept = 0;
  for (const [role, routes] of SWEEP) {
    const s = await open(role);
    for (const route of routes) {
      await go(s, route);
      if (route === '#/admin') { await s.p.click('[data-user-add]'); await s.p.waitForTimeout(300); }
      const bad = await s.p.evaluate(() => {
        const out = [];
        document.querySelectorAll('#app input[required], #app select[required], #app textarea[required]').forEach((el) => {
          if (el.type === 'hidden' || el.closest('template') || el.closest('[hidden]:not(.viewer)')) return;
          if (!(el.getClientRects().length > 0)) return;
          if (!window.__starOf(el)) out.push((el.form ? el.form.id + ' ' : '') + (el.name || el.id || el.type));
        });
        return out;
      });
      swept++;
      ok(!bad.length, role + ' ' + route + ': ช่อง required ที่ไม่มีดาว: ' + bad.join(', '));
    }
  }

  for (const [r, s] of Object.entries(sessions)) ok(s.errs.length === 0, r + ': ไม่มี JS error ' + s.errs.slice(0, 2).join('|'));
  await b.close(); await fake.close();
  console.log(fail ? 'WEB REQUIRED FAILED ' + fail + ' (ผ่าน ' + pass + ')' : 'WEB REQUIRED OK (' + pass + ' · ตรวจช่อง ' + seen + ' · กวาด ' + swept + ' หน้า)');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
