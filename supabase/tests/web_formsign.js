/*
 * ทดสอบผู้ลงนามท้ายใบสรุปขออนุมัติงบ (#/budget/:id/form): โครงแบบ Memo (ผู้ขออนุมัติ + ตารางผู้ลงนาม) แก้ชื่อได้ · ไม่มีช่องติ๊กเห็นชอบ / อนุมัติ
 *   - ค่าเริ่มต้น: ชื่อเจ้าของงบ · หัวข้อ ผู้บังคับบัญชา / ประธานที่ประชุม (CAPEX) หรือ ผู้บริหารผู้อนุมัติ (OPEX) · ไม่มี .signs เดิม
 *   - เจ้าของงบกดแก้ไขผู้ลงนาม → แก้ชื่อ / เพิ่ม / ลบแถว → บันทึก → เปิดใหม่ (ล็อกอินใหม่) ยังเห็นค่าที่แก้
 *   - คนอื่นในหน่วยงานเดียวกัน (อ่านอย่างเดียว) ไม่มีปุ่มแก้ไข และเข้า ?edit=1 ก็เป็นหน้าอ่านอย่างเดียว
 *   PGDATABASE=<db> node web_formsign.js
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
  await sql(`insert into public.v2_master (key, items) values ('companies', '[{"code":"PBI","name":"บริษัทสมมติ"}]'),
    ('departments', '[{"code":"D1","name":"ฝ่ายหนึ่ง"},{"code":"D2","name":"ฝ่ายสอง"}]')`);
  const ids = {};
  const mk = async (k, email, name, role, dept) => {
    const u = await fake.admin('user', { email, password: 'Passw0rd1' });
    await sql("insert into public.v2_profiles (id, email, name, role, company, companies, department, departments, password_set_at) values ($1,$2,$3,$4,'PBI','{PBI}',$5,$6,now())", [u.id, email, name, role, dept, [dept]]);
    ids[k] = u.id;
  };
  await mk('biz1', 'biz1@example.com', 'บิสหนึ่ง', 'business', 'D1');
  await mk('biz2', 'biz2@example.com', 'บิสสอง', 'business', 'D1'); // หน่วยงานเดียวกับ biz1
  await mk('biz3', 'biz3@example.com', 'บิสสาม', 'business', 'D2'); // คนละหน่วยงาน
  await mk('ctrl', 'ctrl@example.com', 'คุมงบ', 'controller', 'D1');

  const now = new Date().toISOString();
  const FY = new Date().getFullYear();
  // [id, หน่วยงาน, เจ้าของ, สถานะ]
  const BUDS = [['ba', 'D1', 'biz1', 'active', 'CAPEX'], ['bo', 'D1', 'biz1', 'active', 'CBS']];
  for (const [id, dept, owner, state, type] of BUDS) {
    const data = {
      id, type, code: 'CPX-' + id.toUpperCase(), name: 'งบทดสอบ ' + id, company: 'PBI', fiscalYear: FY, department: dept, ownerId: ids[owner], structure: 'items', state,
      items: [{ id: id + 'i', code: 'C-01', name: 'รายการ', qty: '1', unit: 'งาน', amount: 50000, vat: 0 }], history: [], attachments: [], meeting: {}, createdBy: ids.ctrl, createdAt: now,
      submittedAt: now, setup: true, activatedAt: now, activatedBy: ids.ctrl,
      revisions: [{ no: 0, at: now, by: ids.ctrl, note: 'เปิดใช้งบ', total: 50000, items: [] }], cashflow: { [now.slice(0, 7)]: 50000 }
    };
    await sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('budget',$1,'PBI',$2::text,'','',$3,$4::jsonb,1,false,$2::uuid)",
      [id, ids[owner], dept, JSON.stringify(data)]);
  }
  const txt = (p, sel) => p.textContent(sel).then((t) => (t || '').replace(/\s+/g, ' ').trim());
  // รอให้ส่งขึ้นเซิร์ฟเวอร์ครบ (เวอร์ชันเอกสารเพิ่ม)
  const synced = async () => { for (let i = 0; i < 20; i++) { const r = await sql("select version from public.v2_docs where id='ba'"); if (r[0].version > (synced.v || 1)) { synced.v = r[0].version; return; } await new Promise((x) => setTimeout(x, 500)); } };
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

  // ---- เจ้าของงบ: ค่าเริ่มต้น
  const u1 = await login('biz1@example.com');
  let p = u1.p;
  await u1.go('#/budget/ba/form');
  ok(!(await p.$('.doc .signs')), 'ไม่มีบล็อกลายเซ็นแบบเดิม (.signs)');
  ok(!!(await p.$('.doc .memo-doc .memo-signoff')) && (await p.$$('.doc table.memo-sign')).length === 2, 'มีช่องผู้ขออนุมัติ + ตารางผู้ลงนาม 2 ตาราง แบบ Memo');
  const defTxt = await txt(p, '.doc .memo-doc');
  ok(defTxt.includes('ผู้ขออนุมัติ') && defTxt.includes('บิสหนึ่ง') && defTxt.includes('ผู้บังคับบัญชา') && defTxt.includes('ประธานที่ประชุม'), 'CAPEX: ค่าเริ่มต้นเป็นชื่อเจ้าของงบ + ผู้บังคับบัญชา / ประธานที่ประชุม: ' + defTxt);
  ok(!defTxt.includes('☐') && !defTxt.includes('ไม่อนุมัติ'), 'ตารางผู้ลงนามไม่มีช่องติ๊กเห็นชอบ / อนุมัติ');
  ok((await txt(p, '.doc')).includes('☐ อนุมัติเต็มจำนวน'), 'ส่วนผลการพิจารณาของที่ประชุมด้านบนยังอยู่');
  await u1.go('#/budget/bo/form');
  ok((await txt(p, '.doc .memo-doc')).includes('ผู้บริหารผู้อนุมัติ'), 'OPEX: หัวข้อผู้บริหารผู้อนุมัติ');

  // ---- แก้ไข
  await u1.go('#/budget/ba/form');
  await p.click('a[href="#/budget/ba/form?edit=1"]'); await p.waitForTimeout(800);
  ok(!!(await p.$('#formSignForm')) && !(await p.$('.no-print .btn.primary[onclick]')), 'โหมดแก้ไข: มีฟอร์มผู้ลงนาม');
  await p.fill('[name=fs_signerName]', 'สมชาย ใจดี');
  await p.fill('[name=fs_signerTitle]', 'ผู้จัดการฝ่าย');
  await p.fill('[name=fs_reviewers]', 'สมหญิง รักงาน (ผู้อำนวยการฝ่าย)');
  await p.click('[data-mf-add="approvers"]');
  const apprInputs = await p.$$('[name=fs_approvers]');
  ok(apprInputs.length === 2, 'เพิ่มแถวผู้ลงนามได้');
  await apprInputs[0].fill('ประธาน หนึ่ง');
  await apprInputs[1].fill('กรรมการ สอง');
  await p.click('[data-mf-add="approvers"]');
  await (await p.$$('[name=fs_approvers]'))[2].fill('แถวที่ลบ');
  await p.click('[data-mf-list="approvers"] tr:last-child [data-mf-del]');
  ok((await p.$$('[name=fs_approvers]')).length === 2, 'ลบแถวผู้ลงนามได้');
  await p.click('#formSignForm button[type=submit]'); await p.waitForTimeout(1500); await synced();
  ok(p.url().endsWith('#/budget/ba/form'), 'บันทึกแล้วกลับหน้าเอกสาร');
  const saved = await txt(p, '.doc .memo-doc');
  ok(saved.includes('สมชาย ใจดี') && saved.includes('ผู้จัดการฝ่าย') && saved.includes('สมหญิง รักงาน') && saved.includes('ประธาน หนึ่ง') && saved.includes('กรรมการ สอง') && !saved.includes('แถวที่ลบ'), 'แสดงผู้ลงนามตามที่แก้: ' + saved);
  ok(!(await p.$('#formSignForm')), 'หน้าเอกสาร (พิมพ์) ไม่มีช่องกรอก');
  ok(u1.errs.length === 0, 'owner: ไม่มี JS error ' + u1.errs.join('|'));
  await u1.ctx.close();

  // ---- ล็อกอินใหม่ → ค่าที่แก้ต้องอยู่ในฐานข้อมูล
  const u1b = await login('biz1@example.com');
  await u1b.go('#/budget/ba/form');
  ok((await txt(u1b.p, '.doc .memo-doc')).includes('กรรมการ สอง'), 'ล็อกอินใหม่ยังเห็นผู้ลงนามที่แก้ (บันทึกลงฐานข้อมูลแล้ว)');
  await u1b.go('#/budget/ba/form?edit=1');
  await u1b.p.once('dialog', (d) => d.accept());
  await u1b.p.click('#formSignReset'); await u1b.p.waitForTimeout(1500); await synced();
  ok((await txt(u1b.p, '.doc .memo-doc')).includes('บิสหนึ่ง'), 'ใช้ค่าเริ่มต้น: กลับเป็นชื่อเจ้าของงบ');
  await u1b.go('#/budget/ba/form?edit=1');
  await u1b.p.fill('[name=fs_signerName]', 'ชื่อสุดท้าย'); await u1b.p.click('#formSignForm button[type=submit]'); await u1b.p.waitForTimeout(1500); await synced();
  await u1b.ctx.close();

  // ---- เพื่อนร่วมหน่วยงาน: อ่านอย่างเดียว
  const u2 = await login('biz2@example.com');
  await u2.go('#/budget/ba/form');
  ok((await txt(u2.p, '.doc .memo-doc')).includes('ชื่อสุดท้าย'), 'biz2: เห็นผู้ลงนามที่เจ้าของงบบันทึก');
  ok(!(await u2.p.$('a[href$="/form?edit=1"]')), 'biz2: ไม่มีปุ่มแก้ไขผู้ลงนาม');
  await u2.go('#/budget/ba/form?edit=1');
  ok(!(await u2.p.$('#formSignForm')), 'biz2: เข้า ?edit=1 ก็แก้ไม่ได้');
  ok(u2.errs.length === 0, 'biz2: ไม่มี JS error ' + u2.errs.join('|'));

  await b.close(); await fake.close();
  console.log(fail ? 'WEB FORMSIGN FAILED ' + fail : 'WEB FORMSIGN OK (' + pass + ')');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
