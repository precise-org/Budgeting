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
  const pim = await mk('pim@example.com', 'พิมพ์ ธุรการ', 'assistant', 'ธุรการ', true);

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

  // ================= หมวด Business (20-…) =================
  const ins = (d) => sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('budget',$1,$2,$3::text,'','','ฝ่ายผลิต',$4::jsonb,1,false,$3::uuid)", [d.id, d.company, biz, JSON.stringify(d)]);
  await ins(bud('s3', 'CPX-2569-003', 'ระบบกล้องวงจรปิด', 'pending_open', [{ id: 's3a', code: '1', name: 'กล้องวงจรปิด 16 ตัว', qty: '1', unit: 'ชุด', amount: 300000, vat: 0 }], { setup: true }));
  await ins(bud('s4', 'OPX-2569-001', 'ค่าบริการซอฟต์แวร์', 'active', [
    { id: 's4a', code: '1', name: 'ค่าเช่าซอฟต์แวร์', qty: '12', unit: 'เดือน', amount: 120000, vat: 0 },
    { id: 's4b', code: '2', name: 'ค่าอบรม', qty: '2', unit: 'หลักสูตร', amount: 40000, vat: 0 }], { type: 'CBS', code: 'OPX-2569-001' }));
  await ins(bud('s5', 'CPX-2570-001', 'ติดตั้งระบบโซลาร์เซลล์', 'active', [
    { id: 's5a', code: '1', name: 'แผงโซลาร์และอินเวอร์เตอร์', qty: '1', unit: 'ชุด', amount: 1200000, vat: 0 }], { fiscalYear: FY + 1, setup: false }));
  await p.reload(); await p.waitForTimeout(1800);
  const tag = (id, fn) => p.evaluate(([i, f]) => { const e = (new Function('return (' + f + ')'))()(); if (!e) throw new Error('ไม่พบ ' + i); e.id = i; }, [id, fn.toString()]);
  const byText = (sel, txt) => `() => [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.textContent.trim().indexOf(${JSON.stringify(txt)}) === 0 && e.offsetParent)`;

  const goB = async (h) => { await go('#/my-budgets'); await go(h); };
  // 20 รายการงบของฉัน
  await go('#/my-budgets');
  await mark(p, [['a[href="#/budget/new"]', 1, 'b']]);
  await shot('20-biz-list'); await clear();

  // 21-23 ขออนุมัติงบ CAPEX ใหม่
  await go('#/budget/new');
  await p.fill('#budgetForm [name=code]', 'CPX-2569-010'); await p.fill('#budgetForm [name=name]', 'จัดซื้อรถยกไฟฟ้า');
  await p.evaluate(() => { document.querySelector('#budgetForm [name=code]').closest('section, .card').id = 'shotSec1'; document.querySelector('#itemRows').closest('section, .card').id = 'shotSec2'; document.querySelector('#budgetForm button[data-action=create]').closest('.card, .actions, div').id = 'shotFoot'; document.querySelector('[name=type][value=CAPEX]').closest('label').id = 'shotType'; });
  await mark(p, [['#shotType', 1, 'l'], ['#budgetForm [name=code]', 2, 'tr'], ['#budgetForm [name=name]', 3, 'tr']]);
  await shot('21-new-info', '#shotSec1'); await clear();
  const r0 = (await p.$$('#itemRows tr'))[0];
  await (await r0.$('[name=itCode]')).fill('1'); await (await r0.$('[name=itName]')).fill('รถยกไฟฟ้า 2 ตัน'); await (await r0.$('[name=itAmount]')).fill('500000');
  await p.click('[data-add-row]'); await p.waitForTimeout(200);
  const r1 = (await p.$$('#itemRows tr'))[1];
  await (await r1.$('[name=itCode]')).fill('2'); await (await r1.$('[name=itName]')).fill('แท่นชาร์จ'); await (await r1.$('[name=itAmount]')).fill('80000');
  await p.evaluate(() => { document.activeElement && document.activeElement.blur(); });
  await mark(p, [['#itemRows tr:nth-child(1) [name=itCode]', 1, 'tr'], ['#itemRows tr:nth-child(1) [name=itName]', 2, 'tr'], ['#itemRows tr:nth-child(1) [name=itAmount]', 3, 'tr'], ['[data-add-row]', 4, 'r']]);
  await shot('22-new-items', '#shotSec2'); await clear();
  await mark(p, [['#budgetForm button[data-action=draft]', 1, 't'], ['#budgetForm button[data-action=create]', 2, 't']]);
  await shot('23-new-save', '#shotFoot'); await clear();
  await p.click('#budgetForm button[data-action=create]'); await p.waitForTimeout(1800);
  await tag('shotMeet', byText('a.btn.small', 'สรุปรายการที่ขอ (PDF)').replace('a.btn.small', 'a.btn.small').toString());
  await p.evaluate(() => { document.getElementById('submitBudget').parentElement.id = 'shotMeetBox'; });
  await mark(p, [['#shotMeet', 1, 'r'], ['#submitBudget [name=meetingNo]', 2, 'l'], ['#submitBudget .file-btn', 3, 'r'], ['#submitBudget button[type=submit]', 4, 'l']]);
  await shot('24-draft-meeting', '#shotMeetBox'); await clear();

  // 25 งบที่ผู้คุมงบลงให้ (ยังไม่เปิดใช้งบ)
  await goB('#/budget/s3');
  await tag('shotMemoBtn', byText('a.btn', 'ทำ Memo'));
  await mark(p, [['#shotMemoBtn', 1, 'r']]);
  await p.waitForTimeout(600);
  await shot('25-pending-open'); await clear();

  // 26 OPEX: ปุ่ม + ย่อย
  await go('#/budget/new');
  await p.evaluate(() => { const r = document.querySelector('[name=type][value=CBS]'); r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); });
  await p.waitForTimeout(400);
  await p.fill('#budgetForm [name=code]', 'OPX-2569-010'); await p.fill('#budgetForm [name=name]', 'ค่าบริการระบบ');
  await p.evaluate(() => { document.querySelector('#itemRows').closest('section, .card').id = 'shotSec2'; });
  await mark(p, [['#itemRows tr:nth-child(1) [data-add-sub-row]', 1, 'r']]);
  await shot('26-opex-new-sub', '#shotSec2'); await clear();

  // 25b หน้าทำ Memo
  await goB('#/budget/s3/memo'); await p.waitForTimeout(600);
  await tag('shotMemoPrint', byText('button, a.btn', 'บันทึกและดูฉบับพิมพ์'));
  await mark(p, [['#shotMemoPrint', 1, 't']]);
  await shot('25b-memo-form'); await clear();
  // 26b OPEX: บันทึกร่างแล้วต้องทำ Memo
  await go('#/budget/new');
  await p.evaluate(() => { const r = document.querySelector('[name=type][value=CBS]'); r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); });
  await p.waitForTimeout(400);
  await p.fill('#budgetForm [name=code]', 'OPX-2569-010'); await p.fill('#budgetForm [name=name]', 'ค่าบริการระบบ');
  const o0 = (await p.$$('#itemRows tr'))[0];
  await (await o0.$('[name=itCode]')).fill('1'); await (await o0.$('[name=itName]')).fill('ค่าบริการรายเดือน'); await (await o0.$('[name=itAmount]')).fill('120000');
  await p.click('#budgetForm button[data-action=create]'); await p.waitForTimeout(1800);
  await p.evaluate(() => { document.getElementById('submitBudget').parentElement.id = 'shotOpexSteps'; });
  await tag('shotOpexMemo', byText('a.btn', 'ทำ Memo'));
  await mark(p, [['#shotOpexMemo', 1, 'r']]);
  await shot('29-opex-draft-steps', '#shotOpexSteps'); await clear();

  // 27 จัดการ Item ย่อย (OPEX ที่เปิดใช้งบแล้ว)
  await goB('#/budget/s4');
  await tag('shotSubBtn', byText('a.btn', 'จัดการ Item ย่อย'));
  await mark(p, [['#shotSubBtn', 1, 'b'], ['a[href="#/request/new/s4"]', 2, 't']]);
  await shot('27-opex-detail'); await clear();
  await goB('#/budget/s4/items');
  await mark(p, [['[data-add-sub]', 1, 'l'], ['main button.btn.primary', 2, 't']]);
  await shot('28-opex-subitems'); await clear();

  // 30 หน้างบที่เปิดใช้แล้ว: ปุ่มที่ Business ใช้บ่อย
  await goB('#/budget/s1');
  await tag('shotReqBtn', byText('a.btn', 'ขอเบิกใช้งบ')); await tag('shotChgBtn', byText('a.btn', 'ขอเพิ่มงบ')); await tag('shotCfBtn', byText('a.btn', 'วาง Plan Cashflow'));
  await p.evaluate(() => { const a = [...document.querySelectorAll('main a.btn.small')].find((e) => e.textContent.trim() === 'ขอใช้'); a.id = 'shotUseBtn'; });
  await mark(p, [['#shotReqBtn', 1, 't'], ['#shotChgBtn', 2, 't'], ['#shotCfBtn', 3, 't'], ['#shotUseBtn', 4, 't']]);
  await shot('30-active-buttons'); await clear();

  // 31-33 ขอเบิกใช้งบ
  await goB('#/request/new/s1');
  await p.evaluate(() => { const f = document.querySelector('#requestForm'); f.querySelectorAll('.card, section').forEach((c, i) => { c.dataset.shotIdx = i; }); });
  await p.evaluate(() => { document.querySelector('#requestForm [name=type][value], #requestForm input[type=radio]').closest('section, .card').id = 'shotReqType'; document.querySelector('#addGroup').closest('section, .card').id = 'shotReqInfo'; });
  await mark(p, [['#shotReqType label:nth-of-type(1)', 1, 'tl'], ['#shotReqType label:nth-of-type(2)', 2, 'tl'], ['#shotReqType label:nth-of-type(3)', 3, 'tl'], ['#shotReqType label:nth-of-type(4)', 4, 'tl']]);
  await shot('31-request-type', '#shotReqType'); await clear();
  await p.selectOption('#requestForm select >> nth=0', { index: 1 }).catch(() => {});
  await p.fill('#requestForm input[placeholder^="วัตถุประสงค์"]', 'จัดซื้อเครื่องบรรจุอัตโนมัติ สายการผลิตใหม่');
  await p.fill('#requestForm input[placeholder^="เช่น เครื่องชั่ง"]', 'เครื่องบรรจุอัตโนมัติ รุ่น A1').catch(() => {});
  await p.fill('#requestForm input[placeholder="0.00"] >> nth=0', '500000').catch(() => {});
  await p.evaluate(() => { document.activeElement && document.activeElement.blur(); });
  await p.evaluate(() => { document.querySelector('#requestForm .attach-box').id = 'shotAttach'; document.querySelector('#requestForm input[placeholder="0.00"]').id = 'shotAmt'; document.querySelector('#requestForm [data-action=send]').parentElement.id = 'shotSendBox'; document.querySelector('#requestForm select').id = 'shotItemSel'; document.querySelector('#requestForm input[placeholder^="วัตถุประสงค์"]').id = 'shotPurpose'; });
  await mark(p, [['#shotItemSel', 1, 'l'], ['#shotPurpose', 2, 'l'], ['#shotAmt', 3, 'b'], ['#shotAttach', 4, 'l']]);
  await shot('32-request-form', '#shotReqInfo'); await clear();
  await mark(p, [['#requestForm [data-action=send]', 1, 'l']]);
  await shot('33-request-send', '#shotSendBox'); await clear();

  // 34 ขอเพิ่มงบ
  await goB('#/change/new/s1');
  await p.fill('main textarea', 'ราคาเครื่องจักรสูงกว่าที่ประมาณการ จึงขอเพิ่มวงเงินรายการที่ 1');
  await p.fill('main tbody tr:nth-child(1) input:not([type=hidden])', '50000');
  await p.evaluate(() => { document.activeElement && document.activeElement.blur(); });
  await tag('shotChgSave', byText('main button', 'บันทึก'));
  await p.evaluate(() => { document.querySelector('main textarea').closest('form, .card, section').id = 'shotChg'; });
  await mark(p, [['main textarea', 1, 'tr'], ['main tbody tr:nth-child(1) input:not([type=hidden])', 2, 'r'], ['#addCh', 3, 'l'], ['#shotChgSave', 4, 'b']]);
  await shot('34-change-form', '#shotChg'); await clear();

  // 35-36 Plan Cashflow
  await goB('#/budget/s5/cashflow');
  await p.evaluate(() => { document.querySelector('button[data-spread]').closest('section, .card').id = 'shotCf'; });
  await mark(p, [['#shotCf tbody tr:nth-child(1) input', 1, 'l'], ['button[data-spread]', 2, 't']]);
  const cfr = await p.evaluate(() => { const c = document.getElementById('shotCf').getBoundingClientRect(); const t = document.querySelectorAll('#shotCf tbody tr')[2].getBoundingClientRect(); return { x: c.left + scrollX, y: c.top + scrollY, w: c.width, bottom: t.bottom + scrollY }; });
  await p.screenshot({ path: path.join(OUT, '35-cashflow-top.png'), clip: { x: Math.max(0, cfr.x - 40), y: cfr.y - 40, width: Math.min(1280 - Math.max(0, cfr.x - 40), cfr.w + 80), height: cfr.bottom - cfr.y + 90 }, fullPage: true });
  console.log('ok 35-cashflow-top'); await clear();
  await p.evaluate(() => { const b = [...document.querySelectorAll('main button')].find((e) => e.textContent.trim() === 'บันทึก Plan Cashflow'); b.id = 'shotCfSave'; b.closest('.card, section, div').id = 'shotCfFoot'; });
  await mark(p, [['#shotCfSave', 1, 't']]);
  await shot('36-cashflow-save', '#shotCfFoot'); await clear();

  // ================= เปิดใช้งบ: ลงรายละเอียด Item + Plan Cashflow (37-41) =================
  await ins(bud('s6', 'CPX-2569-006', 'ปรับปรุงอาคารสำนักงาน', 'pending_open', [{ id: 's6a', code: '-', name: 'งบรวมทั้งโครงการ', qty: '', unit: '', amount: 600000, vat: 0 }], { setup: true, structure: 'project' }));
  await ins(bud('s7', 'CPX-2570-002', 'เครื่องจักรสายการผลิตที่ 2', 'pending_open', [{ id: 's7a', code: '1', name: 'เครื่องจักรหลัก', qty: '1', unit: 'ชุด', amount: 900000, vat: 0 }], { setup: true, fiscalYear: FY + 1, openMemo: { no: 'M-ตัวอย่าง-001', files: [], createdAt: now } }));
  await p.reload(); await p.waitForTimeout(1800);
  await goB('#/budget/s6');
  await p.evaluate(() => { document.querySelector('a[href$="/breakdown"]').closest('section').id = 'shotOpenCard'; });
  await mark(p, [['a[href$="/breakdown"]', 1, 'r']]);
  await shot('37-open-needs-items', '#shotOpenCard'); await clear();
  await goB('#/budget/s6/breakdown');
  const bd = await p.$$('#bdRows tr');
  await (await bd[0].$('[name=bdCode]')).fill('1'); await (await bd[0].$('[name=bdName]')).fill('งานปรับปรุงโครงสร้างอาคาร'); await (await bd[0].$('[name=bdAmt]')).fill('400000');
  await (await bd[1].$('[name=bdCode]')).fill('2'); await (await bd[1].$('[name=bdName]')).fill('ระบบไฟฟ้าและปรับอากาศ'); await (await bd[1].$('[name=bdAmt]')).fill('200000');
  await p.evaluate(() => { document.activeElement && document.activeElement.blur(); });
  await mark(p, [['#bdRows tr:nth-child(1) [name=bdCode]', 1, 'tr'], ['#bdRows tr:nth-child(1) [name=bdName]', 2, 'tr'], ['#bdRows tr:nth-child(1) [name=bdAmt]', 3, 'tr'], ['#bdAdd', 4, 'r'], ['#bdForm button[type=submit]', 5, 't']]);
  await shot('38-breakdown-form', '#bdForm'); await clear();
  await goB('#/budget/s7');
  await p.evaluate(() => { document.querySelector('.open-card').id = 'shotOpenCard'; });
  await tag('shotCfWarnBtn', () => document.querySelector('.open-card .alert.warn a.btn'));
  await mark(p, [['#shotCfWarnBtn', 1, 'b']]);
  await shot('39-open-cashflow-warn', '#shotOpenCard'); await clear();
  await goB('#/budget/s7/cashflow');
  await p.click('button[data-spread]'); await p.waitForTimeout(400);
  await p.evaluate(() => { document.querySelector('button[data-spread]').closest('section, .card').id = 'shotCf'; });
  const cfs = await p.evaluate(() => { const c = document.getElementById('shotCf').getBoundingClientRect(); const rows = document.querySelectorAll('#shotCf tbody tr'); return { x: c.left + scrollX, y: c.top + scrollY, w: c.width, bottom: rows[rows.length - 1].getBoundingClientRect().bottom + scrollY }; });
  await mark(p, [['#shotCf tbody tr:nth-child(1) input', 1, 'l']]);
  await p.screenshot({ path: path.join(OUT, '40-cashflow-filled.png'), clip: { x: Math.max(0, cfs.x - 40), y: cfs.y - 40, width: Math.min(1280 - Math.max(0, cfs.x - 40), cfs.w + 80), height: cfs.bottom - cfs.y + 140 }, fullPage: true });
  console.log('ok 40-cashflow-filled'); await clear();
  await p.evaluate(() => { const b = [...document.querySelectorAll('main button')].find((e) => e.textContent.trim() === 'บันทึก Plan Cashflow'); b.click(); });
  await p.waitForTimeout(1800);
  await goB('#/budget/s7');
  await p.evaluate(() => { document.querySelector('.open-card').id = 'shotOpenCard'; });
  await tag('shotAttachMemo', byText('label.btn', '+ แนบ Memo ที่เซ็นแล้ว')); await tag('shotSendMemo', byText('button', 'ส่ง Memo ให้ผู้คุมงบ'));
  await mark(p, [['#shotAttachMemo', 1, 'r'], ['#shotSendMemo', 2, 'b']]);
  await shot('41-open-ready', '#shotOpenCard'); await clear();

  // ================= Business: เคลียร์เงินทดรอง (58-…) — ยังล็อกอินเป็น Business =================
  const bizReq = { id: 'rq2', no: 'REQ-002', docNo: 'CAPEX-2569-002', budgetId: 's1', type: 'CAPEX', itemId: 's1a', useType: 'advance', requesterId: biz, createdAt: now, status: 'approved', cutRule: 2, purpose: 'ซื้ออุปกรณ์ติดตั้งเครื่องบรรจุ', payee: 'ผู้รับเงินตัวอย่าง',
    lines: [{ itemId: 's1a', description: 'อุปกรณ์ติดตั้ง', amountBeforeVat: 5000, vat: 0, amount: 5000, supplier: 'ผู้รับเงินตัวอย่าง' }], amountBeforeVat: 5000, vat: 0, amount: 5000,
    paymentPlan: { mode: 'single', installments: [] }, paymentTerms: 'จ่ายครั้งเดียว', payments: [], cuts: [], attachments: [], history: [], approvedAt: now,
    advance: { date: now.slice(0, 10), amount: 5000, by: ctl, at: now, auto: true }, events: [], steps: [{ key: 'ctl', label: 'ผู้คุมงบตรวจสอบ', role: 'controller', status: 'waiting' }] };
  await sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('request','rq2','ABC',$1::text,$1::text,'s1','ฝ่ายผลิต',$2::jsonb,1,false,$1::uuid)", [biz, JSON.stringify(bizReq)]);
  await p.goto(PAGE); await p.waitForSelector('#userBtn', { state: 'visible' }); await p.waitForTimeout(1800);
  await go('#/tasks');
  await tag('shotTabClear', byText('a,button', 'รอเคลียร์เงินทดรอง'));
  await p.evaluate(() => { document.querySelector('#shotTabClear').click(); }); await p.waitForTimeout(600);
  await tag('shotTabClear', byText('a,button', 'รอเคลียร์เงินทดรอง')); await tag('shotClearRow', () => document.querySelector('main table tbody tr'));
  await mark(p, [['#shotTabClear', 1, 't'], ['#shotClearRow', 2, 'l']]);
  await shot('58-biz-clear-tasks'); await clear();
  await goB('#/request/rq2');
  await p.evaluate(() => { const a = document.querySelector('.alert.warn'); a.id = 'shotClearAlert'; const w = document.createElement('div'); w.id = 'shotClearWrap'; a.parentNode.insertBefore(w, a); w.appendChild(a); w.appendChild(document.querySelector('#clearForm')); });
  await mark(p, [['#shotClearAlert', 1, 'l'], ['#clearForm', 2, 'l']]);
  await shot('59-biz-clear-page', '#shotClearWrap'); await clear();
  await p.fill('#clearForm [name=ref]', 'INV-0002'); await p.fill('#clearForm [name=amount]', '4800');
  await p.setInputFiles('#clearForm [name=files]', { name: 'ใบเสร็จ.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64') });
  await p.evaluate(() => { const f = document.querySelector('#clearForm [name=files]').closest('.field'); f.id = 'shotClearFile'; });
  await p.waitForTimeout(300);
  await mark(p, [['#clearForm [name=amount]', 1, 'r'], ['#shotClearFile', 2, 'r'], ['#clearForm button[type=submit]', 3, 'r']]);
  await shot('60-biz-clear-form', '#clearForm'); await clear();

  // ================= หมวดธุรการ (50-…) — ล็อกอินเป็นธุรการ (หน่วยงานฝ่ายผลิต) =================
  // ใบเบิก Advance ที่ผู้คุมงบอนุมัติ (จ่ายเงินทดรองแล้ว) รอเคลียร์ · ธุรการเป็นผู้ทำแทน (proxyBy)
  const astReq = { id: 'rq1', no: 'REQ-001', docNo: 'CAPEX-2569-001', budgetId: 's1', type: 'CAPEX', itemId: 's1a', useType: 'advance', requesterId: biz, proxyBy: pim, createdAt: now, status: 'approved', cutRule: 2, purpose: 'ซื้ออุปกรณ์ติดตั้งเครื่องบรรจุ', payee: 'ผู้รับเงินตัวอย่าง',
    lines: [{ itemId: 's1a', description: 'อุปกรณ์ติดตั้ง', amountBeforeVat: 5000, vat: 0, amount: 5000, supplier: 'ผู้รับเงินตัวอย่าง' }], amountBeforeVat: 5000, vat: 0, amount: 5000,
    paymentPlan: { mode: 'single', installments: [] }, paymentTerms: 'จ่ายครั้งเดียว', payments: [], cuts: [], attachments: [], history: [], approvedAt: now,
    advance: { date: now.slice(0, 10), amount: 5000, by: ctl, at: now, auto: true }, events: [], steps: [{ key: 'ctl', label: 'ผู้คุมงบตรวจสอบ', role: 'controller', status: 'waiting' }] };
  await sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('request','rq1','ABC',$1::text,$1::text,'s1','ฝ่ายผลิต',$2::jsonb,1,false,$1::uuid)", [biz, JSON.stringify(astReq)]);
  await p.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await p.goto(PAGE); await p.waitForTimeout(700);
  await p.fill('[name=email]', 'pim@example.com'); await p.fill('[name=password]', 'Passw0rd1');
  await p.click('#authForm button[type=submit]');
  await p.waitForSelector('#userBtn', { state: 'visible' }); await p.waitForTimeout(1500);

  // 50 หน้างบประมาณของธุรการ: เห็นเฉพาะงบที่เปิดใช้แล้วของหน่วยงานที่ดูแล · ไม่มีปุ่มขออนุมัติงบใหม่
  await go('#/my-budgets');
  await mark(p, [['#nav a:nth-child(1)', 1, 'r'], ['a[href="#/budget/s1"]', 2, 'l'], ['#userBtn', 3, 'b']]);
  await shot('50-ast-budgets'); await clear();

  // 51 หน้างบที่เปิดใช้แล้ว: ธุรการกดปุ่มแทน Business ได้
  await goB('#/budget/s1');
  await tag('shotReqBtn', byText('a.btn', 'ขอเบิกใช้งบ')); await tag('shotChgBtn', byText('a.btn', 'ขอเพิ่มงบ')); await tag('shotCfBtn', byText('a.btn', 'วาง Plan Cashflow'));
  await p.evaluate(() => { const a = [...document.querySelectorAll('main a.btn.small')].find((e) => e.textContent.trim() === 'ขอใช้'); a.id = 'shotUseBtn'; });
  await mark(p, [['#shotReqBtn', 1, 't'], ['#shotChgBtn', 2, 't'], ['#shotCfBtn', 3, 't'], ['#shotUseBtn', 4, 't']]);
  await shot('51-ast-detail'); await clear();

  // 52 งานทั้งหมด: แท็บ Plan Cashflow และ รอเคลียร์เงินทดรอง
  await go('#/tasks');
  await tag('shotTabCf', byText('a,button', 'Plan Cashflow')); await tag('shotTabClear', byText('a,button', 'รอเคลียร์เงินทดรอง')); await tag('shotTaskCfBtn', byText('a.btn', 'วาง Plan Cashflow'));
  await mark(p, [['#shotTabCf', 1, 't'], ['#shotTabClear', 2, 't'], ['#shotTaskCfBtn', 3, 'l']]);
  await shot('52-ast-tasks'); await clear();

  // 53 ใบเบิกที่ธุรการทำแทน: ช่องผู้ขอแสดง "ทำแทนโดย …"
  await goB('#/request/rq1');
  await tag('shotProxyFact', () => [...document.querySelectorAll('.fact')].find((e) => /ทำแทนโดย/.test(e.textContent)));
  await p.evaluate(() => { document.querySelector('.facts').id = 'shotFacts'; });
  await mark(p, [['#shotProxyFact', 1, 'b']]);
  await shot('53-ast-proxyby', '#shotFacts'); await clear();

  // 54 เคลียร์เงินทดรอง: กรอกยอดใช้จริง + แนบหลักฐาน + ส่งให้ผู้คุมงบตรวจ
  await p.fill('#clearForm [name=ref]', 'INV-0001'); await p.fill('#clearForm [name=amount]', '4800');
  await p.setInputFiles('#clearForm [name=files]', { name: 'ใบเสร็จ.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64') });
  await p.evaluate(() => { const f = document.querySelector('#clearForm [name=files]').closest('.field'); f.id = 'shotClearFile'; });
  await p.waitForTimeout(300);
  await mark(p, [['#clearForm [name=amount]', 1, 'r'], ['#shotClearFile', 2, 'r'], ['#clearForm button[type=submit]', 3, 'r']]);
  await shot('54-ast-clear', '#clearForm'); await clear();

  // 55 ขอเพิ่มงบ (ธุรการทำแทน)
  await goB('#/change/new/s1');
  await p.fill('main textarea', 'ราคาเครื่องจักรสูงกว่าที่ประมาณการ จึงขอเพิ่มวงเงินรายการที่ 1');
  await p.fill('main tbody tr:nth-child(1) input:not([type=hidden])', '50000');
  await p.evaluate(() => { document.activeElement && document.activeElement.blur(); });
  await tag('shotChgSave', byText('main button', 'บันทึก'));
  await p.evaluate(() => { document.querySelector('main textarea').closest('form, .card, section').id = 'shotChg'; });
  await mark(p, [['main textarea', 1, 'tr'], ['main tbody tr:nth-child(1) input:not([type=hidden])', 2, 'r'], ['#addCh', 3, 'l'], ['#shotChgSave', 4, 'b']]);
  await shot('55-ast-change', '#shotChg'); await clear();

  // 56-57 งบ OPEX: ปุ่มขอเพิ่มงบ / จัดการ Item ย่อย → หน้าจัดการ Item ย่อย
  await goB('#/budget/s4');
  await tag('shotSubBtn', byText('a.btn', 'จัดการ Item ย่อย')); await tag('shotChgBtn2', byText('a.btn', 'ขอเพิ่มงบ'));
  await mark(p, [['#shotChgBtn2', 1, 't'], ['#shotSubBtn', 2, 'b']]);
  await shot('56-ast-opex'); await clear();
  await goB('#/budget/s4/items');
  await mark(p, [['[data-add-sub]', 1, 'l'], ['main button.btn.primary', 2, 't']]);
  await shot('57-ast-subitems'); await clear();
  await b.close(); await fake.close();
})().catch((e) => { console.error(e); process.exit(1); });
