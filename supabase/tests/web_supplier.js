/*
 * ทดสอบส่วน Supplier ในหน้ารายงาน (#/dashboard) บนหน้าเว็บจริง (Playwright ↔ fake-supabase ↔ Postgres จริง · เปิดกฎฐานข้อมูล):
 *   - ไม่เลือก Supplier = ตารางสรุปรายเจ้า (ใบเบิก / ยอดที่ขอ / ตัดงบแล้ว / จองไว้) · กดชื่อ = ดูรายเจ้า
 *   - เลือกรายเจ้า = ยอดรวม + ธุรกรรมทุกใบ (วันที่ เลขที่ใบเบิก งบ Item รายละเอียด ยอด สถานะ)
 *   - ตัวกรองปี / บริษัท / ประเภท ใช้กับส่วนนี้ · ใบที่ส่งกลับไม่นับ
 *   - ผู้คุมงบเห็นทุกใบ · Business เห็นเฉพาะของตน · บัญชี (ผู้ดูแบบสรุป) เห็นยอดและธุรกรรมแบบสรุป ไม่มีลิงก์ไปใบเบิก
 *   PGDATABASE=sp node web_supplier.js     (ฐานข้อมูลต้องรัน shim.sql + schema_v2.sql + schema_v2b.sql แล้ว)
 */
const path = require('path');
const { chromium } = require('playwright');
const { startFake } = require('./fake-supabase');
const PAGE = 'file://' + path.resolve(__dirname, '../../index.html');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const num = (t) => Number(String(t).replace(/[^0-9.\-]/g, ''));

