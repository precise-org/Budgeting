/*
 * ทดสอบ "ปิดงบ" บนหน้าเว็บจริง: งบหมดไม่ปิดเอง · ผู้คุมงบเท่านั้นที่กดปิดงบ / เปิดงบอีกครั้ง
 *   - Business ไม่เห็นปุ่มปิดงบ · ผู้คุมงบเห็นและกดปิดได้ (ยืนยัน + หมายเหตุ) → ป้ายปิดงบ / ตัวกรอง / ซ่อนปุ่มขอเบิก-ปรับปรุงงบ
 *   - งบที่ปิดแล้ว Business เปิดฟอร์มขอเบิกไม่ได้ · มีคำขอรอตรวจ → ปิดงบไม่ได้ · เปิดงบอีกครั้งแล้วกลับมาใช้ได้
 *   PGDATABASE=<db> node web_closebudget.js   (ฐานข้อมูลต้องรัน shim.sql + schema_v2_all.sql แล้ว)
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
  await sql(`insert into public.v2_master (key, items) values ('companies', '[{"code":"PBI","name":"บริษัทสมมติ"},{"code":"OTH","name":"บริษัทอื่น"}]'), ('departments', '[{"code":"ฝ่าย","name":"ฝ่ายทดสอบ"}]')`);
  const ids = {};
  const mk = async (k, email, name, role) => {
    const u = await fake.admin('user', { email, password: 'Passw0rd1' });
    await sql("insert into public.v2_profiles (id, email, name, role, company, companies, password_set_at) values ($1,$2,$3,$4,'PBI','{PBI}',now())", [u.id, email, name, role]);
    ids[k] = u.id;
  };
  await mk('biz', 'biz@example.com', 'บิส', 'business');
  await mk('ctrl', 'ctrl@example.com', 'คุมงบ', 'controller');
  await sql("update public.v2_profiles set companies = '{PBI,OTH}' where id = $1::uuid", [ids.ctrl]);
  await sql("update public.v2_profiles set departments = $1, department = $2 where id = $3::uuid", [['ฝ่าย'], 'ฝ่าย', ids.biz]);

  const now = new Date().toISOString();
  const FY = new Date().getFullYear();
  const mkBud = (id, co) => ({
    id, type: 'CAPEX', code: 'CPX-' + id.toUpperCase(), name: 'งบทดสอบ ' + id, company: co, fiscalYear: FY, department: 'ฝ่าย', ownerId: ids.biz, structure: 'items', state: 'active',
    items: [{ id: id + 'i', code: 'C-01', name: 'รายการ', qty: '1', unit: 'งาน', amount: 50000, vat: 0 }], history: [], attachments: [], meeting: {}, createdBy: ids.ctrl, createdAt: now,
    submittedAt: now, setup: true, revisions: [{ no: 0, at: now, by: ids.ctrl, note: '', total: 50000, items: [] }], activatedAt: now, activatedBy: ids.ctrl, cashflow: { [now.slice(0, 7)]: 50000 }
  });
  for (const [id, co] of [['ta', 'PBI'], ['tb', 'PBI'], ['tc', 'OTH']]) {
    await sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('budget',$1,$2,$3::text,'','','ฝ่าย',$4::jsonb,1,false,$3::uuid)", [id, co, ids.biz, JSON.stringify(mkBud(id, co))]);
  }
  const total = async (id) => { const d = (await sql("select data from public.v2_docs where kind='budget' and id=$1", [id]))[0].data; return d.items.reduce((s, i) => s + Number(i.amount) + Number(i.vat || 0), 0); };
  const txt = (p, sel) => p.textContent(sel).then((t) => (t || '').replace(/\s+/g, ' ').trim());

  const b = await chromium.launch();
  const login = async (email) => {
    const ctx = await b.newContext({ viewport: { width: 1400, height: 900 } });
    await ctx.addInitScript((cfg) => { window.PROCUREMENT_CONFIG = cfg; }, { supabaseUrl: fake.url, supabaseAnonKey: fake.anonKey });
    const p = await ctx.newPage(); p.setDefaultTimeout(6000);
    const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    const dialogs = [];
    p.on('dialog', (d) => { dialogs.push(d.type() + ':' + d.message()); (d.type() === 'prompt' ? d.accept('จบโครงการแล้ว') : d.accept()).catch(() => {}); });
    await p.goto(PAGE);
    await p.fill('[name=email]', email); await p.fill('[name=password]', 'Passw0rd1');
    await p.click('#authForm button[type=submit]');
    await p.waitForSelector('#userBtn', { state: 'visible' }); await p.waitForTimeout(1200);
    const go = async (h) => { await p.evaluate((x) => { location.hash = x; }, h); await p.waitForTimeout(900); };
    return { ctx, p, errs, dialogs, go };
  };
  const bud = async (id) => (await sql("select data from public.v2_docs where kind='budget' and id=$1", [id]))[0].data;

  // ---- Business: ไม่เห็นปุ่มปิดงบ
  const biz = await login('biz@example.com');
  await biz.go('#/budget/ta');
  ok(!(await biz.p.$('#closeBudget')) && !!(await biz.p.$('a[href="#/request/new/ta"]')), 'Business ไม่เห็นปุ่มปิดงบ (ยังขอเบิกได้ปกติ)');

  // ---- ผู้คุมงบ: ปิดงบ
  const ctrl = await login('ctrl@example.com');
  const p = ctrl.p;
  await ctrl.go('#/budget/ta');
  ok(!!(await p.$('#closeBudget')) && !(await p.$('#reopenBudget')) && !(await p.$('#closedNote')), 'ผู้คุมงบเห็นปุ่ม "ปิดงบ" (ยังไม่ปิด)');
  await p.click('#closeBudget'); await p.waitForTimeout(1800);
  const d1 = await bud('ta');
  ok(!!d1.closedAt && d1.closedBy === ids.ctrl && d1.closeNote === 'จบโครงการแล้ว' && d1.state === 'closed', 'ปิดงบ: สถานะงบเป็น "ปิดงบ" (closed) + บันทึก closedAt / closedBy / หมายเหตุ');
  ok(ctrl.dialogs.some((x) => /^confirm:ปิดงบ CPX-TA/.test(x) && /คงเหลือ/.test(x)) && ctrl.dialogs.some((x) => x.startsWith('prompt:')), 'มีกล่องยืนยันบอกยอดคงเหลือ + ช่องหมายเหตุ');
  ok(/ปิดงบแล้ว/.test(await txt(p, '#closedNote')) && /จบโครงการแล้ว/.test(await txt(p, '#closedNote')), 'หน้างบแสดงแถบ "ปิดงบแล้ว" พร้อมหมายเหตุ');
  ok(!!(await p.$('#reopenBudget')) && !(await p.$('#closeBudget')) && !(await p.$('a[href="#/adjust?budget=ta"]')), 'งบที่ปิดแล้ว: มีปุ่มเปิดงบอีกครั้ง · ไม่มีปุ่มปิดงบ / ปรับปรุงงบ');
  ok(/ปิดงบ/.test(await txt(p, '.page-head .eyebrow')), 'ป้ายสถานะเป็น "ปิดงบ"');
  ok(/ประวัติการเบิกใช้งบ/.test(await txt(p, '#app')), 'งบที่ปิดแล้วยังแสดงประวัติการเบิกใช้งบ / ยอดใช้');

  // ---- รายการงบ: ป้าย + ตัวกรอง
  await ctrl.go('#/budgets');
  const row = async (id) => p.$eval('tr[data-code="CPX-' + id.toUpperCase() + '"]', (r) => ({ state: r.dataset.state, label: r.dataset.statelabel, txt: r.textContent, hasAdj: !!r.querySelector('a[href^="#/adjust"]') }));
  const ra = await row('ta'), rb = await row('tb');
  ok(ra.state === 'closed' && ra.label === 'ปิดงบ' && /ปิดงบ/.test(ra.txt) && !ra.hasAdj && rb.state === 'active' && rb.hasAdj, 'รายการงบ: งบที่ปิดมีป้าย "ปิดงบ" ไม่มีปุ่มปรับปรุงงบ · งบอื่นปกติ');
  const rta = await p.$eval('tr[data-code="CPX-TA"]', (r) => ({ total: r.dataset.total, remaining: r.dataset.remaining }));
  ok(Number(rta.total) === 50000 && Number(rta.remaining) === 50000, 'งบที่ปิดแล้วยังแสดงวงเงิน / คงเหลือในรายการงบ ' + JSON.stringify(rta));
  await p.selectOption('#fState', 'closed'); await p.waitForTimeout(500);
  const vis = await p.$$eval('#budgetBody tr:not([hidden])', (rs) => rs.map((r) => r.dataset.code));
  ok(vis.length === 1 && vis[0] === 'CPX-TA', 'ตัวกรอง "สถานะ: ปิดงบ" แสดงเฉพาะงบที่ปิด ' + JSON.stringify(vis));
  await p.selectOption('#fState', 'active'); await p.waitForTimeout(500);
  const vis2 = await p.$$eval('#budgetBody tr:not([hidden])', (rs) => rs.map((r) => r.dataset.code));
  ok(!vis2.includes('CPX-TA') && vis2.includes('CPX-TB'), 'ตัวกรอง "เปิดใช้งบ" ไม่รวมงบที่ปิดแล้ว');

  // ---- Business: งบที่ปิดแล้วขอเบิก / ขอเพิ่มงบไม่ได้
  const biz2 = await login('biz@example.com');
  await biz2.go('#/budget/ta');
  ok(!(await biz2.p.$('a[href="#/request/new/ta"]')) && !(await biz2.p.$('a[href="#/change/new/ta"]')) && !(await biz2.p.$('#closeBudget')) && !(await biz2.p.$('#reopenBudget')), 'Business: งบที่ปิดแล้วไม่มีปุ่มขอเบิก / ขอเพิ่มงบ และไม่มีปุ่มปิด-เปิดงบ');
  await biz2.go('#/request/new/ta');
  ok(/ปิดงบแล้ว/.test(await txt(biz2.p, '#app')) && !(await biz2.p.$('form')), 'เปิดฟอร์มขอเบิกของงบที่ปิดแล้วตรง ๆ ไม่ได้');

  // ---- ผู้คุมงบ: เปิดงบอีกครั้ง
  await ctrl.go('#/budget/ta');
  await p.click('#reopenBudget'); await p.waitForTimeout(1800);
  const d2 = await bud('ta');
  ok(d2.state === 'active' && !d2.closedAt && !d2.closedBy && !d2.closeNote && !(await p.$('#closedNote')) && !!(await p.$('#closeBudget')), 'เปิดงบอีกครั้ง: ล้างข้อมูลปิดงบ · กลับมามีปุ่มปิดงบ');
  ok(d2.history.some((h) => h.action === 'ปิดงบ') && d2.history.some((h) => h.action === 'เปิดงบอีกครั้ง'), 'ประวัติงบบันทึก "ปิดงบ" และ "เปิดงบอีกครั้ง"');
  const biz3 = await login('biz@example.com');
  await biz3.go('#/budget/ta');
  ok(!!(await biz3.p.$('a[href="#/request/new/ta"]')), 'หลังเปิดงบอีกครั้ง Business ขอเบิกได้อีก');

  // ---- มีคำขอรอตรวจ → ปิดงบไม่ได้
  const rq = { id: 'rq1', no: 'REQ-rq1', docNo: '', budgetId: 'tb', type: 'CAPEX', itemId: 'tbi', useType: 'direct', requesterId: ids.biz, createdAt: now, status: 'pending', cutRule: 1, purpose: 'ทดสอบ', payee: 'ผู้รับเงิน',
    lines: [{ itemId: 'tbi', description: 'รายการ', amountBeforeVat: 1000, vat: 0, amount: 1000, supplier: 'ผู้รับเงิน' }], amountBeforeVat: 1000, vat: 0, amount: 1000,
    paymentPlan: { mode: 'single', installments: [] }, paymentTerms: 'จ่ายครั้งเดียว', payments: [], cuts: [], attachments: [], history: [], events: [], steps: [{ key: 'ctl', label: 'ผู้คุมงบตรวจสอบ', role: 'controller', status: 'waiting' }] };
  await sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('request','rq1','PBI',$1::text,$1::text,'tb','ฝ่าย',$2::jsonb,1,false,$1::uuid)", [ids.biz, JSON.stringify(rq)]);
  const ctrl2 = await login('ctrl@example.com');
  await ctrl2.go('#/budget/tb');
  await ctrl2.p.click('#closeBudget'); await ctrl2.p.waitForTimeout(1200);
  ok(ctrl2.dialogs.some((x) => /^alert:ปิดงบไม่ได้/.test(x)) && !(await bud('tb')).closedAt, 'มีคำขอรอตรวจอยู่ → ปิดงบไม่ได้ (แจ้งเตือน ไม่บันทึก)');

  const allErrs = [].concat(ctrl.errs, biz.errs, biz2.errs, biz3.errs, ctrl2.errs);
  ok(allErrs.length === 0, 'ไม่มี JS error ' + JSON.stringify(allErrs));
  console.log(fail ? fail + ' FAILED' : 'WEB CLOSEBUDGET OK (' + pass + ')');
  await b.close(); if (fake.close) await fake.close();
  process.exit(fail ? 1 : 0);
})();
