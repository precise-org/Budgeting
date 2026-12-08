/*
 * ทดสอบสิทธิ์ทุกบทบาทบนหน้าเว็บจริง (Playwright ↔ fake-supabase ↔ Postgres จริง · เปิดกฎฐานข้อมูล):
 *   เมนูซ้าย · งบที่เห็นในรายการ (ตามสถานะ) · หน้า / ปุ่มที่เข้าได้ (สร้างงบ · Import · ปรับงบ · ขอเบิก · ขอเพิ่มงบ ·
 *   Item ย่อย · GL · ตรวจงบ · อนุมัติใบเบิก · PO · เคลียร์เงินทดรอง · เปิดใช้งบครั้งแรก · Admin · ข้อมูลหลัก · ส่งออก)
 *   ของ Business · ธุรการ · ผู้คุมงบ · จัดซื้อ · บัญชี · Admin
 * คู่กับ v2d_roles_test.sql (ฐานข้อมูล) — ไฟล์นี้ตรวจฝั่งหน้าเว็บว่าเมนู / ปุ่มตรงกับสิทธิ์
 *   PGDATABASE=sp node web_roles.js     (ฐานข้อมูลต้องรัน shim.sql + schema_v2.sql + schema_v2b.sql แล้ว)
 */
const path = require('path');
const { chromium } = require('playwright');
const { startFake } = require('./fake-supabase');
const PAGE = 'file://' + path.resolve(__dirname, '../../index.html');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };

// หน้า / การกระทำที่ตรวจ: [รหัส, ชื่อ, hash, ตัวเลือกที่ต้องเจอถ้าทำได้]
const PROBES = [
  ['create', 'สร้างงบใหม่', '#/budget/new', '#budgetForm'],
  ['import', 'Import งบ', '#/budget/import', '#importCompany'],
  ['adjust', 'ปรับปรุงงบ', '#/adjust', '#adjustForm, form'],
  ['request', 'ขอเบิกใช้งบ', '#/request/new/ca', '#requestForm'],
  ['change', 'ขอเพิ่มงบ', '#/change/new/ca', 'form'],
  ['subitems', 'เพิ่ม Item ย่อย OPEX', '#/budget/oa/items', 'form, #subItemForm'],
  ['gl', 'ใส่ GL (OPEX เปิดใช้)', '#/budget/oa/gl', 'input[name=gl]'],
  ['verify', 'ตรวจผ่านงบที่รออนุมัติ', '#/budget/orv', '#verifyBudget'],
  ['decision', 'อนุมัติ/ส่งกลับใบเบิก', '#/request/rq1', '#decisionForm'],
  ['po', 'บันทึก PO ใบ PR/PO', '#/request/rq2', '#cutForm'],
  ['clear', 'ส่งหลักฐานเคลียร์เงินทดรอง', '#/request/rq3', '#clearForm'],
  ['open', 'เปิดใช้งบครั้งแรก', '#/budget/cpo', '#openBudget, a[href="#/budget/cpo/memo"], #submitOpexConfirm'],
  ['admin', 'จัดการผู้ใช้ / บทบาท', '#/admin', '.users-table, #userForm, .role-list, .perm-matrix'],
  ['master', 'ข้อมูลหลัก', '#/master', '.edit-table'],
  ['export', 'ส่งออก Excel', '#/export', '#exportForm, form']
];
const only = (...keys) => keys; // รายการที่ "ทำได้"

