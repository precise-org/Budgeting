/*
 * สร้างภาพประกอบคู่มือหมวด "ผู้คุมงบ" (img/manual/70-ctl-… ถึง 99-ctl-…) จากระบบจริงด้วย "ข้อมูลสมมติของฐานทดสอบในเครื่อง" เท่านั้น
 * (ห้ามใช้ข้อมูลบริษัทจริง — ไฟล์ภาพขึ้นเว็บสาธารณะ) · ใส่เลขกำกับจุดที่ต้องกด (วงกลมสีแดง = token --bad)
 *   PGDATABASE=spctl node manual_shots_controller.js   (ฐานข้อมูลต้องรัน shim.sql + schema_v2_all.sql แล้ว)
 * ล็อกอินเป็นผู้คุมงบตัวอย่าง malee@example.com — สคริปต์นี้ "ไม่กดยืนยัน" รายการใดๆ (ไม่แก้ข้อมูล) นอกจากเปิดหน้า / กรอกฟอร์มเพื่อถ่ายภาพ
 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const { chromium } = require('playwright');
const { startFake } = require('./fake-supabase');
const PAGE = 'file://' + path.resolve(__dirname, '../../index.html');
const OUT = path.resolve(__dirname, '../../img/manual');
fs.mkdirSync(OUT, { recursive: true });
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ctlshots-'));

(async () => {
  const fake = await startFake({ database: process.env.PGDATABASE || 'spctl' });
  const sql = (q, p) => fake.admin('sql', { sql: q, params: p });
  await sql('truncate public.v2_master, public.v2_master_history, public.v2_docs, public.v2_log, public.v2_counters');
  await sql('delete from public.v2_profiles'); await sql('delete from auth.users');
  await sql(`insert into public.v2_master (key, items) values ('companies', '[{"code":"ABC","name":"บริษัท ตัวอย่าง จำกัด"}]'), ('departments', '[{"code":"ฝ่ายผลิต","name":"ฝ่ายผลิต","company":"ABC"},{"code":"ฝ่ายไอที","name":"ฝ่ายไอที","company":"ABC"},{"code":"ฝ่ายการเงิน","name":"ฝ่ายการเงิน","company":"ABC"}]')`);
  const mk = async (email, name, role, title, dept) => {
    const u = await fake.admin('user', { email, password: 'Passw0rd1' });
    await sql("insert into public.v2_profiles (id, email, name, role, title, company, companies, department, departments, password_set_at) values ($1,$2,$3,$4,$5,'ABC','{ABC}',$6,$7,now())", [u.id, email, name, role, title, dept, [dept]]);
    return u.id;
  };
  const biz = await mk('somchai@example.com', 'สมชาย ตัวอย่าง', 'business', 'ผู้จัดการฝ่ายผลิต', 'ฝ่ายผลิต');
  const biz2 = await mk('arun@example.com', 'อรุณ ตัวอย่าง', 'business', 'ผู้จัดการฝ่ายไอที', 'ฝ่ายไอที');
  const ctl = await mk('malee@example.com', 'มาลี ผู้คุมงบ', 'controller', 'ผู้คุมงบ', 'ฝ่ายการเงิน');

  const now = new Date().toISOString();
  const FY = new Date().getFullYear();
  const ymAdd = (n) => { const d = new Date(); d.setMonth(d.getMonth() + n); return d.toISOString().slice(0, 7); };
  const file = (id, name, by) => ({ id, name, size: 184320, type: 'application/pdf', data: 'data:application/pdf;base64,JVBERi0xLjQK', by, at: now });
  const item = (id, code, name, amount, extra) => Object.assign({ id, code, name, qty: '1', unit: 'งาน', amount, vat: 0 }, extra || {});
  const total = (items) => items.reduce((s, i) => s + i.amount, 0);
  const bud = (id, code, name, state, items, extra) => Object.assign({
    id, type: 'CAPEX', code, name, company: 'ABC', fiscalYear: FY, department: 'ฝ่ายผลิต', ownerId: biz, structure: 'items', state, items,
    createdBy: ctl, createdAt: now, submittedAt: now, setup: true, attachments: [], meeting: {},
    revisions: state === 'active' || state === 'closed' ? [{ no: 0, at: now, by: ctl, note: '', total: total(items), items: [] }] : [],
    activatedAt: state === 'active' || state === 'closed' ? now : undefined, activatedBy: state === 'active' || state === 'closed' ? ctl : undefined,
    history: state === 'active' || state === 'closed' ? [{ at: now, by: ctl, action: 'ยืนยันเปิดใช้งบ', note: 'ผู้คุมงบตรวจเอกสารแล้ว' }] : [{ at: now, by: ctl, action: 'ลงงบประมาณ', note: 'ผู้คุมงบลงงบให้ Business' }]
  }, extra || {});
  const insBud = (d) => sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('budget',$1,$2,$3::text,'','',$4,$5::jsonb,1,false,$3::uuid)", [d.id, d.company, d.ownerId, d.department, JSON.stringify(d)]);
  const insReq = (d, owner) => sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('request',$1,'ABC',$2::text,$2::text,$3,$4,$5::jsonb,1,false,$2::uuid)", [d.id, owner, d.budgetId, d.dept || 'ฝ่ายผลิต', JSON.stringify(d)]);
  const insChg = (d, owner) => sql("insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted,updated_by) values ('change',$1,'ABC',$2::text,'',$3,'ฝ่ายผลิต',$4::jsonb,1,false,$2::uuid)", [d.id, owner, d.budgetId, JSON.stringify(d)]);

  // ---- งบที่เปิดใช้แล้ว
  const c1Items = [item('c1a', '1', 'เครื่องบรรจุอัตโนมัติ', 800000), item('c1b', '2', 'ระบบสายพานลำเลียง', 200000)];
  await insBud(bud('c1', 'CPX-2569-001', 'เครื่องจักรสายการผลิตใหม่', 'active', c1Items, { setup: false, meeting: { no: 'มติที่ 5/2569', date: now.slice(0, 10), note: '', by: '' }, cashflow: { [ymAdd(0)]: 400000, [ymAdd(1)]: 600000 } }));
  const c2Items = [item('c2a', '1', 'ค่าเช่าซอฟต์แวร์', 120000, { qty: '12', unit: 'เดือน' }), item('c2b', '2', 'ค่าอบรม', 40000, { qty: '2', unit: 'หลักสูตร' })];
  await insBud(bud('c2', 'OPX-2569-001', 'ค่าบริการซอฟต์แวร์', 'active', c2Items, { type: 'CBS', ownerId: biz2, department: 'ฝ่ายไอที' }));
  await insBud(bud('c3', 'CPX-2569-005', 'ปรับปรุงระบบไฟฟ้าโรงงาน', 'active', [item('c3a', '1', 'ตู้ควบคุมไฟฟ้าหลัก', 300000)], { setup: false }));
  await insBud(bud('c4', 'CPX-2569-008', 'ปรับปรุงสายการบรรจุ', 'active', [item('c4a', '1', 'ชุดป้อนวัสดุ', 200000), item('c4b', '2', 'ชุดควบคุมและซอฟต์แวร์', 300000)], { setup: false }));
  await insBud(bud('c5', 'CPX-2569-009', 'ติดตั้งระบบเครื่องปรับอากาศโรงงาน', 'active', [item('c5a', '1', 'เครื่องปรับอากาศและติดตั้ง', 300000)], { setup: false }));
  const clItems = [item('cla', '1', 'กล้องวงจรปิด 16 ตัว', 300000)];
  await insBud(bud('cl1', 'CPX-' + (FY - 1) + '-007', 'ติดตั้งระบบกล้องวงจรปิด', 'closed', clItems, { fiscalYear: FY - 1, closedAt: now, closedBy: ctl, closeNote: 'จบโครงการแล้ว งบที่เหลือไม่ได้ใช้',
    closeAssets: [{ code: 'FA-0001', name: 'กล้องวงจรปิด 16 ตัว', amount: 280000 }, { code: 'FA-0002', name: 'เครื่องบันทึกภาพ', amount: 20000 }], cashflow: { [ymAdd(-6)]: 300000 } }));

  // ---- งบที่ Business ส่งมาให้ตรวจ (CAPEX / OPEX)
  await insBud(bud('rv1', 'CPX-2569-020', 'จัดซื้อรถยกไฟฟ้า', 'review', [item('rv1a', '1', 'รถยกไฟฟ้า 2 ตัน', 500000), item('rv1b', '2', 'แท่นชาร์จ', 80000)],
    { setup: false, meeting: { no: 'มติที่ 10/2569', date: now.slice(0, 10), note: '', by: '' }, attachments: [file('f1', 'มติที่ประชุม-10-2569.pdf', biz)] }));
  await insBud(bud('rv2', 'OPX-2569-021', 'ค่าบำรุงรักษาระบบสายพาน', 'review', [item('rv2a', '1', 'ค่าบำรุงรักษารายปี', 90000)],
    { type: 'CBS', setup: false, ownerId: biz2, department: 'ฝ่ายไอที', apprMemo: { no: 'MEMO-ตัวอย่าง-021', doc: { approvers: ['ผู้บริหารตัวอย่าง'] } },
      meeting: { no: 'MEMO-ตัวอย่าง-021', date: now.slice(0, 10), note: '', by: 'ผู้บริหารตัวอย่าง' }, attachments: [file('f2', 'Memo-ขออนุมัติงบ-ที่เซ็นแล้ว.pdf', biz2)] }));
  // ---- งบที่ผู้คุมงบลงไว้ แล้ว Business ส่งขอเปิดใช้งบ (รอผู้คุมงบตรวจ Memo / ยืนยัน Item)
  const op1Items = [item('op1a', '1', 'ชั้นวางและระบบทำความเย็น', 150000), item('op1b', '2', 'งานไฟฟ้าและติดตั้ง', 50000)];
  await insBud(bud('op1', 'CPX-2569-030', 'ปรับปรุงห้องเก็บวัตถุดิบ', 'open_review', op1Items, { setup: true, state: 'open_review',
    openMemo: { no: 'M-ตัวอย่าง-030', files: [file('f3', 'Memo-ขอดำเนินการใช้งบ-ที่เซ็นแล้ว.pdf', biz)], signers: 'ผู้บริหารตัวอย่าง', submittedAt: now, createdAt: now }, cashflow: { [ymAdd(1)]: 120000, [ymAdd(2)]: 80000 } }));
  await insBud(bud('op2', 'OPX-2569-031', 'ค่าใช้จ่ายดำเนินงานโครงการปรับปรุงคลัง', 'open_review',
    [item('op2a', '1', 'ค่าแรงและค่าบริการ', 180000, { glCode: '', glName: '' }), item('op2b', '2', 'ค่าวัสดุสิ้นเปลือง', 60000, { glCode: '', glName: '' })],
    { type: 'CBS', setup: true, ownerId: biz2, department: 'ฝ่ายไอที', breakdown: { by: biz2, at: now } }));
  // ---- งบที่ผู้คุมงบลงไว้ ยังรอ Business ขอดำเนินการใช้งบ (แก้ไข / ยกเลิกได้)
  await insBud(bud('p1', 'CPX-2569-040', 'ติดตั้งระบบโซลาร์เซลล์', 'pending_open', [item('p1a', '1', 'แผงโซลาร์และอินเวอร์เตอร์', 1200000)], { fiscalYear: FY + 1 }));
  await insBud(bud('p2', 'OPX-2569-041', 'ค่าบริการดูแลระบบประจำปี', 'pending_open', [item('p2a', '1', 'ค่าบริการรายเดือน', 240000)], { type: 'CBS', fiscalYear: FY + 1, ownerId: biz2, department: 'ฝ่ายไอที' }));

  // ---- ใบเบิกใช้งบ
  const reqBase = (id, no, budgetId, type, itemId, useType, amount, purpose, payee, extra) => Object.assign({
    id, no, docNo: '', budgetId, type, itemId, useType, requesterId: biz, createdAt: now, status: 'pending', cutRule: 2, purpose, payee,
    lines: [{ itemId, description: purpose, amountBeforeVat: amount, vat: 0, amount, supplier: payee }], amountBeforeVat: amount, vat: 0, amount,
    paymentPlan: { mode: 'single', installments: [] }, paymentTerms: 'จ่ายครั้งเดียว', payments: [], cuts: [], attachments: [], history: [], events: [],
    steps: [{ key: 'ctl', label: 'ผู้คุมงบตรวจสอบ', role: 'controller', status: 'waiting' }]
  }, extra || {});
  await insReq(reqBase('q1', 'REQ-001', 'c1', 'CAPEX', 'c1a', 'prpo', 120000, 'จัดซื้อหัวบรรจุและชุดควบคุมเครื่องบรรจุอัตโนมัติ', 'บริษัท ซัพพลายเออร์ตัวอย่าง จำกัด'), biz);
  await insReq(reqBase('q2', 'REQ-002', 'c1', 'CAPEX', 'c1b', 'reimburse', 15000, 'ค่าติดตั้งสายพานที่พนักงานสำรองจ่าย', 'สมชาย ตัวอย่าง'), biz);
  await insReq(reqBase('q3', 'REQ-003', 'c4', 'CAPEX', 'c4a', 'direct', 250000, 'ค่าชุดป้อนวัสดุส่วนที่ 2', 'บริษัท ออโตเมชันตัวอย่าง จำกัด'), biz);
  await insReq(reqBase('q4', 'REQ-004', 'c3', 'CAPEX', 'c3a', 'prpo', 350000, 'ตู้ควบคุมไฟฟ้าหลักพร้อมติดตั้ง', 'บริษัท ไฟฟ้าตัวอย่าง จำกัด'), biz);
  await insReq(reqBase('q5', 'REQ-005', 'c2', 'CBS', 'c2b', 'advance', 20000, 'ค่าอบรมหลักสูตรความปลอดภัยทางไซเบอร์', 'อรุณ ตัวอย่าง', { requesterId: biz2, dept: 'ฝ่ายไอที' }), biz2);
  // เงินทดรองที่ผู้คุมงบอนุมัติ (จ่ายเงินทดรองแล้ว) และ Business ส่งหลักฐานเคลียร์แล้ว รอผู้คุมงบตรวจ
  const advDone = (id, no, docNo, amount, clearAmt, ref) => reqBase(id, no, 'c1', 'CAPEX', 'c1a', 'advance', amount, 'ซื้ออุปกรณ์ติดตั้งเครื่องบรรจุ', 'ผู้รับเงินตัวอย่าง', {
    docNo, status: 'approved', approvedAt: now, advance: { date: now.slice(0, 10), amount, by: ctl, at: now, auto: true },
    clearing: { date: now.slice(0, 10), amount: clearAmt, ref, note: '', attachments: [file('fc-' + id, 'ใบเสร็จ-' + ref + '.pdf', biz)], by: biz, at: now, status: 'pending' },
    steps: [{ key: 'ctl', label: 'ผู้คุมงบตรวจสอบ', role: 'controller', status: 'approved', by: ctl, at: now, comment: '' }] });
  await insReq(advDone('a1', 'REQ-006', 'CAPEX-' + FY + '-006', 5000, 4800, 'INV-0001'), biz);
  await insReq(advDone('a2', 'REQ-007', 'CAPEX-' + FY + '-007', 12000, 12000, 'INV-0002'), biz);
  // ใบที่ตัดงบแล้ว (จ่ายตรง ผู้คุมงบอนุมัติ = ตัดงบและปิดยอดทันที)
  await insReq(reqBase('d1', 'REQ-008', 'c1', 'CAPEX', 'c1a', 'direct', 30000, 'ค่าแรงติดตั้งโครงเครื่องบรรจุ', 'ผู้รับเงินตัวอย่าง', {
    docNo: 'CAPEX-' + FY + '-008', status: 'closed', approvedAt: now,
    cuts: [{ id: 'x1', kind: 'payment', date: now.slice(0, 10), amount: 30000, note: 'ตัดงบอัตโนมัติเมื่อผู้คุมงบตรวจผ่าน', by: ctl, at: now, attachments: [], asset: 0, expense: 0, ref: '', auto: true }],
    closed: { at: now, by: ctl, actual: 30000, returned: 0, over: 0, note: 'ตัดงบและปิดยอดอัตโนมัติเมื่อผู้คุมงบตรวจผ่าน' },
    steps: [{ key: 'ctl', label: 'ผู้คุมงบตรวจสอบ', role: 'controller', status: 'approved', by: ctl, at: now, comment: '' }] }), biz);

  // ---- คำขอเพิ่มงบที่ Business ส่งมา
  await insChg({ id: 'g1', no: 'INC-ABC-' + FY + '-001', budgetId: 'c1', state: 'review', reason: 'ราคาเครื่องจักรสูงกว่าที่ประมาณการ จึงขอเพิ่มวงเงินรายการที่ 1',
    lines: [{ itemId: 'c1a', amount: 50000 }], meeting: { no: 'มติที่ 12/2569', date: now.slice(0, 10), note: '', by: '' }, attachments: [file('f4', 'มติที่ประชุม-12-2569.pdf', biz)],
    createdBy: biz, createdAt: now, history: [] }, biz);

  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1.5, acceptDownloads: true });
  await ctx.addInitScript((cfg) => { window.PROCUREMENT_CONFIG = cfg; }, { supabaseUrl: fake.url, supabaseAnonKey: fake.anonKey });
  const p = await ctx.newPage(); p.setDefaultTimeout(6000);
  p.on('dialog', (d) => d.accept().catch(() => {}));
  const errs = []; p.on('pageerror', (e) => { errs.push(e.message); console.log('PAGEERROR', e.message); });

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
      if (pos === 'bl') { dx = x - d / 2; dy = y + r.height + 6; }
      if (pos === 'br') { dx = x + r.width - d / 2; dy = y + r.height + 6; }
      dot.style.cssText = `position:absolute;left:${dx}px;top:${dy}px;width:${d}px;height:${d}px;border-radius:50%;background:${bad};color:#fff;font:700 16px Kanit,Sarabun,sans-serif;display:flex;align-items:center;justify-content:center;pointer-events:none;z-index:9999;box-shadow:0 1px 4px rgba(0,0,0,.3)`;
      document.body.appendChild(dot);
    });
  }, marks);
  const clear = () => p.evaluate(() => document.querySelectorAll('.shot-mark').forEach((n) => n.remove()));
  /** ถ่ายภาพ: clipSel = เลือกเฉพาะส่วน (ขอบ 40px) · pad = ขอบเพิ่ม [บน, ล่าง] */
  const shot = async (name, clipSel, pad) => {
    await p.evaluate(() => window.scrollTo(0, 0));
    const file2 = path.join(OUT, name + '.png');
    if (clipSel) {
      const r = await p.evaluate((s) => { const e = document.querySelector(s); if (!e) throw new Error('ไม่พบ clip ' + s); const q = e.getBoundingClientRect(); return { x: q.left + scrollX, y: q.top + scrollY, width: q.width, height: q.height }; }, clipSel);
      const pt = (pad || [40, 40])[0], pb = (pad || [40, 40])[1];
      const x0 = Math.max(0, r.x - 40);
      await p.screenshot({ path: file2, clip: { x: x0, y: Math.max(0, r.y - pt), width: Math.min(1280 - x0, r.width + 80), height: r.height + pt + pb }, fullPage: true });
    } else await p.screenshot({ path: file2 });
    console.log('ok', name, fs.statSync(file2).size);
    await clear();
  };
  /** ถ่ายช่วงยาว: จากบนของ topSel ถึงล่างของ bottomSel (เต็มความกว้างพื้นที่เนื้อหา ไม่เอาเมนูซ้าย) */
  const shotRange = async (name, topSel, bottomSel, pad) => {
    await p.evaluate(() => window.scrollTo(0, 0));
    const file2 = path.join(OUT, name + '.png');
    const r = await p.evaluate(([t, bo]) => {
      const a = document.querySelector(t), z = document.querySelector(bo), m = document.querySelector('main') || document.body;
      if (!a) throw new Error('ไม่พบ top ' + t); if (!z) throw new Error('ไม่พบ bottom ' + bo);
      const qa = a.getBoundingClientRect(), qz = z.getBoundingClientRect(), qm = m.getBoundingClientRect();
      return { x: qm.left + scrollX, y: qa.top + scrollY, right: Math.min(qm.right + scrollX, 1280), bottom: qz.bottom + scrollY };
    }, [topSel, bottomSel]);
    const pt = (pad || [24, 56])[0], pb = (pad || [24, 56])[1];
    const x0 = Math.max(0, r.x - 20);
    await p.screenshot({ path: file2, clip: { x: x0, y: Math.max(0, r.y - pt), width: r.right + 20 - x0, height: r.bottom - r.y + pt + pb }, fullPage: true });
    console.log('ok', name, fs.statSync(file2).size);
    await clear();
  };
  const go = async (h) => { await p.evaluate((x) => { location.hash = x; }, h); await p.waitForTimeout(900); await p.evaluate(() => window.scrollTo(0, 0)); };
  const goB = async (h) => { await go('#/budgets'); await go(h); };
  const tag = (id, fn) => p.evaluate(([i, f]) => { const e = (new Function('return (' + f + ')'))()(); if (!e) throw new Error('ไม่พบ ' + i); e.id = i; }, [id, fn.toString()]);
  const byText = (sel, txt) => `() => [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.textContent.trim().indexOf(${JSON.stringify(txt)}) === 0 && e.offsetParent)`;
  const step = async (name, fn) => { try { await fn(); } catch (e) { console.log('FAIL', name, '—', e.message.split('\n')[0]); try { await clear(); } catch (e2) { /* ignore */ } } };

  // ================= ล็อกอินเป็นผู้คุมงบ =================
  await p.goto(PAGE); await p.waitForTimeout(700);
  await p.fill('[name=email]', 'malee@example.com'); await p.fill('[name=password]', 'Passw0rd1');
  await p.click('#authForm button[type=submit]');
  await p.waitForSelector('#userBtn', { state: 'visible' }); await p.waitForTimeout(1800);
  await p.addStyleTag({ content: '.detail-side{position:static !important}' }); // การ์ดขวาไม่ลอยตามเลื่อน → ถ่ายภาพช่วงยาวได้ตำแหน่งตรง

  // ================= 0 เริ่มต้น =================
  await step('70', async () => {
    await goB('#/budgets');
    await mark(p, [['#nav a:nth-child(1)', 1, 'r'], ['.head-actions a[href="#/budget/new"]', 2, 't'], ['.head-actions a[href="#/budget/import"]', 3, 't'], ['.head-actions a[href="#/budget-summary"]', 4, 't']]);
    await shot('70-ctl-budgets');
  });
  await step('71', async () => {
    await go('#/budgets');
    await p.evaluate(() => { const t = document.querySelector('.rr-table-scroll'); t.scrollLeft = t.scrollWidth; });
    await tag('shotRv', byText('#budgetBody a.btn', 'ตรวจสอบ')); await tag('shotMemo', byText('#budgetBody a.btn', 'ตรวจ Memo')); await tag('shotItem', byText('#budgetBody a.btn', 'ยืนยัน Item')); await tag('shotAdjRow', byText('#budgetBody a.btn', 'ปรับปรุงงบ'));
    await p.evaluate(() => { const t = document.querySelector('.rr-table-scroll'); t.id = 'shotTbl'; });
    await mark(p, [['#shotRv', 1, 't'], ['#shotMemo', 2, 't'], ['#shotItem', 3, 't'], ['#shotAdjRow', 4, 't']]);
    await shot('71-ctl-budget-rowacts', '#shotTbl', [10, 20]);
  });
  await step('72', async () => {
    await go('#/tasks?tab=budgets');
    await mark(p, [['.task-tabs a:nth-child(1)', 1, 't'], ['.task-tabs a:nth-child(2)', 2, 't'], ['.task-tabs a:nth-child(3)', 3, 't'], ['.task-tabs a:nth-child(4)', 4, 't'], ['.task-tabs a:nth-child(5)', 5, 't']]);
    await shot('72-ctl-tasks-tabs');
  });

  // ================= 1 ลงงบให้ Business =================
  await step('73', async () => {
    await go('#/budget/new');
    await p.fill('#budgetForm [name=code]', 'CPX-' + (FY + 1) + '-001'); await p.fill('#budgetForm [name=name]', 'จัดซื้อเครื่องตัดเลเซอร์');
    await p.selectOption('#budgetForm [name=ownerId]', { index: 1 });
    await p.waitForTimeout(300);
    await p.evaluate(() => { document.querySelector('#budgetForm [name=code]').closest('section, .card').id = 'shotSec1'; document.querySelector('[name=type][value=CAPEX]').closest('label').id = 'shotType'; });
    await mark(p, [['#shotType', 1, 'l'], ['#budgetForm [name=code]', 2, 'tr'], ['#budgetForm [name=name]', 3, 'tr'], ['#budgetForm [name=ownerId]', 4, 'b'], ['#budgetForm [name=meetingNo]', 5, 'b']]);
    await shot('73-ctl-new-info', '#shotSec1', [40, 50]);
  });
  await step('74', async () => {
    await p.evaluate(() => {
      document.querySelector('#itemRows').closest('section, .card').id = 'shotSec2';
      document.querySelector('#budgetForm button[data-action=create]').closest('.form-bar').id = 'shotFoot';
      document.querySelector('#shotSec2 [name=structure][value=items]').closest('label').id = 'shotStrItems';
      document.querySelector('#shotSec2 [name=structure][value=project]').closest('label').id = 'shotStrProj';
    });
    const r0 = (await p.$$('#itemRows tr'))[0];
    await (await r0.$('[name=itCode]')).fill('1'); await (await r0.$('[name=itName]')).fill('เครื่องตัดเลเซอร์ไฟเบอร์'); await (await r0.$('[name=itAmount]')).fill('1500000');
    await p.click('[data-add-row]'); await p.waitForTimeout(200);
    const r1 = (await p.$$('#itemRows tr'))[1];
    await (await r1.$('[name=itCode]')).fill('2'); await (await r1.$('[name=itName]')).fill('งานติดตั้งและทดสอบ'); await (await r1.$('[name=itAmount]')).fill('300000');
    await p.evaluate(() => { document.activeElement && document.activeElement.blur(); });
    await mark(p, [['#shotStrItems', 1, 'b'], ['#shotStrProj', 2, 'b'], ['#itemRows tr:nth-child(1) [name=itAmount]', 3, 'r'], ['[data-add-row]', 4, 'r'], ['#budgetForm a[data-back]', 5, 't'], ['#budgetForm button[data-action=create]', 6, 't']]);
    await shotRange('74-ctl-new-structure', '#shotSec2', '#shotFoot', [20, 20]);
  });
  await step('75', async () => {
    await goB('#/budget/c1');
    await tag('shotInfoBtn', byText('a.btn', 'แก้ไขงบ'));
    await go('#/budget/c1/info');
    await p.selectOption('#budgetInfoForm [name=ownerId]', { index: 2 });
    await p.waitForTimeout(300);
    await p.evaluate(() => { document.querySelector('#budgetInfoForm [name=code]').closest('section').id = 'shotInfoSec'; });
    await mark(p, [['#budgetInfoForm [name=ownerId]', 1, 'b'], ['#budgetInfoForm [name=department]', 2, 'b'], ['#budgetInfoForm [name=name]', 3, 'tr']]);
    await shot('75-ctl-info-edit', '#shotInfoSec', [20, 50]);
  });
  await step('77', async () => {
    await goB('#/budget/p1');
    await tag('shotEdit', byText('a.btn', 'แก้ไขงบ')); await tag('shotCancel', byText('button.btn', 'ยกเลิกงบ')); await tag('shotCopy', byText('a.btn', 'คัดลอกเป็นงบใหม่'));
    await mark(p, [['#shotEdit', 1, 't'], ['#shotCancel', 2, 't'], ['#shotCopy', 3, 't']]);
    await shot('77-ctl-setup-detail');
  });
  await step('76', async () => {
    await go('#/export');
    await p.evaluate(() => { document.querySelector('#budBtn').closest('.bud-pick'); });
    await tag('shotSheets', () => document.querySelector('.export-list'));
    await mark(p, [['#exportForm [name=year]', 1, 't'], ['#exportForm [name=company]', 2, 't'], ['#exportForm [name=type]', 3, 't'], ['#budBtn', 4, 't'], ['.export-opt:nth-child(1)', 5, 'l'], ['#exportForm button[type=submit]', 6, 'r']]);
    await shotRange('76-ctl-export', '.page-head', '#exportForm .actions', [10, 24]);
  });

  // ================= 2 Import =================
  await step('78', async () => {
    await goB('#/budget/import');
    await mark(p, [['#importTemplateGov', 1, 'b'], ['#importFileBtn', 2, 'b']]);
    await shot('78-ctl-import-top');
  });
  await step('79', async () => {
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#importTemplateGov')]);
    const f = path.join(TMP, 'budget-governance-template.xlsx'); await dl.saveAs(f);
    await p.setInputFiles('#importFile', f); await p.waitForTimeout(1200);
    await p.evaluate(() => { document.querySelector('#importGo').parentElement.id = 'shotImpGo'; });
    await mark(p, [['#importPickAll', 1, 'tl'], ['#importGo', 2, 't']]);
    await shotRange('79-ctl-import-preview', '.page-head', '#shotImpGo', [10, 30]);
  });

  // ================= 3 ตรวจงบที่ Business ส่งมา =================
  const verifyShot = async (name, id, marksFn, topSel) => {
    await goB('#/budget/' + id);
    await p.evaluate(() => { document.querySelector('#verifyBudget').closest('.card').id = 'shotVerify'; });
    await mark(p, await marksFn());
    await shotRange(name, topSel || '.stepper, .page-head', '#shotVerify', [10, 24]);
  };
  await step('81', async () => verifyShot('81-ctl-verify-capex', 'rv1', async () => [['#shotVerify [name=comment]', 1, 'tr'], ['#shotVerify [data-verify=active]', 2, 'tl'], ['#shotVerify [data-verify=returned]', 3, 'r']], '.page-head'));
  await step('82', async () => verifyShot('82-ctl-verify-opex', 'rv2', async () => [['#shotVerify [name=comment]', 1, 'tr'], ['#shotVerify [data-verify=active]', 2, 'r'], ['#shotVerify [data-verify=returned]', 3, 'r']], '.page-head'));
  await step('83', async () => verifyShot('83-ctl-verify-memo', 'op1', async () => {
    await tag('shotMemoBtn', byText('a.btn', 'Memo ขอดำเนินการใช้งบ'));
    return [['#shotMemoBtn', 1, 't'], ['#shotVerify [name=comment]', 2, 'tr'], ['#shotVerify [data-verify=active]', 3, 'r'], ['#shotVerify [data-verify=returned]', 4, 'r']];
  }, '.page-head'));
  await step('84', async () => verifyShot('84-ctl-verify-items', 'op2', async () => [['#shotVerify [name=comment]', 1, 'tr'], ['#shotVerify [data-verify=active]', 2, 'r'], ['#shotVerify [data-verify=returned]', 3, 'r']], '.page-head'));

  // ================= 4 ตรวจใบเบิกใช้งบ =================
  await step('85', async () => {
    await go('#/tasks?tab=requests');
    await tag('shotReqLink', () => document.querySelector('main table tbody tr a[href^="#/request/"]'));
    await mark(p, [['.task-tabs a.active', 1, 't'], ['#shotReqLink', 2, 'l']]);
    await shot('85-ctl-tasks-requests');
  });
  const reqShot = async (name, id, marksFn) => {
    await goB('#/request/' + id);
    await p.evaluate(() => { document.querySelector('#decisionForm').closest('.card').id = 'shotDecision'; });
    await mark(p, await marksFn());
    await shotRange(name, '.page-head', '#shotDecision', [10, 24]);
  };
  await step('86', async () => reqShot('86-ctl-request-decision', 'q1', async () => [['#decisionForm [name=comment]', 1, 'tr'], ['#decisionForm [data-decision=approved]', 2, 'r'], ['#decisionForm [data-decision=rejected]', 3, 'r']]));
  await step('87', async () => reqShot('87-ctl-request-over-item', 'q3', async () => {
    await tag('shotOverAlert', () => document.querySelector('#decisionForm .alert.warn, .alert.warn'));
    return [['#shotOverAlert', 1, 'tr'], ['#decisionForm [name=comment]', 2, 'tr'], ['#decisionForm [data-decision=approved]', 3, 'r']];
  }));
  await step('88', async () => reqShot('88-ctl-request-over-project', 'q4', async () => {
    await tag('shotOverProj', () => document.querySelector('#decisionForm .alert.error, .alert.error'));
    await tag('shotMoveIn', byText('#decisionForm a.btn', 'โยกงบเข้าโครงการนี้'));
    return [['#shotOverProj', 1, 'tr'], ['#shotMoveIn', 2, 'r'], ['#decisionForm [data-decision=approved]', 3, 'r']];
  }));

  // ================= 5 ตรวจหลักฐานเคลียร์เงินทดรอง =================
  await step('89', async () => {
    await go('#/tasks?tab=clearreview');
    await tag('shotClearLink', () => document.querySelector('main table tbody tr a[href^="#/request/"]'));
    await mark(p, [['.task-tabs a.active', 1, 't'], ['#shotClearLink', 2, 'l']]);
    await shot('89-ctl-tasks-clear');
  });
  await step('90', async () => {
    await goB('#/request/a1');
    await p.evaluate(() => { const f = document.querySelector('#clearReviewForm'); f.closest('.cut-card').id = 'shotCutCard'; });
    await mark(p, [['#clearReviewForm [name=reason]', 1, 'tr'], ['#clearReviewForm [data-act=approve]', 2, 'tl'], ['#clearReviewForm [data-act=return]', 3, 'tr']]);
    await shot('90-ctl-clear-review', '#shotCutCard', [60, 40]);
  });

  // ================= 6 ปรับปรุงงบ + ยืนยันคำขอเพิ่มงบ =================
  await step('91', async () => {
    await goB('#/budget/c1');
    await tag('shotAdj', byText('a.btn', 'ปรับปรุงงบ')); await tag('shotClose', byText('a.btn', 'ปิดงบ'));
    await mark(p, [['#shotAdj', 1, 't'], ['#shotClose', 2, 't']]);
    await shot('91-ctl-active-buttons');
  });
  await step('92', async () => {
    await goB('#/adjust?budget=c1&tab=move');
    await p.selectOption('[name=from]', { value: 'c1|c1a' });
    await p.selectOption('[name=to]', { value: 'c1|c1b' });
    await p.fill('[name=amount]', '100000'); await p.fill('[name=reason]', 'โยกวงเงินจากเครื่องบรรจุไปสายพานลำเลียง เนื่องจากราคาสายพานสูงกว่าประมาณการ');
    await p.evaluate(() => { document.activeElement && document.activeElement.blur(); });
    await mark(p, [['.adj-tabs a:nth-child(1)', 1, 'b'], ['[name=from]', 2, 'tr'], ['[name=to]', 3, 'tr'], ['[name=amount]', 4, 'l'], ['[name=reason]', 5, 'l'], ['.adj-actions button', 6, 'l']]);
    await shotRange('92-ctl-adjust-move', '.crumb, .page-head', '.adj-actions', [10, 24]);
  });
  await step('93', async () => {
    await go('#/adjust?budget=c1&tab=inc');
    await p.selectOption('[name=target]', { index: 1 });
    await p.fill('[name=amount]', '50000'); await p.fill('[name=reason]', 'ได้รับอนุมัติเพิ่มงบจากผู้บริหาร ตามมติที่ประชุมครั้งที่ 12/2569');
    await p.setInputFiles('#incFileInput', { name: 'มติที่ประชุม-12-2569.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 sample') });
    await p.waitForTimeout(400);
    await p.evaluate(() => { document.activeElement && document.activeElement.blur(); });
    await mark(p, [['.adj-tabs a:nth-child(2)', 1, 'b'], ['[name=target]', 2, 'tr'], ['[name=amount]', 3, 'tr'], ['.attach-box', 4, 'l'], ['.adj-actions button', 5, 'l']]);
    await shotRange('93-ctl-adjust-inc', '.crumb, .page-head', '.adj-actions', [10, 24]);
  });
  await step('94', async () => {
    await go('#/adjust?budget=c1&tab=dec');
    await p.selectOption('[name=target]', { index: 1 });
    await p.fill('[name=amount]', '20000'); await p.fill('[name=reason]', 'ซื้อได้ถูกกว่างบที่ตั้งไว้');
    await p.evaluate(() => { document.activeElement && document.activeElement.blur(); });
    await mark(p, [['.adj-tabs a:nth-child(3)', 1, 'b'], ['[name=target]', 2, 'tr'], ['[name=amount]', 3, 'tr'], ['.adj-actions button', 4, 'l']]);
    await shotRange('94-ctl-adjust-dec', '.crumb, .page-head', '.adj-actions', [10, 24]);
  });
  await step('95', async () => {
    await go('#/tasks?tab=changes');
    await tag('shotChgLink', () => document.querySelector('main table tbody tr a[href^="#/change/"]'));
    await mark(p, [['.task-tabs a.active', 1, 't'], ['#shotChgLink', 2, 'l']]);
    await shot('95-ctl-tasks-changes');
  });
  await step('96', async () => {
    await goB('#/change/g1');
    await p.evaluate(() => { document.querySelector('#verifyChange').closest('.card').id = 'shotVerifyChg'; });
    await mark(p, [['#verifyChange [name=comment]', 1, 'tr'], ['#verifyChange [data-verify=approved]', 2, 'tl'], ['#verifyChange [data-verify=returned]', 3, 'tr']]);
    await shotRange('96-ctl-change-verify', '.page-head', '#shotVerifyChg', [10, 24]);
  });

  // ================= 7 ปิดงบ / เปิดงบอีกครั้ง =================
  await step('97', async () => {
    await goB('#/budget/c5/close');
    await p.fill('[name=closeNote]', 'จบโครงการแล้ว งบที่เหลือไม่ได้ใช้');
    await p.click('#assetAdd'); await p.waitForTimeout(200);
    const row = (await p.$$('#assetBody tr'))[0];
    await (await row.$('[name=asCode]')).fill('FA-0001'); await (await row.$('[name=asName]')).fill('เครื่องปรับอากาศโรงงาน'); await (await row.$('[name=asAmount]')).fill('280000');
    await p.evaluate(() => { document.activeElement && document.activeElement.blur(); });
    await mark(p, [['[name=closeNote]', 1, 'tr'], ['#assetAdd', 2, 't'], ['#assetFileBtn', 3, 't'], ['#assetTemplate', 4, 't'], ['#closeSubmitActions button', 5, 't']]);
    await shotRange('97-ctl-close-form', '.crumb, .page-head', '#closeSubmitActions', [10, 24]);
  });
  await step('98', async () => {
    await goB('#/budget/cl1');
    await tag('shotReopen', () => document.querySelector('#reopenBudget')); await tag('shotEditClose', () => document.querySelector('#editClose'));
    await mark(p, [['#closedNote', 1, 'tl'], ['#shotReopen', 2, 't'], ['#shotEditClose', 3, 't']]);
    await shot('98-ctl-closed');
  });

  // ================= 8 รายงาน =================
  await step('80', async () => {
    await goB('#/budget-summary');
    await tag('shotLed', () => document.querySelector('#bsTable [data-bs-led]'));
    await mark(p, [['#bsFilters [data-bs=year]', 1, 't'], ['#bsFilters [data-bs-pick=cos]', 2, 't'], ['#bsFilters [data-bs=type]', 3, 't'], ['#shotLed', 4, 'l']]);
    await shot('80-ctl-summary');
  });
  await step('99', async () => {
    await goB('#/dashboard');
    await tag('shotExpRep', byText('a.btn', 'ส่งออกรายงาน'));
    await mark(p, [['#shotExpRep', 1, 'b']]);
    await shot('99-ctl-report');
  });

  console.log('errors:', errs.length);
  await b.close(); await fake.close();
})().catch((e) => { console.error(e); process.exit(1); });
