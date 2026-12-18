/*
 * สร้างภาพประกอบคู่มือหมวด "ผู้ดูแลระบบ (Admin)" (img/manual/14x–15x-adm-*.png) จากระบบจริงด้วย "ข้อมูลสมมติของฐานทดสอบในเครื่อง" เท่านั้น
 * (ห้ามใช้ข้อมูลบริษัทจริง — ไฟล์ภาพขึ้นเว็บสาธารณะ · อีเมลใช้ @example.com เท่านั้น) · ใส่เลขกำกับจุดที่ต้องกด (วงกลมสีแดง = token --bad)
 *   PGDATABASE=spadm NODE_PATH=/opt/node-tools/node_modules node manual_shots_admin.js   (ฐานข้อมูลต้องรัน shim.sql + schema_v2_all.sql แล้ว)
 * ฐานจำลองไม่มี Edge Function (v2-admin-users) — ตอนถ่ายภาพ "เพิ่มผู้ใช้" จำลองคำตอบของฟังก์ชันนั้นด้วย page.route (เพิ่มบัญชีลงฐานข้อมูลทดสอบจริง)
 */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const { startFake } = require('./fake-supabase');
const PAGE = 'file://' + path.resolve(__dirname, '../../index.html');
const OUT = path.resolve(__dirname, '../../img/manual');
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const fake = await startFake({ database: process.env.PGDATABASE || 'spadm' });
  const sql = (q, p) => fake.admin('sql', { sql: q, params: p });
  await sql('truncate public.v2_master, public.v2_master_history, public.v2_docs, public.v2_log, public.v2_counters');
  await sql('delete from public.v2_profiles'); await sql('delete from auth.users');
  await sql('delete from public.v2_roles where not is_system');

  // ---------- ข้อมูลหลัก (สมมติทั้งหมด)
  const master = {
    companies: [{ code: 'ABC', name: 'บริษัท ตัวอย่าง จำกัด', logo: '' }, { code: 'XYZ', name: 'บริษัท ตัวอย่างสอง จำกัด', logo: '' }],
    departments: [{ code: 'ฝ่ายผลิต', name: 'ฝ่ายผลิต' }, { code: 'ฝ่ายขาย', name: 'ฝ่ายขายและการตลาด' }, { code: 'ฝ่ายบัญชี', name: 'ฝ่ายบัญชีและการเงิน' }, { code: 'ฝ่ายวิศวกรรม', name: 'ฝ่ายวิศวกรรมและซ่อมบำรุง' }, { code: 'คลังสินค้า', name: 'หน่วยคลังสินค้า' }],
    suppliers: [{ name: 'ร้านตัวอย่างวัสดุ' }, { name: 'บริษัท ตัวอย่างเครื่องมือ จำกัด' }],
    listGroups: [{ name: '1. โครงการตัวอย่าง A' }],
    priorityGroups: [{ name: 'เพิ่มรายได้ (Revenue Growth)' }, { name: 'ลดรายจ่าย (Cost Efficiency)' }],
    investGroups: [{ name: 'Digital AI Automation' }]
  };
  for (const k of Object.keys(master)) await sql('insert into public.v2_master (key, items) values ($1, $2::jsonb)', [k, JSON.stringify(master[k])]);

  // ---------- บทบาทที่สร้างเพิ่ม + ผู้ใช้
  await sql("insert into public.v2_roles (key, name, description, permissions, is_system) values ('role1', 'ผู้ตรวจสอบภายใน', '', array['budget.view_all','report.view','history.view'], false)");
  const mk = async (email, name, role, title, o) => {
    o = Object.assign({ company: '', companies: [], departments: [], pw: true, active: true, reset: false }, o || {});
    const u = await fake.admin('user', { email, password: 'Passw0rd1' });
    await sql('insert into public.v2_profiles (id, email, name, title, role, roles, company, companies, department, departments, active, password_set_at, last_login_at, reset_requested_at) values ($1,$2,$3,$4,$5,array[$5],$6,$7,$8,$9,$10,' +
      (o.pw ? "now()" : 'null') + ',' + (o.pw ? "now() - interval '1 day' * $11" : 'null') + ',' + (o.reset ? 'now()' : 'null') + ')',
      [u.id, email, name, title, role, o.company, o.companies, o.departments[0] || '', o.departments, o.active].concat(o.pw ? [o.lastDays || 0] : []));
    return u.id;
  };
  const adm = await mk('somsak.admin@example.com', 'สมศักดิ์ ผู้ดูแลระบบ', 'admin', 'ผู้ดูแลระบบ (IT)', { company: 'ABC' });
  const biz = await mk('somchai@example.com', 'สมชาย ตัวอย่าง', 'business', 'ผู้จัดการฝ่ายผลิต', { company: 'ABC', companies: ['ABC'], departments: ['ฝ่ายผลิต'], lastDays: 1 });
  const ctl = await mk('malee@example.com', 'มาลี ผู้คุมงบ', 'controller', 'ผู้คุมงบ', { company: 'ABC', companies: ['ABC', 'XYZ'], lastDays: 0 });
  const ast = await mk('pim@example.com', 'พิมพ์ ธุรการ', 'assistant', 'ธุรการ', { company: 'ABC', departments: ['ฝ่ายผลิต', 'ฝ่ายขาย'], lastDays: 2 });
  await mk('nida@example.com', 'นิดา บัญชี', 'accountant', 'เจ้าหน้าที่บัญชี', { company: 'ABC', companies: ['ABC'], lastDays: 3 });
  await mk('piti@example.com', 'ปิติ จัดหา', 'purchasing', 'เจ้าหน้าที่จัดซื้อ', { company: 'ABC', companies: ['ABC'], lastDays: 4 });
  await mk('prasert@example.com', 'ประเสริฐ ตรวจสอบ', 'role1', 'ผู้ตรวจสอบภายใน', { company: 'ABC', companies: ['ABC'], lastDays: 6 });
  await mk('wipa@example.com', 'วิภา ขอรีเซ็ต', 'business', 'เจ้าหน้าที่ฝ่ายขาย', { company: 'ABC', companies: ['ABC'], departments: ['ฝ่ายขาย'], reset: true, lastDays: 9 });
  await mk('anan@example.com', 'อนันต์ ขอรีเซ็ต', 'business', 'เจ้าหน้าที่ฝ่ายผลิต', { company: 'ABC', companies: ['ABC'], departments: ['ฝ่ายผลิต'], reset: true, lastDays: 12 });
  await mk('suda@example.com', 'สุดา ผู้ใช้ใหม่', 'business', 'เจ้าหน้าที่', { company: 'ABC', companies: ['ABC'], departments: ['ฝ่ายผลิต'], pw: false });
  await mk('tawat@example.com', 'ธวัช (ลาออกแล้ว)', 'business', 'เจ้าหน้าที่', { company: 'ABC', companies: ['ABC'], departments: ['ฝ่ายขาย'], active: false, lastDays: 60 });

  // ---------- งบสมมติ 2 ใบ (ให้หน้าส่งออกมีตัวเลข)
  const now = new Date().toISOString(); const FY = new Date().getFullYear();
  const bud = (id, code, name, items) => ({ id, type: 'CAPEX', code, name, company: 'ABC', fiscalYear: FY, department: 'ฝ่ายผลิต', ownerId: biz, structure: 'items', state: 'active', items, submittedAt: now, setup: false,
    revisions: [{ no: 0, at: now, by: ctl, note: '', total: items.reduce((s, i) => s + i.amount, 0), items: [] }], activatedAt: now, activatedBy: ctl, history: [] });
  for (const d of [bud('s1', 'CPX-2569-001', 'เครื่องจักรสายการผลิตใหม่', [{ id: 's1a', code: '1', name: 'เครื่องบรรจุอัตโนมัติ', qty: '1', unit: 'เครื่อง', amount: 800000, vat: 0 }]),
    bud('s2', 'CPX-2569-002', 'ปรับปรุงห้องเก็บวัตถุดิบ', [{ id: 's2a', code: '1', name: 'ชั้นวางและระบบทำความเย็น', qty: '1', unit: 'งาน', amount: 150000, vat: 0 }])]) {
    await sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('budget',$1,$2,$3::text,'','','ฝ่ายผลิต',$4::jsonb,1,false,$3::uuid)", [d.id, d.company, biz, JSON.stringify(d)]);
  }

  // ---------- Log สมมติ
  const lg = [
    [adm, 'เพิ่มบัญชีผู้ใช้', 'prasert@example.com', 'ประเสริฐ ตรวจสอบ · ผู้ตรวจสอบภายใน', 9],
    [adm, 'สร้างบทบาท', 'role1', 'ผู้ตรวจสอบภายใน', 9],
    [adm, 'แก้สิทธิ์ของบทบาท', '', 'ผู้ตรวจสอบภายใน', 8],
    [adm, 'ปิดการใช้งานบัญชี', 'tawat@example.com', 'ธวัช (ลาออกแล้ว)', 7],
    [ctl, 'ตรวจผ่านงบ', 'CPX-2569-001', 'ผู้คุมงบตรวจเอกสารแล้ว', 5],
    [ctl, 'ยืนยันเปิดใช้งบ', 'CPX-2569-001', 'ผู้คุมงบตรวจเอกสารแล้ว', 5],
    [biz, 'สร้างงบ', 'CPX-2569-002', 'ปรับปรุงห้องเก็บวัตถุดิบ', 3],
    [adm, 'รีเซ็ตรหัสผ่าน', 'wipa@example.com', 'วิภา ขอรีเซ็ต', 2],
    [adm, 'ส่งออกข้อมูล (Excel)', '', 'budget-export-all-2026-01-15.xlsx · 8 หัวข้อ', 1],
    [ast, 'ส่งหลักฐานเคลียร์เงินทดรอง', 'CAPEX-2569-001', 'ยอดใช้จริง 4,800.00', 0]
  ];
  for (const [by, action, ref, detail, ago] of lg) await sql("insert into public.v2_log (at, by_id, action, ref, detail) values (now() - interval '1 day' * $1 - interval '1 minute' * $2, $3, $4, $5, $6)", [ago, Math.floor(Math.random() * 50), by, action, ref, detail]);

  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1.5 });
  await ctx.addInitScript((cfg) => { window.PROCUREMENT_CONFIG = cfg; }, { supabaseUrl: fake.url, supabaseAnonKey: fake.anonKey });
  // จำลอง Edge Function v2-admin-users เฉพาะ "create" (ฐานจำลองไม่มี Edge Function)
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info', 'access-control-allow-methods': 'POST, OPTIONS' };
  await ctx.route('**/functions/v1/v2-admin-users', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const body = JSON.parse(req.postData() || '{}');
    if (body.action === 'create') {
      const u = await fake.admin('user', { email: body.email, password: 'x' + Math.random() });
      await sql('insert into public.v2_profiles (id, email, name, title, role, roles, company, companies, department, departments) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
        [u.id, body.email, body.name, body.title || '', body.roles[0], body.roles, body.company || '', body.companies || [], (body.departments || [])[0] || '', body.departments || []]);
      return route.fulfill({ status: 200, headers: Object.assign({ 'content-type': 'application/json' }, cors), body: JSON.stringify({ user: { id: u.id, email: body.email, name: body.name } }) });
    }
    return route.fulfill({ status: 400, headers: Object.assign({ 'content-type': 'application/json' }, cors), body: JSON.stringify({ message: 'not simulated' }) });
  });
  const p = await ctx.newPage(); p.setDefaultTimeout(6000);
  p.on('pageerror', (e) => console.log('PAGEERR', e.message));
  p.on('dialog', (d) => d.dismiss());

  /** วงกลมเลขกำกับ + กรอบ ที่ element — marks = [[selector, เลข, ตำแหน่งวงกลม 'tl'|'tr'|'l'|'r'|'b'|'t'], …] */
  const mark = (page, marks) => page.evaluate((ms) => {
    const bad = getComputedStyle(document.documentElement).getPropertyValue('--bad').trim() || '#c0392b';
    document.querySelectorAll('.shot-mark').forEach((n) => n.remove());
    ms.forEach(([sel, n, pos]) => {
      const el = typeof sel === 'string' ? document.querySelector(sel) : null;
      if (!el) throw new Error('ไม่พบ ' + sel);
      const r = el.getBoundingClientRect();
      const x = r.left + scrollX, y = r.top + scrollY;
      const box = document.createElement('div'); box.className = 'shot-mark';
      box.style.cssText = `position:absolute;left:${x - 3}px;top:${y - 3}px;width:${r.width + 6}px;height:${r.height + 6}px;border:3px solid ${bad};border-radius:8px;pointer-events:none;z-index:99998;box-sizing:border-box`;
      document.body.appendChild(box);
      const dot = document.createElement('div'); dot.className = 'shot-mark'; dot.textContent = n;
      const d = 28; let dx = x - d - 8, dy = y + r.height / 2 - d / 2;
      if (pos === 'tl') { dx = x - d / 2; dy = y - d - 4; }
      if (pos === 'tr') { dx = x + r.width - d / 2; dy = y - d - 4; }
      if (pos === 'r') { dx = x + r.width + 8; dy = y + r.height / 2 - d / 2; }
      if (pos === 'b') { dx = x + r.width / 2 - d / 2; dy = y + r.height + 6; }
      if (pos === 't') { dx = x + r.width / 2 - d / 2; dy = y - d - 6; }
      dot.style.cssText = `position:absolute;left:${dx}px;top:${dy}px;width:${d}px;height:${d}px;border-radius:50%;background:${bad};color:#fff;font:700 16px Kanit,Sarabun,sans-serif;display:flex;align-items:center;justify-content:center;pointer-events:none;z-index:99999;box-shadow:0 1px 4px rgba(0,0,0,.3)`;
      document.body.appendChild(dot);
    });
  }, marks);
  const clear = () => p.evaluate(() => document.querySelectorAll('.shot-mark').forEach((n) => n.remove()));
  const shot = async (name, clipSel, pad) => {
    const file = path.join(OUT, name + '.png');
    if (clipSel) {
      const r = await p.evaluate((s) => { const e = document.querySelector(s).getBoundingClientRect(); return { x: e.left + scrollX, y: e.top + scrollY, width: e.width, height: e.height }; }, clipSel);
      const m = pad == null ? 40 : pad;
      await p.screenshot({ path: file, clip: { x: Math.max(0, r.x - m), y: Math.max(0, r.y - m), width: Math.min(1280, r.width + 2 * m), height: r.height + 2 * m }, fullPage: true });
    } else await p.screenshot({ path: file });
    console.log('ok', name, fs.statSync(file).size);
  };
  const go = async (h) => { await p.evaluate((x) => { location.hash = x; }, h); await p.waitForTimeout(1100); };
  const tag = (id, fn) => p.evaluate(([i, f]) => { const e = (new Function('return (' + f + ')'))()(); if (!e) throw new Error('ไม่พบ ' + i); e.id = i; }, [id, fn.toString()]);
  const byText = (sel, txt) => `() => [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.textContent.trim().indexOf(${JSON.stringify(txt)}) === 0 && e.offsetParent)`;
  const tall = async (h) => { await p.setViewportSize({ width: 1280, height: h }); await p.waitForTimeout(200); };
  const std = () => tall(800);
  // แอปในโหมดเซิร์ฟเวอร์เติมบริษัทตัวอย่าง PBI / PCC ลงรายการเอง — ลบออกจากหน้าจอตอนถ่ายภาพเท่านั้น (ไม่บันทึกลงฐานข้อมูล)
  const scrub = () => p.evaluate(() => {
    document.querySelectorAll('#coChecks label').forEach((l) => { const i = l.querySelector('input'); if (i && (i.value === 'PBI' || i.value === 'PCC')) l.remove(); });
    document.querySelectorAll('.master-form tbody tr').forEach((tr) => { const i = tr.querySelector('input[data-k=code]'); if (i && (i.value === 'PBI' || i.value === 'PCC')) tr.remove(); });
    document.querySelectorAll('select option').forEach((o) => { if (o.value === 'PBI' || o.value === 'PCC') o.remove(); });
  });
  // ฟอร์มผู้ใช้สูงขึ้น เพื่อให้ภาพเห็นหลายส่วนพร้อมกัน + เลื่อนภายในฟอร์มไปยังส่วนที่ต้องการ
  const taller = () => p.addStyleTag({ content: '.user-form-panel{height:1100px !important}' });
  const scrollForm = (sel, off) => p.evaluate(([sl, o]) => { const c = document.querySelector('#userForm .viewer-form'); const e = document.querySelector(sl); c.scrollTop += e.getBoundingClientRect().top - c.getBoundingClientRect().top - (o == null ? 12 : o); }, [sel, off]);
  const rowBtn = (id) => '#userTable tr[data-uid="' + id + '"] [data-row-menu]';

  // ---------- เข้าสู่ระบบเป็น Admin
  await p.goto(PAGE); await p.waitForTimeout(700);
  await p.fill('[name=email]', 'somsak.admin@example.com'); await p.fill('[name=password]', 'Passw0rd1');
  await p.click('#authForm button[type=submit]');
  await p.waitForSelector('#userBtn', { state: 'visible' }); await p.waitForTimeout(1800);

  // ================= 140 เมนูซ้ายกลุ่มผู้ดูแลระบบ
  await go('#/budgets');
  await mark(p, [['#nav a[href="#/export"]', 1, 'r'], ['#nav a[href="#/admin"]', 2, 'r'], ['#nav a[href="#/admin?tab=roles"]', 3, 'r'], ['#nav a[href="#/master"]', 4, 'r'], ['#nav a[href="#/log"]', 5, 'r']]);
  await shot('140-adm-menu'); await clear();

  // ================= 141 หน้าผู้ใช้ (หน้าจอสูงเพื่อให้เห็นทุกแถว)
  await tall(1500);
  await go('#/admin');
  await mark(p, [['[data-user-add]', 1, 'l'], ['#userQ', 2, 'tl'], ['#userRoleF', 3, 'tl'], ['#userStateF', 4, 'tr'], [rowBtn(biz), 5, 'r']]);
  await shot('141-adm-users'); await clear();

  // ================= 142 ฟอร์มเพิ่มผู้ใช้ (Business) — ยังไม่บันทึก (บันทึกจริงทีหลัง เพื่อไม่ให้แถบแจ้งผลติดภาพอื่น)
  const fillBiz = async () => {
    await p.click('[data-user-add]'); await p.waitForTimeout(500);
    await p.fill('#userForm [name=email]', 'wichai@example.com'); await p.fill('#userForm [name=name]', 'วิชัย ตัวอย่าง'); await p.fill('#userForm [name=title]', 'เจ้าหน้าที่ฝ่ายผลิต');
    await p.selectOption('#userForm [name=company]', 'ABC');
    await p.check('#userForm [name=roles][value=business]');
    await p.waitForTimeout(300); await scrub();
    await p.check('#userForm [name=companies][value=ABC]'); await p.check('#userForm [name=departments][value="ฝ่ายผลิต"]');
    await p.evaluate(() => { document.activeElement && document.activeElement.blur(); });
  };
  await tall(1300); await taller();
  await fillBiz();
  await tag('shotRoleBiz', () => document.querySelector('#userForm [name=roles][value=business]').closest('label'));
  await tag('shotUserSave', () => document.querySelector('#userForm button[type=submit]'));
  await p.evaluate(() => { document.querySelector('#userForm [name=company]').closest('.field').id = 'shotCoSel'; });
  await p.evaluate(() => { const c = document.querySelector('#userForm .viewer-form'); c.scrollTop = 0; document.querySelector('#userForm [name=email]').closest('.field').id = 'shotEmailF'; document.querySelector('#userForm [name=name]').closest('.field').id = 'shotNameF'; });
  await mark(p, [['#shotEmailF', 1, 'l'], ['#shotNameF', 2, 'tr'], ['#shotCoSel', 3, 'tr'], ['#shotRoleBiz', 4, 'l']]);
  await shot('142-adm-form-biz', '#userFormCard .viewer-panel', 50); await clear();
  await scrollForm('#scopeSection', 12);
  await mark(p, [['#coChecks', 1, 'l'], ['#deptChecks', 2, 'l'], ['#shotUserSave', 3, 't']]);
  await shot('156-adm-form-scope', '#userFormCard .viewer-panel', 50); await clear();
  await p.click('[data-user-cancel]'); await p.waitForTimeout(300);

  // ================= 143 ฟอร์มธุรการ (หน่วยงานที่ช่วยงาน) — เปิดแก้ไขธุรการ
  await go('#/admin');
  await p.click(rowBtn(ast)); await p.click('#rowMenu [data-user-edit]'); await p.waitForTimeout(500);
  await scrub();
  await p.evaluate(() => { document.activeElement && document.activeElement.blur(); });
  await p.waitForTimeout(300);
  await taller();
  await p.evaluate(() => { document.querySelector('#userForm [name=roles][value=assistant]').closest('label').id = 'shotRoleAst'; });
  await scrollForm('#shotRoleAst', 12);
  await mark(p, [['#shotRoleAst', 1, 'l'], ['#deptLabelText', 2, 'tl'], ['#deptSearch', 3, 'r'], ['#deptAllRow', 4, 'l'], ['#userForm [data-dept-row]:nth-child(3)', 5, 'l']]);
  await shot('143-adm-form-ast', '#userFormCard .viewer-panel', 50); await clear();
  await p.click('[data-user-cancel]'); await p.waitForTimeout(300);
  await std();

  // ================= 144 เมนูจุดสามจุดท้ายแถว
  await go('#/admin');
  await p.click(rowBtn(biz)); await p.waitForTimeout(300);
  await mark(p, [[rowBtn(biz), 1, 'r'], ['#rowMenu [data-user-edit]', 2, 'r'], ['#rowMenu [data-user-reset]', 3, 'r'], ['#rowMenu [data-user-toggle]', 4, 'r']]);
  await shot('144-adm-row-menu'); await clear();
  await p.keyboard.press('Escape');

  // ================= 146 ตัวเลขสีแดงที่เมนูผู้ใช้ + แถบเตือนขอรีเซ็ต
  await go('#/admin'); await p.evaluate(() => { document.activeElement && document.activeElement.blur(); });
  await mark(p, [['#nav a[href="#/admin"] .count', 1, 'r'], ['#resetAlert', 2, 'l'], ['[data-filter-reset]', 3, 'b']]);
  await shot('146-adm-reset-alert'); await clear();

  // ================= 147 กรองเฉพาะที่ขอรีเซ็ต → เมนูรีเซ็ตรหัสผ่าน
  await p.click('[data-filter-reset]'); await p.waitForTimeout(400);
  const wipaId = (await sql("select id from public.v2_profiles where email = 'wipa@example.com'"))[0].id;
  await p.click(rowBtn(wipaId)); await p.waitForTimeout(300);
  await mark(p, [['#userStateF', 1, 'tr'], ['#rowMenu [data-user-reset]', 2, 'r']]);
  await shot('147-adm-reset-menu'); await clear();
  await p.keyboard.press('Escape');

  // ================= 145 เพิ่มผู้ใช้จริง (Edge Function จำลอง) → ภาพหลังเพิ่ม
  await tall(1150);
  await go('#/admin');
  await fillBiz();
  await p.click('#shotUserSave, #userForm button[type=submit]'); await p.waitForTimeout(1800);
  const newId = (await sql("select id from public.v2_profiles where email = 'wichai@example.com'"))[0].id;
  await std(); await p.fill('#userQ', 'wichai'); await p.waitForTimeout(500);
  await p.evaluate(() => window.scrollTo(0, 0));
  await tag('shotFlash', () => document.querySelector('#app .alert.success, #app .alert.info'));
  await mark(p, [['#shotFlash', 1, 'l'], ['#userTable tr[data-uid="' + newId + '"] td:nth-child(6) .badge', 2, 'r']]);
  await shot('145-adm-user-added'); await clear();
  await std();

  // ================= บทบาทและสิทธิ์
  await go('#/admin?tab=roles');
  // 148-ก สร้างบทบาท (ยังไม่แก้สิทธิ์ใดๆ — ก่อนติ๊กเพื่อไม่ให้ขึ้นถามทิ้งการแก้ไข)
  await p.click('[data-role-new]'); await p.waitForTimeout(400);
  await p.fill('#roleForm [name=name]', 'ผู้จัดการฝ่าย'); await p.selectOption('#roleForm [name=copy]', 'business');
  await mark(p, [['#roleForm [name=name]', 1, 'r'], ['#roleForm [name=copy]', 2, 'r'], ['#roleFormSave', 3, 'b']]);
  await shot('149-adm-role-new', '#roleFormCard .viewer-panel', 60); await clear();
  await p.click('[data-role-cancel]'); await p.waitForTimeout(300);
  // 148 เลือกบทบาทที่สร้างเพิ่ม → ติ๊กสิทธิ์ (ยังไม่บันทึก)
  await tall(1500);
  await p.click('[data-role-pick="role1"]'); await p.waitForTimeout(500);
  await p.check('input[data-perm="budget.view_detail"]'); await p.waitForTimeout(300);
  await p.evaluate(() => { document.activeElement && document.activeElement.blur(); });
  // ย่อแถวสิทธิ์ของกลุ่มท้ายๆ ออกเฉพาะบนหน้าจอตอนถ่ายภาพ ให้ภาพไม่ยาวเกินไป
  await p.evaluate(() => { let hide = false; document.querySelectorAll('#rolePanel tbody tr').forEach((tr) => { if (tr.classList.contains('perm-group') && tr.textContent.trim() === 'ผู้คุมงบ') hide = true; if (hide) tr.style.display = 'none'; }); });
  await mark(p, [['#roleList .role-item.active', 1, 'l'], ['[data-role-new]', 2, 't'], ['input[data-perm="budget.view_detail"]', 3, 'l'], ['#roleSave', 4, 'b'], ['[data-role-delete]', 5, 'b']]);
  await shot('148-adm-roles', '.role-split', 30); await clear();
  await p.click('#roleCancel'); await p.waitForTimeout(300);
  await std();
  // 150 บทบาท Admin: สิทธิ์ user.manage ถูกล็อก
  await p.click('[data-role-pick="admin"]'); await p.waitForTimeout(500);
  // ย่อแถวสิทธิ์กลุ่มก่อนหน้าออกเฉพาะบนหน้าจอตอนถ่ายภาพ เพื่อให้เห็นชื่อบทบาทและช่องที่ถูกล็อกพร้อมกัน
  await p.evaluate(() => { let hide = true; document.querySelectorAll('#rolePanel tbody tr').forEach((tr) => { const g = tr.classList.contains('perm-group'); if (g && tr.textContent.trim() === 'ผู้ดูแลระบบ') hide = false; if (hide) tr.style.display = 'none'; }); });
  await mark(p, [['input[data-perm="user.manage"]', 1, 'l']]);
  await shot('150-adm-role-locked', '#rolePanel', 30); await clear();

  // ================= ข้อมูลหลัก
  await go('#/master/companies'); await scrub();
  await tag('shotMasterNav', () => document.querySelector('#nav a.sub-active'));
  await p.evaluate(() => { document.querySelector('.master-form thead th:nth-child(3)').id = 'shotLogoBtn'; });
  await mark(p, [['#nav a[href="#/master"]', 1, 'r'], ['#shotMasterNav', 2, 'r'], ['.master-form tbody tr:first-child input[data-k=code]', 3, 'l'], ['#shotLogoBtn', 4, 't'], ['.master-form tbody tr:first-child [data-m-remove]', 5, 'r'], ['[data-m-add]', 6, 'b'], ['.master-form button[type=submit]', 7, 'b']]);
  await shot('151-adm-master-companies'); await clear();
  await go('#/master/departments'); await scrub();
  await mark(p, [['.master-form tbody tr:first-child input[data-k=code]', 1, 'l'], ['.master-form tbody tr:first-child input[data-k=name]', 2, 'tr'], ['[data-m-add]', 3, 'b'], ['.master-form button[type=submit]', 4, 'b']]);
  await shot('152-adm-master-departments'); await clear();
  // 153 รหัสซ้ำ → ข้อความผิดพลาด
  await go('#/master/companies'); await scrub();
  await p.click('[data-m-add]'); await p.keyboard.type('ABC');
  await p.locator('.master-form tbody tr:last-child input[data-k=name]').fill('บริษัทซ้ำ');
  await p.click('.master-form button[type=submit]'); await p.waitForTimeout(600);
  await p.evaluate(() => window.scrollTo(0, 0));
  await mark(p, [['#formError .alert', 1, 'l']]);
  await shot('153-adm-master-error'); await clear();

  // ================= Log การทำงาน
  await go('#/log');
  await mark(p, [['#logFilter [name=q]', 1, 'l'], ['#logFilter select[name=by]', 2, 'tl'], ['#logFilter button[type=submit]', 3, 'tr'], ['main table tbody tr:nth-child(1), #app table tbody tr:nth-child(1)', 4, 'l']]);
  await shot('154-adm-log'); await clear();

  // ================= ส่งออกข้อมูล (Excel)
  await tall(1000);
  await go('#/export'); await p.waitForTimeout(1500);
  await p.evaluate(() => { document.querySelector('#exportForm .form-grid').closest('section').id = 'shotExpFilter'; document.querySelector('#exportForm .export-list').closest('section').id = 'shotExpList'; });
  await mark(p, [['#shotExpFilter', 1, 'l'], ['#shotExpList', 2, 'l'], ['#exportForm button[type=submit]', 3, 'r']]);
  await shot('155-adm-export'); await clear(); await std();

  await b.close(); await fake.close();
})().catch((e) => { console.error(e); process.exit(1); });
