/*
 * ทดสอบ Plan Cashflow รูปแบบใหม่บนหน้าเว็บจริง (Playwright ↔ fake-supabase ↔ Postgres จริง · เปิดกฎฐานข้อมูล)
 *   - Business วางแผนได้ตั้งแต่ผู้คุมงบลงงบให้ (รอเปิดใช้) · วางเป็นงบก้อนใหญ่รายเดือน ไม่มี Item · แบ่งยอดที่เหลือเท่าๆ กัน
 *   - เกินวงเงินบันทึกไม่ได้ · วางครบ → งานหายจากรายการงานของ Business
 *   - ผ่านเดือนไปแล้ว: เดือนนั้นแสดง Actual เทียบแผนเดิม (แผนไม่หาย) · แก้เดือนที่ผ่านแล้วไม่ได้ (หน้าเว็บ · ฐานข้อมูลทดสอบใน v2c_test.sql)
 *   - Actual ไม่ตรงแผน → ใช้จริง + แผนที่เหลือไม่ครบวงเงิน → งานกลับมาให้ปรับแผนเดือนที่เหลือ → ปรับแล้วเดือนที่ผ่านแล้วยังอยู่ครบ
 *   - เจ้าของคนอื่น / ผู้ดู ไม่เห็นปุ่ม · ผู้คุมงบปรับแทนได้
 *   PGDATABASE=<db> node web_cashflow.js   (ฐานข้อมูลต้องรัน shim.sql + schema_v2_all.sql แล้ว)
 */
const path = require('path');
const { chromium } = require('playwright');
const { startFake } = require('./fake-supabase');
const PAGE = 'file://' + path.resolve(__dirname, '../../index.html');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };

