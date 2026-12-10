/*
 * ทดสอบท้ายใบเบิกใช้งบ (เอกสารที่อนุมัติในระบบ ไม่ต้องเซ็น): แสดงใครสร้าง/ใครอนุมัติ/เมื่อไร + ผู้พิมพ์ · ไม่มีช่องเซ็นชื่อ
 *   PGDATABASE=sp node web_doc.js
 */
const T = __dirname + '/';

const { chromium } = require('playwright');
const { startFake } = require(T + 'fake-supabase');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
(async () => {
  const fake = await startFake({ database: process.env.PGDATABASE || 'sp' });
  const sql = (q, p) => fake.admin('sql', { sql: q, params: p });
  await sql('delete from public.v2_docs'); await sql('delete from public.v2_profiles'); await sql('delete from auth.users');
  const mk = async (email, name, role, extra) => { const u = await fake.admin('user', { email, password: 'Passw0rd1' });
    await sql("insert into public.v2_profiles (id,email,name,title,role,companies,departments,password_set_at) values ($1,$2,$3,$4,$5,'{PBI}',$6,now())", [u.id, email, name, (extra && extra.title) || '', role, (extra && extra.departments) || '{}']); return u.id; };
  const adminId = await mk('admin1@example.com', 'แอดมิน', 'admin', { title: 'ผู้ดูแลระบบ' });
  const bizId = await mk('biz@example.com', 'สมชาย ใจดี', 'business', { title: 'วิศวกร', departments: '{ฝ่ายวิศวกรรม}' });
  const ctlId = await mk('ctl@example.com', 'มาลี เงินดี', 'controller', { title: 'ผู้คุมงบ' });
  const astId = await mk('ast@example.com', 'พิมพ์ ธุรการ', 'assistant', { title: 'ธุรการ', departments: '{ฝ่ายวิศวกรรม}' });
  const budget = { id: 'b1', type: 'CBS', code: 'X1', name: 'งบทดสอบ', company: 'PBI', department: 'ฝ่ายวิศวกรรม', ownerId: bizId, structure: 'items', state: 'active', fiscalYear: 2026,
    items: [{ id: 'i1', code: '1', name: 'ค่าใช้จ่ายทดสอบ', amount: 100000, vat: 0 }], history: [], attachments: [], revisions: [], createdAt: '2026-10-01T03:00:00.000Z' };
  const req = { id: 'r1', budgetId: 'b1', type: 'CBS', status: 'approved', docNo: 'OPEX-2026-0001', requesterId: bizId, proxyBy: astId, createdAt: '2026-10-19T02:15:00.000Z', approvedAt: '2026-10-20T07:40:00.000Z',
    steps: [{ key: 'ctl', label: 'ผู้คุมงบตรวจสอบ', role: 'controller', status: 'approved', by: ctlId, at: '2026-10-20T07:40:00.000Z', comment: '' }],
    lines: [{ itemId: 'i1', description: 'ค่าบริการทดสอบ', amountBeforeVat: 1000, vat: 70, amount: 1070 }], amount: 1070, amountBeforeVat: 1000, vat: 70, useType: 'direct', cuts: [], history: [], attachments: [] };
  await sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data) values ('budget','b1','PBI',$1,'','','ฝ่ายวิศวกรรม',$2)", [bizId, JSON.stringify(budget)]);
  await sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data) values ('request','r1','PBI',$1,$1,'b1','ฝ่ายวิศวกรรม',$2)", [bizId, JSON.stringify(req)]);
  // ใบอื่นของงบเดียวกัน: อนุมัติก่อน (แสดง) · ปิดยอดแล้วก่อน (แสดงยอดที่ตัดจริง) · อนุมัติทีหลัง / รออนุมัติ (ไม่แสดง)
  const mkReq = (id, status, docNo, approvedAt, amount, extra) => Object.assign({ id, budgetId: 'b1', type: 'CBS', status, docNo, requesterId: bizId, createdAt: approvedAt, approvedAt, steps: [],
    lines: [{ itemId: 'i1', description: 'รายการ ' + id, amountBeforeVat: amount, vat: 0, amount }], amount, amountBeforeVat: amount, vat: 0, useType: 'direct', cuts: [], history: [] }, extra || {});
  for (const x of [mkReq('r0', 'approved', 'OPEX-2026-0000', '2026-10-10T03:00:00.000Z', 5000, { purpose: 'ซื้ออุปกรณ์ก่อนหน้า', payee: 'บริษัท เอ' }),
    mkReq('r2', 'closed', 'OPEX-2026-0002', '2026-10-12T03:00:00.000Z', 700, { payee: 'บริษัท บี', cuts: [{ kind: 'cut', amount: 300 }] }),
    mkReq('r3', 'approved', 'OPEX-2026-0003', '2026-10-25T03:00:00.000Z', 999),
    mkReq('r4', 'pending', '', '', 888)])
    await sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data) values ('request',$1,'PBI',$2,$2,'b1','ฝ่ายวิศวกรรม',$3)", [x.id, bizId, JSON.stringify(x)]);
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1000, height: 1400 } });
  await ctx.addInitScript((c) => { window.PROCUREMENT_CONFIG = c; }, { supabaseUrl: fake.url, supabaseAnonKey: fake.anonKey });
  const p = await ctx.newPage(); p.setDefaultTimeout(5000); p.on('pageerror', e => console.log('PAGEERR', e.message));
  await p.goto('file://' + require('path').resolve(__dirname, '../../index.html') + '');
  await p.fill('[name=email]', 'ctl@example.com'); await p.fill('[name=password]', 'Passw0rd1');
  await p.click('#authForm button[type=submit]'); await p.waitForSelector('#userBtn', { state: 'visible' }); await p.waitForTimeout(1000);
  await p.evaluate(() => { location.hash = '#/doc/r1'; }); await p.waitForTimeout(900);
  const t = await p.$eval('.approval-trail', (e) => e.innerText).catch((e) => 'NONE ' + e.message.slice(0, 60));
  console.log(t);
  ok(/สร้างคำขอ/.test(t) && /สมชาย ใจดี/.test(t) && /ทำแทนโดย พิมพ์ ธุรการ/.test(t), 'creator + proxy shown');
  ok(/อนุมัติ \(ผู้คุมงบตรวจสอบ\)/.test(t) && /มาลี เงินดี/.test(t) && /ผู้คุมงบ/.test(t), 'approver shown with title');
  ok(/19 ต\.ค\. 2569/.test(t) && /20 ต\.ค\. 2569/.test(t), 'dates shown');
  ok(!/ไม่ต้องลงนาม|พิมพ์โดย|อ้างอิงในเอกสารการจ่าย|โปรดแนบเอกสารฉบับนี้/.test(await p.textContent('.doc')) && !(await p.$('.doc p.note')), 'ท้ายเอกสารไม่มีข้อความบอก / อธิบาย');
  ok(!(await p.$('.doc .signs')), 'no signature lines');
  const docTxt = (await p.textContent('.doc')).replace(/\s+/g, ' ');
  ok(!/ตัดงบทันที|ตัดงบเมื่อ|ผู้คุมงบอนุมัติ =|ส่งหลักฐานเคลียร์/.test(docTxt), 'เอกสารบอกแค่ประเภทการใช้งบ ไม่อธิบายขั้นตอนการทำงาน');
  // หน้าท้าย: รายการที่เคยเบิกใช้ไปของงบนี้ — เป็นกระดาษแผ่นแยก (article.doc ของตัวเอง) ทั้งบนจอและตอนพิมพ์
  ok((await p.$$eval('article.doc', (e) => e.length)) === 2 && !(await p.$('article.doc .doc-prev')), 'preview: หน้าท้ายเป็นกระดาษแผ่นแยกจากใบเบิก (2 แผ่น)');
  ok(await p.$eval('article.doc.doc-prev', (e) => e.getBoundingClientRect().top - e.previousElementSibling.getBoundingClientRect().bottom >= 8), 'preview: มีระยะห่างระหว่างแผ่น');
  const prev = ((await p.textContent('article.doc.doc-prev').catch(() => '')) || '').replace(/\s+/g, ' ');
  console.log(prev);
  ok(/รายการที่เคยเบิกใช้ไปแล้วของงบนี้/.test(prev), 'previous page present');
  ok(/OPEX-2026-0000/.test(prev) && /ซื้ออุปกรณ์ก่อนหน้า/.test(prev) && /บริษัท เอ/.test(prev) && /5,000\.00/.test(prev), 'earlier approved request listed');
  ok(/OPEX-2026-0002/.test(prev) && /ปิดยอดแล้ว/.test(prev) && /300\.00/.test(prev) && !/700\.00/.test(prev), 'closed request shows cut amount');
  ok(!/OPEX-2026-0003/.test(prev) && !/OPEX-2026-0001 /.test(prev.replace(/ก่อนใบเบิกเลขที่ OPEX-2026-0001/, '').replace(/ใบเบิกนี้ \(เลขที่ OPEX-2026-0001\)/, '')), 'later / current requests not in list');
  ok(/5,300\.00/.test(prev) && /1,070\.00/.test(prev) && /93,630\.00/.test(prev), 'totals: before 5,300 · now 1,070 · remaining 93,630');
  ok(await p.$eval('article.doc.doc-prev', (e) => getComputedStyle(e).breakBefore === 'auto'), 'screen: no forced break');
  if (process.env.SHOT) await p.screenshot({ path: require('path').join(process.env.SHOT, 'doc-preview.png'), fullPage: true });
  await p.emulateMedia({ media: 'print' });
  ok(await p.$eval('article.doc.doc-prev', (e) => getComputedStyle(e).breakBefore === 'page'), 'print: starts on a new page');

  await p.screenshot({ path: require('os').tmpdir() + '/trail.png', fullPage: true });
  console.log('pass', pass, 'fail', fail);
  await b.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
