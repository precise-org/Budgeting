/*
 * ทดสอบหน้ารายงานการใช้งบประมาณ (#/dashboard) แบบใหม่ + หน้าแผนเทียบใช้จริงรายเดือน (#/dashboard/cashflow) บนหน้าเว็บจริง (Playwright ↔ fake-supabase ↔ Postgres จริง)
 *   - สรุปงบประมาณ: อนุมัติแล้วทั้งหมด / เปิดใช้แล้ว / ยังไม่เปิดใช้ (ไม่นับร่าง) · สรุปการใช้: ตัดงบ / จอง / คงเหลือใช้ได้ ของงบที่เปิดใช้แล้ว
 *   - ภาพรวม CAPEX / OPEX · ตารางสรุปตามบริษัท → หน่วยงาน (ซ่อน / แสดง) · ตัวกรองประเภท · หน้า Cashflow รวม
 *   PGDATABASE=<db> node web_report.js   (SHOT=dir เก็บภาพหน้าจอ)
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
  await sql(`insert into public.v2_master (key, items) values ('companies', '[{"code":"PBI","name":"บริษัทสมมติ บี"},{"code":"PCC","name":"บริษัทสมมติ ซี"}]'), ('departments', '[{"code":"D1","name":"หน่วยงานหนึ่ง"},{"code":"D2","name":"หน่วยงานสอง"}]')`);
  const ids = {};
  const mk = async (k, email, role) => {
    const u = await fake.admin('user', { email, password: 'Passw0rd1' });
    await sql("insert into public.v2_profiles (id, email, name, role, company, companies, password_set_at) values ($1,$2,$3,$4,'PBI','{PBI,PCC}',now())", [u.id, email, k, role]);
    ids[k] = u.id;
  };
  await mk('biz', 'biz@example.com', 'business');
  await mk('ctrl', 'ctrl@example.com', 'controller');

  const now = new Date().toISOString(); const FY = new Date().getFullYear(); const CUR = now.slice(0, 7);
  const addM = (ym, n) => { const [y, m] = ym.split('-').map(Number); const t = y * 12 + (m - 1) + n; return Math.floor(t / 12) + '-' + String((t % 12) + 1).padStart(2, '0'); };
  const bud = (id, type, co, dept, state, amt, extra) => Object.assign({
    id, type, code: 'R-' + id.toUpperCase(), name: 'งบ ' + id, company: co, fiscalYear: FY, department: dept, ownerId: ids.biz, structure: 'items', state,
    items: [{ id: id + 'i', code: type === 'CBS' ? '1' : 'C-01', name: 'รายการ', qty: '', unit: '', amount: amt, vat: 0, glCode: '', glName: '' }], history: [], attachments: [], meeting: {},
    createdBy: ids.ctrl, createdAt: now, setup: true, revisions: [{ no: 0, at: now, by: ids.ctrl, note: '', total: amt, items: [] }], activatedAt: state === 'active' ? now : undefined }, extra || {});
  const put = (b) => sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('budget',$1,$2,$3::text,'','',$4,$5::jsonb,1,false,$3::uuid)", [b.id, b.company, ids.biz, b.department, JSON.stringify(b)]);
  await put(bud('b1', 'CAPEX', 'PBI', 'D1', 'active', 100000, { cashflow: { [CUR]: 60000, [addM(CUR, 1)]: 40000 } }));
  await put(bud('b2', 'CBS', 'PBI', 'D2', 'active', 50000));
  await put(bud('b3', 'CAPEX', 'PCC', 'D1', 'pending_open', 70000, { cashflow: { [addM(CUR, 2)]: 70000 } }));
  await put(bud('b4', 'CBS', 'PCC', 'D1', 'active', 30000));
  await put(bud('b5', 'CAPEX', 'PBI', 'D1', 'draft', 999));
  const req = (id, bid, iid, status, amount, extra) => Object.assign({ id, no: 'REQ-' + id, budgetId: bid, itemId: iid, useType: 'prpo', requesterId: ids.biz, createdAt: now, status, purpose: 'ทดสอบ',
    lines: [{ itemId: iid, description: 'รายการ', amountBeforeVat: amount, vat: 0, amount, supplier: 'ผู้ขาย' }], amountBeforeVat: amount, vat: 0, amount,
    paymentPlan: { mode: 'single', installments: [] }, payments: [], cuts: [], attachments: [{ id: 'f', name: 'a.pdf' }], history: [], events: [], steps: [{ key: 'ctl', label: 'ผู้คุมงบตรวจสอบ', role: 'controller', status: 'waiting' }] }, extra || {});
  const putReq = (r, co) => sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('request',$1,$2,$3::text,$3::text,$4,'D1',$5::jsonb,1,false,$3::uuid)", [r.id, co, ids.biz, r.budgetId, JSON.stringify(r)]);
  await putReq(req('r1', 'b1', 'b1i', 'approved', 40000, { docNo: 'CAPEX-1', approvedAt: now, cutRule: 2, cuts: [{ id: 'c1', amount: 30000, date: now.slice(0, 10), at: now, by: ids.ctrl }] }), 'PBI');
  await putReq(req('r2', 'b2', 'b2i', 'pending', 5000), 'PBI');

  const b = await chromium.launch();
  const login = async (email, vw) => {
    const ctx = await b.newContext({ viewport: vw || { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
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
  const clean = (t) => (t || '').replace(/\s+/g, ' ').trim();
  const tiles = (p, i) => p.$$eval('.stat-tiles', (ts, k) => Array.from(ts[k].querySelectorAll('.stat-tile')).map((t) => [t.querySelector('.stat-label').textContent.trim(), t.querySelector('.stat-value').textContent.trim(), (t.querySelector('.stat-sub') || {}).textContent || '']), i);

  const { p, errs, go, ctx } = await login('ctrl@example.com');
  await go('#/dashboard?year=' + FY);
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + '/report.png', fullPage: true });
  ok(/รายงานการใช้งบประมาณ/.test(await p.textContent('h1')) && /รายงาน \/ ภาพรวมงบประมาณ/.test(await p.textContent('.crumb')), 'หัวหน้า + breadcrumb ตามแบบ');
  ok(!!(await p.$('.head-actions a[href="#/export"]')), 'ผู้คุมงบ (มีสิทธิ์ส่งออก) เห็นปุ่มส่งออกรายงาน');
  const t1 = await tiles(p, 0);
  ok(t1[0][1] === '250,000.00' && t1[1][1] === '180,000.00' && /72\.00%/.test(t1[1][2]) && t1[2][1] === '70,000.00' && /28\.00%/.test(t1[2][2]), 'สรุปงบประมาณ: ทั้งหมด 250,000 (ไม่นับร่าง) · เปิดใช้ 180,000 (72%) · ยังไม่เปิดใช้ 70,000 ' + JSON.stringify(t1));
  const t2 = await tiles(p, 1);
  ok(t2[0][1] === '180,000.00' && t2[1][1] === '30,000.00' && t2[2][1] === '15,000.00' && t2[3][1] === '135,000.00' && /75\.00%/.test(t2[3][2]), 'สรุปการใช้งบที่เปิดใช้แล้ว: ตัด 30,000 · จอง 15,000 · คงเหลือ 135,000 (75%) ' + JSON.stringify(t2));
  const tc = await p.$$eval('.type-card', (cs) => cs.map((c) => c.textContent.replace(/\s+/g, ' ').trim()));
  ok(tc.length === 2 && /CAPEX 40\.00%/.test(tc[0]) && /40,000\.00 บาท/.test(tc[0]) && /OPEX 6\.25%/.test(tc[1]) && /75,000\.00/.test(tc[1]), 'ภาพรวม CAPEX 40% (ตัด+จอง 40,000 จาก 100,000) · OPEX 6.25% (จอง 5,000 จาก 80,000) ' + JSON.stringify(tc).slice(0, 300));
  // กล่อง CAPEX / OPEX: % อยู่บรรทัดบน รายละเอียดลงมาใต้เสมอ เหมือนกันทั้งสองกล่อง (จอ 1440)
  const hd = await p.$$eval('.type-card-head', (hs) => hs.map((h) => { const a = h.querySelector('.type-pct').getBoundingClientRect(), b = h.lastElementChild.getBoundingClientRect(); return { below: b.top >= a.bottom - 1, left: Math.abs(b.left - a.left) <= 1 }; }));
  ok(hd.length === 2 && hd.every((x) => x.below && x.left), 'ภาพรวม: รายละเอียดอยู่ใต้ % ทั้ง CAPEX และ OPEX ' + JSON.stringify(hd));
  const rows = await p.$$eval('.rp-table tbody tr, .rp-table tfoot tr', (rs) => rs.map((r) => Array.from(r.cells).map((c) => c.textContent.replace(/\s+/g, ' ').trim())));
  const co = Object.fromEntries(await p.$$eval('.rp-table tr.co-row, .rp-table tfoot tr:first-child', (rs) => rs.map((r) => [r.closest('tbody') ? r.closest('tbody').dataset.co : 'รวมทั้งหมด', Array.from(r.cells).map((c) => c.textContent.replace(/\s+/g, ' ').trim())])));
  ok(co.PBI && co.PBI[1] === '2' && co.PBI[2] === '150,000.00' && co.PBI[3] === '150,000.00' && co.PBI[4] === '30,000.00' && co.PBI[5] === '15,000.00' && co.PBI[6] === '105,000.00', 'ตารางบริษัท PBI ' + JSON.stringify(co.PBI));
  ok(co.PCC && co.PCC[1] === '1' && co.PCC[2] === '100,000.00' && co.PCC[3] === '30,000.00' && co.PCC[6] === '30,000.00', 'ตารางบริษัท PCC (งบอนุมัติ 100,000 เปิดใช้ 30,000) ' + JSON.stringify(co.PCC));
  ok(co['รวมทั้งหมด'] && co['รวมทั้งหมด'][2] === '250,000.00' && co['รวมทั้งหมด'][6] === '135,000.00', 'แถวรวมทั้งหมด ' + JSON.stringify(co['รวมทั้งหมด']));
  ok(rows.some((r) => /^D2 · หน่วยงานสอง/.test(r[0]) && r[5] === '5,000.00'), 'แถวหน่วยงานใต้บริษัท (D2 จอง 5,000)');
  ok(/แสดง 2 บริษัท · 3 หน่วยงาน · รวม 3 งบที่เปิดใช้/.test(clean(await p.textContent('.rp-foot'))), 'ท้ายแผง: จำนวนบริษัท / หน่วยงาน / งบเปิดใช้');
  await p.click('.rp-co[data-co="PBI"] [data-rp-toggle]'); await p.waitForTimeout(200);
  ok(await p.$$eval('.rp-co[data-co="PBI"] tr.dept-row', (rs) => rs.every((r) => r.hidden)) && !(await p.$$eval('.rp-co[data-co="PCC"] tr.dept-row', (rs) => rs.some((r) => r.hidden))), 'ปุ่มซ่อนหน่วยงานของ PBI ซ่อนเฉพาะ PBI');
  // ตัวกรองมีชุดเดียว (ด้านบนของหน้า · ไม่มีซ้ำในแผงตาราง) และติดใต้แถบหัวเว็บตอนเลื่อน
  ok((await p.$$('[data-dash="year"]')).length === 1 && !(await p.$('.rp-panel [data-dash]')) && !(await p.$('.rp-filters.is-panel')), 'ตัวกรองมีชุดเดียวด้านบน ไม่มีตัวกรองซ้ำในแผง "สรุปงบตามบริษัท"');
  ok((await p.$eval('section.rp-filters', (e) => getComputedStyle(e).position)) === 'sticky', 'กล่องตัวกรองเป็น sticky');
  await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight)); await p.waitForTimeout(300);
  const stickTop = await p.$eval('section.rp-filters', (e) => Math.round(e.getBoundingClientRect().top));
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + '/report-sticky.png' });
  const barH = await p.$eval('.topbar', (e) => Math.round(e.getBoundingClientRect().height));
  ok(stickTop >= barH - 2 && stickTop <= barH + 2, 'เลื่อนลงสุดแล้วกล่องตัวกรองยังติดใต้แถบหัวเว็บ (top ' + stickTop + ' / แถบหัว ' + barH + ')');
  const yBefore = await p.evaluate(() => Math.round(window.scrollY));
  await p.selectOption('section.rp-filters [data-dash="type"]', 'CBS'); await p.waitForTimeout(900);
  const yAfter = await p.evaluate(() => Math.round(window.scrollY));
  ok(yBefore > 200 && yAfter > 100, 'เปลี่ยนตัวกรองแล้วไม่เด้งกลับขึ้นบนสุด คงตำแหน่งเลื่อน (ก่อน ' + yBefore + ' / หลัง ' + yAfter + ')');
  ok((await p.$$('.type-card')).length === 1 && /OPEX/.test(await p.textContent('.type-card')) && (await p.inputValue('section.rp-filters [data-dash="type"]')) === 'CBS', 'เลือกประเภท OPEX จากตัวกรองด้านบน → เหลือการ์ด OPEX ใบเดียว');
  ok((await tiles(p, 0))[0][1] === '80,000.00', 'ตัวกรองประเภทใช้กับการ์ดสรุป (OPEX 80,000)');
  // หน้า Cashflow รวม
  await go('#/dashboard?year=' + FY);
  await p.click('.rp-banner a'); await p.waitForTimeout(900);
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + '/report-cf.png', fullPage: true });
  const tcf = await tiles(p, 0);
  ok(/#\/dashboard\/cashflow/.test(await p.evaluate(() => location.hash)) && tcf[0][1] === '170,000.00' && tcf[1][1] === '170,000.00' && tcf[2][1] === '30,000.00' && tcf[3][1] === '0.00', 'หน้า Cashflow รวม: วงเงิน CAPEX 170,000 (รวมงบรอเปิดใช้) · แผน 170,000 · ใช้จริง 30,000 ' + JSON.stringify(tcf));
  const mrows = await p.$$eval('.rr-panel:nth-of-type(1) tbody tr, section.rr-panel tbody tr', (rs) => rs.map((r) => Array.from(r.cells).map((c) => c.textContent.replace(/\s+/g, ' ').trim())));
  ok(mrows.some((r) => /เดือนนี้/.test(r[0]) && r[1] === '60,000.00' && r[2] === '30,000.00'), 'เดือนนี้: แผน 60,000 · ใช้จริง 30,000');
  ok(!!(await p.$('a[href="#/budget/b1/cashflow"]')) && !!(await p.$('a[href="#/budget/b3/cashflow"]')), 'ตารางรายงบลิงก์ไปหน้า Plan Cashflow ของแต่ละงบ');
  // ตัวกรองสถานะของหน้างบ: "ยังไม่เปิดใช้งบ" มีรายการเดียว (ไม่มี "(ทุกสถานะ)" ซ้ำชื่อ)
  await go('#/budgets');
  const stOpts = await p.$$eval('#fState option', (o) => o.map((x) => x.textContent.trim()));
  ok(stOpts.filter((t) => t === 'สถานะ: ยังไม่เปิดใช้งบ').length === 1 && !stOpts.some((t) => /ทุกสถานะ/.test(t)), 'ตัวกรองสถานะ: "ยังไม่เปิดใช้งบ" รายการเดียว ไม่มี "(ทุกสถานะ)" — ' + stOpts.join(' | '));
  const pendingRows = () => p.$$eval('#budgetTable tbody tr', (rs) => rs.filter((r) => !r.hidden).length);
  const allRows = await pendingRows();
  await p.selectOption('#fState', 'notactive'); await p.waitForTimeout(300);
  const notActiveRows = await pendingRows();
  ok(notActiveRows > 0 && notActiveRows < allRows, 'เลือก "ยังไม่เปิดใช้งบ" แล้วเหลือเฉพาะงบที่ยังไม่เปิดใช้ (' + notActiveRows + ' จาก ' + allRows + ')');
  ok(errs.length === 0, 'ไม่มี JS error ' + JSON.stringify(errs));
  await ctx.close();
  // มือถือ: ไม่ล้นแนวนอน
  const m = await login('ctrl@example.com', { width: 390, height: 844 });
  await m.go('#/dashboard?year=' + FY);
  if (process.env.SHOT) await m.p.screenshot({ path: process.env.SHOT + '/report-m.png', fullPage: true });
  ok(await m.p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'มือถือ 390px: หน้ารายงานไม่ล้นแนวนอน');
  // Business: ไม่มีปุ่มส่งออก เห็นเฉพาะงบของตน
  const bz = await login('biz@example.com');
  await bz.go('#/dashboard?year=' + FY);
  ok(!(await bz.p.$('.head-actions a[href="#/export"]')) && /งบของคุณและของหน่วยงานเดียวกัน/.test(await bz.p.textContent("#app")), 'Business: ไม่มีปุ่มส่งออก · "งบของคุณและของหน่วยงานเดียวกัน" (v38)');
  ok(m.errs.length === 0 && bz.errs.length === 0, 'ไม่มี JS error (มือถือ / Business)');
  console.log(fail ? fail + ' FAILED' : 'WEB REPORT OK (' + pass + ')');
  await b.close(); if (fake.close) await fake.close();
  process.exit(fail ? 1 : 0);
})();
