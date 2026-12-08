/*
 * ทดสอบโยกงบ / ลดงบบนหน้าเว็บจริง (โยกข้ามบริษัทไม่ได้ · โยกในบริษัทเดียวกันได้ · ฐานข้อมูลปฏิเสธโยกข้ามบริษัท) (Playwright ↔ fake-supabase ↔ Postgres จริง · เปิดกฎฐานข้อมูล v25)
 *   - ผู้คุมงบอนุมัติ = จ่ายเงินทดรองแล้ว → Business / ธุรการส่งหลักฐานเคลียร์ (ยอดใช้จริง + ไฟล์แนบ บังคับ) ให้ผู้คุมงบตรวจก่อน
 *   - ยังไม่ตัดงบจนกว่าผู้คุมงบตรวจผ่าน · ผู้คุมงบส่งกลับ (ต้องมีเหตุผล) → Business แก้แล้วส่งใหม่
 *   - ผู้คุมงบตรวจผ่าน → ตัดงบตามยอดที่ Business แจ้ง + ปิดยอดพร้อมกัน (คืนส่วนต่างเข้างบ)
 *   - Business ตัดงบ / ปิดยอดเองไม่ได้
 *   PGDATABASE=<db> node web_budgetadjust.js   (ฐานข้อมูลต้องรัน shim.sql + schema_v2_all.sql แล้ว)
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
  const mkBud = (id, co, type) => ({
    id, type: type || 'CAPEX', code: 'CPX-' + id.toUpperCase(), name: 'งบทดสอบ ' + id, company: co, fiscalYear: FY, department: 'ฝ่าย', ownerId: ids.biz, structure: 'items', state: 'active',
    items: [{ id: id + 'i', code: 'C-01', name: 'รายการ', qty: '1', unit: 'งาน', amount: 50000, vat: 0 }], history: [], attachments: [], meeting: {}, createdBy: ids.ctrl, createdAt: now,
    submittedAt: now, setup: true, revisions: [{ no: 0, at: now, by: ids.ctrl, note: '', total: 50000, items: [] }], activatedAt: now, activatedBy: ids.ctrl, cashflow: { [now.slice(0, 7)]: 50000 }
  });
  for (const [id, co, type] of [['ta', 'PBI'], ['tb', 'PBI'], ['tc', 'OTH'], ['td', 'PBI', 'CBS']]) {
    await sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('budget',$1,$2,$3::text,'','','ฝ่าย',$4::jsonb,1,false,$3::uuid)", [id, co, ids.biz, JSON.stringify(mkBud(id, co, type))]);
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
  await ctrl.go('#/adjust');
  await p.selectOption('#moveForm [name=from]', 'ta|tai');
  await p.waitForTimeout(300);
  ok(await p.$eval('#moveForm [name=to] optgroup[data-company="OTH"]', (g) => g.disabled), 'โยกงบ: เลือกต้นทางบริษัท PBI → งบบริษัท OTH ในช่อง "ไปยัง" เลือกไม่ได้ (disabled)');
  ok(!(await p.$eval('#moveForm [name=to] optgroup[data-company="PBI"][data-type="CAPEX"]', (g) => g.disabled)), 'โยกงบ: งบบริษัทเดียวกัน + ประเภทเดียวกัน (PBI / CAPEX) เลือกเป็นปลายทางได้');
  ok(await p.$eval('#moveForm [name=to] optgroup[data-type="CBS"]', (g) => g.disabled), 'โยกงบ: ต้นทาง CAPEX → งบ OPEX (คนละประเภท แม้บริษัทเดียวกัน) เลือกไม่ได้ (disabled)');
  ok(/ภายในบริษัทเดียวกัน/.test(await p.textContent('.page-sub')), 'หน้าปรับปรุงงบบอกว่าโยกข้ามบริษัทไม่ได้');

  // โยกภายในบริษัทเดียวกัน ได้ ฐานข้อมูลบันทึก
  await p.selectOption('#moveForm [name=to]', 'tb|tbi');
  await p.fill('#moveForm [name=amount]', '10000'); await p.fill('#moveForm [name=reason]', 'ย้ายแผน');
  await p.click('#moveForm button[type=submit]'); await p.waitForTimeout(1800);
  ok((await total('ta')) === 40000 && (await total('tb')) === 60000, 'โยก 10,000 จาก ta ไป tb (PBI ทั้งคู่) → 40,000 / 60,000 ในฐานข้อมูล');

  // บังคับเลือกปลายทางข้ามบริษัท (ข้ามตัวกรองในหน้า) → หน้าเว็บปฏิเสธ
  await ctrl.go('#/adjust');
  await p.selectOption('#moveForm [name=from]', 'ta|tai');
  await p.evaluate(() => { const g = document.querySelector('#moveForm [name=to] optgroup[data-company="OTH"]'); g.disabled = false; document.querySelector('#moveForm [name=to]').value = 'tc|tci'; });
  await p.fill('#moveForm [name=amount]', '5000'); await p.fill('#moveForm [name=reason]', 'ลองข้ามบริษัท');
  await p.click('#moveForm button[type=submit]'); await p.waitForTimeout(1200);
  ok(/โยกงบข้ามบริษัทไม่ได้/.test(await txt(p, '#formError')) && (await total('ta')) === 40000 && (await total('tc')) === 50000, 'บังคับเลือกปลายทางข้ามบริษัท → หน้าเว็บปฏิเสธ ยอดไม่เปลี่ยน');

  // บังคับเลือกปลายทางข้ามประเภท (CAPEX → OPEX) → หน้าเว็บปฏิเสธ
  await ctrl.go('#/adjust');
  await p.selectOption('#moveForm [name=from]', 'ta|tai');
  await p.evaluate(() => { const g = document.querySelector('#moveForm [name=to] optgroup[data-type="CBS"]'); g.disabled = false; document.querySelector('#moveForm [name=to]').value = 'td|tdi'; });
  await p.fill('#moveForm [name=amount]', '5000'); await p.fill('#moveForm [name=reason]', 'ลองข้ามประเภท');
  await p.click('#moveForm button[type=submit]'); await p.waitForTimeout(1200);
  ok(/โยกงบข้ามประเภทไม่ได้/.test(await txt(p, '#formError')) && (await total('ta')) === 40000 && (await total('td')) === 50000, 'บังคับเลือกปลายทางข้ามประเภท → หน้าเว็บปฏิเสธ ยอดไม่เปลี่ยน');

  // ลดงบ (DEC) ในบริษัทใดก็ได้ที่มีสิทธิ์ ทำได้
  await ctrl.go('#/adjust');
  await p.selectOption('#cutBudgetForm [name=target]', 'tc|tci');
  await p.fill('#cutBudgetForm [name=amount]', '5000'); await p.fill('#cutBudgetForm [name=reason]', 'โครงการเลื่อน');
  await p.click('#cutBudgetForm button[type=submit]'); await p.waitForTimeout(1800);
  ok((await total('tc')) === 45000, 'ลดงบ tc (OTH) 5,000 → 45,000 ทำได้');

  ok(ctrl.errs.length === 0, 'ไม่มี JS error ' + JSON.stringify(ctrl.errs));
  console.log(fail ? fail + ' FAILED' : 'WEB BUDGETADJUST OK (' + pass + ')');
  await b.close(); if (fake.close) await fake.close();
  process.exit(fail ? 1 : 0);
})();