// ตารางสิทธิ์ที่คาดหวัง (ตามดีไซน์ — ดู docs/SYSTEM-OVERVIEW.md ข้อ 2)
const ROLES = [
  { key: 'Business', email: 'biz@example.com',
    nav: ['งบประมาณ', 'งานทั้งหมด', 'รายการเบิกใช้งบ', 'ประวัติการทำรายการ', 'รายงาน'],
    can: only('create', 'request', 'change', 'subitems', 'clear', 'open'),
    sees: ['OPX-ACTIVE', 'OPX-REVIEW', 'OPX-DRAFT', 'CPX-ACTIVE', 'CPX-WAIT'] },
  { key: 'ธุรการ', email: 'ast@example.com',
    nav: ['งบประมาณ', 'งานทั้งหมด', 'รายการเบิกใช้งบ', 'ประวัติการทำรายการ', 'รายงาน'],
    can: only('request', 'change', 'subitems', 'clear'),
    sees: ['OPX-ACTIVE', 'CPX-ACTIVE'] },
  { key: 'ผู้คุมงบ', email: 'ctrl@example.com',
    nav: ['งบประมาณ', 'งานทั้งหมด', 'รายการเบิกใช้งบ', 'ประวัติการทำรายการ', 'ส่งออกข้อมูล (Excel)', 'รายงาน'],
    can: only('create', 'import', 'adjust', 'subitems', 'verify', 'decision', 'export', 'change'), sheets: 8, reqs: ['rq1', 'rq2', 'rq3'],
    sees: ['OPX-ACTIVE', 'OPX-REVIEW', 'CPX-ACTIVE', 'CPX-WAIT'] },
  { key: 'จัดซื้อ', email: 'pur@example.com',
    nav: ['งบประมาณ', 'งานทั้งหมด', 'รายการเบิกใช้งบ', 'ประวัติการทำรายการ', 'รายงาน'],
    can: only('po'), brief: true, reqs: ['rq2'],
    sees: ['OPX-ACTIVE', 'OPX-REVIEW', 'CPX-ACTIVE', 'CPX-WAIT'] },
  { key: 'บัญชี', email: 'acc@example.com',
    nav: ['งบประมาณ', 'งานทั้งหมด', 'ประวัติการทำรายการ', 'จัดการ GL', 'ส่งออกข้อมูล (Excel)', 'รายงาน'], brief: true, sheets: 8,
    can: only('gl', 'export'),
    sees: ['OPX-ACTIVE', 'OPX-REVIEW', 'CPX-ACTIVE', 'CPX-WAIT'] },
  { key: 'Admin', email: 'admin@example.com',
    nav: ['งบประมาณ', 'ส่งออกข้อมูล (Excel)', 'รายงาน', 'ผู้ใช้', 'บทบาทและสิทธิ์', 'ข้อมูลหลัก', 'Log การทำงาน'], brief: true, sheets: 8,
    can: only('admin', 'master', 'export'),
    sees: ['OPX-ACTIVE', 'OPX-REVIEW', 'CPX-ACTIVE', 'CPX-WAIT'] },
  // บทบาทกำหนดเอง "ดูอย่างเดียว" (มีแค่ budget.view_all) — เห็นงบทุกใบในบริษัทที่ได้รับ + รายงาน แต่ทำอะไรไม่ได้เลย
  // (เป็นผู้ดูแบบสรุป: หน้างบไม่แสดงประวัติ / ใบเบิกรายใบ · ไม่มีเมนูรายการเบิกใช้งบ)
  { key: 'ดูอย่างเดียว', email: 'view@example.com',
    nav: ['งบประมาณ', 'รายงาน'],
    can: only(), brief: true,
    sees: ['OPX-ACTIVE', 'OPX-REVIEW', 'CPX-ACTIVE', 'CPX-WAIT'] }
];
const ALL_CODES = ['OPX-ACTIVE', 'OPX-REVIEW', 'OPX-DRAFT', 'CPX-ACTIVE', 'CPX-WAIT'];

