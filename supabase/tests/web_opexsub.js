/*
 * ทดสอบ OPEX ที่มี Item ย่อย — Business สร้างได้เลยตั้งแต่ขออนุมัติ (ไม่ต้องรอเปิดใช้งบ)
 *   - ปุ่ม "+ ย่อย" ต่อรหัส (1 → 1.1 → 1.1.1, ไม่เกิน 3 ระดับ) · CAPEX ไม่มีปุ่ม
 *   - ยอดรวมนับเฉพาะ Item หลัก · Item ย่อยเว้นวงเงินว่างได้ · วงเงินย่อยรวมเกิน Item หลัก = บันทึกไม่ได้
 *   - รหัสผิดรูปแบบ / ไม่มี Item แม่ = บันทึกไม่ได้ · ลบ Item หลักลบลูกด้วย
 *   - บันทึกผ่านเซิร์ฟเวอร์ได้จริง · เปิดแก้ใหม่แล้ว Item ย่อยกลับมาครบ · Memo แสดง Item ย่อยใต้ Item หลัก
 *   PGDATABASE=<db> node web_opexsub.js   (ฐานข้อมูลต้องรัน shim.sql + schema_v2_all.sql แล้ว)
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
  const u = await fake.admin('user', { email: 'biz@example.com', password: 'Passw0rd1' });
  await sql("insert into public.v2_profiles (id, email, name, role, company, companies, password_set_at) values ($1,$2,'บิส','business','PBI','{PBI}',now())", [u.id, 'biz@example.com']);
  await sql('update public.v2_profiles set departments = $1, department = $2 where id = $3::uuid', [['ฝ่าย'], 'ฝ่าย', u.id]);
  const docByCode = async (c) => (await sql("select id, data, version from public.v2_docs where kind = 'budget' and data->>'code' = $1", [c]))[0];

  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1400, height: 900 } });
  await ctx.addInitScript((cfg) => { window.PROCUREMENT_CONFIG = cfg; }, { supabaseUrl: fake.url, supabaseAnonKey: fake.anonKey });
  const p = await ctx.newPage(); p.setDefaultTimeout(6000);
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  const dialogs = []; p.on('dialog', (d) => { dialogs.push(d.message()); d.accept().catch(() => {}); });
  await p.goto(PAGE);
  await p.fill('[name=email]', 'biz@example.com'); await p.fill('[name=password]', 'Passw0rd1');
  await p.click('#authForm button[type=submit]');
  await p.waitForSelector('#userBtn', { state: 'visible' }); await p.waitForTimeout(1200);
  const go = async (h) => { await p.evaluate((x) => { location.hash = x; }, h); await p.waitForTimeout(900); };
  const txt = (sel) => p.textContent(sel).then((t) => (t || '').replace(/\s+/g, ' ').trim());
  const rowsOf = () => p.$$eval('#itemRows tr', (trs) => trs.map((tr) => [tr.querySelector('[name=itCode]').value, tr.querySelector('[name=itName]').value, tr.querySelector('[name=itAmount]').value, tr.className]));
  const codes = async () => (await rowsOf()).map((x) => x[0]).join();
  const idxOf = async (c) => (await rowsOf()).findIndex((x) => x[0] === c);
  const rowEl = async (i) => (await p.$$('#itemRows tr'))[i];
  const setRow = async (i, code, name, amt) => {
    const tr = await rowEl(i);
    if (code !== null) await (await tr.$('[name=itCode]')).fill(code);
    if (name !== null) await (await tr.$('[name=itName]')).fill(name);
    if (amt !== null) await (await tr.$('[name=itAmount]')).fill(amt);
  };
  const subVisible = async (i) => (await (await rowEl(i)).$('[data-add-sub-row]')).isVisible();
  const clickSub = async (i) => { await (await (await rowEl(i)).$('[data-add-sub-row]')).click(); await p.waitForTimeout(250); };
  const create = async () => { dialogs.length = 0; await p.click('#budgetForm button[data-action="create"]'); await p.waitForTimeout(1500); };

  // ---------- เปิดฟอร์มใหม่ เลือก OPEX
  await go('#/budget/new');
  await p.evaluate(() => { const r = document.querySelector('[name=type][value=CBS]'); r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); });
  await p.waitForTimeout(300);
  await p.fill('#budgetForm [name=code]', 'OPX-SUB'); await p.fill('#budgetForm [name=name]', 'งบ OPEX ที่มี Item ย่อย');
  ok(await subVisible(0), 'OPEX: แถวแรกมีปุ่ม + ย่อย');
  await setRow(0, '1', 'ค่าบริการ', '100000');
  await clickSub(0);
  let r = await rowsOf();
  ok(r.length === 2 && r[1][0] === '1.1' && /lv1/.test(r[1][3]), 'กด + ย่อย ที่ 1 → ได้ 1.1 (ระดับ 1): ' + JSON.stringify(r));
  await setRow(1, null, 'ค่าบริการ A', '60000');
  await clickSub(1);
  ok((await codes()) === '1,1.1,1.1.1' && /lv2/.test((await rowsOf())[2][3]), 'กด + ย่อย ที่ 1.1 → ได้ 1.1.1: ' + await codes());
  ok(!(await subVisible(2)), 'ระดับ 3 (1.1.1) ไม่มีปุ่ม + ย่อย');
  await clickSub(0);
  ok((await codes()) === '1,1.1,1.1.1,1.2', 'กด + ย่อย ที่ 1 อีกครั้ง → 1.2 ต่อท้ายกลุ่ม 1: ' + await codes());
  await setRow(await idxOf('1.1.1'), null, 'ค่าบริการ A-1', '30000');
  await setRow(await idxOf('1.2'), null, 'ค่าบริการ B', '');
  // ---------- ยอดรวมนับเฉพาะ Item หลัก
  ok((await txt('#itemsTotal')) === '100,000.00', 'ยอดรวมนับเฉพาะ Item หลัก (100,000.00): ' + await txt('#itemsTotal'));
  ok(/Item ย่อย 3/.test(await txt('#sumItems')), 'สรุปด้านข้างบอกจำนวน Item ย่อย: ' + await txt('#sumItems'));
  // ---------- Item หลักที่ 2
  await p.click('[data-add-row]'); await p.waitForTimeout(200);
  r = await rowsOf();
  ok(r[r.length - 1][0] === '2', 'เพิ่มรายการหลัก → รหัสถัดไป 2: ' + r[r.length - 1][0]);
  await setRow(r.length - 1, null, 'ค่าเช่า', '50000');
  ok(/150,000/.test(await txt('#itemsTotal')), 'ยอดรวม = 150,000: ' + await txt('#itemsTotal'));
  // ---------- วงเงินย่อยเกิน Item หลัก
  await setRow(await idxOf('1.2'), null, null, '20000');
  await setRow(await idxOf('1.1'), null, null, '90000'); // 90,000 + 20,000 > 100,000
  await create();
  ok(!(await docByCode('OPX-SUB')) && (dialogs.some((d) => /เกิน/.test(d)) || /เกินวงเงิน/.test(await txt('#app'))), 'Item ย่อยรวมเกิน Item หลัก → บันทึกไม่ได้ + แจ้งเตือน: ' + dialogs.join('|'));
  await setRow(await idxOf('1.1'), null, null, '60000');
  // ---------- รหัสย่อยไม่มีแม่ / รูปแบบผิด
  await p.click('[data-add-row]'); await p.waitForTimeout(200);
  const n = (await rowsOf()).length - 1;
  await setRow(n, '9.1', 'ไม่มีแม่', '1000');
  await create();
  ok(!(await docByCode('OPX-SUB')) && (dialogs.some((d) => /9\.1/.test(d)) || /9\.1/.test(await txt('#app'))), 'รหัสย่อยไม่มี Item แม่ → บันทึกไม่ได้: ' + dialogs.join('|'));
  await setRow(n, 'abc.1', null, null);
  await create();
  ok(!(await docByCode('OPX-SUB')), 'รหัสย่อยรูปแบบผิด → บันทึกไม่ได้');
  await (await (await rowEl(n)).$('[data-remove-item]')).click(); await p.waitForTimeout(250);
  // ---------- บันทึกจริง
  await create(); await p.waitForTimeout(800);
  const d = await docByCode('OPX-SUB');
  ok(!!d, 'บันทึกงบ OPEX ที่มี Item ย่อยผ่านเซิร์ฟเวอร์ได้ (ตอนร่าง ยังไม่ต้องเปิดใช้)');
  const items = d ? d.data.items : [];
  ok(items.map((x) => x.code).join() === '1,1.1,1.1.1,1.2,2', 'เก็บ Item ย่อยครบตามลำดับ: ' + items.map((x) => x.code).join());
  const it = (c) => items.find((x) => x.code === c) || {};
  const tot = (x) => Number(x.amount || 0) + Number(x.vat || 0);
  ok(it('1.1').name === 'ค่าบริการ A' && it('1.1.1').name === 'ค่าบริการ A-1' && it('1.2').name === 'ค่าบริการ B', 'ชื่อ Item ย่อยครบ');
  ok(tot(it('1.1')) === 60000 && tot(it('1.1.1')) === 30000 && tot(it('1.2')) === 20000, 'วงเงิน Item ย่อยเก็บถูก');
  ok(!!d && d.data.state === 'draft', 'ยังเป็นร่าง');
  if (!d) { await b.close(); await fake.close(); console.log('FAILED', pass, fail); process.exit(1); }
  // ---------- เปิดแก้ใหม่
  await go('#/budget/' + d.id + '/edit');
  r = await rowsOf();
  ok((await codes()) === '1,1.1,1.1.1,1.2,2', 'เปิดแก้ใหม่: Item ย่อยกลับมาครบ: ' + await codes());
  ok(r.find((x) => x[0] === '1.1.1')[3].includes('lv2') && /150,000/.test(await txt('#itemsTotal')), 'เปิดแก้ใหม่: ระดับและยอดรวมถูก');
  await (await (await rowEl(0)).$('[data-remove-item]')).click(); await p.waitForTimeout(300);
  ok((await codes()) === '2', 'ลบ Item หลัก 1 → ลบ 1.1 / 1.1.1 / 1.2 ด้วย: ' + await codes());
  // ---------- Memo: Item ย่อยแสดงใต้ Item หลัก · ยอดรวมตรง (ไม่ได้บันทึกการลบข้างบน)
  await go('#/budget/' + d.id + '/memo');
  const memo = await txt('.memo-sum');
  ok(/ค่าบริการ/.test(memo) && /1\.1 ค่าบริการ A/.test(memo) && /1\.1\.1 ค่าบริการ A-1/.test(memo) && /150,000/.test(memo), 'Memo: Item หลัก + Item ย่อยใต้ Item หลัก + ยอดรวม 150,000: ' + memo.slice(0, 250));
  // ---------- CAPEX: ไม่มีปุ่ม + ย่อย
  await go('#/budget/new');
  await p.evaluate(() => { const r = document.querySelector('[name=type][value=CAPEX]'); r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); });
  await p.waitForTimeout(300);
  ok(!(await subVisible(0)), 'CAPEX: ไม่มีปุ่ม + ย่อย');
  ok(errs.length === 0, 'ไม่มี JS error ' + errs.join('|'));
  await b.close(); await fake.close();
  console.log(fail ? 'FAILED' : 'OK', pass, 'passed', fail, 'failed');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
