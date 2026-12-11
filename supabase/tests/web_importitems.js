/*
 * ทดสอบ Import งบพร้อม Item (แท็บ Items ในไฟล์ Governance)
 *   - แท็บ "PBI Items" (Capex / Opex ID · Item NO. · ชื่อ · วงเงิน) จับคู่กับงบด้วย ID + บริษัทจากชื่อแท็บ
 *   - OPEX หลายชั้น 1 / 1.1 / 1.1.1 มีวงเงิน Item ย่อย · CAPEX ระดับเดียว · งบที่ไม่มี Item = งบรวมเหมือนเดิม
 *   - ผลรวม Item ไม่ตรงยอดงบ / Item ย่อยไม่มี Item หลัก / Item ย่อยรวมเกิน Item แม่ → งบนั้นนำเข้าไม่ได้
 *   - Item ที่จับคู่กับงบไม่ได้ = ข้อผิดพลาดของไฟล์ (ปุ่มนำเข้าถูกล็อก)
 *   PGDATABASE=sp node web_importitems.js
 */
const path = require('path');
const os = require('os');
const fs = require('fs');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright');
const { startFake } = require('./fake-supabase');
const PAGE = 'file://' + path.resolve(__dirname, '../../index.html');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const csv = (rows) => Buffer.from(rows.map((r) => r.map((c) => '"' + String(c).replace(/"/g, '""') + '"').join(',')).join('\n'), 'utf8');
const X = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** สร้าง .xlsx (หลายแท็บ ข้อความ inline) ด้วย zip — sheets = [{ name, rows }] */
function xlsx(sheets) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xl-'));
  const w = (f, t) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); };
  w('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    sheets.map((_, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') + '</Types>');
  w('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  w('xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
    sheets.map((s, i) => '<sheet name="' + X(s.name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') + '</sheets></workbook>');
  w('xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    sheets.map((_, i) => '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('') + '</Relationships>');
  const col = (n) => String.fromCharCode(65 + n);
  sheets.forEach((s, i) => w('xl/worksheets/sheet' + (i + 1) + '.xml', '<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
    s.rows.map((r, ri) => '<row r="' + (ri + 1) + '">' + r.map((v, ci) => typeof v === 'number' ? '<c r="' + col(ci) + (ri + 1) + '"><v>' + v + '</v></c>' : '<c r="' + col(ci) + (ri + 1) + '" t="inlineStr"><is><t>' + X(v) + '</t></is></c>').join('') + '</row>').join('') + '</sheetData></worksheet>'));
  const out = path.join(dir, 'f.xlsx');
  execFileSync('zip', ['-q', '-r', '-X', out, '[Content_Types].xml', '_rels', 'xl'], { cwd: dir });
  return fs.readFileSync(out);
}

(async () => {
  const fake = await startFake({ database: process.env.PGDATABASE || 'sp' });
  const sql = (q, p) => fake.admin('sql', { sql: q, params: p });
  await sql('truncate public.v2_master, public.v2_master_history, public.v2_docs, public.v2_log, public.v2_counters');
  await sql('delete from public.v2_profiles'); await sql('delete from auth.users');
  await sql(`insert into public.v2_master (key, items) values ('companies', '[{"code":"PBI","name":"บริษัท ก"},{"code":"PCC","name":"บริษัท ข"},{"code":"ZZZ","name":"บริษัทนอกสิทธิ์"}]'), ('departments', '[{"name":"ฝ่ายเอ"}]')`);
  const ids = {};
  const mk = async (k, email, name, role, cos, dept) => {
    const u = await fake.admin('user', { email, password: 'Passw0rd1' });
    await sql("insert into public.v2_profiles (id, email, name, role, company, companies, department, departments, password_set_at) values ($1,$2,$3,$4,$5,$6,$7,$8,now())", [u.id, email, name, role, cos[0], cos, dept || '', dept ? [dept] : []]);
    ids[k] = u.id;
  };
  await mk('biz', 'biz@example.com', 'บิสหนึ่ง', 'business', ['PBI', 'PCC'], 'ฝ่ายเอ');
  await mk('ctrl', 'ctrl@example.com', 'คุมงบ', 'controller', ['PBI', 'PCC']);
  const y = new Date().getFullYear() + 1;
  const GH = ['Capex ID', 'ชื่อโครงการ', 'หน่วยงานที่ขอ', 'มูลค่า Capex รวม (บาท)', 'Owner'];
  const OH = ['Opex ID', 'ชื่อรายการ', 'หน่วยงานที่ขอ', 'มูลค่า Opex รวม (บาท)', 'Owner'];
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
    return { disabled: cb.disabled, checked: cb.checked, text: tr.textContent.replace(/\s+/g, ' ') };
  }, code);

  const IH = ['Capex / Opex ID', 'Item NO.', 'ชื่อ Item / รายละเอียด', 'วงเงิน (รวม VAT)'];
  const mkWb = (extra) => xlsx([
    { name: 'PBI Capex Request', rows: [GH, ['C1', 'งบมี Item', 'ฝ่ายเอ', 1000, 'บิสหนึ่ง'], ['C2', 'งบ Item ไม่ตรงยอด', 'ฝ่ายเอ', 500, 'บิสหนึ่ง'], ['C3', 'งบรวมไม่มี Item', 'ฝ่ายเอ', 700, 'บิสหนึ่ง']] },
    { name: 'PBI Opex Request', rows: [OH, ['O1', 'โอเพ็กซ์หลายชั้น', 'ฝ่ายเอ', 240000, 'บิสหนึ่ง'], ['O2', 'โอเพ็กซ์ไม่มี Item หลัก', 'ฝ่ายเอ', 100, 'บิสหนึ่ง'], ['O3', 'โอเพ็กซ์ย่อยเกินแม่', 'ฝ่ายเอ', 200000, 'บิสหนึ่ง']] },
    { name: 'PBI Items', rows: [IH,
      ['C1', '1', 'เครื่องหนึ่ง', 600], ['C1', '2', 'เครื่องสอง', 400],
      ['C2', '1', 'ก', 300], ['C2', '2', 'ข', 100],
      ['O1', '1', 'หลักหนึ่ง', 150000], ['O1', '1.1', 'ย่อยหนึ่ง', 100000], ['O1', '1.1.1', 'ย่อยย่อย', 60000], ['O1', '2', 'หลักสอง', 90000],
      ['O2', '1.1', 'ย่อยไม่มีแม่', 100],
      ['O3', '1', 'หลัก', 200000], ['O3', '1.1', 'ย่อยก', 150000], ['O3', '1.2', 'ย่อยข', 100000]].concat(extra || []) }
  ]);

  const XL = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

  // ---- ไฟล์ที่มี Item จับคู่ไม่ได้ (ID ไม่มีงบ) → ข้อผิดพลาดของไฟล์ + ล็อกปุ่มนำเข้า
  await go('#/budget/import');
  await p.setInputFiles('#importFile', { name: 'stray.xlsx', mimeType: XL, buffer: mkWb([['ZZ-9', '1', 'ไม่มีงบนี้', 50]]) }); await p.waitForTimeout(1500);
  const errTxt = (await p.$$eval('.alert.error', (e) => e.map((x) => x.textContent.replace(/\s+/g, ' ')))).join(' | ');
  ok(/ID "ZZ-9"/.test(errTxt) && /ไม่มีงบที่จับคู่ได้/.test(errTxt), 'Item ของ ID ที่ไม่มีงบ → ข้อผิดพลาดของไฟล์ — ' + errTxt.slice(0, 200));
  ok(await p.$eval('#importGo', (e) => e.disabled), 'มีข้อผิดพลาดของไฟล์ → ปุ่มนำเข้าถูกล็อก');
  ok(/พบ 2 แผ่นรายการ/.test((await p.$$eval('.alert.info', (e) => e.map((x) => x.textContent.replace(/\s+/g, ' ')))).join(' | ')), 'แท็บ Items ไม่ถูกนับเป็นแผ่นรายการงบ (พบ 2 แผ่น)');

  // ---- ไฟล์ที่ถูกต้อง
  await p.setInputFiles('#importFile', { name: 'items.xlsx', mimeType: XL, buffer: mkWb() }); await p.waitForTimeout(1500);
  ok((await p.$$('.alert.error')).length === 0, 'ไม่มีข้อผิดพลาดของไฟล์');
  const r = {}; for (const c of ['C1', 'C2', 'C3', 'O1', 'O2', 'O3']) r[c] = await rowOf(c);
  ok(r.C1 && !r.C1.disabled && /2/.test(r.C1.text) && /1,000\.00/.test(r.C1.text) && /Item จากแท็บ Items 2 รายการ/.test(r.C1.text), 'C1 CAPEX มี 2 Item ผลรวม = ยอดงบ → พร้อมนำเข้า (Item 2) — ' + (r.C1 && r.C1.text.slice(0, 160)));
  ok(r.C2 && r.C2.disabled && /ผลรวม Item 400\.00 ไม่เท่ากับยอดงบ 500\.00/.test(r.C2.text), 'C2 ผลรวม Item 400 ≠ ยอดงบ 500 → ผิด — ' + (r.C2 && r.C2.text.slice(0, 200)));
  ok(r.C3 && !r.C3.disabled && /งบรวม/.test(r.C3.text), 'C3 ไม่มี Item ในแท็บ → งบรวมเหมือนเดิม พร้อมนำเข้า');
  ok(r.O1 && !r.O1.disabled && /240,000\.00/.test(r.O1.text), 'O1 OPEX หลายชั้น (1 / 1.1 / 1.1.1 / 2) ผลรวม Item หลัก = ยอดงบ → พร้อมนำเข้า — ' + (r.O1 && r.O1.text.slice(0, 160)));
  ok(r.O2 && r.O2.disabled && /ไม่พบ Item หลัก 1/.test(r.O2.text), 'O2 Item 1.1 ไม่มี Item หลัก 1 → ผิด — ' + (r.O2 && r.O2.text.slice(0, 200)));
  ok(r.O3 && r.O3.disabled && /เกินวงเงิน Item/.test(r.O3.text), 'O3 Item ย่อยรวม 250,000 เกิน Item แม่ 200,000 → ผิด — ' + (r.O3 && r.O3.text.slice(0, 220)));
  if (process.env.SHOT) await p.screenshot({ path: path.join(process.env.SHOT, 'import-items.png'), fullPage: true });
  await p.click('#importGo'); await p.waitForTimeout(2500);
  const docs = await sql("select data from public.v2_docs where kind = 'budget' and data ->> 'code' in ('C1','C2','C3','O1','O2','O3') order by data ->> 'code'");
  const by = {}; docs.forEach((d) => { by[d.data.code] = d.data; });
  ok(Object.keys(by).sort().join() === 'C1,C3,O1', 'นำเข้าเฉพาะ C1 / C3 / O1 (งบผิดไม่ถูกนำเข้า) — ' + Object.keys(by).join());
  ok(by.C1 && by.C1.structure === 'items' && by.C1.items.length === 2 && by.C1.items[0].code === '1' && by.C1.items[0].amount === 600 && by.C1.state === 'pending_open', 'C1 เป็นงบแยก Item 2 รายการ (600 + 400) สถานะรอ Business ขอดำเนินการใช้งบ');
  ok(by.O1 && by.O1.type === 'CBS' && by.O1.structure === 'items' && by.O1.items.map((i) => i.code + '=' + i.amount).join() === '1=150000,1.1=100000,1.1.1=60000,2=90000', 'O1 OPEX เก็บทุกชั้นพร้อมวงเงินของ Item ย่อย ' + (by.O1 && by.O1.items.map((i) => i.code + '=' + i.amount).join()));
  ok(by.O1 && by.O1.state === 'pending_open' && !by.O1.breakdown, 'O1 รอ Business ขอดำเนินการใช้งบ (ไม่ต้องลง Item ซ้ำ)');
  ok(by.C3 && by.C3.structure === 'project' && by.C3.items.length === 1 && by.C3.items[0].amount === 700, 'C3 ยังเป็นงบรวมทั้งโครงการ');
  ok(by.C1 && by.C1.listGroup !== undefined && by.C1.ownerId === ids.biz, 'ข้อมูลอื่นของงบ (เจ้าของ) ยังอ่านจากแท็บรายการงบตามเดิม');
  // ---- ไฟล์ตัวอย่าง Governance ที่ดาวน์โหลดจากระบบ (มีแท็บ Items) → นำกลับเข้ามาได้
  await go('#/budget/import');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#importTemplateGov')]);
  const tplPath = path.join(os.tmpdir(), 'gov-template-test.xlsx'); await dl.saveAs(tplPath);
  await p.setInputFiles('#importFile', tplPath); await p.waitForTimeout(1800);
  const yy = new Date().getFullYear() + 1;
  const t1 = await rowOf('CX-' + yy + '-001'), t2 = await rowOf('CX-' + yy + '-002'), t3 = await rowOf('OX-' + yy + '-001');
  ok(t1 && !t1.disabled && /Item จากแท็บ Items 2 รายการ/.test(t1.text) && t3 && !t3.disabled && /Item จากแท็บ Items 4 รายการ/.test(t3.text) && t2 && !t2.disabled && /งบรวม/.test(t2.text), 'ไฟล์ตัวอย่าง: CX-001 (2 Item) · OX-001 (4 Item หลายชั้น) พร้อมนำเข้า · CX-002 เป็นงบรวม — ' + [t1, t2, t3].map((x) => x && x.text.slice(0, 120)).join(' || '));
  ok((await p.$$('.alert.error')).length === 0, 'ไฟล์ตัวอย่างไม่มีข้อผิดพลาดของไฟล์');
  ok(errs.length === 0, 'ไม่มี JS error ' + errs.join('|'));
  console.log(fail ? fail + ' FAILED' : 'WEB IMPORTITEMS OK (' + pass + ')');
  await b.close(); await fake.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
