/*
 * ทดสอบ Flow เงินทดรอง (Advance) แบบใหม่บนหน้าเว็บจริง (Playwright ↔ fake-supabase ↔ Postgres จริง · เปิดกฎฐานข้อมูล v25)
 *   - ผู้คุมงบอนุมัติ = จ่ายเงินทดรองแล้ว → Business / ธุรการส่งหลักฐานเคลียร์ (ยอดใช้จริง + ไฟล์แนบ บังคับ) ให้ผู้คุมงบตรวจก่อน
 *   - ยังไม่ตัดงบจนกว่าผู้คุมงบตรวจผ่าน · ผู้คุมงบส่งกลับ (ต้องมีเหตุผล) → Business แก้แล้วส่งใหม่
 *   - ผู้คุมงบตรวจผ่าน → ตัดงบตามยอดที่ Business แจ้ง + ปิดยอดพร้อมกัน (คืนส่วนต่างเข้างบ)
 *   - Business ตัดงบ / ปิดยอดเองไม่ได้
 *   PGDATABASE=<db> node web_advance.js   (ฐานข้อมูลต้องรัน shim.sql + schema_v2_all.sql แล้ว)
 */
const path = require('path');
const { chromium } = require('playwright');
const { startFake } = require('./fake-supabase');
const PAGE = 'file://' + path.resolve(__dirname, '../../index.html');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };

