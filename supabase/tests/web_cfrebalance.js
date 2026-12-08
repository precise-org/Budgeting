/*
 * ทดสอบ Plan Cashflow ปรับตามวงเงินงบที่เปลี่ยนเอง (v31) บนหน้าเว็บจริง (Playwright ↔ fake-supabase ↔ Postgres จริง)
 *   - ลดงบ / โยกออก → ตัดแผนจากเดือนปลายแผนย้อนขึ้นมา · โยกเข้า / เพิ่มงบ (คำขอเพิ่มงบที่ผู้คุมงบยืนยัน) → เติมที่เดือนปลายแผน · ผลรวมแผน = วงเงินงบเสมอ
 *   PGDATABASE=<db> node web_cfrebalance.js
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
  const addM = (ym, n) => { const [y, m] = ym.split('-').map(Number); const t = y * 12 + (m - 1) + n; return Math.floor(t / 12) + '-' + String((t % 12) + 1).padStart(2, '0'); };
  const mkBud = (id, co) => ({
    id, type: 'CAPEX', code: 'CPX-' + id.toUpperCase(), name: 'งบทดสอบ ' + id, company: co, fiscalYear: FY, department: 'ฝ่าย', ownerId: ids.biz, structure: 'items', state: 'active',
    items: [{ id: id + 'i', code: 'C-01', name: 'รายการ', qty: '1', unit: 'งาน', amount: 50000, vat: 0 }], history: [], attachments: [], meeting: {}, createdBy: ids.ctrl, createdAt: now,
    submittedAt: now, setup: true, revisions: [{ no: 0, at: now, by: ids.ctrl, note: '', total: 50000, items: [] }], activatedAt: now, activatedBy: ids.ctrl, cashflow: { [now.slice(0, 7)]: 20000, [addM(now.slice(0, 7), 2)]: 30000 }
  });
  for (const [id, co] of [['ta', 'PBI'], ['tb', 'PBI']]) {
    await sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('budget',$1,$2,$3::text,'','','ฝ่าย',$4::jsonb,1,false,$3::uuid)", [id, co, ids.biz, JSON.stringify(mkBud(id, co))]);
  }
  const cfOf = async (id) => (await sql("select data->'cashflow' c from public.v2_docs where kind='budget' and id=$1", [id]))[0].c;
  const cfSum = (c) => Object.values(c || {}).reduce((s, v) => s + Number(v), 0);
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

  const CUR = new Date().toISOString().slice(0, 7), END = addM(CUR, 2);
  const ctrl = await login('ctrl@example.com');
  const p = ctrl.p;

  // ลดงบ ta 5,000 → แผนเหลือ 45,000 (ตัดจากเดือนปลายแผน: 30,000 → 25,000)
  await ctrl.go('#/adjust?tab=dec');
  await p.selectOption('#cutBudgetForm [name=target]', 'ta|tai');
  await p.fill('#cutBudgetForm [name=amount]', '5000'); await p.fill('#cutBudgetForm [name=reason]', 'ลดตามแผน');
  await p.click('#cutBudgetForm button[type=submit]'); await p.waitForTimeout(1800);
  let c = await cfOf('ta');
  ok((await total('ta')) === 45000 && cfSum(c) === 45000 && Number(c[END]) === 25000 && Number(c[CUR]) === 20000, 'ลดงบ 5,000 → วงเงิน 45,000 และ Plan Cashflow ตัดที่เดือนปลายแผนเหลือรวม 45,000 ' + JSON.stringify(c));

  // ลดงบมากกว่าเดือนปลายแผน → ตัดย้อนขึ้นมาเดือนก่อนหน้า (ลด 30,000: 25,000 หมด + ตัดเดือนนี้ 5,000)
  await ctrl.go('#/adjust?tab=dec');
  await p.selectOption('#cutBudgetForm [name=target]', 'ta|tai');
  await p.fill('#cutBudgetForm [name=amount]', '30000'); await p.fill('#cutBudgetForm [name=reason]', 'ลดมาก');
  await p.click('#cutBudgetForm button[type=submit]'); await p.waitForTimeout(1800);
  c = await cfOf('ta');
  ok((await total('ta')) === 15000 && cfSum(c) === 15000 && !c[END] && Number(c[CUR]) === 15000, 'ลดงบ 30,000 → แผนปลายทางหมดแล้วตัดเดือนนี้ต่อ รวม 15,000 ' + JSON.stringify(c));

  // โยกงบ tb → ta (ต่างโครงการ) 10,000 : ta เติมที่เดือนปลายแผน (เดือนนี้) · tb ตัดที่เดือนปลายแผน
  await ctrl.go('#/adjust');
  await p.selectOption('#moveForm [name=from]', 'tb|tbi'); await p.waitForTimeout(300);
  await p.selectOption('#moveForm [name=to]', 'ta|tai');
  await p.fill('#moveForm [name=amount]', '10000'); await p.fill('#moveForm [name=reason]', 'ย้ายแผน');
  await p.click('#moveForm button[type=submit]'); await p.waitForTimeout(1800);
  const ca = await cfOf('ta'), cb = await cfOf('tb');
  ok((await total('ta')) === 25000 && cfSum(ca) === 25000 && (await total('tb')) === 40000 && cfSum(cb) === 40000 && Number(cb[END]) === 20000, 'โยก 10,000 จาก tb ไป ta → แผนของทั้งสองงบเท่าวงเงินใหม่ (ta 25,000 / tb 40,000) ' + JSON.stringify([ca, cb]));

  // เพิ่มงบผ่านคำขอเพิ่มงบที่ผู้คุมงบยืนยัน → แผนเติมที่เดือนปลายแผน
  await ctrl.go('#/change/new/tb');
  await p.fill('#changeForm [name=reason]', 'หน่วยงานแจ้งผลอนุมัติเพิ่มงบแล้ว');
  await p.fill('#changeForm [name=chAmount]', '5000');
  await p.click('#changeForm button[type=submit]'); await p.waitForTimeout(1800);
  await p.fill('#submitChange [name=meetingNo]', 'มติที่ 9/2026');
  await p.setInputFiles('#changeFiles', PDF); await p.waitForTimeout(1800);
  await p.click('#submitChange button[type=submit]'); await p.waitForTimeout(1800);
  await p.click('#verifyChange [data-verify=approved]'); await p.waitForTimeout(2000);
  const cb2 = await cfOf('tb');
  ok((await total('tb')) === 45000 && cfSum(cb2) === 45000 && Number(cb2[END]) === 25000, 'ยืนยันเพิ่มงบ 5,000 → วงเงิน 45,000 และ Plan Cashflow เติมที่เดือนปลายแผนรวม 45,000 ' + JSON.stringify(cb2));
  await ctrl.go('#/budget/tb');
  ok(!/ไม่เท่าวงเงินงบ/.test(await p.textContent('#app')), 'หน้างบไม่ขึ้นเตือนแผนไม่เท่าวงเงิน (ปรับครบแล้ว)');
  ok(/ปรับ Plan Cashflow อัตโนมัติ/.test(await p.textContent('#app')), 'ประวัติงบมีรายการ "ปรับ Plan Cashflow อัตโนมัติ"');

  ok(ctrl.errs.length === 0, 'ไม่มี JS error ' + JSON.stringify(ctrl.errs));
  console.log(fail ? fail + ' FAILED' : 'WEB CFREBALANCE OK (' + pass + ')');
  await b.close(); if (fake.close) await fake.close();
  process.exit(fail ? 1 : 0);
})();
