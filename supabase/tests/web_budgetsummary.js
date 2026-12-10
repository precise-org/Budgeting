/*
 * ทดสอบหน้า "สรุปการใช้งบประมาณ" (#/budget-summary) บนหน้าเว็บจริง
 *   - ปุ่ม "สรุปการใช้งบ" ที่หน้างบประมาณ · ตาราง บริษัท → หน่วยงาน → งบ · เฉพาะงบที่เปิดใช้แล้ว / ปิดงบ
 *   - เลือกบริษัท / หน่วยงานได้หลายรายการ · ตัวเลือกมาจากงบที่มีสิทธิ์ดูเท่านั้น
 *     ผู้คุมงบ = ทุกหน่วยงานในบริษัทที่ดูแล · Business = ทุกงบของหน่วยงานตัวเอง (v2_summary_load · v38 หน้ารายการงบก็เห็นงบของหน่วยงานเดียวกันแล้ว)
 *   - รายการดำเนินการของงบ (แสดงใต้ทุกงบตลอด): เปิดใช้งบ / ปรับเพิ่ม / ปรับลด / เบิกใช้ + คงเหลือสะสม · ใบเบิกของคนอื่นแบบย่อ
 *   - ยอด: งบที่เปิดใช้ (ฉบับแรก) · การปรับปรุงงบ · งบที่ใช้ได้ · งบใช้แล้ว (ตัด + จอง) · คงเหลือ
 *   PGDATABASE=<db> node web_budgetsummary.js   (ฐานข้อมูลต้องรัน shim.sql + schema_v2_all.sql แล้ว)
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
  await sql(`insert into public.v2_master (key, items) values ('companies', '[{"code":"PBI","name":"บริษัทสมมติ"},{"code":"OTH","name":"บริษัทอื่น"},{"code":"ZZZ","name":"บริษัทนอกสิทธิ์"}]'),
    ('departments', '[{"code":"D1","name":"ฝ่ายหนึ่ง"},{"code":"D2","name":"ฝ่ายสอง"}]')`);
  const ids = {};
  const mk = async (k, email, name, role, cos, dept) => {
    const u = await fake.admin('user', { email, password: 'Passw0rd1' });
    await sql("insert into public.v2_profiles (id, email, name, role, company, companies, department, departments, password_set_at) values ($1,$2,$3,$4,$5,$6,$7,$8,now())",
      [u.id, email, name, role, cos[0], cos, dept, [dept]]);
    ids[k] = u.id;
  };
  await mk('biz', 'biz@example.com', 'บิส', 'business', ['PBI', 'OTH'], 'D1');
  await mk('biz2', 'biz2@example.com', 'บิสสอง', 'business', ['PBI', 'ZZZ'], 'D2');
  await mk('ctrl', 'ctrl@example.com', 'คุมงบ', 'controller', ['PBI', 'OTH'], 'D1');

  const now = new Date().toISOString();
  const FY = new Date().getFullYear();
  // [id, บริษัท, หน่วยงาน, เจ้าของ, สถานะ, วงเงินปัจจุบัน, วงเงินตอนเปิดใช้, ปีงบ]
  const BUDS = [
    ['ta', 'PBI', 'D1', 'biz', 'active', 60000, 50000, FY],
    ['tb', 'PBI', 'D2', 'biz2', 'closed', 30000, 30000, FY],
    ['tc', 'OTH', 'D1', 'biz', 'active', 20000, 25000, FY],
    ['td', 'ZZZ', 'D2', 'biz2', 'active', 70000, 70000, FY],
    ['te', 'PBI', 'D1', 'biz', 'draft', 90000, 0, FY],
    ['tf', 'PBI', 'D1', 'biz', 'active', 10000, 10000, FY - 1],
    ['tg', 'PBI', 'D1', 'biz2', 'active', 40000, 40000, FY] // งบของ biz2 ในหน่วยงาน D1 → biz (D1) เห็นในหน้าสรุป
  ];
  const day = (n) => new Date(Date.now() - n * 864e5).toISOString();
  for (const [id, co, dept, owner, state, total, opened, fy] of BUDS) {
    const live = state === 'active' || state === 'closed';
    const data = {
      id, type: 'CAPEX', code: 'CPX-' + id.toUpperCase(), name: 'งบทดสอบ ' + id, company: co, fiscalYear: fy, department: dept, ownerId: ids[owner], structure: 'items', state,
      items: [{ id: id + 'i', code: 'C-01', name: 'รายการ', qty: '1', unit: 'งาน', amount: total, vat: 0 }], history: [], attachments: [], meeting: {}, createdBy: ids.ctrl, createdAt: now,
      submittedAt: now, setup: true, revisions: !live ? [] : [{ no: 0, at: day(3), by: ids.ctrl, note: 'เปิดใช้งบตามมติ', total: opened, items: [] }]
        .concat(total !== opened ? [{ no: 1, at: day(2), by: ids.ctrl, note: total > opened ? 'เพิ่มงบตามมติที่ 2' : 'โยกงบไปงบอื่น', total, items: [] }] : [])
        // ta: โยกงบภายในโครงการ วงเงินรวมเท่าเดิม → ไม่ต้องขึ้นในลิสรายการ
        .concat(id === 'ta' ? [{ no: 2, at: day(1), by: ids.ctrl, note: 'โยกงบภายในโครงการ', total, items: [] }] : []),
      cashflow: { [now.slice(0, 7)]: total }
    };
    if (live) Object.assign(data, { activatedAt: now, activatedBy: ids.ctrl });
    if (state === 'closed') Object.assign(data, { closedAt: now, closedBy: ids.ctrl, closeNote: 'จบโครงการ', closeAssets: [] });
    await sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('budget',$1,$2,$3::text,'','',$4,$5::jsonb,1,false,$3::uuid)",
      [id, co, ids[owner], dept, JSON.stringify(data)]);
  }
  // คำขอรอตรวจในงบ ta 1,000 → จองไว้ (นับเป็นงบใช้แล้ว)
  const rq = { id: 'rq1', no: 'REQ-rq1', docNo: '', budgetId: 'ta', type: 'CAPEX', itemId: 'tai', useType: 'direct', requesterId: ids.biz, createdAt: now, status: 'pending', cutRule: 1, purpose: 'ทดสอบ', payee: 'ผู้รับเงิน',
    lines: [{ itemId: 'tai', description: 'รายการ', amountBeforeVat: 1000, vat: 0, amount: 1000, supplier: 'ผู้รับเงิน' }], amountBeforeVat: 1000, vat: 0, amount: 1000,
    paymentPlan: { mode: 'single', installments: [] }, paymentTerms: 'จ่ายครั้งเดียว', payments: [], cuts: [], attachments: [], history: [], events: [], steps: [{ key: 'ctl', label: 'ผู้คุมงบตรวจสอบ', role: 'controller', status: 'waiting' }] };
  await sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('request','rq1','PBI',$1::text,$1::text,'ta','D1',$2::jsonb,1,false,$1::uuid)", [ids.biz, JSON.stringify(rq)]);
  // ใบเบิกของ biz2 ในงบ tg 2,000 (biz เห็นแบบย่อ: เลขที่ / วัตถุประสงค์ / ยอด — ไม่มีลิงก์)
  const rq2 = Object.assign(JSON.parse(JSON.stringify(rq)), { id: 'rq2', no: 'REQ-rq2', budgetId: 'tg', itemId: 'tgi', requesterId: ids.biz2, purpose: 'ซื้อของ biz2', amount: 2000, amountBeforeVat: 2000,
    lines: [{ itemId: 'tgi', description: 'รายการ', amountBeforeVat: 2000, vat: 0, amount: 2000, supplier: 'ผู้รับเงิน' }] });
  await sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('request','rq2','PBI',$1::text,$1::text,'tg','D1',$2::jsonb,1,false,$1::uuid)", [ids.biz2, JSON.stringify(rq2)]);

  const txt = (p, sel) => p.textContent(sel).then((t) => (t || '').replace(/\s+/g, ' ').trim());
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
  const rows = (p) => p.$$eval('#bsTable tbody tr', (trs) => trs.filter((tr) => !tr.hidden).map((tr) => ({ cls: tr.className, cells: Array.from(tr.cells).map((td) => td.textContent.replace(/\s+/g, ' ').trim()) })));
  const budRows = async (p) => (await rows(p)).filter((r) => r.cls.includes('bud-row')).map((r) => r.cells[0].split(' ')[0]);
  const opts = (p, key) => p.$$eval('[data-bs-pick="' + key + '"] [data-bs-val]', (bs) => bs.map((x) => x.dataset.bsVal));
  const openPick = async (p, key) => { await p.click('[data-bs-pick="' + key + '"] .bud-pick-btn'); await p.waitForTimeout(150); };
  const pickVal = async (p, key, v) => { await p.click('[data-bs-pick="' + key + '"] [data-bs-val="' + v + '"]'); await p.waitForTimeout(150); };
  const ledRows = (p, id) => p.$$eval('#bsTable tr.led-row[data-bud="' + id + '"]', (trs) => trs.filter((tr) => !tr.hidden).map((tr) => [tr.title].concat(Array.from(tr.cells).slice(1).map((td) => td.textContent.replace(/\s+/g, ' ').trim()))));
  const foot = (p) => p.$$eval('#bsTable tfoot tr:first-child td', (tds) => tds.map((td) => td.textContent.trim()));

  // ---- ผู้คุมงบ (PBI, OTH)
  const ctrl = await login('ctrl@example.com');
  let p = ctrl.p;
  await ctrl.go('#/budgets');
  ok(!!(await p.$('.head-actions a[href="#/budget-summary"]')), 'หน้างบประมาณมีปุ่ม "สรุปการใช้งบ"');
  await p.click('.head-actions a[href="#/budget-summary"]'); await p.waitForTimeout(900);
  ok((await txt(p, 'h1')) === 'สรุปการใช้งบประมาณ' && (await txt(p, '.crumb')) === 'งบประมาณ / สรุปการใช้งบ', 'กดปุ่มแล้วเปิดหน้าสรุปการใช้งบประมาณ');
  ok((await p.getAttribute('.back-bar .back-link', 'href')) === '#/budgets', 'มีปุ่มย้อนกลับไปหน้างบประมาณ');
  ok(JSON.stringify(await budRows(p)) === JSON.stringify(['CPX-TC', 'CPX-TA', 'CPX-TG', 'CPX-TB']), 'ผู้คุมงบเห็นงบที่เปิดใช้ / ปิดงบ ปีนี้ ในบริษัทที่ดูแล (ไม่รวมแบบร่าง / บริษัทนอกสิทธิ์ / ปีก่อน): ' + JSON.stringify(await budRows(p)));
  await openPick(p, 'cos');
  ok(JSON.stringify(await opts(p, 'cos')) === '["OTH","PBI"]', 'ตัวเลือกบริษัทของผู้คุมงบ = บริษัทที่ดูแล (ไม่มี ZZZ)');
  await openPick(p, 'depts');
  ok(JSON.stringify(await opts(p, 'depts')) === '["D1","D2"]', 'ตัวเลือกหน่วยงานของผู้คุมงบ = ทุกหน่วยงานที่ใช้งบในบริษัทที่ดูแล');
  ok(await p.$eval('[data-bs-pick="cos"] .bud-pick-pop', (x) => x.hidden), 'เปิด Dropdown หน่วยงาน → Dropdown บริษัทปิด');
  const ta = (await rows(p)).find((r) => r.cells[0].startsWith('CPX-TA'));
  ok(ta && ta.cells[1] === '-' && ta.cells[2] === '50,000.00' && ta.cells[3] === '+10,000.00' && ta.cells[4] === '60,000.00' && ta.cells[5] === '1,000.00' && ta.cells[6] === '59,000.00',
    'แถวงบ: งบที่เปิดใช้ 50,000 · ปรับปรุง +10,000 · ใช้ได้ 60,000 · ใช้แล้ว (จอง) 1,000 · คงเหลือ 59,000: ' + JSON.stringify(ta && ta.cells));
  const tc = (await rows(p)).find((r) => r.cells[0].startsWith('CPX-TC'));
  ok(tc && tc.cells[3] === '-5,000.00' && (await p.$eval('#bsTable tr.bud-row:has(a[href="#/budget/tc"]) td:nth-child(4)', (td) => td.classList.contains('neg'))), 'ปรับลดงบแสดงยอดติดลบ (สีแดง)');
  const tb = (await rows(p)).find((r) => r.cells[0].startsWith('CPX-TB'));
  ok(tb && tb.cells[0].includes('ปิดงบ'), 'งบที่ปิดแล้วมีป้าย "ปิดงบ"');
  const pbi = (await rows(p)).find((r) => r.cls.includes('co-row') && r.cells[0].startsWith('PBI'));
  ok(pbi && pbi.cells[0].includes('บริษัทสมมติ') && pbi.cells[1] === '3' && pbi.cells[2] === '120,000.00' && pbi.cells[3] === '+10,000.00' && pbi.cells[4] === '130,000.00' && pbi.cells[5] === '3,000.00' && pbi.cells[6] === '127,000.00',
    'แถวบริษัท PBI รวม 3 งบ: ' + JSON.stringify(pbi && pbi.cells));
  const d2 = (await rows(p)).find((r) => r.cls.includes('dept-row') && r.cells[0].startsWith('D2'));
  ok(d2 && d2.cells[0] === 'D2 — ฝ่ายสอง' && d2.cells[1] === '-' && d2.cells[4] === '30,000.00', 'แถวหน่วยงานแสดงรหัส — ชื่อหน่วยงาน');
  ok(JSON.stringify(await foot(p)) === JSON.stringify(['รวมทั้งหมด', '4', '145,000.00', '+5,000.00', '150,000.00', '3,000.00', '147,000.00']), 'แถวรวมทั้งหมด: ' + JSON.stringify(await foot(p)));
  ok((await txt(p, '[data-bs-count]')) === 'แสดง 2 บริษัท · 3 หน่วยงาน · รวม 4 งบที่เปิดใช้', 'ท้ายตาราง: จำนวนบริษัท / หน่วยงาน / งบ');

  // เลือกหลายหน่วยงาน / หลายบริษัท
  await pickVal(p, 'depts', 'D2');
  ok(JSON.stringify(await budRows(p)) === '["CPX-TB"]' && !(await p.$eval('[data-bs-pick="depts"] .bud-pick-pop', (x) => x.hidden)), 'เลือกหน่วยงาน D2 → เหลือเฉพาะงบ D2 · Dropdown ยังเปิดอยู่ให้เลือกต่อ');
  ok((await txt(p, '[data-bs-pick="depts"] [data-bs-label]')) === 'D2 — ฝ่ายสอง', 'ป้ายปุ่มหน่วยงานแสดงหน่วยงานที่เลือก');
  await pickVal(p, 'depts', 'D1');
  ok((await budRows(p)).length === 4 && (await txt(p, '[data-bs-pick="depts"] [data-bs-label]')).startsWith('เลือก 2 หน่วยงาน'), 'เลือก 2 หน่วยงานพร้อมกันได้');
  await p.click('h1'); await p.waitForTimeout(150);
  ok(await p.$eval('[data-bs-pick="depts"] .bud-pick-pop', (x) => x.hidden), 'คลิกนอก Dropdown แล้วปิด');
  await openPick(p, 'cos'); await pickVal(p, 'cos', 'OTH');
  ok(JSON.stringify(await budRows(p)) === '["CPX-TC"]', 'เลือกบริษัท OTH → เฉพาะงบ OTH');
  await openPick(p, 'depts');
  ok(JSON.stringify(await opts(p, 'depts')) === '["D1"]' && (await txt(p, '[data-bs-pick="depts"] [data-bs-label]')) === 'D1 — ฝ่ายหนึ่ง', 'เลือกบริษัทแล้ว ตัวเลือกหน่วยงานเหลือเฉพาะของบริษัทนั้น (ตัด D2 ที่เลือกไว้ออก)');
  await openPick(p, 'cos'); await pickVal(p, 'cos', 'PBI');
  ok((await txt(p, '[data-bs-pick="cos"] [data-bs-label]')) === 'เลือก 2 บริษัท: OTH, PBI' && JSON.stringify(await budRows(p)) === '["CPX-TC","CPX-TA","CPX-TG"]', 'เลือก 2 บริษัท (หน่วยงาน D1 ที่เลือกไว้ยังกรองอยู่)');
  await p.click('[data-bs-pick="cos"] [data-bs-all]'); await p.waitForTimeout(150);
  await openPick(p, 'depts'); await p.click('[data-bs-pick="depts"] [data-bs-all]'); await p.waitForTimeout(150);
  ok((await budRows(p)).length === 4 && (await txt(p, '[data-bs-pick="cos"] [data-bs-label]')) === 'ทุกบริษัท', 'เลือก "ทุกบริษัท" / "ทุกหน่วยงาน" กลับเป็นทั้งหมด');
  await openPick(p, 'cos'); await p.fill('[data-bs-pick="cos"] [data-bs-search]', 'อื่น'); await p.waitForTimeout(150);
  ok(JSON.stringify(await opts(p, 'cos')) === '["OTH"]', 'ค้นหาบริษัทจากชื่อได้');
  await p.keyboard.press('Escape'); await p.waitForTimeout(100);

  // ปี / ประเภท
  await p.selectOption('[data-bs="year"]', 'all'); await p.waitForTimeout(200);
  ok((await budRows(p)).includes('CPX-TF') && (await budRows(p)).length === 5, 'ปีงบ "ทุกปี" รวมงบปีก่อน');
  ok((await p.$$eval('[data-bs="type"] option', (os) => os.map((o) => o.textContent.trim()))).includes('OPEX (เฉพาะโครงการ)'), 'ตัวเลือกประเภทงบ: OPEX ระบุว่า "เฉพาะโครงการ"');
  await p.selectOption('[data-bs="type"]', 'CBS'); await p.waitForTimeout(200);
  ok(!!(await p.$('#bsTable .empty')), 'ประเภท OPEX (ไม่มีงบ) → แสดงว่าไม่มีข้อมูล');
  await p.selectOption('[data-bs="type"]', 'all'); await p.waitForTimeout(200);
  // ย่อ / ขยายบริษัท
  await p.click('#bsTable tbody[data-co="PBI"] [data-rp-toggle]'); await p.waitForTimeout(100);
  ok(await p.$$eval('#bsTable tbody[data-co="PBI"] tr.dept-row, #bsTable tbody[data-co="PBI"] tr.bud-row, #bsTable tbody[data-co="PBI"] tr.led-row', (trs) => trs.every((tr) => tr.hidden)), 'ย่อบริษัทแล้วซ่อนทั้งหน่วยงานและงบ');
  // ตัวกรองจำไว้เมื่อกลับมาหน้าเดิม
  await ctrl.go('#/budgets'); await ctrl.go('#/budget-summary');
  ok((await p.$eval('[data-bs="year"]', (s) => s.value)) === 'all', 'กลับมาหน้าสรุปแล้วตัวกรองเดิมยังอยู่');
  await p.click('#bsTable a[href="#/budget/ta"]'); await p.waitForTimeout(900);
  ok((await p.evaluate(() => location.hash)) === '#/budget/ta', 'กดรหัสงบแล้วไปหน้ารายละเอียดงบ');
  ok(!ctrl.errs.length, 'ผู้คุมงบ: ไม่มี error: ' + ctrl.errs.join(' | '));
  if (process.env.SHOT) {
    await ctrl.go('#/budget-summary'); await p.selectOption('[data-bs="year"]', String(FY)); await p.waitForTimeout(200);
    await openPick(p, 'depts');
    await p.screenshot({ path: path.join(process.env.SHOT, 'budget-summary.png'), fullPage: true });
  }

  // ---- Business: เห็นทุกงบของหน่วยงานตัวเอง (ไม่ผูกกับเจ้าของงบ) — เฉพาะหน้าสรุป
  const biz = await login('biz@example.com');
  p = biz.p;
  await biz.go('#/my-budgets');
  ok(!!(await p.$('.head-actions a[href="#/budget-summary"]')), 'Business: หน้างบประมาณมีปุ่ม "สรุปการใช้งบ"');
  ok(!!(await p.$('a[href="#/budget/tg"]')) && !(await p.$('a[href="#/budget/tb"]')), 'Business: หน้ารายการงบเห็นงบของหน่วยงานเดียวกันด้วย (v38 — งบ tg ของ biz2 ฝ่าย D1) แต่ไม่เห็นงบหน่วยงานอื่น (tb ฝ่าย D2)');
  await biz.go('#/budget-summary');
  ok(JSON.stringify(await budRows(p)) === '["CPX-TC","CPX-TA","CPX-TG"]', 'Business เห็นทุกงบที่เปิดใช้ของหน่วยงาน D1 รวมงบของ biz2 (ไม่เห็นงบ D2 / แบบร่าง): ' + JSON.stringify(await budRows(p)));
  await openPick(p, 'cos');
  ok(JSON.stringify(await opts(p, 'cos')) === '["OTH","PBI"]', 'Business: ตัวเลือกบริษัทเฉพาะที่มีงบของหน่วยงานตัวเอง');
  await openPick(p, 'depts');
  ok(JSON.stringify(await opts(p, 'depts')) === '["D1"]', 'Business: ตัวเลือกหน่วยงานเฉพาะหน่วยงานของตัวเอง');
  await p.keyboard.press('Escape');
  ok((await txt(p, '.page-sub')).startsWith('งบที่เปิดใช้แล้วของหน่วยงานคุณ'), 'Business: คำอธิบายหน้าบอกว่าเป็นงบของหน่วยงาน');
  const tg = (await rows(p)).find((r) => r.cells[0].startsWith('CPX-TG'));
  ok(tg && tg.cells[5] === '2,000.00' && tg.cells[6] === '38,000.00' && tg.cells[0].includes('1 รายการดำเนินการ') === false && tg.cells[0].includes('2 รายการดำเนินการ'), 'งบของ biz2: ยอดใช้แล้ว 2,000 (ใบเบิกแบบย่อ) · 2 รายการดำเนินการ: ' + JSON.stringify(tg && tg.cells));

  // รายการดำเนินการของงบ: แสดงใต้ทุกงบตลอด (ไม่ต้องกดขยาย)
  ok(!!(await p.$('#bsTable tr.bud-row:has(a[href="#/budget/ta"]) [data-bs-led="ta"][aria-expanded="true"]')) && !(await p.$('[data-bs-ledall]')), 'ทุกงบมีปุ่มเปิด / ปิดรายการดำเนินการของงบ (ค่าเริ่มต้น = เปิดอยู่)');
  const la = await ledRows(p, 'ta');
  ok(la.length === 3 && la[0][0].includes('เปิดใช้งบ') && la[0][2] === '50,000.00' && la[0][6] === '50,000.00'
    && la[1][0].includes('ปรับเพิ่มงบ') && la[1][0].includes('เพิ่มงบตามมติที่ 2') && la[1][3] === '+10,000.00' && la[1][6] === '60,000.00'
    && la[2][0].includes('REQ-rq1') && la[2][0].includes('ทดสอบ') && la[2][5] === '1,000.00' && la[2][6] === '59,000.00',
    'งบ ta: เปิดใช้งบ 50,000 → ปรับเพิ่ม +10,000 → เบิก REQ-rq1 1,000 · คงเหลือสะสม 50,000 / 60,000 / 59,000: ' + JSON.stringify(la));
  // เส้น: เฉพาะคั่นระหว่างงบ — แถวรายการดำเนินการไม่มีเส้นรายช่อง
  const bw = await p.$eval('#bsTable tr.led-row td:nth-child(3)', (td) => { const cs = getComputedStyle(td); return cs.borderTopWidth + '/' + cs.borderBottomWidth; });
  const bb = await p.$eval('#bsTable tr.bud-row', (tr) => { const cs = getComputedStyle(tr.cells[2]); return cs.borderTopWidth; });
  ok(bw === '0px/0px' && bb === '1px', 'แถวรายการดำเนินการไม่มีเส้น · แถวงบมีเส้นบนคั่นระหว่างงบ: ' + bw + ' ' + bb);
  // ปุ่มเปิด / ปิดรายการของแต่ละงบ
  await p.click('#bsTable [data-bs-led="ta"]'); await p.waitForTimeout(150);
  ok((await ledRows(p, 'ta')).length === 0 && (await p.getAttribute('#bsTable [data-bs-led="ta"]', 'aria-expanded')) === 'false', 'กดปิด: รายการดำเนินการของงบ ta ซ่อน');
  ok((await ledRows(p, 'tc')).length === 2, 'ปิดงบ ta ไม่กระทบงบอื่น (tc ยังแสดง 2 รายการ)');
  await p.click('#bsTable tbody[data-co="PBI"] [data-rp-toggle]'); await p.waitForTimeout(100);
  await p.click('#bsTable tbody[data-co="PBI"] [data-rp-toggle]'); await p.waitForTimeout(100);
  ok((await ledRows(p, 'ta')).length === 0 && (await ledRows(p, 'tc')).length === 2, 'ย่อ / ขยายบริษัทแล้ว งบ ta ที่ปิดรายการไว้ยังคงปิดอยู่');
  await p.selectOption('[data-bs=type]', 'all'); await p.waitForTimeout(150);
  ok((await ledRows(p, 'ta')).length === 0, 'ตัวกรองเปลี่ยน: สถานะปิดรายการของงบ ta จำไว้');
  await p.click('#bsTable [data-bs-led="ta"]'); await p.waitForTimeout(150);
  ok(await p.$$eval('#bsTable tr.led-row td:first-child', (tds) => tds.every((td) => td.textContent.trim() === '')), 'แถวรายการดำเนินการไม่มีข้อความรายละเอียด — เหลือเฉพาะตัวเลขในคอลัมน์ (รายละเอียดอยู่ใน tooltip)');
  ok(la.length === 3, 'โยกงบภายในโครงการที่วงเงินรวมเท่าเดิม (ta) ไม่ขึ้นในลิส: ' + la.length + ' แถว');
  const lc = await ledRows(p, 'tc');
  ok(lc.length === 2 && lc[1][0].includes('ปรับลดงบ') && lc[1][3] === '-5,000.00' && lc[1][6] === '20,000.00', 'งบ tc: ปรับลด / โยกงบออก -5,000 · คงเหลือ 20,000: ' + JSON.stringify(lc));
  const lg = await ledRows(p, 'tg');
  ok(lg.length === 2 && lg[1][0].includes('REQ-rq2') && lg[1][0].includes('ซื้อของ biz2') && lg[1][5] === '2,000.00' && lg[1][6] === '38,000.00'
    , 'งบ tg ของ biz2 เห็นใบเบิกแบบย่อ (ยอดใน tooltip: เลขที่ / วัตถุประสงค์): ' + JSON.stringify(lg));
  ok((await txt(p, '#bsTable tr.bud-row:has(a[href="#/budget/ta"]) .muted')) === '3 รายการดำเนินการ', 'จำนวนรายการใต้ชื่องบนับเฉพาะรายการที่ตัวเลขเปลี่ยน (3 ไม่นับโยกงบที่เท่าเดิม)');
  const deptH = await p.$eval('#bsTable tr.dept-row', (tr) => tr.getBoundingClientRect().height);
  const budH = await p.$eval('#bsTable tr.bud-row', (tr) => tr.getBoundingClientRect().height);
  ok(deptH < budH && deptH <= 44, 'แถวหน่วยงานเตี้ยกว่าแถวงบ (' + deptH + 'px)');
  const tgl = await p.$eval('#bsTable [data-rp-toggle]', (x) => { const cs = getComputedStyle(x); return { w: x.offsetWidth, bw: cs.borderTopWidth, bg: cs.backgroundColor }; });
  ok(tgl.w === 28 && tgl.bw === '0px' && /rgba\(0, 0, 0, 0\)|transparent/.test(tgl.bg), 'ปุ่มย่อ / ขยายบริษัทเป็นไอคอนไม่มีกรอบ: ' + JSON.stringify(tgl));
  // ตัวกรองไม่ค้าง แต่หัวตารางค้างใต้แถบหัวเว็บตอนเลื่อน (หน้านี้เท่านั้น) — ที่จอ 1400
  ok(await p.$eval('#bsFilters', (e) => getComputedStyle(e).position) === 'static', 'ตัวกรองหน้าสรุปไม่ค้างขอบบน');
  ok(await p.$eval('#bsTable thead th', (e) => getComputedStyle(e).position) === 'sticky', 'หัวตารางหน้าสรุปเป็น sticky');
  await p.evaluate(() => { document.querySelectorAll('#bsTable tbody').forEach((t) => t.insertAdjacentHTML('beforeend', t.innerHTML)); });   // เพิ่มแถวให้หน้ายาวพอเลื่อนได้
  await p.evaluate(() => window.scrollTo(0, 400)); await p.waitForTimeout(300);
  const stk = await p.evaluate(() => ({ th: document.querySelector('#bsTable thead th').getBoundingClientRect().top, top: document.querySelector('.topbar').getBoundingClientRect().bottom, f: document.getElementById('bsFilters').getBoundingClientRect().bottom, y: window.scrollY }));
  ok(stk.y > 0 && Math.abs(stk.th - stk.top) <= 1 && stk.f < stk.top, 'เลื่อนลง: หัวตารางค้างใต้แถบหัวเว็บ ตัวกรองเลื่อนหายไป ' + JSON.stringify(stk));
  if (process.env.SHOT) await p.screenshot({ path: path.join(process.env.SHOT, 'budget-summary-sticky.png') });
  await p.evaluate(() => window.scrollTo(0, 0));
  if (process.env.SHOT) await p.screenshot({ path: path.join(process.env.SHOT, 'budget-summary-ledger.png'), fullPage: true });
  ok(!biz.errs.length, 'Business: ไม่มี error: ' + biz.errs.join(' | '));

  const biz2 = await login('biz2@example.com');
  await biz2.go('#/budget-summary');
  ok(JSON.stringify(await budRows(biz2.p)) === '["CPX-TG","CPX-TB","CPX-TD"]', 'Business คนที่ 2 เห็นงบหน่วยงาน D2 + งบของตัวเองใน D1 (รวมงบที่ปิดแล้ว)');
  ok(!biz2.errs.length, 'Business 2: ไม่มี error: ' + biz2.errs.join(' | '));

  await b.close(); if (fake.close) await fake.close();
  console.log('web_budgetsummary: ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
