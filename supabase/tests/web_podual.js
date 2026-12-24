/*
 * ใบเบิกประเภท PR/PO: "บันทึก PO" กับ "ปิดยอด" แยกกัน (หน้าเว็บจริง ↔ fake-supabase ↔ Postgres จริง · เปิดกฎฐานข้อมูล)
 *   - จัดซื้อบันทึก PO ได้หลายรายการ: ตัดงบตามยอดที่ลง แต่ "ไม่ปิดยอด" (ปุ่มชื่อ "บันทึก") · ยอดที่เหลือยังเป็น "จองไว้"
 *   - ปิดยอดเป็นขั้นที่ 2 (ฟอร์มแยก): ไม่มี PO = ปิดไม่ได้ · ยอดรวมเกินที่ขอ = ต้องมีหมายเหตุ · ปิดแล้วคืนส่วนต่างและบันทึกเพิ่มไม่ได้
 *   - แก้ไข / ลบ PO ของตัวเองได้ก่อนปิดยอด
 *   - แบ่งจ่ายเป็นงวด: ช่อง "งวดที่" (มี * แดง) · ยอด PO ตั้งต้น = ยอดตามแผนของงวด · ตารางสถานะรายงวด · ทุกงวดต้องมี PO ก่อนปิดยอด (ทั้งปุ่มที่ล็อกและตอน submit)
 *   - แท็บ งานทั้งหมด "รอออก PO / ปิดยอด" แยกส่วน: ยังไม่มี PO · บันทึก PO แล้วรอปิดยอด · ผู้คุมงบปิดยอดใบ PR/PO ได้ (สิทธิ์เดิม)
 *   PGDATABASE=<db> node web_podual.js
 */
const path = require('path');
const { chromium } = require('playwright');
const { startFake } = require('./fake-supabase');
const PAGE = 'file://' + path.resolve(__dirname, '../../index.html');
const PNG = { name: 'PO-test.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64') };
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };

