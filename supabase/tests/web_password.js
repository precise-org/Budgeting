/*
 * ทดสอบปุ่มรูปตาในช่องรหัสผ่าน (หน้าเว็บจริง ↔ fake-supabase):
 *   - ทุกช่อง input[type=password] มีปุ่ม .pw-toggle · กดแล้วแสดงรหัสที่พิมพ์ (type=text) · กดอีกครั้งซ่อน · ค่าในช่องไม่เปลี่ยน
 *   - ช่องที่บังคับกรอกยังมีดอกจันสีแดง · ล็อกอินได้ทั้งตอนแสดงและซ่อนรหัส
 *   - ช่องรหัสผ่านที่เพิ่มเข้ามาภายหลัง (ฟอร์มอื่น) ได้ปุ่มอัตโนมัติ และไม่ซ้อนปุ่ม
 *   PGDATABASE=sp node web_password.js     (ฐานข้อมูลต้องรัน shim.sql + schema_v2.sql + schema_v2b.sql แล้ว)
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
  const u = await fake.admin('user', { email: 'biz@example.com', password: 'Passw0rd1' });
  await sql("insert into public.v2_profiles (id, email, name, role, company, companies, department, departments, password_set_at) values ($1,'biz@example.com','บิส','business','PBI','{PBI}','ฝ่าย','{ฝ่าย}',now())", [u.id]);

  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.addInitScript((cfg) => { window.PROCUREMENT_CONFIG = cfg; }, { supabaseUrl: fake.url, supabaseAnonKey: fake.anonKey });
  const p = await ctx.newPage(); p.setDefaultTimeout(6000);
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(PAGE); await p.waitForTimeout(600);

  const pw = '#authForm [name=password]';
  ok((await p.$$('#authForm .pw-toggle')).length === 1, 'หน้าเข้าสู่ระบบ: ช่องรหัสผ่านมีปุ่มรูปตา 1 ปุ่ม');
  ok(await p.getAttribute('#authForm .pw-toggle', 'aria-label') === 'แสดงรหัสผ่าน', 'ปุ่มมีคำอธิบาย "แสดงรหัสผ่าน"');
  const star = await p.$eval(pw, (i) => getComputedStyle(i.closest('.field').querySelector(':scope > span'), '::after').content);
  ok(/\*/.test(star), 'ช่องรหัสผ่านยังมีดอกจัน (บังคับกรอก) — ได้ ' + star);
  // ปุ่มอยู่ในกรอบช่องกรอก (ด้านขวา)
  const box = await p.$eval(pw, (i) => { const a = i.getBoundingClientRect(); const c = i.parentNode.querySelector('.pw-toggle').getBoundingClientRect(); return { inside: c.left > a.left && c.right <= a.right + 1 && c.top >= a.top - 1 && c.bottom <= a.bottom + 1, right: a.right - c.right }; });
  ok(box.inside && box.right < 12, 'ปุ่มรูปตาอยู่ในช่อง ชิดขวา — ' + JSON.stringify(box));

  await p.fill('[name=email]', 'biz@example.com'); await p.fill(pw, 'Passw0rd1');
  await p.click('#authForm .pw-toggle');
  ok(await p.getAttribute(pw, 'type') === 'text' && await p.inputValue(pw) === 'Passw0rd1', 'กดรูปตา → เห็นรหัสที่พิมพ์ (type=text) ค่าเดิม');
  ok(await p.getAttribute('#authForm .pw-toggle', 'aria-label') === 'ซ่อนรหัสผ่าน' && await p.getAttribute('#authForm .pw-toggle', 'aria-pressed') === 'true', 'ปุ่มเปลี่ยนเป็น "ซ่อนรหัสผ่าน"');
  ok(await p.evaluate(() => document.activeElement && document.activeElement.name === 'password'), 'กดแล้ว cursor กลับไปที่ช่องรหัสผ่าน');
  await p.click('#authForm .pw-toggle');
  ok(await p.getAttribute(pw, 'type') === 'password', 'กดอีกครั้ง → ซ่อนรหัส');
  ok(!(await p.evaluate(() => document.querySelector('#userBtn') && getComputedStyle(document.querySelector('#userBtn')).visibility === 'visible' && !document.querySelector('#userBtn').hidden && document.body.classList.contains('auth-screen') === false)), 'กดรูปตาไม่ได้ส่งฟอร์ม (ยังอยู่หน้าเข้าสู่ระบบ)');
  if (process.env.SHOT_DIR) { await p.click('#authForm .pw-toggle'); await p.screenshot({ path: process.env.SHOT_DIR + '/pw_login.png' }); await p.click('#authForm .pw-toggle'); }

  // ช่องรหัสผ่านที่เพิ่มภายหลัง (เช่น ฟอร์มตั้ง / เปลี่ยนรหัสผ่าน) ได้ปุ่มอัตโนมัติ ไม่ซ้อน
  const added = await p.evaluate(async () => {
    const f = document.createElement('form');
    f.innerHTML = '<label class="field"><span>รหัสผ่านใหม่</span><input name="x1" type="password" required></label><label class="field"><span>ยืนยัน</span><input name="x2" type="password"></label>';
    document.getElementById('app').appendChild(f);
    await new Promise((r) => setTimeout(r, 50));
    const n1 = f.querySelectorAll('.pw-toggle').length;
    document.getElementById('app').appendChild(f); // ย้ายตำแหน่งซ้ำ ต้องไม่ใส่ปุ่มซ้ำ
    await new Promise((r) => setTimeout(r, 50));
    return [n1, f.querySelectorAll('.pw-toggle').length];
  });
  ok(added[0] === 2 && added[1] === 2, 'ช่องรหัสผ่านที่เพิ่มภายหลังได้ปุ่มทุกช่อง ไม่ซ้อน — ได้ ' + added.join('/'));

  // ล็อกอินได้ตามปกติ (แม้กดแสดงรหัสอยู่)
  await p.click('#authForm .pw-toggle');
  await p.click('#authForm button[type=submit]');
  await p.waitForSelector('#userBtn', { state: 'visible' }); await p.waitForTimeout(800);
  ok(!(await p.evaluate(() => document.body.classList.contains('auth-screen'))), 'ล็อกอินสำเร็จขณะแสดงรหัส');
  ok(errs.length === 0, 'ไม่มี JS error ' + errs.join('|'));
  await b.close(); await fake.close();
  console.log('pass', pass, 'fail', fail);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
