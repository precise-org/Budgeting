/*
 * ทดสอบ Import: บริษัทอ่านจาก "ตัวย่อบริษัท" ในชื่อแท็บชีท (ไม่มีช่องเลือกบริษัทที่หน้า Import)
 *   - ไฟล์เดียวหลายแท็บ หลายบริษัท: "PBI Capex Request" · "pcc opex request" (ไม่สนตัวพิมพ์) · "PBI สรุปโปรเจ็ค" (อ่านกลุ่มรายการของบริษัทนั้น)
 *   - ชื่อแท็บไม่มีตัวย่อ / ตัวย่อติดกับตัวอักษรอื่น (PBIX) / บริษัทนอกสิทธิ์ → งบของแท็บนั้นผิด นำเข้าไม่ได้
 *   - รูปแบบรายการ Item (.csv): ใช้ตัวย่อในชื่อไฟล์
 *   PGDATABASE=sp node web_importco.js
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
  await mk('biz', 'biz@example.com', 'บิสหนึ่ง', 'business', ['PBI', 'PCC', 'ZZZ'], 'ฝ่ายเอ');
  await mk('ctrl', 'ctrl@example.com', 'คุมงบ', 'controller', ['PBI', 'PCC']);   // ผู้คุมงบมีสิทธิ์ PBI + PCC (ไม่มี ZZZ)
  const y = new Date().getFullYear() + 1;
  const GH = ['Capex ID', 'ชื่อโครงการ', 'หน่วยงานที่ขอ', 'มูลค่า Capex รวม (บาท)', 'Owner'];
  const OH = ['Opex ID', 'ชื่อรายการ', 'หน่วยงานที่ขอ', 'มูลค่า Opex รวม (บาท)', 'Owner'];
  const wb = xlsx([
    { name: 'PBI สรุปโปรเจ็ค', rows: [['กลุ่มรายการ', 'ID'], ['กลุ่ม ก', 'G-P1']] },
    { name: 'PBI Capex Request', rows: [GH, ['G-P1', 'งบ PBI', 'ฝ่ายเอ', 1000, 'บิสหนึ่ง']] },
    { name: 'pcc opex request', rows: [OH, ['O-C1', 'งบ PCC โอเพ็กซ์', 'ฝ่ายเอ', 2000, 'บิสหนึ่ง']] },
    { name: 'Capex Request ZZZ', rows: [GH, ['G-Z1', 'งบนอกสิทธิ์', 'ฝ่ายเอ', 300, 'บิสหนึ่ง']] },
    { name: 'Capex Request', rows: [GH, ['G-N1', 'งบไม่มีตัวย่อ', 'ฝ่ายเอ', 400, 'บิสหนึ่ง']] },
    { name: 'PBIX Capex Request', rows: [GH, ['G-X1', 'งบตัวย่อติดตัวอักษร', 'ฝ่ายเอ', 500, 'บิสหนึ่ง']] }
  ]);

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

  await go('#/budget/import');
  ok(!(await p.$('#importCompany')) && !(await p.$('.import-company')), 'ไม่มีช่องเลือกบริษัทที่หน้า Import');
  ok(await p.$eval('#importFile', (e) => !e.disabled), 'เลือกไฟล์ได้ทันที ไม่ต้องเลือกบริษัทก่อน');
  ok(/ตัวย่อในชื่อแท็บ/.test(await p.textContent('.import-steps')), 'คำอธิบายบอกว่าอ่านบริษัทจากตัวย่อในชื่อแท็บ');

  await p.setInputFiles('#importFile', { name: 'multi.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: wb }); await p.waitForTimeout(1500);
  const info = (await p.textContent('.alert.info')).replace(/\s+/g, ' ');
  const infos = (await p.$$eval('.alert.info', (e) => e.map((x) => x.textContent.replace(/\s+/g, ' ')))).join(' | ');
  ok(/"PBI Capex Request" → PBI/.test(infos) && /"pcc opex request" → PCC/.test(infos), 'สรุปบริษัทที่อ่านจากชื่อแท็บ (ไม่สนตัวพิมพ์เล็ก-ใหญ่) — ' + infos.slice(0, 300));
  if (process.env.SHOT) await p.screenshot({ path: path.join(process.env.SHOT, 'import-co.png'), fullPage: true });
  const rp = await rowOf('G-P1'), ro = await rowOf('O-C1'), rz = await rowOf('G-Z1'), rn = await rowOf('G-N1'), rx = await rowOf('G-X1');
  ok(rp && !rp.disabled && /PBI/.test(rp.text), 'แท็บ PBI Capex Request → งบ PBI พร้อมนำเข้า — ' + (rp && rp.text.slice(0, 100)));
  ok(ro && !ro.disabled && /PCC/.test(ro.text), 'แท็บ pcc opex request → งบ PCC (OPEX) พร้อมนำเข้า — ' + (ro && ro.text.slice(0, 100)));
  ok(rz && rz.disabled && /ไม่มีสิทธิ์นำเข้างบของบริษัท ZZZ/.test(rz.text), 'แท็บ ZZZ (นอกสิทธิ์) → ผิด — ' + (rz && rz.text.slice(0, 160)));
  ok(rn && rn.disabled && /ไม่มีตัวย่อบริษัท/.test(rn.text), 'แท็บไม่มีตัวย่อ (ผู้คุมงบมี 2 บริษัท) → ผิด — ' + (rn && rn.text.slice(0, 160)));
  ok(rx && rx.disabled && /ไม่มีตัวย่อบริษัท/.test(rx.text), 'PBIX ไม่ใช่ตัวย่อ PBI (ติดตัวอักษร) → ผิด — ' + (rx && rx.text.slice(0, 160)));
  await p.click('#importGo'); await p.waitForTimeout(2000);
  const d1 = await sql("select data ->> 'company' as co, data ->> 'type' as t, data ->> 'listGroup' as g, company from public.v2_docs where kind = 'budget' and data ->> 'code' in ('G-P1','O-C1') order by data ->> 'code'");
  ok(d1.length === 2 && d1[0].co === 'PBI' && d1[0].g === 'กลุ่ม ก' && d1[0].company === 'PBI' && d1[1].co === 'PCC' && d1[1].t === 'CBS' && d1[1].company === 'PCC', 'นำเข้า: G-P1 → PBI (กลุ่มจากแท็บ PBI สรุปโปรเจ็ค) · O-C1 → PCC — ' + JSON.stringify(d1));
  ok((await sql("select count(*)::int as n from public.v2_docs where kind = 'budget' and data ->> 'code' in ('G-Z1','G-N1','G-X1')"))[0].n === 0, 'งบที่ผิด (ZZZ / ไม่มีตัวย่อ / PBIX) ไม่ถูกนำเข้า');

  // ---- รูปแบบรายการ Item (.csv): ตัวย่อในชื่อไฟล์
  await go('#/budget/import');
  const H = ['ประเภทงบ (CAPEX/OPEX)', 'ปีงบประมาณ', 'รหัสโครงการ', 'ชื่อโครงการ / ชื่องบ', 'หน่วยงาน', 'Business เจ้าของงบ', 'รหัส Item', 'ชื่อ Item', 'วงเงิน (รวม VAT)'];
  const it = csv([H, ['CAPEX', y, 'CP-1', 'งบรายการ', 'ฝ่ายเอ', 'บิสหนึ่ง', 'CP-1-01', 'รายการ', 500]]);
  await p.setInputFiles('#importFile', { name: 'items.csv', mimeType: 'text/csv', buffer: it }); await p.waitForTimeout(1200);
  const r1 = await rowOf('CP-1');
  ok(r1 && r1.disabled && /ไม่มีตัวย่อบริษัท/.test(r1.text), 'csv ไม่มีตัวย่อในชื่อไฟล์ (มี 2 บริษัท) → ผิด — ' + (r1 && r1.text.slice(0, 140)));
  await p.setInputFiles('#importFile', { name: 'PCC-items.csv', mimeType: 'text/csv', buffer: it }); await p.waitForTimeout(1200);
  const r2 = await rowOf('CP-1');
  ok(r2 && !r2.disabled && /PCC/.test(r2.text), 'csv ตัวย่อ PCC ในชื่อไฟล์ → งบ PCC พร้อมนำเข้า — ' + (r2 && r2.text.slice(0, 100)));
  ok(errs.length === 0, 'ไม่มี JS error ' + errs.join('|'));
  await b.close(); await fake.close();
  console.log('web_importco: ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
