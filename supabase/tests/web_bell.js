/*
 * ทดสอบกระดิ่งแจ้งเตือน (v39): Business รู้ว่างบ / ใบเบิกของตัวเองถูกคนอื่นทำอะไรไป โดยไม่ต้องรีเฟรช
 *   - เหตุการณ์ที่ "คนอื่น" ทำกับงบ / ใบเบิกของตัวเอง (หลังเวลาอ่านล่าสุด) = ยังไม่อ่าน · สิ่งที่ตัวเองทำ / ของเก่า / งบของเพื่อนในหน่วยงานไม่นับ
 *   - ข้อมูลใหม่เข้าระหว่างเปิดหน้าอยู่: ตัวเลขที่กระดิ่ง + ชื่อแท็บ + ข้อความเด้ง "ดูแจ้งเตือน"
 *   - เปิดแผง: เห็นรายการ (ชื่อเรื่อง · ใครทำอะไร) · แถวใหม่ไฮไลต์ · ปิดแผง = อ่านแล้ว บันทึกที่บัญชีผู้ใช้ (ล็อกอินใหม่ก็ไม่ขึ้นซ้ำ)
 *   PGDATABASE=<db> node web_bell.js   (ฐานข้อมูลต้องรัน shim.sql + schema_v2_all.sql แล้ว)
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
  await sql(`insert into public.v2_master (key, items) values ('companies', '[{"code":"PBI","name":"บริษัทสมมติ"}]'), ('departments', '[{"code":"D1","name":"ฝ่ายหนึ่ง"}]')`);
  const ids = {};
  const mk = async (k, email, name, role) => {
    const u = await fake.admin('user', { email, password: 'Passw0rd1' });
    await sql("insert into public.v2_profiles (id, email, name, role, company, companies, department, departments, password_set_at) values ($1,$2,$3,$4,'PBI','{PBI}','D1','{D1}',now())", [u.id, email, name, role]);
    ids[k] = u.id;
  };
  await mk('biz1', 'biz1@example.com', 'บิสหนึ่ง', 'business');
  await mk('biz2', 'biz2@example.com', 'บิสสอง', 'business'); // หน่วยงานเดียวกัน ไม่ใช่เจ้าของงบ
  await mk('ctrl', 'ctrl@example.com', 'คุมงบเอ', 'controller');

  const now = new Date().toISOString();
  const FY = new Date().getFullYear();
  const hour = new Date(Date.now() - 3600e3).toISOString();
  const bud = { id: 'ba', type: 'CAPEX', code: 'CPX-BA', name: 'งบทดสอบ ba', company: 'PBI', fiscalYear: FY, department: 'D1', ownerId: ids.biz1, structure: 'items', state: 'active',
    items: [{ id: 'bai', code: 'C-01', name: 'รายการ', qty: '1', unit: 'งาน', amount: 50000, vat: 0 }], attachments: [], meeting: {}, createdBy: ids.ctrl, createdAt: now, submittedAt: now, setup: true,
    revisions: [{ no: 0, at: now, by: ids.ctrl, note: 'เปิดใช้งบ', total: 50000, items: [] }], activatedAt: now, activatedBy: ids.ctrl, cashflow: { [now.slice(0, 7)]: 50000 },
    history: [{ at: hour, by: ids.ctrl, action: 'ผู้คุมงบยืนยันเปิดใช้งบ (ของเก่า — อ่านแล้ว)', note: '' }] };
  await sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('budget','ba','PBI',$1::text,'','','D1',$2::jsonb,1,false,$3::uuid)", [ids.biz1, JSON.stringify(bud), ids.ctrl]);
  const req = { id: 'q1', no: 'REQ-q1', docNo: '', budgetId: 'ba', type: 'CAPEX', itemId: 'bai', useType: 'direct', requesterId: ids.biz1, createdAt: now, status: 'pending', cutRule: 1, purpose: 'ซื้อของ', payee: 'ผู้รับเงิน',
    lines: [{ itemId: 'bai', description: 'รายการ', amountBeforeVat: 1000, vat: 0, amount: 1000, supplier: 'ผู้รับเงิน' }], amountBeforeVat: 1000, vat: 0, amount: 1000,
    paymentPlan: { mode: 'single', installments: [] }, paymentTerms: 'จ่ายครั้งเดียว', payments: [], cuts: [], attachments: [], history: [], events: [], steps: [{ key: 'ctl', label: 'ผู้คุมงบตรวจสอบ', role: 'controller', status: 'waiting' }] };
  await sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('request','q1','PBI',$1::text,$1::text,'ba','D1',$2::jsonb,1,false,$1::uuid)", [ids.biz1, JSON.stringify(req)]);

  const b = await chromium.launch();
  const login = async (email) => {
    const ctx = await b.newContext({ viewport: { width: 1400, height: 900 } });
    await ctx.addInitScript((cfg) => { window.PROCUREMENT_CONFIG = cfg; }, { supabaseUrl: fake.url, supabaseAnonKey: fake.anonKey });
    const p = await ctx.newPage(); p.setDefaultTimeout(8000);
    const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(PAGE);
    await p.fill('[name=email]', email); await p.fill('[name=password]', 'Passw0rd1');
    await p.click('#authForm button[type=submit]');
    await p.waitForSelector('#userBtn', { state: 'visible' }); await p.waitForTimeout(1500);
    const go = async (h) => { await p.evaluate((x) => { location.hash = x; }, h); await p.waitForTimeout(800); };
    const poll = async () => { await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await p.waitForTimeout(2500); };
    return { ctx, p, errs, go, poll };
  };
  const count = (p) => p.evaluate(() => { const n = document.getElementById('bellCount'); return n && !n.hidden ? n.textContent : ''; });

  // ---- biz1 (เจ้าของงบ ba) เข้าระบบ: ของเก่าอ่านแล้ว → ไม่มีตัวเลข
  const u1 = await login('biz1@example.com');
  let p = u1.p;
  await u1.go('#/my-budgets');
  ok(!(await p.$eval('#bellMenu', (e) => e.hidden)), 'biz1: Business มีกระดิ่งที่หัวเว็บ');
  ok((await count(p)) === '', 'biz1: เหตุการณ์เก่า (ก่อนเวลาอ่านล่าสุด) ไม่นับเป็นยังไม่อ่าน');
  ok(!(await p.title()).startsWith('('), 'biz1: ชื่อแท็บไม่มีตัวเลข');

  // ---- ผู้คุมงบทำรายการกับงบ / ใบเบิกของ biz1 ระหว่างที่ biz1 เปิดหน้าอยู่ (+ biz1 ทำเอง 1 รายการ ต้องไม่นับ)
  const ev = (by, action, note) => ({ at: new Date().toISOString(), by, action, note });
  const addHist = (id, col, e) => sql("update public.v2_docs set data = jsonb_set(data, $2::text[], coalesce(data #> $2::text[], '[]'::jsonb) || $3::jsonb), version = version + 1, updated_at = clock_timestamp() where id = $1", [id, [col], JSON.stringify([e])]);
  await new Promise((r) => setTimeout(r, 1200));
  await addHist('ba', 'history', ev(ids.ctrl, 'ผู้คุมงบเพิ่มงบโดยตรง', 'เพิ่ม 10,000 บาท'));
  await addHist('ba', 'history', ev(ids.biz1, 'แก้ Plan Cashflow ด้วยตัวเอง', ''));
  await addHist('q1', 'events', ev(ids.ctrl, 'อนุมัติ ออกใบเบิกงบประมาณ CAPEX-99', 'ผ่าน'));
  await u1.poll();
  ok((await count(p)) === '2', 'biz1: งบ + ใบเบิกถูกผู้คุมงบทำ = 2 รายการ (ไม่นับที่ตัวเองทำ): ' + (await count(p)));
  ok((await p.title()).startsWith('(2)'), 'biz1: ชื่อแท็บแสดงจำนวนที่ยังไม่อ่าน: ' + (await p.title()));
  const toast = await p.evaluate(() => { const t = document.getElementById('taskToast'); return t && !t.hidden ? t.textContent : ''; });
  ok(toast.includes('แจ้งเตือนใหม่ 2') && !!(await p.$('#taskToast [data-open-bell]')), 'biz1: ข้อความเด้งบอกแจ้งเตือนใหม่ + ปุ่มดูแจ้งเตือน: ' + toast);

  // ---- เปิดแผงจากข้อความเด้ง
  await p.click('#taskToast [data-open-bell]'); await p.waitForTimeout(400);
  const items = await p.$$eval('#bellPanel [data-bell-href]', (bs) => bs.map((x) => ({ t: x.textContent.replace(/\s+/g, ' ').trim(), href: x.getAttribute('data-bell-href'), unread: x.classList.contains('unread') })));
  ok(items.length === 3 && items.filter((x) => x.unread).length === 2, 'biz1: แผงแสดง 3 รายการ (ไม่รวมของที่ตัวเองทำ… เหตุการณ์เก่า 1 + ใหม่ 2) ใหม่ 2 ไฮไลต์: ' + JSON.stringify(items.map((x) => [x.unread, x.t.slice(0, 40)])));
  ok(items.some((x) => x.t.includes('CPX-BA') && x.t.includes('คุมงบเอ') && x.t.includes('ผู้คุมงบเพิ่มงบโดยตรง') && x.t.includes('เพิ่ม 10,000') && x.href === '#/budget/ba'), 'biz1: รายการงบ: ชื่อเรื่อง · ใครทำอะไร · หมายเหตุ · ลิงก์ไปงบ');
  ok(items.some((x) => x.t.includes('ใบเบิก REQ-q1') && x.t.includes('อนุมัติ ออกใบเบิกงบประมาณ') && x.href === '#/request/q1'), 'biz1: รายการใบเบิก ลิงก์ไปใบเบิก');
  ok(!items.some((x) => x.t.includes('ด้วยตัวเอง')), 'biz1: สิ่งที่ตัวเองทำไม่ขึ้นแจ้งเตือน');

  // ---- ปิดแผง = อ่านแล้ว (บันทึกที่บัญชีผู้ใช้)
  const seenBefore = (await sql("select notice_seen_at from public.v2_profiles where id = $1", [ids.biz1]))[0].notice_seen_at;
  await p.keyboard.press('Escape'); await p.waitForTimeout(1200);
  ok((await count(p)) === '', 'biz1: ปิดแผงแล้วตัวเลขหาย');
  ok(!(await p.title()).startsWith('('), 'biz1: ชื่อแท็บไม่มีตัวเลขแล้ว');
  const seenAfter = (await sql("select notice_seen_at from public.v2_profiles where id = $1", [ids.biz1]))[0].notice_seen_at;
  ok(new Date(seenAfter) > new Date(seenBefore), 'biz1: เวลา "อ่านล่าสุด" ถูกบันทึกที่บัญชีผู้ใช้ในฐานข้อมูล');
  ok(u1.errs.length === 0, 'biz1: ไม่มี JS error ' + u1.errs.join('|'));

  // ---- ล็อกอินใหม่ (เครื่องอื่น): ไม่ขึ้นซ้ำ
  const u1b = await login('biz1@example.com');
  ok((await count(u1b.p)) === '' && !(await u1b.p.title()).startsWith('('), 'biz1: ล็อกอินใหม่ ของที่อ่านแล้วไม่ขึ้นซ้ำ');
  await u1b.ctx.close();

  // ---- biz2: หน่วยงานเดียวกัน ไม่ใช่เจ้าของงบ → มีกระดิ่ง แต่ไม่ได้รับแจ้งเรื่องงบของเพื่อน
  const u2 = await login('biz2@example.com');
  ok(!(await u2.p.$eval('#bellMenu', (e) => e.hidden)) && (await count(u2.p)) === '', 'biz2: เห็นกระดิ่งแต่ไม่มีแจ้งเตือนของงบเพื่อนในหน่วยงาน');
  ok(u2.errs.length === 0, 'biz2: ไม่มี JS error ' + u2.errs.join('|'));

  // ---- ผู้คุมงบ: ไม่มีกระดิ่ง (ไม่ใช่ Business)
  const uc = await login('ctrl@example.com');
  ok(await uc.p.$eval('#bellMenu', (e) => e.hidden), 'ผู้คุมงบ: ไม่แสดงกระดิ่ง');
  const pos = await uc.p.evaluate(() => { const r = document.getElementById('userBtn').getBoundingClientRect(); return [r.right, window.innerWidth]; });
  ok(pos[0] > pos[1] - 80, 'ผู้คุมงบ (ไม่มีกระดิ่ง): เมนู Profile ชิดขวาของ header ไม่ไปติดชื่อระบบ (right=' + Math.round(pos[0]) + ' / ' + pos[1] + ')');

  await b.close(); await fake.close();
  console.log(fail ? 'WEB BELL FAILED ' + fail : 'WEB BELL OK (' + pass + ')');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
