/*
 * สร้างภาพประกอบคู่มือ (img/manual/*.png) จากระบบจริงด้วย "ข้อมูลสมมติของฐานทดสอบในเครื่อง" เท่านั้น
 * (ห้ามใช้ข้อมูลบริษัทจริง — ไฟล์ภาพขึ้นเว็บสาธารณะ) · ใส่เลขกำกับจุดที่ต้องกด (วงกลมสีแดง = token --bad)
 *   PGDATABASE=sp node manual_shots.js        (ฐานข้อมูลต้องรัน shim.sql + schema_v2_all.sql แล้ว)
 * รันใหม่ทุกครั้งที่หน้าตาระบบเปลี่ยนจนภาพไม่ตรง
 */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const { startFake } = require('./fake-supabase');
const PAGE = 'file://' + path.resolve(__dirname, '../../index.html');
const OUT = path.resolve(__dirname, '../../img/manual');
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const fake = await startFake({ database: process.env.PGDATABASE || 'sp' });
  const sql = (q, p) => fake.admin('sql', { sql: q, params: p });
  await sql('truncate public.v2_master, public.v2_master_history, public.v2_docs, public.v2_log, public.v2_counters');
  await sql('delete from public.v2_profiles'); await sql('delete from auth.users');
  await sql(`insert into public.v2_master (key, items) values ('companies', '[{"code":"ABC","name":"บริษัท ตัวอย่าง จำกัด"}]'), ('departments', '[{"code":"ฝ่ายผลิต","name":"ฝ่ายผลิต","company":"ABC"}]')`);
  const mk = async (email, name, role, title, withPw) => {
    if (withPw) {
      const u = await fake.admin('user', { email, password: 'Passw0rd1' });
      await sql("insert into public.v2_profiles (id, email, name, role, title, company, companies, department, departments, password_set_at) values ($1,$2,$3,$4,$5,'ABC','{ABC}','ฝ่ายผลิต','{ฝ่ายผลิต}',now())", [u.id, email, name, role, title]);
      return u.id;
    }
    const id = '00000000-0000-4000-8000-0000000000aa';
    await sql("insert into public.v2_profiles (id, email, name, role, title, company, companies, department, departments) values ($1::uuid,$2,$3,$4,$5,'ABC','{ABC}','ฝ่ายผลิต','{ฝ่ายผลิต}')", [id, email, name, role, title]);
  };
  const biz = await mk('somchai@example.com', 'สมชาย ตัวอย่าง', 'business', 'ผู้จัดการฝ่ายผลิต', true);
  const ctl = await mk('malee@example.com', 'มาลี ผู้คุมงบ', 'controller', 'ผู้คุมงบ', true);
  await mk('newuser@example.com', 'สุดา ผู้ใช้ใหม่', 'business', 'เจ้าหน้าที่', false);

  const now = new Date().toISOString();
  const FY = new Date().getFullYear();
  const bud = (id, code, name, state, items, extra) => Object.assign({
    id, type: 'CAPEX', code, name, company: 'ABC', fiscalYear: FY, department: 'ฝ่ายผลิต', ownerId: biz, structure: 'items', state, items,
    submittedAt: now, setup: true, revisions: state === 'active' ? [{ no: 0, at: now, by: ctl, note: '', total: items.reduce((s, i) => s + i.amount, 0), items: [] }] : [],
    activatedAt: state === 'active' ? now : undefined, activatedBy: state === 'active' ? ctl : undefined,
    history: state === 'active' ? [{ at: now, by: ctl, action: 'ยืนยันเปิดใช้งบ', note: 'ผู้คุมงบตรวจเอกสารแล้ว' }] : []
  }, extra || {});
  const docs = [
    bud('s1', 'CPX-2569-001', 'เครื่องจักรสายการผลิตใหม่', 'active', [
      { id: 's1a', code: '1', name: 'เครื่องบรรจุอัตโนมัติ', qty: '1', unit: 'เครื่อง', amount: 800000, vat: 0 },
      { id: 's1b', code: '2', name: 'ระบบสายพานลำเลียง', qty: '1', unit: 'ชุด', amount: 200000, vat: 0 }], { setup: false }),
    bud('s2', 'CPX-2569-002', 'ปรับปรุงห้องเก็บวัตถุดิบ', 'draft', [
      { id: 's2a', code: '1', name: 'ชั้นวางและระบบทำความเย็น', qty: '1', unit: 'งาน', amount: 150000, vat: 0 }], { submittedAt: undefined, setup: false })
  ];
  for (const d of docs) await sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('budget',$1,$2,$3::text,'','','ฝ่ายผลิต',$4::jsonb,1,false,$3::uuid)", [d.id, d.company, biz, JSON.stringify(d)]);

  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1.5 });
  await ctx.addInitScript((cfg) => { window.PROCUREMENT_CONFIG = cfg; }, { supabaseUrl: fake.url, supabaseAnonKey: fake.anonKey });
  const p = await ctx.newPage(); p.setDefaultTimeout(6000);
  // ฐานจำลองไม่รองรับ RPC แบบไม่ล็อกอิน (ตรวจอีเมลตอน "เปิดใช้ครั้งแรก") — ตอบแทนว่า "ยังไม่ได้ตั้งรหัสผ่าน" เฉพาะตอนถ่ายภาพ
  await p.route('**/rpc/v2_activation_status', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '"ready"' }));

  /** วงกลมเลขกำกับ + กรอบ ที่ element — marks = [[selector, เลข, ตำแหน่งวงกลม 'tl'|'tr'|'l'|'r'|'b'|'t'], …] · fill = ใส่กรอบทึบรอบ element */
  const mark = (page, marks) => page.evaluate((ms) => {
    const bad = getComputedStyle(document.documentElement).getPropertyValue('--bad').trim() || '#c0392b';
    document.querySelectorAll('.shot-mark').forEach((n) => n.remove());
    ms.forEach(([sel, n, pos]) => {
      const el = typeof sel === 'string' ? document.querySelector(sel) : null;
      if (!el) throw new Error('ไม่พบ ' + sel);
      const r = el.getBoundingClientRect();
      const x = r.left + scrollX, y = r.top + scrollY;
      const box = document.createElement('div'); box.className = 'shot-mark';
      box.style.cssText = `position:absolute;left:${x - 3}px;top:${y - 3}px;width:${r.width + 6}px;height:${r.height + 6}px;border:3px solid ${bad};border-radius:8px;pointer-events:none;z-index:9998;box-sizing:border-box`;
      document.body.appendChild(box);
      const dot = document.createElement('div'); dot.className = 'shot-mark'; dot.textContent = n;
      const d = 28; let dx = x - d - 8, dy = y + r.height / 2 - d / 2;
      if (pos === 'tl') { dx = x - d / 2; dy = y - d - 4; }
      if (pos === 'tr') { dx = x + r.width - d / 2; dy = y - d - 4; }
      if (pos === 'r') { dx = x + r.width + 8; dy = y + r.height / 2 - d / 2; }
      if (pos === 'b') { dx = x + r.width / 2 - d / 2; dy = y + r.height + 6; }
      if (pos === 't') { dx = x + r.width / 2 - d / 2; dy = y - d - 6; }
      dot.style.cssText = `position:absolute;left:${dx}px;top:${dy}px;width:${d}px;height:${d}px;border-radius:50%;background:${bad};color:#fff;font:700 16px Kanit,Sarabun,sans-serif;display:flex;align-items:center;justify-content:center;pointer-events:none;z-index:9999;box-shadow:0 1px 4px rgba(0,0,0,.3)`;
      document.body.appendChild(dot);
    });
  }, marks);
  const shot = async (name, clipSel) => {
    const file = path.join(OUT, name + '.png');
    if (clipSel) {
      const r = await p.evaluate((s) => { const e = document.querySelector(s).getBoundingClientRect(); return { x: e.left + scrollX, y: e.top + scrollY, width: e.width, height: e.height }; }, clipSel);
      await p.screenshot({ path: file, clip: { x: Math.max(0, r.x - 40), y: Math.max(0, r.y - 40), width: Math.min(1280, r.width + 80), height: r.height + 80 }, fullPage: true });
    } else await p.screenshot({ path: file });
    console.log('ok', name, fs.statSync(file).size);
  };
  const go = async (h) => { await p.evaluate((x) => { location.hash = x; }, h); await p.waitForTimeout(900); };

  // ---------- 1 เข้าสู่ระบบ
  await p.goto(PAGE); await p.waitForTimeout(700);
  // 1ก/1ข: ปุ่ม "เปิดใช้ครั้งแรก" และ "ลืมรหัสผ่าน" (ฟอร์มว่าง ยังไม่กรอกอะไร)
  await mark(p, [['[data-auth-mode=activate]', 1, 'b']]);
  await shot('01a-login-first', '#authCard'); await p.evaluate(() => document.querySelectorAll('.shot-mark').forEach((n) => n.remove()));
  await mark(p, [['[data-auth-mode=forgot]', 1, 'b']]);
  await shot('01b-login-forgot', '#authCard'); await p.evaluate(() => document.querySelectorAll('.shot-mark').forEach((n) => n.remove()));
  await p.fill('[name=email]', 'somchai@example.com'); await p.fill('[name=password]', 'Passw0rd1');
  await mark(p, [['[name=email]', 1, 'l'], ['[name=password]', 2, 'l'], ['#authForm button[type=submit]', 3, 'l']]);
  await shot('01-login', '#authCard');
  await p.evaluate(() => document.querySelectorAll('.shot-mark').forEach((n) => n.remove()));

  // ---------- 2 เปิดใช้ครั้งแรก → กรอกอีเมล → ตั้งรหัสผ่าน
  await p.click('[data-auth-mode=activate]'); await p.waitForTimeout(400);
  await p.fill('[name=email]', 'newuser@example.com');
  await mark(p, [['[name=email]', 1, 'l'], ['#authForm button[type=submit]', 2, 'l']]);
  await shot('02-activate-email', '#authCard');
  await p.click('#authForm button[type=submit]'); await p.waitForTimeout(1200);
  await p.fill('[name=password]', 'Newpass2026'); await p.fill('[name=confirm]', 'Newpass2026');
  await mark(p, [['[name=password]', 1, 'l'], ['[name=confirm]', 2, 'l'], ['#authForm button[type=submit]', 3, 'l']]);
  await shot('03-activate-password', '#authCard');

  // ---------- 3 ลืมรหัสผ่าน
  await p.goto(PAGE); await p.waitForTimeout(600);
  await p.click('[data-auth-mode=forgot]'); await p.waitForTimeout(300);
  await p.fill('[name=email]', 'somchai@example.com');
  await mark(p, [['[name=email]', 1, 'l'], ['#authForm button[type=submit]', 2, 'l']]);
  await shot('04-forgot', '#authCard');

  const clear = () => p.evaluate(() => document.querySelectorAll('.shot-mark').forEach((n) => n.remove()));
  // ---------- 4 หน้าแรกหลังเข้าระบบ
  await p.goto(PAGE); await p.waitForTimeout(600);
  await p.fill('[name=email]', 'somchai@example.com'); await p.fill('[name=password]', 'Passw0rd1');
  await p.click('#authForm button[type=submit]');
  await p.waitForSelector('#userBtn', { state: 'visible' }); await p.waitForTimeout(1500);
  await mark(p, [['#nav', 1, 'r'], ['.head-actions', 2, 't'], ['#bellBtn', 3, 'b'], ['#userBtn', 4, 'b']]);
  await shot('05-home'); await clear();

  // ---------- 5 เมนูซ้าย
  await mark(p, [['#nav a:nth-child(1)', 1, 'r'], ['#nav a:nth-child(2)', 2, 'r']]);
  await shot('06-menu', '#sidebar'); await clear();

  // ---------- 6 กระดิ่ง
  await p.click('#bellBtn'); await p.waitForTimeout(400);
  await mark(p, [['#bellPanel', 1, 'l']]);
  await shot('07-bell'); await clear();
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);

  // ---------- 7 เมนูชื่อผู้ใช้ · บัญชีของฉัน
  await p.click('#userBtn'); await p.waitForTimeout(300);
  await mark(p, [['#userMenu [data-account]', 1, 'l'], ['#userMenu [data-manual]', 2, 'l'], ['#userMenu [data-logout]', 3, 'l']]);
  await shot('08-user-menu'); await clear();
  await p.click('#userMenu [data-account]'); await p.waitForTimeout(800);
  await mark(p, [['#pwForm [name=old], #pwForm input:nth-of-type(1)', 1, 'tl']].slice(0, 0));
  await p.evaluate(() => { const f = document.getElementById('pwForm'); f.closest('section').id = 'pwSection'; });
  const labels = await p.$$eval('#pwForm .field', (a) => a.length);
  await mark(p, [['#pwForm .field:nth-of-type(1)', 1, 'l'], ['#pwForm .field:nth-of-type(2)', 2, 'l'], ['#pwForm .field:nth-of-type(3)', 3, 'l'], ['#pwForm button[type=submit]', 4, 'l']].slice(0, labels >= 3 ? 4 : 2));
  await shot('09-account', '#pwSection'); await clear();

  // ---------- 8 งานทั้งหมด
  await go('#/tasks');
  await mark(p, [['.task-tabs', 1, 'tl'], ['.task-tabs .tab-badge.act', 2, 'tr']]);
  await shot('10-tasks'); await clear();

  // ---------- 9 รายการงบ · หน้างบ · แถบขั้นตอน
  await go('#/my-budgets');
  await mark(p, [['.rr-data-table tbody tr:nth-child(1) a', 1, 'l'], ['.rr-data-table tbody tr:nth-child(1) td:nth-child(5) > *:first-child', 2, 'r']]);
  await shot('11-budgets'); await clear();
  await go('#/budget/s1');
  await p.evaluate(() => {
    const smallest = (txt) => [...document.querySelectorAll('div,section,aside,h2,span')].filter((e) => e.textContent.trim().startsWith(txt)).sort((x, y) => x.textContent.length - y.textContent.length)[0];
    smallest('งบคงเหลือ').closest('.card, section, div').id = 'shotRemain';
    document.querySelector('.table-wrap').id = 'shotItems';
    const pill = [...document.querySelectorAll('.page-head span, .page-head em, .page-head div')].find((e) => e.textContent.trim() === 'เปิดใช้งบ'); if (pill) pill.id = 'shotState';
  });
  await mark(p, [['#shotState', 1, 't'], ['.head-actions', 2, 't'], ['#shotRemain', 3, 'l'], ['#shotItems', 4, 'l']]);
  await shot('12-budget-detail'); await clear();
  await go('#/budget/s2');
  await shot('13-stepper', '.stepper-card');

  // ---------- 10 มือถือ
  const mctx = await b.newContext({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 2 });
  await mctx.addInitScript((cfg) => { window.PROCUREMENT_CONFIG = cfg; }, { supabaseUrl: fake.url, supabaseAnonKey: fake.anonKey });
  const m = await mctx.newPage(); m.setDefaultTimeout(6000);
  await m.goto(PAGE); await m.waitForTimeout(600);
  await m.fill('[name=email]', 'somchai@example.com'); await m.fill('[name=password]', 'Passw0rd1');
  await m.click('#authForm button[type=submit]');
  await m.waitForSelector('#userBtn', { state: 'visible' }); await m.waitForTimeout(1500);
  await mark(m, [['#menuToggle', 1, 'b']]);
  await m.screenshot({ path: path.join(OUT, '14-mobile-home.png') });
  await m.evaluate(() => document.querySelectorAll('.shot-mark').forEach((n) => n.remove()));
  await m.click('#menuToggle'); await m.waitForTimeout(400);
  await mark(m, [['#nav a:nth-child(1)', 1, 'r'], ['#nav a:nth-child(2)', 2, 'r']]);
  await m.screenshot({ path: path.join(OUT, '15-mobile-menu.png') });
  console.log('ok mobile');
  await mctx.close();
  await b.close(); await fake.close();
})().catch((e) => { console.error(e); process.exit(1); });
