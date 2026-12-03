/*
 * ทดสอบ Import งบ (หน้าเว็บจริง ↔ fake-supabase ↔ Postgres จริง · เปิดกฎฐานข้อมูล):
 *   - เลือกได้ว่าจะนำเข้างบไหน: เริ่มต้นเลือกทุกงบที่พร้อมนำเข้า · ติ๊กออกรายงบได้ · ช่องหัวตาราง = เลือก / ไม่เลือกทั้งหมด
 *     (ถ้าพิมพ์ค้นหาไว้ เลือก / ไม่เลือกเฉพาะงบที่แสดงอยู่) · นำเข้าเฉพาะที่เลือก
 *   - งบซ้ำกับในระบบ: ผิด เลือกไม่ได้ ไม่ถูกนำเข้า
 *   - รูปแบบรายการ Item: แถวรหัสโครงการเดียวกัน = Item ของงบเดียวกัน · ถ้าชื่อ / ประเภท / เจ้าของไม่ตรงกัน = ผิด (ไม่รวมเงียบ ๆ)
 *   - รูปแบบ Governance: ID ซ้ำในไฟล์ = ผิดทุกแถวที่ซ้ำ
 *   PGDATABASE=sp node web_import.js     (ฐานข้อมูลต้องรัน shim.sql + schema_v2.sql + schema_v2b.sql แล้ว)
 */
