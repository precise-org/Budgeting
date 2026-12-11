/*
 * ทดสอบฟอร์มขอเพิ่มงบ + ช่องตัวเลขมี , (บนหน้าเว็บจริง)
 *   - ตารางรายการแสดงทุกรายการของงบ ค่าตั้งต้น 0.00 · ปุ่ม "+ เพิ่มรายการ" · ปุ่ม "บันทึก" · หน้ารายละเอียดปุ่ม "แก้ไข"
 *   - บันทึกเฉพาะรายการที่กรอกจำนวน · บันทึกแล้ว Business เห็นในรายการคำขอเพิ่มงบของงบ และคิว "ร่าง"
 *   - ช่องตัวเลขทุกช่องพิมพ์แล้วขึ้น , คั่นหลักพัน แต่อ่านค่าเป็นตัวเลขล้วน (ยกเว้นช่องปี)
 *   PGDATABASE=<db> node web_changeform.js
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
    items: [{ id: id + 'i', code: 'C-01', name: 'รายการหนึ่ง', qty: '1', unit: 'งาน', amount: 50000, vat: 0 }, { id: id + 'j', code: 'C-02', name: 'รายการสอง', qty: '1', unit: 'งาน', amount: 20000, vat: 0 }, { id: id + 'k', code: 'C-03', name: 'รายการสาม', qty: '1', unit: 'งาน', amount: 10000, vat: 0 }], history: [], attachments: [], meeting: {}, createdBy: ids.ctrl, createdAt: now,
    submittedAt: now, setup: true, revisions: [{ no: 0, at: now, by: ids.ctrl, note: '', total: 80000, items: [] }], activatedAt: now, activatedBy: ids.ctrl, cashflow: { [now.slice(0, 7)]: 80000 }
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


  const bizS = await login('biz@example.com');
  const p = bizS.p;
  await bizS.go('#/change/new/ta');
  ok(!!(await p.$('#changeForm')), 'Business เปิดฟอร์มขอเพิ่มงบได้');
  const rowN = await p.$$eval('#chRows tr', (r) => r.length);
  const amts = await p.$$eval('#chRows [name=chAmount]', (e) => e.map((x) => x.value));
  ok(rowN === 3 && amts.every((v) => v === '0.00'), 'ตารางแสดงทุกรายการของงบ (3 รายการ) ค่าตั้งต้น 0.00 ทุกแถว ' + rowN + JSON.stringify(amts));
  const rowTxt = await txt(p, '#chRows');
  ok(/C-01 รายการหนึ่ง/.test(rowTxt) && /C-02 รายการสอง/.test(rowTxt) && /C-03 รายการสาม/.test(rowTxt) && /50,000\.00/.test(rowTxt), 'แถวแสดงรหัส + ชื่อรายการ + งบปัจจุบัน');
  ok((await txt(p, '#addCh')) === '+ เพิ่มรายการ' && (await txt(p, '#changeForm button[type=submit]')) === 'บันทึก', 'ปุ่ม "+ เพิ่มรายการ" และปุ่ม "บันทึก"');
  ok(await p.$eval('#changeForm button[type=submit]', (e) => e.disabled), 'ทุกแถว 0.00 → ปุ่มบันทึกกดไม่ได้ (ต้องกรอกอย่างน้อย 1 รายการ)');
  // ช่องตัวเลขมี ,
  const amt2 = p.locator('#chRows [name=chAmount]').nth(1);
  await amt2.click(); await p.keyboard.type('1234567.5');
  ok((await amt2.inputValue()) === '1,234,567.5' && (await amt2.evaluate((e) => e.value)) === '1234567.5', 'พิมพ์ 1234567.5 → แสดง 1,234,567.5 · อ่านค่าเป็น 1234567.5');
  await p.fill('#changeForm [name=reason]', 'ต้องการเพิ่มงบ');
  // รายการใหม่
  await p.click('#addCh'); await p.waitForTimeout(200);
  ok((await p.$$eval('#chRows tr', (r) => r.length)) === 4 && !!(await p.$('#chRows [data-new] [name=chCode]')), 'กด + เพิ่มรายการ → ได้แถวรายการใหม่ (รหัส / ชื่อ)');
  ok(await p.$eval('#changeForm button[type=submit]', (e) => e.disabled) === false, 'กรอกอย่างน้อย 1 รายการ + เหตุผล + แถวใหม่ที่ว่าง → ปุ่มบันทึกกดได้');
  await p.click('#chRows [data-new] [data-remove-ch]');
  await p.click('#changeForm button[type=submit]'); await p.waitForTimeout(1800);
  const ch = (await sql("select id, data from public.v2_docs where kind = 'change'"))[0];
  ok(!!ch && ch.data.state === 'draft' && ch.data.lines.length === 1 && ch.data.lines[0].itemId === 'taj' && ch.data.lines[0].amount === 1234567.5, 'บันทึกเฉพาะรายการที่กรอกจำนวน (1 รายการ 1,234,567.50) เป็นร่าง ' + JSON.stringify(ch && ch.data.lines));
  ok(/#\/change\//.test(await p.evaluate(() => location.hash)), 'บันทึกแล้วไปหน้ารายละเอียดคำขอ');
  const acts = await p.$$eval('.head-actions a, .head-actions button', (e) => e.map((x) => x.textContent.trim()));
  ok(acts.includes('แก้ไข') && !acts.includes('แก้ไขร่าง'), 'หน้ารายละเอียด: ปุ่ม "แก้ไข" (ไม่ใช่ "แก้ไขร่าง") ' + acts.join('|'));
  // ยังไม่มีเอกสาร → กลับมาดูในรายการของงบ + คิวร่าง
  await bizS.go('#/budget/ta');
  const lst = await txt(p, '#app');
  ok(/คำขอเพิ่มงบ \(1\)/.test(lst) && /INC-/.test(lst) && /1,234,567\.50/.test(lst), 'Business เห็นคำขอเพิ่มงบที่บันทึกไว้ในรายการของงบ');
  await bizS.go('#/tasks?tab=drafts');
  ok(/INC-/.test(await txt(p, '#app')), 'Business เห็นคำขอเพิ่มงบในคิว "ร่าง" (กลับมาแนบเอกสารทีหลังได้)');
  // แก้ไข: ทุกรายการยังอยู่ค่าที่บันทึกไว้
  await bizS.go('#/change/' + ch.id + '/edit');
  const amts2 = await p.$$eval('#chRows [name=chAmount]', (e) => e.map((x) => x.value));
  ok(amts2.length === 3 && amts2[0] === '0.00' && amts2[1] === '1234567.5' && amts2[2] === '0.00' && (await p.locator('#chRows [name=chAmount]').nth(1).inputValue()) === '1,234,567.5', 'หน้าแก้ไข: ครบ 3 รายการ ค่าที่บันทึกไว้ขึ้นเป็น 1,234,567.5 ' + JSON.stringify(amts2));
  // รายการใหม่ต้องครบรหัส + ชื่อ + จำนวน
  await p.click('#addCh'); await p.fill('#chRows [data-new] [name=chCode]', 'C-09');
  ok(await p.$eval('#changeForm button[type=submit]', (e) => e.disabled), 'รายการใหม่กรอกไม่ครบ (ไม่มีชื่อ / จำนวน) → บันทึกไม่ได้');
  await p.fill('#chRows [data-new] [name=chName]', 'รายการใหม่'); await p.fill('#chRows [data-new] [name=chAmount]', '2500');
  await p.click('#changeForm button[type=submit]'); await p.waitForTimeout(1800);
  const ch2 = (await sql("select data from public.v2_docs where kind = 'change' and id=$1", [ch.id]))[0].data;
  ok(ch2.lines.length === 2 && ch2.lines[1].itemId === 'new' && ch2.lines[1].code === 'C-09' && ch2.lines[1].amount === 2500, 'บันทึกรายการใหม่ C-09 จำนวน 2,500 ' + JSON.stringify(ch2.lines));

  // ช่องตัวเลขที่อื่น: ฟอร์มปรับปรุงงบ + ช่องปีไม่ใส่ ,
  const ctrl = await login('ctrl@example.com');
  await ctrl.go('#/adjust?budget=ta&tab=dec');
  const dec = ctrl.p.locator('#cutBudgetForm [name=amount]');
  await dec.click(); await ctrl.p.keyboard.type('12000');
  ok((await dec.inputValue()) === '12,000' && (await dec.getAttribute('type')) === 'text' && (await dec.evaluate((e) => e.value)) === '12000', 'ฟอร์มลดงบ: 12000 → 12,000 (อ่านค่า 12000)');
  await dec.fill('0'); ok(await dec.evaluate((e) => !e.checkValidity()), 'ช่อง min=0.01: ใส่ 0 → ไม่ผ่านการตรวจ (แทนการตรวจของ type=number)');
  await ctrl.go('#/budget/new');
  const fy = ctrl.p.locator('[name=fiscalYear]');
  ok(await fy.count() === 1 && /^\d{4}$/.test(await fy.inputValue()) && (await fy.getAttribute('type')) === 'number', 'ช่องปี (fiscalYear) ไม่ใส่ , ' + (await fy.inputValue()));

  ok(bizS.errs.length === 0 && ctrl.errs.length === 0, 'ไม่มี JS error ' + JSON.stringify(bizS.errs.concat(ctrl.errs)));
  console.log(fail ? fail + ' FAILED' : 'WEB CHANGEFORM OK (' + pass + ')');
  await b.close(); if (fake.close) await fake.close();
  process.exit(fail ? 1 : 0);
})();
