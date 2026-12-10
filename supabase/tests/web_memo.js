/*
 * ทดสอบ Memo ขอดำเนินการใช้งบบนหน้าเว็บจริง (Playwright ↔ fake-supabase ↔ Postgres จริง):
 *   - งบที่เปิดใช้แล้ว ไม่มีปุ่ม "Memo ขอดำเนินการใช้งบ" ที่หัวหน้างบ (Memo เดิมยังเปิดดูได้ในส่วนขอดำเนินการใช้งบครั้งแรก)
 *   - งบที่ยังไม่เปิดใช้ ทำ Memo ได้ และเลข Memo บอกประเภท MEMO-บริษัท-CA-ปี2หลัก-ลำดับ (CAPEX · v37) ที่เซิร์ฟเวอร์ออกให้
 *   PGDATABASE=sp node web_memo.js     (ฐานข้อมูลต้องรัน shim.sql + schema_v2.sql + schema_v2b.sql แล้ว)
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
  const ids = {};
  const mk = async (k, email, name, role) => {
    const u = await fake.admin('user', { email, password: 'Passw0rd1' });
    await sql("insert into public.v2_profiles (id, email, name, role, companies, password_set_at) values ($1,$2,$3,$4,'{PBI}',now())", [u.id, email, name, role]);
    ids[k] = u.id;
  };
  await mk('biz', 'biz@example.com', 'บิส', 'business');
  await mk('ctrl', 'ctrl@example.com', 'คุมงบ', 'controller');
  await sql("update public.v2_profiles set departments = $1, department = $2 where id = $3::uuid", [['ฝ่าย'], 'ฝ่าย', ids.biz]);

  const now = new Date().toISOString(); const year = new Date().getFullYear(); const yy = String(year).slice(-2);
  const bud = (id, code, state, extra) => Object.assign({ id, type: 'CAPEX', code, name: 'งบ ' + code, company: 'PBI', fiscalYear: year, department: 'ฝ่าย', ownerId: ids.biz, structure: 'items', state, setup: true,
    items: [{ id: id + 'i', code: code + '-01', name: 'รายการ', qty: '', unit: '', amount: 100000, vat: 0, glCode: '', glName: '' }],
    history: [], attachments: [], meeting: {}, createdBy: ids.ctrl, createdAt: now, financeOwner: '', submittedAt: now,
    revisions: state === 'active' ? [{ no: 0, at: now, by: ids.ctrl, note: '', total: 100000, items: [] }] : [], activatedAt: state === 'active' ? now : undefined, activatedBy: state === 'active' ? ids.ctrl : undefined }, extra || {});
  const put = (b) => sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('budget',$1,'PBI',$2::text,'','','ฝ่าย',$3::jsonb,1,false,$2::uuid)", [b.id, ids.biz, JSON.stringify(b)]);
  await put(bud('cam', 'CPX-OPENED', 'active', { openMemo: { no: 'MEMO-C-' + year + '-0001', files: [], createdAt: now, submittedAt: now } }));
  await put(bud('cwt', 'CPX-WAIT', 'pending_open'));

  const b = await chromium.launch();
  for (const who of [['biz', 'biz@example.com'], ['ctrl', 'ctrl@example.com']]) {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.addInitScript((cfg) => { window.PROCUREMENT_CONFIG = cfg; }, { supabaseUrl: fake.url, supabaseAnonKey: fake.anonKey });
    const p = await ctx.newPage(); p.setDefaultTimeout(6000);
    const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('dialog', (d) => d.accept());
    await p.goto(PAGE);
    await p.fill('[name=email]', who[1]); await p.fill('[name=password]', 'Passw0rd1');
    await p.click('#authForm button[type=submit]');
    await p.waitForSelector('#userBtn', { state: 'visible' }); await p.waitForTimeout(1200);
    const go = async (h) => { await p.evaluate((x) => { location.hash = x; }, h); await p.waitForTimeout(900); };

    // งบที่เปิดใช้แล้ว: ไม่มีปุ่ม Memo ที่หัวหน้างบ แต่ยังเปิดดู Memo เดิมได้
    await go('#/budget/cam');
    const head = await p.$$eval('.head-actions a, .head-actions button', (a) => a.map((x) => x.textContent.trim()));
    ok(!head.some((t) => /Memo/.test(t)), who[0] + ': งบที่เปิดใช้แล้ว ไม่มีปุ่ม Memo ที่หัวหน้างบ — ปุ่มที่มี [' + head.join(' · ') + ']');
    ok(!!(await p.$('#app a[href="#/budget/cam/memo?view=1"]')), who[0] + ': งบที่เปิดใช้แล้ว ยังมีลิงก์เปิดดู Memo เดิม');

    if (who[0] === 'biz') {
      // งบที่ยังไม่เปิดใช้: ทำ Memo → เลขที่ MEMO-PBI-CA-ปี2หลัก-ลำดับ
      await go('#/budget/cwt');
      ok(!!(await p.$('#app .open-steps a.btn[href="#/budget/cwt/memo"]')), 'biz: งบรอเปิดใช้มีลิงก์ทำ Memo');
      await go('#/budget/cwt/memo');
      await p.fill('#memoDocForm [name="md_approvers"] >> nth=0', 'ผู้บริหารทดสอบ');
      await p.fill('#memoDocForm [name="md_detail"]', 'ขอใช้งบเฟสแรก');
      await p.waitForTimeout(300);
      await p.click('#memoDocForm button[data-mf-go="stay"]');
      await p.waitForTimeout(2000);
      const r = await sql("select data -> 'openMemo' ->> 'no' as no from public.v2_docs where kind = 'budget' and id = 'cwt'");
      const no = r && r[0] && r[0].no;
      const dt = await sql("select data -> 'openMemo' -> 'doc' ->> 'detail' as d from public.v2_docs where kind = 'budget' and id = 'cwt'");
      ok(dt && dt[0] && dt[0].d === 'ขอใช้งบเฟสแรก', 'biz: Memo CAPEX เก็บ "รายละเอียดการขอใช้" ที่กรอกใต้เรื่อง');
      ok(no === 'MEMO-PBI-CA-' + yy + '-001', 'biz: เลข Memo ที่เซิร์ฟเวอร์ออก ควรเป็น MEMO-PBI-CA-' + yy + '-001 (แยกบริษัท) จริงๆ ' + no);
      await go('#/budget/cwt');
      ok((await p.textContent('#app')).includes('MEMO-PBI-CA-' + yy + '-001'), 'biz: หน้างบแสดงเลข Memo MEMO-PBI-CA');
    }
    ok(errs.length === 0, who[0] + ': ไม่มี JS error ' + errs.join('|'));
    await ctx.close();
  }
  await b.close(); await fake.close();
  console.log('pass', pass, 'fail', fail);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
