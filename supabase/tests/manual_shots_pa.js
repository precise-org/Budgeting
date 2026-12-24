/*
 * สร้างภาพประกอบคู่มือหมวด "จัดซื้อ" (img/manual/100-pur-*.png … 116-pur-*.png) และ "บัญชี" (img/manual/120-acc-*.png)
 * จากระบบจริงด้วย "ข้อมูลสมมติของฐานทดสอบในเครื่อง" เท่านั้น (ห้ามใช้ข้อมูลบริษัทจริง — ไฟล์ภาพขึ้นเว็บสาธารณะ)
 * วงกลมแดงเลขกำกับ = token --bad
 *   PGDATABASE=sppa node manual_shots_pa.js     (ฐานข้อมูลต้องรัน shim.sql + schema_v2_all.sql แล้ว)
 * รันใหม่ทุกครั้งที่หน้าตาระบบเปลี่ยนจนภาพไม่ตรง
 */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const { startFake } = require('./fake-supabase');
const PAGE = 'file://' + path.resolve(__dirname, '../../index.html');
const OUT = path.resolve(__dirname, '../../img/manual');
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const fake = await startFake({ database: process.env.PGDATABASE || 'sppa' });
  const sql = (q, p) => fake.admin('sql', { sql: q, params: p });
  await sql('truncate public.v2_master, public.v2_master_history, public.v2_docs, public.v2_log, public.v2_counters');
  await sql('delete from public.v2_profiles'); await sql('delete from auth.users');
  await sql(`insert into public.v2_master (key, items) values ('companies', '[{"code":"ABC","name":"บริษัท ตัวอย่าง จำกัด"}]'), ('departments', '[{"code":"ฝ่ายผลิต","name":"ฝ่ายผลิต","company":"ABC"},{"code":"ฝ่ายจัดซื้อ","name":"ฝ่ายจัดซื้อ","company":"ABC"},{"code":"ฝ่ายบัญชี","name":"ฝ่ายบัญชี","company":"ABC"}]')`);
  const mk = async (email, name, role, title, dept) => {
    const u = await fake.admin('user', { email, password: 'Passw0rd1' });
    await sql("insert into public.v2_profiles (id, email, name, role, title, company, companies, department, departments, password_set_at) values ($1,$2,$3,$4,$5,'ABC','{ABC}',$6,array[$6],now())", [u.id, email, name, role, title, dept]);
    return u.id;
  };
  const biz = await mk('somchai@example.com', 'สมชาย ตัวอย่าง', 'business', 'ผู้จัดการฝ่ายผลิต', 'ฝ่ายผลิต');
  const ctl = await mk('malee@example.com', 'มาลี ผู้คุมงบ', 'controller', 'ผู้คุมงบ', 'ฝ่ายผลิต');
  const pur = await mk('piti@example.com', 'ปิติ จัดหา', 'purchasing', 'เจ้าหน้าที่จัดซื้อ', 'ฝ่ายจัดซื้อ');
  await mk('nida@example.com', 'นิดา บัญชี', 'accountant', 'เจ้าหน้าที่บัญชี', 'ฝ่ายบัญชี');

  const now = new Date().toISOString();
  const FY = new Date().getFullYear();
  const bud = (id, code, name, state, items, extra) => Object.assign({
    id, type: 'CAPEX', code, name, company: 'ABC', fiscalYear: FY, department: 'ฝ่ายผลิต', ownerId: biz, structure: 'items', state, items,
    submittedAt: now, setup: false, attachments: [], revisions: state === 'active' ? [{ no: 0, at: now, by: ctl, note: '', total: items.filter((i) => !String(i.code).includes('.')).reduce((s, i) => s + i.amount, 0), items: items.map((i) => ({ code: i.code, name: i.name, total: i.amount + i.vat })) }] : [],
    activatedAt: state === 'active' ? now : undefined, activatedBy: state === 'active' ? ctl : undefined,
    history: state === 'active' ? [{ at: now, by: ctl, action: 'ยืนยันเปิดใช้งบ', note: 'ผู้คุมงบตรวจเอกสารแล้ว' }] : []
  }, extra || {});
  const itm = (id, code, name, amount, extra) => Object.assign({ id, code, name, qty: '1', unit: 'งาน', amount, vat: 0 }, extra || {});
  const insB = (d) => sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('budget',$1,$2,$3::text,'','',$5,$4::jsonb,1,false,$3::uuid)", [d.id, d.company, biz, JSON.stringify(d), d.department]);
  const insR = (d) => sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('request',$1,'ABC',$2::text,$2::text,$3,'ฝ่ายผลิต',$4::jsonb,1,false,$2::uuid)", [d.id, biz, d.budgetId, JSON.stringify(d)]);

  // ---- งบ CAPEX ที่เปิดใช้แล้ว + ร่าง
  await insB(bud('s1', 'CPX-2569-001', 'เครื่องจักรสายการผลิตใหม่', 'active', [
    itm('s1a', '1', 'เครื่องบรรจุอัตโนมัติ', 800000), itm('s1b', '2', 'ระบบสายพานลำเลียง', 200000)]));
  await insB(bud('s2', 'CPX-2569-002', 'ปรับปรุงห้องเก็บวัตถุดิบ', 'draft', [itm('s2a', '1', 'ชั้นวางและระบบทำความเย็น', 150000)], { submittedAt: undefined }));
  // ---- งบ OPEX (บัญชี): ยังไม่ครบ GL · ครบแล้ว · รออนุมัติ
  await insB(bud('s4', 'OPX-2569-001', 'ค่าบริการซอฟต์แวร์', 'active', [
    itm('s4a', '1', 'ค่าเช่าซอฟต์แวร์', 120000, { qty: '12', unit: 'เดือน', glCode: '5301-0010', glName: 'ค่าเช่าและค่าลิขสิทธิ์ซอฟต์แวร์' }),
    itm('s4a1', '1.1', 'ระบบบัญชีและงบประมาณ', 0, { qty: '', unit: '' }),
    itm('s4a2', '1.2', 'ระบบทรัพยากรบุคคล', 0, { qty: '', unit: '' }),
    itm('s4b', '2', 'ค่าอบรมการใช้งานระบบ', 40000, { qty: '2', unit: 'หลักสูตร' })], { type: 'CBS' }));
  await insB(bud('s5', 'OPX-2569-002', 'ค่าซ่อมบำรุงเครื่องจักร', 'active', [
    itm('s5a', '1', 'ค่าซ่อมบำรุงประจำปี', 90000, { glCode: '5201-0010', glName: 'ค่าซ่อมแซมและบำรุงรักษา' }),
    itm('s5b', '2', 'ค่าอะไหล่สิ้นเปลือง', 30000, { glCode: '5201-0020', glName: 'ค่าวัสดุซ่อมแซม' })], { type: 'CBS' }));
  await insB(bud('s7', 'OPX-2569-004', 'ค่าสาธารณูปโภคสำนักงาน', 'active', [
    itm('s7a', '1', 'ค่าไฟฟ้า', 150000, { qty: '12', unit: 'เดือน' }), itm('s7b', '2', 'ค่าน้ำประปา', 30000, { qty: '12', unit: 'เดือน' })], { type: 'CBS' }));
  await insB(bud('s6', 'OPX-2569-003', 'ค่าที่ปรึกษาโครงการ', 'review', [
    itm('s6a', '1', 'ค่าที่ปรึกษา', 60000)], { type: 'CBS' }));

  // ---- ใบเบิกใช้งบ (Business ขอ · ผู้คุมงบอนุมัติแล้ว)
  const line = (itemId, description, before, supplier) => ({ itemId, description, amountBeforeVat: before, vat: Math.round(before * 7) / 100, amount: Math.round(before * 107) / 100, supplier: supplier || 'บริษัท ซัพพลาย ตัวอย่าง จำกัด' });
  const rq = (o) => {
    const amountBeforeVat = o.lines.reduce((s, l) => s + l.amountBeforeVat, 0);
    const vat = Math.round(o.lines.reduce((s, l) => s + l.vat, 0) * 100) / 100;
    return Object.assign({ type: 'CAPEX', requesterId: biz, createdAt: now, status: 'approved', approvedAt: now, cutRule: 2, payee: 'บริษัท ซัพพลาย ตัวอย่าง จำกัด',
      poNo: 'N/A', paymentPlan: { mode: 'single', installments: [] }, paymentTerms: 'จ่ายครั้งเดียว', payments: [], cuts: [], attachments: [], history: [],
      amountBeforeVat, vat, amount: Math.round((amountBeforeVat + vat) * 100) / 100,
      steps: [{ key: 'ctl', label: 'ผู้คุมงบตรวจสอบ', role: 'controller', status: 'approved', by: ctl, at: now, comment: '' }],
      events: [{ at: now, by: biz, action: 'ส่งขอเบิกใช้งบ (PR/PO)', note: '' }, { at: now, by: ctl, action: 'อนุมัติ ออกใบเบิกใช้งบ', note: '' }] }, o);
  };
  // รอจัดซื้อออก PO — จ่าย 2 งวด (ใช้ถ่ายภาพบันทึก PO จริง)
  await insR(rq({ id: 'p1', no: 'REQ-2569-0001', docNo: 'CAPEX-2569-0001', budgetId: 's1', itemId: 's1a', useType: 'prpo', purpose: 'จัดซื้อเครื่องบรรจุอัตโนมัติ รุ่น A1 สำหรับสายการผลิตใหม่',
    lines: [line('s1a', 'เครื่องบรรจุอัตโนมัติ รุ่น A1 พร้อมติดตั้ง', 280000)],
    paymentPlan: { mode: 'installments', installments: [{ pct: 50, note: 'มัดจำเมื่อสั่งซื้อ' }, { pct: 50, note: 'เมื่อส่งมอบและติดตั้งเสร็จ' }] }, paymentTerms: '2 งวด: 50% / 50%' }));
  // รอจัดซื้อออก PO — จ่ายครั้งเดียว (ใช้ถ่ายภาพกรณียอด PO เกินยอดที่ขอ)
  await insR(rq({ id: 'p2', no: 'REQ-2569-0002', docNo: 'CAPEX-2569-0002', budgetId: 's1', itemId: 's1b', useType: 'prpo', purpose: 'จัดซื้อสายพานลำเลียงสำหรับสายการผลิตใหม่',
    lines: [line('s1b', 'ระบบสายพานลำเลียง ยาว 12 เมตร', 100000)] }));
  // ออก PO แล้ว ปิดยอดแล้ว (ประวัติ)
  await insR(rq({ id: 'p3', no: 'REQ-2569-0003', docNo: 'CAPEX-2569-0003', budgetId: 's1', itemId: 's1b', useType: 'prpo', purpose: 'จัดซื้ออุปกรณ์ความปลอดภัยสายการผลิต', status: 'closed', poNo: 'PO-2569-0088',
    lines: [line('s1b', 'อุปกรณ์ความปลอดภัยและป้ายเตือน', 50000)],
    cuts: [{ id: 'xp3', kind: 'po', date: now.slice(0, 10), amount: 52000, prNo: 'PR-2569-0101', poNo: 'PO-2569-0088', note: '', by: pur, at: now, attachments: [], asset: 0, expense: 0 }],
    closed: { at: now, by: pur, actual: 52000, returned: 1500, over: 0, note: '' } }));
  // ยังไม่มี PO (ใช้ถ่ายภาพปุ่มปิดยอดที่กดไม่ได้เมื่อยังไม่มี PO)
  await insR(rq({ id: 'p4', no: 'REQ-2569-0005', docNo: 'CAPEX-2569-0005', budgetId: 's1', itemId: 's1a', useType: 'prpo', purpose: 'จัดซื้ออุปกรณ์ตรวจวัดคุณภาพ',
    lines: [line('s1a', 'อุปกรณ์ตรวจวัดคุณภาพ', 20000)] }));
  // บันทึก PO แล้ว รอปิดยอด (แสดงในส่วน "บันทึก PO แล้ว รอปิดยอด" ของหน้างานทั้งหมด)
  await insR(rq({ id: 'p5', no: 'REQ-2569-0006', docNo: 'CAPEX-2569-0006', budgetId: 's1', itemId: 's1a', useType: 'prpo', purpose: 'จัดซื้อชุดเครื่องมือบำรุงรักษา',
    lines: [line('s1a', 'ชุดเครื่องมือบำรุงรักษา', 70000)], poNo: 'PO-2569-0089',
    cuts: [{ id: 'xp5', kind: 'po', date: now.slice(0, 10), amount: 60000, prNo: 'PR-2569-0100', poNo: 'PO-2569-0089', note: '', by: pur, at: now, attachments: [], asset: 0, expense: 0 }] }));
  // ใบเบิกประเภท Advance (จัดซื้อมองไม่เห็นรายละเอียด)
  await insR(rq({ id: 'a1', no: 'REQ-2569-0004', docNo: 'CAPEX-2569-0004', budgetId: 's1', itemId: 's1a', useType: 'advance', purpose: 'ซื้ออุปกรณ์ติดตั้งเครื่องบรรจุ',
    lines: [line('s1a', 'อุปกรณ์ติดตั้ง', 5000, 'ผู้รับเงินตัวอย่าง')], payee: 'ผู้รับเงินตัวอย่าง',
    advance: { date: now.slice(0, 10), amount: 5350, by: ctl, at: now, auto: true } }));

  const b = await chromium.launch();
  const newPage = async () => {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1.5, locale: 'th-TH' });
    await ctx.addInitScript((cfg) => { window.PROCUREMENT_CONFIG = cfg; }, { supabaseUrl: fake.url, supabaseAnonKey: fake.anonKey });
    const p = await ctx.newPage(); p.setDefaultTimeout(6000);
    return { ctx, p };
  };
  const login = async (p, email) => {
    await p.goto(PAGE); await p.waitForTimeout(600);
    await p.fill('[name=email]', email); await p.fill('[name=password]', 'Passw0rd1');
    await p.click('#authForm button[type=submit]');
    await p.waitForSelector('#userBtn', { state: 'visible' }); await p.waitForTimeout(1800);
  };

  /** วงกลมเลขกำกับ + กรอบ ที่ element — marks = [[selector, เลข, ตำแหน่งวงกลม 'tl'|'tr'|'l'|'r'|'b'|'t'], …] */
  const mark = (page, marks) => page.evaluate((ms) => {
    const bad = getComputedStyle(document.documentElement).getPropertyValue('--bad').trim() || '#c0392b';
    document.querySelectorAll('.shot-mark').forEach((n) => n.remove());
    ms.forEach(([sel, n, pos]) => {
      const el = typeof sel === 'string' ? document.querySelector(sel) : null;
      if (!el) throw new Error('ไม่พบ ' + sel);
      const r = el.getBoundingClientRect();
      const x = r.left + scrollX, y = r.top + scrollY;
      const box = document.createElement('div'); box.className = 'shot-mark';
      box.style.cssText = `position:absolute;left:${x - 3}px;top:${y - 3}px;width:${r.width + 6}px;height:${r.height + 6}px;border:3px solid ${bad};border-radius:8px;pointer-events:none;z-index:9998;box-sizing:border-box`;
      document.body.appendChild(box);
      const dot = document.createElement('div'); dot.className = 'shot-mark'; dot.textContent = n;
      const d = 28; let dx = x - d - 8, dy = y + r.height / 2 - d / 2;
      if (pos === 'tl') { dx = x - d / 2; dy = y - d - 4; }
      if (pos === 'tr') { dx = x + r.width - d / 2; dy = y - d - 4; }
      if (pos === 'r') { dx = x + r.width + 8; dy = y + r.height / 2 - d / 2; }
      if (pos === 'b') { dx = x + r.width / 2 - d / 2; dy = y + r.height + 6; }
      if (pos === 't') { dx = x + r.width / 2 - d / 2; dy = y - d - 6; }
      dot.style.cssText = `position:absolute;left:${dx}px;top:${dy}px;width:${d}px;height:${d}px;border-radius:50%;background:${bad};color:#fff;font:700 16px Kanit,Sarabun,sans-serif;display:flex;align-items:center;justify-content:center;pointer-events:none;z-index:9999;box-shadow:0 1px 4px rgba(0,0,0,.3)`;
      document.body.appendChild(dot);
    });
  }, marks);
  let p = null;
  const clear = () => p.evaluate(() => document.querySelectorAll('.shot-mark').forEach((n) => n.remove()));
  const shot = async (name, clipSel) => {
    const file = path.join(OUT, name + '.png');
    if (clipSel) {
      const r = await p.evaluate((s) => { const e = document.querySelector(s).getBoundingClientRect(); return { x: e.left + scrollX, y: e.top + scrollY, width: e.width, height: e.height }; }, clipSel);
      await p.screenshot({ path: file, clip: { x: Math.max(0, r.x - 40), y: Math.max(0, r.y - 40), width: Math.min(1280, r.width + 80), height: r.height + 80 }, fullPage: true });
    } else await p.screenshot({ path: file });
    console.log('ok', name, fs.statSync(file).size);
  };
  const go = async (h) => { await p.evaluate((x) => { location.hash = x; }, h); await p.waitForTimeout(1000); };
  const tag = (id, fn) => p.evaluate(([i, f]) => { const e = (new Function('return (' + f + ')'))()(); if (!e) throw new Error('ไม่พบ ' + i); e.id = i; }, [id, fn.toString()]);
  const byText = (sel, txt) => `() => [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.textContent.trim().indexOf(${JSON.stringify(txt)}) === 0 && e.offsetParent)`;
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

  // ================= หมวดจัดซื้อ (100-…) — ล็อกอินเป็นจัดซื้อ =================
  let c = await newPage(); p = c.p;
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await login(p, 'piti@example.com');
  /** ใส่ id ให้ช่องกรอก (label + input) ของ input ที่ระบุ เพื่อกรอบแดงครอบทั้งช่อง */
  const tagField = (id, sel) => p.evaluate(([i, s]) => { document.querySelector(s).closest('.field').id = i; }, [id, sel]);

  // 100 หน้าแรก = หน้างบประมาณแบบสรุป: เมนูซ้าย · ปุ่มสรุปการใช้งบ
  await go('#/budgets');
  await tag('shotNavBudgets', byText('#nav a', 'งบประมาณ')); await tag('shotNavTasks', byText('#nav a', 'งานทั้งหมด')); await tag('shotNavReq', byText('#nav a', 'รายการเบิกใช้งบ'));
  await tag('shotSumBtn', byText('a.btn', 'สรุปการใช้งบ'));
  await mark(p, [['#shotNavBudgets', 1, 'r'], ['#shotNavTasks', 2, 'r'], ['#shotNavReq', 3, 'r'], ['#shotSumBtn', 4, 'l'], ['#userBtn', 5, 'l']]);
  await shot('100-pur-menu'); await clear();

  // 101 หน้างบแบบสรุป: เห็นแค่วงเงิน ใช้ไป จองไว้ คงเหลือ ของแต่ละรายการ
  await go('#/budget/s1');
  await p.evaluate(() => { const t = [...document.querySelectorAll('h2')].find((h) => /รายการย่อย/.test(h.textContent)); t.nextElementSibling.id = 'shotItems'; });
  await mark(p, [['#shotItems', 1, 'l']]);
  await shot('101-pur-budget-brief'); await clear();

  // 102 งานทั้งหมด → แท็บ รอออก PO / ปิดยอด (2 ส่วน: ยังไม่มี PO · บันทึก PO แล้วรอปิดยอด)
  await go('#/tasks?tab=po');
  await tag('shotTabPo', byText('.task-tabs a', 'รอออก PO')); await tag('shotPoLink', () => document.querySelector('main table tbody tr td a'));
  await tag('shotPoLink2', () => document.querySelectorAll('main table')[1].querySelector('tbody tr td a'));
  await p.evaluate(() => { const hs = [...document.querySelectorAll('main h2')]; hs[0].id = 'shotPoSec1'; hs[1].id = 'shotPoSec2'; });
  await mark(p, [['#shotTabPo', 1, 'r'], ['#shotPoSec1', 2, 'l'], ['#shotPoLink', 3, 'l'], ['#shotPoSec2', 4, 'l'], ['#shotPoLink2', 5, 'l']]);
  await shot('102-pur-tasks'); await clear();

  // 103 หน้าใบเบิกที่รอ PO: ประเภท / PO No. / เงื่อนไขการจ่าย
  await go('#/request/p1');
  await tag('shotFactPo', () => [...document.querySelectorAll('.fact')].find((e) => /^PO No\./.test(e.textContent.trim())));
  await tag('shotFactPlan', () => [...document.querySelectorAll('.fact')].find((e) => /^เงื่อนไขการจ่าย/.test(e.textContent.trim())));
  await tag('shotFactType', () => [...document.querySelectorAll('.fact')].find((e) => /^ประเภท/.test(e.textContent.trim())));
  await mark(p, [['#shotFactType', 1, 'b'], ['#shotFactPo', 2, 'b'], ['#shotFactPlan', 3, 'b']]);
  await shot('103-pur-request-facts'); await clear();

  // ---------- ใบจ่ายครั้งเดียว (p2): บันทึก PO หลายรายการ แล้วปิดยอดแยก ----------
  const wide = (on) => p.setViewportSize({ width: on ? 1680 : 1280, height: on ? 900 : 800 }).then(() => p.waitForTimeout(300)); // ตาราง PO มีหลายคอลัมน์ ถ่ายจอกว้างให้เห็นปุ่มแก้ไข / ลบครบ
  const cutCard = () => p.evaluate(() => { const h = [...document.querySelectorAll('h2')].find((x) => /การตัดงบ/.test(x.textContent)); h.nextElementSibling.id = 'shotCutCard'; });
  p.on('dialog', (d) => d.accept().catch(() => {}));
  // 104 ฟอร์มบันทึก PR / PO ขั้นที่ 1 (กรอกแล้ว ยังไม่กดบันทึก)
  await go('#/request/p2');
  await cutCard();
  await p.fill('#cutForm [name=prNo]', 'PR-2569-0103'); await p.fill('#cutForm [name=poNo]', 'PO-2569-0091');
  await p.fill('#cutForm [name=amount]', '60000');
  await p.setInputFiles('#cutForm [name=files]', { name: 'PO-2569-0091.png', mimeType: 'image/png', buffer: PNG });
  for (const n of ['prNo', 'poNo', 'date', 'amount', 'note', 'files']) await tagField('shotF_' + n, '#cutForm [name=' + n + ']');
  await p.evaluate(() => { document.activeElement && document.activeElement.blur(); });
  await p.waitForTimeout(300);
  await mark(p, [['#shotF_prNo', 1, 'l'], ['#shotF_poNo', 2, 'r'], ['#shotF_date', 3, 'l'], ['#shotF_amount', 4, 'r'], ['#shotF_note', 5, 'l'], ['#shotF_files', 6, 'l'], ['#cutForm button[type=submit]', 7, 'r']]);
  await shot('104-pur-po-form', '#shotCutCard'); await clear();

  // 105 ยอด PO มากกว่ายอดที่ขอ: ต้องใส่หมายเหตุ ปุ่มบันทึกกดไม่ได้จนกว่าจะใส่
  await p.fill('#cutForm [name=amount]', '109000');
  await p.evaluate(() => { document.activeElement && document.activeElement.blur(); });
  await p.waitForTimeout(300);
  await mark(p, [['#shotF_amount', 1, 'r'], ['#shotF_note', 2, 'l'], ['#cutForm button[type=submit]', 3, 'r'], ['#cutForm .guard-hint', 4, 'r']]);
  await shot('105-pur-po-over', '#shotCutCard'); await clear();

  // 108 บันทึก PO ใบแรกจริง → ตัดงบแล้ว แต่ยังไม่ปิดยอด
  await p.fill('#cutForm [name=amount]', '60000');
  await p.click('#cutForm button[type=submit]'); await p.waitForTimeout(2200);
  await tag('shotFlash', () => document.querySelector('main .alert.success'));
  await tag('shotStatus', () => document.querySelector('.detail-head h1 .badge'));
  await tag('shotFactPo', () => [...document.querySelectorAll('.fact')].find((e) => /^PO No\./.test(e.textContent.trim())));
  await mark(p, [['#shotFlash', 1, 'l'], ['#shotStatus', 2, 'r'], ['#shotFactPo', 3, 'b']]);
  await shot('108-pur-po-saved'); await clear();

  // 109 บันทึก PO ใบที่สอง → การ์ดการตัดงบมี PO 2 รายการ ยังไม่ปิดยอด
  await cutCard();
  await p.fill('#cutForm [name=prNo]', 'PR-2569-0103'); await p.fill('#cutForm [name=poNo]', 'PO-2569-0092');
  await p.fill('#cutForm [name=amount]', '45000');
  await p.setInputFiles('#cutForm [name=files]', { name: 'PO-2569-0092.png', mimeType: 'image/png', buffer: PNG }); // ไฟล์ PO บังคับแนบ
  await p.click('#cutForm button[type=submit]'); await p.waitForTimeout(2200);
  await wide(true); await cutCard();
  await tag('shotSummary', () => document.querySelector('#shotCutCard .cut-summary')); await tag('shotStep', () => document.querySelector('#shotCutCard > .cut-step'));
  await tag('shotPoTable', () => document.querySelector('#shotCutCard table')); await tag('shotEditBtn', () => document.querySelector('#shotCutCard [data-cut-edit]'));
  await tag('shotDelBtn', () => document.querySelector('#shotCutCard [data-cut-del]'));
  await mark(p, [['#shotSummary', 1, 'l'], ['#shotStep', 2, 'l'], ['#shotPoTable', 3, 'l'], ['#shotEditBtn', 4, 't'], ['#shotDelBtn', 5, 'r'], ['#cutForm button[type=submit]', 6, 'r']]);
  await shot('109-pur-po-multi', '#shotCutCard'); await clear(); await wide(false);

  // 110 แก้ไข PO ที่บันทึกแล้ว (ก่อนปิดยอด)
  await p.click('#shotCutCard tbody tr:nth-child(2) [data-cut-edit]'); await p.waitForTimeout(500);
  await p.evaluate(() => { document.activeElement && document.activeElement.blur(); });
  await tag('shotEditTitle', () => document.querySelector('#cutForm h3'));
  await tag('shotEditSave', () => document.querySelector('#cutForm button[type=submit]')); await tag('shotEditCancel', () => document.querySelector('[data-cut-edit-cancel]'));
  await mark(p, [['#shotEditTitle', 1, 'l'], ['#shotEditSave', 2, 'tl'], ['#shotEditCancel', 3, 'r']]);
  await shot('110-pur-po-edit', '#cutForm'); await clear();
  await go('#/tasks'); await go('#/request/p2'); // เปลี่ยนหน้าก่อน เพื่อออกจากโหมดแก้ไข

  // 114 ฟอร์มปิดยอด (ขั้นที่ 2) — มี PO แล้ว กดปิดยอดได้
  await cutCard();
  await tag('shotCloseTitle', () => document.querySelector('#closeForm h3')); await tag('shotCloseNote', () => document.querySelector('#closeForm [name=note]').closest('.field'));
  await mark(p, [['#shotCloseTitle', 1, 'l'], ['#shotCloseNote', 2, 'l'], ['#closeForm button[type=submit]', 3, 'r']]);
  await shot('114-pur-close-form', '#closeForm'); await clear();

  // 106 กดปิดยอด → ปิดยอดแล้ว คืนส่วนต่างเข้างบ
  await p.click('#closeForm button[type=submit]'); await p.waitForTimeout(2200);
  await tag('shotFlash', () => document.querySelector('main .alert.success'));
  await tag('shotStatus', () => document.querySelector('.detail-head h1 .badge'));
  await tag('shotFactPo', () => [...document.querySelectorAll('.fact')].find((e) => /^PO No\./.test(e.textContent.trim())));
  await mark(p, [['#shotFlash', 1, 'l'], ['#shotStatus', 2, 'r'], ['#shotFactPo', 3, 'b']]);
  await shot('106-pur-po-done'); await clear();
  // 107 การ์ดการตัดงบหลังปิดยอด
  await wide(true); await cutCard();
  await tag('shotCutTable', () => document.querySelector('#shotCutCard table'));
  await tag('shotClosed', () => document.querySelector('#shotCutCard .alert.ok'));
  await mark(p, [['#shotCutTable', 1, 'l'], ['#shotClosed', 2, 'l']]);
  await shot('107-pur-po-cut', '#shotCutCard'); await clear(); await wide(false);

  // 115 ใบที่ยังไม่มี PO: ปุ่มปิดยอดกดไม่ได้
  await go('#/request/p4');
  await tag('shotNeed', () => document.querySelector('#closeForm .cut-step'));
  await p.evaluate(() => { document.activeElement && document.activeElement.blur(); });
  await mark(p, [['#shotNeed', 1, 'l'], ['#closeForm button[type=submit]', 2, 'r'], ['#closeForm .guard-hint', 3, 'r']]);
  await shot('115-pur-close-locked', '#closeForm'); await clear();

  // ---------- ใบแบ่งจ่าย 2 งวด (p1): ต้องเลือกงวด และลง PO ครบทุกงวดก่อนปิดยอด ----------
  await go('#/request/p1'); await cutCard();
  await tagField('shotF_inst', '#cutForm [name=inst]');
  await tag('shotInstTable', () => document.querySelector('#instStatus'));
  await mark(p, [['#shotInstTable', 1, 'l'], ['#shotF_inst', 2, 'l']]);
  await shot('111-pur-inst-table', '#shotCutCard'); await clear();

  // 112 เลือกงวด → ยอด PO ตั้งต้นเป็นยอดตามแผน
  await p.fill('#cutForm [name=prNo]', 'PR-2569-0102'); await p.fill('#cutForm [name=poNo]', 'PO-2569-0090');
  await p.selectOption('#cutForm [name=inst]', '1');
  await p.setInputFiles('#cutForm [name=files]', { name: 'PO-2569-0090.png', mimeType: 'image/png', buffer: PNG }); // ไฟล์ PO บังคับแนบ
  await tagField('shotF_amount', '#cutForm [name=amount]');
  await p.evaluate(() => { document.activeElement && document.activeElement.blur(); });
  await p.waitForTimeout(300);
  await mark(p, [['#shotF_inst', 1, 'l'], ['#shotF_amount', 2, 'r'], ['#cutForm button[type=submit]', 3, 'r']]);
  await shot('112-pur-inst-form', '#cutForm'); await clear();
  await p.fill('#cutForm [name=amount]', '150000'); // PO จริงต่างจากแผนเล็กน้อย
  await p.click('#cutForm button[type=submit]'); await p.waitForTimeout(2200);

  // 113 ลงแล้ว 1 งวด: ตารางสถานะรายงวด + ปิดยอดยังไม่ได้
  await wide(true); await cutCard();
  await tag('shotInstRow1', () => document.querySelector('#instStatus tbody tr:nth-child(1)')); await tag('shotInstRow2', () => document.querySelector('#instStatus tbody tr:nth-child(2)'));
  await tag('shotNeed', () => document.querySelector('#closeForm .cut-step'));
  await mark(p, [['#shotInstRow1', 1, 'l'], ['#shotInstRow2', 2, 'l'], ['#shotNeed', 3, 'l'], ['#closeForm button[type=submit]', 4, 'r']]);
  await shot('113-pur-inst-partial', '#shotCutCard'); await clear(); await wide(false);

  // ลง PO งวดที่ 2 แล้วปิดยอด
  await p.fill('#cutForm [name=prNo]', 'PR-2569-0102'); await p.fill('#cutForm [name=poNo]', 'PO-2569-0093');
  await p.selectOption('#cutForm [name=inst]', '2'); await p.fill('#cutForm [name=amount]', '145000');
  await p.setInputFiles('#cutForm [name=files]', { name: 'PO-2569-0093.png', mimeType: 'image/png', buffer: PNG });
  await p.click('#cutForm button[type=submit]'); await p.waitForTimeout(2200);
  await p.click('#closeForm button[type=submit]'); await p.waitForTimeout(2200);
  // 116 ปิดยอดใบแบ่งงวดแล้ว (เปิดหน้าใหม่ก่อน ให้แถบแจ้งผลหายไป ตำแหน่งกรอบจะได้ไม่เลื่อน)
  await go('#/tasks'); await go('#/request/p1');
  await wide(true); await cutCard();
  await tag('shotInstTable', () => document.querySelector('#instStatus')); await tag('shotClosed', () => document.querySelector('#shotCutCard .alert.ok'));
  await mark(p, [['#shotInstTable', 1, 'l'], ['#shotClosed', 2, 'l']]);
  await shot('116-pur-inst-closed', '#shotCutCard'); await clear(); await wide(false);

  // ตรวจเพิ่ม (ไม่ถ่ายภาพ): จัดซื้อเห็นรายการเบิกอะไรบ้าง
  console.log('PUR NAV:', (await p.$$eval('#nav a', (a) => a.map((x) => x.textContent.trim()))).join(' | '));
  await go('#/requests');
  console.log('PUR requests rows:', JSON.stringify(await p.$$eval('main table tbody tr', (a) => a.map((r) => r.textContent.replace(/\s+/g, ' ').trim().slice(0, 60)))));
  await go('#/request/a1'); await p.waitForTimeout(400);
  console.log('PUR a1:', (await p.textContent('main')).replace(/\s+/g, ' ').slice(0, 120));
  await go('#/budget-summary'); await p.waitForTimeout(800);
  console.log('PUR budget-summary:', (await p.textContent('main')).replace(/\s+/g, ' ').slice(0, 160));
  await c.ctx.close();

  // ================= หมวดบัญชี (120-…) — ล็อกอินเป็นบัญชี =================
  c = await newPage(); p = c.p; p.on('pageerror', (e) => errs.push(e.message));
  await login(p, 'nida@example.com');

  // 120 หน้าแรกของบัญชี: เมนูซ้าย
  await go('#/budgets');
  await tag('shotNavBudgets', byText('#nav a', 'งบประมาณ')); await tag('shotNavTasks', byText('#nav a', 'งานทั้งหมด')); await tag('shotNavGl', byText('#nav a', 'จัดการ GL'));
  await tag('shotNavExport', byText('#nav a', 'ส่งออกข้อมูล')); await tag('shotNavReport', byText('#nav a', 'รายงาน'));
  await mark(p, [['#shotNavBudgets', 1, 'r'], ['#shotNavTasks', 2, 'r'], ['#shotNavGl', 3, 'r'], ['#shotNavExport', 4, 'r'], ['#shotNavReport', 5, 'r']]);
  await shot('120-acc-menu'); await clear();
  console.log('ACC NAV:', (await p.$$eval('#nav a', (a) => a.map((x) => x.textContent.trim()))).join(' | '));
  console.log('ACC budget rows:', JSON.stringify(await p.$$eval('#budgetBody tr', (a) => a.map((r) => r.textContent.replace(/\s+/g, ' ').trim().slice(0, 60)))));

  // 121 งานทั้งหมด → แท็บ OPEX รอใส่ GL
  await go('#/tasks');
  await tag('shotTabGl', byText('.task-tabs a', 'OPEX รอใส่ GL')); await tag('shotGlBtnTask', byText('main a.btn', 'ใส่ GL Code'));
  await mark(p, [['#shotTabGl', 1, 'r'], ['#shotGlBtnTask', 2, 'l']]);
  await shot('121-acc-tasks'); await clear();

  // 122 จัดการ GL: ยังไม่ครบ / ครบแล้ว
  await go('#/gl');
  await p.evaluate(() => { const hs = [...document.querySelectorAll('main h2')]; hs[0].id = 'shotGlTodoHead'; hs[1].id = 'shotGlDoneHead'; });
  await tag('shotGlBtn', byText('main a.btn', 'ใส่ GL Code'));
  await mark(p, [['#shotGlTodoHead', 1, 'l'], ['#shotGlBtn', 2, 'l'], ['#shotGlDoneHead', 3, 'l']]);
  await shot('122-acc-gl-queue'); await clear();

  // 123 หน้างบ OPEX: กล่องเตือน GL + ปุ่มที่หัวหน้า
  await go('#/budget/s4');
  await tag('shotGlHeadBtn', byText('.head-actions a.btn', 'ใส่ GL Code')); await tag('shotGlAlertBtn', byText('.alert a.btn', 'ใส่ GL Code'));
  await mark(p, [['#shotGlHeadBtn', 1, 'b'], ['#shotGlAlertBtn', 2, 'b']]);
  await shot('123-acc-budget-gl'); await clear();

  // 124 ฟอร์มใส่ GL Code (กรอกแล้ว ยังไม่บันทึก) — Item ย่อยเว้นว่างใช้ GL แม่
  await go('#/budget/s4/gl');
  const glRows = await p.$$('#glForm tbody tr');
  await (await glRows[3].$('[name=gl]')).fill('5301-0020'); await (await glRows[3].$('[name=glName]')).fill('ค่าฝึกอบรม');
  await p.evaluate(() => { document.activeElement && document.activeElement.blur(); });
  await p.waitForTimeout(300);
  await mark(p, [['#glForm tbody tr:nth-child(4) [name=gl]', 1, 'l'], ['#glForm tbody tr:nth-child(4) [name=glName]', 2, 'r'], ['#glForm tbody tr:nth-child(2) [name=gl]', 3, 'l'], ['#glForm button[type=submit]', 4, 't']]);
  await shot('124-acc-gl-form'); await clear();
  console.log('GL placeholders:', JSON.stringify(await p.$$eval('#glForm tbody tr', (a) => a.map((r) => r.querySelector('[name=gl]').value + '|' + r.querySelector('[name=gl]').placeholder))));

  // 125 งบที่ยังไม่เปิดใช้งบ: ใส่ GL ไม่ได้
  await go('#/budget/s6/gl');
  await p.waitForTimeout(400);
  await mark(p, [['main .alert.error', 1, 'l']]);
  await shot('125-acc-gl-blocked'); await clear();

  // 126 ส่งออกข้อมูล (Excel)
  await go('#/export');
  await p.evaluate(() => { const f = document.querySelector('#exportForm'); f.querySelector('.form-grid').closest('section').id = 'shotExpFilters'; f.querySelector('.export-list').closest('section').id = 'shotExpSheets'; });
  await mark(p, [['#shotExpFilters', 1, 'l'], ['#shotExpSheets', 2, 'l'], ['#exportForm button[type=submit]', 3, 'r']]);
  const full = await p.evaluate(() => document.documentElement.scrollHeight);
  await p.setViewportSize({ width: 1280, height: Math.min(full, 1500) });
  await p.waitForTimeout(300);
  await p.screenshot({ path: path.join(OUT, '126-acc-export.png') }); console.log('ok 126-acc-export');
  await p.setViewportSize({ width: 1280, height: 800 }); await clear();

  // 127 รายงาน (ดูอย่างเดียว) + ปุ่มส่งออกรายงาน
  await go('#/dashboard');
  await tag('shotRepExport', byText('.head-actions a.btn', 'ส่งออกรายงาน')); await tag('shotRepNav', byText('#nav a', 'รายงาน'));
  await p.evaluate(() => { document.querySelector('.rp-filters').id = 'shotRepFilters'; });
  await mark(p, [['#shotRepNav', 1, 'r'], ['#shotRepFilters', 2, 'l'], ['#shotRepExport', 3, 'b']]);
  await shot('127-acc-report'); await clear();

  // ตรวจเพิ่ม (ไม่ถ่ายภาพ): บัญชีเห็นรายการเบิกใช้งบไหม · หน้างบ CAPEX
  await go('#/requests');
  console.log('ACC requests:', (await p.textContent('main')).replace(/\s+/g, ' ').slice(0, 160));
  await go('#/budget/s1');
  console.log('ACC s1 buttons:', JSON.stringify(await p.$$eval('.head-actions a, .head-actions button', (a) => a.map((x) => x.textContent.trim()))));
  await go('#/budget/s2');
  console.log('ACC s2 (draft):', (await p.textContent('main')).replace(/\s+/g, ' ').slice(0, 100));

  console.log('JS errors:', errs.join(' ; ') || 'none');
  await b.close(); await fake.close();
})().catch((e) => { console.error(e); process.exit(1); });
