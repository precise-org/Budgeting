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
  ok(/ภายในบริษัทเดียวกัน/.test(await p.textContent('#app')), 'หน้าปรับปรุงงบบอกว่าโยกข้ามบริษัทไม่ได้');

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
  await ctrl.go('#/adjust?tab=dec');
  await p.selectOption('#cutBudgetForm [name=target]', 'tc|tci');
  await p.fill('#cutBudgetForm [name=amount]', '5000'); await p.fill('#cutBudgetForm [name=reason]', 'โครงการเลื่อน');
  await p.click('#cutBudgetForm button[type=submit]'); await p.waitForTimeout(1800);
  ok((await total('tc')) === 45000, 'ลดงบ tc (OTH) 5,000 → 45,000 ทำได้');

  // หน้าปรับปรุงงบของงบ ta: 3 แท็บ · ประวัติการโยกงบแสดงรายการที่โยกออก พร้อมคงเหลือหลังรายการ
  await ctrl.go('#/adjust?budget=ta');
  const tabsTxt = await p.$$eval('.adj-tabs a', (a) => a.map((x) => x.textContent.trim()));
  ok(JSON.stringify(tabsTxt) === JSON.stringify(['โยกงบ', 'เพิ่มงบ', 'ลดงบ']) && /ปรับปรุงงบ · /.test(await txt(p, 'h1')), 'หน้าปรับปรุงงบมีแท็บ โยกงบ / เพิ่มงบ / ลดงบ และหัวเป็นรหัสงบ ' + tabsTxt);
  const mvHist = await txt(p, '.adj-history');
  ok(/ประวัติการโยกงบ/.test(mvHist) && /-10,000\.00/.test(mvHist) && /ย้ายแผน/.test(mvHist) && /โยกออก 10,000\.00/.test(mvHist), 'ประวัติการโยกงบของ ta: โยกออก 10,000 · เหตุผล ' + mvHist.slice(0, 300));
  ok(/วงเงินตั้งต้น 50,000\.00 \+ เพิ่มงบ 0\.00 − ลดงบ 0\.00 \+ โยกเข้า 0\.00 − โยกออก 10,000\.00 = วงเงินปัจจุบัน 40,000\.00/.test(mvHist), 'ท้ายประวัติแสดงที่มาของวงเงินปัจจุบัน');
  await p.selectOption('#moveForm [name=from]', 'ta|tai'); await p.fill('#moveForm [name=amount]', '1500'); await p.waitForTimeout(300);
  const side = await txt(p, '#mvSummary');
  ok(/คงเหลือก่อนโยกงบ ?40,000\.00/.test(side) && /คงเหลือหลังโยกงบ ?38,500\.00/.test(side), 'การ์ดสรุปต้นทาง: คงเหลือก่อน 40,000 → หลังโยก 38,500 ' + side);

  // เพิ่มงบโดยตรง (ผู้คุมงบ): วงเงินเพิ่มทันที · บันทึกเป็นคำขอเพิ่มงบ (INC) ที่เพิ่มงบแล้ว · แสดงในประวัติการเพิ่มงบ
  await ctrl.go('#/adjust?budget=ta&tab=inc');
  ok(!!(await p.$('#incBudgetForm')), 'แท็บเพิ่มงบมีฟอร์มเพิ่มงบ');
  ok(await p.$eval('#incBudgetForm button[type=submit]', (b) => b.disabled), 'ฟอร์มเพิ่มงบว่าง → ปุ่มยืนยันกดไม่ได้ (ต้องกรอก + แนบไฟล์ให้ครบ)');
  await p.selectOption('#incBudgetForm [name=target]', 'ta|tai');
  await p.fill('#incBudgetForm [name=amount]', '2500'); await p.waitForTimeout(300);
  const iside = await txt(p, '#incSummary');
  ok(/จำนวนเงินที่เพิ่มขึ้น ?\+2,500\.00/.test(iside) && /คงเหลือหลังเพิ่มงบ ?42,500\.00/.test(iside), 'การ์ดสรุปเพิ่มงบ: +2,500 → คงเหลือ 42,500 ' + iside);
  ok(await p.$eval('#incBudgetForm button[type=submit]', (b) => b.disabled), 'เพิ่มงบไม่ระบุเหตุผล → ปุ่มยืนยันกดไม่ได้');
  await p.evaluate(() => { const b = document.querySelector('#incBudgetForm button[type=submit]'); b.disabled = false; b.form.requestSubmit(b); }); // ข้ามปุ่มที่ล็อก → ต้องถูกกันที่ตอน submit อีกชั้น
     await p.waitForTimeout(600);
  ok((await total('ta')) === 40000 && (await p.$eval('#incBudgetForm [name=reason]', (e) => !e.checkValidity())), 'เพิ่มงบไม่ระบุเหตุผล → ไม่บันทึก (ช่องเหตุผลบังคับกรอก)');
  // v40: เพิ่มงบโดยตรงต้องแนบไฟล์ — ไม่แนบ = ไม่บันทึก
  await p.fill('#incBudgetForm [name=reason]', 'รองรับงานเพิ่ม');
  ok(await p.$eval('#incBudgetForm button[type=submit]', (b) => b.disabled) && /แนบไฟล์/.test(await txt(p, '#incBudgetForm .guard-hint')), 'เพิ่มงบไม่แนบไฟล์ → ปุ่มยืนยันกดไม่ได้ + บอกว่าขาดเอกสารประกอบ');
  await p.evaluate(() => { const b = document.querySelector('#incBudgetForm button[type=submit]'); b.disabled = false; b.form.requestSubmit(b); });
    await p.waitForTimeout(800);
  ok((await total('ta')) === 40000 && /แนบเอกสารประกอบ/.test(await txt(p, '#formError')), 'เพิ่มงบโดยตรงไม่แนบไฟล์ → ไม่บันทึก + แจ้งให้แนบ');
  ok(/บังคับแนบ/.test(await txt(p, '#incBudgetForm')) && !!(await p.$('#incFileInput')), 'ฟอร์มเพิ่มงบมีช่องแนบไฟล์ (บังคับ)');
  await p.setInputFiles('#incFileInput', { name: 'approve.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test') }); await p.waitForTimeout(500);
  ok(/approve\.pdf/.test(await txt(p, '#incFiles')), 'แนบไฟล์แล้วแสดงรายชื่อไฟล์');
  ok(!(await p.$eval('#incBudgetForm button[type=submit]', (b) => b.disabled)), 'แนบไฟล์ครบแล้ว → ปุ่มยืนยันกดได้');
  await p.click('#incBudgetForm button[type=submit]'); await p.waitForTimeout(1800);
  ok((await total('ta')) === 42500, 'เพิ่มงบ ta 2,500 → 42,500 ในฐานข้อมูล');
  const inc = (await sql("select id, data from public.v2_docs where kind='change' and budget_id='ta'"))[0];
  ok(inc && inc.data.direct === true && inc.data.state === 'approved' && /^INC-/.test(inc.data.no) && inc.data.lines[0].after === 42500 && inc.data.attachments.length === 1 && inc.data.attachments[0].name === 'approve.pdf', 'บันทึกเป็นคำขอเพิ่มงบ INC สถานะเพิ่มงบแล้ว (direct) พร้อมไฟล์แนบและคงเหลือหลังรายการ ' + JSON.stringify(inc && inc.data));
  const incHist = await txt(p, '.adj-history');
  ok(/ประวัติการเพิ่มงบ/.test(incHist) && /\+2,500\.00/.test(incHist) && /42,500\.00/.test(incHist) && /รองรับงานเพิ่ม/.test(incHist) && /เพิ่มวงเงินรวม 2,500\.00/.test(incHist), 'ประวัติการเพิ่มงบแสดงรายการที่เพิ่ม ' + incHist.slice(0, 300));

  // ลดงบที่หน้าของงบ: ประวัติการลดงบแสดงคงเหลือหลังรายการ
  await ctrl.go('#/adjust?budget=ta&tab=dec');
  await p.selectOption('#cutBudgetForm [name=target]', 'ta|tai');
  await p.fill('#cutBudgetForm [name=amount]', '500'); await p.fill('#cutBudgetForm [name=reason]', 'ซื้อได้ถูกกว่า');
  await p.click('#cutBudgetForm button[type=submit]'); await p.waitForTimeout(1800);
  const decHist = await txt(p, '.adj-history');
  if (process.env.SHOT) { await p.setViewportSize({ width: 1440, height: 900 }); await p.screenshot({ path: process.env.SHOT + '/adjust-dec.png', fullPage: true }); await ctrl.go('#/adjust?budget=ta'); await p.selectOption('#moveForm [name=from]', 'ta|tai'); await p.selectOption('#moveForm [name=to]', 'tb|tbi'); await p.fill('#moveForm [name=amount]', '1500'); await p.waitForTimeout(300); await p.screenshot({ path: process.env.SHOT + '/adjust-move.png', fullPage: true }); await ctrl.go('#/adjust?budget=ta&tab=inc'); await p.screenshot({ path: process.env.SHOT + '/adjust-inc.png', fullPage: true }); await p.setViewportSize({ width: 390, height: 800 }); await p.screenshot({ path: process.env.SHOT + '/adjust-m.png', fullPage: true }); await p.setViewportSize({ width: 1280, height: 900 }); await ctrl.go('#/adjust?budget=ta&tab=dec'); }
  ok((await total('ta')) === 42000 && /ประวัติการลดงบ/.test(decHist) && /-500\.00/.test(decHist) && /42,000\.00/.test(decHist) && /ลดวงเงินรวม 500\.00/.test(decHist), 'ลดงบ 500 → 42,000 · ประวัติการลดงบ ' + decHist.slice(0, 300));
  ok(/วงเงินตั้งต้น 50,000\.00 \+ เพิ่มงบ 2,500\.00 − ลดงบ 500\.00 \+ โยกเข้า 0\.00 − โยกออก 10,000\.00 = วงเงินปัจจุบัน 42,000\.00/.test(decHist), 'ที่มาของวงเงินปัจจุบันรวมเพิ่ม / ลด / โยก');
  // หน้ารายละเอียดคำขอเพิ่มงบที่เพิ่มโดยตรง ไม่มีส่วนมติ / เอกสารอนุมัติ
  await ctrl.go('#/change/' + inc.id);
  const chTxt = await txt(p, '#app');
  ok(/เพิ่มงบโดยตรง/.test(chTxt) && !/แนบไฟล์มติ/.test(chTxt) && /approve\.pdf/.test(chTxt) && !(await p.$('.stepper-card')), 'หน้ารายละเอียด INC ที่เพิ่มโดยตรงบอกว่าเป็นการเพิ่มโดยตรงของผู้คุมงบ + แสดงไฟล์แนบ (ไม่มีแถบ Step)');

  ok(ctrl.errs.length === 0, 'ไม่มี JS error ' + JSON.stringify(ctrl.errs));
  console.log(fail ? fail + ' FAILED' : 'WEB BUDGETADJUST OK (' + pass + ')');
  await b.close(); if (fake.close) await fake.close();
  process.exit(fail ? 1 : 0);
})();
