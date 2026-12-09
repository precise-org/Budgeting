/*
 * ทดสอบหน้าส่งออกข้อมูล (#/export): เลือกโครงการ (งบ) ได้หลายงบ
 *   - รายการงบตามตัวกรอง ปี / บริษัท / ประเภท · ค้นหา · เลือกทั้งหมดที่แสดง / ล้าง · ไม่เลือก = ทุกงบ
 *   - จำนวนแถวต่อหัวข้อเปลี่ยนตามงบที่เลือก · ไฟล์ .xlsx ที่ดาวน์โหลดมีเฉพาะงบที่เลือก
 *   PGDATABASE=<db> node web_export.js
 */
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');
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
  await go('#/export');
  await p.waitForFunction(() => { const x = document.querySelector('#exportForm button[type=submit]'); return x && !x.disabled; }, null, { timeout: 8000 }).catch(() => {});
  const txt = async (sel) => clean(await p.textContent(sel));
  const cnt = (k) => txt('[data-count="' + k + '"]');
  const budgetsN = async () => Number((await cnt('budgets')).replace(/[^0-9]/g, ''));

  ok(!!(await p.$('#exportBudgetsSec')) && /โครงการ \(งบ\)/.test(await txt('#exportBudgetsSec')), 'ui: มีส่วนเลือกโครงการ (งบ) ในหน้าส่งออก');
  ok((await p.$$('#budList input[name=bud]')).length === 4, 'ui: รายการงบ 4 งบ (ทุกปี / ทุกบริษัท · ร่างของ Business ผู้คุมงบยังไม่เห็น) — ได้ ' + (await p.$$('#budList input[name=bud]')).length);
  ok(/ไม่ได้เลือก = ทุกงบ \(4 งบ\)/.test(await txt('[data-bud-count]')), 'ui: ไม่เลือก = ทุกงบ — ' + (await txt('[data-bud-count]')));
  ok(await budgetsN() === 4, 'biz: ไม่เลือกเลย ชีตงบประมาณมี 4 แถว — ' + (await cnt('budgets')));

  await p.check('#budList input[value="b1"]'); await p.check('#budList input[value="b3"]');
  ok(/เลือกแล้ว 2 จาก 4 งบ/.test(await txt('[data-bud-count]')), 'ui: ตัวนับเลือกแล้ว 2 งบ — ' + (await txt('[data-bud-count]')));
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + '/export.png', fullPage: true });
  ok(await budgetsN() === 2, 'biz: เลือก 2 งบ ชีตงบประมาณมี 2 แถว — ' + (await cnt('budgets')));
  ok(/^1\b/.test(await cnt('requests')), 'biz: ใบเบิกนับเฉพาะงบที่เลือก (b1 มี 1 ใบ) — ' + (await cnt('requests')));

  await p.selectOption('select[name=company]', 'PCC');
  ok((await p.$$('#budList input[name=bud]')).length === 2 && /เลือกแล้ว 1 จาก 2 งบ/.test(await txt('[data-bud-count]')), 'ui: กรองบริษัท PCC เหลือ 2 งบ เหลือที่เลือก 1 (b3) — ' + (await txt('[data-bud-count]')));
  ok(await budgetsN() === 1, 'biz: ชีตงบประมาณมี 1 แถว (b3) — ' + (await cnt('budgets')));
  await p.selectOption('select[name=company]', '');
  ok(/เลือกแล้ว 1 จาก 4 งบ/.test(await txt('[data-bud-count]')), 'ui: ล้างตัวกรองบริษัท งบที่ถูกถอดไม่กลับมาเอง — ' + (await txt('[data-bud-count]')));

  await p.click('[data-bud-clear]');
  ok(/ไม่ได้เลือก/.test(await txt('[data-bud-count]')) && await budgetsN() === 4, 'ui: ล้างที่เลือก กลับเป็นทุกงบ');
  await p.fill('#budSearch', 'R-B2');
  ok((await p.$$('#budList [data-q]:not([hidden])')).length === 1, 'ui: ค้นหา R-B2 เหลือ 1 รายการ');
  await p.click('[data-bud-all]');
  ok(/เลือกแล้ว 1 จาก 4 งบ/.test(await txt('[data-bud-count]')) && await budgetsN() === 1, 'ui: เลือกทั้งหมดที่แสดง เลือกเฉพาะที่ค้นเจอ — ' + (await txt('[data-bud-count]')));
  await p.fill('#budSearch', '');
  await p.check('#budList input[value="b4"]');

  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#exportForm button[type=submit]')]);
  const f = path.join(os.tmpdir(), 'exp-' + Date.now() + '.xlsx');
  await dl.saveAs(f);
  ok(/-2-budgets-/.test(dl.suggestedFilename()), 'biz: ชื่อไฟล์บอกจำนวนงบที่เลือก — ' + dl.suggestedFilename());
  const xml = execFileSync('unzip', ['-p', f, 'xl/worksheets/*.xml'], { maxBuffer: 1 << 26 }).toString('utf8');
  ok(xml.includes('R-B2') && xml.includes('R-B4') && !xml.includes('R-B1') && !xml.includes('R-B3') && !xml.includes('R-B5'), 'biz: ไฟล์ Excel มีเฉพาะงบที่เลือก (R-B2, R-B4)');

  await p.click('[data-bud-clear]'); await p.check('#budList input[value="b1"]');
  const [dl2] = await Promise.all([p.waitForEvent('download'), p.click('#exportForm button[type=submit]')]);
  ok(/R-B1/.test(dl2.suggestedFilename()), 'biz: เลือกงบเดียว ชื่อไฟล์มีรหัสงบ — ' + dl2.suggestedFilename());

  ok(errs.length === 0, 'biz: ไม่มี JS error ' + errs.join(' | '));
  await ctx.close(); await b.close();
  console.log('WEB EXPORT', fail ? 'FAIL' : 'OK', '(' + pass + ')');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
