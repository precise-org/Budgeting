/*
 * ทดสอบ "งบขึ้นกับหน่วยงาน" (v38): Business เห็นงบ / ใบเบิก ของหน่วยงานเดียวกับตัวเอง ไม่ต้องเป็นเจ้าของงบ (อ่านอย่างเดียว)
 *   - หน้างบประมาณ (#/my-budgets): เห็นงบของเพื่อนในหน่วยงานเดียวกัน (เปิดใช้ / ส่งตรวจแล้ว) · ไม่เห็นร่าง / งบหน่วยงานอื่น
 *   - เปิดงบของเพื่อน: ไม่มีปุ่มเบิกใช้งบ / ขอเพิ่มงบ · เห็นใบเบิกของเพื่อน · แสดงชื่อ Business เจ้าของงบ
 *   - หน้ารายการเบิกใช้งบ: เห็นใบเบิกของงบหน่วยงานเดียวกัน
 *   - Business หน่วยงานอื่นไม่เห็นอะไรเลย · เจ้าของงบยังขอเบิกได้ตามเดิม
 *   PGDATABASE=<db> node web_deptview.js   (ฐานข้อมูลต้องรัน shim.sql + schema_v2_all.sql แล้ว)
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
  await sql(`insert into public.v2_master (key, items) values ('companies', '[{"code":"PBI","name":"บริษัทสมมติ"}]'),
    ('departments', '[{"code":"D1","name":"ฝ่ายหนึ่ง"},{"code":"D2","name":"ฝ่ายสอง"}]')`);
  const ids = {};
  const mk = async (k, email, name, role, dept) => {
    const u = await fake.admin('user', { email, password: 'Passw0rd1' });
    await sql("insert into public.v2_profiles (id, email, name, role, company, companies, department, departments, password_set_at) values ($1,$2,$3,$4,'PBI','{PBI}',$5,$6,now())", [u.id, email, name, role, dept, [dept]]);
    ids[k] = u.id;
  };
  await mk('biz1', 'biz1@example.com', 'บิสหนึ่ง', 'business', 'D1');
  await mk('biz2', 'biz2@example.com', 'บิสสอง', 'business', 'D1'); // หน่วยงานเดียวกับ biz1
  await mk('biz3', 'biz3@example.com', 'บิสสาม', 'business', 'D2'); // คนละหน่วยงาน
  await mk('ctrl', 'ctrl@example.com', 'คุมงบ', 'controller', 'D1');

  const now = new Date().toISOString();
  const FY = new Date().getFullYear();
  // [id, หน่วยงาน, เจ้าของ, สถานะ]
  const BUDS = [['ba', 'D1', 'biz1', 'active'], ['bb', 'D1', 'biz1', 'draft'], ['bc', 'D1', 'biz1', 'review'], ['bd', 'D2', 'biz3', 'active'], ['be', 'D1', 'biz1', 'returned']];
  for (const [id, dept, owner, state] of BUDS) {
    const live = state === 'active';
    const data = {
      id, type: 'CAPEX', code: 'CPX-' + id.toUpperCase(), name: 'งบทดสอบ ' + id, company: 'PBI', fiscalYear: FY, department: dept, ownerId: ids[owner], structure: 'items', state,
      items: [{ id: id + 'i', code: 'C-01', name: 'รายการ', qty: '1', unit: 'งาน', amount: 50000, vat: 0 }], history: [], attachments: [], meeting: {}, createdBy: ids.ctrl, createdAt: now,
      submittedAt: state === 'draft' ? undefined : now, setup: true,
      revisions: live ? [{ no: 0, at: now, by: ids.ctrl, note: 'เปิดใช้งบ', total: 50000, items: [] }] : [], cashflow: { [now.slice(0, 7)]: 50000 }
    };
    if (live) Object.assign(data, { activatedAt: now, activatedBy: ids.ctrl });
    await sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('budget',$1,'PBI',$2::text,'','',$3,$4::jsonb,1,false,$2::uuid)",
      [id, ids[owner], dept, JSON.stringify(data)]);
  }
  const rq = (id, budget, bi, dept, owner, status, purpose, amount) => ({ id, no: 'REQ-' + id, docNo: '', budgetId: budget, type: 'CAPEX', itemId: bi, useType: 'direct', requesterId: ids[owner], createdAt: now, status, cutRule: 1, purpose, payee: 'ผู้รับเงิน',
    lines: [{ itemId: bi, description: 'รายการ', amountBeforeVat: amount, vat: 0, amount, supplier: 'ผู้รับเงิน' }], amountBeforeVat: amount, vat: 0, amount,
    paymentPlan: { mode: 'single', installments: [] }, paymentTerms: 'จ่ายครั้งเดียว', payments: [], cuts: [], attachments: [], history: [], events: [], steps: [{ key: 'ctl', label: 'ผู้คุมงบตรวจสอบ', role: 'controller', status: 'waiting' }] });
  const putReq = (r, dept, owner) => sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('request',$1,'PBI',$2::text,$2::text,$3,$4,$5::jsonb,1,false,$2::uuid)", [r.id, ids[owner], r.budgetId, dept, JSON.stringify(r)]);
  await putReq(rq('q1', 'ba', 'bai', 'D1', 'biz1', 'pending', 'ซื้อของของบิสหนึ่ง', 3000), 'D1', 'biz1');
  await putReq(rq('q2', 'ba', 'bai', 'D1', 'biz1', 'memo', 'ยังเป็น Memo', 500), 'D1', 'biz1');
  await putReq(rq('q3', 'bd', 'bdi', 'D2', 'biz3', 'pending', 'ของฝ่ายสอง', 700), 'D2', 'biz3');

  const txt = (p, sel) => p.textContent(sel).then((t) => (t || '').replace(/\s+/g, ' ').trim());
  const b = await chromium.launch();
  const login = async (email) => {
    const ctx = await b.newContext({ viewport: { width: 1400, height: 900 } });
    await ctx.addInitScript((cfg) => { window.PROCUREMENT_CONFIG = cfg; }, { supabaseUrl: fake.url, supabaseAnonKey: fake.anonKey });
    const p = await ctx.newPage(); p.setDefaultTimeout(6000);
    const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(PAGE);
    await p.fill('[name=email]', email); await p.fill('[name=password]', 'Passw0rd1');
    await p.click('#authForm button[type=submit]');
    await p.waitForSelector('#userBtn', { state: 'visible' }); await p.waitForTimeout(1200);
    const go = async (h) => { await p.evaluate((x) => { location.hash = x; }, h); await p.waitForTimeout(900); };
    return { ctx, p, errs, go };
  };
  const budLinks = (p) => p.$$eval('#budgetTable a[href^="#/budget/"]', (as) => Array.from(new Set(as.map((a) => a.getAttribute('href').replace('#/budget/', '').split('/')[0]))).sort());

  // ---- biz2: อยู่หน่วยงาน D1 เดียวกับ biz1 (ไม่ใช่เจ้าของงบ)
  const u2 = await login('biz2@example.com');
  let p = u2.p;
  await u2.go('#/my-budgets');
  const links = await budLinks(p);
  ok(JSON.stringify(links) === '["ba","bc"]', 'biz2: เห็นงบของ biz1 ที่เปิดใช้ (ba) / ส่งตรวจแล้ว (bc) · ไม่เห็นร่าง (bb) / งบที่ส่งกลับ (be) / งบหน่วยงานอื่น (bd): ' + JSON.stringify(links));
  ok((await txt(p, '#budgetTable')).includes('บิสหนึ่ง'), 'biz2: รายการงบของเพื่อนแสดงชื่อ Business เจ้าของงบ');
  ok(!(await p.$('#budgetTable a[href="#/request/new/ba"]')), 'biz2: งบของเพื่อน ไม่มีปุ่ม "เบิกใช้งบ" ในรายการ');
  await u2.go('#/budget/ba');
  const page = await txt(p, '#app');
  ok(page.includes('CPX-BA') && page.includes('ซื้อของของบิสหนึ่ง') === true || page.includes('REQ-q1'), 'biz2: เปิดงบของเพื่อนได้ และเห็นใบเบิก REQ-q1 ของงบนั้น');
  ok(!page.includes('REQ-q2') && !page.includes('ยังเป็น Memo'), 'biz2: ไม่เห็นใบเบิกที่ยังอยู่ขั้น Memo ของเพื่อน');
  ok(!(await p.$('a[href="#/request/new/ba"]')) && !(await p.$('a[href^="#/change/new/ba"]')) && !(await p.$('a[href="#/budget/ba/edit"]')), 'biz2: งบของเพื่อน ไม่มีปุ่มเบิกใช้งบ / ขอเพิ่มงบ / แก้ไข (อ่านอย่างเดียว)');
  await u2.go('#/requests');
  const rt = await txt(p, '#app');
  ok(rt.includes('REQ-q1') && !rt.includes('REQ-q3') && !rt.includes('REQ-q2'), 'biz2: หน้ารายการเบิกใช้งบ เห็นใบของหน่วยงานเดียวกัน (q1) ไม่เห็นหน่วยงานอื่น (q3) / ใบขั้น Memo (q2)');
  ok(u2.errs.length === 0, 'biz2: ไม่มี JS error ' + u2.errs.join('|'));

  // ---- biz1: เจ้าของงบ ยังขอเบิกได้ตามเดิม
  const u1 = await login('biz1@example.com');
  p = u1.p;
  await u1.go('#/my-budgets');
  ok(JSON.stringify(await budLinks(p)) === '["ba","bb","bc","be"]', 'biz1: เห็นงบของตัวเองทุกสถานะ (ba bb bc be) · ไม่เห็นงบ D2');
  await u1.go('#/budget/ba');
  ok(!!(await p.$('a[href="#/request/new/ba"]')), 'biz1: เจ้าของงบยังมีปุ่มเบิกใช้งบ');
  ok(u1.errs.length === 0, 'biz1: ไม่มี JS error ' + u1.errs.join('|'));

  // ---- biz3: คนละหน่วยงาน (D2)
  const u3 = await login('biz3@example.com');
  p = u3.p;
  await u3.go('#/my-budgets');
  ok(JSON.stringify(await budLinks(p)) === '["bd"]', 'biz3: เห็นเฉพาะงบหน่วยงานตัวเอง (bd) ไม่เห็นงบ D1: ' + JSON.stringify(await budLinks(p)));
  await u3.go('#/requests');
  const t3 = await txt(p, '#app');
  ok(t3.includes('REQ-q3') && !t3.includes('REQ-q1'), 'biz3: หน้ารายการเบิกเห็นเฉพาะของหน่วยงานตัวเอง');
  ok(u3.errs.length === 0, 'biz3: ไม่มี JS error ' + u3.errs.join('|'));

  await b.close(); await fake.close();
  console.log(fail ? 'WEB DEPTVIEW FAILED ' + fail : 'WEB DEPTVIEW OK (' + pass + ')');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