/** ทำงานในหน้าเว็บ: ช่องนี้มี * แดงที่ป้ายหรือไม่ */
function starFnSource() {
  window.__starOf = (el) => {
    const css = (n) => !!n && /\*/.test(getComputedStyle(n, '::after').content);
    if (!el) return null;
    if (el.matches('th')) return css(el);
    const fld = el.closest('.field');
    return fld ? css(fld.querySelector(':scope > span:first-child')) : false;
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
  await mk('biz', 'biz@example.com', 'บิส', 'business');
  await mk('ctrl', 'ctrl@example.com', 'คุมงบ', 'controller');
  await mk('pur', 'pur@example.com', 'จัดซื้อ', 'purchasing');
  await sql("update public.v2_profiles set departments = $1, department = $2 where id = $3::uuid", [['ฝ่าย'], 'ฝ่าย', ids.biz]);

  const now = new Date().toISOString(); const year = new Date().getFullYear(); const today = now.slice(0, 10);
  const budget = { id: 'ca', type: 'CAPEX', code: 'CPX-1', name: 'งบทดสอบ', company: 'PBI', fiscalYear: year, department: 'ฝ่าย', ownerId: ids.biz, structure: 'items', state: 'active',
    items: [{ id: 'cai', code: 'CPX-1-01', name: 'รายการ', qty: '', unit: '', amount: 1000000, vat: 0 }], history: [], attachments: [], meeting: { no: 'มติ 1' }, createdBy: ids.biz, createdAt: now,
    financeOwner: '', submittedAt: now, revisions: [{ no: 0, at: now, by: ids.ctrl, note: '', total: 1000000, items: [] }], activatedAt: now };
  await sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('budget','ca','PBI',$1::text,'','','ฝ่าย',$2::jsonb,1,false,$1::uuid)", [ids.biz, JSON.stringify(budget)]);
  const FILE = { id: 'fr', name: 'a.pdf', size: 10, type: 'application/pdf', by: ids.biz, at: now };
  const INST = { mode: 'installments', installments: [{ pct: 30, note: 'มัดจำ' }, { pct: 30, note: '' }, { pct: 40, note: 'ส่งมอบ' }] };
  const req = (id, amount, extra) => Object.assign({ id, no: 'REQ-' + id, docNo: 'CAPEX-2026-' + id, budgetId: 'ca', type: 'CAPEX', itemId: 'cai', useType: 'prpo', requesterId: ids.biz, createdAt: now, status: 'approved', cutRule: 2,
    purpose: 'ทดสอบ', payee: 'ผู้รับเงิน', lines: [{ itemId: 'cai', description: 'รายการ', amountBeforeVat: amount, vat: 0, amount, supplier: 'ผู้รับเงิน' }], amountBeforeVat: amount, vat: 0, amount,
    paymentPlan: { mode: 'single', installments: [] }, paymentTerms: 'จ่ายครั้งเดียว', payments: [], cuts: [], attachments: [FILE], history: [], events: [],
    steps: [{ key: 'ctl', label: 'ผู้คุมงบตรวจสอบ', role: 'controller', status: 'approved' }] }, extra || {});
  const po = (id, amount, poNo, inst) => Object.assign({ id, kind: 'po', date: today, amount, note: '', by: ids.pur, at: now, attachments: [], asset: 0, expense: 0, prNo: 'PR-' + poNo, poNo }, inst ? { inst } : {});
  const put = (r) => sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('request',$1,'PBI',$2::text,$2::text,'ca','ฝ่าย',$3::jsonb,1,false,$2::uuid)", [r.id, ids.biz, JSON.stringify(r)]);
  await put(req('qa', 10000));                                                          // จ่ายครั้งเดียว ยังไม่มี PO
  await put(req('qb', 5000));                                                           // ทดสอบยอดเกินที่ขอ
  await put(req('qc', 10000, { paymentPlan: INST, paymentTerms: '3 งวด: 30% / 30% / 40%' })); // แบ่ง 3 งวด
  await put(req('qd', 4000, { cuts: [po('d1', 4000, 'P-D1')], poNo: 'P-D1' }));        // มี PO แล้ว รอปิดยอด (ผู้คุมงบปิดแทน)
  await put(req('qe', 6000, { paymentPlan: { mode: 'installments', installments: [{ pct: 50, note: '' }, { pct: 50, note: '' }] }, cuts: [po('e1', 6000, 'P-E1')], poNo: 'P-E1' })); // PO เก่า ไม่มีงวด
  const doc = async (id) => (await sql("select data from public.v2_docs where kind='request' and id=$1", [id]))[0].data;

  const b = await chromium.launch();
  const sessions = {};
  const EMAIL = { biz: 'biz@example.com', ctrl: 'ctrl@example.com', pur: 'pur@example.com' };
  const open = async (role) => {
    if (sessions[role]) return sessions[role];
    const ctx = await b.newContext({ viewport: { width: 1366, height: 900 } });
    await ctx.addInitScript((cfg) => { window.PROCUREMENT_CONFIG = cfg; }, { supabaseUrl: fake.url, supabaseAnonKey: fake.anonKey });
    await ctx.addInitScript(starFnSource);
    const p = await ctx.newPage(); p.setDefaultTimeout(6000);
    const s = { p, errs: [], dialogs: [] };
    p.on('pageerror', (e) => s.errs.push(e.message));
    p.on('dialog', (d) => { s.dialogs.push(d.message()); d.accept().catch(() => {}); });
    await p.goto(PAGE); await p.fill('[name=email]', EMAIL[role]); await p.fill('[name=password]', 'Passw0rd1');
    await p.click('#authForm button[type=submit]'); await p.waitForSelector('#userBtn', { state: 'visible' }); await p.waitForTimeout(1200);
    return (sessions[role] = s);
  };
  const go = async (s, h) => { await s.p.evaluate((x) => { location.hash = x; }, h); await s.p.waitForTimeout(900); };
  const txt = (s, sel) => s.p.textContent(sel).then((t) => (t || '').replace(/\s+/g, ' ').trim());
  const star = (s, sel) => s.p.evaluate((x) => window.__starOf(document.querySelector(x)), sel);
  const dis = (s, sel) => s.p.$eval(sel, (e) => e.disabled);
  const fillPo = async (s, o) => {
    await s.p.fill('#cutForm [name=prNo]', o.pr); await s.p.fill('#cutForm [name=poNo]', o.po);
    if (o.inst) await s.p.selectOption('#cutForm [name=inst]', String(o.inst));
    if (o.amount != null) await s.p.fill('#cutForm [name=amount]', String(o.amount));
    if (o.note) await s.p.fill('#cutForm [name=note]', o.note);
  };
  // ไฟล์ PO บังคับแนบ (มี *): ถ้าช่องไฟล์ยังมี * และยังไม่แนบ ให้แนบให้ก่อนกดบันทึก (ส่วนที่ทดสอบการบังคับแนบแยกไว้ด้านล่าง)
  const savePo = async (s) => {
    const need = await s.p.$eval('#cutForm [name=files]', (e) => e.closest('.field').classList.contains('req') && !e.files.length);
    if (need) await s.p.setInputFiles('#cutForm [name=files]', PNG);
    await s.p.click('#cutForm button[type=submit]'); await s.p.waitForTimeout(1400); };
  const forceClose = async (s) => { // ข้ามปุ่มที่ล็อกไว้ แล้วส่งฟอร์มปิดยอด → ข้อความที่ระบบแจ้ง
    s.dialogs.length = 0;
    await s.p.evaluate(() => document.getElementById('closeForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    await s.p.waitForTimeout(700);
    return s.dialogs.join(' | ');
  };

  const pur = await open('pur');

  // ================= 1) จ่ายครั้งเดียว: บันทึก PO หลายรายการ ไม่ปิดยอด
  await go(pur, '#/request/qa');
  ok(/ขั้นที่ 1: บันทึก PR \/ PO/.test(await txt(pur, '#cutForm h3')), 'ฟอร์ม PO: หัวข้อ ขั้นที่ 1');
  ok(await txt(pur, '#cutForm button[type=submit]') === 'บันทึก', 'ปุ่มฟอร์ม PO = "บันทึก" (ไม่ใช่ บันทึกและปิดยอด): ' + await txt(pur, '#cutForm button[type=submit]'));
  ok(!(await pur.p.$('#cutForm [name=inst]')) && !(await pur.p.$('#instStatus')), 'จ่ายครั้งเดียว: ไม่มีช่องงวด / ตารางงวด');
  ok(/ขั้นที่ 2: ยืนยันยอดจริงและปิดยอด/.test(await txt(pur, '#closeForm h3')), 'มีฟอร์มปิดยอดแยก (ขั้นที่ 2) ตั้งแต่ยังไม่มี PO');
  ok(await dis(pur, '#closeForm button[type=submit]') === true && /PO อย่างน้อย 1 รายการ/.test(await txt(pur, '#closeForm .guard-hint')), 'ยังไม่มี PO: ปุ่มปิดยอดล็อก + บอกว่าขาด PO: ' + await txt(pur, '#closeForm .guard-hint'));
  ok(/PO อย่างน้อย 1 รายการ/.test(await forceClose(pur)) && (await doc('qa')).status === 'approved', 'ยังไม่มี PO: ข้ามปุ่มแล้วส่ง → ถูกกัน (ไม่ปิดยอด)');
  ok((await pur.p.inputValue('#cutForm [name=amount]')).replace(/,/g, '') === '10000', 'ยอด PO ตั้งต้น = ยอดที่ขอทั้งหมด (จ่ายครั้งเดียว)');
  await fillPo(pur, { pr: 'PR-A1', po: 'PO-A1', amount: 4000 });
  // ไฟล์ PO บังคับแนบ: มี * แดง · ยังไม่แนบ = ปุ่มล็อก + บอกว่าขาดไฟล์ PO · ข้ามปุ่มแล้วส่ง = ถูกกัน · แนบแล้ว = กดได้
  ok(await star(pur, '#cutForm [name=files]') === true, 'ช่อง "แนบไฟล์ PO" มี * แดง');
  ok(await dis(pur, '#cutForm button[type=submit]') === true && /ไฟล์ PO/.test(await txt(pur, '#cutForm .guard-hint')), 'ยังไม่แนบไฟล์ PO: ปุ่มบันทึกล็อก + บอกว่าขาดไฟล์ PO: ' + await txt(pur, '#cutForm .guard-hint'));
  pur.dialogs.length = 0;
  await pur.p.evaluate(() => document.getElementById('cutForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  await pur.p.waitForTimeout(700);
  ok(/แนบไฟล์ PO/.test(pur.dialogs.join('|')) && (await doc('qa')).cuts.length === 0, 'ข้ามปุ่มแล้วส่งโดยไม่แนบไฟล์ PO → ถูกกัน: ' + pur.dialogs.join('|'));
  await pur.p.setInputFiles('#cutForm [name=files]', PNG);
  ok(await dis(pur, '#cutForm button[type=submit]') === false, 'แนบไฟล์ PO แล้ว: ปุ่มบันทึกกดได้');
  await savePo(pur);
  let d = await doc('qa');
  ok(d.cuts.length === 1 && (d.cuts[0].attachments || []).length === 1, 'PO ใบแรกเก็บไฟล์แนบ 1 ไฟล์');
  ok(d.status === 'approved' && !d.closed && d.cuts.length === 1 && d.cuts[0].amount === 4000 && d.cuts[0].kind === 'po' && d.cuts[0].inst === undefined, 'PO ใบแรก 4,000: ตัดงบแล้วแต่ยังไม่ปิดยอด · ไม่มี inst: ' + JSON.stringify(d.cuts.map((c) => c.amount)) + ' ' + d.status);
  ok(/ยังไม่ปิดยอด/.test(await txt(pur, '.alert.success') || ''), 'ข้อความแจ้งหลังบันทึก: ยังไม่ปิดยอด');
  ok((await pur.p.inputValue('#cutForm [name=amount]')).replace(/,/g, '') === '6000', 'หลังลง PO แรก ยอดตั้งต้นของใบถัดไป = ยอดที่เหลือ 6,000');
  await fillPo(pur, { pr: 'PR-A2', po: 'PO-A2', amount: 3000 });
  await savePo(pur);
  d = await doc('qa');
  ok(d.status === 'approved' && d.cuts.length === 2 && d.poNo === 'PO-A1, PO-A2', 'PO ใบที่ 2: บันทึกได้ ยังไม่ปิดยอด · poNo รวมทุกใบ: ' + d.poNo);
  ok(/ตัดงบแล้ว7,000\.00/.test((await txt(pur, '.cut-summary')).replace(/\s/g, '')) && /ยังจองไว้3,000\.00/.test((await txt(pur, '.cut-summary')).replace(/\s/g, '')), 'สรุป: ตัดงบแล้ว 7,000 · ยังจองไว้ 3,000: ' + await txt(pur, '.cut-summary'));
  ok(/บันทึก PO แล้ว 2 รายการ/.test(await txt(pur, '.cut-step')), 'แถบสถานะบอกว่าบันทึก PO แล้ว 2 รายการ');
  ok(await dis(pur, '#closeForm button[type=submit]') === false, 'มี PO แล้ว: ปุ่มปิดยอดกดได้');

  // แก้ไข / ลบ PO ของตัวเองก่อนปิดยอด
  ok((await pur.p.$$('[data-cut-edit]')).length === 2 && (await pur.p.$$('[data-cut-del]')).length === 2, 'มีปุ่มแก้ไข / ลบ ทุก PO ของตัวเอง');
  await pur.p.click('[data-cut-edit="' + d.cuts[1].id + '"]');
  ok(await star(pur, '#cutForm [name=files]') === false && await dis(pur, '#cutForm button[type=submit]') === false, 'แก้ PO ที่มีไฟล์อยู่แล้ว: ไม่ต้องแนบซ้ำ (ไม่มี * · กดบันทึกได้)');
  await pur.p.fill('#cutForm [name=amount]', '3500');
  await savePo(pur);
  d = await doc('qa');
  ok(d.cuts[1].amount === 3500 && d.cuts[1].editedAt && d.cuts.length === 2, 'แก้ยอด PO ใบที่ 2 เป็น 3,500');
  await pur.p.click('[data-cut-del="' + d.cuts[0].id + '"]'); await pur.p.waitForTimeout(1300);
  d = await doc('qa');
  ok(d.cuts.length === 1 && d.cuts[0].poNo === 'PO-A2' && d.poNo === 'PO-A2', 'ลบ PO ใบแรก เหลือใบที่ 2');
  await fillPo(pur, { pr: 'PR-A3', po: 'PO-A3', amount: 4000 });
  await savePo(pur);

  // ปิดยอดแยก: รวม 7,500 < 10,000 → คืน 2,500
  d = await doc('qa');
  ok(d.cuts.length === 2 && Math.round(d.cuts.reduce((s, c) => s + c.amount, 0)) === 7500, 'ก่อนปิด: PO 2 ใบ รวม 7,500');
  await pur.p.fill('#closeForm [name=note]', ''); await pur.p.click('#closeForm button[type=submit]'); await pur.p.waitForTimeout(1500);
  d = await doc('qa');
  ok(d.status === 'closed' && d.closed && d.closed.actual === 7500 && d.closed.returned === 2500 && !d.closed.over, 'ปิดยอดแยก: ยอดจริง 7,500 คืนเข้างบ 2,500: ' + JSON.stringify(d.closed));
  ok(!(await pur.p.$('#cutForm')) && !(await pur.p.$('#closeForm')) && !(await pur.p.$('[data-cut-edit]')) && !(await pur.p.$('[data-cut-del]')), 'หลังปิดยอด: ไม่มีฟอร์มบันทึก / ปิดยอด / ปุ่มแก้ไข-ลบ');
  ok(/ปิดยอดแล้ว/.test(await txt(pur, '.cut-card')), 'หลังปิดยอด: แสดงสรุปปิดยอดแล้ว');

  // ================= 2) ยอดเกินที่ขอ: ต้องมีหมายเหตุ
  await go(pur, '#/request/qb');
  await fillPo(pur, { pr: 'PR-B1', po: 'PO-B1', amount: 6000 });
  ok(await dis(pur, '#cutForm button[type=submit]') === true && /หมายเหตุ \(ยอดรวมเกินที่ขอ\)/.test(await txt(pur, '#cutForm .guard-hint')), 'PO เกินยอดขอ: ปุ่มบันทึกล็อก ต้องมีหมายเหตุ');
  await pur.p.fill('#cutForm [name=note]', 'ราคาขึ้น');
  await savePo(pur);
  d = await doc('qb');
  ok(d.status === 'approved' && d.cuts.length === 1 && d.cuts[0].amount === 6000, 'PO เกินยอดขอ + หมายเหตุ: บันทึกได้ ยังไม่ปิดยอด');
  ok(await dis(pur, '#closeForm button[type=submit]') === true && /หมายเหตุ \(ยอดจริงเกินที่ขอ\)/.test(await txt(pur, '#closeForm .guard-hint')), 'ปิดยอดเมื่อเกินที่ขอ: ปุ่มล็อก ต้องมีหมายเหตุ');
  ok(/หมายเหตุ/.test(await forceClose(pur)) && (await doc('qb')).status === 'approved', 'เกินที่ขอ ไม่มีหมายเหตุ: ข้ามปุ่มแล้วส่ง → ถูกกัน');
  await pur.p.fill('#closeForm [name=note]', 'ปิดตามราคาจริง');
  ok(await dis(pur, '#closeForm button[type=submit]') === false, 'ใส่หมายเหตุแล้วปุ่มปิดยอดเปิด');
  await pur.p.click('#closeForm button[type=submit]'); await pur.p.waitForTimeout(1500);
  d = await doc('qb');
  ok(d.status === 'closed' && d.closed.actual === 6000 && d.closed.over === 1000 && d.closed.note === 'ปิดตามราคาจริง', 'ปิดยอดเกินที่ขอ: over 1,000 + หมายเหตุ');

  // ================= 3) แบ่งจ่ายเป็นงวด
  await go(pur, '#/request/qc');
  ok(await star(pur, '#cutForm [name=inst]') === true, 'ช่อง "งวดที่" มี * แดง');
  ok(await pur.p.$eval('#cutForm [name=inst]', (e) => e.required), 'ช่อง "งวดที่" required');
  ok(await star(pur, '#cutForm [name=prNo]') === true && await star(pur, '#cutForm [name=poNo]') === true && await star(pur, '#cutForm [name=amount]') === true, 'ช่อง PR / PO / ยอด ยังมี * แดง');
  const opts = await pur.p.$$eval('#cutForm [name=inst] option', (e) => e.map((x) => x.textContent.trim()));
  ok(opts.length === 4 && /งวดที่ 1 · 30% · 3,000\.00 บาท/.test(opts[1]) && /งวดที่ 3 · 40% · 4,000\.00 บาท/.test(opts[3]), 'ตัวเลือกงวด: ' + opts.join(' | '));
  let rows = await pur.p.$$eval('#instStatus tbody tr', (e) => e.map((x) => x.textContent.replace(/\s+/g, ' ').trim()));
  ok(rows.length === 3 && rows.every((x) => /ยังไม่ลง/.test(x)) && /3,000\.00/.test(rows[0]) && /4,000\.00/.test(rows[2]), 'ตารางสถานะรายงวด: ทุกงวดยังไม่ลง · ยอดตามแผน: ' + rows.join(' // '));
  ok((await pur.p.inputValue('#cutForm [name=amount]')).replace(/,/g, '') === '', 'แบ่งงวด: ยอด PO ว่างจนกว่าจะเลือกงวด');
  await pur.p.fill('#cutForm [name=prNo]', 'PR-C'); await pur.p.fill('#cutForm [name=poNo]', 'PO-C1');
  ok(await dis(pur, '#cutForm button[type=submit]') === true && /งวดที่/.test(await txt(pur, '#cutForm .guard-hint')), 'ยังไม่เลือกงวด: ปุ่มบันทึกล็อก (บอกว่าขาดงวดที่)');
  pur.dialogs.length = 0;
  await pur.p.evaluate(() => { const f = document.getElementById('cutForm'); f.elements.amount.value = '1000'; f.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  await pur.p.waitForTimeout(700);
  ok(/เลือก "งวดที่"/.test(pur.dialogs.join('|')) && (await doc('qc')).cuts.length === 0, 'ข้ามปุ่มแล้วส่งโดยไม่เลือกงวด → ถูกกัน: ' + pur.dialogs.join('|'));
  await pur.p.selectOption('#cutForm [name=inst]', '1');
  ok((await pur.p.inputValue('#cutForm [name=amount]')).replace(/,/g, '') === '3000', 'เลือกงวด 1 → ยอด PO ตั้งต้น = ยอดตามแผน 3,000');
  await pur.p.selectOption('#cutForm [name=inst]', '3');
  ok((await pur.p.inputValue('#cutForm [name=amount]')).replace(/,/g, '') === '4000', 'เลือกงวด 3 → ยอดตั้งต้น 4,000');
  await pur.p.selectOption('#cutForm [name=inst]', '1');
  await pur.p.fill('#cutForm [name=amount]', '2800'); // แก้ยอดได้ (PO จริงต่างจากแผน)
  await savePo(pur);
  d = await doc('qc');
  ok(d.status === 'approved' && d.cuts.length === 1 && d.cuts[0].inst === 1 && d.cuts[0].amount === 2800, 'PO งวด 1 ยอดแก้เป็น 2,800: เก็บ inst=1: ' + JSON.stringify(d.cuts.map((c) => [c.inst, c.amount])));
  rows = await pur.p.$$eval('#instStatus tbody tr', (e) => e.map((x) => x.textContent.replace(/\s+/g, ' ').trim()));
  ok(/ลงแล้ว/.test(rows[0]) && !/ยังไม่ลง/.test(rows[0]) && /2,800\.00/.test(rows[0]) && /ยังไม่ลง/.test(rows[1]) && /ยังไม่ลง/.test(rows[2]), 'ตารางงวด: งวด 1 ลงแล้ว 2,800 · งวด 2-3 ยังไม่ลง');
  ok(/ลงแล้ว 1 \/ 3 งวด/.test(await txt(pur, '#instStatus tfoot')), 'ท้ายตาราง: ลงแล้ว 1 / 3 งวด');
  ok(await dis(pur, '#closeForm button[type=submit]') === true && /PO ของงวดที่ 2, 3/.test(await txt(pur, '#closeForm .guard-hint')), 'ยังไม่ครบงวด: ปุ่มปิดยอดล็อก บอกงวดที่ยังไม่ลง: ' + await txt(pur, '#closeForm .guard-hint'));
  ok(/งวดที่ 2, 3/.test(await txt(pur, '#closeForm .cut-step')), 'ฟอร์มปิดยอดแจ้งงวดที่ยังขาด');
  const m1 = await forceClose(pur);
  ok(/ปิดยอดไม่ได้/.test(m1) && /งวดที่ 2, 3/.test(m1) && (await doc('qc')).status === 'approved', 'ข้ามปุ่มแล้วส่งปิดยอด → ถูกกัน (ไม่ปิด): ' + m1);
  // งวดเดียวมีหลาย PO ได้ · แก้ไขงวดของ PO ที่ลงแล้ว
  await fillPo(pur, { pr: 'PR-C', po: 'PO-C1b', inst: 1, amount: 100 });
  await savePo(pur);
  ok((await doc('qc')).cuts.filter((c) => c.inst === 1).length === 2, 'งวดเดียวลง PO ได้หลายรายการ');
  const bad = (await doc('qc')).cuts.find((c) => c.poNo === 'PO-C1b');
  await pur.p.click('[data-cut-edit="' + bad.id + '"]');
  ok(await pur.p.inputValue('#cutForm [name=inst]') === '1' && (await pur.p.inputValue('#cutForm [name=amount]')).replace(/,/g, '') === '100', 'แก้ไข PO: ช่องงวดและยอดเดิมถูกเติมกลับ');
  await pur.p.selectOption('#cutForm [name=inst]', '2');
  ok((await pur.p.inputValue('#cutForm [name=amount]')).replace(/,/g, '') === '100', 'ตอนแก้ไข: เปลี่ยนงวดไม่ทับยอดที่กรอกไว้');
  await pur.p.fill('#cutForm [name=amount]', '3000');
  await savePo(pur);
  d = await doc('qc');
  ok(d.cuts.find((c) => c.poNo === 'PO-C1b').inst === 2 && d.cuts.find((c) => c.poNo === 'PO-C1b').amount === 3000, 'แก้ PO ย้ายไปงวด 2 ยอด 3,000');
  ok(await dis(pur, '#closeForm button[type=submit]') === true && /PO ของงวดที่ 3/.test(await txt(pur, '#closeForm .guard-hint')), 'ยังเหลืองวด 3: ปุ่มปิดยอดยังล็อก');
  // เจ้าของใบ/ผู้คุมงบ ดูตารางแต่ไม่มีฟอร์ม
  const biz = await open('biz');
  await go(biz, '#/request/qc');
  ok(!!(await biz.p.$('#instStatus')) && !(await biz.p.$('#cutForm')) && !(await biz.p.$('#closeForm')), 'Business เห็นตารางสถานะงวด แต่ไม่มีฟอร์มบันทึก PO / ปิดยอด');
  await go(pur, '#/request/qc');
  await fillPo(pur, { pr: 'PR-C', po: 'PO-C3', inst: 3 });
  ok((await pur.p.inputValue('#cutForm [name=amount]')).replace(/,/g, '') === '4000', 'งวด 3 ตั้งต้น 4,000');
  await savePo(pur);
  ok(await dis(pur, '#closeForm button[type=submit]') === false && !(await pur.p.$('#closeForm .cut-step')), 'ครบทุกงวด: ปุ่มปิดยอดเปิด · ไม่มีข้อความขาดงวด');
  await pur.p.click('#closeForm button[type=submit]'); await pur.p.waitForTimeout(1500);
  d = await doc('qc');
  ok(d.status === 'closed' && d.closed.actual === 9800 && d.closed.returned === 200 && d.cuts.length === 3, 'ครบงวดแล้วปิดยอดได้ · ยอดจริง 2,800 + 3,000 + 4,000 = 9,800 คืน 200: ' + JSON.stringify(d.closed));

  // ================= 4) PO เก่าที่ไม่มีงวด (บันทึกก่อนมีช่องงวด) · ผู้คุมงบปิดยอดแทน
  const ctl = await open('ctrl');
  await go(ctl, '#/request/qe');
  ok(!(await ctl.p.$('#cutForm')) && !!(await ctl.p.$('#closeForm')) && await dis(ctl, '#closeForm button[type=submit]') === false, 'PO เก่าไม่มีงวด: ไม่บังคับรายงวด → ผู้คุมงบเห็นฟอร์มปิดยอดและกดได้');
  await go(ctl, '#/request/qd');
  ok(!(await ctl.p.$('#cutForm')) && await dis(ctl, '#closeForm button[type=submit]') === false, 'ผู้คุมงบ: ใบที่มี PO แล้วปิดยอดได้ (สิทธิ์เดิม)');
  await ctl.p.click('#closeForm button[type=submit]'); await ctl.p.waitForTimeout(1500);
  d = await doc('qd');
  ok(d.status === 'closed' && d.closed.actual === 4000 && d.closed.by === ids.ctrl, 'ผู้คุมงบปิดยอดใบ PR/PO ได้ (DB อนุญาต)');

  // ================= 5) คิวงานทั้งหมด: แยกส่วน
  await put(req('qf', 2000));                                                             // ยังไม่มี PO
  await put(req('qg', 3000, { cuts: [po('g1', 1000, 'P-G1')], poNo: 'P-G1' }));           // มี PO แล้ว รอปิดยอด
  await pur.p.reload(); await pur.p.waitForSelector('#userBtn', { state: 'visible' }); await pur.p.waitForTimeout(1200);
  await go(pur, '#/tasks?tab=po');
  const tabLabel = await txt(pur, '.task-tabs a.active');
  ok(/^รอออก PO \/ ปิดยอด/.test(tabLabel), 'ชื่อแท็บ: ' + tabLabel);
  const h2 = await pur.p.$$eval('#app h2', (e) => e.map((x) => x.textContent.replace(/\s+/g, ' ').trim()));
  ok(h2.some((x) => /^รอบันทึก PR \/ PO \(ยังไม่มี PO\)/.test(x)) && h2.some((x) => /^บันทึก PO แล้ว รอปิดยอด/.test(x)), 'หัวข้อส่วน: ' + h2.join(' | '));
  const tbls = await pur.p.$$eval('#app .table-wrap table', (e) => e.map((t) => t.textContent.replace(/\s+/g, ' ')));
  ok(tbls.length === 2 && /qf|CAPEX-2026-qf/.test(tbls[0]) && !/CAPEX-2026-qg/.test(tbls[0]) && /CAPEX-2026-qg/.test(tbls[1]) && !/CAPEX-2026-qf/.test(tbls[1]) && /ปิดยอด/.test(tbls[1]), 'ใบยังไม่มี PO อยู่ส่วนแรก · ใบที่มี PO แล้วอยู่ส่วนรอปิดยอด (มีคอลัมน์ขั้นถัดไป)');
  const tabBadge = await txt(pur, '.task-tabs a.active .tab-badge');
  ok(tabBadge === '3', 'ตัวเลขแท็บ = 3 (qa/qb/qc ปิดแล้ว · qf + qg + qe = 3): ' + tabBadge);
  ok(!/ปิดยอดทันที/.test(await txt(pur, '.tab-hint')) && /ปิดยอด/.test(await txt(pur, '.tab-hint')), 'hint ของแท็บไม่บอกว่าปิดยอดทันที');
  await go(pur, '#/requests');
  ok(/บันทึก PO แล้ว · รอปิดยอด/.test(await txt(pur, '#app')) && /รอจัดซื้อออก PO/.test(await txt(pur, '#app')), 'รายการเบิก: ป้ายสถานะแยก "รอจัดซื้อออก PO" / "บันทึก PO แล้ว · รอปิดยอด"');
  // ผู้คุมงบ: ใบ PR/PO ไม่ขึ้นในแท็บใบเก่าตกค้าง
  await ctl.p.reload(); await ctl.p.waitForSelector('#userBtn', { state: 'visible' }); await ctl.p.waitForTimeout(1200);
  await go(ctl, '#/tasks');
  ok(!(await ctl.p.$$eval('.task-tabs a', (e) => e.some((x) => /ใบเก่าตกค้าง/.test(x.textContent)))), 'ผู้คุมงบ: ใบ PR/PO ที่รอปิดยอดไม่โผล่ในแท็บ "ใบเก่าตกค้าง"');

  for (const k of Object.keys(sessions)) ok(!sessions[k].errs.length, k + ' page errors: ' + sessions[k].errs.join(' | '));
  console.log('pass', pass, 'fail', fail);
  await b.close(); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