(async () => {
  const fake = await startFake({ database: process.env.PGDATABASE || 'sp' });
  const sql = (q, p) => fake.admin('sql', { sql: q, params: p });
  await sql('truncate public.v2_master, public.v2_master_history, public.v2_docs, public.v2_log, public.v2_counters');
  await sql('delete from public.v2_profiles'); await sql('delete from auth.users');
  await sql(`insert into public.v2_master (key, items) values ('companies', '[{"code":"PBI","name":"บริษัทสมมติ"}]'), ('suppliers', '[{"name":"บจก. ผู้ขาย เอ"},{"name":"บจก. ผู้ขาย บี"},{"name":"ผู้ขายที่ยังไม่มีใบเบิก"}]')`);
  const ids = {};
  const mk = async (k, email, name, role, dept) => {
    const u = await fake.admin('user', { email, password: 'Passw0rd1' });
    await sql("insert into public.v2_profiles (id, email, name, role, company, companies, department, departments, password_set_at) values ($1,$2,$3,$4,'PBI','{PBI}',$5,$6,now())", [u.id, email, name, role, dept || '', dept ? [dept] : []]);
    ids[k] = u.id;
  };
  await mk('biz1', 'biz1@example.com', 'บิสหนึ่ง', 'business', 'ฝ่ายเอ');
  await mk('biz2', 'biz2@example.com', 'บิสสอง', 'business', 'ฝ่ายบี');
  await mk('ctrl', 'ctrl@example.com', 'คุมงบ', 'controller');
  await mk('acc', 'acc@example.com', 'บัญชี', 'accountant');

  const now = new Date().toISOString(); const year = new Date().getFullYear();
  const bud = (id, code, owner, dept) => ({ id, type: 'CBS', code, name: 'งบ ' + code, company: 'PBI', fiscalYear: year, department: dept, ownerId: owner, structure: 'items', state: 'active',
    items: [{ id: id + 'i', code: '1', name: 'ค่าบริการ', qty: '', unit: '', amount: 500000, vat: 0, glCode: '', glName: '' }], history: [], attachments: [], meeting: {}, createdBy: owner, createdAt: now,
    financeOwner: '', submittedAt: now, revisions: [{ no: 0, at: now, by: ids.ctrl, note: '', total: 500000, items: [] }], activatedAt: now });
  const putB = (b) => sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('budget',$1,'PBI',$2::text,'','',$3,$4::jsonb,1,false,$2::uuid)", [b.id, b.ownerId, b.department, JSON.stringify(b)]);
  await putB(bud('b1', 'OPX-A', ids.biz1, 'ฝ่ายเอ'));
  await putB(bud('b2', 'OPX-B', ids.biz2, 'ฝ่ายบี'));
  // ใบเบิก OPEX: id, งบ, ผู้ขอ, สถานะ, บรรทัด [[supplier, รายละเอียด, ยอด]], ยอดตัดงบ
  const req = (id, bid, owner, status, lines, cut) => ({ id, no: 'REQ-' + id, docNo: status === 'pending' ? undefined : 'OPEX-' + year + '-' + id, budgetId: bid, type: 'CBS', useType: 'direct', requesterId: owner, createdAt: now, status, cutRule: 2,
    purpose: 'ลับ ' + id, payee: 'ผู้รับเงินลับ', lines: lines.map(([s, d, a]) => ({ itemId: bid + 'i', description: d, amountBeforeVat: a, vat: 0, amount: a, supplier: s })),
    amountBeforeVat: lines.reduce((t, l) => t + l[2], 0), vat: 0, amount: lines.reduce((t, l) => t + l[2], 0), paymentPlan: { mode: 'single', installments: [] }, paymentTerms: 'จ่ายครั้งเดียว', payments: [],
    cuts: cut ? [{ id: 'c' + id, kind: 'payment', date: now.slice(0, 10), amount: cut, at: now, by: ids.ctrl, attachments: [] }] : [], attachments: [], history: [], events: [],
    steps: [{ key: 'ctl', label: 'ผู้คุมงบตรวจสอบ', role: 'controller', status: status === 'pending' ? 'waiting' : 'approved' }] });
  const putR = (r) => sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('request',$1,'PBI',$2::text,$2::text,$3,$4,$5::jsonb,1,false,$2::uuid)",
    [r.id, r.requesterId, r.budgetId, r.budgetId === 'b1' ? 'ฝ่ายเอ' : 'ฝ่ายบี', JSON.stringify(r)]);
  await putR(req('r1', 'b1', ids.biz1, 'closed', [['บจก. ผู้ขาย เอ', 'ค่าซ่อมเครื่อง', 10000]], 10000));
  await putR(req('r2', 'b1', ids.biz1, 'approved', [['บจก. ผู้ขาย เอ', 'ค่าอะไหล่', 5000], ['บจก. ผู้ขาย บี', 'ค่าขนส่ง', 3000]], 4000)); // ตัดบางส่วน 4,000 จาก 8,000 → แบ่งตามสัดส่วนบรรทัด
  await putR(req('r3', 'b1', ids.biz1, 'pending', [['บจก. ผู้ขาย เอ', 'ค่าที่ปรึกษา', 2000]], 0)); // รอผู้คุมงบตรวจ = จองไว้
  await putR(req('r4', 'b1', ids.biz1, 'rejected', [['บจก. ผู้ขาย เอ', 'ใบที่ถูกส่งกลับ', 99999]], 0)); // ไม่นับ
  await putR(req('r5', 'b2', ids.biz2, 'closed', [['บจก. ผู้ขาย เอ', 'ค่าบริการของฝ่ายบี', 7000], ['บจก. ผู้ขาย บี', 'ค่าวัสดุ', 1000]], 8000));
  await putR(req('r6', 'b2', ids.biz2, 'approved', [['', 'ยังไม่ระบุ Supplier', 600]], 0));
  // คาดหวัง (ผู้คุมงบเห็นทุกใบ): เอ = r1 10000 + r2 5000 + r3 2000 + r5 7000 = 24000 · ตัด 10000+2500+0+7000=19500 · จอง 0+2500+2000+0=4500 · 4 ใบ
  //                              บี = r2 3000 + r5 1000 = 4000 · ตัด 1500+1000=2500 · จอง 1500 · 2 ใบ · ไม่ระบุ = r6 600 (จอง 600)

  const b = await chromium.launch();
  const login = async (email) => {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.addInitScript((cfg) => { window.PROCUREMENT_CONFIG = cfg; }, { supabaseUrl: fake.url, supabaseAnonKey: fake.anonKey });
    const p = await ctx.newPage(); p.setDefaultTimeout(6000);
    const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('dialog', (d) => d.accept());
    await p.goto(PAGE); await p.fill('[name=email]', email); await p.fill('[name=password]', 'Passw0rd1');
    await p.click('#authForm button[type=submit]'); await p.waitForSelector('#userBtn', { state: 'visible' }); await p.waitForTimeout(1200);
    const go = async (h) => { await p.evaluate((x) => { location.hash = x; }, h); await p.waitForTimeout(900); };
    return { ctx, p, errs, go };
  };
  const supTable = async (p) => p.$$eval('#app section.card:has([data-dash="supplier"]) table tbody tr', (rs) => rs.map((r) => Array.from(r.cells).map((c) => c.textContent.replace(/\s+/g, ' ').trim())));

  // ---- ผู้คุมงบ
  {
    const { ctx, p, errs, go } = await login('ctrl@example.com');
    await go('#/dashboard?year=all');
    const rows = await supTable(p);
    const byName = Object.fromEntries(rows.map((r) => [r[0], r]));
    ok(!!byName['บจก. ผู้ขาย เอ'] && !!byName['บจก. ผู้ขาย บี'] && !!byName['(ไม่ระบุ Supplier)'] && !byName['ผู้ขายที่ยังไม่มีใบเบิก'], 'ctrl: ตารางสรุปมี Supplier ที่มีธุรกรรม + ไม่ระบุ Supplier — ได้ ' + rows.map((r) => r[0]).join(' | '));
    const a = byName['บจก. ผู้ขาย เอ'] || [];
    ok(num(a[1]) === 4 && num(a[2]) === 24000 && num(a[3]) === 19500 && num(a[4]) === 4500, 'ctrl: ผู้ขาย เอ ใบเบิก 4 · ยอดที่ขอ 24,000 · ตัดงบ 19,500 · จองไว้ 4,500 (ไม่นับใบที่ส่งกลับ) — ได้ ' + a.join(' / '));
    const bb = byName['บจก. ผู้ขาย บี'] || [];
    ok(num(bb[1]) === 2 && num(bb[2]) === 4000 && num(bb[3]) === 2500 && num(bb[4]) === 1500, 'ctrl: ผู้ขาย บี ใบเบิก 2 · ยอดที่ขอ 4,000 · ตัดงบ 2,500 · จองไว้ 1,500 (แบ่งยอดตัดงบตามสัดส่วนบรรทัด) — ได้ ' + bb.join(' / '));
    ok(rows[rows.length - 1][0] === '(ไม่ระบุ Supplier)' && num(rows[rows.length - 1][2]) === 600, 'ctrl: แถว "ไม่ระบุ Supplier" อยู่ท้ายตาราง ยอด 600');
    // เลือกรายเจ้าจากกล่องเลือก
    const opts = await p.$$eval('[data-dash="supplier"] option', (o) => o.map((x) => x.textContent.trim()));
    ok(opts[0].startsWith('ทุก Supplier') && opts.includes('ผู้ขายที่ยังไม่มีใบเบิก'), 'ctrl: ตัวเลือก Supplier มีทุกเจ้าในข้อมูลหลัก — ได้ ' + opts.join(' | '));
    await p.selectOption('[data-dash="supplier"]', 'บจก. ผู้ขาย เอ'); await p.waitForTimeout(900);
    const tx = await supTable(p);
    ok(tx.length === 4, 'ctrl: ดูรายเจ้า ผู้ขาย เอ มี 4 ธุรกรรม (ไม่รวมที่ส่งกลับ) — ได้ ' + tx.length);
    const kp = (await p.textContent('#app section.card:has([data-dash="supplier"]) .kpis')).replace(/\s+/g, ' ');
    ok(/24,000\.00/.test(kp) && /19,500\.00/.test(kp) && /4,500\.00/.test(kp), 'ctrl: การ์ดสรุปรายเจ้ายอดตรง — ได้ ' + kp.slice(0, 160));
    ok(tx.some((r) => r.join(' ').includes('ค่าซ่อมเครื่อง') && r.join(' ').includes('OPX-A') && r.join(' ').includes('ปิดยอดแล้ว')) && !tx.some((r) => r.join(' ').includes('ใบที่ถูกส่งกลับ')),
      'ctrl: ธุรกรรมแสดงรายละเอียด งบ สถานะ และไม่มีใบที่ส่งกลับ');
    ok(!!(await p.$('#app section.card:has([data-dash="supplier"]) a[href="#/request/r1"]')) && !!(await p.$('#app section.card:has([data-dash="supplier"]) a[href="#/budget/b2"]')), 'ctrl: เลขที่ใบเบิกลิงก์ไปใบเบิก · รหัสงบลิงก์ไปงบ');
    // ตัวกรองบริษัท / ปี ใช้กับส่วนนี้ (ปีอื่น = ไม่มีธุรกรรม)
    await go('#/dashboard?year=' + (year - 1) + '&supplier=' + encodeURIComponent('บจก. ผู้ขาย เอ'));
    ok(/ไม่มีใบเบิกใช้งบตามเงื่อนไข|ไม่มีธุรกรรมของ/.test(await p.textContent('#app')), 'ctrl: เปลี่ยนปีงบเป็นปีก่อน → ไม่มีธุรกรรม');
    // กดชื่อจากตารางสรุป
    await go('#/dashboard?year=all');
    await p.click('#app section.card:has([data-dash="supplier"]) table tbody a:has-text("บจก. ผู้ขาย บี")'); await p.waitForTimeout(900);
    ok((await supTable(p)).length === 2 && /ผู้ขาย บี/.test(await p.inputValue('[data-dash="supplier"]')) , 'ctrl: กดชื่อในตารางสรุป → ไปดูรายเจ้า (2 ธุรกรรม)');
    await p.click('#app section.card:has([data-dash="supplier"]) a:has-text("กลับไปสรุปรายเจ้า")'); await p.waitForTimeout(900);
    ok((await supTable(p)).length === 3, 'ctrl: ปุ่ม "กลับไปสรุปรายเจ้า" → ตารางสรุป 3 แถว');
    ok(errs.length === 0, 'ctrl: ไม่มี JS error ' + errs.join('|'));
    await ctx.close();
  }
  // ---- Business: เห็นเฉพาะงบ / ใบเบิกของตน
  {
    const { ctx, p, errs, go } = await login('biz2@example.com');
    await go('#/dashboard?year=all');
    const rows = await supTable(p);
    const byName = Object.fromEntries(rows.map((r) => [r[0], r]));
    ok(rows.length === 3 && num((byName['บจก. ผู้ขาย เอ'] || [])[2]) === 7000 && num((byName['บจก. ผู้ขาย บี'] || [])[2]) === 1000, 'biz2: เห็นเฉพาะใบของตน (เอ 7,000 · บี 1,000) — ได้ ' + rows.map((r) => r.join('/')).join(' | '));
    ok(errs.length === 0, 'biz2: ไม่มี JS error ' + errs.join('|'));
    await ctx.close();
  }
  // ---- บัญชี (ผู้ดูแบบสรุป): เห็นยอด / ธุรกรรมแบบสรุป ไม่มีลิงก์ไปใบเบิก ไม่เห็นผู้ขอ / วัตถุประสงค์
  {
    const { ctx, p, errs, go } = await login('acc@example.com');
    await go('#/dashboard?year=all');
    const rows = await supTable(p);
    const a = rows.find((r) => r[0] === 'บจก. ผู้ขาย เอ') || [];
    ok(num(a[1]) === 4 && num(a[2]) === 24000 && num(a[3]) === 19500 && num(a[4]) === 4500, 'acc: ยอดรวมรายเจ้าเท่าผู้คุมงบ — ได้ ' + a.join(' / '));
    await p.selectOption('[data-dash="supplier"]', 'บจก. ผู้ขาย เอ'); await p.waitForTimeout(900);
    const tx = await supTable(p);
    const txt = tx.map((r) => r.join(' ')).join(' | ');
    ok(tx.length === 4 && txt.includes('ค่าซ่อมเครื่อง') && txt.includes('OPEX-' + year + '-r1'), 'acc: เห็นธุรกรรม 4 รายการ พร้อมรายละเอียดและเลขที่ใบเบิก — ได้ ' + tx.length);
    ok(!(await p.$('#app section.card:has([data-dash="supplier"]) a[href^="#/request/"]')), 'acc: ไม่มีลิงก์ไปใบเบิก (ใบเบิกแบบสรุป)');
    ok(!/ผู้รับเงินลับ|ลับ r1|บิสหนึ่ง/.test(await p.textContent('#app')), 'acc: ไม่เห็นผู้รับเงิน / วัตถุประสงค์ / ผู้ขอ');
    ok(/แบบสรุป/.test(await p.textContent('#app section.card:has([data-dash="supplier"]) .dash-note')), 'acc: มีหมายเหตุว่าใบเบิกแสดงแบบสรุป');
    ok(errs.length === 0, 'acc: ไม่มี JS error ' + errs.join('|'));
    if (process.env.SHOT_DIR) await p.screenshot({ path: process.env.SHOT_DIR + '/supplier_acc.png', fullPage: true });
    await ctx.close();
  }
  await b.close(); await fake.close();
  console.log('pass', pass, 'fail', fail);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
