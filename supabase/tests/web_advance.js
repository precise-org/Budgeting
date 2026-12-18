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
    id: 'ca', type: 'CAPEX', code: 'CPX-ADV', name: 'งบทดสอบ Advance', company: 'PBI', fiscalYear: FY, department: 'ฝ่าย', ownerId: ids.biz, structure: 'items', state: 'active',
    items: [{ id: 'cai', code: 'C-01', name: 'รายการ', qty: '1', unit: 'งาน', amount: 100000, vat: 0 }], history: [], attachments: [], meeting: {}, createdBy: ids.ctrl, createdAt: now,
    submittedAt: now, setup: true, revisions: [{ no: 0, at: now, by: ids.ctrl, note: '', total: 100000, items: [] }], activatedAt: now, activatedBy: ids.ctrl,
    cashflow: { [now.slice(0, 7)]: 100000 }
  };
  await sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('budget','ca','PBI',$1::text,'','','ฝ่าย',$2::jsonb,1,false,$1::uuid)", [ids.biz, JSON.stringify(bud)]);
  const req = (id) => ({ id, no: 'REQ-' + id, docNo: 'CAPEX-ADV-' + id, budgetId: 'ca', type: 'CAPEX', itemId: 'cai', useType: 'advance', requesterId: ids.biz, createdAt: now, status: 'approved', cutRule: 2, purpose: 'ทดสอบ', payee: 'ผู้รับเงิน',
    lines: [{ itemId: 'cai', description: 'รายการ', amountBeforeVat: 5000, vat: 0, amount: 5000, supplier: 'ผู้รับเงิน' }], amountBeforeVat: 5000, vat: 0, amount: 5000,
    paymentPlan: { mode: 'single', installments: [] }, paymentTerms: 'จ่ายครั้งเดียว', payments: [], cuts: [], attachments: [], history: [], approvedAt: now,
    advance: { date: now.slice(0, 10), amount: 5000, by: ids.ctrl, at: now, auto: true },
    events: [], steps: [{ key: 'ctl', label: 'ผู้คุมงบตรวจสอบ', role: 'controller', status: 'waiting' }] });
  for (const id of ['rq1', 'rq2']) {
    await sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('request',$1,'PBI',$2::text,$2::text,'ca','ฝ่าย',$3::jsonb,1,false,$2::uuid)", [id, ids.biz, JSON.stringify(req(id))]);
  }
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

  // ================= Business: ส่งหลักฐานเคลียร์
  const biz = await login('biz@example.com');
  {
    const { p, go, dialogs } = biz;
    await go('#/request/rq1');
    if (process.env.DBG) console.log(biz.errs, await p.evaluate(() => location.hash), (await txt(p, '#app')).slice(0, 300));
    ok(!!(await p.$('#clearForm')), 'biz: ใบเงินทดรองที่อนุมัติแล้วมีฟอร์มส่งหลักฐานเคลียร์');
    ok(!(await p.$('#cutForm')) && !(await p.$('#clearReviewForm')), 'biz: ไม่มีฟอร์มตัดงบเอง / ปุ่มตรวจของผู้คุมงบ');
    // ไม่แนบไฟล์ → ส่งไม่ได้
    await p.fill('#clearForm [name=amount]', '4500');
    ok(/\*/.test(await p.evaluate(() => getComputedStyle(document.querySelector('#clearForm [name=files]').closest('.field').querySelector('span'), '::after').content)), 'biz: ช่องแนบหลักฐานเคลียร์มีดาวแดง (*)');
    ok(await p.$eval('#clearForm button[type=submit]', (b) => b.disabled) && /หลักฐาน/.test(await txt(p, '#clearForm .guard-hint')), 'biz: ไม่แนบหลักฐาน → ปุ่มส่งกดไม่ได้ + บอกว่าขาดหลักฐาน');
    await p.evaluate(() => { const b = document.querySelector('#clearForm button[type=submit]'); b.disabled = false; b.form.requestSubmit(b); }); // ข้ามปุ่มที่ล็อก → ต้องถูกกันที่ตอน submit อีกชั้น
    await p.waitForTimeout(800);
    ok(dialogs.some((m) => /แนบหลักฐาน/.test(m)), 'biz: ไม่แนบหลักฐาน → เตือนและส่งไม่ได้');
    ok(!(await doc('rq1')).data.clearing, 'biz: ไม่แนบหลักฐาน → ไม่มีข้อมูลเคลียร์ในฐานข้อมูล');
    // เกินยอดที่ขอโดยไม่ใส่หมายเหตุ
    await p.fill('#clearForm [name=amount]', '6000');
    await p.setInputFiles('#clearForm [name=files]', PDF);
    ok(await p.$eval('#clearForm button[type=submit]', (b) => b.disabled), 'biz: ยอดเกินที่ขอ ไม่ใส่หมายเหตุ → ปุ่มส่งกดไม่ได้');
    await p.evaluate(() => { const b = document.querySelector('#clearForm button[type=submit]'); b.disabled = false; b.form.requestSubmit(b); });
    await p.waitForTimeout(800);
    ok(dialogs.some((m) => /เกินที่ขอ/.test(m)) && !(await doc('rq1')).data.clearing, 'biz: ยอดเกินที่ขอ ไม่ใส่หมายเหตุ → ส่งไม่ได้');
    // ส่งถูกต้อง
    await p.fill('#clearForm [name=amount]', '4500');
    await p.fill('#clearForm [name=ref]', 'RC-001');
    await p.setInputFiles('#clearForm [name=files]', PDF);
    await p.click('#clearForm button[type=submit]'); await p.waitForTimeout(1500);
    const d1 = (await doc('rq1')).data;
    ok(d1.clearing && d1.clearing.status === 'pending' && d1.clearing.amount === 4500 && d1.clearing.attachments.length === 1, 'biz: ส่งหลักฐานเคลียร์ → สถานะรอผู้คุมงบตรวจ มีไฟล์แนบ');
    ok(d1.status === 'approved' && (d1.cuts || []).length === 0, 'ยังไม่ตัดงบ / ยังไม่ปิดยอดจนกว่าผู้คุมงบตรวจ');
    ok(/รอผู้คุมงบตรวจ/.test(await txt(p, '#app')) && !(await p.$('#clearForm')), 'biz: เห็นสถานะรอผู้คุมงบตรวจ ไม่มีฟอร์มซ้ำ');
    await go('#/tasks?tab=waiting');
    ok(/CAPEX-ADV-rq1/.test(await txt(p, '#app')), 'biz: แท็บรอผู้คุมงบมีหลักฐานเคลียร์ที่ส่งแล้ว');
  }

  // ================= ผู้คุมงบ: ส่งกลับ แล้วตรวจผ่าน
  const ctl = await login('ctrl@example.com');
  {
    const { p, go, dialogs } = ctl;
    await go('#/tasks?tab=clearreview');
    ok(/CAPEX-ADV-rq1/.test(await txt(p, '#app')) && !/CAPEX-ADV-rq2/.test(await txt(p, '#app')), 'ผู้คุมงบ: แท็บรอตรวจหลักฐานเคลียร์ มีเฉพาะใบที่ Business ส่งแล้ว');
    await go('#/request/rq1');
    ok(!!(await p.$('#clearReviewForm')) && /4,500/.test(await txt(p, '#app')) && !!(await p.$('#clearReviewForm [name=amount]') === null), 'ผู้คุมงบ: เห็นหลักฐาน + ยอดที่แจ้ง แก้ยอดเองไม่ได้');
    await p.click('#clearReviewForm button[data-act=return]'); await p.waitForTimeout(800);
    ok(dialogs.some((m) => /เหตุผล/.test(m)) && (await doc('rq1')).data.clearing.status === 'pending', 'ผู้คุมงบ: ส่งกลับโดยไม่ใส่เหตุผลไม่ได้');
    await p.fill('#clearReviewForm [name=reason]', 'ใบเสร็จไม่ครบ');
    await p.click('#clearReviewForm button[data-act=return]'); await p.waitForTimeout(1500);
    const d2 = (await doc('rq1')).data;
    ok(d2.clearing.status === 'returned' && d2.clearing.returnReason === 'ใบเสร็จไม่ครบ' && (d2.cuts || []).length === 0, 'ผู้คุมงบ: ส่งกลับพร้อมเหตุผล ยังไม่ตัดงบ');
  }

  // ================= Business: แก้แล้วส่งใหม่
  {
    const { p, go } = await login('biz@example.com'); // เข้าใหม่ให้เห็นข้อมูลล่าสุดที่ผู้คุมงบเพิ่งบันทึก
    await go('#/request/rq1');
    ok(/ใบเสร็จไม่ครบ/.test(await txt(p, '#app')) && !!(await p.$('#clearForm')), 'biz: เห็นเหตุผลที่ส่งกลับ + ฟอร์มส่งใหม่');
    ok((await p.inputValue('#clearForm [name=ref]')) === 'RC-001', 'biz: ฟอร์มส่งใหม่เติมข้อมูลเดิมให้');
    await go('#/tasks?tab=clear');
    ok(/CAPEX-ADV-rq1/.test(await txt(p, '#app')), 'biz: แท็บรอเคลียร์มีใบที่ถูกส่งกลับ');
    await go('#/request/rq1');
    await p.fill('#clearForm [name=amount]', '4600');
    await p.click('#clearForm button[type=submit]'); await p.waitForTimeout(1500);
    const d3 = (await doc('rq1')).data;
    ok(d3.clearing.status === 'pending' && d3.clearing.amount === 4600 && d3.clearing.attachments.length === 1, 'biz: ส่งใหม่ (ใช้ไฟล์เดิม) ยอดใหม่ → รอผู้คุมงบตรวจอีกครั้ง');
  }
  {
    const c2 = await login('ctrl@example.com');
    const { p, go, dialogs } = c2;
    await go('#/request/rq1');
    await p.click('#clearReviewForm button[data-act=approve]'); await p.waitForTimeout(1800);
    const d4 = (await doc('rq1')).data;
    ok(d4.status === 'closed' && (d4.cuts || []).length === 1 && d4.cuts[0].kind === 'clear' && d4.cuts[0].amount === 4600, 'ผู้คุมงบ: ตรวจผ่าน → ตัดงบตามยอดที่ Business แจ้ง (4,600) + ปิดยอด');
    ok(d4.closed && d4.closed.actual === 4600 && d4.closed.returned === 400 && d4.clearing.status === 'approved', 'ปิดยอด: คืนส่วนต่าง 400 เข้างบ · บันทึกว่าตรวจผ่านแล้ว');
    ok(dialogs.some((m) => /ตัดงบ 4,600/.test(m)), 'ผู้คุมงบ: ยืนยันก่อนตัดงบ');
    await go('#/tasks?tab=clearreview');
    ok(!/CAPEX-ADV-rq1/.test(await txt(p, '#app')), 'ผู้คุมงบ: ใบที่ปิดแล้วหายจากคิวตรวจ');
  }
  ok(biz.errs.length === 0 && ctl.errs.length === 0, 'ไม่มี JS error: ' + biz.errs.concat(ctl.errs).join(' | '));

  await b.close(); await fake.close();
  console.log(fail ? 'FAILED ' + fail + ' (passed ' + pass + ')' : 'WEB ADVANCE OK (' + pass + ')');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