(async () => {
  const fake = await startFake({ database: process.env.PGDATABASE || 'sp' });
  const sql = (q, p) => fake.admin('sql', { sql: q, params: p });
  await sql('truncate public.v2_master, public.v2_master_history, public.v2_docs, public.v2_log, public.v2_counters');
  await sql('delete from public.v2_profiles'); await sql('delete from auth.users');
  const ids = {};
  const mk = async (k, email, name, role) => {
    const u = await fake.admin('user', { email, password: 'Passw0rd1' });
    await sql("insert into public.v2_profiles (id, email, name, role, companies, password_set_at) values ($1,$2,$3,$4,'{PBI}',now())", [u.id, email, name, role]);
    ids[k] = u.id;
  };
  await mk('admin', 'admin@example.com', 'แอดมิน', 'admin');
  await mk('biz', 'biz@example.com', 'บิส', 'business');
  await mk('ast', 'ast@example.com', 'ธุรการ', 'assistant');
  await mk('ctrl', 'ctrl@example.com', 'คุมงบ', 'controller');
  await mk('pur', 'pur@example.com', 'จัดซื้อ', 'purchasing');
  await mk('acc', 'acc@example.com', 'บัญชี', 'accountant');
  await sql("insert into public.v2_roles (key, name, description, permissions, is_system) values ('viewer', 'ดูอย่างเดียว', '', array['budget.view_all', 'report.view'], false) on conflict (key) do update set permissions = excluded.permissions");
  await mk('view', 'view@example.com', 'ผู้ดู', 'viewer');
  await sql("update public.v2_profiles set departments = $1, department = $2 where id = any($3::uuid[])", [['ฝ่าย'], 'ฝ่าย', [ids.biz, ids.ast]]);

  const now = new Date().toISOString(); const year = new Date().getFullYear();
  const bud = (id, type, code, state, extra) => Object.assign({ id, type, code, name: 'งบ ' + code, company: 'PBI', fiscalYear: year, department: 'ฝ่าย', ownerId: ids.biz, structure: 'items', state,
    items: [{ id: id + 'i', code: type === 'CBS' ? '1' : code + '-01', name: 'รายการ', qty: '', unit: '', amount: 100000, vat: 0, glCode: '', glName: '' }],
    history: [], attachments: [], meeting: {}, createdBy: ids.biz, createdAt: now, financeOwner: '', submittedAt: state === 'draft' ? undefined : now,
    revisions: state === 'active' ? [{ no: 0, at: now, by: ids.ctrl, note: '', total: 100000, items: [] }] : [], activatedAt: state === 'active' ? now : undefined }, extra || {});
  const put = (b) => sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('budget',$1,'PBI',$2::text,'','','ฝ่าย',$3::jsonb,1,false,$2::uuid)", [b.id, ids.biz, JSON.stringify(b)]);
  await put(bud('oa', 'CBS', 'OPX-ACTIVE', 'active'));
  await put(bud('orv', 'CBS', 'OPX-REVIEW', 'review'));
  await put(bud('odr', 'CBS', 'OPX-DRAFT', 'draft'));
  await put(bud('ca', 'CAPEX', 'CPX-ACTIVE', 'active'));
  await put(bud('cpo', 'CAPEX', 'CPX-WAIT', 'pending_open', { setup: true }));
  const req = (id, useType, status, extra) => Object.assign({ id, no: 'REQ-' + id, docNo: status === 'pending' ? undefined : 'CAPEX-2026-' + id, budgetId: 'ca', type: 'CAPEX', itemId: 'cai', useType, requesterId: ids.biz, createdAt: now, status, cutRule: 2, purpose: 'ทดสอบ', payee: 'ผู้รับเงิน',
    lines: [{ itemId: 'cai', description: 'รายการ', amountBeforeVat: 5000, vat: 0, amount: 5000, supplier: 'ผู้รับเงิน' }], amountBeforeVat: 5000, vat: 0, amount: 5000,
    paymentPlan: { mode: 'single', installments: [] }, paymentTerms: 'จ่ายครั้งเดียว', payments: [], cuts: [], attachments: [], history: [], events: [], steps: [{ key: 'ctl', label: 'ผู้คุมงบตรวจสอบ', role: 'controller', status: 'waiting' }] }, extra || {});
  const putReq = (r) => sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('request',$1,'PBI',$2::text,$2::text,'ca','ฝ่าย',$3::jsonb,1,false,$2::uuid)", [r.id, ids.biz, JSON.stringify(r)]);
  await putReq(req('rq1', 'direct', 'pending'));
  await putReq(req('rq2', 'prpo', 'approved'));
  await putReq(req('rq3', 'advance', 'approved', { advance: { amount: 5000, auto: true } }));

  const b = await chromium.launch();
  for (const role of ROLES) {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.addInitScript((cfg) => { window.PROCUREMENT_CONFIG = cfg; }, { supabaseUrl: fake.url, supabaseAnonKey: fake.anonKey });
    const p = await ctx.newPage(); p.setDefaultTimeout(6000);
    const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('dialog', (d) => d.accept());
    await p.goto(PAGE);
    await p.fill('[name=email]', role.email); await p.fill('[name=password]', 'Passw0rd1');
    await p.click('#authForm button[type=submit]');
    await p.waitForSelector('#userBtn', { state: 'visible' }); await p.waitForTimeout(1200);
    const go = async (h) => { await p.evaluate((x) => { location.hash = x; }, h); await p.waitForTimeout(800); };

    // เมนูซ้าย (ตัดตัวเลขแจ้งงานท้ายชื่อเมนูออก)
    const nav = (await p.$$eval('#nav a', (a) => a.map((x) => x.textContent.replace(/\s+/g, ' ').trim().replace(/\d+$/, '').trim()))).filter(Boolean);
    ok(JSON.stringify(nav) === JSON.stringify(role.nav), role.key + ': เมนูซ้าย ควรเป็น [' + role.nav.join(' · ') + '] จริงๆ [' + nav.join(' · ') + ']');

    // งบที่เห็นในรายการ (ตามสถานะ: ธุรการเห็นเฉพาะที่เปิดใช้แล้ว · จัดซื้อ/Admin/บัญชีไม่เห็นงบร่าง)
    await go('#/budgets');
    const txt = await p.textContent('#app');
    const seen = ALL_CODES.filter((c) => txt.includes(c));
    ok(JSON.stringify(seen) === JSON.stringify(role.sees), role.key + ': งบที่เห็นในรายการ ควรเป็น [' + role.sees.join(', ') + '] จริงๆ [' + seen.join(', ') + ']');

    // หน้า / ปุ่มที่เข้าได้
    for (const [code, name, hash, sel] of PROBES) {
      await go(hash);
      const can = !!(await p.$(sel));
      const expect = role.can.includes(code);
      ok(can === expect, role.key + ': ' + name + ' (' + hash + ') ควร' + (expect ? 'ทำได้' : 'ทำไม่ได้') + ' แต่' + (can ? 'ทำได้' : 'ทำไม่ได้'));
    }
    // หน้างบ: ทุกบทบาทเห็นยอดจองไว้ถูกต้อง (ผู้ดูแบบสรุปคำนวณจากใบเบิกแบบสรุปตัวเลขที่ฐานข้อมูลส่งมา)
    if (role.sees.includes('CPX-ACTIVE')) {
      await go('#/budget/ca');
      const total = (await p.textContent('.total-card').catch(() => '')).replace(/\s+/g, ' ');
      ok(/15,000\.00/.test(total) && /งบคงเหลือ ?85,000\.00/.test(total), role.key + ': หน้างบ CPX-ACTIVE ยอดจองไว้ 15,000 คงเหลือ 85,000 — ได้ "' + total.slice(0, 160) + '"');
      const app = await p.textContent('#app');
      const hidden = !/ประวัติการดำเนินการ/.test(app) && !/ประวัติการเบิกใช้งบ/.test(app) && !/ภาพรวมการเบิกใช้งบ/.test(app) && !/หลักฐานการอนุมัติ/.test(app);
      ok(role.brief ? hidden : !hidden, role.key + ': หน้างบ ' + (role.brief ? 'ไม่แสดง' : 'แสดง') + 'ประวัติการดำเนินการ / ใบเบิก / หลักฐานการอนุมัติ');
    }
    // รายการเบิกใช้งบที่เห็น (ผู้ดูแบบสรุป: จัดซื้อเห็นเฉพาะ PR/PO ที่อนุมัติแล้ว)
    if (role.reqs) {
      await go('#/requests');
      const t = await p.textContent('#app');
      const seenReq = ['rq1', 'rq2', 'rq3'].filter((x) => t.includes('REQ-' + x) || t.includes('CAPEX-2026-' + x));
      ok(JSON.stringify(seenReq) === JSON.stringify(role.reqs), role.key + ': รายการเบิกใช้งบ ควรเห็น [' + role.reqs.join(', ') + '] จริงๆ [' + seenReq.join(', ') + ']');
    }
    // ส่งออก Excel: ทุกบทบาทที่มีสิทธิ์ได้ครบทุกชีตเหมือนกัน
    if (role.sheets) {
      await go('#/export');
      const n = (await p.$$('#app input[name=sheet]')).length;
      ok(n === role.sheets, role.key + ': ส่งออก Excel มีชีตให้เลือก ' + role.sheets + ' จริงๆ ' + n);
      // ทุกบทบาทที่มีสิทธิ์ส่งออกได้ข้อมูลเต็มเหมือนผู้คุมงบ (แม้เปิดดูในเว็บแบบสรุป): ใบเบิกในไฟล์ไม่ว่าง
      await p.waitForFunction(() => { const b = document.querySelector('#exportForm button[type=submit]'); return b && !b.disabled; }, null, { timeout: 8000 }).catch(() => {});
      const nReq = (await p.textContent('[data-count="requests"]')).trim();
      ok(/^[1-9]/.test(nReq), role.key + ': ส่งออก Excel เห็นใบเบิกครบ (ไม่ใช่แบบสรุป) ' + nReq);
    }
    ok(errs.length === 0, role.key + ': ไม่มี JS error ' + errs.join('|'));
    await ctx.close();
  }
  // ---- สิทธิ์ใหม่ (v34): รายงาน / ประวัติ / ดูรายละเอียด / ดูทุกบริษัท
  const loginAs = async (email) => {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.addInitScript((cfg) => { window.PROCUREMENT_CONFIG = cfg; }, { supabaseUrl: fake.url, supabaseAnonKey: fake.anonKey });
    const p = await ctx.newPage(); p.setDefaultTimeout(6000);
    await p.goto(PAGE); await p.fill('[name=email]', email); await p.fill('[name=password]', 'Passw0rd1');
    await p.click('#authForm button[type=submit]'); await p.waitForSelector('#userBtn', { state: 'visible' }); await p.waitForTimeout(1200);
    return p;
  };
  const navOf = async (p) => (await p.$$eval('#nav a', (e) => e.map((x) => x.textContent.replace(/\d+$/, '').trim())));
  const goTo = async (p, h) => { await p.evaluate((x) => { location.hash = x; }, h); await p.waitForTimeout(800); };
  await sql("update public.v2_roles set permissions = array['budget.view_all'] where key = 'viewer'");
  let pv = await loginAs('view@example.com');
  let nav = await navOf(pv);
  ok(!nav.includes('รายงาน') && !nav.includes('ประวัติการทำรายการ'), 'ไม่มีสิทธิ์รายงาน / ประวัติ: ไม่มีเมนู ' + nav.join(' · '));
  await goTo(pv, '#/dashboard');
  ok(/ไม่มีสิทธิ์ดูรายงาน/.test(await pv.textContent('#app')), 'เปิดหน้ารายงานตรง ๆ ก็ถูกกัน (ไม่มีสิทธิ์ report.view)');
  await goTo(pv, '#/history');
  ok(/ไม่มีสิทธิ์ดูประวัติ/.test(await pv.textContent('#app')), 'เปิดหน้าประวัติตรง ๆ ก็ถูกกัน (ไม่มีสิทธิ์ history.view)');
  await sql("update public.v2_roles set permissions = array['budget.view_all', 'report.view', 'history.view'] where key = 'viewer'");
  pv = await loginAs('view@example.com');
  nav = await navOf(pv);
  ok(nav.includes('รายงาน') && nav.includes('ประวัติการทำรายการ'), 'ติ๊ก report.view + history.view: มีเมนูรายงานและประวัติ ' + nav.join(' · '));
  // ดูรายละเอียด (อ่านอย่างเดียว): เห็นใบเบิกเต็มในรายการเบิกใช้งบ แม้ไม่มีสิทธิ์ทำงาน
  const t0 = await (async () => { await goTo(pv, '#/requests'); return pv.textContent('#app'); })();
  ok(!/REQ-rq1/.test(t0) && !/CAPEX-2026-rq2/.test(t0), 'ดูงบทั้งหมดอย่างเดียว (แบบสรุป): ไม่เห็นใบเบิก');
  await sql("update public.v2_roles set permissions = array['budget.view_all', 'budget.view_detail', 'report.view'] where key = 'viewer'");
  pv = await loginAs('view@example.com');
  await goTo(pv, '#/requests');
  const t1 = await pv.textContent('#app');
  ok(/REQ-rq1|CAPEX-2026-rq2|CAPEX-2026-rq3/.test(t1), 'ติ๊ก budget.view_detail: เห็นใบเบิกเต็มในรายการเบิกใช้งบ (อ่านอย่างเดียว) ' + t1.replace(/\s+/g, ' ').slice(0, 80));
  console.log('pass', pass, 'fail', fail);
  await b.close(); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
