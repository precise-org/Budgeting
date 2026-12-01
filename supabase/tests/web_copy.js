/*
 * ทดสอบ "คัดลอกเป็นงบใหม่" ของงบ OPEX บนหน้าเว็บจริง (Playwright ↔ fake-supabase ↔ Postgres จริง · เปิดกฎฐานข้อมูล):
 *   - Business เจ้าของงบ: คัดลอกทุกอย่าง (Item หลัก + Item ย่อย + วงเงิน + GL + ข้อมูลโครงการ / Priority / ปีงบ) เป็นงบร่างทันที
 *     รหัสโครงการเติม -COPY · ไม่ติดหลักฐานอนุมัติ / ไฟล์แนบ / Plan Cashflow · ต้องกด "บันทึกและสร้างงบ" ผ่านฟอร์มก่อนส่ง
 *   - แก้รหัสในฟอร์มแล้วบันทึก: Item ย่อยยังอยู่ครบ
 *   - คัดลอกจากแผง "คัดลอกจากงบที่มีอยู่" ในหน้าสร้างงบ ก็ได้งบร่างเหมือนกัน (รหัส -COPY2)
 *   - ผู้คุมงบ: ปุ่มคัดลอกยังเปิดฟอร์มสร้างงบ (ลงงบให้ Business) ไม่สร้างร่าง
 *   PGDATABASE=sp node web_copy.js     (ฐานข้อมูลต้องรัน shim.sql + schema_v2.sql + schema_v2b.sql แล้ว)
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
  await sql(`insert into public.v2_master (key, items) values ('companies', '[{"code":"PBI","name":"บริษัทสมมติ"}]'), ('departments', '[{"name":"ฝ่าย","company":"PBI"}]')`);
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
  const src = {
    id: 'osrc', type: 'CBS', code: 'OPX-SRC', name: 'งบต้นแบบ', company: 'PBI', fiscalYear: year, department: 'ฝ่าย', ownerId: ids.biz, structure: 'items', state: 'active',
    note: 'หมายเหตุต้นแบบ', priorityGroup: '', priorityReason: 'เหตุผลต้นแบบ', financeOwner: 'คุณการเงิน',
    items: [
      { id: 'si1', code: '1', name: 'ค่าเช่าซอฟต์แวร์', qty: '12', unit: 'เดือน', amount: 60000, vat: 0, glCode: '510101', glName: 'ค่าซอฟต์แวร์' },
      { id: 'si11', code: '1.1', name: 'ระบบบัญชี', qty: '', unit: '', amount: 40000, vat: 0, glCode: '', glName: '' },
      { id: 'si12', code: '1.2', name: 'ระบบ HR', qty: '', unit: '', amount: 20000, vat: 0, glCode: '', glName: '' },
      { id: 'si2', code: '2', name: 'ค่าอบรม', qty: '2', unit: 'หลักสูตร', amount: 40000, vat: 0, glCode: '520202', glName: 'ค่าฝึกอบรม' }
    ],
    history: [{ at: now, by: ids.ctrl, action: 'ผู้คุมงบตรวจผ่าน', note: '' }], attachments: [{ id: 'f1', name: 'อนุมัติ.pdf', size: 10, type: 'application/pdf' }],
    meeting: { no: 'EXEC-01', date: '2026-01-01', note: '', by: 'ผู้บริหาร' }, cashflow: { si1: { [year + '-01']: 5000 } },
    createdBy: ids.biz, createdAt: now, submittedAt: now, revisions: [{ no: 0, at: now, by: ids.ctrl, note: '', total: 100000, items: [] }], activatedAt: now, activatedBy: ids.ctrl
  };
  await sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('budget','osrc','PBI',$1::text,'','','ฝ่าย',$2::jsonb,1,false,$1::uuid)", [ids.biz, JSON.stringify(src)]);
  const docByCode = async (code) => { const r = await sql("select data, deleted from public.v2_docs where kind = 'budget' and data ->> 'code' = $1", [code]); return r[0]; };

  const b = await chromium.launch();
  const login = async (email) => {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.addInitScript((cfg) => { window.PROCUREMENT_CONFIG = cfg; }, { supabaseUrl: fake.url, supabaseAnonKey: fake.anonKey });
    const p = await ctx.newPage(); p.setDefaultTimeout(6000);
    const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('dialog', (d) => d.accept());
    await p.goto(PAGE);
    await p.fill('[name=email]', email); await p.fill('[name=password]', 'Passw0rd1');
    await p.click('#authForm button[type=submit]');
    await p.waitForSelector('#userBtn', { state: 'visible' }); await p.waitForTimeout(1200);
    const go = async (h) => { await p.evaluate((x) => { location.hash = x; }, h); await p.waitForTimeout(900); };
    return { ctx, p, errs, go };
  };

  // ---- Business: ปุ่มคัดลอกในหน้างบ → งบร่างทันที
  {
    const { ctx, p, errs, go } = await login('biz@example.com');
    await go('#/budget/osrc');
    ok(!!(await p.$('#copyOpexDraft')), 'biz: หน้างบ OPEX มีปุ่มคัดลอกเป็นงบใหม่ (สร้างร่าง)');
    await p.click('#copyOpexDraft'); await p.waitForTimeout(2200);
    ok(/#\/budget\/[^/]+\/edit$/.test(await p.evaluate(() => location.hash)), 'biz: คัดลอกแล้วไปหน้าแก้ไขร่าง — ได้ ' + (await p.evaluate(() => location.hash)));
    const d = await docByCode('OPX-SRC-COPY');
    ok(!!d, 'biz: มีงบร่าง OPX-SRC-COPY บนเซิร์ฟเวอร์');
    if (d) {
      const x = d.data;
      ok(x.state === 'draft' && x.incomplete === true && x.copiedFrom === 'OPX-SRC', 'biz: สถานะร่าง (ยังไม่ผ่านฟอร์ม) และจำว่าคัดลอกจาก OPX-SRC ' + JSON.stringify([x.state, x.incomplete, x.copiedFrom]));
      ok(x.items.length === 4 && JSON.stringify(x.items.map((it) => it.code)) === '["1","1.1","1.2","2"]', 'biz: Item หลัก + Item ย่อยครบ 4 รายการ ' + JSON.stringify(x.items.map((it) => it.code)));
      ok(x.items.find((it) => it.code === '1').glCode === '510101' && x.items.find((it) => it.code === '2').glName === 'ค่าฝึกอบรม', 'biz: GL ติดมาด้วย');
      ok(x.items.find((it) => it.code === '1.1').amount === 40000 && !x.items.some((it) => ['si1', 'si11', 'si12', 'si2'].includes(it.id)), 'biz: วงเงิน Item ย่อยติดมา และ Item ได้ id ใหม่');
      ok(x.name === 'งบต้นแบบ' && x.fiscalYear === year && x.note === 'หมายเหตุต้นแบบ' && x.priorityReason === 'เหตุผลต้นแบบ' && x.financeOwner === 'คุณการเงิน' && x.department === 'ฝ่าย', 'biz: ข้อมูลโครงการ / ปีงบ / Priority ติดมา');
      ok(!(x.attachments || []).length && !x.meeting && !x.cashflow && !(x.revisions || []).length && !x.activatedAt && (x.history || []).length === 1, 'biz: ไม่ติดหลักฐานอนุมัติ / ไฟล์แนบ / Plan Cashflow / ประวัติเดิม');
    }
    // หน้างบร่าง: แจ้งว่าคัดลอกมา ต้องผ่านฟอร์มก่อนส่ง
    const draftId = (await p.evaluate(() => location.hash)).split('/')[2];
    await go('#/budget/' + draftId);
    ok(/ร่างนี้คัดลอกมาจาก OPX-SRC/.test(await p.textContent('#app')) && !(await p.$('#submitBudget')), 'biz: หน้างบร่างแจ้งว่าคัดลอกมา และยังส่งให้ผู้คุมงบไม่ได้จนกว่าจะผ่านฟอร์ม');
    // แก้รหัสในฟอร์มแล้ว "บันทึกและสร้างงบ" → Item ย่อยยังอยู่
    await go('#/budget/' + draftId + '/edit');
    await p.fill('#budgetForm [name=code]', 'OPX-NEW');
    await p.click('#budgetForm button[data-action="create"]'); await p.waitForTimeout(2200);
    const n = await docByCode('OPX-NEW');
    ok(!!n && n.data.incomplete === false && n.data.items.length === 4 && n.data.state === 'draft', 'biz: แก้รหัสแล้วบันทึกผ่านฟอร์ม — ยังเป็นร่าง กรอกครบ Item ย่อยอยู่ครบ ' + JSON.stringify(n && [n.data.incomplete, n.data.items.length, n.data.state]));
    await go('#/budget/' + draftId);
    ok(!!(await p.$('#submitBudget')), 'biz: หลังผ่านฟอร์ม แนบเอกสาร / ส่งให้ผู้คุมงบตรวจได้');
    // แผงคัดลอกในหน้าสร้างงบ → ร่างเหมือนกัน (รหัส OPX-SRC-COPY2 เพราะ -COPY ถูกเปลี่ยนเป็น OPX-NEW แล้ว → ได้ -COPY อีกครั้ง)
    await go('#/budget/new');
    await p.click('#copyToggle').catch(() => {});
    await p.selectOption('#copyFrom', 'osrc'); await p.click('#copyBtn'); await p.waitForTimeout(2200);
    const c2 = await docByCode('OPX-SRC-COPY');
    ok(!!c2 && c2.data.state === 'draft' && c2.data.items.length === 4, 'biz: คัดลอกจากแผงในหน้าสร้างงบ ได้งบร่าง OPX-SRC-COPY');
    ok(errs.length === 0, 'biz: ไม่มี JS error ' + errs.join('|'));
    await ctx.close();
  }
  // ---- ผู้คุมงบ: ยังเปิดฟอร์ม (ลงงบให้ Business)
  {
    const { ctx, p, errs, go } = await login('ctrl@example.com');
    await go('#/budget/osrc');
    ok(!(await p.$('#copyOpexDraft')) && !!(await p.$('a[href="#/budget/new?copy=osrc"]')), 'ctrl: ปุ่มคัดลอกเปิดฟอร์มสร้างงบ ไม่สร้างร่าง');
    ok(errs.length === 0, 'ctrl: ไม่มี JS error ' + errs.join('|'));
    await ctx.close();
  }
  await b.close(); await fake.close();
  console.log('pass', pass, 'fail', fail);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
