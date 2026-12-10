/*
 * ทดสอบ Memo ขออนุมัติงบ OPEX (Business สร้างงบเอง) + เอกสารสรุปรายการที่ขอของ CAPEX บนหน้าเว็บจริง
 *   - OPEX ร่าง: ไม่มีช่องกรอกเลขที่มติ / ผู้อนุมัติเอง → ทำ Memo (ออกเลข MEMO-PBI-OP-ปี-ลำดับ) → แนบไฟล์ Memo ที่เซ็นแล้ว → ส่งผู้คุมงบ
 *   - ยังไม่มี Memo / ยังไม่แนบไฟล์ = ส่งไม่ได้ · ผู้คุมงบเปิด Memo ดูได้ → ตรวจผ่าน → เปิดใช้งบ
 *   - CAPEX ที่ Business เริ่มขอเอง: มีปุ่มสรุปรายการที่ขอ (พิมพ์ / บันทึก PDF) และหน้าเอกสารแสดงรายการ + ยอดรวม
 *   PGDATABASE=<db> node web_opexmemo.js   (ฐานข้อมูลต้องรัน shim.sql + schema_v2_all.sql แล้ว)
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

  const now = new Date().toISOString(); const year = new Date().getFullYear();
  const bud = (id, type, code, state) => ({ id, type, code, name: 'งบ ' + code, company: 'PBI', fiscalYear: year, department: 'ฝ่าย', ownerId: ids.biz, structure: 'items', state,
    items: [{ id: id + 'i', code: type === 'CBS' ? '1' : code + '-01', name: 'รายการทดสอบ', qty: '2', unit: 'ชุด', amount: 100000, vat: 7000, glCode: '', glName: '' }],
    history: [], attachments: [], meeting: {}, createdBy: ids.biz, createdAt: now, financeOwner: '', revisions: [] });
  for (const b of [bud('od', 'CBS', 'OPX-MEMO', 'draft'), bud('cd', 'CAPEX', 'CPX-DRAFT', 'draft')]) {
    await sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('budget',$1,'PBI',$2::text,'','','ฝ่าย',$3::jsonb,1,false,$2::uuid)", [b.id, ids.biz, JSON.stringify(b)]);
  }
  const doc = async (id) => (await sql("select data, version from public.v2_docs where kind = 'budget' and id = $1", [id]))[0];

  const b = await chromium.launch();
  const login = async (email) => {
    const ctx = await b.newContext({ viewport: { width: 1400, height: 900 } });
    await ctx.addInitScript((cfg) => { window.PROCUREMENT_CONFIG = cfg; }, { supabaseUrl: fake.url, supabaseAnonKey: fake.anonKey });
    const p = await ctx.newPage(); p.setDefaultTimeout(6000);
    const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    const dialogs = []; p.on('dialog', (d) => { dialogs.push(d.message()); d.accept().catch(() => {}); });
    await p.goto(PAGE);
    await p.fill('[name=email]', email); await p.fill('[name=password]', 'Passw0rd1');
    await p.click('#authForm button[type=submit]');
    await p.waitForSelector('#userBtn', { state: 'visible' }); await p.waitForTimeout(1200);
    const go = async (h) => { await p.evaluate((x) => { location.hash = x; }, h); await p.waitForTimeout(900); };
    return { ctx, p, errs, dialogs, go };
  };
  const txt = (p, sel) => p.textContent(sel).then((t) => (t || '').replace(/\s+/g, ' ').trim());
  const PDF = { name: 'memo-signed.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test') };

  // ================= Business: OPEX ร่าง → Memo → แนบไฟล์ → ส่ง
  const biz = await login('biz@example.com');
  {
    const { p, go } = biz;
    await go('#/budget/od');
    ok(!(await p.$('#submitBudget [name=meetingNo]')) && !(await p.$('#submitBudget [name=meetingBy]')), 'OPEX: ไม่มีช่องกรอกเลขที่เอกสารอนุมัติ / ผู้อนุมัติเอง (ใช้ Memo แทน)');
    ok(!!(await p.$('#submitBudget a.btn[href="#/budget/od/memo"]')) && !(await p.$('#submitBudget button[type=submit]')), 'OPEX: มีลิงก์ทำ Memo · ยังไม่มีปุ่มส่งจนกว่าจะทำ Memo');
    ok(!(await p.$('.head-actions a[href="#/budget/od/form"]')) && !/พิมพ์แบบฟอร์ม/.test(await txt(p, '#app')), 'OPEX: ไม่มีปุ่ม / ข้อความพิมพ์แบบฟอร์มขออนุมัติ (ใช้ Memo แทน)');
    await go('#/budget/od/memo');
    ok(!!(await p.$('#memoDocForm')) && /ขออนุมัติงบประมาณดำเนินงาน/.test(await p.inputValue('[name=md_subject]')), 'OPEX: หน้า Memo แก้ไขได้ · เรื่องเติมให้จากงบ');
    ok(/รายการทดสอบ/.test(await txt(p, '.memo-sum')) && /107,000/.test(await txt(p, '.memo-sum')), 'OPEX: Memo แสดงรายการ + ยอดรวม VAT จากงบ');
    await p.fill('[name=md_to]', 'ผู้บริหาร\nบริษัทสมมติ');
    await p.fill('[name=md_approvers]', 'กรรมการผู้จัดการ');
    ok(!(await p.$('[name=md_cc]')) && /เอกสารแนบ/.test(await txt(p, '.memo-head')) && /รหัสงบ/.test(await txt(p, '.memo-head')), 'Memo ใหม่: หัวตารางมี "เอกสารแนบ" / "รหัสงบ" ไม่มีสำเนาถึง');
    ok(!!(await p.$('.memo-head [name=md_detail]')) && /รายละเอียดการขอใช้/.test(await txt(p, '.memo-head')), 'Memo: ใต้เรื่องมีช่องกรอก "รายละเอียดการขอใช้"');
    await p.fill('[name=md_detail]', 'ซื้อเครื่องวัดแรงดัน 2 เครื่อง\nติดตั้งภายในเดือนหน้า');
    await p.fill('[name=md_doaSize]', '0.00% (ขนาดเล็ก)'); await p.fill('[name=md_doaVersion]', '44');
    await p.fill('[name=md_doaClause]', '2.4.3.3 (2)'); await p.fill('[name=md_doaReviewer]', 'VP-FIN'); await p.fill('[name=md_doaApprover]', 'VP-FIN');
    await p.click('[data-mf-go=stay]'); await p.waitForTimeout(1200);
    const d1 = (await doc('od')).data;
    ok(d1.apprMemo.doc.doaVersion === '44' && d1.apprMemo.doc.doaReviewer === 'VP-FIN', 'Memo ใหม่: เก็บขนาดโครงการ / DOA ฉบับที่ / ข้อ / เห็นชอบโดย / อนุมัติโดย');
    ok(d1.apprMemo && /^MEMO-PBI-OP-\d{2}-001$/.test(d1.apprMemo.no) && d1.apprMemo.doc.approvers[0] === 'กรรมการผู้จัดการ', 'OPEX: บันทึก Memo ออกเลข MEMO-OP พร้อมผู้อนุมัติ');
    ok(d1.apprMemo.doc.detail === 'ซื้อเครื่องวัดแรงดัน 2 เครื่อง\nติดตั้งภายในเดือนหน้า', 'Memo: เก็บรายละเอียดการขอใช้');
    await go('#/budget/od/memo?view=1');
    ok(/กรรมการผู้จัดการ/.test(await txt(p, '.memo-doc')) && !!(await p.$('button[onclick="window.print()"]')), 'OPEX: ฉบับพิมพ์ มีปุ่มพิมพ์ / บันทึก PDF');
    const mt = await txt(p, '.memo-doc');
    ok(/รายละเอียดการขอใช้\s*ซื้อเครื่องวัดแรงดัน 2 เครื่อง\s*ติดตั้งภายในเดือนหน้า/.test(mt) && !(await p.$('.memo-doc [name=md_detail]')), 'ฉบับพิมพ์: แสดงรายละเอียดการขอใช้ใต้เรื่อง');
    ok(/ฉบับที่ 44/.test(mt) && /ข้อ 2\.4\.3\.3 \(2\)/.test(mt) && /เห็นชอบโดย VP-FIN และ อนุมัติโดย VP-FIN/.test(mt) && /รวมภาษีมูลค่าเพิ่ม 7% แล้ว/.test(mt) && /☐ เห็นชอบ/.test(mt), 'Memo ใหม่: ฉบับพิมพ์แสดง DOA / เห็นชอบโดย-อนุมัติโดย / ยอดรวม VAT / ช่องเห็นชอบของผู้ทบทวน');
    await go('#/budget/od');
    ok(!!(await p.$('.head-actions a[href="#/budget/od/memo"]')), 'OPEX: ทำ Memo แล้ว หัวหน้ามีปุ่ม Memo ขออนุมัติงบ');
    ok(await p.$eval('#submitBudget button[type=submit]', (e) => e.disabled), 'OPEX: ทำ Memo แล้วแต่ยังไม่แนบไฟล์ที่เซ็น → ส่งไม่ได้');
    await p.setInputFiles('#budgetFiles', PDF); await p.waitForTimeout(1500);
    ok((await doc('od')).data.attachments.length === 1, 'OPEX: แนบไฟล์ Memo ที่เซ็นแล้ว');
    ok(!(await p.$eval('#submitBudget button[type=submit]', (e) => e.disabled)), 'OPEX: Memo + ไฟล์ครบ → ส่งได้');
    await p.click('#submitBudget button[type=submit]'); await p.waitForTimeout(1500);
    const d2 = (await doc('od')).data;
    ok(d2.state === 'review' && d2.meeting.no === d2.apprMemo.no && d2.meeting.by === 'กรรมการผู้จัดการ', 'OPEX: ส่งผู้คุมงบ → รอตรวจ (เติมเลขที่ Memo / ผู้อนุมัติลงข้อมูลหลักฐาน)');
  }

  // ================= ผู้คุมงบ: เปิด Memo ดู แล้วตรวจผ่าน
  {
    const { p, go } = await login('ctrl@example.com');
    await go('#/budget/od');
    ok(/Memo เลขที่ MEMO-PBI-OP-\d{2}-001/.test(await txt(p, '#app')) && !!(await p.$('a[href="#/budget/od/memo?view=1"]')), 'ผู้คุมงบ: เห็นเลขที่ Memo + ลิงก์เปิด Memo');
    await go('#/budget/od/memo?view=1');
    ok(/กรรมการผู้จัดการ/.test(await txt(p, '.memo-doc')) && !(await p.$('#memoDocForm')), 'ผู้คุมงบ: เปิด Memo ดูได้ (อ่านอย่างเดียว)');
    await go('#/budget/od');
    ok(/ตรวจ Memo ขออนุมัติงบ/.test(await txt(p, '.decision')), 'ผู้คุมงบ: การ์ดตรวจเป็น "ตรวจ Memo ขออนุมัติงบ"');
    await p.click('#verifyBudget [data-verify=active]'); await p.waitForTimeout(1500);
    ok((await doc('od')).data.state === 'active', 'ผู้คุมงบ: ตรวจผ่าน → งบ OPEX เปิดใช้');
  }

  // ================= CAPEX ที่ Business เริ่มขอเอง: เอกสารสรุปรายการที่ขอ
  {
    const { p, go, errs } = biz;
    await go('#/budget/cd');
    ok(!!(await p.$('.alert.info a[href="#/budget/cd/form"]')) && !!(await p.$('#submitBudget [name=meetingNo]')), 'CAPEX: มีปุ่มสรุปรายการที่ขอ (PDF) · ยังใช้ฟอร์มมติที่ประชุมเดิม');
    await go('#/budget/cd/form');
    const t = await txt(p, '.doc');
    ok(/รายการทดสอบ/.test(t) && /100,000/.test(t) && /7,000/.test(t) && /107,000/.test(t), 'CAPEX: เอกสารสรุปแสดงรายการ ก่อน VAT / VAT / รวม และยอดรวม');
    ok(/หนึ่งแสน/.test(t) && !!(await p.$('button[onclick="window.print()"]')), 'CAPEX: เอกสารมียอดเป็นตัวอักษร + ปุ่มดาวน์โหลด / พิมพ์ (PDF)');
    ok(biz.errs.length === 0, 'ไม่มี JS error: ' + biz.errs.join(' | '));
  }

  await b.close(); await fake.close();
  console.log(fail ? 'FAILED ' + fail + ' (passed ' + pass + ')' : 'WEB OPEX MEMO OK (' + pass + ')');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