// เดือนเทียบเวลาไทย (ตรงกับที่ฐานข้อมูลใช้)
const bkk = new Date(Date.now() + 7 * 3600 * 1000);
const ym = (n) => { const t = bkk.getUTCFullYear() * 12 + bkk.getUTCMonth() + n; return Math.floor(t / 12) + '-' + String((t % 12) + 1).padStart(2, '0'); };
const CUR = ym(0), PREV = ym(-1), NEXT = ym(1);
const FY = Number(CUR.slice(0, 4));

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
  await mk('biz2', 'biz2@example.com', 'บิสอีกคน', 'business');
  await mk('ctrl', 'ctrl@example.com', 'คุมงบ', 'controller');
  await sql("update public.v2_profiles set departments = $1, department = $2 where id = any($3::uuid[])", [['ฝ่าย'], 'ฝ่าย', [ids.biz, ids.biz2]]);

  const now = new Date().toISOString();
  const seed = async (id, state, extra, total) => {
    const d = {
      id, type: 'CAPEX', code: id.toUpperCase(), name: 'งบทดสอบ ' + id, company: 'PBI', fiscalYear: FY, department: 'ฝ่าย', ownerId: ids.biz, structure: 'items', state,
      items: [{ id: 'i1', code: 'C-01', name: 'รายการ', qty: '1', unit: 'งาน', amount: total, vat: 0 }], history: [], attachments: [],
      createdBy: ids.ctrl, createdAt: now, setup: true, revisions: [{ no: 0, at: now, by: ids.ctrl, note: '', total, items: [] }], ...extra
    };
    await sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('budget',$1,'PBI',$2::text,'','','ฝ่าย',$3::jsonb,1,false,$2::uuid)", [id, ids.biz, JSON.stringify(d)]);
  };
  // pa = ผู้คุมงบลงให้แล้ว (รอเปิดใช้) ยังไม่มีแผน · pb = เปิดใช้แล้ว มีแผน + ใช้จริงเดือนที่แล้วไม่ตรงแผน
  await seed('pa', 'pending_open', { openMemo: { no: 'M-PA', files: [{ id: 'f1', name: 'memo.pdf', size: 10, type: 'application/pdf' }], createdAt: now } }, 1200000);
  await seed('pb', 'active', { cashflow: { [PREV]: 100000, [CUR]: 200000, [NEXT]: 700000 }, activatedAt: now, activatedBy: ids.ctrl }, 1000000);
  const req = {
    id: 'rq1', budgetId: 'pb', requesterId: ids.biz, status: 'approved', useType: 'direct', amount: 150000, amountBeforeVat: 150000, vat: 0, company: 'PBI',
    lines: [{ itemId: 'i1', description: 'ใช้จริง', amountBeforeVat: 150000, vat: 0, amount: 150000 }], cuts: [{ itemId: 'i1', amount: 150000, date: PREV + '-15', at: PREV + '-15' }], history: [], attachments: [], payments: []
  };
  await sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('request','rq1','PBI',$1::text,$1::text,'pb','ฝ่าย',$2::jsonb,1,false,$1::uuid)", [ids.biz, JSON.stringify(req)]);
  const cfOf = async (id) => (await sql("select data -> 'cashflow' as cf, version from public.v2_docs where kind = 'budget' and id = $1", [id]))[0];

  const b = await chromium.launch();
  const login = async (email) => {
    const ctx = await b.newContext({ viewport: { width: 1400, height: 900 } });
    await ctx.addInitScript((cfg) => { window.PROCUREMENT_CONFIG = cfg; }, { supabaseUrl: fake.url, supabaseAnonKey: fake.anonKey });
    const p = await ctx.newPage(); p.setDefaultTimeout(6000);
    const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(PAGE);
    await p.fill('[name=email]', email); await p.fill('[name=password]', 'Passw0rd1');
    await p.click('#authForm button[type=submit]');
    await p.waitForSelector('#userBtn', { state: 'visible' }); await p.waitForTimeout(1200);
    const go = async (h) => { await p.evaluate((x) => { location.hash = x; }, h); await p.waitForTimeout(900); };
    return { ctx, p, errs, go };
  };
  const txt = (p, sel) => p.textContent(sel).then((t) => (t || '').replace(/\s+/g, ' ').trim());

  // ================= Business: วางแผนตั้งแต่ได้รับงบ (ยังไม่เปิดใช้งบ)
  {
    const { ctx, p, errs, go } = await login('biz@example.com');
    await go('#/budget/pa');
    ok(/Plan Cashflow/.test(await txt(p, '#app')) && !!(await p.$('a[href="#/budget/pa/cashflow"]')), 'biz: งบรอเปิดใช้ (ยังไม่ Active) มีปุ่มวาง Plan Cashflow');
    // บังคับ: ยังไม่วางแผนให้ครบ ส่ง Memo ขอเปิดใช้งบไม่ได้
    ok(await p.$eval('#submitOpenMemo', (e) => e.disabled), 'biz: ยังไม่วาง Plan Cashflow → ปุ่มส่ง Memo ขอเปิดใช้งบกดไม่ได้');
    ok(/ต้องวาง Plan Cashflow ให้ครบวงเงินงบก่อนส่ง Memo/.test(await txt(p, '#app')) && !!(await p.$('.alert.warn a[href="#/budget/pa/cashflow"]')), 'biz: มีข้อความเตือนพร้อมลิงก์ไปวางแผน');
    await go('#/tasks?tab=cashflow');
    ok(/PA/.test(await txt(p, '#app')), 'biz: งบ pa ขึ้นในงาน Plan Cashflow ที่ต้องทำ');
    await go('#/budget/pa/cashflow');
    ok(!!(await p.$('#cashflowForm')), 'biz: หน้าวางแผนเป็นก้อนเดียว (ไม่แยก Item)');
    // หน้าตาตามแบบ: การ์ดปี (พ.ศ.) · 4 การ์ดตัวเลข · แถบสัดส่วน · ตารางรายเดือน · แถบบันทึก
    ok((await txt(p, '.cf-year')).includes(String(FY + 543)), 'ui: การ์ดปีแผน Cashflow แสดงปี พ.ศ. ' + (FY + 543));
    ok((await p.$$('.stat-tiles .stat-tile')).length === 4 && !!(await p.$('.stat-tile.is-brand [data-left]')), 'ui: 4 การ์ดตัวเลข (ช่อง "ยังไม่ได้วางแผน" เป็นการ์ดเด่น)');
    ok(!!(await p.$('.cf-share .bar .plan')) && /สัดส่วนการจัดสรรงบ/.test(await txt(p, '.cf-share')), 'ui: มีแถบสัดส่วนการจัดสรรงบ');
    ok((await p.$$('table.cf-plan-table tbody tr.cf-row')).length === 12 && (await p.$$eval('.cf-plan-table thead th', (e) => e.map((x) => x.textContent.trim()))).join('|') === 'เดือน / ปี|แผนรายเดือน (บาท)|ใช้จริง / Actual (บาท)|สถานะการวางแผน' && /ครึ่งปีแรก/.test(await txt(p, '.cf-plan')) && /ครึ่งปีหลัง/.test(await txt(p, '.cf-plan')), 'ui: ตารางรายเดือน 12 แถว คอลัมน์ เดือน / แผน / ใช้จริง / สถานะ (บอกครึ่งปีแรก / หลังใต้ชื่อเดือน)');
    ok(/รวมแผนที่ระบุ/.test(await txt(p, '.cf-plan-table tfoot')) && /0 ?จาก ?12 ?เดือน/.test(await txt(p, '.cf-plan-table tfoot')) && !(await p.$('.cf-grid, .cf-month, details.alert.info')), 'ui: แถวรวมท้ายตาราง "รวมแผนที่ระบุ" · ไม่มีการ์ดรายเดือนแบบเก่า / กล่องคำอธิบายวิธีใช้');
    ok(/กรอกแผนแล้ว 0 จาก 12 เดือน/.test(await txt(p, '.cf-foot')), 'ui: สรุปจำนวนเดือนที่กรอกแล้ว — ' + (await txt(p, '.cf-foot')));
    ok((await p.$$('.cf-row.is-past')).length === Number(CUR.slice(5)) - 1 && (await p.$$eval('.cf-row.is-past [data-status]', (e) => e.every((x) => x.textContent === 'ผ่านแล้ว'))), 'ui: เดือนที่ผ่านมาแล้วเป็นแถว "ผ่านแล้ว" (แก้ไม่ได้)');
    ok(!!(await p.$('.form-bar button[type=submit]')), 'ui: แถบล่างมีปุ่มยกเลิก / บันทึก');
    ok((await p.$$('input[name=cf]')).length >= 1, 'biz: มีช่องกรอกแผนรายเดือน');
    ok((await p.$$eval('input[name=cf]', (e, c) => e.filter((i) => i.dataset.ym < c).length, CUR)) === 0, 'biz: เดือนที่ผ่านมาแล้วไม่มีช่องกรอก');
    // เกินวงเงิน → บันทึกไม่ได้
    await p.fill('input[name=cf][data-ym="' + CUR + '"]', '1300000');
    await p.click('#cashflowForm button[type=submit]', { force: true }).catch(() => {});
    await p.waitForTimeout(500);
    ok(!(await cfOf('pa')).cf && /pa\/cashflow/.test(await p.evaluate(() => location.hash)), 'biz: แผนเกินวงเงินบันทึกไม่ได้');
    // วางบางส่วน แล้วแบ่งที่เหลือเท่าๆ กัน → ครบวงเงิน
    await p.fill('input[name=cf][data-ym="' + CUR + '"]', '200000');
    ok(/มีแผนแล้ว/.test(await txt(p, '.cf-row[data-month="' + CUR + '"] [data-status]')) && !!(await p.$('.cf-row[data-month="' + CUR + '"] .badge.plan')) && /200,000\.00/.test(await txt(p, '[data-plan-total]')) && /1 ?จาก ?12/.test(await txt(p, '.cf-plan-table tfoot')), 'ui: กรอกแผนแล้วป้ายสถานะเป็น "มีแผนแล้ว" · รวมแผนและจำนวนเดือนอัปเดตสด');
    await p.fill('input[name=cf][data-ym="' + CUR + '"]', '');
    ok(/ยังไม่วางแผน/.test(await txt(p, '.cf-row[data-month="' + CUR + '"] [data-status]')) && /^0\.00$/.test(await txt(p, '[data-plan-total]')), 'ui: ล้างช่องแล้วกลับเป็น "ยังไม่วางแผน" · รวมแผน 0.00');
    await p.fill('input[name=cf][data-ym="' + CUR + '"]', '200000');
    if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT, fullPage: true });
    await p.click('[data-spread]');
    ok(/^0\.00$/.test(await txt(p, '[data-left]')), 'biz: แบ่งยอดที่เหลือแล้ว ยังไม่ได้วางแผน = 0 — ได้ ' + (await txt(p, '[data-left]')));
    await p.click('#cashflowForm button[type=submit]'); await p.waitForTimeout(1500);
    const c1 = await cfOf('pa');
    const keys = Object.keys(c1.cf || {});
    const sum = keys.reduce((s, k) => s + Number(c1.cf[k]), 0);
    ok(keys.length >= 1 && keys.every((k) => /^\d{4}-\d{2}$/.test(k) && k >= CUR) && Math.abs(sum - 1200000) < 0.01, 'db: บันทึกแผนเป็น { เดือน: จำนวน } ทั้งก้อน รวม = วงเงิน — ' + JSON.stringify(c1.cf));
    await go('#/budget/pa');
    ok(!(await p.$eval('#submitOpenMemo', (e) => e.disabled)), 'biz: วางแผนครบวงเงินแล้ว ปุ่มส่ง Memo กดได้');
    await p.click('#submitOpenMemo'); await p.waitForTimeout(1500);
    ok((await sql("select data ->> 'state' as s from public.v2_docs where id = 'pa'"))[0].s === 'open_review', 'db: ส่ง Memo ขอเปิดใช้งบได้เมื่อแผนครบวงเงิน');
    ok(Number(c1.cf[CUR]) >= 200000, 'db: เดือนปัจจุบันมีแผนไม่ต่ำกว่าที่กรอก (ถ้าปีงบเหลือเดือนเดียว ยอดที่เหลือถูกแบ่งมารวมเดือนนี้)');
    ok(errs.length === 0, 'biz: ไม่มี JS error (1) ' + errs.join(' | '));
    await ctx.close();
  }

  // ================= งบเปิดใช้แล้ว: เดือนที่ผ่านมา = Actual เทียบแผนเดิม · แก้ไม่ได้ · ปรับเดือนที่เหลือ
  {
    const { ctx, p, errs, go } = await login('biz@example.com');
    await go('#/budget/pb');
    const detail = await txt(p, '#app');
    ok(/Plan Cashflow/.test(detail) && /150,000/.test(detail) && /100,000/.test(detail), 'biz: หน้างบแสดงแผนเดิม (100,000) และใช้จริง (150,000) ของเดือนที่ผ่านมาคู่กัน');
    await go('#/tasks?tab=cashflow');
    ok(/PB/.test(await txt(p, '#app')), 'biz: Actual ไม่ตรงแผน (ใช้จริง 150,000 + แผนที่เหลือ 900,000 ≠ วงเงิน 1,000,000) → งานกลับมาให้ปรับ');
    await go('#/budget/pb/cashflow');
    ok((await p.$$eval('input[name=cf]', (e, c) => e.filter((i) => i.dataset.ym < c).length, CUR)) === 0, 'biz: เดือนที่ผ่านมาแล้วแก้ไม่ได้ (ไม่มีช่องกรอก)');
    ok(/100,000/.test(await txt(p, '.cf-plan')) && /150,000/.test(await txt(p, '.cf-plan')), 'biz: ตารางแสดงแผนเดิมและ Actual ของเดือนที่ผ่านมา (แผนไม่หาย)');
    ok(/50,000\.00/.test(await txt(p, '[data-left]')), 'biz: เกินวงเงิน 50,000 (ใช้จริงเกินแผน 50,000) — ได้ ' + (await txt(p, '[data-left]')));
    await p.fill('input[name=cf][data-ym="' + NEXT + '"]', '650000');
    ok(/^0\.00$/.test(await txt(p, '[data-left]')), 'biz: ปรับเดือนถัดไปเป็น 650,000 → ครบวงเงิน');
    await p.click('#cashflowForm button[type=submit]'); await p.waitForTimeout(1500);
    const c2 = await cfOf('pb');
    ok(Number(c2.cf[PREV]) === 100000 && Number(c2.cf[CUR]) === 200000 && Number(c2.cf[NEXT]) === 650000, 'db: เดือนที่ผ่านมาคงแผนเดิม · ปรับเฉพาะเดือนที่เหลือ — ' + JSON.stringify(c2.cf));
    await go('#/tasks?tab=cashflow');
    ok(!/PB/.test(await txt(p, '#app')), 'biz: ปรับครบวงเงินแล้ว งาน pb หายจากรายการ');
    ok(errs.length === 0, 'biz: ไม่มี JS error (2) ' + errs.join(' | '));
    await ctx.close();
  }
  // (ฐานข้อมูลปฏิเสธการแก้เดือนที่ผ่านมา: ทดสอบใน v2c_test.sql)

  // ================= ผู้คุมงบปรับแทนได้ · Business คนอื่นไม่เห็นปุ่ม
  {
    const { ctx, p, go } = await login('ctrl@example.com');
    await go('#/budget/pb/cashflow');
    ok(!!(await p.$('#cashflowForm')), 'ctrl: ผู้คุมงบเปิดหน้าปรับ Plan Cashflow แทนได้');
    await ctx.close();
  }
  {
    const { ctx, p, go } = await login('biz2@example.com');
    await go('#/budget/pb/cashflow');
    ok(!(await p.$('#cashflowForm')), 'biz2: Business ที่ไม่ใช่เจ้าของงบวางแผนของงบนี้ไม่ได้');
    await ctx.close();
  }

  await b.close(); await fake.close();
  console.log(fail ? 'FAILED ' + fail + ' (passed ' + pass + ')' : 'WEB CASHFLOW OK (' + pass + ')');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
