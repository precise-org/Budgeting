/*
 * ทดสอบ (หน้าเว็บจริง ↔ Supabase จำลอง ↔ Postgres · เปิดกฎฐานข้อมูล):
 *   ผู้คุมงบแก้ข้อมูลงบที่เปิดใช้แล้ว + โอนงบให้ Business คนอื่น → ใบเบิกเดิมย้ายตาม · เจ้าของใหม่เห็นใบเบิกเดิม
 *   งบที่ยังไม่มีเจ้าของในระบบ (Import ใส่ชื่อเป็นข้อความ): ช่องเจ้าของงบมีให้เลือก → หน่วยงานขึ้นตามเจ้าของ → โอนได้
 *   จัดซื้อแก้ / ลบ PR/PO ที่ตัวเองบันทึก (ก่อนปิดยอด) · ไม่เห็นปุ่มกับ PO ของคนอื่น
 *   PGDATABASE=sp node web_transfer.js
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
  const ids = {};
  const mk = async (k, email, name, role, dept) => {
    const u = await fake.admin('user', { email, password: 'Passw0rd1' });
    await sql("insert into public.v2_profiles (id, email, name, role, companies, company, departments, department, password_set_at) values ($1,$2,$3,$4,$7,'PBI',$5,$6,now())",
      [u.id, email, name, role, dept ? [dept] : [], dept || '', role === 'business' ? ['PBI', 'PCC'] : ['PBI']]); // Business: บริษัทที่มีสิทธิ์ PBI + PCC
    ids[k] = u.id;
  };
  await mk('biz', 'biz@example.com', 'บิสเดิม', 'business', 'ฝ่ายเก่า');
  await mk('biz2', 'biz2@example.com', 'บิสใหม่', 'business', 'ฝ่ายใหม่');
  await mk('ctrl', 'ctrl@example.com', 'คุมงบ', 'controller');
  await sql("update public.v2_profiles set companies = '{PBI,PCC}' where id = $1::uuid", [ids.ctrl]); // ผู้คุมงบดูแล 2 บริษัท — ย้ายงบข้ามบริษัทได้
  await mk('pur', 'pur@example.com', 'จัดซื้อ', 'purchasing');
  await sql("insert into public.v2_master (key, items) values ('departments', $1)", [JSON.stringify([{ name: 'ฝ่ายเก่า', company: 'PBI' }, { name: 'ฝ่ายใหม่', company: 'PCC' }])]);
  await sql("insert into public.v2_master (key, items) values ('listGroups', $1)", [JSON.stringify([{ name: 'กลุ่ม A' }, { name: 'กลุ่ม B' }])]);
  await sql("insert into public.v2_master (key, items) values ('companies', $1)", [JSON.stringify([{ code: 'PBI', name: 'บริษัท ก' }, { code: 'PCC', name: 'บริษัท ข' }, { code: 'PXX', name: 'บริษัทที่ไม่ได้ดูแล' }])]);

  const now = new Date().toISOString(); const year = new Date().getFullYear();
  const budget = { id: 'ca', type: 'CAPEX', code: 'CPX-1', name: 'งบเดิม', company: 'PBI', fiscalYear: year, department: 'ฝ่ายเก่า', ownerId: ids.biz, structure: 'items', state: 'active',
    items: [{ id: 'cai', code: 'CPX-1-01', name: 'รายการ', qty: '', unit: '', amount: 100000, vat: 0 }], history: [], attachments: [], meeting: { no: 'มติ 1' }, createdBy: ids.biz, createdAt: now,
    financeOwner: '', submittedAt: now, revisions: [{ no: 0, at: now, by: ids.ctrl, note: '', total: 100000, items: [] }], activatedAt: now };
  await sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('budget','ca','PBI',$1::text,'','','ฝ่ายเก่า',$2::jsonb,1,false,$1::uuid)", [ids.biz, JSON.stringify(budget)]);
  // งบที่ยังไม่มีเจ้าของในระบบ (ชื่อจากไฟล์ Import)
  const noOwner = Object.assign({}, budget, { id: 'cn', code: 'CPX-NO', name: 'งบไม่มีเจ้าของ', ownerId: '', ownerName: 'คุณนำเข้า', department: '',
    items: [{ id: 'cni', code: 'CPX-NO-01', name: 'รายการ', qty: '', unit: '', amount: 50000, vat: 0 }] });
  await sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('budget','cn','PBI','','','','',$1::jsonb,1,false,$2::uuid)", [JSON.stringify(noOwner), ids.ctrl]);
  const req = (id, status, cuts) => ({ id, no: 'REQ-' + id, docNo: 'CAPEX-2026-' + id, budgetId: 'ca', type: 'CAPEX', itemId: 'cai', useType: 'prpo', requesterId: ids.biz, createdAt: now, status, cutRule: 2,
    purpose: 'ทดสอบ', payee: 'ผู้รับเงิน', lines: [{ itemId: 'cai', description: 'รายการ', amountBeforeVat: 5000, vat: 0, amount: 5000, supplier: 'ผู้รับเงิน' }], amountBeforeVat: 5000, vat: 0, amount: 5000,
    paymentPlan: { mode: 'single', installments: [] }, paymentTerms: 'จ่ายครั้งเดียว', payments: [], cuts, attachments: [], history: [], events: [],
    steps: [{ key: 'ctl', label: 'ผู้คุมงบตรวจสอบ', role: 'controller', status: 'approved' }] });
  const po = (id, by, amount, poNo) => ({ id, kind: 'po', date: now.slice(0, 10), amount, note: '', by, at: now, attachments: [], asset: 0, expense: 0, prNo: 'PR-' + poNo, poNo });
  await sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('request','rq','PBI',$1::text,$1::text,'ca','ฝ่ายเก่า',$2::jsonb,1,false,$1::uuid)",
    [ids.biz, JSON.stringify(req('rq', 'approved', [po('x1', ids.pur, 2000, 'P-OWN'), po('x2', ids.ctrl, 1000, 'P-OTHER')]))]);

  const b = await chromium.launch();
  const open = async (email) => {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.addInitScript((cfg) => { window.PROCUREMENT_CONFIG = cfg; }, { supabaseUrl: fake.url, supabaseAnonKey: fake.anonKey });
    const p = await ctx.newPage(); p.setDefaultTimeout(6000); p.errs = [];
    p.on('pageerror', (e) => p.errs.push(e.message)); p.on('dialog', (d) => d.accept());
    await p.goto(PAGE); await p.fill('[name=email]', email); await p.fill('[name=password]', 'Passw0rd1');
    await p.click('#authForm button[type=submit]'); await p.waitForSelector('#userBtn', { state: 'visible' }); await p.waitForTimeout(1000);
    return p;
  };
  const go = async (p, h) => { await p.evaluate((x) => { location.hash = x; }, h); await p.waitForTimeout(700); };
  const doc = async (kind, id) => (await sql('select owner_id, department, company, data from public.v2_docs where kind=$1 and id=$2', [kind, id]))[0];

  // ---- จัดซื้อ: แก้ / ลบ PO ของตัวเอง
  const pur = await open('pur@example.com');
  await go(pur, '#/request/rq');
  ok((await pur.$$('[data-cut-edit]')).length === 1, 'purchasing sees edit button only on own PO');
  await pur.click('[data-cut-edit="x1"]');
  ok(await pur.inputValue('#cutForm [name=poNo]') === 'P-OWN', 'edit form prefilled');
  await pur.fill('#cutForm [name=poNo]', 'P-FIXED'); await pur.fill('#cutForm [name=amount]', '2500');
  // PO เดิมที่ยังไม่มีไฟล์ = แก้ไขต้องแนบไฟล์ PO (บังคับแนบ)
  await pur.setInputFiles('#cutForm [name=files]', { name: 'po.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64') });
  await pur.click('#cutForm button[type=submit]'); await pur.waitForTimeout(1200);
  let rq = (await doc('request', 'rq')).data;
  const x1 = rq.cuts.find((c) => c.id === 'x1');
  ok(x1 && x1.poNo === 'P-FIXED' && x1.amount === 2500 && x1.editedAt && rq.poNo.includes('P-FIXED'), 'PO edited on server: ' + JSON.stringify(x1 && { poNo: x1.poNo, amount: x1.amount }));
  await pur.click('[data-cut-del="x1"]'); await pur.waitForTimeout(1200);
  rq = (await doc('request', 'rq')).data;
  ok(rq.cuts.length === 1 && rq.cuts[0].id === 'x2', 'own PO deleted, other PO kept');
  ok(!pur.errs.length, 'purchasing page errors: ' + pur.errs.join(' | '));

  // ---- ผู้คุมงบ: แก้ข้อมูล + โอนงบ
  const ctl = await open('ctrl@example.com');
  await go(ctl, '#/budget/ca');
  ok(!!(await ctl.$('a[href="#/budget/ca/info"]')) && /แก้ไขงบ/.test(await ctl.textContent('a[href="#/budget/ca/info"]')), 'controller has "แก้ไขงบ" button');
  await go(ctl, '#/budget/ca/info');
  // หน้าตาเดียวกับฟอร์มสร้างงบ · Item / วงเงินแสดงอย่างเดียว · ช่องชื่อ "เจ้าของงบ"
  ok(!!(await ctl.$('#budgetInfoForm.budget-form .form-section .step')) && !(await ctl.$('#budgetInfoForm .item-table input')) && /CPX-1-01/.test(await ctl.textContent('#budgetInfoForm .item-table')),
    'edit page uses the budget form layout with read-only items');
  if (process.env.SHOT_DIR) await ctl.screenshot({ path: process.env.SHOT_DIR + '/budget_info.png', fullPage: true }); // ภาพหน้าจอไว้ตรวจหน้าตา (ไม่บังคับ)
  const labels = await ctl.$$eval('#budgetInfoForm label.field > span', (e) => e.map((x) => x.textContent.trim()));
  ok(labels.includes('เจ้าของงบ') && labels.includes('บริษัท') && labels.includes('หน่วยงานของงบ') && !/โอนงบ/.test(await ctl.textContent('#budgetInfoForm')), 'field named เจ้าของงบ (no โอนงบ section): ' + labels.join(' | '));
  const copt = await ctl.$$eval('#budgetInfoForm [name=company] option', (e) => e.map((x) => x.value));
  ok(JSON.stringify(copt) === '["PBI","PCC"]', 'company list = companies the controller manages: ' + copt.join());
  await ctl.fill('#budgetInfoForm [name=name]', 'งบชื่อใหม่');
  await ctl.fill('#budgetInfoForm [name=code]', 'CPX-1A');
  await ctl.fill('#budgetInfoForm [name=fiscalYear]', String(year + 1));
  await ctl.selectOption('#budgetInfoForm [name=company]', 'PCC');
  await ctl.selectOption('#budgetInfoForm [name=listGroup]', 'กลุ่ม B');
  await ctl.fill('#budgetInfoForm [name=meetingNo]', 'มติ 2');
  // เลือกเจ้าของงบก่อน → หน่วยงาน / บริษัทของงบเหลือเฉพาะที่เจ้าของงบได้รับสิทธิ์
  const oopt = await ctl.$$eval('#budgetInfoForm [name=ownerId] option', (e) => e.map((x) => x.value).filter(Boolean));
  ok(oopt.includes(ids.biz) && oopt.includes(ids.biz2) && !oopt.includes(ids.ctrl), 'owner list = every Business: ' + oopt.length);
  const dold = await ctl.$$eval('#budgetInfoForm [name=department] option', (e) => e.map((x) => x.value).filter(Boolean));
  ok(JSON.stringify(dold) === '["ฝ่ายเก่า"]', 'department list = the current owner granted departments: ' + dold.join());
  await ctl.selectOption('#budgetInfoForm [name=ownerId]', ids.biz2);
  const dnew = await ctl.$$eval('#budgetInfoForm [name=department] option', (e) => e.map((x) => x.value).filter(Boolean));
  ok(JSON.stringify(dnew) === '["ฝ่ายใหม่"]', 'department list follows the new owner: ' + dnew.join());
  await ctl.selectOption('#budgetInfoForm [name=department]', 'ฝ่ายใหม่');
  await ctl.click('#budgetInfoForm button[type=submit]'); await ctl.waitForTimeout(1500);
  const bd = await doc('budget', 'ca');
  ok(bd.data.name === 'งบชื่อใหม่' && bd.data.code === 'CPX-1A' && bd.data.fiscalYear === year + 1 && bd.data.company === 'PCC' && bd.data.listGroup === 'กลุ่ม B' && bd.data.meeting.no === 'มติ 2'
    && bd.data.ownerId === ids.biz2 && bd.data.department === 'ฝ่ายใหม่' && bd.owner_id === ids.biz2 && bd.company === 'PCC' && bd.data.items.length === 1 && bd.data.items[0].amount === 100000,
    'budget edit + owner change saved (items untouched): ' + JSON.stringify({ name: bd.data.name, code: bd.data.code, co: bd.company, owner: bd.data.ownerId === ids.biz2, dept: bd.data.department }));
  const rd = await doc('request', 'rq');
  ok(rd.owner_id === ids.biz2 && rd.department === 'ฝ่ายใหม่' && rd.company === 'PCC', 'existing request moved to new owner/department/company: ' + JSON.stringify({ co: rd.company, dept: rd.department }));
  // งบที่ยังไม่มีเจ้าของ: มีช่องว่างให้เลือก (ไม่แสดงคนแรกแบบไม่ได้เลือกจริง) → เลือกแล้วหน่วยงานขึ้น → บันทึกได้
  await go(ctl, '#/budget/cn/info');
  ok(await ctl.inputValue('#budgetInfoForm [name=ownerId]') === '' && await ctl.inputValue('#budgetInfoForm [name=department]') === '', 'no-owner budget: department / owner start empty');
  await ctl.selectOption('#budgetInfoForm [name=department]', 'ฝ่ายใหม่');
  await ctl.selectOption('#budgetInfoForm [name=ownerId]', ids.biz2);
  await ctl.click('#budgetInfoForm button[type=submit]'); await ctl.waitForTimeout(1500);
  const cn = await doc('budget', 'cn');
  ok(cn.owner_id === ids.biz2 && cn.data.ownerId === ids.biz2 && cn.data.department === 'ฝ่ายใหม่' && cn.department === 'ฝ่ายใหม่' && !cn.data.ownerName
    && /คุณนำเข้า → บิสใหม่/.test(JSON.stringify(cn.data.history)), 'no-owner budget assigned on server: ' + JSON.stringify({ owner: cn.owner_id === ids.biz2, dept: cn.department }));
  ok(!ctl.errs.length, 'controller page errors: ' + ctl.errs.join(' | '));

  // ---- เจ้าของงบคนใหม่เห็นงบและใบเบิกเดิม
  const nb = await open('biz2@example.com');
  await go(nb, '#/request/rq');
  ok(/REQ-rq/.test(await nb.textContent('#app')), 'new owner opens the old request');
  ok(!nb.errs.length, 'new owner page errors: ' + nb.errs.join(' | '));

  console.log('pass', pass, 'fail', fail);
  await b.close(); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