const path = require('path');
const { chromium } = require('playwright');
const { startFake } = require('./fake-supabase');
const PAGE = 'file://' + path.resolve(__dirname, '../../index.html');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const csv = (rows) => Buffer.from(rows.map((r) => r.map((c) => '"' + String(c).replace(/"/g, '""') + '"').join(',')).join('\n'), 'utf8');

(async () => {
  const fake = await startFake({ database: process.env.PGDATABASE || 'sp' });
  const sql = (q, p) => fake.admin('sql', { sql: q, params: p });
  await sql('truncate public.v2_master, public.v2_master_history, public.v2_docs, public.v2_log, public.v2_counters');
  await sql('delete from public.v2_profiles'); await sql('delete from auth.users');
  await sql(`insert into public.v2_master (key, items) values ('companies', '[{"code":"PBI","name":"บริษัท ก"}]'), ('departments', '[{"name":"ฝ่ายเอ","company":"PBI"},{"code":"ฝ่ายบี","name":"ฝ่ายบีชื่อเต็ม"}]')`);
  const ids = {};
  const mk = async (k, email, name, role, dept) => {
    const u = await fake.admin('user', { email, password: 'Passw0rd1' });
    await sql("insert into public.v2_profiles (id, email, name, role, company, companies, department, departments, password_set_at) values ($1,$2,$3,$4,'PBI','{PBI}',$5,$6,now())", [u.id, email, name, role, [].concat(dept || '')[0], dept ? [].concat(dept) : []]);
    ids[k] = u.id;
  };
  await mk('biz', 'biz@example.com', 'บิสหนึ่ง', 'business', ['ฝ่ายเอ', 'ฝ่ายบี']); // บิสหนึ่งมีสิทธิ์ 2 หน่วยงาน · บิสสองมีสิทธิ์ ฝ่ายเอ เท่านั้น
  await mk('biz2', 'biz2@example.com', 'บิสสอง', 'business', 'ฝ่ายเอ');
  await mk('ctrl', 'ctrl@example.com', 'คุมงบ', 'controller');
  const now = new Date().toISOString(); const y = new Date().getFullYear() + 1;
  // งบที่มีอยู่แล้วในระบบ
  const ex = { id: 'bex', type: 'CAPEX', code: 'CP-EXIST', name: 'งบเดิม', company: 'PBI', fiscalYear: y, department: 'ฝ่ายเอ', ownerId: ids.biz, structure: 'items', state: 'pending_open', setup: true,
    items: [{ id: 'bexi', code: 'CP-EXIST-01', name: 'x', amount: 1000, vat: 0 }], history: [], attachments: [], meeting: {}, createdBy: ids.ctrl, createdAt: now, financeOwner: '', revisions: [] };
  await sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('budget','bex','PBI',$1::text,'','','ฝ่ายเอ',$2::jsonb,1,false,$3::uuid)", [ids.biz, JSON.stringify(ex), ids.ctrl]);

  const H = ['ประเภทงบ (CAPEX/OPEX)', 'ปีงบประมาณ', 'รหัสโครงการ', 'ชื่อโครงการ / ชื่องบ', 'หน่วยงาน', 'Business เจ้าของงบ', 'รหัส Item', 'ชื่อ Item', 'วงเงิน (รวม VAT)'];
  const row = (code, name, it, amt, owner) => ['CAPEX', y, code, name, 'ฝ่ายเอ', owner || 'บิสหนึ่ง', it, 'รายการ ' + it, amt];
  const itemCsv = csv([H,
    row('CP-A', 'งบเอ', 'CP-A-01', 1000), row('CP-A', 'งบเอ', 'CP-A-02', 2000),                 // 2 แถว = 2 Item ของงบเดียว (ถูก)
    row('CP-B', 'งบบี', 'CP-B-01', 500),
    row('CP-EXIST', 'งบซ้ำกับในระบบ', 'CP-EXIST-01', 700),                                       // ซ้ำกับในระบบ
    row('CP-C', 'งบซี', 'CP-C-01', 300), row('CP-C', 'งบอื่นที่ใช้รหัสซ้ำ', 'CP-C-02', 400, 'บิสสอง'), // รหัสซ้ำแต่คนละงบ
    ...Array.from({ length: 10 }, (_, i) => row('CP-' + (i + 1), 'งบที่ ' + (i + 1), 'CP-' + (i + 1) + '-01', 100 * (i + 1)))]);

  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.addInitScript((cfg) => { window.PROCUREMENT_CONFIG = cfg; }, { supabaseUrl: fake.url, supabaseAnonKey: fake.anonKey });
  const p = await ctx.newPage(); p.setDefaultTimeout(6000);
  const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('dialog', (d) => d.accept());
  await p.goto(PAGE); await p.fill('[name=email]', 'ctrl@example.com'); await p.fill('[name=password]', 'Passw0rd1');
  await p.click('#authForm button[type=submit]'); await p.waitForSelector('#userBtn', { state: 'visible' }); await p.waitForTimeout(1200);
  const go = async (h) => { await p.evaluate((x) => { location.hash = x; }, h); await p.waitForTimeout(900); };
  const rowOf = async (code) => p.$$eval('.import-table tbody tr', (trs, c) => {
    const tr = trs.find((t) => (t.querySelector('strong') || {}).textContent === c);
    if (!tr) return null;
    const cb = tr.querySelector('[data-import-pick]');
    return { checked: cb.checked, disabled: cb.disabled, text: tr.textContent.replace(/\s+/g, ' ') };
  }, code);
  const count = async () => Number(await p.textContent('#importPickCount'));

  // ---- รูปแบบรายการ Item
  await go('#/budget/import');
  await p.setInputFiles('#importFile', { name: 'items.csv', mimeType: 'text/csv', buffer: itemCsv }); await p.waitForTimeout(1200);
  const n = (await p.$$('.import-table tbody tr:not(.search-empty)')).length;
  ok(n === 14, 'แสดง 14 งบ (CP-A รวม 2 แถวเป็นงบเดียว) — ได้ ' + n);
  ok(await count() === 12, 'เริ่มต้นเลือกทุกงบที่พร้อมนำเข้า 12 งบ — ได้ ' + await count());
  const exr = await rowOf('CP-EXIST');
  ok(exr && exr.disabled && !exr.checked && /มีอยู่แล้วในระบบ/.test(exr.text), 'ซ้ำกับในระบบ: ผิด เลือกไม่ได้ — ' + (exr && exr.text.slice(0, 120)));
  const cr = await rowOf('CP-C');
  ok(cr && cr.disabled && /ซ้ำกับแถว/.test(cr.text) && /ชื่อโครงการ \/ เจ้าของงบไม่ตรงกัน/.test(cr.text), 'รหัสซ้ำในไฟล์แต่คนละงบ: ผิด (ไม่รวมเงียบ ๆ) — ' + (cr && cr.text.slice(0, 160)));
  const ar = await rowOf('CP-A');
  ok(ar && !ar.disabled && ar.checked && /2/.test(ar.text), 'รหัสเดียวกัน ข้อมูลตรงกัน = Item ของงบเดียวกัน (พร้อมนำเข้า)');
  if (process.env.SHOT_DIR) await p.screenshot({ path: process.env.SHOT_DIR + '/import_pick.png', fullPage: true }); // ภาพหน้าจอไว้ตรวจหน้าตา (ไม่บังคับ)
  // ติ๊กออกรายงบ
  await p.uncheck('.import-table tbody tr:has(strong:text-is("CP-B")) [data-import-pick]');
  ok(await count() === 11 && await p.$eval('#importPickAll', (e) => e.indeterminate), 'ติ๊กออก CP-B → นำเข้า 11 งบ · หัวตารางเป็นเลือกบางส่วน');
  // ค้นหาแล้วไม่เลือกทั้งหมด = เฉพาะงบที่แสดงอยู่
  const search = await p.$('.table-search input');
  ok(!!search, 'งบเยอะ (≥ 12) มีช่องค้นหาในตาราง');
  await search.fill('CP-1'); await p.waitForTimeout(400);
  ok(await p.$eval('#importPickAll', (e) => e.checked && !e.indeterminate), 'ค้นหา "CP-1" → หัวตารางสะท้อนเฉพาะงบที่แสดง (เลือกครบ)');
  await p.click('#importPickAll'); await p.waitForTimeout(200);
  ok(await count() === 9, 'ไม่เลือกทั้งหมดขณะค้นหา → ออกเฉพาะ CP-1 / CP-10 เหลือ 9 — ได้ ' + await count());
  await search.fill(''); await p.waitForTimeout(400);
  ok(!(await rowOf('CP-1')).checked && (await rowOf('CP-2')).checked, 'งบที่ไม่ได้แสดงตอนค้นหาไม่ถูกแตะ');
  // นำเข้าเฉพาะที่เลือก
  await p.click('#importGo'); await p.waitForTimeout(2500);
  const codes = (await sql("select data ->> 'code' as c from public.v2_docs where kind = 'budget' and not deleted order by 1")).map((r) => r.c);
  const want = ['CP-2', 'CP-3', 'CP-4', 'CP-5', 'CP-6', 'CP-7', 'CP-8', 'CP-9', 'CP-A', 'CP-EXIST'];
  ok(JSON.stringify(codes) === JSON.stringify(want), 'นำเข้าเฉพาะที่เลือก (ไม่มี CP-B / CP-1 / CP-10 / CP-C) และ CP-EXIST ไม่ซ้ำ — ได้ ' + codes.join(','));
  const a = (await sql("select data from public.v2_docs where kind = 'budget' and data ->> 'code' = 'CP-A'"))[0];
  ok(a && a.data.items.length === 2 && a.data.state === 'pending_open', 'CP-A นำเข้าเป็นงบเดียว 2 Item รอ Business เปิดใช้');

  // ---- รูปแบบ Governance: ID ซ้ำในไฟล์ = ผิดทุกแถว
  await go('#/budget/import');
  const gov = csv([['Capex ID', 'ชื่อโครงการ', 'หน่วยงานที่ขอ', 'มูลค่า Capex รวม (บาท)', 'Owner'],
    ['GX-1', 'งบจีหนึ่ง', 'ฝ่ายเอ', 1000, 'บิสหนึ่ง'], ['GX-1', 'งบจีหนึ่ง (ซ้ำ)', 'ฝ่ายเอ', 2000, 'บิสหนึ่ง'], ['GX-2', 'งบจีสอง', 'ฝ่ายเอ', 3000, 'บิสหนึ่ง'], ['CP-A', 'ซ้ำกับที่เพิ่งนำเข้า', 'ฝ่ายเอ', 100, 'บิสหนึ่ง']]);
  await p.setInputFiles('#importFile', { name: 'gov.csv', mimeType: 'text/csv', buffer: gov }); await p.waitForTimeout(1200);
  const g1 = await p.$$eval('.import-table tbody tr', (trs) => trs.map((t) => ({ code: (t.querySelector('strong') || {}).textContent, bad: t.querySelector('[data-import-pick]').disabled, text: t.textContent.replace(/\s+/g, ' ') })));
  const gx1 = g1.filter((x) => x.code === 'GX-1');
  ok(gx1.length === 2 && gx1.every((x) => x.bad && /ซ้ำในไฟล์ 2 แถว/.test(x.text)), 'Governance: ID ซ้ำในไฟล์ → ผิดทั้ง 2 แถว — ' + JSON.stringify(gx1.map((x) => x.text.slice(0, 80))));
  ok(g1.some((x) => x.code === 'GX-2' && !x.bad) && g1.some((x) => x.code === 'CP-A' && x.bad && /มีอยู่แล้วในระบบ/.test(x.text)), 'Governance: GX-2 พร้อมนำเข้า · CP-A ซ้ำกับในระบบ');
  ok(await count() === 1, 'Governance: เลือกได้ 1 งบ (GX-2)');
  // ---- หน่วยงานในไฟล์: ใส่รหัสหรือชื่อเต็มก็ได้ (เก็บเป็นรหัส) · ไม่มีในข้อมูลหลัก = ผิด
  await go('#/budget/import');
  const byName = csv([H,
    ['CAPEX', y, 'CP-N', 'งบหน่วยงานชื่อเต็ม', 'ฝ่ายบีชื่อเต็ม', 'บิสหนึ่ง', 'CP-N-01', 'รายการ', 500],
    ['CAPEX', y, 'CP-Z', 'งบหน่วยงานที่ไม่มี', 'ฝ่ายที่ไม่มี', 'บิสหนึ่ง', 'CP-Z-01', 'รายการ', 500]]);
  await p.setInputFiles('#importFile', { name: 'dept.csv', mimeType: 'text/csv', buffer: byName }); await p.waitForTimeout(1200);
  const rn = await rowOf('CP-N'), rz = await rowOf('CP-Z');
  // เจ้าของงบนำเข้าได้เฉพาะหน่วยงานที่ได้รับสิทธิ์ (ฐานข้อมูลบังคับ — นำเข้าจะแจ้งก่อนบันทึก)
  await p.setInputFiles('#importFile', { name: 'rights.csv', mimeType: 'text/csv', buffer: csv([H, ['CAPEX', y, 'CP-R', 'งบนอกสิทธิ์', 'ฝ่ายบี', 'บิสสอง', 'CP-R-01', 'รายการ', 500]]) }); await p.waitForTimeout(1200);
  const rr = await rowOf('CP-R');
  ok(rr && rr.disabled && /ไม่อยู่ในสิทธิ์ของ บิสสอง/.test(rr.text), 'หน่วยงานนอกสิทธิ์ของเจ้าของงบ → นำเข้าไม่ได้: ' + (rr && rr.text.slice(0, 160)));
  await p.setInputFiles('#importFile', { name: 'dept.csv', mimeType: 'text/csv', buffer: byName }); await p.waitForTimeout(1200);
  ok(rn && !rn.disabled && rn.checked, 'หน่วยงานใส่ชื่อเต็ม (ฝ่ายบีชื่อเต็ม) → พร้อมนำเข้า');
  ok(rz && rz.disabled && /ไม่พบหน่วยงาน/.test(rz.text), 'หน่วยงานที่ไม่มีในข้อมูลหลัก → ผิด: ' + (rz && rz.text.slice(0, 120)));
  await p.click('#importGo'); await p.waitForTimeout(2000);
  const dn = (await sql("select data ->> 'department' as d, department from public.v2_docs where kind = 'budget' and data ->> 'code' = 'CP-N'"))[0];
  ok(dn && dn.d === 'ฝ่ายบี' && dn.department === 'ฝ่ายบี', 'ชื่อเต็มในไฟล์ถูกเก็บเป็นรหัสหน่วยงาน — ได้ ' + JSON.stringify(dn));
  ok(errs.length === 0, 'ไม่มี JS error ' + errs.join('|'));
  await b.close(); await fake.close();
  console.log('pass', pass, 'fail', fail);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