(async () => {
  const fake = await startFake({ database: process.env.PGDATABASE || 'sp' });
  const sql = (q, p) => fake.admin('sql', { sql: q, params: p });
  await sql('truncate public.v2_master, public.v2_master_history, public.v2_docs, public.v2_log, public.v2_counters');
  await sql('delete from public.v2_profiles'); await sql('delete from auth.users');
  await sql(`insert into public.v2_master (key, items) values ('companies', '[{"code":"PBI","name":"บริษัทสมมติ"}]'), ('departments', '[{"code":"ฝ่าย","name":"ฝ่ายทดสอบ"}]')`);
  const ids = {};
  const mk = async (k, email, name, role) => {
    const u = await fake.admin('user', { email, password: 'Passw0rd1' });
    await sql("insert into public.v2_profiles (id, email, name, role, company, companies, password_set_at) values ($1,$2,$3,$4,'PBI','{PBI}',now())", [u.id, email, name, role]);
    ids[k] = u.id;
  };
  await mk('biz', 'biz@example.com', 'บิส', 'business');
  await mk('ctrl', 'ctrl@example.com', 'คุมงบ', 'controller');
  await sql("update public.v2_profiles set departments = $1, department = $2 where id = $3::uuid", [['ฝ่าย'], 'ฝ่าย', ids.biz]);

  const now = new Date().toISOString();
  const FY = new Date().getFullYear();
  const bud = {
    id: 'ca', type: 'CAPEX', code: 'CPX-CAP', name: 'งบทดสอบยอดจอง', company: 'PBI', fiscalYear: FY, department: 'ฝ่าย', ownerId: ids.biz, structure: 'items', state: 'active',
    items: [{ id: 'cai', code: 'C-01', name: 'รายการ', qty: '1', unit: 'งาน', amount: 30000, vat: 0 }], history: [], attachments: [], meeting: {}, createdBy: ids.ctrl, createdAt: now,
    submittedAt: now, setup: true, revisions: [{ no: 0, at: now, by: ids.ctrl, note: '', total: 30000, items: [] }], activatedAt: now, activatedBy: ids.ctrl,
    cashflow: { [now.slice(0, 7)]: 30000 }
  };
  await sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('budget','ca','PBI',$1::text,'','','ฝ่าย',$2::jsonb,1,false,$1::uuid)", [ids.biz, JSON.stringify(bud)]);
  const req = (id) => ({ id, no: 'REQ-' + id, docNo: 'CAPEX-ADV-' + id, budgetId: 'ca', type: 'CAPEX', itemId: 'cai', useType: 'advance', requesterId: ids.biz, createdAt: now, status: 'approved', cutRule: 2, purpose: 'ทดสอบ', payee: 'ผู้รับเงิน',
    lines: [{ itemId: 'cai', description: 'รายการ', amountBeforeVat: 5000, vat: 0, amount: 5000, supplier: 'ผู้รับเงิน' }], amountBeforeVat: 5000, vat: 0, amount: 5000,
    paymentPlan: { mode: 'single', installments: [] }, paymentTerms: 'จ่ายครั้งเดียว', payments: [], cuts: [], attachments: [], history: [], approvedAt: now,
    advance: { date: now.slice(0, 10), amount: 5000, by: ids.ctrl, at: now, auto: true },
    events: [], steps: [{ key: 'ctl', label: 'ผู้คุมงบตรวจสอบ', role: 'controller', status: 'waiting' }] });
  // rq1 = ขอ 20,000 รอตรวจ (จองเต็มยอด) · rq2 = เงินทดรอง 5,000 อนุมัติแล้วยังไม่เคลียร์ (ยังจองอยู่) → คงเหลือ 5,000
  const seedReq = async (id, amount, status, extra) => {
    const d = Object.assign(req(id), { amount, status, useType: status === 'pending' ? 'prpo' : 'advance' }, extra || {});
    d.lines = [{ itemId: 'cai', description: 'รายการ', amountBeforeVat: amount, vat: 0, amount, supplier: 'ผู้รับเงิน' }]; d.amountBeforeVat = amount;
    if (status === 'pending') { delete d.docNo; delete d.cutRule; delete d.advance; delete d.approvedAt; d.attachments = [{ id: 'f-' + id, name: 'a.pdf', size: 1, type: 'application/pdf', data: 'data:application/pdf;base64,JVBERi0=' }]; }
    await sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('request',$1,'PBI',$2::text,$2::text,'ca','ฝ่าย',$3::jsonb,1,false,$2::uuid)", [id, ids.biz, JSON.stringify(d)]);
  };
  await seedReq('rq1', 20000, 'pending');
  await seedReq('rq2', 5000, 'approved');
  const doc = async (id) => (await sql("select data, version from public.v2_docs where kind = 'request' and id = $1", [id]))[0];

  const b = await chromium.launch();
  const login = async (email) => {
    const ctx = await b.newContext({ viewport: { width: 1400, height: 900 } });
    await ctx.addInitScript((cfg) => { window.PROCUREMENT_CONFIG = cfg; }, { supabaseUrl: fake.url, supabaseAnonKey: fake.anonKey });
    const p = await ctx.newPage(); p.setDefaultTimeout(6000);
    const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    const dialogs = []; let accept = true;
    p.on('dialog', (d) => { dialogs.push(d.message()); (accept ? d.accept() : d.dismiss()).catch(() => {}); });
    await p.goto(PAGE);
    await p.fill('[name=email]', email); await p.fill('[name=password]', 'Passw0rd1');
    await p.click('#authForm button[type=submit]');
    await p.waitForSelector('#userBtn', { state: 'visible' }); await p.waitForTimeout(1200);
    const go = async (h) => { await p.evaluate((x) => { location.hash = x; }, h); await p.waitForTimeout(900); };
    return { ctx, p, errs, dialogs, go, setAccept: (v) => { accept = v; } };
  };
  const txt = (p, sel) => p.textContent(sel).then((t) => (t || '').replace(/\s+/g, ' ').trim());
  const PDF = { name: 'receipt.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test') };

  const FORM_DATE = new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10);
  const fillForm = async (p, amount) => {
    await p.check('#requestForm [name=useType][value=prpo]');
    await p.uncheck('#requestForm [name=lnVat]');
    await p.selectOption('#requestForm [name=lnItem]', 'cai');
    await p.fill('#requestForm [name=grpPurpose]', 'ทดสอบยอดจอง');
    await p.fill('#requestForm [name=lnDesc]', 'รายการทดสอบ');
    await p.fill('#requestForm [name=lnAmount]', String(amount));
    await p.fill('#requestForm [name=deliveryDate]', FORM_DATE);
    await p.fill('#requestForm [name=payDueDate]', FORM_DATE);
    await p.waitForTimeout(500);
  };
  const submitDisabled = (p) => p.$eval('#requestForm button[type=submit]', (e) => e.disabled);
  const hint = (p) => txt(p, '#requestForm .guard-hint').catch(() => '');

  const biz = await login('biz@example.com');
  const bp = biz.p;
  await biz.go('#/request/new/ca');
  ok((await bp.$eval('#requestForm', (f) => Number(f.dataset.remaining))) === 5000, 'ยอดจอง (รอตรวจ 20,000 + เงินทดรองยังไม่เคลียร์ 5,000) หักจากคงเหลือ → เหลือ 5,000');
  if (process.env.DBG) console.log(await bp.$eval('#requestForm .req-meta .field.req', (e) => e.outerHTML.slice(0, 120) + getComputedStyle(e.firstElementChild, '::after').content));
  ok(await bp.$eval('#requestForm .req-meta .field.req', (e) => /เอกสารประกอบ/.test(e.textContent) && getComputedStyle(e.firstElementChild, '::after').content.includes('*')), 'ช่องเอกสารประกอบมีดอกจันบังคับ');

  // --- ต้องแนบไฟล์
  await fillForm(bp, 4000);
  ok(await submitDisabled(bp), 'ยอดอยู่ในคงเหลือแต่ยังไม่แนบไฟล์ → ปุ่มส่งกดไม่ได้');
  ok(/เอกสารประกอบ/.test(await hint(bp)), 'แถบบอกว่าขาด "เอกสารประกอบ"');
  await bp.setInputFiles('#reqFileInput', PDF); await bp.waitForTimeout(800);
  ok(!(await submitDisabled(bp)), 'แนบไฟล์แล้ว → ปุ่มส่งกดได้');
  await bp.click('#reqFiles [data-att-del]'); await bp.waitForTimeout(500);
  ok(await submitDisabled(bp), 'ลบไฟล์ออก → ปุ่มส่งกดไม่ได้อีก');
  await bp.setInputFiles('#reqFileInput', PDF); await bp.waitForTimeout(800);

  // --- เกินคงเหลือ (ยอดที่จองไว้ยังไม่ถูกเคลียร์)
  await bp.fill('#requestForm [name=lnAmount]', '6000'); await bp.waitForTimeout(600);
  ok(await submitDisabled(bp) && /ยอดไม่เกินวงเงิน/.test(await hint(bp)), 'ขอ 6,000 > คงเหลือ 5,000 (เพราะมียอดจองค้าง) → ส่งไม่ได้');

  // --- ขอพอดีคงเหลือ + มีไฟล์ → ส่งได้ และบันทึกไฟล์ลงฐานข้อมูล
  await bp.fill('#requestForm [name=lnAmount]', '5000'); await bp.waitForTimeout(600);
  if (process.env.DBG) console.log(await hint(bp), await bp.$eval('#requestForm', (f) => f.dataset.remaining + '|' + document.querySelector('#sumTotal').textContent));
  ok(!(await submitDisabled(bp)), 'ขอ 5,000 พอดีคงเหลือ + แนบไฟล์ → ส่งได้');
  const kv = await bp.$$eval('.total-card .kv dt', (dts) => Object.fromEntries(dts.map((d) => [d.textContent.trim(), d.nextElementSibling.textContent.replace(/\s+/g, ' ').trim()])));
  ok(kv['วงเงินงบทั้งหมด'] === '30,000.00' && kv['ตัดงบแล้ว'] === '0.00' && kv['จองไว้ (คำขออื่นที่ยังไม่ตัดงบ)'] === '25,000.00' && kv['งบคงเหลือก่อนขอ'] === '5,000.00' && kv['ยอดที่ขอเบิกครั้งนี้'] === '5,000.00' && kv['ประมาณการคงเหลือหลังตัดงบสำเร็จ'] === '0.00', 'การ์ดสรุปคำขอเบิก: วงเงินทั้งหมด / ตัดแล้ว / จองไว้ / คงเหลือก่อนขอ / ยอดที่ขอ / ประมาณการคงเหลือหลังตัดสำเร็จ ถูกต้อง ' + JSON.stringify(kv));
  await bp.click('#requestForm button[type=submit]'); await bp.waitForTimeout(2000);
  const created = (await sql("select id, data from public.v2_docs where kind = 'request' and id not in ('rq1','rq2')"))[0];
  ok(!!created && created.data.status === 'pending' && created.data.amount === 5000 && (created.data.attachments || []).length === 1, 'ส่งสำเร็จ — ใบใหม่ 5,000 มีไฟล์แนบ 1 ไฟล์ในฐานข้อมูล');

  // --- งบถูกจองเต็มวงเงินแล้ว: ขอใหม่ไม่ได้แม้บาทเดียว
  await biz.go('#/request/new/ca');
  ok((await bp.$eval('#requestForm', (f) => Number(f.dataset.remaining))) === 0, 'จองครบวงเงิน → คงเหลือ 0');
  await fillForm(bp, 1);
  await bp.setInputFiles('#reqFileInput', PDF); await bp.waitForTimeout(800);
  ok(await submitDisabled(bp), 'คงเหลือ 0 → ขอใหม่ 1 บาทก็ส่งไม่ได้');

  // --- เคลียร์เงินทดรองเกินที่จองไว้ + เกินวงเงินงบ → ถูกบล็อก (ไม่ทำให้ใช้เกินงบ)
  await biz.go('#/request/rq2');
  await bp.fill('#clearForm [name=amount]', '5500'); await bp.fill('#clearForm [name=note]', 'ค่าใช้จ่ายเพิ่ม');
  await bp.setInputFiles('#clearForm [name=files]', PDF);
  biz.dialogs.length = 0;
  await bp.click('#clearForm button[type=submit]'); await bp.waitForTimeout(1000);
  ok(biz.dialogs.some((m) => /เกินงบคงเหลือ/.test(m)) && !(await doc('rq2')).data.clearing, 'เคลียร์ 5,500 เกินที่จอง 5,000 ทำให้ยอดรวมเกินวงเงินงบ → ส่งไม่ได้');
  await bp.fill('#clearForm [name=amount]', '4000');
  await bp.setInputFiles('#clearForm [name=files]', PDF);
  await bp.click('#clearForm button[type=submit]'); await bp.waitForTimeout(1500);
  ok((await doc('rq2')).data.clearing && (await doc('rq2')).data.clearing.amount === 4000, 'เคลียร์ 4,000 (ไม่เกินที่จอง) ส่งได้');

  // --- ผู้คุมงบตรวจผ่าน → ตัดงบ 4,000 + ปิดยอด → คืนวงเงิน 1,000 ให้ขอใหม่ได้
  const ctrl = await login('ctrl@example.com');
  // --- สรุปงบในหน้าที่เกี่ยวกับการใช้งบ (ผู้คุมงบเห็นด้วย): รายละเอียดคำขอเบิก · ฟอร์มขอเพิ่มงบ · หน้าโยก/ลดงบ
  const kvOf = (page, sel) => page.$$eval(sel + ' dt', (dts) => Object.fromEntries(dts.map((d) => [d.textContent.trim(), d.nextElementSibling.textContent.replace(/\s+/g, ' ').trim()])));
  await ctrl.go('#/request/rq1');
  const dk = await kvOf(ctrl.p, '.detail-side .card:nth-of-type(2) .kv');
  ok(dk['วงเงินงบทั้งหมด'] === '30,000.00' && dk['ตัดงบแล้ว'] === '0.00' && dk['จองไว้ (รายการอื่นที่ยังไม่ตัดงบ)'] === '10,000.00' && dk['งบคงเหลือก่อนรายการนี้'] === '20,000.00' && dk['ยอดที่ขอเบิก'] === '20,000.00' && dk['ประมาณการคงเหลือหลังตัดงบสำเร็จ'] === '0.00', 'หน้ารายละเอียดคำขอเบิก (ผู้คุมงบ): สรุปงบแยกใบนี้ออกจากยอดจอง ' + JSON.stringify(dk));
  await ctrl.go('#/change/new/ca');
  await ctrl.p.fill('#changeForm [name=chAmount]', '3000'); await ctrl.p.waitForTimeout(400);
  const ck = await kvOf(ctrl.p, '#chSummary .kv');
  ok(ck['วงเงินงบทั้งหมด'] === '30,000.00' && ck['วงเงินงบหลังเพิ่ม'] === '33,000.00' && ck['ขอเพิ่มงบครั้งนี้'] === '3,000.00' && ck['ประมาณการคงเหลือหลังเพิ่มงบ'] === '3,000.00', 'ฟอร์มขอเพิ่มงบ: สรุปงบสด (วงเงินหลังเพิ่ม / ประมาณการคงเหลือ) ' + JSON.stringify(ck));
  await ctrl.go('#/adjust?tab=dec');
  await ctrl.p.selectOption('#cutBudgetForm [name=target]', 'ca|cai'); await ctrl.p.fill('#cutBudgetForm [name=amount]', '1000'); await ctrl.p.waitForTimeout(400);
  const ak = await kvOf(ctrl.p, '#cutSummary .kv');
  const abig = (await ctrl.p.textContent('#cutSummary .total-amount')).trim();
  ok(ak['วงเงินรายการ'] === '30,000.00' && ak['จองไว้ (ยังไม่ตัดงบ)'] === '30,000.00' && abig === '0.00' && ak['จำนวนเงินที่ลดลง'] === '-1,000.00' && ak['คงเหลือหลังลดงบ'] === '-1,000.00', 'หน้าลดงบ: สรุปงบของรายการที่เลือก (ลดเกินคงเหลือแสดงติดลบ) ' + JSON.stringify(ak));
  await ctrl.go('#/request/rq2');
  await ctrl.p.click('#clearReviewForm button[data-act=approve]'); await ctrl.p.waitForTimeout(1800);
  ok((await doc('rq2')).data.status === 'closed', 'ผู้คุมงบตรวจผ่าน → ปิดยอด');
  const biz2 = await login('biz@example.com');
  await biz2.go('#/request/new/ca');
  ok((await biz2.p.$eval('#requestForm', (f) => Number(f.dataset.remaining))) === 1000, 'ปิดยอดแล้วคืนวงเงินที่ไม่ได้ใช้ (ตัดงบ 4,000 · จอง 5,000 + 20,000) → คงเหลือ 1,000');

  ok(biz.errs.length === 0 && ctrl.errs.length === 0 && biz2.errs.length === 0, 'ไม่มี JS error ' + JSON.stringify(biz.errs.concat(ctrl.errs)));
  console.log(fail ? fail + ' FAILED' : 'ALL ' + pass + ' CHECKS PASSED');
  await b.close(); if (fake.close) await fake.close();
  process.exit(fail ? 1 : 0);
})();
