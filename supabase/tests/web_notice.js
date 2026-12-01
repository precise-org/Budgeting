/*
 * ทดสอบแจ้งงานใหม่ในเว็บ (Playwright ↔ fake-supabase ↔ Postgres จริง · เปิดกฎฐานข้อมูล):
 *   (ก) ชื่อแท็บแสดงจำนวนงานที่ต้องทำ เช่น "(1) ระบบขอเบิกใช้งบประมาณ" · ไม่มีงาน = ชื่อปกติ · ออกจากระบบ = ชื่อปกติ
 *   (ข) งานใหม่เข้าระหว่างเปิดหน้าอยู่ = มีข้อความเด้ง (ไม่เด้งตอนเข้าระบบครั้งแรก) · กด "ดูงาน" ไปแท็บของงานนั้น · กด "ปิด" ซ่อน
 *   อยู่คนละแท็บ: โหลดข้อมูลเบื้องหลังต่อ → ชื่อแท็บอัปเดต แต่ไม่วาดหน้าที่เปิดค้างไว้ · กลับมาแล้วข้อความเด้ง + หน้าอัปเดต
 *   PGDATABASE=sp node web_notice.js     (ฐานข้อมูลต้องรัน shim.sql + schema_v2.sql + schema_v2b.sql แล้ว)
 */
const path = require('path');
const { chromium } = require('playwright');
const { startFake } = require('./fake-supabase');
const PAGE = 'file://' + path.resolve(__dirname, '../../index.html');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const BASE = 'ระบบขอเบิกใช้งบประมาณ';

