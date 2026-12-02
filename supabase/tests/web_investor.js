/*
 * ทดสอบว่าไม่มีการเลือก "บริษัทที่ลงทุน" รายบรรทัดแล้ว (หน้าเว็บจริง ↔ fake-supabase ↔ Postgres จริง):
 *   งบทั้งก้อนเป็นของบริษัทเจ้าของงบที่ตั้งไว้ตอนตั้งงบ
 *   - ฟอร์มขอเบิก (CAPEX งบรวมทั้งโครงการ / CAPEX แยก Item) ไม่มีช่องเลือกบริษัทที่ลงทุน · ส่งคำขอได้ บรรทัดไม่มี investor
 *   - หน้าใบเบิก / ฉบับพิมพ์ไม่มีคอลัมน์บริษัทที่ลงทุน (ใบเก่าที่เคยเลือกบริษัทอื่นก็ไม่แสดง)
 *   - หน้ารายงานไม่มีแท็บ "บริษัทที่ลงทุน" (by=investor ในลิงก์เก่า → สรุปตามบริษัท)
 *   PGDATABASE=sp node web_investor.js     (ฐานข้อมูลต้องรัน shim.sql + schema_v2.sql + schema_v2b.sql แล้ว)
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
  await sql(`insert into public.v2_master (key, items) values ('companies', '[{"code":"PBI","name":"บริษัท ก"},{"code":"PCC","name":"บริษัท ข"}]')`);
  const ids = {};
  const mk = async (k, email, name, role, dept) => {
    const u = await fake.admin('user', { email, password: 'Passw0rd1' });
    await sql("insert into public.v2_profiles (id, email, name, role, company, companies, department, departments, password_set_at) values ($1,$2,$3,$4,'PBI','{PBI,PCC}',$5,$6,now())", [u.id, email, name, role, dept || '', dept ? [dept] : []]);
    ids[k] = u.id;
  };
  await mk('biz', 'biz@example.com', 'บิส', 'business', 'ฝ่ายเอ');
  await mk('ctrl', 'ctrl@example.com', 'คุมงบ', 'controller');

  const now = new Date().toISOString(); const year = new Date().getFullYear();
  const bud = (id, code, structure, items) => ({ id, type: 'CAPEX', code, name: 'งบ ' + code, company: 'PBI', fiscalYear: year, department: 'ฝ่ายเอ', ownerId: ids.biz, structure, state: 'active', setup: true,
    items, history: [], attachments: [], meeting: {}, createdBy: ids.ctrl, createdAt: now, financeOwner: '', submittedAt: now,
    revisions: [{ no: 0, at: now, by: ids.ctrl, note: '', total: 300000, items: [] }], activatedAt: now, activatedBy: ids.ctrl, openMemo: { no: 'MEMO-CA-' + year + '-0001', files: [] } });
  const put = (b) => sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('budget',$1,'PBI',$2::text,'','','ฝ่ายเอ',$3::jsonb,1,false,$2::uuid)", [b.id, ids.biz, JSON.stringify(b)]);
  await put(bud('bp', 'CPX-PROJ', 'project', [{ id: 'bpi', code: '', name: 'งบรวมทั้งโครงการ', amount: 300000, vat: 0 }]));
  await put(bud('bi', 'CPX-ITEM', 'items', [{ id: 'bii', code: 'CPX-ITEM-01', name: 'เครื่องจักร', qty: '', unit: '', amount: 300000, vat: 0 }]));
  // ใบเก่าที่เคยเลือกบริษัทที่ลงทุนเป็น PCC (ข้อมูลก่อนตัดช่องนี้)
  const old = { id: 'rold', no: 'REQ-old', docNo: 'CAPEX-' + year + '-0001', budgetId: 'bp', type: 'CAPEX', itemId: 'bpi', useType: 'direct', requesterId: ids.biz, createdAt: now, status: 'approved', cutRule: 2, purpose: 'ทดสอบ', payee: 'ผู้รับเงิน',
    lines: [{ itemId: 'bpi', category: 'งานติดตั้ง', investor: 'PCC', description: 'ค่าติดตั้ง', amountBeforeVat: 1000, vat: 0, amount: 1000, supplier: 'บจก. ผู้ขาย', purpose: 'ทดสอบ' }], amountBeforeVat: 1000, vat: 0, amount: 1000,
    paymentPlan: { mode: 'single', installments: [] }, paymentTerms: 'จ่ายครั้งเดียว', payments: [], cuts: [], attachments: [], history: [], events: [], steps: [{ key: 'ctl', label: 'ผู้คุมงบตรวจสอบ', role: 'controller', status: 'approved' }] };
  await sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('request','rold','PBI',$1::text,$1::text,'bp','ฝ่ายเอ',$2::jsonb,1,false,$1::uuid)", [ids.biz, JSON.stringify(old)]);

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

  {
    const { ctx, p, errs, go } = await login('biz@example.com');
    // ฟอร์มขอเบิก: ไม่มีช่องเลือกบริษัทที่ลงทุน (ทั้งงบรวมทั้งโครงการและงบแยก Item)
    for (const id of ['bp', 'bi']) {
      await go('#/request/new/' + id);
      ok(!!(await p.$('#requestForm')) && !(await p.$('#requestForm [name=lnInv]')) && !/บริษัทที่ลงทุน/.test(await p.textContent('#app')), id + ': ฟอร์มขอเบิกไม่มีช่อง / ข้อความ "บริษัทที่ลงทุน"');
    }
    // หน้าใบเบิกเก่า (เคยเลือก PCC): ไม่มีคอลัมน์บริษัทที่ลงทุน
    await go('#/request/rold');
    const t = await p.textContent('#app');
    ok(/ค่าติดตั้ง/.test(t) && !/บริษัทที่ลงทุน/.test(t), 'หน้าใบเบิก: ไม่มีคอลัมน์บริษัทที่ลงทุน');
    const cells = await p.$$eval('#app table', (ts) => ts.map((x) => [x.querySelectorAll('thead th').length, x.querySelector('tfoot tr') ? Array.from(x.querySelector('tfoot tr').cells).reduce((n, c) => n + (c.colSpan || 1), 0) : -1]));
    ok(cells.every(([h, f]) => f === -1 || h === f), 'หน้าใบเบิก: ช่องท้ายตาราง (รวม) ตรงกับจำนวนคอลัมน์ — ' + JSON.stringify(cells));
    // รายงาน: ไม่มีแท็บบริษัทที่ลงทุน · ลิงก์เก่า by=investor → สรุปตามบริษัท
    await go('#/dashboard?year=all&by=investor');
    const seg = await p.$$eval('#app .seg a', (a) => a.map((x) => x.textContent.trim()));
    ok(!seg.includes('บริษัทที่ลงทุน') && seg.includes('บริษัท') && /บริษัทเจ้าของงบ/.test(await p.textContent('#app')), 'รายงาน: ไม่มีแท็บบริษัทที่ลงทุน (by=investor → ตามบริษัท) — ' + seg.join(' · '));
    ok(errs.length === 0, 'biz: ไม่มี JS error ' + errs.join('|'));
    await ctx.close();
  }
  {
    // ฉบับพิมพ์ใบเบิก (ผู้คุมงบ): ไม่มีคอลัมน์บริษัทที่ลงทุน
    const { ctx, p, errs, go } = await login('ctrl@example.com');
    await go('#/doc/rold');
    const t = await p.textContent('#app');
    ok(/ค่าติดตั้ง/.test(t) && !/บริษัทที่ลงทุน/.test(t), 'ฉบับพิมพ์ใบเบิก: ไม่มีคอลัมน์บริษัทที่ลงทุน');
    ok(errs.length === 0, 'ctrl: ไม่มี JS error ' + errs.join('|'));
    await ctx.close();
  }
  await b.close(); await fake.close();
  console.log('pass', pass, 'fail', fail);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
