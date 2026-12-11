/*
 * ทดสอบผู้คุมงบบันทึก "เพิ่มงบ" แทนหน่วยงานบนหน้าเว็บจริง (หน่วยงานแจ้งผลที่อนุมัติแล้วมาทางผู้คุมงบ): ปุ่มขึ้นที่หน้างบ · บันทึกร่าง → แนบหลักฐาน → ส่ง → ยืนยัน → วงเงินงบเพิ่ม (Playwright ↔ fake-supabase ↔ Postgres จริง · เปิดกฎฐานข้อมูล v25)
 *   - ผู้คุมงบอนุมัติ = จ่ายเงินทดรองแล้ว → Business / ธุรการส่งหลักฐานเคลียร์ (ยอดใช้จริง + ไฟล์แนบ บังคับ) ให้ผู้คุมงบตรวจก่อน
 *   - ยังไม่ตัดงบจนกว่าผู้คุมงบตรวจผ่าน · ผู้คุมงบส่งกลับ (ต้องมีเหตุผล) → Business แก้แล้วส่งใหม่
 *   - ผู้คุมงบตรวจผ่าน → ตัดงบตามยอดที่ Business แจ้ง + ปิดยอดพร้อมกัน (คืนส่วนต่างเข้างบ)
 *   - Business ตัดงบ / ปิดยอดเองไม่ได้
 *   PGDATABASE=<db> node web_changectrl.js   (ฐานข้อมูลต้องรัน shim.sql + schema_v2_all.sql แล้ว)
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

  const ctrl = await login('ctrl@example.com');
  const p = ctrl.p;
  await ctrl.go('#/budget/ta');
  ok(!/เพิ่มงบ \(หน่วยงานแจ้งผ่านผู้คุมงบ\)/.test(await p.textContent('#app')) && !(await p.$('a[href="#/change/new/ta"]')) && !!(await p.$('a[href="#/adjust?budget=ta"]')), 'ผู้คุมงบไม่มีปุ่ม "เพิ่มงบ (หน่วยงานแจ้งผ่านผู้คุมงบ)" ที่หน้างบแล้ว (เพิ่มงบที่ปุ่ม "ปรับปรุงงบ" แท็บเพิ่มงบ)');
  ok(!(await p.$('a[href="#/request/new/ta"]')), 'ผู้คุมงบไม่ได้ปุ่มขอเบิกใช้งบ (ยังเป็นของ Business)');

  // บันทึกร่าง
  await ctrl.go('#/change/new/ta');
  ok(!!(await p.$('#changeForm')), 'ผู้คุมงบเปิดฟอร์มเพิ่มงบได้');
  // v40: แถบ Step บนหัวฟอร์ม — ให้เห็นว่าต้องแนบเอกสารในขั้นที่ 2
  const stepLabels = async () => p.$$eval('.stepper-card .stepper li em', (ems) => ems.map((e) => e.textContent.trim()));
  const stepCur = async () => p.$eval('.stepper-card .stepper li.current em', (e) => e.textContent.trim());
  const sl = await stepLabels();
  ok(sl.length === 4 && /กรอกคำขอ/.test(sl[0]) && /แนบ/.test(sl[1]) && /ผู้คุมงบตรวจสอบ/.test(sl[2]) && /เพิ่มงบแล้ว/.test(sl[3]) && /กรอกคำขอ/.test(await stepCur()), 'หน้าฟอร์มคำขอเพิ่มงบมีแถบ Step 4 ขั้น (ขั้นที่ 1 = กรอกคำขอ) ' + sl.join('|'));
  ok(/แนบไฟล์มติที่ประชุม|แนบไฟล์เอกสารอนุมัติ|แนบมติที่ประชุม|แนบเอกสารอนุมัติ/.test(await txt(p, '.stepper-card')) && /อย่างน้อย 1 ไฟล์/.test(await txt(p, '.stepper-card')), 'แถบ Step บอกว่าขั้นถัดไปต้องแนบเอกสารอย่างน้อย 1 ไฟล์');
  await p.fill('#changeForm [name=reason]', 'หน่วยงานแจ้งผลอนุมัติเพิ่มงบแล้ว');
  await p.fill('#changeForm [name=chAmount]', '5000');
  await p.click('#changeForm button[type=submit]'); await p.waitForTimeout(1800);
  const ch = (await sql("select id, data from public.v2_docs where kind = 'change'"))[0];
  ok(!!ch && ch.data.state === 'draft' && ch.data.filedBy === ids.ctrl && ch.data.createdBy === ids.biz, 'ร่างคำขอเพิ่มงบเก็บเป็นของเจ้าของงบ + บันทึกว่าผู้คุมงบบันทึกแทน (filedBy)');
  ok(/บันทึกแทนหน่วยงาน/.test(await p.textContent('#app')), 'หน้าคำขอบอกว่าผู้คุมงบบันทึกแทนหน่วยงาน');

  ok(/แนบ/.test(await stepCur()) && /อย่างน้อย 1 ไฟล์/.test(await txt(p, '.stepper-card')), 'หน้ารายละเอียดร่าง: Step ปัจจุบัน = แนบเอกสาร + บอกว่าต้องแนบ');
  // ยังไม่แนบไฟล์ → ปุ่มส่งถูกล็อก (บอกว่ายังขาดไฟล์) และไม่ส่ง
  await p.fill('#submitChange [name=meetingNo]', 'มติที่ 9/2026');
  ok(await p.$eval('#submitChange button[type=submit]', (e) => e.disabled && /ไฟล์/.test(e.title)), 'ยังไม่แนบไฟล์ → ปุ่ม "ส่งให้ผู้คุมงบตรวจสอบ" ถูกล็อก');
  await p.evaluate(() => document.querySelector('#submitChange').dispatchEvent(new Event('submit', { cancelable: true }))); await p.waitForTimeout(600);
  ok((await sql("select data->>'state' s from public.v2_docs where kind='change'"))[0].s === 'draft', 'บังคับส่งโดยไม่แนบไฟล์ → ยังเป็นร่าง (ไม่ส่ง)');
  // แนบหลักฐานการอนุมัติ + ส่ง
  await p.setInputFiles('#changeFiles', PDF); await p.waitForTimeout(1800);
  ok((await p.inputValue('#submitChange [name=meetingNo]')) === 'มติที่ 9/2026', 'แนบไฟล์แล้ว เลขที่มติที่กรอกยังอยู่');
  await p.click('#submitChange button[type=submit]'); await p.waitForTimeout(1800);
  ok((await sql("select data->>'state' s from public.v2_docs where kind='change'"))[0].s === 'review', 'ส่งคำขอเพิ่มงบให้ตรวจ (draft → review)');
  ok(/ผู้คุมงบตรวจสอบ/.test(await stepCur()), 'หลังส่ง: Step ปัจจุบัน = ผู้คุมงบตรวจสอบ');

  // ผู้คุมงบยืนยัน → วงเงินงบเพิ่ม (ฐานข้อมูลยอมเพราะมีคำขอเพิ่มงบที่ยืนยันในชุดเดียวกัน)
  await p.click('#verifyChange [data-verify=approved]'); await p.waitForTimeout(2000);
  ok((await sql("select data->>'state' s from public.v2_docs where kind='change'"))[0].s === 'approved' && (await total('ta')) === 55000, 'ผู้คุมงบยืนยัน → คำขอเป็น "เพิ่มงบแล้ว" และวงเงินงบ ta เพิ่ม 50,000 → 55,000');

  ok(/เพิ่มงบแล้ว/.test(await stepCur()), 'หลังยืนยัน: Step ปัจจุบัน = เพิ่มงบแล้ว');
  ok(ctrl.errs.length === 0, 'ไม่มี JS error ' + JSON.stringify(ctrl.errs));
  console.log(fail ? fail + ' FAILED' : 'WEB CHANGECTRL OK (' + pass + ')');
  await b.close(); if (fake.close) await fake.close();
  process.exit(fail ? 1 : 0);
})();