(async () => {
  const fake = await startFake({ database: process.env.PGDATABASE || 'sp' });
  const sql = (q, p) => fake.admin('sql', { sql: q, params: p });
  await sql('truncate public.v2_master, public.v2_master_history, public.v2_docs, public.v2_log, public.v2_counters');
  await sql('delete from public.v2_profiles'); await sql('delete from auth.users');
  const ids = {};
  const mk = async (k, email, name, role, dept) => {
    const u = await fake.admin('user', { email, password: 'Passw0rd1' });
    await sql("insert into public.v2_profiles (id, email, name, role, company, companies, department, departments, password_set_at) values ($1,$2,$3,$4,'PBI','{PBI}',$5,$6,now())", [u.id, email, name, role, dept || '', dept ? [dept] : []]);
    ids[k] = u.id;
  };
  await mk('biz', 'biz@example.com', 'บิส', 'business', 'ฝ่ายเอ');
  await mk('ctrl', 'ctrl@example.com', 'คุมงบ', 'controller');
  await mk('idle', 'idle@example.com', 'บิสไม่มีงาน', 'business', 'ฝ่ายบี');

  const now = new Date().toISOString(); const year = new Date().getFullYear();
  const budget = { id: 'b1', type: 'CBS', code: 'OPX-N', name: 'งบ OPX-N', company: 'PBI', fiscalYear: year, department: 'ฝ่ายเอ', ownerId: ids.biz, structure: 'items', state: 'active',
    items: [{ id: 'b1i', code: '1', name: 'ค่าบริการ', qty: '', unit: '', amount: 500000, vat: 0, glCode: '', glName: '' }], history: [], attachments: [], meeting: {}, createdBy: ids.biz, createdAt: now,
    financeOwner: '', submittedAt: now, revisions: [{ no: 0, at: now, by: ids.ctrl, note: '', total: 500000, items: [] }], activatedAt: now };
  await sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('budget','b1','PBI',$1::text,'','','ฝ่ายเอ',$2::jsonb,1,false,$1::uuid)", [ids.biz, JSON.stringify(budget)]);
  const addReq = (id) => {
    const r = { id, no: 'REQ-' + id, budgetId: 'b1', type: 'CBS', useType: 'direct', requesterId: ids.biz, createdAt: now, status: 'pending', cutRule: 2, purpose: 'ทดสอบ', payee: 'ผู้รับเงิน',
      lines: [{ itemId: 'b1i', description: 'รายการ', amountBeforeVat: 1000, vat: 0, amount: 1000, supplier: 'บจก. ผู้ขาย' }], amountBeforeVat: 1000, vat: 0, amount: 1000, paymentPlan: { mode: 'single', installments: [] }, paymentTerms: 'จ่ายครั้งเดียว',
      payments: [], cuts: [], attachments: [], history: [], events: [], steps: [{ key: 'ctl', label: 'ผู้คุมงบตรวจสอบ', role: 'controller', status: 'waiting' }] };
    return sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('request',$1,'PBI',$2::text,$2::text,'b1','ฝ่ายเอ',$3::jsonb,1,false,$2::uuid)", [id, ids.biz, JSON.stringify(r)]);
  };
  await addReq('r1');

  const b = await chromium.launch();
  const login = async (email, withClock) => {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.addInitScript((cfg) => { window.PROCUREMENT_CONFIG = cfg; }, { supabaseUrl: fake.url, supabaseAnonKey: fake.anonKey });
    const p = await ctx.newPage(); p.setDefaultTimeout(6000);
    const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    if (withClock) await p.clock.install();
    await p.goto(PAGE); await p.fill('[name=email]', email); await p.fill('[name=password]', 'Passw0rd1');
    await p.click('#authForm button[type=submit]'); await p.waitForSelector('#userBtn', { state: 'visible' }); await p.waitForTimeout(1200);
    return { ctx, p, errs };
  };
  const title = (p) => p.title();
  // ทำให้เบราว์เซอร์ "เห็นว่าอยู่คนละแท็บ" / "กลับมาแล้ว"
  const setVis = (p, v) => p.evaluate((x) => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => x }); document.dispatchEvent(new Event('visibilitychange')); }, v);

  // ---- ผู้ใช้ที่ไม่มีงาน: ชื่อแท็บปกติ
  {
    const { ctx, p, errs } = await login('idle@example.com');
    ok(await title(p) === BASE, 'idle: ไม่มีงาน → ชื่อแท็บปกติ — ได้ "' + await title(p) + '"');
    ok(!(await p.$('#taskToast')), 'idle: ไม่มีข้อความเด้ง');
    ok(errs.length === 0, 'idle: ไม่มี JS error ' + errs.join('|'));
    await ctx.close();
  }
  // ---- ผู้คุมงบ
  {
    const { ctx, p, errs } = await login('ctrl@example.com', true);
    ok(await title(p) === '(1) ' + BASE, 'ctrl: มีใบเบิกรอตรวจ 1 ใบ → ชื่อแท็บ "(1) …" — ได้ "' + await title(p) + '"');
    ok(!(await p.$('#taskToast')), 'ctrl: เข้าระบบครั้งแรกไม่เด้ง');
    ok(/1/.test(await p.textContent('#nav a[href="#/tasks"] .count')), 'ctrl: เมนู "งานทั้งหมด" ตัวเลข 1');

    // (ข) งานใหม่เข้าระหว่างเปิดหน้าอยู่ → รอบโหลดถัดไป (60 วินาที) มีข้อความเด้ง
    await addReq('r2');
    await p.clock.runFor(61000); await p.waitForTimeout(1500);
    ok(await title(p) === '(2) ' + BASE, 'ctrl: งานใหม่เข้า → ชื่อแท็บ "(2) …" — ได้ "' + await title(p) + '"');
    const toast = await p.$('#taskToast');
    const txt = toast ? (await toast.textContent()).replace(/\s+/g, ' ') : '';
    ok(!!toast && !(await toast.getAttribute('hidden')) && /มีงานใหม่ 1 รายการ/.test(txt) && /คำขอเบิกใช้งบ 1/.test(txt), 'ctrl: ข้อความเด้ง "มีงานใหม่ 1 รายการ · คำขอเบิกใช้งบ 1" — ได้ "' + txt + '"');
    ok(!!(await p.$('#taskToast a[href="#/tasks?tab=requests"]')), 'ctrl: ปุ่ม "ดูงาน" ไปแท็บคำขอเบิกใช้งบ');
    await p.click('#taskToast button[data-toast-close]');
    ok(await p.$eval('#taskToast', (e) => e.hidden), 'ctrl: กด "ปิด" แล้วซ่อน');

    // รอบถัดไปไม่มีงานใหม่ → ไม่เด้งซ้ำ
    await p.clock.runFor(61000); await p.waitForTimeout(1200);
    ok(await p.$eval('#taskToast', (e) => e.hidden), 'ctrl: ไม่มีงานใหม่เพิ่ม → ไม่เด้งซ้ำ');

    // อยู่คนละแท็บ: โหลดเบื้องหลัง → ชื่อแท็บอัปเดต แต่หน้าที่เปิดค้างไม่ถูกวาดใหม่ · ข้อความเด้งรอจนกลับมา
    await p.evaluate(() => { location.hash = '#/requests'; }); await p.waitForTimeout(900);
    await p.evaluate(() => { document.querySelector('#app h1').dataset.marker = 'keep'; }); // ใส่ป้ายที่องค์ประกอบในหน้า (วาดใหม่แล้วป้ายจะหาย)
    await setVis(p, 'hidden');
    await addReq('r3');
    await p.clock.runFor(61000); await p.waitForTimeout(1500);
    ok(await title(p) === '(3) ' + BASE, 'ctrl (คนละแท็บ): ชื่อแท็บอัปเดตเป็น "(3) …" — ได้ "' + await title(p) + '"');
    ok(await p.$eval('#app h1', (e) => e.dataset.marker === 'keep'), 'ctrl (คนละแท็บ): ไม่วาดหน้าที่เปิดค้างไว้ใหม่');
    ok(await p.$eval('#taskToast', (e) => e.hidden), 'ctrl (คนละแท็บ): ยังไม่เด้งข้อความ (รอผู้ใช้กลับมา)');
    await setVis(p, 'visible'); await p.waitForTimeout(1800);
    ok(!(await p.$eval('#taskToast', (e) => e.hidden)) && /มีงานใหม่ 1 รายการ/.test(await p.textContent('#taskToast')), 'ctrl (กลับมา): ข้อความเด้ง "มีงานใหม่ 1 รายการ"');
    const back = await p.textContent('#app');
    ok(await p.$eval('#app h1', (e) => e.dataset.marker !== 'keep') && back.includes('r3'), 'ctrl (กลับมา): หน้ารายการวาดใหม่ เห็นใบเบิกใหม่ — เห็น r3: ' + back.includes('r3') + ' · วาดใหม่: ' + await p.$eval('#app h1', (e) => e.dataset.marker !== 'keep'));

    // ออกจากระบบ → ชื่อแท็บปกติ
    await p.click('#userBtn'); await p.click('[data-logout]'); await p.waitForTimeout(1200);
    ok(await title(p) === BASE && !(await p.$('#taskToast')), 'ctrl: ออกจากระบบ → ชื่อแท็บปกติ ไม่มีข้อความเด้ง — ได้ "' + await title(p) + '"');
    ok(errs.length === 0, 'ctrl: ไม่มี JS error ' + errs.join('|'));
    await ctx.close();
  }
  await b.close(); await fake.close();
  console.log('pass', pass, 'fail', fail);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
