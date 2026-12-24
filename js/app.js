/*
 * ระบบขอเบิกใช้งบประมาณ (ต้นแบบ)
 *
 * งบได้รับอนุมัติมาแล้ว ระบบนี้ใช้ยืนยันว่าใช้ถูกตัวงบ และติดตามยอดคงเหลือ
 *
 * - การเงิน: บันทึกงบที่อนุมัติแล้ว และปรับงบ (เก็บประวัติทุกครั้ง)
 *     CAPEX = รหัสโครงการ (Project No.) → รายการย่อย (Item No.)
 *     OPEX   = Job No. → รายการต้นทุนหลายชั้น (1 → 1.1 → 1.1.1) พร้อม GL Code
 * - ผู้ขอใช้งบ: ดูยอดคงเหลือ แล้วจัดทำเอกสารขอเบิกโดยระบุตัวงบทุกครั้งที่จะใช้
 *     CAPEX: ส่งให้การเงินตรวจสอบ → อนุมัติ (ออกใบเบิกงบประมาณ) / ไม่อนุมัติ (แก้ไขส่งใหม่หรือยกเลิก)
 *     CBS:   ออกเอกสารทันที ไม่ผ่านการเงิน (ใช้เกินงบได้แต่ต้องระบุเหตุผล) และผู้ขอยกเลิกเองได้
 * - บัญชี: บันทึกข้อมูลบัญชีของเอกสารที่ออกแล้ว (CAPEX แยก Asset/Expense, OPEX GL Code/สถานะจ่าย)
 *
 * ข้อมูลเก็บใน localStorage ของเบราว์เซอร์ (ยังไม่มี backend) — ข้อมูลตัวอย่างทั้งหมดเป็นข้อมูลสมมติ
 */
(function () {
  'use strict';

  const DB_KEY = 'procurement.v5';
  const VAT_RATE = 0.07;

  /** โหมดเชื่อม Supabase (ล็อกอินจริง ข้อมูลกลาง) เมื่อใส่ค่าใน js/config.js — ถ้าไม่ใส่จะเป็นโหมดทดลองในเบราว์เซอร์ */
  // ต้นแบบรอบใหม่ (วงจรงบ + เบิกใช้งบ) ยังไม่ได้เชื่อมฐานข้อมูล Supabase จึงใช้โหมดทดลองเสมอ
  // (เวอร์ชันที่เชื่อม Supabase ได้แล้วเก็บไว้ที่ /v1/)
  const REMOTE = false;
  /**
   * บัญชีและล็อกอินจริงบน Supabase (เฟส 1 — supabase/schema_v2.sql + Edge Function v2-admin-users)
   * เปิดเองเมื่อใส่ supabaseAnonKey ใน js/config.js · ข้อมูลงบ/คำขอยังเก็บในเบราว์เซอร์ (เฟส 2 จะย้ายขึ้นฐานข้อมูล)
   */
  const AUTH_REMOTE = !REMOTE && !!(window.RemoteApi && window.RemoteApi.enabled);

  /** บัญชีตัวอย่าง (โหมดทดลอง): อีเมลสมมติทั้งหมด — ผู้ใช้จริงให้ Admin เพิ่มอีเมลเอง ส่วนรหัสผ่านผู้ใช้ตั้งเอง */
  const DEMO_USERS = [
    { id: 'req1', email: 'somchai@demo.test', name: 'สมชาย ใจดี', title: 'วิศวกร', department: 'ฝ่ายวิศวกรรม', company: 'PBI', role: 'business' },
    { id: 'req2', email: 'suda@demo.test', name: 'สุดา รักงาน', title: 'เจ้าหน้าที่โครงการ', department: 'ฝ่ายโครงการ', company: 'PBI', role: 'business' },
    { id: 'fin1', email: 'mali@demo.test', name: 'มาลี เงินดี', title: 'บัญชีการเงิน', department: 'ฝ่ายบัญชีการเงิน', company: 'PBI', companies: ['PBI', 'PCC'], role: 'controller' },
    { id: 'fin2', email: 'wipa@demo.test', name: 'วิภา บัญชี', title: 'บัญชีการเงิน', department: 'ฝ่ายบัญชีการเงิน', company: 'PCC', companies: ['PCC'], role: 'controller' },
    { id: 'pur1', email: 'piti@demo.test', name: 'ปิติ จัดหา', title: 'เจ้าหน้าที่จัดซื้อ', department: 'ฝ่ายจัดซื้อ', company: 'PBI', companies: ['PBI', 'PCC'], role: 'purchasing' },
    { id: 'acc1', email: 'nida@demo.test', name: 'นิดา บัญชี', title: 'เจ้าหน้าที่บัญชี', department: 'ฝ่ายบัญชี', company: 'PBI', companies: ['PBI', 'PCC'], role: 'accountant' },
    { id: 'ast1', email: 'pim@demo.test', name: 'พิมพ์ ธุรการ', title: 'ธุรการ', department: 'ฝ่ายวิศวกรรม', company: 'PBI', companies: ['PBI'], role: 'assistant' },
    { id: 'adm1', email: 'adisorn@demo.test', name: 'อดิศร ดูแลระบบ', title: 'ผู้ดูแลระบบ (IT)', department: 'ฝ่าย IT', company: 'PBI', role: 'admin' }
  ];
  /** เปิดปุ่ม "เข้าด้วยบัญชีตัวอย่าง" ในหน้าล็อกอิน (โหมดทดลองเท่านั้น — ข้ามรหัสผ่านเพื่อทดสอบบทบาทต่างๆ) ปิดเมื่อใช้งานจริง */
  const DEMO_QUICK_LOGIN = false;
  let USERS = AUTH_REMOTE ? [] : DEMO_USERS.map((x) => Object.assign({ active: true, mustSetPassword: true, pwHash: '', pwSalt: '' }, x)); // โหมด Supabase: แทนที่ด้วยรายชื่อผู้ใช้จากฐานข้อมูล
  let remoteMe = null; // โหมด Supabase: ผู้ใช้ที่ล็อกอินอยู่ (null = ยังไม่ได้ล็อกอิน)

  const ROLE_LABEL = {
    business: 'Business (ผู้ขอใช้งบ)',
    controller: 'ผู้คุมงบ',
    accountant: 'บัญชี',
    assistant: 'Admin ผู้ช่วย Business (ธุรการ)',
    purchasing: 'จัดซื้อ',
    admin: 'ผู้ดูแลระบบ (Admin)',
    // ชื่อบทบาทเดิม (ยังอยู่ในประวัติของเอกสารเก่า)
    requester: 'ผู้ขอใช้งบ',
    finance: 'ผู้คุมงบ',
    accounting: 'ผู้คุมงบ'
  };

  /** สิทธิ์ทั้งหมดของระบบ — ต้องตรงกับ _v2_perm_catalog() ใน supabase/schema_v2.sql · hint = คำอธิบายสั้นๆ ว่าสิทธิ์นี้คืออะไร (ไม่ใช่ขั้นตอนการทำงาน) */
  const PERMISSIONS = [
    { key: 'budget.view_all', group: 'การมองเห็น', label: 'ดูงบและเอกสารของทุกคน', hint: 'เห็นงบ วงเงิน ยอดใช้ไป จองไว้ คงเหลือ ของทุกคนในบริษัทที่มีสิทธิ์ (แบบสรุป)' },
    { key: 'budget.view_detail', group: 'การมองเห็น', label: 'ดูรายละเอียดงบ / ใบเบิก / Memo ของทุกคน', hint: 'เห็นรายละเอียดงบ ใบเบิก คำขอเพิ่มงบ Memo และประวัติของทุกคน แบบอ่านอย่างเดียว' },
    { key: 'scope.all_companies', group: 'การมองเห็น', label: 'ดูข้อมูลทุกบริษัท', hint: 'ไม่จำกัดบริษัท ไม่ต้องกำหนดบริษัทที่มีสิทธิ์ให้ผู้ใช้แต่ละคน' },
    { key: 'report.view', group: 'การมองเห็น', label: 'ดูรายงาน', hint: 'หน้ารายงานการใช้งบและรายงาน Cashflow' },
    { key: 'history.view', group: 'การมองเห็น', label: 'ดูประวัติการทำรายการ', hint: 'หน้าประวัติการทำรายการของงบและใบเบิก' },
    { key: 'budget.create', group: 'Business', label: 'ขออนุมัติงบใหม่', hint: 'สร้างงบของตนเองและส่งขออนุมัติ' },
    { key: 'request.create', group: 'Business', label: 'ขอเบิกใช้งบ / ขอเพิ่มงบ', hint: 'ขอเบิกใช้งบและขอเพิ่มงบของงบที่ตนเป็นเจ้าของ' },
    { key: 'business.proxy', group: 'Business', label: 'ทำเอกสารแทน Business (ธุรการ)', hint: 'ทำเอกสารแทนเจ้าของงบในหน่วยงานที่ดูแล (ไม่รวมการสร้างงบและเปิดใช้งบ)' },
    { key: 'budget.verify', group: 'ผู้คุมงบ', label: 'ตรวจอนุมัติงบ / ยืนยันเปิดใช้งบ / ยืนยันเพิ่มงบ', hint: 'ตรวจ ยืนยัน หรือส่งกลับงบ การเปิดใช้งบ และคำขอเพิ่มงบ' },
    { key: 'budget.adjust', group: 'ผู้คุมงบ', label: 'ปรับปรุงงบ (โยก / เพิ่ม / ลดงบ)', hint: 'โยก เพิ่ม และลดวงเงินของงบที่เปิดใช้แล้ว' },
    { key: 'budget.manage', group: 'ผู้คุมงบ', label: 'ลงงบประจำปี (สร้าง / Import Excel)', hint: 'ลงงบประจำปี Import งบ แก้ข้อมูลงบ และโอนเจ้าของงบ' },
    { key: 'request.decide', group: 'ผู้คุมงบ', label: 'ตรวจสอบ / อนุมัติการเบิกใช้งบ', hint: 'อนุมัติ ปฏิเสธ หรือส่งกลับใบเบิกใช้งบ' },
    { key: 'cut.record', group: 'ผู้คุมงบ', label: 'ตรวจหลักฐานเคลียร์เงินทดรอง', hint: 'ตรวจหลักฐานการเคลียร์เงินทดรองและบันทึกการจ่ายเงิน' },
    { key: 'po.record', group: 'จัดซื้อ', label: 'บันทึก PR / PO', hint: 'บันทึกเลข PR / PO และยอด PO ของใบเบิกแบบจัดซื้อ' },
    { key: 'gl.manage', group: 'บัญชี', label: 'ใส่ / แก้ GL Code (OPEX)', hint: 'ใส่และแก้ GL Code ของ Item (งบ OPEX)' },
    { key: 'data.export', group: 'การเงิน / บัญชี', label: 'ส่งออกข้อมูล (Excel)', hint: 'ส่งออกข้อมูลงบ ใบเบิก และการตัดงบเป็นไฟล์ Excel ครบทุกชีต' },
    { key: 'master.manage', group: 'ผู้ดูแลระบบ', label: 'จัดการข้อมูลหลัก', hint: 'เพิ่ม แก้ ลบ บริษัท หน่วยงาน Supplier และกลุ่มต่างๆ' },
    { key: 'log.view', group: 'ผู้ดูแลระบบ', label: 'ดู Log การทำงาน', hint: 'ดูบันทึกการทำงานของทุกคนในระบบ' },
    { key: 'user.manage', group: 'ผู้ดูแลระบบ', label: 'จัดการผู้ใช้ บทบาท และสิทธิ์', hint: 'เพิ่ม แก้ผู้ใช้ รีเซ็ตรหัสผ่าน และกำหนดสิทธิ์ของบทบาท' }
  ];
  /** โหมดทดลอง: สิทธิ์ตั้งต้นของแต่ละบทบาท */
  const DEMO_ROLE_PERMS = {
    business: ['budget.create', 'request.create', 'report.view', 'history.view'],
    controller: ['budget.view_all', 'budget.manage', 'budget.verify', 'budget.adjust', 'request.decide', 'cut.record', 'data.export', 'report.view', 'history.view'],
    accountant: ['budget.view_all', 'gl.manage', 'data.export', 'report.view', 'history.view'],
    assistant: ['request.create', 'business.proxy', 'report.view', 'history.view'],
    purchasing: ['budget.view_all', 'po.record', 'report.view', 'history.view'],
    admin: ['budget.view_all', 'master.manage', 'log.view', 'user.manage', 'data.export', 'scope.all_companies', 'report.view']
  };
  /** โหมดทดลอง: Admin แก้สิทธิ์ของบทบาท / สร้างบทบาทเพิ่มได้ — เก็บในเบราว์เซอร์ (คีย์ procurement.v5.roles) แล้วทับค่าตั้งต้นด้านบน */
  const ROLES_KEY = DB_KEY + '.roles';
  const BUILTIN_ROLES = Object.keys(DEMO_ROLE_PERMS);
  const DEFAULT_ROLE_PERMS = JSON.parse(JSON.stringify(DEMO_ROLE_PERMS));
  const DEFAULT_ROLE_LABEL = Object.assign({}, ROLE_LABEL);
  function loadRoles() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(ROLES_KEY) || 'null'); } catch (e) { saved = null; }
    if (!saved || typeof saved !== 'object') return;
    Object.keys(saved).forEach((k) => {
      const r = saved[k];
      if (!r || !Array.isArray(r.perms)) return;
      DEMO_ROLE_PERMS[k] = r.perms.filter((x) => PERMISSIONS.some((p) => p.key === x));
      if (r.name) ROLE_LABEL[k] = String(r.name);
    });
    if (!DEMO_ROLE_PERMS.admin.includes('user.manage')) DEMO_ROLE_PERMS.admin.push('user.manage');
  }
  function saveRoles() {
    const out = {};
    Object.keys(DEMO_ROLE_PERMS).forEach((k) => { out[k] = { perms: DEMO_ROLE_PERMS[k], name: ROLE_LABEL[k] }; });
    try { localStorage.setItem(ROLES_KEY, JSON.stringify(out)); return true; } catch (e) { alert('บันทึกบทบาทไม่สำเร็จ (พื้นที่เบราว์เซอร์เต็ม)'); return false; }
  }
  if (!REMOTE && !AUTH_REMOTE) loadRoles();

  const COMPANIES = { PBI: 'บริษัท PBI (ตัวอย่าง)', PCC: 'บริษัท PCC (ตัวอย่าง)' };
  /**
   * เกณฑ์ Memo ผู้บริหารเซ็นตอนขอเบิกใช้งบ (ตั้งรายบริษัทที่ข้อมูลหลัก)
   * '' = ไม่ต้องใช้ · 'cross' = ต้องทำเมื่อใช้เงินข้ามบริษัทกับบริษัทนี้ (บริษัทอื่นมาใช้งบของบริษัทนี้ หรือบริษัทนี้ออกเงินให้งบของบริษัทอื่น)
   */
  const MEMO_MODES = [['', 'ไม่ต้องใช้'], ['cross', 'ใช้เงินข้ามบริษัทกับบริษัทนี้']];
  /** เกณฑ์ตั้งต้น: งบของ PCC ที่บริษัทอื่นมาใช้ (หรือ PCC ออกเงินให้งบของบริษัทอื่น) ต้องทำ Memo */
  const memoDefaultFor = (code) => (code === 'PCC' ? 'cross' : '');
  /** OPEX ในระบบนี้เป็นงบแบบโครงการเท่านั้น — ชื่อที่ใช้เลือก / อธิบายประเภทงบจึงบอก "เฉพาะโครงการ" ด้วย (ป้ายย่อ TYPE_SHORT ในตารางยังเป็น OPEX) */
  const TYPE_LABEL = { CAPEX: 'งบลงทุน (CAPEX)', CBS: 'งบดำเนินงาน (OPEX เฉพาะโครงการ)' };
  const OPEX_NOTE = 'เฉพาะโครงการ';
  /** ชื่อย่อที่แสดง: รหัสภายใน 'CBS' แสดงเป็น OPEX */
  const TYPE_SHORT = { CAPEX: 'CAPEX', CBS: 'OPEX' };
  const STATUS_LABEL = {
    memo: 'รอแนบ Memo ที่เซ็นแล้ว',
    pending: 'รอผู้คุมงบตรวจสอบ',
    approved: 'ออกเอกสารแล้ว',
    closed: 'ปิดยอดแล้ว',
    rejected: 'ส่งกลับแก้ไข',
    cancelled: 'ยกเลิก'
  };
  /**
   * สถานะของตัวงบ
   * ขั้นตอนหลัก (CAPEX / OPEX เหมือนกัน — ดู FLOW_BU / FLOW_CTL):
   *   Business สร้าง: draft / returned (สร้างงบประมาณ) → review รออนุมัติ (ผู้คุมงบตรวจเอกสารอนุมัติที่เซ็นนอกระบบ ผ่าน = pending_open / ส่งกลับ = returned)
   *     → pending_open · open_review · open_returned (เปิดใช้: CAPEX ส่ง Memo ให้ผู้คุมงบยืนยัน · OPEX ที่ผู้คุมงบลงเป็นงบรวม: Business ลง Item แล้วส่งให้ผู้คุมงบยืนยัน · OPEX ที่ลง Item มาแล้ว: Business กดขอดำเนินการใช้งบ) → active
   *   ผู้คุมงบสร้าง / Import: pending_open (สร้างงบประมาณ) → เปิดใช้ → active
   */
  const BUDGET_STATE = {
    draft: 'ร่าง', review: 'รออนุมัติ', returned: 'ส่งกลับแก้ไข',
    pending_open: 'ยังไม่เปิดใช้งบ', open_review: 'รอผู้คุมงบตรวจ ขอดำเนินการใช้งบ', open_returned: 'ส่งกลับแก้ ขอดำเนินการใช้งบ',
    active: 'เปิดใช้งบ', closed: 'ปิดงบ', cancelled: 'ยกเลิก'
  };
  const BUDGET_STATE_BADGE = { draft: 'draft', review: 'pending', returned: 'rejected', pending_open: 'draft', open_review: 'pending', open_returned: 'rejected', active: 'approved', closed: 'closed', cancelled: 'cancelled' };
  /** งบที่ผู้คุมงบลงไว้ ยังรอ Business ขอดำเนินการใช้งบครั้งแรก (Business ทำ Memo / ขอดำเนินการใช้งบได้) */
  const waitingOpen = (b) => b.state === 'pending_open' || b.state === 'open_returned';
  /**
   * ขั้นตอนหลักของงบ (CAPEX / OPEX เหมือนกัน)
   *   Business สร้าง: สร้างงบประมาณ (ร่าง / ส่งกลับแก้ไข) → อนุมัติ (รออนุมัติ — ผู้คุมงบตรวจเอกสารอนุมัติที่ผู้อนุมัติเซ็นนอกระบบ ผ่าน / ส่งกลับ)
   *     → เปิดใช้ (ยังไม่เปิดใช้งบ → ส่ง Memo → รอผู้คุมงบตรวจ Memo) → จบเมื่อเปิดใช้งบ
   *   ผู้คุมงบสร้าง / Import: สร้างงบประมาณ → เปิดใช้ (เหมือนข้างบน) — ไม่มีขั้นอนุมัติ
   */
  const FLOW_BU = ['สร้างงบประมาณ', 'อนุมัติ', 'เปิดใช้'];
  const FLOW_CTL = ['สร้างงบประมาณ', 'เปิดใช้'];
  /** งบนี้อยู่ในขั้น "เปิดใช้" ได้ (ผู้คุมงบสร้าง หรือ Business สร้างแล้วผู้คุมงบอนุมัติแล้ว) */
  const openFlow = (b) => !!(b.setup || b.opening);
  const flowIndex = (b, setup) => {
    const st = b.state || 'active';
    if (st === 'cancelled') return -1;
    if (st === 'active' || st === 'closed') return (setup ? FLOW_CTL : FLOW_BU).length;
    if (st === 'pending_open' || st === 'open_review' || st === 'open_returned') return setup ? 1 : 2;
    if (st === 'review') return 1;
    return 0;
  };
  /** ประเภทการเบิกใช้งบ (CAPEX) และจังหวะที่ตัดงบจริง */
  const USE_TYPES = {
    prpo: { label: 'ซื้อโดยเปิด PR / PO', short: 'PR/PO', cut: 'ตัดงบเมื่อจัดซื้อบันทึก PO (ตามยอด PO · บันทึกได้หลายรายการ) แล้วจัดซื้อกดปิดยอด ส่วนต่างคืนเข้างบ', who: 'จัดซื้อ' },
    advance: { label: 'Advance (เงินทดรอง)', short: 'Advance', cut: 'ผู้คุมงบอนุมัติ = จ่ายเงินทดรอง · Business / ธุรการส่งหลักฐานเคลียร์ → ผู้คุมงบตรวจแล้วตัดงบตามยอดที่แจ้ง', who: 'Business / ธุรการ (ส่งหลักฐาน) · ผู้คุมงบ (ตรวจ + ตัดงบ)' },
    reimburse: { label: 'พนักงานสำรองจ่าย', short: 'สำรองจ่าย', cut: 'ตัดงบทันทีเมื่อผู้คุมงบตรวจผ่าน (ปิดยอดอัตโนมัติ)', who: 'ผู้คุมงบ (อัตโนมัติ)' },
    direct: { label: 'จ่ายตรงให้ Supplier', short: 'จ่ายตรง', cut: 'ตัดงบทันทีเมื่อผู้คุมงบตรวจผ่าน (ปิดยอดอัตโนมัติ)', who: 'ผู้คุมงบ (อัตโนมัติ)', hint: 'ค่าแรง · จ้างเหมา · จ่ายรายวัน · ค่าน้ำมัน · Stock' }
  };
  /** โหมดทดลองเก็บไฟล์แนบในเบราว์เซอร์ จึงจำกัดขนาดไว้เล็ก (ระบบจริงเก็บใน Storage ได้ใหญ่กว่า) */
  const ATTACH_MAX = 400 * 1024;
  /** กลุ่ม Priority ตั้งต้น (ตามไฟล์ Capex / Opex Governance Framework) — เพิ่ม / แก้ได้ที่ข้อมูลหลัก */
  const DEFAULT_PRIORITY_GROUPS = ['เพิ่มรายได้ (Revenue Growth)', 'ลดรายจ่าย (Cost Efficiency)', 'สร้างโอกาสอนาคต (Strategic/Future Growth)'];
  /** ตัวเลือกตั้งต้นของหน้าสร้างงบ (ตามที่เจ้าของระบบกำหนด) — เพิ่ม / แก้ได้ที่ข้อมูลหลัก */
  const DEFAULT_DEPARTMENTS = ['FAC-PBI103', 'IT-WSW', 'PBI101', 'PBI103', 'PBI104'];
  const DEFAULT_INVEST_GROUPS = ['Digital AI Automation', 'Investment to Build the Future', 'Maintenance or Renovate', 'Platform to Ecosystem for BG', 'Production System Development for Demand Satisfaction'];
  /** รุ่นของตัวเลือกตั้งต้น: เปลี่ยนเลขเมื่อปรับรายการ เพื่อเติมให้ข้อมูลเดิมในเบราว์เซอร์ครั้งเดียว */
  const MASTER_LISTS_V = 2;
  const CBS_STATUS = ['Plan', 'On Progress', 'แล้วเสร็จ'];

  // ---------------------------------------------------------------- storage


  /**
   * ข้อมูลหลัก (การเงินแก้ได้ที่เมนู "ข้อมูลหลัก"): บริษัท, หน่วยงาน, กลุ่มรายการ, กลุ่ม Priority, Supplier
   * เติมค่าตั้งต้นให้ครบ รวมค่าที่งบเดิมใช้อยู่แล้ว จะได้ไม่มีงบที่อ้างถึงค่าที่ไม่มีในรายการ
   */
  function ensureMaster(d) {
    const m = d.master || {};
    const list = (k) => (Array.isArray(m[k]) ? m[k] : []);
    const addBy = (arr, key, item) => { if (item[key] && !arr.some((x) => x[key] === item[key])) arr.push(item); };
    const companies = list('companies').slice();
    if (!REMOTE) Object.keys(COMPANIES).forEach((c) => addBy(companies, 'code', { code: c, name: COMPANIES[c] }));
    // หน่วยงาน: { code = รหัส (ค่าที่งบ / ผู้ใช้เก็บอ้างอิง), name = ชื่อเต็ม } ไม่ผูกกับบริษัท · รุ่นเดิมเก็บ { name (= รหัส), company } → แปลงเป็นรหัส
    const departments = [];
    list('departments').forEach((x) => addBy(departments, 'code', { code: String(x.code !== undefined ? x.code : x.name || '').trim(), name: x.code !== undefined ? String(x.name || '') : '' }));
    const priorityGroups = list('priorityGroups').slice();
    if (!priorityGroups.length) DEFAULT_PRIORITY_GROUPS.forEach((n) => priorityGroups.push({ name: n }));
    const investGroups = list('investGroups').slice();
    const listGroups = list('listGroups').slice();
    const suppliers = list('suppliers').slice();
    // บรรทัดคำขอที่เคยเก็บเป็น worker (ชื่อคนงาน) → supplier
    (d.requests || []).forEach((r) => (r.lines || []).forEach((l) => {
      if (l.worker) { if (!l.supplier) l.supplier = l.worker; delete l.worker; }
      addBy(suppliers, 'name', { name: l.supplier });
    }));
    // คำขอ OPEX เดิมที่ยังไม่มี Supplier รายบรรทัด: ใช้ชื่อผู้รับเงินเป็นตัวเลือก
    (d.requests || []).forEach((r) => { if (r.payee && !/ราย \(ดูรายการ\)$/.test(r.payee) && !(r.lines || []).some((l) => l.supplier)) addBy(suppliers, 'name', { name: r.payee }); });
    (d.budgets || []).forEach((b) => {
      addBy(companies, 'code', { code: b.company, name: '' });
      addBy(departments, 'code', { code: b.department, name: '' });
      addBy(priorityGroups, 'name', { name: b.priorityGroup });
      addBy(investGroups, 'name', { name: b.investGroup });
      addBy(listGroups, 'name', { name: b.listGroup });
    });
    // ค่าเดิมแบบติ๊ก (true/false) หรือยังไม่ตั้ง → ใช้เกณฑ์ตั้งต้น "เฉพาะงบที่ไม่มี Item"
    // เกณฑ์ Memo แบบใหม่ (ใช้เงินข้ามบริษัท) — เปลี่ยนจากเกณฑ์เดิมครั้งเดียว แล้วปรับเองได้ที่ข้อมูลหลัก
    if (m.memoRule !== 2) companies.forEach((c) => { c.memo = memoDefaultFor(c.code); });
    companies.forEach((c) => { if (!MEMO_MODES.some(([v]) => v === c.memo)) c.memo = memoDefaultFor(c.code); });
    // ตัวเลือกตั้งต้นรุ่นใหม่ (ครั้งเดียว): เติมหน่วยงาน / กลุ่ม Priority / กลุ่ม Priority การลงทุน · เอากลุ่ม Priority ตั้งต้นเดิมที่ไม่อยู่ในรายการใหม่ออก ถ้ายังไม่มีงบใช้
    let prio = priorityGroups;
    if (m.listsV !== MASTER_LISTS_V) {
      const used = new Set((d.budgets || []).map((b) => b.priorityGroup).filter(Boolean));
      const oldDefault = 'จำเป็นต้องมี/ตามกฎหมาย (Mandatory/Compliance/BAU)';
      prio = DEFAULT_PRIORITY_GROUPS.map((n) => ({ name: n })).concat(priorityGroups.filter((x) => !DEFAULT_PRIORITY_GROUPS.includes(x.name) && (x.name !== oldDefault || used.has(x.name))));
      DEFAULT_DEPARTMENTS.forEach((n) => addBy(departments, 'code', { code: n, name: '' }));
      DEFAULT_INVEST_GROUPS.forEach((n) => addBy(investGroups, 'name', { name: n }));
    }
    d.master = { companies, departments, priorityGroups: prio, investGroups, listGroups, suppliers, memoRule: 2, listsV: MASTER_LISTS_V };
    return d;
  }
  const companyMap = () => Object.fromEntries(db.master.companies.map((c) => [c.code, c.name]));
  /** หน่วยงาน: งบ / ผู้ใช้เก็บ "รหัสหน่วยงาน" · แสดงเป็น "รหัส — ชื่อเต็ม" เมื่อมีชื่อเต็ม */
  const deptName = (code) => { const d = ((db.master || {}).departments || []).find((x) => x.code === code); return d ? d.name || '' : ''; };
  const deptLabel = (code) => { const n = deptName(code); return n && n !== code ? code + ' — ' + n : code || ''; };
  /** หาหน่วยงานจากรหัสหรือชื่อเต็ม (ไม่สนช่องว่าง / ตัวพิมพ์) — ใช้ตอน Import */
  const findDept = (v) => { const t = normTxt(v); return t ? (db.master.departments || []).find((d) => normTxt(d.code) === t || (d.name && normTxt(d.name) === t)) : null; };
  /** บริษัทที่ลงทุน: ทุก Item ใช้งบของบริษัทเจ้าของงบ (ไม่มีการใช้งบข้ามบริษัทราย Item) · งบที่ไม่มี Item เลือกรายบรรทัดตอนขอเบิกใช้งบ */
  const itemInvestor = (b) => b.company;
  // ใบเบิก: ไม่เลือกบริษัทที่ลงทุนรายบรรทัดแล้ว — ทั้งงบเป็นของบริษัทเจ้าของงบที่ตั้งไว้ตอนตั้งงบ (ค่า investor เดิมในบรรทัดไม่ใช้)
  const lineInvestor = (b) => b.company;
  /** หลายคนคั่นด้วย ; หรือขึ้นบรรทัดใหม่ */
  const splitPeople = (v) => String(v || '').split(/\s*;\s*|\n/).map((x) => x.trim()).filter(Boolean);
  /** ผู้รับ/ผู้ลงนามใน Memo: เริ่มว่าง — ผู้ทำ Memo กรอกเองในแบบฟอร์ม (ไม่มีข้อมูลหลักผู้ลงนามแล้ว) */
  function defaultMemoParties() {
    return { to: [], cc: [], reviewers: [], approvers: [], proposer: '' };
  }

  function seed() {
    const now = new Date();
    const iso = (d) => new Date(d).toISOString();
    const nowIso = now.toISOString();
    const year = now.getFullYear();
    const prev = year - 1;
    const yy = String(year).slice(-2);
    const day = (m, d) => year + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
    const item = (id, code, name, _unused, amount) => ({ id, code, name, amount });
    const cbs = (id, code, name, extra) => Object.assign({ id, code, name, qty: '', unit: '', amount: 0, vat: 0, glCode: '', glName: '' }, extra || {});
    const sampleFile = (name) => ({ id: 'f-' + name, slot: 'resolution', name, size: 0, sample: true, at: nowIso, by: 'req1' });
    const budgets = [
      {
        id: 'b1', type: 'CAPEX', company: 'PBI', fiscalYear: year, code: 'EN0001', structure: 'items',
        name: 'ปรับปรุงสายการผลิต Phase 1', department: 'ฝ่ายวิศวกรรม', ownerId: 'req1', note: 'งบตัวอย่าง',
        meeting: { date: day(1, 15), no: 'มติที่ 1/' + year, note: 'ประชุมคณะกรรมการบริหาร' },
        items: [
          item('c1', year + '-01-EN001', 'เครื่องตัดชิ้นงาน', 'เครื่องจักร', 500000),
          item('c2', year + '-01-EN002', 'เครื่องมือและอุปกรณ์ห้องปฏิบัติการ', 'เครื่องมือและอุปกรณ์', 610000),
          item('c3', year + '-01-EN003', 'ระบบลำเลียงวัตถุดิบ (Conveyor)', 'เครื่องจักร', 1500000)
        ]
      },
      {
        id: 'b2', type: 'CAPEX', company: 'PBI', fiscalYear: year, code: 'IT0001', structure: 'items',
        name: 'อุปกรณ์ IT สำนักงาน', department: 'ฝ่ายวิศวกรรม', ownerId: 'req1', note: '',
        meeting: { date: day(1, 15), no: 'มติที่ 1/' + year, note: '' },
        items: [item('c4', year + '-01-IT001', 'คอมพิวเตอร์และอุปกรณ์ต่อพ่วง', 'อุปกรณ์สำนักงาน', 450000)]
      },
      {
        id: 'b3', type: 'CBS', company: 'PBI', fiscalYear: year, code: 'PJ0001-1', structure: 'items',
        name: 'ผลิตกล้าไม้ 10,000 กล้า', department: 'ฝ่ายโครงการ', ownerId: 'req2', note: '',
        meeting: { date: day(1, 3), no: 'อนุมัติผู้บริหาร MD-001/' + year, by: 'กรรมการผู้จัดการ', note: 'OPEX ไม่ต้องเข้าบอร์ด' },
        // Item หลัก (1, 2, 3, 4) มีวงเงินของตัวเอง · Item ย่อย (1.1 ...) เพิ่มทีหลัง จะกำหนดวงเงินหรือไม่ก็ได้ (ตัวอย่าง: 1.3 ไม่กำหนดวงเงิน)
        items: [
          cbs('i1', '1', 'ต้นทุนวัตถุดิบ', { amount: 269500, vat: 315, glCode: '510101', glName: 'ค่าวัตถุดิบ' }),
          cbs('i2', '1.1', 'กล้าพันธุ์ (รวมค่าขนส่ง)', { qty: 10000, unit: 'ต้น', amount: 230000, glCode: '510101', glName: 'ค่าวัตถุดิบ' }),
          cbs('i3', '1.2', 'วัสดุปลูก', { amount: 35000, glCode: '510101', glName: 'ค่าวัตถุดิบ' }),
          cbs('i4', '1.2.1', 'ดินผสม', { amount: 20000, glCode: '510101', glName: 'ค่าวัตถุดิบ' }),
          cbs('i5', '1.2.2', 'ถุงเพาะ ขนาด 6x12 นิ้ว', { amount: 15000, glCode: '510101', glName: 'ค่าวัตถุดิบ' }),
          cbs('i6', '1.3', 'วัสดุสิ้นเปลืองอื่น ๆ', { glCode: '510102', glName: 'วัสดุสิ้นเปลือง' }),
          cbs('i7', '2', 'ต้นทุนค่าแรง', { amount: 65000, glCode: '520101', glName: 'ค่าแรงงาน' }),
          cbs('i8', '2.1', 'คนงานประจำ', { qty: 2, unit: 'คน', amount: 20000, glCode: '520101', glName: 'ค่าแรงงาน' }),
          cbs('i9', '2.2', 'คนงานรายวัน', { unit: 'คน', amount: 45000, glCode: '520101', glName: 'ค่าแรงงาน' }),
          cbs('i10', '3', 'ต้นทุนค่าเช่า', { amount: 3000, glCode: '530101', glName: 'ค่าเช่าและสาธารณูปโภค' }),
          cbs('i11', '3.1', 'ค่าระบบน้ำ', { amount: 3000, glCode: '530101', glName: 'ค่าเช่าและสาธารณูปโภค' }),
          cbs('i12', '4', 'รายการส่วนเพิ่มอื่นๆ', { amount: 5000, glCode: '540101', glName: 'ค่าขนส่ง' }),
          cbs('i13', '4.1', 'ค่าขนส่ง', { amount: 5000, glCode: '540101', glName: 'ค่าขนส่ง' })
        ]
      },
      {
        id: 'b4', type: 'CAPEX', company: 'PBI', fiscalYear: prev, code: 'EN0002', structure: 'items',
        name: 'ระบบไอน้ำ (ยกมาจากปีก่อน)', department: 'ฝ่ายวิศวกรรม', ownerId: 'req1', note: 'งบปีก่อน ยกมาใช้ต่อ',
        meeting: { date: prev + '-02-10', no: 'มติที่ 2/' + prev, note: '' },
        items: [item('c5', prev + '-02-EN001', 'ชุดหม้อไอน้ำและท่อ', 'เครื่องจักร', 800000)]
      },
      {
        id: 'b5', type: 'CAPEX', company: 'PCC', fiscalYear: year, code: 'PD0001', structure: 'items',
        name: 'อุปกรณ์คลังสินค้า', department: 'ฝ่ายผลิต', ownerId: 'req2', note: '',
        meeting: { date: day(2, 1), no: 'มติที่ 2/' + year, note: '' },
        items: [
          item('c6', year + '-04-PD001', 'รถยกไฟฟ้า', 'ยานพาหนะ', 1200000),
          item('c7', year + '-04-PD002', 'ชั้นวางสินค้า', 'อื่นๆ', 300000)
        ]
      },
      {
        id: 'b6', type: 'CAPEX', company: 'PBI', fiscalYear: year, code: 'BD0001', structure: 'project',
        name: 'ปรับปรุงอาคารสำนักงาน (งบรวมโครงการ)', department: 'ฝ่ายวิศวกรรม', ownerId: 'req1', note: 'ยังไม่แยกรายการย่อย เพราะรายละเอียดยังไม่ชัดเจน',
        meeting: { date: day(3, 10), no: 'มติที่ 3/' + year, note: '' },
        items: [item('c8', 'BD0001', 'งบรวมทั้งโครงการ', 'อาคารและสิ่งปลูกสร้าง', 900000)]
      },
      {
        id: 'b7', type: 'CAPEX', company: 'PBI', fiscalYear: year + 1, code: 'EN0003', structure: 'project', state: 'draft',
        name: 'ระบบโซลาร์รูฟท็อป', department: 'ฝ่ายวิศวกรรม', ownerId: 'req1', note: 'เตรียมเข้าที่ประชุมรอบหน้า',
        items: [item('c10', 'EN0003', 'งบรวมทั้งโครงการ', 'เครื่องจักร', 2500000)]
      },
      {
        id: 'b8', type: 'CAPEX', company: 'PCC', fiscalYear: year, code: 'PD0002', structure: 'items', state: 'review',
        name: 'รถยกไฟฟ้าเพิ่มเติม', department: 'ฝ่ายผลิต', ownerId: 'req2', note: '',
        meeting: { date: day(10, 20), no: 'มติที่ 9/' + year, note: 'อนุมัติเต็มจำนวน' },
        attachments: [sampleFile('มติที่ประชุม-9-' + year + '.pdf')],
        items: [item('c9', year + '-04-PD003', 'รถยกไฟฟ้า 2 ตัน', 'ยานพาหนะ', 980000)]
      },
      {
        id: 'b9', type: 'CAPEX', company: 'PBI', fiscalYear: year + 1, code: 'CP0101', structure: 'items', state: 'pending_open', setup: true,
        name: 'ระบบบำบัดน้ำเสียโรงงาน 2', department: 'ฝ่ายวิศวกรรม', ownerId: 'req1', note: 'งบประจำปี ' + (year + 1) + ' ตามแผนที่บอร์ดอนุมัติ',
        meeting: { date: day(10, 25), no: 'มติงบประจำปี ' + (year + 1), note: '' },
        items: [item('c11', 'CP0101-01', 'ถังบำบัดและระบบเติมอากาศ', 'เครื่องจักร', 1800000), item('c12', 'CP0101-02', 'งานโยธาและติดตั้ง', 'อาคารและสิ่งปลูกสร้าง', 650000)]
      },
      {
        id: 'b10', type: 'CBS', company: 'PBI', fiscalYear: year + 1, code: 'OP0101', structure: 'items', state: 'draft',
        name: 'ค่าใช้จ่ายดำเนินงานแปลงเกษตร ' + (year + 1), department: 'ฝ่ายโครงการ', ownerId: 'req2', note: 'Business สร้างเอง — รอเสนอผู้บริหารอนุมัติ',
        items: [
          { id: 'i20', code: '1', name: 'ต้นทุนวัตถุดิบ', qty: '', unit: '', amount: 300000, vat: 21000, glCode: '510101', glName: 'ค่าวัตถุดิบ' },
          { id: 'i21', code: '2', name: 'ต้นทุนค่าแรง', qty: '', unit: '', amount: 240000, vat: 0, glCode: '', glName: '' }
        ]
      }
    ];
    budgets.forEach((b) => {
      b.createdAt = iso(day(1, 2));
      b.createdBy = b.ownerId;
      b.state = b.state || 'active';
      b.history = [{ at: b.createdAt, by: b.ownerId, action: 'สร้างร่างคำขออนุมัติงบ' }];
      if (b.setup) {
        b.createdBy = 'fin1';
        b.history = [{ at: b.createdAt, by: 'fin1', action: 'ผู้คุมงบลงงบประจำปี — รอ Business ขอดำเนินการใช้งบ' }];
        b.attachments = [];
        b.revisions = [];
        return;
      }
      if (b.state !== 'draft') {
        b.attachments = b.attachments || [sampleFile((b.type === 'CBS' ? 'เอกสารอนุมัติผู้บริหาร-' : 'มติที่ประชุม-') + b.code + '.pdf')];
        b.history.push({ at: iso(b.meeting.date), by: b.ownerId, action: b.type === 'CBS' ? 'แนบเอกสารอนุมัติผู้บริหารและส่งให้ผู้คุมงบตรวจสอบ' : 'แนบมติที่ประชุมและส่งให้ผู้คุมงบตรวจสอบ', note: b.meeting.no });
      }
      b.attachments = b.attachments || [];
      if (b.state === 'active') {
        b.activatedAt = iso(b.meeting.date);
        b.activatedBy = 'fin1';
        b.history.push({ at: b.activatedAt, by: 'fin1', action: 'ยืนยันเปิดใช้งบ' });
        b.revisions = [{ no: 0, at: b.activatedAt, by: 'fin1', note: 'เปิดใช้งบตาม' + b.meeting.no, total: budgetTotal(b), items: snapshotItems(b) }];
      } else {
        b.revisions = [];
      }
    });
    // ตัวอย่างการปรับงบหลังเปิดใช้: เครื่องตัดชิ้นงาน 400,000 → 500,000
    budgets[0].revisions[0].items[0].total = 400000;
    budgets[0].revisions[0].total -= 100000;
    budgets[0].revisions.push({ no: 1, at: iso(day(4, 2)), by: 'fin1', note: 'เพิ่มงบเครื่องตัดชิ้นงานตามมติที่ 4/' + year, total: budgetTotal(budgets[0]), items: snapshotItems(budgets[0]) });

    // ---- ตัวอย่างการเบิกใช้งบในสถานะต่าง ๆ
    const line = (itemId, description, before, extra) => Object.assign({ itemId, description, amountBeforeVat: before, vat: round2(before * VAT_RATE), amount: round2(before * (1 + VAT_RATE)) }, extra || {});
    const mk = (o) => {
      const amountBeforeVat = round2(o.lines.reduce((s, l) => s + l.amountBeforeVat, 0));
      const vat = round2(o.lines.reduce((s, l) => s + l.vat, 0));
      const decided = o.status !== 'pending' && o.status !== 'memo';
      const events = [{ at: o.createdAt, by: o.requesterId, action: o.memo ? 'บันทึกคำขอและออก Memo ' + o.memo.no : 'ส่งคำขอเบิกใช้งบ', note: '' }];
      if (o.memo && o.memo.at) events.push({ at: o.memo.at, by: o.requesterId, action: 'แนบ Memo ที่เซ็นแล้วและส่งให้ผู้คุมงบตรวจสอบ', note: o.memo.no + ' · ' + o.memo.by });
      if (decided && o.approvedAt) events.push({ at: o.approvedAt, by: 'fin1', action: 'อนุมัติ ออกใบเบิกใช้งบ ' + (o.docNo || ''), note: o.approverNote || '' });
      if (o.advance) events.push({ at: o.advance.at, by: o.advance.by, action: 'จ่ายเงินทดรอง', note: money(o.advance.amount) + ' บาท' });
      (o.cuts || []).forEach((c) => events.push({ at: c.at, by: c.by, action: 'บันทึก' + ({ po: 'ใบสั่งซื้อ (PO)', clear: 'เคลียร์เงินทดรอง', reimburse: 'จ่ายคืนพนักงาน', payment: 'จ่ายเงิน Supplier' }[c.kind]), note: money(c.amount) + ' บาท' }));
      if (o.closed) events.push({ at: o.closed.at, by: o.closed.by, action: 'ปิดยอด', note: 'ใช้จริง ' + money(o.closed.actual) + ' บาท' });
      return Object.assign({
        type: 'CAPEX', history: [], payee: 'บริษัทตัวอย่าง จำกัด', poNo: 'N/A', paymentPlan: { mode: 'single', installments: [] }, paymentTerms: 'จ่ายครั้งเดียว',
        payments: [], cuts: [], attachments: [], events, amountBeforeVat, vat, amount: round2(amountBeforeVat + vat),
        steps: [Object.assign({ key: 'ctl', label: 'ผู้คุมงบตรวจสอบ', role: 'controller', status: decided ? 'approved' : 'waiting' },
          decided ? { by: 'fin1', at: o.approvedAt, comment: o.note || '' } : {})]
      }, o);
    };
    const requests = [
      mk({ id: 'r1', no: 'REQ-' + year + '-0001', budgetId: 'b1', itemId: 'c1', useType: 'prpo', requesterId: 'req1', createdAt: iso(day(9, 1)),
        status: 'approved', approvedAt: iso(day(9, 3)), docNo: 'CAPEX-' + year + '-0001', purpose: 'ทดแทนเครื่องเดิมที่เสื่อมสภาพ',
        lines: [line('c1', 'เครื่องตัดชิ้นงาน CNC พร้อมติดตั้ง', 450000)] }),
      mk({ id: 'r2', no: 'REQ-' + year + '-0002', budgetId: 'b1', itemId: 'c2', useType: 'advance', requesterId: 'req1', createdAt: iso(day(9, 20)),
        status: 'approved', approvedAt: iso(day(9, 22)), docNo: 'CAPEX-' + year + '-0002', purpose: 'ซื้ออุปกรณ์ห้องแล็บหน้าร้าน', payee: 'สมชาย ใจดี (เงินทดรอง)',
        advance: { at: iso(day(9, 25)), date: day(9, 25), amount: 32100, by: 'fin1' },
        lines: [line('c2', 'อุปกรณ์วัดและเครื่องมือห้องแล็บ', 30000)] }),
      mk({ id: 'r3', no: 'REQ-' + year + '-0003', budgetId: 'b2', itemId: 'c4', useType: 'reimburse', requesterId: 'req1', createdAt: iso(day(8, 5)),
        status: 'closed', approvedAt: iso(day(8, 6)), docNo: 'CAPEX-' + year + '-0003', purpose: 'ซื้อจอภาพด่วนสำหรับห้องประชุม', payee: 'สมชาย ใจดี (สำรองจ่าย)',
        lines: [line('c4', 'จอภาพ 27 นิ้ว 4 เครื่อง', 20000)],
        cuts: [{ id: 'x1', kind: 'reimburse', date: day(8, 12), amount: 19260, ref: 'ใบเสร็จ INV-5521', note: '', by: 'fin1', at: iso(day(8, 12)), attachments: [] }],
        closed: { at: iso(day(8, 12)), by: 'fin1', actual: 19260, returned: 2140, note: 'ซื้อได้ถูกกว่าที่ขอ' } }),
      mk({ id: 'r4', no: 'REQ-' + year + '-0004', budgetId: 'b6', itemId: 'c8', useType: 'direct', requesterId: 'req1', createdAt: iso(day(10, 28)),
        status: 'pending', purpose: 'งานปรับปรุงพื้นที่ชั้น 2', payee: 'หจก. ก่อสร้างตัวอย่าง',
        lines: [line('c8', 'งานรื้อถอนและปรับพื้นชั้น 2', 150000, { category: 'ค่าจ้างเหมา', investor: 'PBI' }), line('c8', 'กระเบื้องและวัสดุปูพื้น', 40000, { category: 'ค่าวัสดุ / อุปกรณ์', investor: 'PCC' })] }),
      mk({ id: 'r5', no: 'REQ-' + year + '-0005', budgetId: 'b5', itemId: 'c7', useType: 'prpo', requesterId: 'req2', createdAt: iso(day(10, 30)),
        status: 'pending', purpose: 'ขยายพื้นที่จัดเก็บสินค้า', requesterReason: 'ราคาเหล็กปรับขึ้นจากตอนตั้งงบ',
        lines: [line('c7', 'ชั้นวางสินค้าแบบ Heavy duty 12 ชุด', 327000)] }),
      mk({ id: 'r6', no: 'REQ-' + year + '-0006', budgetId: 'b3', type: 'CBS', itemId: 'i4', useType: 'direct', requesterId: 'req2', createdAt: iso(day(9, 10)),
        status: 'approved', approvedAt: iso(day(9, 11)), docNo: 'OPEX-' + year + '-0001', purpose: 'ซื้อดินผสมสำหรับเพาะกล้า', payee: 'ร้านวัสดุเกษตร',
        lines: [{ itemId: 'i4', description: 'ดินผสม 100 กระสอบ', amountBeforeVat: 5000, vat: 0, amount: 5000, glCode: '510101', glName: 'ค่าวัตถุดิบ' }] }),
      mk({ id: 'r8', no: 'REQ-' + year + '-0008', budgetId: 'b6', itemId: 'c8', useType: 'prpo', requesterId: 'req1', createdAt: iso(day(11, 2)),
        status: 'pending', purpose: 'ติดตั้งระบบไฟส่องสว่างชั้น 2', payee: '',
        lines: [line('c8', 'โคมไฟ LED พร้อมติดตั้ง 40 ชุด', 60000, { category: 'ค่าวัสดุ / อุปกรณ์', investor: 'PCC' })] }),
      mk({ id: 'r7', no: 'REQ-' + year + '-0007', budgetId: 'b3', type: 'CBS', itemId: 'i5', useType: 'prpo', requesterId: 'req2', createdAt: iso(day(10, 31)),
        status: 'pending', purpose: 'วัสดุเพาะกล้ารอบถัดไป', payee: '',
        lines: [{ itemId: 'i5', description: 'ถุงเพาะ 6x12 นิ้ว 5,000 ใบ', amountBeforeVat: 6000, vat: 420, amount: 6420, glCode: '510101', glName: 'ค่าวัตถุดิบ' },
          { itemId: 'i11', description: 'ท่อและหัวจ่ายน้ำ', amountBeforeVat: 1500, vat: 105, amount: 1605, glCode: '530101', glName: 'ค่าเช่าและสาธารณูปโภค' }] })
    ];
    // ตัวอย่างคำขอเพิ่มงบที่รอผู้คุมงบตรวจสอบ
    const changes = [{
      id: 'g1', no: 'INC-' + year + '-0001', budgetId: 'b1', state: 'review', reason: 'ขยายระบบลำเลียงเพิ่มอีก 1 สาย',
      lines: [{ itemId: 'c3', amount: 200000 }], meeting: { date: day(10, 25), no: 'มติที่ 10/' + year, note: '' },
      attachments: [sampleFile('มติที่ประชุม-10-' + year + '.pdf')], createdBy: 'req1', createdAt: iso(day(10, 22)),
      history: [{ at: iso(day(10, 22)), by: 'req1', action: 'สร้างคำขอเพิ่มงบ' }, { at: iso(day(10, 26)), by: 'req1', action: 'แนบมติที่ประชุมและส่งให้ผู้คุมงบตรวจสอบ', note: 'มติที่ 10/' + year }]
    }];
    const log = [];
    budgets.forEach((b) => b.history.forEach((h) => log.push({ at: h.at, by: h.by, action: h.action, ref: 'งบ ' + b.code, detail: h.note || '' })));
    changes.forEach((c) => c.history.forEach((h) => log.push({ at: h.at, by: h.by, action: h.action, ref: c.no, detail: h.note || '' })));
    requests.forEach((r) => {
      log.push({ at: r.createdAt, by: r.requesterId, action: 'ส่งขอเบิกใช้งบ', ref: r.no, detail: '' });
      if (r.approvedAt) log.push({ at: r.approvedAt, by: 'fin1', action: 'อนุมัติ ออกใบเบิกใช้งบ', ref: r.docNo, detail: '' });
    });
    log.sort((a, b) => a.at.localeCompare(b.at));
    const no = { ['REQ-' + year]: 8, ['INC-' + year]: 1, ['MEMO-' + year]: 1, ['CAPEX-' + year]: 3, ['OPEX-' + year]: 1 };
    return ensureMaster({ seq: { req: 8, id: 200, doc: {}, no }, budgets, requests, changes, log });
  }

  /**
   * รอบข้อมูล: เปลี่ยนค่านี้เมื่อต้องการล้างข้อมูลในทุกเบราว์เซอร์ (ครั้งเดียว) — เช่น ก่อนให้ผู้ใช้ทดสอบ
   * ข้อมูลหลัก (บริษัท หน่วยงาน กลุ่มงบ GL ผู้ลงนาม Memo โลโก้ ฯลฯ) เก็บไว้ ส่วนงบ / คำขอ / เอกสาร / Log ล้างทั้งหมด
   */
  const DATA_EPOCH = '2026-11-10-test';
  const EPOCH_KEY = DB_KEY + '.epoch';
  /** ฐานข้อมูลว่าง (ไม่มีงบ / คำขอ) ใช้ข้อมูลหลักจากข้อมูลตัวอย่าง หรือของเดิมถ้ามี */
  function emptyDb(master) {
    return ensureMaster({ seq: { req: 0, id: 0, doc: {}, no: {} }, master: master || seed().master, budgets: [], requests: [], changes: [], log: [] });
  }
  function load() {
    let sample = false;
    try { sample = localStorage.getItem(DB_KEY + '.sample') === '1'; } catch (e) { /* ignore */ }
    try {
      const raw = localStorage.getItem(DB_KEY);
      const epoch = localStorage.getItem(EPOCH_KEY);
      if (raw && (epoch === DATA_EPOCH || sample)) return migrate(JSON.parse(raw));
      localStorage.setItem(EPOCH_KEY, DATA_EPOCH);
      if (raw && !sample) {
        // เปิดรอบข้อมูลใหม่: ล้างข้อมูลเดิมครั้งเดียว เก็บเฉพาะข้อมูลหลัก
        const old = migrate(JSON.parse(raw));
        const fresh = emptyDb(old.master);
        localStorage.setItem(DB_KEY, JSON.stringify(fresh));
        return fresh;
      }
    } catch (e) { /* ใช้ข้อมูลตั้งต้นแทน */ }
    const d = sample ? seed() : emptyDb();
    try { localStorage.setItem(DB_KEY, JSON.stringify(d)); } catch (e) { /* ignore */ }
    return d;
  }

  /** คำขอ OPEX แบบเดิม (ออกเอกสารทันที + บัญชีจ่าย) → ขั้นตอนเดียวกับ CAPEX: จ่ายตรง Supplier ตัดงบเมื่อจ่ายแล้ว */
  function upgradeCbsRequest(r) {
    const acc = r.accounting || {};
    const paid = acc.paymentStatus === 'จ่ายแล้ว';
    r.useType = 'direct';
    r.itemId = r.itemId || (r.lines[0] || {}).itemId;
    r.purpose = r.purpose || (r.lines[0] || {}).description || '';
    r.paymentPlan = { mode: 'single', installments: [] };
    r.attachments = r.attachments || [];
    r.events = r.events || [];
    r.cuts = [];
    if (r.status === 'approved') {
      r.steps = [{ key: 'ctl', label: 'ผู้คุมงบตรวจสอบ', role: 'controller', status: 'approved', by: 'fin1', at: r.approvedAt, comment: '' }];
      if (paid) {
        const date = acc.paidAt || (acc.updatedAt || r.approvedAt || '').slice(0, 10);
        r.cuts = [{ id: 'x' + r.id, kind: 'payment', date, amount: r.amount, ref: '', note: '', by: 'fin1', at: acc.updatedAt || r.approvedAt, attachments: [] }];
        r.status = 'closed';
        r.closed = { at: acc.updatedAt || r.approvedAt, by: 'fin1', actual: r.amount, returned: 0, over: 0, note: '' };
      }
    } else if (r.status === 'pending') {
      r.steps = [{ key: 'ctl', label: 'ผู้คุมงบตรวจสอบ', role: 'controller', status: 'waiting' }];
    }
    delete r.accounting;
  }

  /** แปลงคำขอรูปแบบเดิม (1 ใบ = 1 บรรทัด) เป็นแบบหลายบรรทัด + งวดจ่าย โดยไม่ทำให้ข้อมูลหาย */
  /** บริษัทเปลี่ยนรหัส (เช่น PSL → PBI): แก้ข้อมูลที่เก็บไว้ให้ตรง · เลขที่เอกสารที่ออกไปแล้วคงเดิม */
  function renameCompany(d, from, to) {
    const m = d.master || {};
    const comps = m.companies || [];
    if (!comps.some((c) => c.code === from) && !(d.budgets || []).some((b) => b.company === from)) return;
    if (comps.some((c) => c.code === to)) m.companies = comps.filter((c) => c.code !== from);
    else comps.forEach((c) => { if (c.code === from) { c.code = to; c.name = String(c.name || '').split(from).join(to); } });
    const fix = (o, k) => { if (o && o[k] === from) o[k] = to; };
    (d.budgets || []).forEach((b) => { fix(b, 'company'); (b.items || []).forEach((it) => fix(it, 'investor')); });
    (d.requests || []).forEach((r) => (r.lines || []).forEach((l) => fix(l, 'investor')));
    (d.changes || []).forEach((c) => (c.lines || []).forEach((l) => fix(l, 'investor')));
  }

  /** OPEX แบบเดิม: Item หลักไม่มีวงเงินของตัวเอง (รวมจากรายการลูก) → ตั้งวงเงิน Item หลัก = ผลรวมของรายการล่างสุดใต้ Item นั้น */
  function rollupCbsMain(b) {
    if (b.type !== 'CBS' || !Array.isArray(b.items) || b.structure === 'project') return;
    b.items.filter((it) => depth(it) === 0 && itemTotal(it) === 0).forEach((it) => {
      const below = b.items.filter((x) => x !== it && x.code.startsWith(it.code + '.') && isLeaf(b, x));
      if (!below.length) return;
      it.amount = round2(below.reduce((sum, x) => sum + Number(x.amount || 0), 0));
      it.vat = round2(below.reduce((sum, x) => sum + Number(x.vat || 0), 0));
    });
  }

  function migrate(d) {
    renameCompany(d, 'PSL', 'PBI');
    ensureMaster(d);
    d.changes = d.changes || [];
    d.log = d.log || [];
    (d.budgets || []).forEach((b) => {
      rollupCbsMain(b);
      b.state = b.state || 'active';
      b.structure = b.structure || 'items';
      b.history = b.history || [];
      b.attachments = b.attachments || [];
      b.revisions = b.revisions || [];
    });
    (d.requests || []).forEach((r) => {
      if (r.lines && r.type === 'CBS' && !r.useType) upgradeCbsRequest(r);
      // Memo ทำครั้งเดียวตอนขอเปิดใช้งบ: คำขอเบิกที่ค้างรอ Memo ไว้ ส่งให้ผู้คุมงบตรวจได้เลย
      if (r.status === 'memo') {
        r.status = 'pending';
        delete r.memo;
        delete r.memoParties;
        r.steps = [{ key: 'ctl', label: 'ผู้คุมงบตรวจสอบ', role: 'controller', status: 'waiting' }];
      }
      if (r.lines) return;
      const acc = r.accounting || {};
      r.lines = [{
        itemId: r.itemId, description: r.description || '', amountBeforeVat: r.amountBeforeVat, vat: r.vat, amount: r.amount,
        glCode: r.type === 'CBS' ? acc.glCode || '' : undefined, glName: r.type === 'CBS' ? acc.glName || '' : undefined
      }];
      if (r.type === 'CAPEX') {
        const fin = r.finance || {};
        r.paymentTerms = r.installment || '';
        r.payments = [];
        if (r.status === 'approved' && (fin.deliveryDate || fin.paymentDueDate || acc.updatedAt)) {
          r.payments.push({
            id: 'p' + r.id, no: 1, label: r.installment || 'งวดที่ 1', deliveryDate: fin.deliveryDate || '', dueDate: fin.paymentDueDate || '',
            amountBeforeVat: r.amountBeforeVat, vat: r.vat, amount: r.amount, at: r.approvedAt, by: 'fin1',
            asset: acc.assetAmount, expense: acc.expenseAmount, acctAt: acc.updatedAt, acctBy: acc.updatedBy
          });
        }
      }
      delete r.description; delete r.installment; delete r.finance;
      if (r.type === 'CAPEX') delete r.accounting;
    });
    return d;
  }

  let db;
  /** ผู้ใช้ที่ล็อกอินอยู่ ('' = ยังไม่ได้ล็อกอิน) — โหมดทดลองเก็บ id ไว้ในเบราว์เซอร์ */
  let currentUserId = '';
  try { currentUserId = localStorage.getItem(DB_KEY + '.user') || ''; } catch (e) { /* ignore */ }

  // ================================================================ บัญชีผู้ใช้ + ล็อกอิน (โหมดทดลอง)
  //
  // ต้นแบบนี้ไม่มีเซิร์ฟเวอร์ จึงเก็บบัญชีในเบราว์เซอร์ (localStorage คีย์ procurement.v5.users) และเก็บรหัสผ่านเป็น hash (PBKDF2-SHA256 + salt)
  // **ไม่ปลอดภัยจริง** (ใครแก้ localStorage ได้ก็ข้ามได้) — ใช้ทดสอบขั้นตอนเท่านั้น ระบบจริงเปลี่ยนไปใช้ Supabase Auth (js/remote.js) โดยคงขั้นตอนเดิม:
  //   1) Admin เพิ่มอีเมลพร้อมข้อมูลบัญชี (สถานะ "รอตั้งรหัสผ่าน")  2) ผู้ใช้ตั้งรหัสผ่านเองครั้งแรก  3) ลืมรหัสผ่าน → แจ้ง Admin รีเซ็ต → ผู้ใช้ตั้งรหัสผ่านใหม่
  //
  // บัญชี: { id, email, name, title(ตำแหน่ง), department(หน่วยงาน), company(บริษัท), role, active, mustSetPassword, pwHash, pwSalt,
  //          createdAt, createdBy, lastLoginAt, passwordChangedAt, resetRequestedAt, resetAt, resetBy, failCount, lockedUntil }
  const USERS_KEY = DB_KEY + '.users';
  const PW_MIN = 8;
  const PW_ITER = 100000;
  const LOCK_AFTER = 5; // ใส่รหัสผิดติดกันกี่ครั้งจึงพักการล็อกอิน
  const LOCK_MS = 30000;
  const normEmail = (e) => String(e || '').trim().toLowerCase();
  const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
  function loadUsers() {
    let list = null;
    try { list = JSON.parse(localStorage.getItem(USERS_KEY) || 'null'); } catch (e) { list = null; }
    if (!Array.isArray(list) || !list.length) {
      list = DEMO_USERS.map((x) => Object.assign({ active: true, mustSetPassword: true, pwHash: '', pwSalt: '', createdAt: '' }, x));
    }
    // บัญชีตัวอย่างที่บันทึกไว้ก่อนมีขอบเขตบริษัท: เติมค่าตั้งต้น และเพิ่มบัญชีตัวอย่างใหม่ (ไม่ทับข้อมูลที่ Admin แก้แล้ว)
    DEMO_USERS.forEach((d) => {
      const cur = list.find((x) => x.id === d.id);
      if (!cur) list.push(Object.assign({ active: true, mustSetPassword: true, pwHash: '', pwSalt: '', createdAt: '' }, d));
      else if (!Array.isArray(cur.companies) && d.companies) cur.companies = d.companies.slice();
    });
    return list;
  }
  function saveUsers() {
    if (AUTH_REMOTE) return true; // บัญชีอยู่บนเซิร์ฟเวอร์
    try { localStorage.setItem(USERS_KEY, JSON.stringify(USERS)); return true; } catch (e) { alert('บันทึกบัญชีผู้ใช้ไม่สำเร็จ (พื้นที่เบราว์เซอร์เต็ม)'); return false; }
  }
  if (!REMOTE && !AUTH_REMOTE) USERS = loadUsers();
  const accountByEmail = (e) => USERS.find((u) => normEmail(u.email) === normEmail(e));
  const b64 = (buf) => btoa(String.fromCharCode.apply(null, Array.from(new Uint8Array(buf))));
  const unb64 = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
  async function hashPassword(password, saltB64) {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
    return b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: unb64(saltB64), iterations: PW_ITER, hash: 'SHA-256' }, key, 256));
  }
  const newSalt = () => b64(crypto.getRandomValues(new Uint8Array(16)));
  /** เงื่อนไขรหัสผ่าน: อย่างน้อย 8 ตัว มีทั้งตัวอักษรและตัวเลข และไม่ซ้ำกับอีเมล — คืนข้อความผิดพลาด หรือ '' ถ้าผ่าน */
  function passwordProblem(pw, email) {
    if (String(pw).length < PW_MIN) return 'รหัสผ่านต้องยาวอย่างน้อย ' + PW_MIN + ' ตัวอักษร';
    if (!/[A-Za-z\u0E00-\u0E7F]/.test(pw) || !/\d/.test(pw)) return 'รหัสผ่านต้องมีทั้งตัวอักษรและตัวเลข';
    if (email && normEmail(pw) === normEmail(email)) return 'รหัสผ่านต้องไม่ซ้ำกับอีเมล';
    return '';
  }
  const authLog = (u, action, detail) => {
    if (AUTH_REMOTE) return; // โหมด Supabase: บัญชีและ Log อยู่บนเซิร์ฟเวอร์
    // ล็อกอิน/ตั้งรหัสผ่านเกิดก่อนมีผู้ใช้ปัจจุบัน — บันทึกในข้อมูลหลักด้วย id ของบัญชีนั้น
    try {
      const d = db || load();
      d.log = d.log || [];
      d.log.push({ at: new Date().toISOString(), by: u ? u.id : '', action, ref: u ? u.email : '', detail: detail || '' });
      localStorage.setItem(DB_KEY, JSON.stringify(d));
    } catch (e) { /* ignore */ }
  };

  /** ล็อกอินด้วยอีเมล + รหัสผ่าน → { user } หรือ { error: 'invalid' | 'locked' | 'inactive' | 'needs_password', message } */
  async function authLogin(email, password) {
    const u = accountByEmail(email);
    const bad = { error: 'invalid', message: 'อีเมลหรือรหัสผ่านไม่ถูกต้อง' };
    if (!u) return bad;
    if (u.lockedUntil && Date.now() < u.lockedUntil) return { error: 'locked', message: 'ใส่รหัสผ่านผิดหลายครั้ง กรุณารอสักครู่แล้วลองใหม่' };
    if (u.active === false) return { error: 'inactive', message: 'บัญชีนี้ถูกปิดการใช้งาน กรุณาติดต่อผู้ดูแลระบบ' };
    if (u.mustSetPassword || !u.pwHash) return { error: 'needs_password', message: 'บัญชีนี้ยังไม่ได้ตั้งรหัสผ่าน (หรือผู้ดูแลระบบรีเซ็ตให้แล้ว) — ตั้งรหัสผ่านใหม่ได้เลย' };
    const h = await hashPassword(password, u.pwSalt);
    if (h !== u.pwHash) {
      u.failCount = (u.failCount || 0) + 1;
      if (u.failCount >= LOCK_AFTER) { u.lockedUntil = Date.now() + LOCK_MS; u.failCount = 0; }
      saveUsers();
      return bad;
    }
    u.failCount = 0; u.lockedUntil = 0; u.lastLoginAt = new Date().toISOString();
    saveUsers();
    authLog(u, 'เข้าสู่ระบบ', '');
    return { user: u };
  }
  /** ตั้งรหัสผ่านเอง (ครั้งแรก หรือหลัง Admin รีเซ็ต) — ทำได้เฉพาะบัญชีที่อยู่ในสถานะ "รอตั้งรหัสผ่าน" */
  async function authSetPassword(email, password) {
    const u = accountByEmail(email);
    if (!u || u.active === false) return { error: 'invalid', message: 'ไม่พบอีเมลนี้ในระบบ — ให้ผู้ดูแลระบบเพิ่มอีเมลของคุณก่อน' };
    if (!u.mustSetPassword && u.pwHash) return { error: 'has_password', message: 'บัญชีนี้ตั้งรหัสผ่านแล้ว — ถ้าลืมรหัสผ่าน ให้แจ้งผู้ดูแลระบบรีเซ็ตให้ก่อน' };
    const problem = passwordProblem(password, email);
    if (problem) return { error: 'weak', message: problem };
    u.pwSalt = newSalt();
    u.pwHash = await hashPassword(password, u.pwSalt);
    Object.assign(u, { mustSetPassword: false, passwordChangedAt: new Date().toISOString(), resetRequestedAt: '', failCount: 0, lockedUntil: 0, lastLoginAt: new Date().toISOString() });
    saveUsers();
    authLog(u, 'ตั้งรหัสผ่าน', '');
    return { user: u };
  }
  /** เปลี่ยนรหัสผ่านของตัวเอง (ต้องใส่รหัสผ่านเดิม) */
  async function authChangePassword(u, current, next) {
    if (AUTH_REMOTE) {
      try { await window.RemoteApi.signIn(u.email, current); } catch (e) { return { error: 'invalid', message: 'รหัสผ่านเดิมไม่ถูกต้อง' }; }
      const pr = passwordProblem(next, u.email);
      if (pr) return { error: 'weak', message: pr };
      if (next === current) return { error: 'same', message: 'รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสผ่านเดิม' };
      try { await window.RemoteApi.updatePassword(next); } catch (e) { return { error: 'weak', message: e.message }; }
      return { user: u };
    }
    if (await hashPassword(current, u.pwSalt) !== u.pwHash) return { error: 'invalid', message: 'รหัสผ่านเดิมไม่ถูกต้อง' };
    const problem = passwordProblem(next, u.email);
    if (problem) return { error: 'weak', message: problem };
    if (next === current) return { error: 'same', message: 'รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสผ่านเดิม' };
    u.pwSalt = newSalt();
    u.pwHash = await hashPassword(next, u.pwSalt);
    u.passwordChangedAt = new Date().toISOString();
    saveUsers();
    authLog(u, 'เปลี่ยนรหัสผ่าน', '');
    return { user: u };
  }
  /** ลืมรหัสผ่าน: ผู้ใช้แจ้งขอให้ Admin รีเซ็ต (ทำเครื่องหมายบนบัญชี — ตอบเหมือนกันไม่ว่ามีอีเมลนี้หรือไม่) */
  function authRequestReset(email) {
    const u = accountByEmail(email);
    if (u && u.active !== false) {
      u.resetRequestedAt = new Date().toISOString();
      saveUsers();
      authLog(u, 'ขอรีเซ็ตรหัสผ่าน', '');
    }
    return true;
  }

  // ---- ฟังก์ชันสำหรับหน้า Admin (ต้องมีสิทธิ์ user.manage) ----------------------------------
  const requireUserManage = () => { if (!can('user.manage')) throw new Error('ไม่มีสิทธิ์จัดการผู้ใช้'); };
  const nextUserId = () => { let n = USERS.length + 1; while (USERS.some((u) => u.id === 'u' + n)) n += 1; return 'u' + n; };
  /** บทบาททั้งหมดของผู้ใช้ (1 คนมีได้หลายบทบาท — สิทธิ์รวมกัน · บทบาทแรก = บทบาทหลัก) */
  const rolesOf = (u) => (!u ? [] : Array.isArray(u.roles) && u.roles.length ? u.roles : (u.role ? [u.role] : []));
  /** หน่วยงานทั้งหมดของผู้ใช้ (Business มี 1 หน่วยงาน · ธุรการที่ Admin ตั้งให้มีได้หลายหน่วยงาน · หน่วยงานแรก = หน่วยงานหลัก) */
  const deptsOf = (u) => (!u ? [] : Array.isArray(u.departments) && u.departments.length ? u.departments : (u.department ? [u.department] : []));
  const accountClean = (f) => {
    const departments = uniq((Array.isArray(f.departments) ? f.departments : [f.department]).map((k) => String(k || '').trim()).filter(Boolean));
    const roles = uniq((Array.isArray(f.roles) && f.roles.length ? f.roles : [f.role]).map((k) => String(k || '').trim()).filter(Boolean));
    return {
    email: normEmail(f.email), name: String(f.name || '').trim(), title: String(f.title || '').trim(),
    department: departments[0] || '', departments, company: String(f.company || '').trim(), role: roles[0] || '', roles,
    // บริษัทที่ดูงบ/งานได้ (ผู้คุมงบ / จัดซื้อ) — ไม่ส่งมา = คงค่าเดิม
    companies: Array.isArray(f.companies) ? uniq(f.companies.map((c) => String(c).trim()).filter(Boolean)) : undefined
    };
  };
  function accountProblem(a, ignoreId) {
    if (!validEmail(a.email)) return 'รูปแบบอีเมลไม่ถูกต้อง';
    if (USERS.some((u) => u.id !== ignoreId && normEmail(u.email) === a.email)) return 'อีเมลนี้มีอยู่ในระบบแล้ว';
    if (!a.name) return 'กรุณาระบุชื่อ';
    if (!a.roles.length) return 'กรุณาเลือกบทบาทอย่างน้อย 1 บทบาท';
    return '';
  }
  /** เพิ่มบัญชี: Admin ใส่อีเมล + ข้อมูลบัญชี — ผู้ใช้ตั้งรหัสผ่านเอง (สถานะเริ่มต้น "รอตั้งรหัสผ่าน") */
  function accountCreate(f) {
    requireUserManage();
    if (AUTH_REMOTE) return remoteAccountCreate(f);
    const a = accountClean(f);
    const problem = accountProblem(a, '');
    if (problem) throw new Error(problem);
    if (a.companies === undefined) a.companies = a.company ? [a.company] : [];
    const u = Object.assign({ id: nextUserId(), active: true, mustSetPassword: true, pwHash: '', pwSalt: '', createdAt: new Date().toISOString(), createdBy: me().id }, a);
    USERS.push(u);
    saveUsers();
    logAction('เพิ่มบัญชีผู้ใช้', u.email, u.name + ' · ' + roleLabel(u));
    save();
    return u;
  }
  /** แก้ข้อมูลบัญชี (อีเมล ชื่อ ตำแหน่ง หน่วยงาน บริษัท บทบาท) */
  function accountUpdate(id, f) {
    requireUserManage();
    if (AUTH_REMOTE) return remoteAccountUpdate(id, f);
    const u = user(id);
    if (!u) throw new Error('ไม่พบบัญชี');
    const a = accountClean(Object.assign({}, u, f));
    const problem = accountProblem(a, id);
    if (problem) throw new Error(problem);
    if (a.companies === undefined) delete a.companies;
    Object.assign(u, a);
    saveUsers();
    logAction('แก้ไขบัญชีผู้ใช้', u.email, u.name);
    save();
    return u;
  }
  /** เปิด / ปิดการใช้งานบัญชี (ปิดแล้วล็อกอินไม่ได้ และถูกออกจากระบบทันที) — ปิดบัญชีตัวเองไม่ได้ */
  function accountSetActive(id, active) {
    requireUserManage();
    if (AUTH_REMOTE) return remoteAccountSetActive(id, active);
    const u = user(id);
    if (!u) throw new Error('ไม่พบบัญชี');
    if (id === me().id && !active) throw new Error('ปิดบัญชีของตัวเองไม่ได้');
    u.active = !!active;
    saveUsers();
    logAction(active ? 'เปิดใช้งานบัญชี' : 'ปิดการใช้งานบัญชี', u.email, u.name);
    save();
    return u;
  }
  /** รีเซ็ตรหัสผ่าน: ล้างรหัสผ่านเดิม → ผู้ใช้เข้าหน้า "ตั้งรหัสผ่าน" แล้วกรอกอีเมลเพื่อตั้งรหัสผ่านใหม่เอง (Admin ไม่เห็น / ไม่ตั้งรหัสผ่านให้) */
  function accountResetPassword(id) {
    requireUserManage();
    if (AUTH_REMOTE) return remoteAccountReset(id);
    const u = user(id);
    if (!u) throw new Error('ไม่พบบัญชี');
    Object.assign(u, { pwHash: '', pwSalt: '', mustSetPassword: true, resetAt: new Date().toISOString(), resetBy: me().id, resetRequestedAt: '', failCount: 0, lockedUntil: 0 });
    saveUsers();
    logAction('รีเซ็ตรหัสผ่าน', u.email, u.name);
    save();
    return u;
  }

  // ---- โหมด Supabase (เฟส 1): บัญชีและบทบาทอยู่บนเซิร์ฟเวอร์ ----------------------------------------
  // ---- ข้อมูลหลักบนเซิร์ฟเวอร์ (เฟส 2): โหมด Supabase เก็บกลาง ทุกคนเห็นชุดเดียวกัน · key = รายการใน MASTER_NAV
  let masterMeta = {};            // key → updatedAt ล่าสุดจากเซิร์ฟเวอร์ (ใช้กันบันทึกทับกัน) · null = เซิร์ฟเวอร์ยังไม่มีรายการนี้
  let masterOnline = false;       // โหลดจากเซิร์ฟเวอร์สำเร็จหรือยัง (false = ใช้ค่าในเครื่อง ยังไม่ได้รันสคริปต์ล่าสุด หรือออฟไลน์)
  let masterError = '';
  /**
   * โหลดข้อมูลหลักจากเซิร์ฟเวอร์มาแทนค่าในเครื่อง · รายการที่เซิร์ฟเวอร์ยังไม่มี = ใช้ค่าตั้งต้น และถ้าเป็นผู้จัดการข้อมูลหลัก
   * จะบันทึกค่าปัจจุบันขึ้นไปเป็นต้นฉบับ (ครั้งเดียว) · คืน true ถ้าข้อมูลที่แสดงเปลี่ยน · ข้อผิดพลาดอื่นนอกจากหมดเวลาล็อกอินไม่ทำให้ระบบหยุด
   */
  async function loadRemoteMaster() {
    if (!AUTH_REMOTE) return false;
    const before = JSON.stringify(db.master);
    let g;
    try {
      g = await window.RemoteApi.v2MasterGet();
    } catch (e) {
      if (e && e.code === 'AUTH') throw e;
      masterOnline = false;
      masterError = (e && e.message) || 'โหลดข้อมูลหลักจากเซิร์ฟเวอร์ไม่ได้';
      return false;
    }
    masterOnline = true;
    masterError = '';
    g = g || {};
    MASTER_SECTIONS.map((x) => x.key).forEach((k) => {
      if (g[k] && Array.isArray(g[k].items)) { db.master[k] = g[k].items; masterMeta[k] = g[k].updatedAt || null; } else masterMeta[k] = null;
    });
    db = ensureMaster(db);
    if (can('master.manage')) {
      for (const k of MASTER_SECTIONS.map((x) => x.key)) {
        if (masterMeta[k] !== null) continue;
        try {
          const r = await window.RemoteApi.v2MasterSave(k, db.master[k], null);
          masterMeta[k] = r.updatedAt;
        } catch (e) {
          if (e && e.code === 'AUTH') throw e;
          console.warn('บันทึกข้อมูลหลักตั้งต้นขึ้นเซิร์ฟเวอร์ไม่สำเร็จ', k, e && e.message);
        }
      }
    }
    save();
    return JSON.stringify(db.master) !== before;
  }

  let accountsReady = false; // โหมด Supabase: โหลดบัญชี/บทบาทของผู้ใช้ที่ล็อกอินแล้ว
  let remotePermCatalog = null; // สิทธิ์ที่ฐานข้อมูลรู้จัก (ถ้าฐานข้อมูลยังเป็นเวอร์ชันเก่า สิทธิ์ใหม่จะถูกทิ้งตอนบันทึก)
  const remoteRoleSys = {};  // roleKey → true ถ้าเป็นบทบาทตั้งต้นของระบบ (ลบไม่ได้)
  const profileToUser = (p) => Object.assign({}, p, {
    company: p.company || '', companies: Array.isArray(p.companies) ? p.companies : [],
    pwHash: 'x', passwordChangedAt: p.passwordSetAt || '',
    mustSetPassword: !p.passwordSetAt
  });
  async function loadRemoteRoles() {
    const r = await window.RemoteApi.v2ListRoles();
    remotePermCatalog = Array.isArray(r.catalog) ? r.catalog.slice() : null;
    Object.keys(DEMO_ROLE_PERMS).forEach((k) => { delete DEMO_ROLE_PERMS[k]; });
    Object.keys(remoteRoleSys).forEach((k) => { delete remoteRoleSys[k]; });
    r.roles.forEach((x) => { DEMO_ROLE_PERMS[x.key] = x.permissions.slice(); ROLE_LABEL[x.key] = x.name; remoteRoleSys[x.key] = !!x.isSystem; });
  }
  async function refreshAccounts() {
    const list = await (can('user.manage') ? window.RemoteApi.v2ListUsers() : window.RemoteApi.v2Directory());
    const mine = USERS.find((u) => u.id === currentUserId);
    USERS = list.map(profileToUser);
    // รายชื่อ directory ไม่มีอีเมล — คงข้อมูลของตัวเอง (อีเมล ฯลฯ) จากโปรไฟล์ที่ได้ตอนเข้าสู่ระบบ
    if (mine) { const i = USERS.findIndex((u) => u.id === mine.id); if (i < 0) USERS.push(mine); else USERS[i] = Object.assign({}, USERS[i], mine.email ? { email: mine.email } : {}); }
  }
  async function remoteAccountCreate(f) {
    const a = accountClean(f);
    const problem = accountProblem(a, '');
    if (problem) throw new Error(problem);
    const r = await window.RemoteApi.adminUsers({ action: 'create', email: a.email, name: a.name, title: a.title, department: a.department, departments: a.departments, company: a.company, companies: a.companies, roles: a.roles });
    logAction('เพิ่มบัญชีผู้ใช้', a.email, a.name + ' · ' + a.roles.map((k) => ROLE_LABEL[k] || k).join(', '));
    save();
    await refreshAccounts();
    return profileToUser(r.user);
  }
  async function remoteAccountUpdate(id, f) {
    const u = user(id);
    if (!u) throw new Error('ไม่พบบัญชี');
    const a = accountClean(Object.assign({}, u, f, { email: u.email })); // อีเมลเปลี่ยนไม่ได้ (ผูกกับบัญชีล็อกอิน)
    if (!a.name) throw new Error('กรุณาระบุชื่อ');
    if (!a.roles.length) throw new Error('กรุณาเลือกบทบาทอย่างน้อย 1 บทบาท');
    await window.RemoteApi.v2UpdateUser({ id, name: a.name, title: a.title, department: a.department, departments: a.departments, company: a.company, companies: a.companies || [], roles: a.roles });
    logAction('แก้ไขบัญชีผู้ใช้', u.email, a.name);
    save();
    await refreshAccounts();
    return user(id);
  }
  async function remoteAccountSetActive(id, active) {
    const u = user(id);
    if (!u) throw new Error('ไม่พบบัญชี');
    if (id === me().id && !active) throw new Error('ปิดบัญชีของตัวเองไม่ได้');
    await window.RemoteApi.adminUsers({ action: 'set_active', id, active: !!active });
    logAction(active ? 'เปิดใช้งานบัญชี' : 'ปิดการใช้งานบัญชี', u.email, u.name);
    save();
    await refreshAccounts();
    return user(id);
  }
  async function remoteAccountReset(id) {
    const u = user(id);
    if (!u) throw new Error('ไม่พบบัญชี');
    await window.RemoteApi.adminUsers({ action: 'reset', id });
    logAction('รีเซ็ตรหัสผ่าน', u.email, u.name);
    save();
    await refreshAccounts();
    return user(id);
  }
  /** สถานะบัญชีสำหรับแสดงผล */
  function accountState(u) {
    if (u.active === false) return { key: 'inactive', label: 'ปิดการใช้งาน' };
    if (u.mustSetPassword || !u.pwHash) return { key: 'pending', label: u.resetAt && !u.passwordChangedAt ? 'รอตั้งรหัสผ่านใหม่ (รีเซ็ตแล้ว)' : u.resetAt && u.resetAt > (u.passwordChangedAt || '') ? 'รอตั้งรหัสผ่านใหม่ (รีเซ็ตแล้ว)' : 'รอตั้งรหัสผ่าน' };
    if (u.resetRequestedAt) return { key: 'reset_requested', label: 'ขอรีเซ็ตรหัสผ่าน' };
    return { key: 'ok', label: 'ใช้งานได้' };
  }
  /** รายชื่อสำหรับเลือก / แท็กงานถึงคน: ผู้ใช้ที่เปิดใช้งาน พร้อมตำแหน่ง หน่วยงาน บริษัท (filter: ฟังก์ชันกรองเพิ่มได้) */
  const activeUsers = (filter) => USERS.filter((u) => u.active !== false && (!filter || filter(u)));
  const userLabel = (u) => { if (!u) return '-'; const c = userScopeClean(u); return u.name + (u.title ? ' — ' + u.title : '') + (c.departments.length || c.company ? ' · ' + [c.departments.join(', '), c.company].filter(Boolean).join(' / ') : ''); };
  const userOptions = (selectedId, filter) => '<option value="">— เลือก —</option>' + activeUsers(filter).map((u) => '<option value="' + esc(u.id) + '"' + (u.id === selectedId ? ' selected' : '') + '>' + esc(userLabel(u)) + '</option>').join('');
  // เปิดให้หน้า Admin / ชุดทดสอบเรียกใช้ (ทุกฟังก์ชันตรวจสิทธิ์ user.manage เอง)
  window.AppAccounts = { list: () => USERS.slice(), create: accountCreate, update: accountUpdate, setActive: accountSetActive, resetPassword: accountResetPassword, state: accountState };

  // ---- บทบาทและสิทธิ์ (โหมดทดลอง ต้องมีสิทธิ์ user.manage) ----------------------------------------
  /** บันทึกสิทธิ์ของบทบาท: map = { roleKey: [permKey, ...] } (บทบาท admin ต้องมี user.manage เสมอ) */
  function rolesSavePerms(map, names) {
    requireUserManage();
    names = names || {};
    const nm = {};
    Object.keys(map).forEach((k) => { if (DEMO_ROLE_PERMS[k]) nm[k] = String(names[k] != null ? names[k] : ROLE_LABEL[k] || k).trim(); });
    const seen = {};
    Object.keys(DEMO_ROLE_PERMS).forEach((k) => {
      const n = nm[k] != null ? nm[k] : String(ROLE_LABEL[k] || k).trim();
      if (!n) throw new Error('กรุณาระบุชื่อบทบาท');
      if (seen[n]) throw new Error('มีบทบาทชื่อ "' + n + '" อยู่แล้ว');
      seen[n] = true;
    });
    if (AUTH_REMOTE) return remoteRolesSave(map, nm);
    Object.keys(map).forEach((k) => {
      if (!DEMO_ROLE_PERMS[k]) return;
      const perms = PERMISSIONS.map((p) => p.key).filter((x) => map[k].includes(x));
      if (k === 'admin' && !perms.includes('user.manage')) perms.push('user.manage');
      DEMO_ROLE_PERMS[k] = perms;
      ROLE_LABEL[k] = nm[k];
    });
    saveRoles();
    logAction('แก้สิทธิ์ของบทบาท', '', Object.keys(map).map((k) => ROLE_LABEL[k] || k).join(', '));
    save();
  }
  function rolesCreate(name) {
    requireUserManage();
    if (AUTH_REMOTE) return remoteRolesCreate(name);
    const n = String(name || '').trim();
    if (!n) throw new Error('กรุณาระบุชื่อบทบาท');
    if (Object.keys(ROLE_LABEL).some((k) => DEMO_ROLE_PERMS[k] && ROLE_LABEL[k] === n)) throw new Error('มีบทบาทชื่อนี้แล้ว');
    let i = 1; while (DEMO_ROLE_PERMS['role' + i]) i += 1;
    const key = 'role' + i;
    DEMO_ROLE_PERMS[key] = [];
    ROLE_LABEL[key] = n;
    saveRoles();
    logAction('สร้างบทบาท', key, n);
    save();
    return key;
  }
  function rolesRemove(key) {
    requireUserManage();
    if (AUTH_REMOTE) return remoteRolesRemove(key);
    if (BUILTIN_ROLES.includes(key) || !DEMO_ROLE_PERMS[key]) throw new Error('ลบได้เฉพาะบทบาทที่สร้างเพิ่ม');
    if (USERS.some((u) => rolesOf(u).includes(key))) throw new Error('ยังมีผู้ใช้ใช้บทบาทนี้อยู่ ย้ายผู้ใช้ไปบทบาทอื่นก่อน');
    const n = ROLE_LABEL[key];
    delete DEMO_ROLE_PERMS[key];
    delete ROLE_LABEL[key];
    saveRoles();
    logAction('ลบบทบาท', key, n);
    save();
  }
  /** คืนสิทธิ์ของบทบาทตั้งต้นเป็นค่าเริ่มต้น (บทบาทที่สร้างเพิ่มไม่ถูกแตะ) */
  function rolesReset() {
    requireUserManage();
    if (AUTH_REMOTE) throw new Error('โหมดเซิร์ฟเวอร์ไม่มีค่าเริ่มต้นให้คืน — ติ๊กสิทธิ์แล้วบันทึกเอง');
    BUILTIN_ROLES.forEach((k) => { DEMO_ROLE_PERMS[k] = DEFAULT_ROLE_PERMS[k].slice(); ROLE_LABEL[k] = DEFAULT_ROLE_LABEL[k]; });
    saveRoles();
    logAction('คืนค่าเริ่มต้นสิทธิ์ของบทบาท', '', '');
    save();
  }
  const isSystemRole = (k) => (AUTH_REMOTE ? !!remoteRoleSys[k] : BUILTIN_ROLES.includes(k));
  async function remoteRolesSave(map, nm) {
    for (const k of Object.keys(map)) {
      if (!DEMO_ROLE_PERMS[k]) continue;
      const perms = PERMISSIONS.map((p) => p.key).filter((x) => map[k].includes(x));
      if (perms.join() === DEMO_ROLE_PERMS[k].join() && nm[k] === (ROLE_LABEL[k] || k)) continue;
      await window.RemoteApi.v2SaveRole({ key: k, name: nm[k], permissions: perms });
    }
    logAction('แก้สิทธิ์ของบทบาท', '', Object.keys(map).map((k) => ROLE_LABEL[k] || k).join(', '));
    save();
    await loadRemoteRoles();
  }
  async function remoteRolesCreate(name) {
    const n = String(name || '').trim();
    if (!n) throw new Error('กรุณาระบุชื่อบทบาท');
    if (Object.keys(DEMO_ROLE_PERMS).some((k) => ROLE_LABEL[k] === n)) throw new Error('มีบทบาทชื่อนี้แล้ว');
    let i = 1; while (DEMO_ROLE_PERMS['role' + i]) i += 1;
    await window.RemoteApi.v2SaveRole({ key: 'role' + i, name: n, permissions: [] });
    logAction('สร้างบทบาท', 'role' + i, n);
    save();
    await loadRemoteRoles();
    return 'role' + i;
  }
  async function remoteRolesRemove(key) {
    const n = ROLE_LABEL[key];
    await window.RemoteApi.v2DeleteRole(key);
    logAction('ลบบทบาท', key, n);
    save();
    await loadRemoteRoles();
  }
  window.AppRoles = { list: () => Object.keys(DEMO_ROLE_PERMS).map((k) => ({ key: k, name: ROLE_LABEL[k] || k, builtin: isSystemRole(k), perms: DEMO_ROLE_PERMS[k].slice() })), savePerms: rolesSavePerms, create: rolesCreate, remove: rolesRemove, reset: rolesReset };

  function save() {
    if (AUTH_REMOTE) { syncSchedule(); return true; } // โหมด Supabase: ส่งเอกสารที่เปลี่ยนไปเซิร์ฟเวอร์
    if (REMOTE) { console.error('save() ถูกเรียกในโหมด Supabase — ข้อมูลต้องบันทึกผ่านเซิร์ฟเวอร์'); return; }
    try {
      localStorage.setItem(DB_KEY, JSON.stringify(db));
      return true;
    } catch (e) {
      alert('พื้นที่เก็บข้อมูลในเบราว์เซอร์เต็ม (โหมดทดลองเก็บไฟล์แนบในเบราว์เซอร์) — ลบไฟล์แนบบางไฟล์ หรือล้างข้อมูลที่เมนูมุมขวาบน');
      return false;
    }
  }

  function nextId(prefix) {
    if (REMOTE || AUTH_REMOTE) {
      // โหมด Supabase: หลายคนสร้างรายการพร้อมกันได้ จึงใช้รหัสสุ่มแทนตัวนับในเครื่อง
      const a = new Uint8Array(6);
      window.crypto.getRandomValues(a);
      return prefix + Array.from(a, (x) => x.toString(36).padStart(2, '0')).join('').slice(0, 10);
    }
    db.seq.id += 1;
    return prefix + db.seq.id;
  }

  // ---- โหมด Supabase: โหลดข้อมูลจากเซิร์ฟเวอร์ และเรียกฟังก์ชันที่ตรวจสิทธิ์ฝั่งเซิร์ฟเวอร์
  let remoteSnapshot = '';
  let adminCounts = { pending: 0 }; // จำนวนผู้ใช้ที่รอกำหนดบทบาท (เห็นเฉพาะผู้ที่มีสิทธิ์จัดการผู้ใช้)

  async function reloadRemote() {
    const d = await window.RemoteApi.load();
    USERS = d.users || [];
    remoteMe = d.me;
    adminCounts = { pending: d.pendingUsers || 0 };
    db = ensureMaster({ seq: { req: 0, id: 0, doc: {} }, master: d.master || {}, budgets: d.budgets || [], requests: d.requests || [] });
    remoteSnapshot = JSON.stringify([USERS, db]);
  }

  /** เรียกเซิร์ฟเวอร์ ถ้าไม่สำเร็จแจ้งผู้ใช้ (หมดเวลา → กลับหน้าล็อกอิน) แล้วคืน null; สำเร็จคืน { value } */
  async function run(fn) {
    document.body.classList.add('busy');
    try {
      return { value: await fn() };
    } catch (e) {
      if (e && e.code === 'AUTH') signedOut('หมดเวลาเข้าใช้งาน กรุณาเข้าสู่ระบบใหม่');
      else alert((e && e.message) || 'ทำรายการไม่สำเร็จ');
      return null;
    } finally {
      document.body.classList.remove('busy');
    }
  }

  /** เรียกเซิร์ฟเวอร์แล้วโหลดข้อมูลใหม่ (หลังบันทึก) — คืน { value } หรือ null */
  async function runAndReload(fn) {
    const res = await run(fn);
    if (!res) return null;
    const re = await run(reloadRemote);
    return re ? res : null;
  }

  /**
   * เลขที่เอกสารที่ระบบออกให้: <ตัวย่อเอกสาร>-<ปี ค.ศ.>-<ลำดับ 4 หลัก> เริ่มนับ 0001 ใหม่ทุกปี
   * REQ คำขอเบิกใช้งบ · INC คำขอเพิ่มงบ · MEMO บันทึกข้อความ · CAPEX / OPEX ใบเบิกใช้งบ · TRF โยกงบ · DEC ลดงบ
   * (เลขที่ฝ่ายอื่นเป็นคนออก เช่น รหัสโครงการ / Item No. / PR / PO / เลขที่มติ / ใบเสร็จ ให้ผู้ใช้กรอกเอง)
   */
  function randomToken(len) {
    const a = new Uint8Array(len);
    window.crypto.getRandomValues(a);
    return Array.from(a, (x) => (x % 36).toString(36)).join('');
  }
  const DOC_PREFIX = { req: 'REQ', inc: 'INC', memo: 'MEMO', CAPEX: 'CAPEX', CBS: 'OPEX', trf: 'TRF', dec: 'DEC' };
  function usedNumbers() {
    const out = [];
    db.requests.forEach((r) => { out.push(r.no, r.docNo, r.memo && r.memo.no); });
    (db.changes || []).forEach((c) => out.push(c.no));
    db.budgets.forEach((b) => { (b.history || []).forEach((h) => out.push(h.ref)); if (b.openMemo) out.push(b.openMemo.no); });
    return out.filter(Boolean);
  }
  /**
   * เลขที่เอกสาร: ชนิด-บริษัท-[ประเภท]-ปี 2 หลัก-ลำดับ 3 หลัก (v37) — ตัวนับแยกตามบริษัท / ชนิด / ปี เริ่ม 001 ใหม่ทุกปี
   *   เช่น REQ-PCC-26-001 · CAPEX-PCC-26-001 · OPEX-PBI-26-014 · INC / TRF / DEC · MEMO-PCC-CA-26-001 (CA = CAPEX · OP = OPEX)
   * ลำดับเกิน 999 ในปีเดียวของบริษัทเดียวจะขยายเป็น 4 หลักเอง (1000) · ปี = ค.ศ. 2 หลัก (2026 → 26)
   * company = รหัสบริษัทของงบนั้น (เก็บเฉพาะ A-Z 0-9 พิมพ์ใหญ่ สูงสุด 12 ตัว) · sub = ตัวบอกประเภทของ Memo (CA / OP)
   * เลขที่ออกไปแล้วในรูปแบบเดิม (เช่น MEMO-CA-2026-0001) คงเดิม ไม่แก้
   */
  const noCo = (company) => String(company || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
  function nextNo(prefix, company, at, sub) {
    const yy = String(new Date(at || Date.now()).getFullYear()).slice(-2);
    const key = [prefix, noCo(company), sub, yy].filter(Boolean).join('-');
    // โหมด Supabase: เซิร์ฟเวอร์ออกเลขจริง (ไม่ซ้ำ ไม่มีช่องว่าง) ตอนบันทึก — ที่นี่ใส่ token ชั่วคราว แล้วเซิร์ฟเวอร์แทน
    if (AUTH_REMOTE) return '@@NO:' + key + ':' + randomToken(10) + '@@';
    const head = key + '-';
    db.seq.no = db.seq.no || {};
    // กันเลขซ้ำกับเลขที่มีอยู่แล้ว (เช่น ข้อมูลเดิม)
    const used = usedNumbers().filter((n) => String(n).startsWith(head)).map((n) => parseInt(String(n).slice(head.length), 10)).filter((n) => n > 0);
    const n = Math.max(db.seq.no[key] || 0, ...used, 0) + 1;
    db.seq.no[key] = n;
    return head + String(n).padStart(3, '0');
  }
  const nextReqNo = (company) => nextNo(DOC_PREFIX.req, company);
  /** Memo มีตัวบอกประเภท: MEMO-บริษัท-CA-ปี-ลำดับ (CAPEX) · MEMO-บริษัท-OP-ปี-ลำดับ (OPEX) — ตัวนับแยกกัน */
  const nextMemoNo = (type, company) => nextNo(DOC_PREFIX.memo, company, undefined, type === 'CBS' ? 'OP' : 'CA');
  const nextDocNo = (r, b, at) => nextNo(DOC_PREFIX[r.type] || 'DOC', b && b.company, at);

  // ---------------------------------------------------------------- helpers

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function money(n) {
    return Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  /** ยอดเงิน ถ้าติดลบแสดงเป็นสีแดง */
  function moneyCell(n) {
    return Number(n) < 0 ? '<span class="neg">' + money(n) + '</span>' : money(n);
  }

  function fmtDate(iso) {
    if (!iso) return '-';
    return new Date(iso).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' });
  }

  function fmtDay(iso) {
    if (!iso) return '-';
    return new Date(iso).toLocaleDateString('th-TH', { dateStyle: 'medium' });
  }

  const today = () => new Date().toISOString().slice(0, 10);
  function round2(n) { return Math.round(Number(n || 0) * 100) / 100; }

  const user = (id) => USERS.find((u) => u.id === id);
  const userName = (id) => (user(id) ? user(id).name : '-');
  /** เจ้าของงบ: ผู้ใช้ในระบบ หรือชื่อจากไฟล์ที่ Import (ยังไม่ผูกกับผู้ใช้ — ผู้คุมงบกำหนดทีหลังได้) */
  const ownerText = (b) => (b.ownerId ? userName(b.ownerId) : (b.ownerName || ''));
  const ownerLabel = (b) => (b.ownerId ? userName(b.ownerId) : (b.ownerName ? b.ownerName + ' (ยังไม่ผูกกับผู้ใช้)' : '-'));
  const me = () => (REMOTE ? remoteMe : (user(currentUserId) || USERS[0]));
  /**
   * สิทธิ์ของผู้ใช้ (รวมทุกบทบาท) · ธุรการ (business.proxy) ทำเอกสารแทน Business ได้ → ได้สิทธิ์ขอเบิก / ขอเพิ่มงบ (request.create) โดยอัตโนมัติ
   * (กันตั้งสิทธิ์บทบาทไม่ครบแล้วเมนูงบประมาณ / รายการเบิกหาย ทำเบิกใช้งบไม่ได้) — ฐานข้อมูลตรวจธุรการด้วย business.proxy อยู่แล้ว
   */
  const permsOf = (u) => {
    const base = (u && (u.perms || uniq(rolesOf(u).flatMap((k) => DEMO_ROLE_PERMS[k] || [])))) || [];
    return base.includes('business.proxy') && !base.includes('request.create') ? base.concat('request.create') : base;
  };
  const can = (perm) => permsOf(me()).includes(perm);
  /** เห็นงบและคำขอของทุกคน (สิทธิ์ดูทั้งหมด หรือสิทธิ์ที่ต้องทำงานกับเอกสารของคนอื่น) */
  /**
   * ขอบเขตบริษัทที่ดูได้: ผู้ใช้ที่เห็นงบทั้งหมดได้ (ผู้คุมงบ / จัดซื้อ ฯลฯ) เห็นเฉพาะงบของบริษัทใน companies ของบัญชี (ได้หลายบริษัท)
   * — เห็นทุกงานของบริษัทนั้นแม้ไม่ใช่ผู้รับผิดชอบ · บัญชีที่ไม่มี companies (เช่นโหมด Supabase ที่ฐานข้อมูลคุมสิทธิ์) และ Admin เห็นทุกบริษัท
   * · คืน null = ไม่จำกัด
   */
  const companyScope = () => { const u = me(); return Array.isArray(u.companies) && !can('scope.all_companies') && roleSeesWork(rolesOf(u)) ? u.companies : null; };
  const scopeOk = (company) => { const sc = companyScope(); return !sc || sc.includes(company); };
  const budgetScoped = (b) => !!b && scopeOk(b.company);
  /** สิทธิ์เลือกบริษัท / หน่วยงานของงบของเจ้าของงบ (Business): ที่ Admin ติ๊กให้ในหน้าผู้ใช้ · ยังไม่เคยกำหนด (ข้อมูลเก่า) = ไม่จำกัด · ผู้ดูงานทั้งบริษัท (ผู้คุมงบ ฯลฯ) ใช้ขอบเขตบริษัทเดิม */
  const ownerCompanies = (o) => (o && Array.isArray(o.companies) && o.companies.length && !roleSeesWork(rolesOf(o)) ? o.companies : null);
  const ownerDepts = (o) => (o && deptsOf(o).length ? deptsOf(o) : null);
  /** งบของเจ้าของงบนี้ใช้บริษัท / หน่วยงานนี้ได้ไหม (ตรงกับที่ฐานข้อมูลตรวจ) — คืนข้อความผิดพลาด หรือ '' ถ้าได้ */
  const ownerRightsError = (o, deptCode, company) => {
    const d = ownerDepts(o), c = ownerCompanies(o);
    if (o && d && deptCode && !d.includes(deptCode)) return 'หน่วยงาน "' + deptCode + '" ไม่อยู่ในสิทธิ์ของ ' + o.name + ' (มีสิทธิ์: ' + d.join(', ') + ') — เพิ่มสิทธิ์ที่หน้าผู้ใช้ก่อน';
    if (o && c && company && !c.includes(company)) return 'บริษัท ' + company + ' ไม่อยู่ในสิทธิ์ของ ' + o.name + ' (มีสิทธิ์: ' + c.join(', ') + ') — เพิ่มสิทธิ์ที่หน้าผู้ใช้ก่อน';
    return '';
  };
  const reqScoped = (r) => !!r && budgetScoped(budgetById(r.budgetId));
  const chgScoped = (c) => !!c && budgetScoped(budgetById(c.budgetId));
  const canViewAll = () => ['budget.view_all', 'budget.manage', 'budget.verify', 'request.decide', 'cut.record', 'po.record', 'gl.manage'].some(can);
  /**
   * ผู้ดูแบบสรุป (จัดซื้อ · บัญชี · Admin — ดูทั้งหมดได้แต่ไม่ได้จัดการงบ / ใบเบิก):
   * เห็นแค่ว่ามีงบอะไร วงเงิน ใช้ไป จองไว้ คงเหลือ (+ Item) ไม่เห็นรายการดำเนินการที่ไม่ใช่งานตัวเอง
   * (ฐานข้อมูลส่งใบเบิกให้แบบสรุปตัวเลข _redacted — ยกเว้นจัดซื้อเห็นใบ PR/PO ที่อนุมัติแล้วเต็มใบ)
   */
  const summaryViewer = () => canViewAll() && !['budget.view_detail', 'budget.manage', 'budget.verify', 'budget.adjust', 'request.decide', 'cut.record'].some(can);
  /** ใบเบิกทั้งหมดที่ใช้คำนวณยอดใช้ไป / จองไว้ (รวมใบแบบสรุปตัวเลขที่ไม่แสดงในรายการ) */
  const usageReqs = () => (db.reqUsage && db.reqUsage.length ? db.requests.concat(db.reqUsage) : db.requests);
  /** ธุรการ (business.proxy): ทำเอกสารแทน Business ได้ในบริษัทที่มีสิทธิ์ — เปิดใช้งบครั้งแรกทำไม่ได้ (ดู canOpenBudget) */
  const isProxy = () => can('business.proxy');
  /** ทำงานในนามเจ้าของงบ: เจ้าของงบเอง หรือธุรการในขอบเขตบริษัท */
  /**
   * ธุรการเห็น/ทำแทนตาม "หน่วยงาน" ที่ Admin กำหนดให้ (departments ของธุรการ — หลายหน่วยงานได้) — งบของหน่วยงานนั้นไม่ว่าบริษัทของงบจะเป็นบริษัทไหน
   * และเฉพาะงบที่เปิดใช้งานแล้ว (ฐานข้อมูลบังคับเหมือนกัน — v2_docs.department)
   */
  const proxyOf = (b) => !!b && isProxy() && isLive(b) && !!b.department && deptsOf(me()).includes(b.department);
  /** ธุรการล้วน (ไม่ได้ดูงานทั้งบริษัทด้วยบทบาทอื่น): สร้างงบเองไม่ได้ — ให้ Business เจ้าของงบสร้างและเปิดใช้งบเอง */
  const proxyOnly = () => isProxy() && !canViewAll();
  const actsFor = (b) => !!b && (b.ownerId === me().id || proxyOf(b));
  /**
   * Business เห็นงบ / ใบเบิก / คำขอเพิ่มงบของ "หน่วยงานเดียวกับตัวเอง" (v38 — อ่านอย่างเดียว ไม่ต้องเป็นเจ้าของงบ)
   * ส่วนการแก้ / ขอเบิก ยังเป็นของเจ้าของงบ (หรือธุรการ) ตาม actsFor — ฐานข้อมูลบังคับเหมือนกัน
   */
  const deptSees = (b) => !!b && !!b.department && (can('request.create') || can('budget.create')) && deptsOf(me()).includes(b.department);
  /** ผู้คุมงบ (ตรวจ / ยืนยันงบได้) ในบริษัทที่มีสิทธิ์ของงบที่เปิดใช้แล้ว — ช่วยบันทึก "เพิ่มงบ" แทนหน่วยงานได้ เมื่อหน่วยงานแจ้งผลที่อนุมัติแล้วมาทางผู้คุมงบ */
  const controllerOf = (b) => !!b && isLive(b) && can('budget.verify') && budgetScoped(b);
  const roleLabel = (u) => (u && (u.roleName || rolesOf(u).map((k) => ROLE_LABEL[k] || k).join(', '))) || '';
  /** เลือกเป็น Business เจ้าของงบได้: ต้องขอเบิกได้ และไม่ใช่ธุรการ (ธุรการเปิดใช้งบไม่ได้) */
  const canRequestUser = (x) => (x.canRequest !== undefined ? x.canRequest : permsOf(x).includes('request.create')) && !permsOf(x).includes('business.proxy');
  const budgetById = (id) => db.budgets.find((b) => b.id === id);
  /** รหัสโครงการซ้ำกับงบอื่นหรือไม่ — ต้องไม่ซ้ำกันทั้งระบบ (ทุกบริษัท · ไม่สนตัวพิมพ์ / ช่องว่างหัวท้าย · งบที่ยกเลิกไม่นับ) — ฐานข้อมูลตรวจซ้ำอีกชั้น */
  const codeTaken = (code, exceptId) => { const k = String(code || '').trim().toLowerCase(); return !!k && db.budgets.some((x) => x.id !== exceptId && x.state !== 'cancelled' && String(x.code || '').trim().toLowerCase() === k); };
  const requestById = (id) => db.requests.find((r) => r.id === id);
  const itemById = (b, id) => (b ? b.items.find((i) => i.id === id) : null);
  const uniq = (arr) => Array.from(new Set(arr));

  /** เรียงรหัสแบบ 1, 1.2, 1.10 */
  function compareCode(a, b) {
    const pa = String(a).split('.');
    const pb = String(b).split('.');
    for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
      if (pa[i] === undefined) return -1;
      if (pb[i] === undefined) return 1;
      const na = Number(pa[i]);
      const nb = Number(pb[i]);
      const c = !isNaN(na) && !isNaN(nb) ? na - nb : pa[i].localeCompare(pb[i]);
      if (c) return c;
    }
    return 0;
  }

  const itemTotal = (it) => round2(Number(it.amount || 0) + Number(it.vat || 0));
  const isLeaf = (b, it) => !b.items.some((x) => x !== it && x.code.startsWith(it.code + '.'));
  const leaves = (b) => b.items.filter((it) => isLeaf(b, it));
  const sortedItems = (b) => (b.type === 'CBS' ? b.items.slice().sort((x, y) => compareCode(x.code, y.code)) : b.items);
  const depth = (it) => String(it.code).split('.').length - 1;

  /** รหัสของรายการนี้และรายการย่อยทุกระดับ (CAPEX ไม่มีรายการย่อย = ตัวเอง) */
  function leafIdsUnder(b, it) {
    return b.items.filter((x) => x === it || x.code.startsWith(it.code + '.')).map((x) => x.id);
  }

  // ---- CBS: Item หลัก (1, 2, 3) มีวงเงินของตัวเอง · Item ย่อย (1.1, 2.1) กำหนดวงเงินหรือไม่ก็ได้ (กันส่วนหนึ่งจาก Item หลัก ไม่เกินยอด Item หลัก)
  const parentOf = (b, it) => b.items.filter((x) => x !== it && String(it.code).startsWith(x.code + '.')).sort((x, y) => y.code.length - x.code.length)[0] || null;
  const isMainItem = (b, it) => b.type !== 'CBS' || depth(it) === 0;
  const hasOwnBudget = (b, it) => isMainItem(b, it) || itemTotal(it) > 0;
  const childrenOf = (b, it) => b.items.filter((x) => parentOf(b, x) === it);
  /** รายการที่รวมเป็นยอดงบ: OPEX = Item หลัก · CAPEX = ทุกรายการย่อย */
  const ledgerItems = (b) => (b.type === 'CBS' ? b.items.filter((x) => isMainItem(b, x)) : leaves(b));
  /** Item ที่ถือวงเงินจริงของรายการนี้ (Item ย่อยที่ไม่กำหนดวงเงิน ใช้ของ Item แม่) */
  function budgetNodeOf(b, it) {
    let n = it;
    while (n && b.type === 'CBS' && !hasOwnBudget(b, n)) n = parentOf(b, n) || null;
    return n || it;
  }
  function rootOf(b, it) {
    let n = it;
    while (b.type === 'CBS' && parentOf(b, n)) n = parentOf(b, n);
    return n;
  }
  /** วงเงินที่จัดสรรให้ Item ย่อยแล้ว (Item ย่อยที่ไม่กำหนดวงเงินโปร่งใส: นับของรายการลูก) */
  function allocatedOf(b, it) {
    return round2(childrenOf(b, it).reduce((sum, c) => sum + (hasOwnBudget(b, c) ? itemTotal(c) : allocatedOf(b, c)), 0));
  }
  /** ตรวจว่าวงเงิน Item ย่อยรวมกันไม่เกิน Item แม่: คืนรายการข้อความผิดพลาด */
  function treeErrors(b) {
    const out = [];
    b.items.forEach((it) => {
      if (!hasOwnBudget(b, it)) return;
      const alloc = allocatedOf(b, it);
      if (alloc > itemTotal(it) + 0.005) out.push('วงเงิน Item ย่อยของ ' + it.code + ' รวม ' + money(alloc) + ' เกินวงเงิน Item ' + money(itemTotal(it)) + ' บาท');
    });
    return out;
  }

  function budgetTotal(b) {
    return round2(ledgerItems(b).reduce((s, i) => s + itemTotal(i), 0));
  }

  function snapshotItems(b) {
    return ledgerItems(b).map((i) => ({ code: i.code, name: i.name, total: itemTotal(i) }));
  }

  /**
   * ยอดงบของทั้งงบ หรือของรายการ (รวมรายการลูก)
   * approved = งบที่ได้รับ
   * used = ตัดงบแล้ว (ตามจังหวะตัดงบของแต่ละประเภทการใช้งบ ทั้ง CAPEX และ OPEX)
   * reserved = จองไว้ (รอผู้คุมงบตรวจสอบ หรือออกเอกสารแล้วแต่ยังไม่ตัดงบ) — ยังหักออกจากยอดคงเหลือเพื่อกันใช้ซ้ำ
   */
  function usage(b, itemId) {
    let ids = null;
    let approved;
    if (itemId) {
      const it0 = itemById(b, itemId);
      if (!it0) return { approved: 0, used: 0, reserved: 0, remaining: 0 };
      const it = budgetNodeOf(b, it0);
      ids = leafIdsUnder(b, it);
      approved = itemTotal(it);
    } else {
      approved = budgetTotal(b);
    }
    return usageCalc(b, ids, approved);
  }
  /** ยอดใช้ / จองของ Item และรายการย่อยทั้งหมดใต้ Item นั้น (ใช้แสดง Item ย่อยที่ไม่กำหนดวงเงิน) */
  function usageOwn(b, it) {
    const u = usageCalc(b, leafIdsUnder(b, it), itemTotal(it));
    return { used: u.used, reserved: u.reserved };
  }
  /** คงเหลือจริงของรายการที่เลือก = ต่ำสุดของ Item ที่มีวงเงินในสายเดียวกัน (เช่น Item ย่อยที่กำหนดวงเงิน และ Item หลัก) ไม่นับยอดที่ ownReq จองไว้เอง */
  function remainingFor(b, itemId, ownReq) {
    let it = itemById(b, itemId);
    if (!it) return 0;
    let best = Infinity;
    while (it) {
      if (hasOwnBudget(b, it)) {
        const own = ownReq && isReserving(ownReq) ? linesAmount(ownReq, leafIdsUnder(b, it)) : 0;
        best = Math.min(best, round2(usage(b, it.id).remaining + own));
      }
      it = b.type === 'CBS' ? parentOf(b, it) : null;
    }
    return best === Infinity ? 0 : best;
  }
  function usageCalc(b, ids, approved) {
    let used = 0;
    let reserved = 0;
    usageReqs().forEach((r) => {
      if (r.budgetId !== b.id || !['memo', 'pending', 'approved', 'closed'].includes(r.status)) return;
      const amt = linesAmount(r, ids);
      if (!amt) return;
      // ตัดงบตามรายการตัดงบจริงของแต่ละประเภท · ส่วนที่ยังไม่ตัดยังจองไว้ · ปิดยอดแล้วคืนส่วนต่าง
      // ใบที่มีหลายรายการต้นทุน (OPEX) แบ่งยอดที่ตัดตามสัดส่วนยอดของบรรทัดในรายการนั้น
      const cut = r.amount > 0 ? cutTotal(r) * (amt / r.amount) : 0;
      if (isReserving(r)) reserved += amt;
      else {
        used += cut;
        if (r.status === 'approved') reserved += Math.max(amt - cut, 0);
      }
    });
    used = round2(used);
    reserved = round2(reserved);
    return { approved, used, reserved, remaining: round2(approved - used - reserved) };
  }

  /** ส่วนของใบเบิกนี้ที่ทำให้งบ (ทั้งงบ) ถูกตัด / จองอยู่ — ใช้แยกใบนี้ออกเพื่อหา "คงเหลือก่อนรายการนี้" */
  function reqContrib(r) {
    if (!r || !['memo', 'pending', 'approved', 'closed'].includes(r.status) || !(r.amount > 0)) return { used: 0, reserved: 0 };
    if (isReserving(r)) return { used: 0, reserved: round2(r.amount) };
    const cut = cutTotal(r);
    return { used: round2(cut), reserved: r.status === 'approved' ? round2(Math.max(r.amount - cut, 0)) : 0 };
  }
  const kvList = (rows) => '<dl class="kv compact">' + rows.map((x) => '<dt>' + x[0] + '</dt><dd' + (x[2] ? ' class="' + x[2] + '"' : '') + '>' + x[1] + '</dd>').join('') + '</dl>';
  /**
   * สรุปงบของทั้งโครงการ สำหรับทุกหน้าที่เกี่ยวกับการใช้งบ / เพิ่มงบ (ทุกบทบาทเห็น): วงเงินทั้งหมด · ตัดแล้ว · จองไว้ · คงเหลือก่อนรายการนี้ · ยอดของรายการนี้ · ประมาณการคงเหลือหลังรายการ
   * o = { own: {used, reserved} (ส่วนของเอกสารนี้ที่นับอยู่แล้ว — แยกออก), total (วงเงินก่อนรายการนี้), totalAfter, label, amount, delta (บวก = คงเหลือเพิ่ม · ลบ = คงเหลือลด), afterLabel }
   */
  function budgetSummary(b, o) {
    const u = usage(b), own = o.own || { used: 0, reserved: 0 };
    const total = round2(o.total != null ? o.total : u.approved);
    const used = round2(u.used - own.used), other = round2(u.reserved - own.reserved);
    const before = round2(total - used - other);
    const rows = [['วงเงินงบทั้งหมด', moneyCell(total)]];
    if (o.totalAfter != null) rows.push(['วงเงินงบหลังเพิ่ม', moneyCell(o.totalAfter)]);
    rows.push(['ตัดงบแล้ว', moneyCell(used)], ['จองไว้ (รายการอื่นที่ยังไม่ตัดงบ)', moneyCell(other)], ['งบคงเหลือก่อนรายการนี้', moneyCell(before)],
      [o.label, moneyCell(o.amount)], [o.afterLabel, moneyCell(round2(before + o.delta)), 'big']);
    return kvList(rows);
  }

  /** ทั้ง CAPEX และ OPEX ต้องผ่านผู้คุมงบตรวจสอบก่อนออกใบเบิกใช้งบ */
  function stepsFor(budget) {
    return [{ key: 'ctl', label: 'ผู้คุมงบตรวจสอบ', role: 'controller', status: 'waiting' }];
  }

  /** คำขอที่ยังรอ (รอแนบ Memo / รอผู้คุมงบตรวจ) — ยอดทั้งใบยังจองไว้ */
  const isReserving = (r) => r.status === 'pending' || r.status === 'memo';
  const currentStep = (r) => (r.status === 'pending' ? r.steps.find((s) => s.status === 'waiting') : null);
  const canAct = (u, step) => !!step && (step.assignee === u.id || permsOf(u).includes('request.decide'));
  const stepAssigneeText = (step) => (step.assignee ? userName(step.assignee) : ROLE_LABEL[step.role]);
  const inbox = (u) => db.requests.filter((r) => reqScoped(r) && canAct(u, currentStep(r)));

  // ---- คำขอเบิก: 1 ใบมีได้หลายบรรทัด (CAPEX ทุกบรรทัดอยู่ใต้รายการย่อยเดียวกัน, OPEX แต่ละบรรทัดเลือกรายการต้นทุนเองได้)
  const lineTotal = (l) => round2(Number(l.amountBeforeVat || 0) + Number(l.vat || 0));
  /** ยอดของบรรทัดที่อยู่ในรายการ ids (null = ทุกบรรทัด) */
  const linesAmount = (r, ids) => round2(r.lines.filter((l) => !ids || ids.includes(l.itemId)).reduce((s, l) => s + l.amount, 0));
  const reqItemIds = (r) => uniq(r.lines.map((l) => l.itemId));
  const paidTotal = (r) => round2((r.payments || []).reduce((s, p) => s + p.amount, 0));
  /** แผนการจ่าย (CAPEX): { mode: 'single' | 'installments', installments: [{ pct, note }] } — คำขอเก่าใช้ข้อความ paymentTerms */
  const isInstallments = (r) => !!(r.paymentPlan && r.paymentPlan.mode === 'installments');
  function planText(r) {
    if (!r.paymentPlan) return r.paymentTerms || '';
    if (!isInstallments(r)) return 'จ่ายครั้งเดียว';
    return r.paymentPlan.installments.length + ' งวด: ' + r.paymentPlan.installments.map((x) => x.pct + '%').join(' / ');
  }
  /** ยอดของแต่ละงวดตามแผน (งวดสุดท้ายรับเศษให้รวมได้ยอดเต็มพอดี) */
  function planAmounts(total, pcts) {
    const out = pcts.map((p) => round2(total * Number(p || 0) / 100));
    const sumPct = round2(pcts.reduce((s, p) => s + Number(p || 0), 0));
    if (out.length && sumPct === 100) out[out.length - 1] = round2(total - out.slice(0, -1).reduce((s, x) => s + x, 0));
    return out;
  }
  function planDetailHtml(r) {
    if (!isInstallments(r)) return esc(planText(r));
    const amts = planAmounts(r.amount, r.paymentPlan.installments.map((x) => x.pct));
    return r.paymentPlan.installments.map((x, i) => 'งวดที่ ' + (i + 1) + ' · ' + x.pct + '% · ' + money(amts[i]) + ' บาท' +
      (x.note ? ' — ' + esc(x.note) : '')).join('<br>');
  }
  function reqSummary(r) {
    const first = r.lines[0] ? r.lines[0].description : '';
    return r.lines.length > 1 ? first + ' และอีก ' + (r.lines.length - 1) + ' รายการ' : first;
  }
  // ---- การตัดงบตามประเภทการใช้งบ (CAPEX และ OPEX)
  const cutTotal = (r) => round2((r.cuts || []).reduce((s, c) => s + Number(c.amount || 0), 0));
  /** ยอดที่ใบเบิกผูกกับงบ ("จอง + ตัดงบ") — ตรงกับ _v2_req_committed ในฐานข้อมูล:
   *  รอตรวจ = ยอดที่ขอ · ออกเอกสารแล้ว = ยอดที่ขอ หรือยอดตัดงบจริงถ้ามากกว่า · ปิดยอดแล้ว = ยอดตัดงบจริง · ส่งกลับ / ยกเลิก = 0 */
  const reqCommitted = (r) => (r.status === 'pending' || r.status === 'memo' ? Number(r.amount || 0)
    : r.status === 'approved' ? Math.max(Number(r.amount || 0), cutTotal(r)) : r.status === 'closed' ? cutTotal(r) : 0);
  /** ถ้าใบนี้ผูกงบเป็น newCommitted บาท แล้วรวมกับใบอื่นของงบเดียวกันเกินวงเงินงบ → ข้อความที่ใช้บล็อก (ไม่เกิน = '')
   *  ตรวจเฉพาะกรณียอดของใบนี้ "เพิ่มขึ้น" (ใบที่เกินอยู่ก่อนแล้วไม่ถูกย้อนตรวจ) */
  function budgetCapIssue(r, newCommitted) {
    const b = budgetById(r.budgetId);
    if (!b || round2(newCommitted) <= round2(reqCommitted(r)) + 0.005) return '';
    const cap = budgetTotal(b);
    const others = round2(usageReqs().filter((x) => x.budgetId === b.id && x.id !== r.id).reduce((s, x) => s + reqCommitted(x), 0));
    const over = round2(others + newCommitted - cap);
    return over > 0.005 ? 'เกินงบคงเหลือของงบนี้ ' + money(over) + ' บาท (วงเงินงบ ' + money(cap) + ' · ใบอื่นจอง/ตัดงบแล้ว ' + money(others) + ' · ใบนี้ ' + money(newCommitted) +
      ') — ต้องเคลียร์ / ปิดยอดใบที่จองไว้ หรือขอเพิ่มงบ / โยกงบก่อน' : '';
  }
  const hasPO = (r) => (r.cuts || []).some((c) => c.kind === 'po');
  /** จัดซื้อต้องบันทึก PO (ยังไม่มี PO สักรายการ) */
  const needsPO = (r) => r.status === 'approved' && r.useType === 'prpo' && !hasPO(r);
  /** PR/PO ที่บันทึก PO แล้ว (ตัดงบตามยอด PO แล้ว) แต่ยังไม่ปิดยอด — รอจัดซื้อกดปิดยอด (บันทึก PO เพิ่มได้จนกว่าจะปิดยอด) */
  const needsPoClose = (r) => r.status === 'approved' && r.useType === 'prpo' && hasPO(r);
  /** PR/PO แบ่งจ่ายเป็นงวด: สถานะการลงยอด PO รายงวด [{ no, pct, note, plan (ยอดตามแผน), amount (ยอด PO ที่ลงแล้ว), n (จำนวน PO) }] · แบบจ่ายครั้งเดียว / ประเภทอื่น = [] */
  function poInstStatus(r) {
    if (r.useType !== 'prpo' || !isInstallments(r)) return [];
    const amts = planAmounts(r.amount, r.paymentPlan.installments.map((x) => x.pct));
    return r.paymentPlan.installments.map((x, i) => {
      const cs = (r.cuts || []).filter((c) => c.kind === 'po' && Number(c.inst) === i + 1);
      return { no: i + 1, pct: x.pct, note: x.note || '', plan: amts[i], amount: round2(cs.reduce((s, c) => s + Number(c.amount || 0), 0)), n: cs.length };
    });
  }
  /** สิ่งที่ยังขาดก่อนปิดยอด PR/PO (ว่าง = ปิดได้): ต้องมี PO อย่างน้อย 1 รายการ · แบ่งงวด = ทุกงวดต้องมี PO อย่างน้อย 1 รายการ
   *  (PO ที่บันทึกก่อนมีช่อง "งวดที่" ไม่มี inst — ไม่บังคับรายงวด เพราะระบุงวดย้อนหลังไม่ได้) */
  function poCloseMissing(r) {
    if (!hasPO(r)) return ['PO อย่างน้อย 1 รายการ'];
    if ((r.cuts || []).some((c) => c.kind === 'po' && c.inst == null)) return [];
    const miss = poInstStatus(r).filter((x) => !x.n);
    return miss.length ? ['PO ของงวดที่ ' + miss.map((x) => x.no).join(', ')] : [];
  }
  /** ผู้คุมงบต้องบันทึกการตัดงบหรือปิดยอด */
  /** ใบเงินทดรอง (กฎตัดงบใหม่ cutRule 2) ที่ผู้คุมงบอนุมัติ = จ่ายเงินทดรองแล้ว และยังไม่ปิดยอด */
  const isAdvOpen = (r) => r.status === 'approved' && r.cutRule === 2 && r.useType === 'advance';
  const clearStatus = (r) => (r.clearing && r.clearing.status) || '';
  /** รอ Business / ธุรการ ส่งหลักฐานเคลียร์เงินทดรอง (ยังไม่ส่ง หรือผู้คุมงบส่งกลับให้แก้) */
  const needsClear = (r) => isAdvOpen(r) && clearStatus(r) !== 'pending';
  /** รอผู้คุมงบตรวจหลักฐานเคลียร์ที่ Business ส่งมา (ตรวจผ่าน = ตัดงบ + ปิดยอด) */
  const needsClearReview = (r) => isAdvOpen(r) && clearStatus(r) === 'pending';
  /** ผู้คุมงบต้องบันทึกการตัดงบหรือปิดยอด (เฉพาะใบกฎเก่าที่ตกค้าง — PR/PO กฎใหม่ จัดซื้อปิดยอดเองที่แท็บรอออก PO / ปิดยอด) */
  const needsCut = (r) => r.status === 'approved' && !needsPO(r) && !isAdvOpen(r) && !(r.useType === 'prpo' && r.cutRule === 2);
  /** ผู้ขอ (Business) หรือธุรการในบริษัทที่มีสิทธิ์ */
  const isRequesterOrProxy = (r) => { const b = budgetById(r.budgetId); return r.requesterId === me().id || (!!b && b.ownerId === me().id) || proxyOf(b); };
  /** ข้อความสถานะของเอกสาร */
  function statusText(r) {
    if (r.status === 'approved') return 'ออกใบเบิกใช้งบแล้ว';
    return STATUS_LABEL[r.status] || r.status;
  }
  const isActive = (b) => !b.state || b.state === 'active';
  /**
   * ปิดงบ (v35): สถานะ "ปิดงบ" (closed) — งบหมดแล้วระบบไม่ปิดให้เอง ผู้คุมงบ (budget.verify) เท่านั้นที่กดปิดงบ / เปิดงบอีกครั้งได้
   * งบที่ปิดแล้วยังนับยอดใช้ / จองในรายงาน และใบเบิกที่ออกเอกสารแล้วตัดงบ-ปิดยอดต่อได้ (isLive) แต่ขอเบิก / ขอเพิ่มงบ / ปรับงบ / แก้ Item ไม่ได้ (isActive เท่านั้น)
   */
  const isClosedBudget = (b) => !!b && b.state === 'closed';
  const isLive = (b) => isActive(b) || isClosedBudget(b);
  /** หลักฐานการอนุมัติงบ: CAPEX = มติที่ประชุม (เข้าบอร์ด) · OPEX = เอกสารอนุมัติจากผู้บริหาร (ไม่ต้องเข้าบอร์ด) */
  function apprOf(type) {
    return type === 'CBS'
      ? { exec: true, title: 'การอนุมัติจากผู้บริหาร', file: 'ไฟล์เอกสารอนุมัติ', no: 'เลขที่เอกสารอนุมัติ', noEx: 'เช่น อนุมัติ MD-12/' + new Date().getFullYear(),
          date: 'วันที่ผู้บริหารอนุมัติ', note: 'หมายเหตุจากผู้บริหาร (ถ้ามี)', by: 'ผู้บริหารที่อนุมัติ', byEx: 'ชื่อ / ตำแหน่ง เช่น กรรมการผู้จัดการ',
          step: 'ผู้บริหารอนุมัติ / แนบหลักฐาน', route: 'เสนอผู้บริหารอนุมัติ', empty: 'ยังไม่ได้แนบเอกสารอนุมัติ', none: 'ยังไม่มีข้อมูลการอนุมัติ',
          verify: 'ตรวจเอกสารอนุมัติ', short: 'เอกสารอนุมัติผู้บริหาร', form: 'แบบขออนุมัติงบประมาณ (เสนอผู้บริหาร)', result: 'ผลการพิจารณาของผู้บริหาร',
          meet: 'วันที่ผู้บริหารอนุมัติ' }
      : { exec: false, title: 'มติที่ประชุม', file: 'ไฟล์มติที่ประชุม', no: 'เลขที่มติ', noEx: 'เช่น มติที่ 10/' + new Date().getFullYear(),
          date: 'วันที่ประชุม', note: 'หมายเหตุจากที่ประชุม (ถ้ามี)', step: 'เข้าที่ประชุม / แนบมติ', route: 'เข้าที่ประชุม', empty: 'ยังไม่ได้แนบมติ', none: 'ยังไม่มีข้อมูลมติ',
          verify: 'ตรวจมติ', short: 'มติที่ประชุม', form: 'แบบขออนุมัติงบประมาณ (เข้าที่ประชุม)', result: 'ผลการพิจารณาของที่ประชุม', meet: 'ประชุมวันที่' };
  }
  const apprNoOf = (o) => (o && o.meeting && o.meeting.no) || '';
  const apprMetaText = (a, m) => (m && m.date ? ' · ' + (a.exec ? 'อนุมัติวันที่ ' : 'ประชุมวันที่ ') + fmtDay(m.date) : '') + (m && m.by ? ' · ' + esc(m.by) : '');
  const CHANGE_STATE = { draft: 'ร่าง', review: 'รอผู้คุมงบตรวจสอบ', returned: 'ส่งกลับแก้ไข', approved: 'เพิ่มงบแล้ว', cancelled: 'ยกเลิก' };
  const CHANGE_STATE_BADGE = { draft: 'draft', review: 'pending', returned: 'rejected', approved: 'approved', cancelled: 'cancelled' };
  const changeById = (id) => (db.changes || []).find((c) => c.id === id);
  const changeTotal = (c) => round2((c.lines || []).reduce((s, l) => s + Number(l.amount || 0), 0));
  /** เพิ่ม/ลดวงเงินของรายการ (OPEX ที่มี VAT ปรับตามสัดส่วนเดิม) */
  function adjustItem(it, delta) {
    const total = itemTotal(it);
    if (Number(it.vat) > 0 && total > 0) {
      const ratio = Number(it.amount) / total;
      const amount = round2(Number(it.amount) + delta * ratio);
      it.vat = round2(total + delta - amount);
      it.amount = amount;
    } else {
      it.amount = round2(Number(it.amount || 0) + delta);
    }
  }
  function addRevision(b, note) {
    b.revisions = b.revisions || [];
    b.revisions.push({ no: b.revisions.length, at: new Date().toISOString(), by: me().id, note, total: budgetTotal(b), items: snapshotItems(b) });
  }
  const docTitle = () => 'ใบเบิกใช้งบ';

  // ---- ประวัติและ Log (เพิ่มได้อย่างเดียว)
  function logAction(action, ref, detail) {
    db.log = db.log || [];
    db.log.push({ at: new Date().toISOString(), by: me().id, action, ref: ref || '', detail: detail || '' });
  }
  /** บันทึกเหตุการณ์ลงประวัติของเรื่อง (งบ / คำขอเพิ่มงบ / ใบดำเนินการ) และลง Log */
  function addHistory(obj, action, note, ref) {
    obj.history = obj.history || [];
    obj.history.push({ at: new Date().toISOString(), by: me().id, action, note: note || '' });
    logAction(action, ref, note);
  }
  function addEvent(r, action, note) {
    r.events = r.events || [];
    r.events.push({ at: new Date().toISOString(), by: me().id, action, note: note || '' });
    logAction(action, r.docNo || r.no, note);
  }

  function badge(cls, text) {
    return '<span class="badge ' + esc(cls) + '">' + esc(text) + '</span>';
  }

  function usageBar(u) {
    const pct = (v) => (u.approved > 0 ? Math.min(100, (v / u.approved) * 100) : 0);
    return '<div class="bar" role="img" aria-label="ตัดงบแล้ว ' + money(u.used) + ' จองไว้ ' + money(u.reserved) + '">' +
      '<div class="used" style="width:' + pct(u.used) + '%"></div>' +
      '<div class="reserved" style="width:' + pct(u.reserved) + '%"></div></div>' +
      '<div class="legend"><span><i class="l-used"></i>ตัดงบแล้ว</span>' +
      '<span><i class="l-reserved"></i>จองไว้ (ยังไม่ตัดงบ)</span>' +
      '<span><i class="l-left"></i>คงเหลือ</span></div>';
  }

  function usageKv(u) {
    return '<dl class="kv">' +
      '<dt>งบที่ได้รับอนุมัติ</dt><dd>' + money(u.approved) + '</dd>' +
      '<dt>ตัดงบแล้ว (บัญชีจ่ายแล้ว)</dt><dd>' + money(u.used) + '</dd>' +
      '<dt>จองไว้ (ยังไม่ตัดงบ)</dt><dd>' + money(u.reserved) + '</dd>' +
      '<dt>คงเหลือ</dt><dd class="big">' + moneyCell(u.remaining) + '</dd></dl>';
  }

  let flash = null;
  function setFlash(type, text) { flash = { type, text }; }
  function takeFlash() {
    if (!flash) return '';
    const html = '<div class="alert ' + flash.type + '">' + esc(flash.text) + '</div>';
    flash = null;
    return html;
  }

  function showErrors(errors) {
    document.getElementById('formError').innerHTML = '<div class="alert error">' + errors.map(esc).join('<br>') + '</div>';
    window.scrollTo(0, 0);
  }

  /** ตั้งค่าก่อน go() เมื่ออยากให้หน้าที่วาดใหม่คงตำแหน่งเลื่อนเดิม (ใช้ครั้งเดียว) */
  let keepScrollY = null;
  function go(hash) {
    if (location.hash === hash) render();
    else location.hash = hash;
  }

  /** ตัวเลือกจากข้อมูลหลัก — ถ้าค่าปัจจุบันไม่มีในรายการ (เช่น ถูกลบไปแล้ว) ยังคงแสดงไว้ไม่ให้ข้อมูลเดิมหาย */
  function optList(items, key, labelFn, selected) {
    const known = items.some((x) => String(x[key]) === String(selected));
    return (selected && !known ? opt(selected, selected, selected) : '') +
      items.map((x) => opt(x[key], labelFn(x), selected)).join('');
  }
  const opt = (v, label, sel) => '<option value="' + esc(v) + '"' + (String(v) === String(sel) ? ' selected' : '') + '>' + esc(label) + '</option>';

  // ---------------------------------------------------------------- navigation

  function homeFor(u) {
    const has = (p) => permsOf(u).includes(p);
    if (has('budget.view_all')) return '#/budgets';
    if (has('request.create') || has('budget.create')) return '#/my-budgets';
    if (has('user.manage')) return '#/admin';
    if (has('master.manage')) return '#/master';
    if (has('log.view')) return '#/log';
    if (has('report.view')) return '#/dashboard';
    if (has('history.view')) return '#/history';
    return '#/account';
  }

  /** ไอคอนเมนู (เส้น 24×24) ให้ตรงกับชื่อเมนู */
  const NAV_ICONS = {
    dashboard: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
    tasks: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1"/><path d="M8.5 12l2.2 2.2L15.5 9.5"/><path d="M9 17.5h6"/>',
    budgets: '<path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H18v3"/><rect x="4" y="8" width="16" height="12" rx="2.5"/><path d="M15.5 14h4.5"/><circle cx="16" cy="14" r=".8" fill="currentColor"/>',
    requests: '<path d="M6 3h9l3 3v15l-2-1.3-2 1.3-2-1.3-2 1.3-2-1.3L6 21z"/><path d="M9 9h6M9 13h6M9 17h3"/>',
    history: '<path d="M3.5 12a8.5 8.5 0 1 0 2.5-6"/><path d="M3 4v4h4"/><path d="M12 8v4l3 2"/>',
    master: '<ellipse cx="12" cy="5.5" rx="7.5" ry="2.5"/><path d="M4.5 5.5v6.5c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5V5.5"/><path d="M4.5 12v6.5c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5V12"/>',
    gl: '<path d="M6 3.5h11a2 2 0 0 1 2 2v15H8a2 2 0 0 1-2-2z"/><path d="M6 18.5a2 2 0 0 1 2-2h11"/><path d="M10 8h6M10 11.5h4"/>',
    log: '<rect x="3.5" y="4" width="17" height="16" rx="2"/><path d="M7 9l3 3-3 3"/><path d="M12 15h5"/>',
    roles: '<path d="M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6z"/><path d="M9 12l2.2 2.2L15.5 10"/>',
    admin: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.3-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7"/><path d="M18 14.8c1.9.7 3.1 2.4 3.5 5.2"/>',
    export: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9 12l6 6M15 12l-6 6"/>',
    report: '<path d="M4 20V4"/><path d="M4 20h16"/><rect x="7.5" y="11" width="3" height="6" rx=".8"/><rect x="12.5" y="7" width="3" height="10" rx=".8"/><rect x="17.5" y="13" width="2.5" height="4" rx=".8"/>',
  };
  /** ไอคอนเส้นชุดเดียวกับเมนู (ใช้แทนตัวอักษร ⌄ ▲ ▼ ‹ › × ✓ ในปุ่ม / หัวตาราง) */
  const ico = (d, size) => '<svg class="ico" viewBox="0 0 24 24" width="' + (size || 16) + '" height="' + (size || 16) + '" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>';
  const ICO = {
    down: ico('<path d="M6 9l6 6 6-6"/>'),
    left: ico('<path d="M15 6l-6 6 6 6"/>', 14),
    right: ico('<path d="M9 6l6 6-6 6"/>', 14),
    sort: ico('<path d="M8 9.5l4-4 4 4M8 14.5l4 4 4-4"/>', 14),
    sortUp: ico('<path d="M7 14.5l5-5 5 5"/>', 14),
    sortDown: ico('<path d="M7 9.5l5 5 5-5"/>', 14),
    close: ico('<path d="M6 6l12 12M18 6L6 18"/>', 14),
    check: ico('<path d="M5 12.5l4.5 4.5L19 7"/>', 14),
    lock: ico('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>', 14),
  };
  const navIcon = (k) => '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    (NAV_ICONS[k] || NAV_ICONS.dashboard) + '</svg>';

  // ---- แจ้งงานใหม่ในเว็บ: (ก) ชื่อแท็บของเบราว์เซอร์แสดงจำนวนงานที่ต้องทำ เช่น "(3) ระบบขอเบิกใช้งบประมาณ" ·
  //      (ข) ข้อความเด้งมุมขวาล่างเมื่อมีงานใหม่เข้า (ใช้ .sync-bar + .alert.info เดิม) — งานนับตามเลขของเมนู "งานทั้งหมด"
  // ---- กระดิ่งแจ้งเตือน (v39): เหตุการณ์ที่ "คนอื่น" ทำกับงบ / ใบเบิก / คำขอเพิ่มงบของตัวเอง (อนุมัติ ส่งกลับ ปฏิเสธ ปรับวงเงิน ธุรการทำแทน โอนงบ ความคืบหน้าของใบเบิก)
  //      ดึงจากประวัติของเอกสารที่ซิงก์มาอยู่แล้ว (history / events) — ไม่มีตารางแจ้งเตือนแยก · "อ่านแล้ว" = เวลาล่าสุดที่เก็บที่บัญชีผู้ใช้ (v2_profiles.notice_seen_at)
  const bell = { seen: 0, keys: null, uid: null, open: false, shown: new Set() };
  const BELL_DAYS = 60;
  const BELL_MAX = 30;
  const bellOn = () => AUTH_REMOTE && !!me() && (can('request.create') || can('budget.create'));
  function noticeFeed(u) {
    const since = Date.now() - BELL_DAYS * 864e5;
    const out = [];
    const push = (kind, id, title, href, h) => {
      const t = h && Date.parse(h.at);
      if (!t || t < since || !h.by || h.by === u.id) return;
      out.push({ key: kind + ':' + id + ':' + h.at + ':' + (h.action || ''), t, at: h.at, by: h.by, action: h.action || '', note: h.note || '', title, href });
    };
    db.budgets.forEach((b) => {
      if (b.ownerId !== u.id) return;
      (b.history || []).forEach((h) => push('b', b.id, b.code + ' · ' + b.name, '#/budget/' + b.id, h));
    });
    db.requests.forEach((r) => {
      const b = budgetById(r.budgetId);
      if (r.requesterId !== u.id && !(b && b.ownerId === u.id)) return;
      (r.events || []).forEach((h) => push('r', r.id, 'ใบเบิก ' + (r.docNo || r.no) + (r.purpose ? ' · ' + r.purpose : ''), '#/request/' + r.id, h));
    });
    (db.changes || []).forEach((c) => {
      const b = budgetById(c.budgetId);
      if (c.createdBy !== u.id && !(b && b.ownerId === u.id)) return;
      (c.history || []).forEach((h) => push('c', c.id, 'คำขอเพิ่มงบ ' + c.no + (b ? ' · ' + b.code : ''), '#/change/' + c.id, h));
    });
    return out.sort((x, y) => y.t - x.t);
  }
  const bellUnread = (feed) => feed.filter((x) => x.t > bell.seen);
  /** วาดปุ่มกระดิ่ง (จำนวนที่ยังไม่อ่าน) — เรียกทุกครั้งที่วาดเมนู / ข้อมูลซิงก์ใหม่ · คืนรายการที่ยังไม่อ่าน */
  function renderBell() {
    const wrap = document.getElementById('bellMenu');
    if (!wrap) return [];
    const on = bellOn();
    wrap.hidden = !on;
    if (!on) return [];
    const unread = bellUnread(noticeFeed(me()));
    const n = document.getElementById('bellCount');
    n.textContent = unread.length > 99 ? '99+' : String(unread.length);
    n.hidden = !unread.length;
    document.getElementById('bellBtn').setAttribute('aria-label', 'แจ้งเตือน' + (unread.length ? ' ยังไม่อ่าน ' + unread.length + ' รายการ' : ''));
    return unread;
  }
  function bellFill() {
    const feed = noticeFeed(me());
    bell.shown = new Set(bellUnread(feed).map((x) => x.key)); // แถวที่ยังไม่อ่านตอนเปิด — คงไฮไลต์ไว้จนกว่าจะปิดแผง
    const panel = document.getElementById('bellPanel');
    panel.innerHTML = '<div class="menu-label">แจ้งเตือน' + (feed.length ? ' · ' + BELL_DAYS + ' วันล่าสุด' : '') + '</div>' +
      (feed.length ? feed.slice(0, BELL_MAX).map((x) =>
        '<button type="button" role="menuitem" data-bell-href="' + esc(x.href) + '"' + (bell.shown.has(x.key) ? ' class="unread"' : '') + '><strong>' + esc(x.title) + '</strong>' +
        '<span>' + esc(userName(x.by)) + ' · ' + esc(x.action) + '</span>' + (x.note ? '<small>' + esc(x.note) + '</small>' : '') +
        '<small>' + esc(fmtDate(x.at)) + '</small></button>').join('') : '<p class="muted bell-empty">ยังไม่มีความเคลื่อนไหวของงบหรือใบเบิกของคุณ</p>');
  }
  /** เปิดแผงแจ้งเตือน (กดกระดิ่ง หรือกด "ดูแจ้งเตือน" ในข้อความเด้ง) */
  function bellOpen() {
    const panel = document.getElementById('bellPanel');
    if (!panel || !bellOn()) return;
    bellFill();
    panel.hidden = false;
    bell.open = true;
    document.getElementById('bellBtn').setAttribute('aria-expanded', 'true');
  }
  /** ปิดแผง = ถือว่าอ่านแล้ว (เลื่อนเวลา "อ่านล่าสุด" ไปที่เหตุการณ์ล่าสุดที่เห็น — เก็บที่บัญชีผู้ใช้ ไม่ใช่ที่เครื่อง) */
  function bellClose() {
    const panel = document.getElementById('bellPanel');
    if (!panel || !bell.open) return;
    panel.hidden = true;
    bell.open = false;
    document.getElementById('bellBtn').setAttribute('aria-expanded', 'false');
    const feed = noticeFeed(me());
    if (feed.length && feed[0].t > bell.seen) {
      bell.seen = feed[0].t;
      renderNav(location.hash.split('?')[0] || ''); // วาดกระดิ่ง + ชื่อแท็บใหม่
      window.RemoteApi.v2MarkNoticesSeen(feed[0].at).catch(() => { /* บันทึกไม่สำเร็จ = ครั้งหน้ายังขึ้นเป็นยังไม่อ่าน */ });
    }
  }
  let bellReady = false;
  function initBell() {
    if (bellReady || !document.getElementById('bellBtn')) return;
    bellReady = true;
    const btn = document.getElementById('bellBtn');
    const panel = document.getElementById('bellPanel');
    btn.addEventListener('click', (e) => { e.stopPropagation(); if (bell.open) bellClose(); else bellOpen(); });
    panel.addEventListener('click', (e) => {
      e.stopPropagation();
      const it = e.target.closest('[data-bell-href]');
      if (!it) return;
      const href = it.getAttribute('data-bell-href');
      bellClose();
      go(href);
    });
    document.addEventListener('click', () => bellClose());
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') bellClose(); });
    document.addEventListener('click', (e) => { if (e.target.closest('[data-open-bell]')) { e.stopPropagation(); bellOpen(); } });
  }

  const BASE_TITLE = document.title;
  const taskNotice = { uid: null, keys: null, pending: [], timer: null };
  /** ล้างสถานะแจ้งงาน (ตอนออกจากระบบ / หน้าล็อกอิน) */
  function resetTaskNotice() {
    taskNotice.uid = null; taskNotice.keys = null; taskNotice.pending = [];
    bell.keys = null; bell.uid = null; bell.seen = 0; bell.open = false;
    clearTimeout(taskNotice.timer);
    document.title = BASE_TITLE;
    const t = document.getElementById('taskToast');
    if (t) t.remove();
  }
  function updateTaskNotice(u, tabs) {
    const act = tabs.filter((t) => t.act);
    const unread = renderBell();
    const total = act.reduce((n, t) => n + t.n, 0) + unread.length;
    document.title = (total ? '(' + total + ') ' : '') + BASE_TITLE;
    const keys = new Map();
    act.forEach((t) => t.sections.forEach((s) => s.list.forEach((x) => { if (x && x.id) keys.set(t.key + ':' + x.id, { key: t.key, label: t.label }); })));
    // ครั้งแรกหลังเข้าระบบ (หรือเปลี่ยนผู้ใช้) = ตั้งฐานเปรียบเทียบเฉย ๆ ไม่เด้ง
    if (taskNotice.uid !== u.id || !taskNotice.keys) { taskNotice.uid = u.id; taskNotice.keys = keys; bell.uid = u.id; bell.keys = new Set(unread.map((x) => x.key)); return; }
    const fresh = [];
    keys.forEach((v, k) => { if (!taskNotice.keys.has(k)) fresh.push(v); });
    taskNotice.keys = keys;
    // แจ้งเตือนใหม่ (กระดิ่ง): เหตุการณ์ที่ยังไม่อ่านและเพิ่งเข้ามาระหว่างเปิดหน้าอยู่
    const bkeys = new Set(unread.map((x) => x.key));
    if (bell.uid === u.id && bell.keys) bkeys.forEach((k) => { if (!bell.keys.has(k) && !bell.open) fresh.push({ key: 'bell', label: 'แจ้งเตือน' }); });
    bell.keys = bkeys;
    if (!fresh.length) return;
    taskNotice.pending = taskNotice.pending.concat(fresh);
    showTaskToast();
  }
  /** แสดงข้อความงานใหม่ที่ค้างอยู่ (รอจนกว่าผู้ใช้จะกลับมาที่แท็บนี้) */
  function showTaskToast() {
    if (!taskNotice.pending.length || document.visibilityState !== 'visible' || !document.getElementById('nav')) return;
    const by = {};
    taskNotice.pending.forEach((f) => { by[f.label] = by[f.label] || { key: f.key, n: 0 }; by[f.label].n += 1; });
    const labels = Object.keys(by);
    const total = taskNotice.pending.length;
    const bellN = taskNotice.pending.filter((f) => f.key === 'bell').length;
    const taskN = total - bellN;
    taskNotice.pending = [];
    let bar = document.getElementById('taskToast');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'taskToast';
      bar.className = 'sync-bar no-print';
      bar.setAttribute('role', 'status');
      document.body.appendChild(bar);
    }
    const taskLabels = labels.filter((l) => by[l].key !== 'bell');
    const href = taskLabels.length === 1 ? '#/tasks?tab=' + by[taskLabels[0]].key : '#/tasks';
    const head = taskN && bellN ? 'มีงานใหม่ ' + taskN + ' · แจ้งเตือนใหม่ ' + bellN + ' รายการ' : taskN ? 'มีงานใหม่ ' + taskN + ' รายการ' : 'มีแจ้งเตือนใหม่ ' + bellN + ' รายการ';
    bar.innerHTML = '<div class="alert info"><strong>' + head + '</strong><div>' +
      labels.map((l) => esc(l) + ' ' + by[l].n).join(' · ') + '</div>' +
      '<div class="actions">' + (taskN ? '<a class="btn small primary" href="' + href + '" data-toast-close>ดูงาน</a>' : '') +
      (bellN ? '<button type="button" class="btn small primary" data-open-bell data-toast-close>ดูแจ้งเตือน</button>' : '') +
      '<button type="button" class="btn small" data-toast-close>ปิด</button></div></div>';
    bar.hidden = false;
    bar.querySelectorAll('[data-toast-close]').forEach((el) => el.addEventListener('click', () => { bar.hidden = true; }));
    clearTimeout(taskNotice.timer);
    taskNotice.timer = setTimeout(() => { bar.hidden = true; }, 20000);
  }

  function renderNav(route) {
    const u = me();
    const count = (n) => (n ? '<span class="count">' + n + '</span>' : '');
    const links = [];
    // [ไอคอน, href, ข้อความ, เส้นทางที่ให้ไฮไลต์เมนูนี้]
    if (canViewAll()) links.push(['budgets', '#/budgets', 'งบประมาณ', ['#/budgets', '#/budget/', '#/budget-summary', '#/change/', '#/adjust']]);
    else if (can('request.create') || can('budget.create')) links.push(['budgets', '#/my-budgets', 'งบประมาณ', ['#/my-budgets', '#/budget/', '#/budget-summary', '#/request/new', '#/change/', '#/adjust']]);
    const tabs = taskTabs(u);
    updateTaskNotice(u, tabs);
    if (tabs.length) links.push(['tasks', '#/tasks', 'งานทั้งหมด' + count(tabs.reduce((n, t) => n + (t.act ? t.n : 0), 0)), ['#/tasks', '#/approvals', '#/po', '#/cuts', '#/accounting', '#/payments']]);
    if ((canViewAll() && (!summaryViewer() || can('po.record'))) || can('request.create')) links.push(['requests', '#/requests', 'รายการเบิกใช้งบ', ['#/requests', '#/request/', '#/doc/']]);
    if (can('history.view')) links.push(['history', '#/history', 'ประวัติการทำรายการ', ['#/history']]);
    if (can('gl.manage')) links.push(['gl', '#/gl', 'จัดการ GL', ['#/gl']]);
    if (can('data.export')) links.push(['export', '#/export', 'ส่งออกข้อมูล (Excel)', ['#/export']]);
    if (can('report.view')) links.push(['report', '#/dashboard', 'รายงาน', ['#/dashboard']]);
    // ผู้ดูแลระบบ: ต่อจากเมนูรายงาน (แสดงเมนูละรายการตามสิทธิ์)
    if (can('user.manage') || can('master.manage') || can('log.view')) {
      links.push(['group', '', 'ผู้ดูแลระบบ']);
      const onAdmin = route.startsWith('#/admin');
      const rolesTab = /(^|&)tab=roles(&|$)/.test(location.hash.split('?')[1] || '');
      if (can('user.manage')) {
        links.push(['admin', '#/admin', 'ผู้ใช้' + count(REMOTE ? adminCounts.pending : adminResetCount()), ['#/admin'], undefined, onAdmin && !rolesTab]);
        links.push(['roles', '#/admin?tab=roles', 'บทบาทและสิทธิ์', ['#/admin'], undefined, onAdmin && rolesTab]);
      }
      if (can('master.manage')) {
        links.push(['master', '#/master', 'ข้อมูลหลัก', ['#/master']]);
        if (route.startsWith('#/master')) {
          const cur = route.split('/')[2] || MASTER_NAV[0][0];
          MASTER_NAV.forEach(([k, t]) => links.push(['sub', '#/master/' + k, t, [], k === cur]));
        }
      }
      if (can('log.view')) links.push(['log', '#/log', 'Log การทำงาน', ['#/log']]);
    }
    let activeDone = false;
    document.getElementById('nav').innerHTML = links.map(([icon, href, text, prefixes, subActive, override]) => {
      if (icon === 'group') return '<div class="nav-label nav-group">' + text + '</div>';
      if (icon === 'sub') return '<a class="sub' + (subActive ? ' sub-active' : '') + '" href="' + href + '"' + (subActive ? ' aria-current="page"' : '') + '><span>' + text + '</span></a>';
      const active = override !== undefined ? override : (!activeDone && prefixes.some((p) => route.startsWith(p)));
      if (active) activeDone = true;
      return '<a href="' + href + '"' + (active ? ' class="active" aria-current="page"' : '') + '>' + navIcon(icon) + '<span>' + text + '</span></a>';
    }).join('');
  }

  // ---------------------------------------------------------------- budget list

  // ตัวกรอง / การเรียง / หน้า ของรายการงบ จำค่าไว้ตอนสลับแท็บ
  const budgetFilter = { q: '', dept: '', year: '', state: '', type: '', company: '', page: 1, sort: '', dir: 1 };
  const BUDGET_PAGE = 50;

  const ICON_DOTS = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="5" cy="12" r="1.8" fill="currentColor"/><circle cx="12" cy="12" r="1.8" fill="currentColor"/><circle cx="19" cy="12" r="1.8" fill="currentColor"/></svg>';
  const ICON_SEARCH = '<svg class="lead" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="M20 20l-3.5-3.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  const ICON_CAL = '<svg class="trail" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M3.5 10h17M8 3v4M16 3v4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';

  function budgetSubline(b, mine) {
    const parts = [b.company, b.department, 'ปีงบ ' + b.fiscalYear];
    if (!mine) parts.push(ownerLabel(b));
    return parts.filter(Boolean).map(esc).join(' · ');
  }

  /** คอลัมน์ที่คลิกหัวตารางเพื่อเรียงได้: [คีย์, ข้อความ, คลาส] */
  const BUDGET_COLS = [['code', 'รหัสโครงการ'], ['name', 'ชื่องบ'], ['year', 'บริษัท / ปี'], ['dept', 'หน่วยงาน / Business'],
    ['statelabel', 'สถานะ'], ['total', 'งบอนุมัติ', 'num'], ['used', 'ตัดงบแล้ว', 'num'], ['reserved', 'จองไว้', 'num'], ['remaining', 'คงเหลือ', 'num']];

  function viewBudgets(params, mineRoute) {
    const u = me();
    const mine = !!mineRoute || !canViewAll();
    const all = db.budgets.filter((b) => (mine ? actsFor(b) || deptSees(b) : budgetScoped(b)));
    if (TYPE_LABEL[params.get('type')]) budgetFilter.type = params.get('type');
    const depts = uniq(all.map((b) => b.department)).sort();
    const years = uniq(all.map((b) => String(b.fiscalYear))).sort().reverse();
    const companies = uniq(all.map((b) => b.company)).sort();
    const states = Object.keys(BUDGET_STATE).filter((s2) => all.some((b) => (b.state || 'active') === s2));
    const selWrap = (id, label, inner) => '<label class="input-wrap select-wrap"><select id="' + id + '" aria-label="' + label + '">' + inner + '</select></label>';

    // ---- หัวหน้า: ชื่อหน้า + ปุ่มหลักชิดขวา
    const actions = can('budget.create') && !proxyOnly() && mine
      ? '<a class="btn primary tall" href="#/budget/new"><span aria-hidden="true">+</span> ขออนุมัติงบใหม่</a>'
      : can('budget.manage') && !mine
        ? '<a class="btn primary tall" href="#/budget/new"><span aria-hidden="true">+</span> สร้างงบประมาณ</a><a class="btn tall" href="#/budget/import">Import งบ</a>'
        : '';
    const sumBtn = all.some(isLive) ? '<a class="btn tall" href="#/budget-summary">สรุปการใช้งบ</a>' : '';
    let html = '<div class="page-head"><h1>งบประมาณ</h1>' + (actions || sumBtn ? '<div class="head-actions">' + actions + sumBtn + '</div>' : '') + '</div>' + takeFlash();

    if (!all.length) {
      return html + '<div class="card empty">' + (mine ? 'ยังไม่มีงบของคุณ — กด "ขออนุมัติงบใหม่" เพื่อเริ่ม' : 'ยังไม่มีงบประมาณ') + '</div>';
    }

    // ---- การ์ดตัวเลข (อัปเดตตามตัวกรองด้านล่าง)
    const tile = (key, label, link) => '<div class="stat-tile" data-tile="' + key + '"><div class="stat-label">' + label + '</div>' +
      '<div class="stat-value" data-v></div><div class="stat-sub" data-s></div>' + (link || '') + '</div>';
    html += '<div class="stat-tiles">' +
      tile('count', 'จำนวนงบทั้งหมด', '<button type="button" class="stat-tile-link" data-filter-state="notactive">ดูงบที่ยังไม่เปิดใช้งบ</button>') +
      tile('approved', 'งบที่ได้รับอนุมัติ (เปิดใช้งบแล้ว)', '<a class="stat-tile-link" href="#/dashboard">ดูรายงาน</a>') +
      tile('used', 'ตัดงบแล้ว + จองไว้', (canViewAll() || can('request.create')) ? '<a class="stat-tile-link" href="#/requests">ดูรายการเบิกใช้งบ</a>' : '') +
      tile('remaining', 'งบคงเหลือ') + '</div>';

    // ---- แผงตารางทะเบียนงบ
    const cols = BUDGET_COLS.map((c) => (mine && c[0] === 'dept' && all.every((b) => b.ownerId === u.id || actsFor(b)) ? ['dept', 'หน่วยงาน'] : c));
    const rows = all.map((b) => {
      const us = usage(b);
      const search = [b.name, b.code, b.parentCode, b.department, b.company, ownerLabel(b)]
        .concat(b.items.map((i) => i.code + ' ' + i.name)).join(' ').toLowerCase();
      const sub = b.structure === 'project' ? 'งบรวมโครงการ' : b.type === 'CAPEX' ? b.items.length + ' รายการย่อย' : ledgerItems(b).length + ' Item หลัก';
      const state = b.state || 'active';
      const closedB = state === 'closed';
      const active = state === 'active' || closedB; // งบที่ปิดแล้วยังแสดงยอดใช้ / คงเหลือ
      const own = b.ownerId === u.id;
      const acts0 = actsFor(b);
      const total = active ? us.approved : budgetTotal(b);
      const pct = active && us.approved > 0 ? Math.round(((us.used + us.reserved) / us.approved) * 100) : 0;
      const acts = [
        acts0 && (state === 'draft' || state === 'returned') ? '<a class="btn small" href="#/budget/' + b.id + '/edit">แก้ไขร่าง</a>' : '',
        state === 'review' && can('budget.verify') ? '<a class="btn small primary" href="#/budget/' + b.id + '">ตรวจสอบ</a>' : '',
        state === 'open_review' && can('budget.verify') ? '<a class="btn small primary" href="#/budget/' + b.id + '">' + (b.type === 'CBS' ? 'ยืนยัน Item' : 'ตรวจ Memo') + '</a>' : '',
        waitingOpen(b) && own && can('request.create') ? '<a class="btn small primary" href="#/budget/' + b.id + '">' + 'ขอดำเนินการใช้งบ' + '</a>' : '',
        active && !closedB && acts0 && can('request.create') ? '<a class="btn small primary" href="#/request/new/' + b.id + '">เบิกใช้งบ</a>' : '',
        active && !closedB && can('budget.adjust') ? '<a class="btn small" href="#/adjust?budget=' + b.id + '">ปรับปรุงงบ</a>' : ''
      ].join('');
      return '<tr' + (active ? '' : ' class="not-active"') + ' data-search="' + esc(search) + '" data-dept="' + esc(b.department) + '" data-year="' + esc(b.fiscalYear) + '" data-state="' + state +
        '" data-company="' + esc(b.company) + '" data-type="' + esc(b.type) +
        '" data-code="' + esc(b.code) + '" data-name="' + esc(b.name) + '" data-dept-sort="' + esc(b.department) + '" data-owner="' + esc(ownerText(b)) +
        '" data-statelabel="' + esc(BUDGET_STATE[state]) + '" data-total="' + total + '" data-used="' + (active ? us.used : 0) + '" data-reserved="' + (active ? us.reserved : 0) +
        '" data-remaining="' + (active ? us.remaining : state === 'cancelled' ? 0 : total) + '" data-pct="' + pct + '">' +
        '<td class="nowrap"><a class="mono" href="#/budget/' + b.id + '">' + esc(b.code) + '</a><div>' + badge(b.type, TYPE_SHORT[b.type]) + '</div></td>' +
        '<td class="b-name"><a href="#/budget/' + b.id + '">' + esc(b.name) + '</a><div class="muted">' + esc(sub) + '</div></td>' +
        '<td class="nowrap">' + esc(b.company) + ' · ' + esc(b.fiscalYear) + '</td>' +
        '<td>' + esc(b.department) + (mine && (own || acts0) ? '' : '<div class="muted">' + esc(ownerLabel(b)) + '</div>') + '</td>' +
        '<td>' + budgetStateBadge(b) + '</td>' +
        '<td class="num">' + money(total) + (active ? '' : '<div class="muted">' + (b.setup ? 'วงเงินงบ' : 'ที่ขออนุมัติ') + '</div>') + '</td>' +
        (active
          ? '<td class="num">' + money(us.used) + '</td><td class="num">' + money(us.reserved) + '</td><td class="num"><strong>' + moneyCell(us.remaining) + '</strong><div class="muted">ใช้ไป ' + pct + '%</div></td>'
          : '<td class="num muted">–</td><td class="num muted">–</td>' +
            // ยังไม่เปิดใช้งบ: ยังไม่มีการใช้ คงเหลือ = วงเงินทั้งหมด (ยกเลิกแล้วไม่แสดง)
            (state === 'cancelled' ? '<td class="num muted">–</td>' : '<td class="num">' + money(total) + '<div class="muted">ยังไม่ได้ใช้</div></td>')) +
        '<td class="b-acts">' + acts + '</td></tr>';
    }).join('');
    const sortKey = { dept: 'dept-sort' };

    html += '<section class="rr-panel" aria-label="ตารางทะเบียนงบประมาณ">' +
      '<div class="rr-panel-head"><div class="rr-panel-title-row"><h2 class="rr-panel-title">ตารางทะเบียนงบประมาณ</h2><span class="rr-count" id="budgetCount"></span></div>' +
      '<div class="rr-panel-filters">' +
      '<label class="input-wrap"><select id="fYear" aria-label="ปีงบประมาณ">' + opt('', 'ปี: ทั้งหมด', budgetFilter.year) + years.map((y) => opt(y, 'ปี: ' + y, budgetFilter.year)).join('') + '</select>' + ICON_CAL + '</label>' +
      selWrap('fCompany', 'บริษัท', opt('', 'บริษัท: ทั้งหมด', budgetFilter.company) + companies.map((c) => opt(c, 'บริษัท: ' + c, budgetFilter.company)).join('')) +
      '</div></div>' +
      '<div class="rr-filter-row">' +
      '<label class="input-wrap search">' + ICON_SEARCH + '<input id="fSearch" type="search" placeholder="ค้นหาชื่องบ รหัส หรือหน่วยงาน" aria-label="ค้นหา" value="' + esc(budgetFilter.q) + '"></label>' +
      selWrap('fDept', 'หน่วยงาน', opt('', 'หน่วยงาน: ทั้งหมด', budgetFilter.dept) + depts.map((d) => opt(d, 'หน่วยงาน: ' + deptLabel(d), budgetFilter.dept)).join('')) +
      selWrap('fType', 'ประเภทงบ', opt('', 'ประเภทงบ: ทั้งหมด', budgetFilter.type) + ['CAPEX', 'CBS'].map((t) => opt(t, 'ประเภทงบ: ' + TYPE_LABEL[t], budgetFilter.type)).join('')) +
      selWrap('fState', 'สถานะงบ', opt('', 'สถานะ: ทั้งหมด', budgetFilter.state) + opt('notactive', 'สถานะ: ยังไม่เปิดใช้งบ', budgetFilter.state) + // รวมทุกสถานะที่ยังไม่เปิดใช้ (ไม่แยกรายการ pending_open ซ้ำชื่อ)
        states.filter((s2) => s2 !== 'pending_open').map((s2) => opt(s2, 'สถานะ: ' + BUDGET_STATE[s2], budgetFilter.state)).join('')) +
      '</div>' +
      '<div class="rr-table-scroll"><table class="rr-data-table budget-table" id="budgetTable"><thead><tr>' +
      cols.map(([k, label, cls]) => '<th class="' + (cls || '') + '"><button type="button" class="th-sort" data-sort="' + (sortKey[k] || k) + '">' + label + '<span class="sort-ind" aria-hidden="true">' + ICO.sort + '</span></button></th>').join('') +
      '<th></th></tr></thead><tbody id="budgetBody">' + rows + '</tbody></table></div>' +
      '<div class="pager rr-panel-foot" id="budgetPager"></div>' +
      '<div class="empty" id="noMatch" hidden>ไม่พบงบที่ตรงกับเงื่อนไขที่เลือก</div></section>';
    return html;
  }

  function bindBudgetFilters() {
    const body = document.getElementById('budgetBody');
    const q = document.getElementById('fSearch');
    if (!q) return;
    const dept = document.getElementById('fDept');
    const year = document.getElementById('fYear');
    const st = document.getElementById('fState');
    const typ = document.getElementById('fType');
    const comp = document.getElementById('fCompany');
    const table = document.getElementById('budgetTable');
    const rows = Array.from(body.rows);
    const NUM = ['year', 'total', 'used', 'reserved', 'remaining', 'pct'];
    const camel = (k) => k.replace(/-([a-z])/g, (m, c) => c.toUpperCase());
    const tileEl = (key, part) => document.querySelector('[data-tile="' + key + '"] [data-' + part + ']');
    const setTile = (key, value, sub, bad) => {
      const v = tileEl(key, 'v');
      v.innerHTML = value;
      v.classList.toggle('is-bad', !!bad);
      tileEl(key, 's').textContent = sub;
    };
    const baht = (n) => money(round2(n)) + ' <small>บาท</small>';
    const apply = (resetPage) => {
      budgetFilter.q = q.value;
      budgetFilter.dept = dept.value;
      budgetFilter.year = year.value;
      budgetFilter.state = st.value;
      budgetFilter.type = typ.value;
      budgetFilter.company = comp.value;
      if (resetPage) budgetFilter.page = 1;
      const term = q.value.trim().toLowerCase();
      let match = rows.filter((r) => (!term || r.dataset.search.includes(term)) &&
        (!dept.value || r.dataset.dept === dept.value) &&
        (!year.value || r.dataset.year === year.value) &&
        (!typ.value || r.dataset.type === typ.value) &&
        (!comp.value || r.dataset.company === comp.value) &&
        (!st.value || (st.value === 'notactive' ? !['active', 'closed', 'cancelled'].includes(r.dataset.state) : r.dataset.state === st.value)));
      if (budgetFilter.sort) {
        const k = camel(budgetFilter.sort);
        const isNum = NUM.includes(budgetFilter.sort);
        match = match.slice().sort((a, b) => (isNum ? Number(a.dataset[k]) - Number(b.dataset[k]) : String(a.dataset[k]).localeCompare(String(b.dataset[k]), 'th')) * budgetFilter.dir);
        match.forEach((r) => body.appendChild(r));
      }
      const pages = Math.max(1, Math.ceil(match.length / BUDGET_PAGE));
      budgetFilter.page = Math.min(Math.max(1, budgetFilter.page), pages);
      const from = (budgetFilter.page - 1) * BUDGET_PAGE;
      const shown = new Set(match.slice(from, from + BUDGET_PAGE));
      rows.forEach((r) => { r.hidden = !shown.has(r); });

      // การ์ดตัวเลข: ตามตัวกรอง (ทุกหน้า) — ยอดเงินนับเฉพาะงบที่เปิดใช้งบ
      const act = match.filter((r) => r.dataset.state === 'active' || r.dataset.state === 'closed'); // ยอดเงินนับรวมงบที่ปิดแล้วด้วย (ยังมียอดใช้ / จอง)
      const closedN = match.filter((r) => r.dataset.state === 'closed').length;
      const sum = { total: 0, used: 0, reserved: 0, remaining: 0 };
      act.forEach((r) => Object.keys(sum).forEach((k) => { sum[k] += Number(r.dataset[k]); }));
      const waiting = match.filter((r) => !['active', 'closed', 'cancelled'].includes(r.dataset.state)).length;
      setTile('count', match.length.toLocaleString('th-TH') + ' <small>งบ</small>', 'เปิดใช้งบ ' + (act.length - closedN) + (closedN ? ' · ปิดงบ ' + closedN : '') + ' · ยังไม่เปิดใช้งบ ' + waiting);
      setTile('approved', baht(sum.total), 'รวมเฉพาะงบที่เปิดใช้งบแล้ว (' + act.length + ' งบ)');
      setTile('used', baht(sum.used + sum.reserved), 'ตัดงบแล้ว ' + money(round2(sum.used)) + ' · จองไว้ ' + money(round2(sum.reserved)));
      setTile('remaining', baht(sum.remaining), sum.total > 0 ? 'คงเหลือ ' + (Math.round((sum.remaining / sum.total) * 1000) / 10) + '% ของงบที่ได้รับอนุมัติ' : 'ยังไม่มีงบที่เปิดใช้งบ', sum.remaining < 0);

      document.getElementById('budgetCount').textContent = match.length.toLocaleString('th-TH') + ' รายการ';
      table.querySelectorAll('.th-sort').forEach((b) => {
        const on = b.dataset.sort === budgetFilter.sort;
        b.classList.toggle('on', on);
        b.parentElement.setAttribute('aria-sort', on ? (budgetFilter.dir > 0 ? 'ascending' : 'descending') : 'none');
        b.querySelector('.sort-ind').innerHTML = on ? (budgetFilter.dir > 0 ? ICO.sortUp : ICO.sortDown) : ICO.sort;
      });
      document.getElementById('noMatch').hidden = match.length > 0;
      table.parentElement.hidden = match.length === 0;
      const pager = document.getElementById('budgetPager');
      pager.hidden = match.length === 0;
      pager.innerHTML = match.length
        ? '<span class="muted">แสดง ' + (from + 1) + '–' + Math.min(from + BUDGET_PAGE, match.length) + ' จาก ' + match.length + ' งบ</span>' +
          (pages > 1 ? '<span class="pager-btns"><button type="button" class="btn small" data-page="' + (budgetFilter.page - 1) + '"' + (budgetFilter.page <= 1 ? ' disabled' : '') + '>' + ICO.left + ' ก่อนหน้า</button>' +
            '<span>หน้า ' + budgetFilter.page + ' / ' + pages + '</span>' +
            '<button type="button" class="btn small" data-page="' + (budgetFilter.page + 1) + '"' + (budgetFilter.page >= pages ? ' disabled' : '') + '>ถัดไป ' + ICO.right + '</button></span>' : '')
        : '';
    };
    q.addEventListener('input', () => apply(true));
    [dept, year, st, typ, comp].forEach((el) => el.addEventListener('change', () => apply(true)));
    document.querySelectorAll('[data-filter-state]').forEach((b) => b.addEventListener('click', () => { st.value = b.dataset.filterState; apply(true); }));
    table.addEventListener('click', (e) => {
      const b = e.target.closest('.th-sort');
      if (!b) return;
      if (budgetFilter.sort === b.dataset.sort) budgetFilter.dir = -budgetFilter.dir; else { budgetFilter.sort = b.dataset.sort; budgetFilter.dir = NUM.includes(b.dataset.sort) ? -1 : 1; }
      apply(false);
    });
    document.getElementById('budgetPager').addEventListener('click', (e) => {
      const b = e.target.closest('[data-page]');
      if (!b || b.disabled) return;
      budgetFilter.page = Number(b.dataset.page);
      apply(false);
      table.scrollIntoView({ block: 'start' });
    });
    apply(false);
  }

  // ---------------------------------------------------------------- budget form (finance)

  const usedItemIds = () => new Set([].concat(...db.requests.map(reqItemIds)));

  /** แถวรายการย่อย (CAPEX / OPEX แบบเดียวกัน): รหัส · ชื่อ · วงเงิน (รวม VAT) — เก็บ GL เดิมไว้ในแถว */
  function itemRow(it) {
    const total = it.amount === '' || it.amount === undefined || it.amount === null ? '' : round2(Number(it.amount || 0) + Number(it.vat || 0));
    const lv = it.code ? Math.min(2, String(it.code).split('.').length - 1) : 0; // OPEX: ระดับของแถวตามรหัส (0 = Item หลัก · 1 = 1.1 · 2 = 1.1.1)
    // Item ย่อยที่มีรายละเอียดจากหน้า จัดการ Item ย่อย (จำนวน / หน่วย / VAT) เก็บไว้ในแถว ไม่ให้หายตอนบันทึกฟอร์มนี้
    return '<tr data-item-id="' + esc(it.id || '') + '" data-gl="' + esc(it.glCode || '') + '" data-gl-name="' + esc(it.glName || '') + '" data-qty="' + esc(it.qty === undefined ? '' : it.qty) +
      '" data-unit="' + esc(it.unit || '') + '" data-vat="' + esc(Number(it.vat || 0)) + '" data-total="' + esc(total) + '" class="lv' + lv + '">' +
      '<td><input name="itCode" value="' + esc(it.code || '') + '" placeholder="เช่น 1 หรือ 2026-01-XX001" aria-label="รหัสรายการย่อย"></td>' +
      '<td><input name="itName" value="' + esc(it.name || '') + '" placeholder="เช่น ค่าแรงดูแลกล้า" aria-label="ชื่อรายการ"></td>' +
      '<td><input name="itAmount" type="number" min="0" step="0.01" class="right" placeholder="0.00" value="' + esc(total === 0 ? '' : total) + '" aria-label="วงเงิน (รวม VAT)"></td>' +
      '<td><div class="item-acts"><button type="button" class="btn small" data-add-sub-row data-for="CBS" title="เพิ่ม Item ย่อย (เช่น 1.1)">+ ย่อย</button>' +
      '<button type="button" class="row-x" data-remove-item title="ลบรายการ" aria-label="ลบรายการ">' + ICO.close + '</button></div></td></tr>';
  }

  /**
   * ใครสร้าง/แก้ฟอร์มงบได้
   * Business = ขอตั้งงบใหม่เอง (ร่าง/ส่งกลับของตน) · ผู้คุมงบ = ลงงบประจำปีให้ Business (แก้ได้จนกว่า Business ส่ง Memo / เปิดใช้)
   */
  function budgetFormMode(b) {
    const u = me();
    if (b) {
      if ((b.state === 'draft' || b.state === 'returned') && actsFor(b)) return 'draft';
      if (b.setup && waitingOpen(b) && can('budget.manage')) return 'setup';
      return null;
    }
    if (can('budget.create') && !proxyOnly()) return 'draft';
    if (can('budget.manage')) return 'setup';
    return null;
  }

  function viewBudgetForm(id, params) {
    const b = id ? budgetById(id) : null;
    if (id && !b) return notFound();
    const mode = budgetFormMode(b);
    if (!mode) {
      return '<div class="alert error">' + (b ? 'แก้ไขได้เฉพาะร่างหรืองบที่ถูกส่งกลับ ของผู้สร้างเท่านั้น — งบที่เปิดใช้แล้วปรับได้ผ่าน "ขอเพิ่มงบ" หรือผู้คุมงบโยก/ลดงบ'
        : 'ไม่มีสิทธิ์สร้างงบ') + '</div>';
    }
    const u = me();
    const setup = mode === 'setup';
    const year = new Date().getFullYear();
    // คัดลอกงบอื่น: Business = งบของตนเอง · ผู้คุมงบ = ทุกงบ
    const copyList = !b ? db.budgets.filter((x) => x.state !== 'cancelled' && (setup ? budgetScoped(x) : actsFor(x)))
      .sort((x, y) => String(y.createdAt || '').localeCompare(String(x.createdAt || ''))) : [];
    const copyId = params && params.get ? params.get('copy') : '';
    const copySrc = copyList.find((x) => x.id === copyId) || null;
    const mainItems = (x) => (x.type === 'CBS' ? sortedItems(x).filter((it) => depth(it) === 0) : x.items);
    const v = b || (copySrc ? {
      type: copySrc.type, structure: copySrc.structure || 'items', company: copySrc.company, fiscalYear: copySrc.fiscalYear, code: '', name: copySrc.name,
      department: copySrc.department || '', ownerId: setup || isProxy() ? copySrc.ownerId : u.id, ownerName: setup ? copySrc.ownerName || '' : '', note: copySrc.note || '',
      listGroup: copySrc.listGroup || '', priorityGroup: copySrc.priorityGroup || '', investGroup: copySrc.investGroup || '', priorityReason: copySrc.priorityReason || '', financeOwner: copySrc.financeOwner || '',
      // คัดลอกรายการหลักพร้อมวงเงิน — Item ย่อย / ข้อมูลการอนุมัติ / ไฟล์แนบไม่ติดไป
      items: copySrc.structure === 'project' ? [{ code: '', name: 'งบรวมทั้งโครงการ', amount: budgetTotal(copySrc), vat: 0 }]
        : mainItems(copySrc).map((it) => ({ code: it.code, name: it.name, amount: it.amount, vat: it.vat || 0, glCode: it.glCode || '', glName: it.glName || '' }))
    } : {
      type: 'CAPEX', structure: 'items', company: ((ownerCompanies(u) || []).find((c) => scopeOk(c)) || (db.master.companies.find((c) => scopeOk(c.code)) || {}).code || ''), fiscalYear: year + 1, code: '', name: '',
      department: setup || isProxy() ? '' : deptsOf(u)[0] || '', ownerId: setup || isProxy() ? '' : u.id, note: '', items: []
    });
    const structure = setup ? (v.structure || 'items') : 'items'; // Business / ธุรการ: แยก Item เสมอ — งบรวมเป็นของผู้คุมงบ (ต้องแตกเป็น Item ก่อนเปิดใช้)
    const projItem = structure === 'project' && v.items[0] ? v.items[0] : {};
    const rows = structure !== 'project' && v.items.length ? (b && v.type === 'CBS' ? sortedItems(v).filter((it) => depth(it) <= 2) : mainItems(v)) : [{}];
    const requesters = USERS.filter(canRequestUser); // ธุรการที่แท็กแล้วเลือกได้เฉพาะ Business ที่ถูกแท็ก (ยังไม่แท็ก = ทุกคนในบริษัท)
    const field = (label, inner, extra) => '<label class="field"' + (extra || '') + '><span>' + label + '</span>' + inner + '</label>';
    const select = (name, inner, attrs) => '<div class="select-wrap"><select name="' + name + '"' + (attrs || '') + '>' + inner + '</select></div>';
    /** ชื่อช่องตามไฟล์ Governance: CAPEX / OPEX ใช้ชื่อต่างกัน (สลับตามประเภทงบที่เลือก) */
    const dual = (capex, opex) => '<span data-for="CAPEX">' + capex + '</span><span data-for="CBS">' + opex + '</span>';
    const pick = (name, value, title, sub, cur) => '<label class="choice-opt"><input type="radio" name="' + name + '" value="' + value + '"' + (cur === value ? ' checked' : '') + '>' +
      '<span><strong>' + title + '</strong><small>' + sub + '</small></span></label>';
    const finNames = uniq(USERS.filter((x) => permsOf(x).includes('budget.manage')).map((x) => x.name).concat(db.budgets.map((x) => x.financeOwner).filter(Boolean)).concat(v.financeOwner ? [v.financeOwner] : []));
    const introFor = (type) => (setup
      ? 'ผู้คุมงบสร้างงบให้ Business (หรือ Import Excel) — บันทึกแล้วงบรอ Business เจ้าของงบ เปิดใช้งบ' + (type === 'CAPEX' ? ' (ทำ Memo ให้ผู้บริหารเซ็น แล้วผู้คุมงบยืนยัน)' : '')
      : type === 'CAPEX' ? 'บันทึกร่าง → ใช้สรุปรายการที่ขอ (PDF) ประกอบวาระที่ประชุม → แนบมติส่งให้ผู้คุมงบตรวจ → ทำ Memo ขอดำเนินการใช้งบ → เปิดใช้งบ'
        : 'บันทึกร่าง → ทำ Memo ขออนุมัติงบ OPEX ให้ผู้อนุมัติเซ็น → แนบ Memo ที่เซ็นแล้วส่งให้ผู้คุมงบตรวจ → เปิดใช้งบ');
    const flow = setup ? FLOW_CTL : FLOW_BU;
    const stateText = b ? (b.incomplete ? 'ร่าง (ยังกรอกไม่ครบ)' : BUDGET_STATE[b.state] || '') : 'สร้างงบ';
    const title = b ? 'แก้ไขงบ ' + esc(b.code) : 'สร้างงบประมาณ';
    const copyPanel = copyList.length
      ? '<section class="card copy-card" id="copyPanel"' + (copySrc ? '' : ' hidden') + '><div class="copy-row"><label class="field"><span>คัดลอกจากงบที่มีอยู่</span><div class="select-wrap"><select id="copyFrom" aria-label="งบที่จะคัดลอก">' +
        '<option value="">— เลือกงบ —</option>' + copyList.map((x) => opt(x.id, TYPE_SHORT[x.type] + ' · ' + x.code + ' · ' + x.name + ' · ปี ' + x.fiscalYear, copySrc ? copySrc.id : '')).join('') + '</select></div></label>' +
        '<button type="button" class="btn" id="copyBtn" disabled>คัดลอก</button></div>' +
        '<p class="muted small-note">ใช้งบเดิมเป็นต้นแบบ: ดึงประเภทงบ บริษัท หน่วยงาน ข้อมูล Priority ชื่อ และรายการหลักพร้อมวงเงินมาใส่ฟอร์ม · รหัสโครงการต้องกรอกใหม่ · ไม่คัดลอก Item ย่อย / ข้อมูลการอนุมัติ / ไฟล์แนบ · <strong>OPEX (Business)</strong>: คัดลอกทุกอย่าง (รวม Item ย่อยและ GL) เป็นงบร่างทันที รหัสเติม -COPY ให้แก้ก่อนส่ง</p></section>'
      : '';
    const copyNote = copySrc
      ? '<div class="alert info">คัดลอกจาก <strong>' + esc(copySrc.code) + '</strong> ' + esc(copySrc.name) + ' แล้ว — กรอกรหัสโครงการใหม่ และปรับชื่อ / วงเงินตามงบนี้ได้ · <a href="#/budget/new">เริ่มใหม่โดยไม่คัดลอก</a></div>'
      : '';

    const card1 = '<section class="card form-section">' +
      '<div class="section-head"><div><h2 class="section-title"><span class="step">1</span>ข้อมูลโครงการ</h2><div class="section-sub">ข้อมูลตาม ' + dual('Capex Request', 'Opex Request') + ' (Capex / Opex Governance Framework)</div></div>' +
      '<div class="choice type-pick">' + pick('type', 'CAPEX', 'CAPEX', 'งบลงทุน', v.type) + pick('type', 'CBS', 'OPEX', 'งบดำเนินการ (' + OPEX_NOTE + ')', v.type) + '</div></div>' +
      '<div class="row">' +
      field(dual('Capex ID', 'Opex ID') + ' (รหัสโครงการ)', '<input name="code" required placeholder="ระบุรหัสโครงการ" value="' + esc(v.code) + '">') +
      field(dual('ชื่อโครงการ', 'ชื่อรายการ/โครงการ'), '<input name="name" required placeholder="ระบุชื่อโครงการ" value="' + esc(v.name) + '">') +
      '</div><div class="row">' +
      field('บริษัท', select('company', budgetCompanyOptions(v.ownerId, v.company))) +
      field('หน่วยงานที่ขอ (เลือกจากหน่วยงานที่ได้รับสิทธิ์)', select('department', budgetDeptOptions(v.ownerId, v.department), ' required')) +
      '</div><div class="form-divider"></div><div class="row">' +
      field('กลุ่ม Priority', select('priorityGroup', '<option value="">— เลือก —</option>' + optList(db.master.priorityGroups, 'name', (x) => x.name, v.priorityGroup || ''))) +
      field('กลุ่ม Priority การลงทุน (กลุ่มการลงทุน New)', select('investGroup', '<option value="">— เลือก —</option>' + optList(db.master.investGroups, 'name', (x) => x.name, v.investGroup || '')), ' data-for="CAPEX"') +
      '</div><div class="row">' +
      field('กลุ่มรายการ (ใช้จัดกลุ่มในไฟล์สรุปโปรเจ็ค)', select('listGroup', '<option value="">— ไม่ระบุกลุ่ม —</option>' + optList(db.master.listGroups, 'name', (x) => x.name, v.listGroup || ''))) +
      (setup ? field('เลขที่มติ / อ้างอิงการอนุมัติ', '<input name="meetingNo" value="' + esc((v.meeting && v.meeting.no) || '') + '" placeholder="เช่น เลขที่มติที่ประชุม">') : '') +
      '</div>' +
      field('เหตุผลสนับสนุน Priority (ย่อ)', '<textarea name="priorityReason" rows="2" placeholder="อธิบายเหตุผลและความสำคัญของการลงทุน">' + esc(v.priorityReason || '') + '</textarea>') +
      '<div class="form-divider"></div><div class="row row-3">' +
      field(dual('ปีที่ลงทุน', 'ปีงบประมาณ'), '<input name="fiscalYear" type="number" required value="' + esc(v.fiscalYear) + '">') +
      field('เจ้าของฝ่ายการเงิน (ติดตามร่วม)', select('financeOwner', '<option value="">— เลือก —</option>' + finNames.map((n) => opt(n, n, v.financeOwner || '')).join(''))) +
      (setup || isProxy()
        ? field(dual('Owner (หลัก 1 คน)', 'เจ้าของ Action Plan') + ' — Business เจ้าของงบ' + (!v.ownerId && v.ownerName ? ' <small class="muted">(ชื่อในไฟล์: ' + esc(v.ownerName) + ')</small>' : ''),
          select('ownerId', '<option value="">— เลือก —</option>' + requesters.map((x) => opt(x.id, x.name + (x.title ? ' — ' + x.title : ''), v.ownerId)).join('')))
        : '<input type="hidden" name="ownerId" value="' + esc(v.ownerId) + '"><div class="field"><span>' + dual('Owner (หลัก 1 คน)', 'เจ้าของ Action Plan') + ' — Business เจ้าของงบ</span><div class="out left">' + esc(userName(v.ownerId)) + '</div></div>') +
      '</div>' +
      '</section>';

    const card2 = '<section class="card form-section">' +
      '<div class="section-head"><div><h2 class="section-title"><span class="step">2</span>โครงสร้างงบและรายการย่อย</h2><div class="section-sub">เลือกรูปแบบการควบคุมวงเงินของโครงการ</div></div>' +
      '<div class="choice type-pick wide">' + pick('structure', 'items', 'แยกรายการย่อย', 'คุมวงเงินรายรายการ เหมาะกับงบที่รู้รายละเอียดแล้ว', structure) +
        (setup ? pick('structure', 'project', 'งบรวมทั้งโครงการ', 'ยังไม่แยกรายการ — Business ต้องลงรายละเอียด Item ให้ครบก่อนเปิดใช้งบ', structure) : '') + '</div></div>' +
      '<div data-structure="items"><div class="groups-box">' +
      '<div class="table-wrap"><table class="edit-table group-table item-table"><colgroup><col class="c-code"><col><col class="c-amt"><col class="c-del"></colgroup>' +
      '<thead><tr><th>รหัสรายการย่อย</th><th>ชื่อรายการ</th><th class="num">วงเงิน (รวม VAT)</th><th></th></tr></thead>' +
      '<tbody id="itemRows">' + rows.map(itemRow).join('') + '</tbody></table></div>' +
      '<button type="button" class="link-add" data-add-row>+ เพิ่มรายการย่อย</button>' +
      '<div class="table-wrap group-sum"><table class="edit-table group-table item-table"><colgroup><col class="c-code"><col><col class="c-amt"><col class="c-del"></colgroup>' +
      '<tbody><tr><td colspan="2" class="right"><strong>รวม</strong></td><td class="num"><strong id="itemsTotal">0.00</strong></td><td></td></tr></tbody></table></div></div>' +
      '<p class="muted small-note" data-for="CBS">OPEX: รหัส Item หลักไม่มีจุด (1, 2, 3 …) · กด + ย่อย เพื่อแตก Item ย่อย (1.1 → 1.1.1) ได้เลยตั้งแต่ขออนุมัติ — วงเงินรวมของ Item ย่อยต้องไม่เกิน Item หลัก (เว้นวงเงินว่าง = ใช้วงเงินของ Item แม่) · จำนวน / หน่วย / VAT ของ Item ย่อยแก้ได้ที่ จัดการ Item ย่อย หลังเปิดใช้งบ · GL Code ฝ่ายบัญชีใส่ภายหลัง</p></div>' +
      '<div class="row" data-structure="project">' +
      field('วงเงิน (รวม VAT)', '<input name="projAmount" type="number" min="0" step="0.01" class="right" placeholder="0.00" value="' + esc(projItem.amount === undefined ? '' : round2(Number(projItem.amount || 0) + Number(projItem.vat || 0)) || '') + '">') +
      '</div></section>';

    const side = '<aside class="detail-side"><div class="card total-card"><h3 class="side-title">สรุปคำขอ</h3>' +
      '<div class="sum-box"><span>' + dual('มูลค่า Capex รวม (บาท)', 'มูลค่ารวมที่ขออนุมัติ (บาท)') + '</span><div class="total-amount" id="govTotal">0.00</div><small>รวม VAT แล้ว</small></div>' +
      '<dl class="kv compact"><dt>ประเภทงบ</dt><dd id="sumType"></dd><dt>' + dual('ปีที่ลงทุน', 'ปีงบประมาณ') + '</dt><dd id="sumYear"></dd>' +
      '<dt>รายการย่อย</dt><dd id="sumItems"></dd><dt>สถานะ</dt><dd><span class="sum-state">' + esc(stateText) + '</span></dd></dl></div>' +
      '<div class="card"><h3 class="side-title">หมายเหตุ / ความจำเป็นของโครงการ</h3><textarea name="note" rows="5" aria-label="หมายเหตุ / ความจำเป็นของโครงการ" placeholder="ระบุรายละเอียดเพิ่มเติม หรือความจำเป็นของโครงการ">' + esc(v.note || '') + '</textarea></div></aside>';

    const bar = '<div class="card form-bar"><p class="muted bar-hint">กรอกช่องที่มี * และรายการย่อยให้ครบก่อนบันทึก</p><div class="actions">' +
      '<a class="btn" data-back href="' + (b ? '#/budget/' + b.id : setup ? '#/budgets' : '#/my-budgets') + '">ยกเลิก</a>' +
      (setup ? '' : '<button class="btn" type="submit" data-action="draft" formnovalidate>บันทึกแบบร่าง</button>') +
      '<button class="btn primary" type="submit" data-action="create">' + (b ? (setup ? 'บันทึกงบ' : 'บันทึกและสร้างงบ') : 'สร้างงบ') + '</button></div></div>';

    return '<div class="page-head"><div><h1>' + title + '</h1><div class="page-sub" id="budgetIntro" data-capex="' + esc(introFor('CAPEX')) + '" data-cbs="' + esc(introFor('CBS')) + '">' + introFor(v.type) + '</div></div>' +
      (copyList.length ? '<div class="head-actions"><button type="button" class="btn" id="copyToggle">คัดลอกงบอื่น</button></div>' : '') + '</div>' +
      stepperHtml(flow, 0) +
      copyPanel + copyNote +
      '<div id="formError"></div>' +
      '<form id="budgetForm" class="budget-form" data-id="' + esc(id || '') + '" data-mode="' + mode + '">' +
      '<div class="detail-layout"><div class="detail-main form-main">' + card1 + card2 + '</div>' + side + '</div>' + bar + '</form>';
  }

  /** ช่องบังคับที่ยังขาดในฟอร์มสร้างงบ */
  function budgetFormMissing(f) {
    const e = f.elements;
    const m = [];
    const type = (f.querySelector('[name="type"]:checked') || {}).value;
    const structure = (f.querySelector('[name="structure"]:checked') || {}).value;
    if (!filled(e.code)) m.push(type === 'CBS' ? 'Opex ID (รหัสโครงการ)' : 'Capex ID (รหัสโครงการ)');
    if (!filled(e.name)) m.push('ชื่อโครงการ');
    if (!filled(e.company)) m.push('บริษัท');
    if (!filled(e.department)) m.push('หน่วยงานที่ขอ');
    // ช่องเลือกที่ข้อมูลหลักยังว่าง (ยังไม่ได้ใส่ตัวเลือก) ไม่บังคับ · กลุ่ม Priority / กลุ่ม Priority การลงทุน / เจ้าของฝ่ายการเงิน ไม่บังคับกรอก (เจ้าของระบบสั่ง)
    const hasOpts = (el) => el && el.options && el.options.length > 1;
    if (!filled(e.fiscalYear)) m.push(type === 'CBS' ? 'ปีงบประมาณ' : 'ปีที่ลงทุน');
    if ((f.dataset.mode === 'setup' || isProxy()) && !filled(e.ownerId)) m.push('Owner (Business เจ้าของงบ)');
    if (structure === 'project') {
      if (!(Number(e.projAmount.value) > 0)) m.push('วงเงิน (รวม VAT)');
    } else {
      const rows = Array.from(f.querySelectorAll('#itemRows tr')).map((tr) => ({
        code: filled(tr.querySelector('[name="itCode"]')), dotted: String(tr.querySelector('[name="itCode"]').value).includes('.'),
        name: filled(tr.querySelector('[name="itName"]')), amount: Number(tr.querySelector('[name="itAmount"]').value || 0)
      })).filter((r) => r.code || r.name || r.amount);
      if (!rows.length) m.push('รายการย่อยอย่างน้อย 1 รายการ');
      else {
        if (rows.some((r) => !r.code || !r.name)) m.push('รหัสและชื่อรายการทุกแถว');
        // OPEX: Item ย่อย (รหัสมีจุด) เว้นวงเงินว่างได้ = ใช้วงเงินของ Item แม่ · Item หลักต้องมีวงเงิน
        if (rows.some((r) => !(r.amount > 0) && !(type === 'CBS' && r.dotted))) m.push('วงเงินทุกรายการ');
      }
    }
    return m;
  }

  /** ตัวเลือกบริษัทของงบ: ขอบเขตบริษัทของผู้ใช้ + (เจ้าของงบเป็น Business) เฉพาะบริษัทที่ได้รับสิทธิ์ · ยังไม่กำหนด = ทุกบริษัท */
  function budgetCompanyOptions(ownerId, current) {
    const lim = ownerCompanies(user(ownerId));
    return optList(db.master.companies.filter((c) => (scopeOk(c.code) && (!lim || lim.includes(c.code))) || c.code === current), 'code', (c) => c.code + (c.name ? ' — ' + c.name : ''), current);
  }
  /** ตัวเลือกหน่วยงานของงบ: หน่วยงานที่เจ้าของงบได้รับสิทธิ์ (รหัส — ชื่อเต็ม) · ยังไม่กำหนด = ทุกหน่วยงาน · มีหน่วยงานเดียวเลือกให้เลย */
  function budgetDeptOptions(ownerId, current) {
    const lim = ownerDepts(user(ownerId));
    const all = db.master.departments;
    const list = lim ? lim.map((c) => all.find((d) => d.code === c) || { code: c }) : all;
    const extra = current && !list.some((d) => d.code === current) ? opt(current, current + (lim ? ' (ไม่อยู่ในสิทธิ์ของเจ้าของงบ)' : ' (ไม่อยู่ในข้อมูลหลัก)'), current) : '';
    if (!list.length && !extra) return '<option value="">' + (ownerId ? '— เจ้าของงบยังไม่มีหน่วยงาน —' : '— ยังไม่มีหน่วยงาน (เพิ่มที่ข้อมูลหลัก → หน่วยงาน) —') + '</option>';
    const sel = current || (list.length === 1 && !extra ? list[0].code : '');
    return (list.length === 1 && !extra ? '' : '<option value="">— เลือกหน่วยงาน —</option>') + list.map((d) => opt(d.code, deptLabel(d.code), sel)).join('') + extra;
  }
  /** คัดลอกงบ OPEX เป็นงบร่างทันที (Business เจ้าของงบ): ทุกอย่างของงบ (Item หลัก + Item ย่อย + วงเงิน + GL + ข้อมูลโครงการ / Priority / ปีงบ) ·
   *  ไม่ติดไป: หลักฐานการอนุมัติ / ไฟล์แนบ / ประวัติ / Plan Cashflow / การใช้งบ · รหัสโครงการเติม -COPY (ต้องไม่ซ้ำ) · ตั้งเป็น "ยังกรอกไม่ครบ" ให้ตรวจผ่านฟอร์มก่อนส่ง */
  const copiesAsDraft = (src) => !!src && src.type === 'CBS' && budgetFormMode(null) === 'draft';
  function copyOpexAsDraft(src) {
    if (!copiesAsDraft(src)) return;
    const taken = (c) => codeTaken(c);
    let code = src.code + '-COPY';
    for (let n = 2; taken(code); n++) code = src.code + '-COPY' + n;
    if (!confirm('คัดลอก ' + src.code + ' เป็นงบร่างใหม่ (รหัส ' + code + ') ?')) return;
    let items = sortedItems(src).filter((it) => String(it.code || '').trim());
    if (!items.length) items = [{ code: '1', name: src.name, amount: budgetTotal(src), vat: 0 }];
    items = items.map((it) => Object.assign(JSON.parse(JSON.stringify(it)), { id: nextId('i') }));
    const at = new Date().toISOString();
    const ownerId = isProxy() ? src.ownerId : me().id;
    const target = {
      id: nextId('b'), createdAt: at, createdBy: me().id, attachments: [], history: [], revisions: [], state: 'draft',
      type: 'CBS', structure: 'items', code, name: src.name, company: src.company, fiscalYear: src.fiscalYear,
      department: src.department || '', ownerId, ownerName: '', note: src.note || '',
      listGroup: src.listGroup || '', priorityGroup: src.priorityGroup || '', investGroup: '', priorityReason: src.priorityReason || '', financeOwner: src.financeOwner || '',
      items, incomplete: true, copiedFrom: src.code
    };
    addHistory(target, 'คัดลอกจากงบ ' + src.code + ' เป็นงบร่าง', '', 'งบ ' + code);
    db.budgets.push(target);
    save();
    setFlash('success', 'คัดลอก ' + src.code + ' เป็นงบร่าง ' + code + ' แล้ว — แก้รหัสโครงการ / ปีงบ / วงเงินตามต้องการ แล้วกด "บันทึกและสร้างงบ"');
    go('#/budget/' + target.id + '/edit');
  }

  function bindBudgetForm() {
    const form = document.getElementById('budgetForm');
    if (!form) return;
    const toggle = document.getElementById('copyToggle');
    if (toggle) toggle.addEventListener('click', () => { const pnl = document.getElementById('copyPanel'); pnl.hidden = !pnl.hidden; if (!pnl.hidden) document.getElementById('copyFrom').focus(); });
    const copyBtn = document.getElementById('copyBtn');
    if (copyBtn) {
      const copySel = document.getElementById('copyFrom');
      copyBtn.disabled = !copySel.value;
      copySel.addEventListener('change', () => { copyBtn.disabled = !copySel.value; });
      copyBtn.addEventListener('click', () => {
        if (!copySel.value) return;
        const src = budgetById(copySel.value);
        if (copiesAsDraft(src)) { copyOpexAsDraft(src); return; }
        if (form.elements.code.value.trim() && !confirm('ข้อมูลที่กรอกไว้ในฟอร์มนี้จะถูกแทนที่ด้วยข้อมูลที่คัดลอก ต้องการดำเนินการต่อ?')) return;
        go('#/budget/new?copy=' + copySel.value);
      });
    }
    if (form.elements.ownerId && form.elements.ownerId.tagName === 'SELECT') {
      form.elements.ownerId.addEventListener('change', () => {
        const id = form.elements.ownerId.value;
        form.elements.department.innerHTML = budgetDeptOptions(id, '');
        const cur = form.elements.company.value;
        form.elements.company.innerHTML = budgetCompanyOptions(id, '');
        if (Array.from(form.elements.company.options).some((o) => o.value === cur)) form.elements.company.value = cur;
      });
    }
    const curType = () => (form.querySelector('[name="type"]:checked') || {}).value || 'CAPEX';
    // CAPEX / OPEX: แยกรายการ หรือ งบรวมทั้งโครงการ (ของบโดยยังไม่มีรายละเอียด Item)
    const curStructure = () => (form.querySelector('[name="structure"]:checked') || {}).value || 'items';
    const tbody = document.getElementById('itemRows');
    let itemsSubs = 0;
    const recalc = () => {
      let sum = 0;
      let n = 0;
      let subs = 0;
      Array.from(tbody.rows).forEach((tr) => {
        const code = tr.querySelector('[name="itCode"]').value.trim();
        const sub = curType() === 'CBS' && code.includes('.');
        if (sub) subs += 1; else sum += Number(tr.querySelector('[name="itAmount"]').value || 0); // OPEX: ยอดรวม = Item หลักเท่านั้น (Item ย่อยเป็นการแตกวงเงินของ Item หลัก)
        if (code || tr.querySelector('[name="itName"]').value.trim()) n += (sub ? 0 : 1);
        const lv = curType() === 'CBS' && code ? Math.min(2, code.split('.').length - 1) : 0;
        tr.className = 'lv' + lv;
        tr.dataset.level = lv;
        const addBtn = tr.querySelector('[data-add-sub-row]');
        if (addBtn) addBtn.hidden = curType() !== 'CBS' || lv >= 2; // เฉพาะ OPEX · ลึกสุด 3 ระดับ
      });
      itemsSubs = subs;
      document.getElementById('itemsTotal').textContent = money(sum);
      const project = curStructure() === 'project';
      document.getElementById('govTotal').textContent = money(project ? Number(form.elements.projAmount.value || 0) : sum);
      document.getElementById('sumType').textContent = TYPE_SHORT[curType()];
      document.getElementById('sumYear').textContent = form.elements.fiscalYear.value || '-';
      document.getElementById('sumItems').textContent = project ? 'งบรวมทั้งโครงการ' : n + ' รายการ' + (itemsSubs ? ' (+ Item ย่อย ' + itemsSubs + ')' : '');
    };
    const sync = () => {
      const t = curType();
      const st = curStructure();
      document.querySelectorAll('#budgetForm [data-for], #budgetForm [data-structure]').forEach((el) => {
        el.hidden = (el.dataset.for && el.dataset.for !== t) || (el.dataset.structure && el.dataset.structure !== st);
      });
      const introEl = document.getElementById('budgetIntro');
      if (introEl) introEl.textContent = t === 'CBS' ? introEl.dataset.cbs : introEl.dataset.capex;
      recalc();
    };
    form.querySelectorAll('[name="type"], [name="structure"]').forEach((el) => el.addEventListener('change', sync));
    form.addEventListener('input', recalc);
    form.addEventListener('change', recalc);
    form.addEventListener('click', (e) => {
      if (e.target.closest('[data-remove-item]')) {
        const tr = e.target.closest('tr');
        const code = tr.querySelector('[name="itCode"]').value.trim();
        const kids = curType() === 'CBS' && code ? Array.from(tbody.rows).filter((x) => x !== tr && x.querySelector('[name="itCode"]').value.trim().startsWith(code + '.')) : [];
        if (kids.length && !confirm('ลบ ' + code + ' พร้อม Item ย่อยข้างใต้อีก ' + kids.length + ' รายการ?')) return;
        kids.forEach((x) => x.remove());
        if (tbody.rows.length > 1) tr.remove();
        else tbody.rows[0].querySelectorAll('input').forEach((el) => { el.value = ''; });
        recalc();
      }
      const addSub = e.target.closest('[data-add-sub-row]');
      if (addSub) {
        // OPEX: แทรก Item ย่อยต่อท้ายกลุ่มของ Item นี้ — รหัสถัดไปเสนอให้ (1 → 1.1 · 1.1 → 1.1.1) · ลึกสุด 3 ระดับ
        const tr = addSub.closest('tr');
        const pcode = tr.querySelector('[name="itCode"]').value.trim();
        if (!pcode) { alert('กรอกรหัส Item ก่อนเพิ่ม Item ย่อย'); return; }
        if (pcode.split('.').length >= 3) { alert('Item ย่อยลึกได้สูงสุด 3 ระดับ (เช่น 1.1.1)'); return; }
        const codes = Array.from(tbody.rows).map((x) => x.querySelector('[name="itCode"]').value.trim());
        const nums = codes.filter((c) => c.startsWith(pcode + '.') && c.split('.').length === pcode.split('.').length + 1).map((c) => Number(c.split('.').pop())).filter((x) => !isNaN(x));
        let after = tr;
        Array.from(tbody.rows).forEach((x) => { if (x.querySelector('[name="itCode"]').value.trim().startsWith(pcode + '.')) after = x; });
        after.insertAdjacentHTML('afterend', itemRow({ code: pcode + '.' + ((nums.length ? Math.max.apply(null, nums) : 0) + 1), name: '', amount: '' }));
        after.nextElementSibling.querySelector('[name="itName"]').focus();
        recalc();
      }
      if (e.target.closest('[data-add-row]')) {
        // OPEX: เสนอรหัสถัดไปจากแถวสุดท้าย เช่น 3 → 4
        let code = '';
        const mainCodes = Array.from(tbody.rows).map((x) => x.querySelector('[name="itCode"]').value.trim()).filter((c) => /^\d+$/.test(c)).map(Number);
        if (curType() === 'CBS' && mainCodes.length) code = String(Math.max.apply(null, mainCodes) + 1);
        tbody.insertAdjacentHTML('beforeend', itemRow({ code, name: '', amount: '' }));
        tbody.rows[tbody.rows.length - 1].querySelector(code ? '[name="itName"]' : '[name="itCode"]').focus();
        recalc();
      }
    });
    sync();

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = form.elements;
      const id = form.dataset.id;
      const existing = id ? budgetById(id) : null;
      const mode = form.dataset.mode;
      const type = curType();
      const structure = curStructure();
      // บันทึกแบบร่าง (Business): ต้องมีรหัส + ชื่อเท่านั้น · สร้างงบ: ต้องกรอกครบทุกช่องที่มี *
      const asDraft = e.submitter && e.submitter.dataset.action === 'draft';
      const errors = [];
      const code = f.code.value.trim();
      if (!code) errors.push('กรุณาระบุรหัสโครงการ');
      if (!f.name.value.trim()) errors.push('กรุณาระบุชื่อโครงการ');
      if (codeTaken(code, id)) errors.push('รหัส "' + code + '" มีอยู่แล้วในระบบ (รหัสโครงการต้องไม่ซ้ำกันทั้งระบบ ทุกบริษัท)');
      const missing = budgetFormMissing(form);

      const rows = structure === 'project' ? [] : Array.from(form.querySelectorAll('#itemRows tr'));
      const val = (tr, n) => tr.querySelector('[name="' + n + '"]');
      const items = rows.map((tr) => {
        const it = {
          id: tr.dataset.itemId || '',
          code: val(tr, 'itCode').value.trim(),
          name: val(tr, 'itName').value.trim(),
          amount: round2(val(tr, 'itAmount').value)
        };
        if (type !== 'CAPEX') {
          // วงเงินกรอกรวม VAT · Item หลักไม่มีจำนวน / หน่วย (กรอกที่ Item ย่อย) · GL เดิมเก็บไว้ (ฝ่ายบัญชีใส่ / แก้ได้ที่หน้า GL)
          Object.assign(it, { qty: '', unit: '', vat: 0, glCode: tr.dataset.gl || '', glName: tr.dataset.glName || '' });
          if (type === 'CBS' && it.code.includes('.')) {
            // Item ย่อย: เก็บจำนวน / หน่วยเดิม · ถ้าไม่ได้แก้วงเงิน เก็บการแยก VAT เดิมไว้ (กรอกใหม่ = รวม VAT)
            const q = tr.dataset.qty;
            it.qty = q === '' || q === undefined ? '' : Number(q);
            it.unit = tr.dataset.unit || '';
            const oldVat = Number(tr.dataset.vat || 0);
            if (oldVat > 0 && tr.dataset.total !== '' && round2(tr.dataset.total) === it.amount) { it.vat = oldVat; it.amount = round2(it.amount - oldVat); }
          }
        }
        return it;
      }).filter((it) => it.code || it.name || it.amount);
      if (structure === 'project') {
        // งบรวมโครงการ = รายการเดียวที่เป็นตัวโครงการ
        const old = existing && existing.structure === 'project' ? existing.items[0] : null;
        items.push(Object.assign({ id: old ? old.id : '', code: code || '-', name: 'งบรวมทั้งโครงการ', amount: round2(f.projAmount.value), vat: 0,
          qty: '', unit: '', glCode: '', glName: '' }, {}));
      }

      if (!asDraft && !items.length) errors.push('ต้องมีรายการอย่างน้อย 1 รายการ');
      if (!asDraft && items.some((it) => !it.code || !it.name)) errors.push('กรุณากรอกรหัสและชื่อรายการให้ครบทุกแถว');
      if (!asDraft && missing.length) errors.push('กรอกให้ครบก่อน: ' + missing.join(' · '));
      const dup = items.map((it) => it.code).filter((c, i, arr) => c && arr.indexOf(c) !== i);
      if (dup.length) errors.push('รหัสรายการซ้ำ: ' + uniq(dup).join(', '));
      const draft = { type, items };
      if (type === 'CBS') {
        if (structure === 'items') {
          // Item ย่อยตั้งแต่ขออนุมัติ: รหัสต้องเป็น <Item หลัก>.1 หรือ <Item หลัก>.1.1 (ไม่เกิน 3 ระดับ) · มี Item แม่ครบ · วงเงินรวมไม่เกิน Item แม่
          const codes = new Set(items.map((it) => it.code));
          items.filter((it) => String(it.code).includes('.')).forEach((it) => {
            const parts = String(it.code).split('.');
            if (!/^\d+(\.\d+){1,2}$/.test(it.code)) errors.push('รหัส Item ย่อย ' + it.code + ' ไม่ถูกต้อง — ต้องเป็น 1.1 หรือ 1.1.1 (ตัวเลขคั่นด้วยจุด ไม่เกิน 3 ระดับ)');
            else if (!codes.has(parts.slice(0, -1).join('.'))) errors.push('ยังไม่มี Item ' + parts.slice(0, -1).join('.') + ' สำหรับ ' + it.code);
          });
        }
      } else {
        // CAPEX: รายการแม่ (ถ้าใช้รหัสมีจุด) ไม่มีวงเงินของตัวเอง
        items.forEach((it) => { if (!isLeaf(draft, it)) { it.amount = 0; it.vat = 0; it.qty = ''; } });
      }
      if (items.some((it) => !(it.amount > 0) && !(type === 'CBS' && String(it.code).includes('.'))) && structure === 'items') errors.push(type === 'CBS' ? 'วงเงินของ Item หลักแต่ละรายการต้องมากกว่า 0' : 'วงเงินของแต่ละรายการย่อยต้องมากกว่า 0');
      if (!(budgetTotal(draft) > 0)) errors.push('วงเงินรวมต้องมากกว่า 0');
      if (type === 'CBS' && structure === 'items') treeErrors({ type: 'CBS', items }).forEach((m) => errors.push(m));

      items.forEach((it) => { if (!it.id) it.id = nextId('i'); });
      const snapshot = snapshotItems(draft);
      if (errors.length) { showErrors(errors); return; }

      const data = {
        type, code, items, structure,
        company: f.company.value,
        fiscalYear: Number(f.fiscalYear.value),
        name: f.name.value.trim(),
        department: f.department.value.trim(),
        ownerId: f.ownerId.value || (existing ? existing.ownerId : isProxy() ? '' : me().id),
        ownerName: f.ownerId.value ? '' : (existing ? existing.ownerName || '' : ''),
        note: f.note.value.trim(),
        listGroup: f.listGroup.value,
        priorityGroup: f.priorityGroup.value,
        investGroup: type === 'CAPEX' ? f.investGroup.value : '',
        priorityReason: f.priorityReason.value.trim(),
        financeOwner: f.financeOwner.value.trim(),
        incomplete: asDraft && missing.length > 0
      };
      const at = new Date().toISOString();
      let target;
      if (mode === 'setup') data.meeting = Object.assign({ date: '', no: '', note: '', by: '' }, existing && existing.meeting, f.meetingNo ? { no: f.meetingNo.value.trim() } : {});
      if (existing) {
        target = existing;
        Object.assign(target, data, { updatedAt: at, updatedBy: me().id });
        addHistory(target, mode === 'setup' ? 'ผู้คุมงบแก้ไขงบ' : 'แก้ไขร่าง', '', 'งบ ' + code);
      } else {
        target = Object.assign({ id: nextId('b'), createdAt: at, createdBy: me().id, attachments: [], history: [], revisions: [] }, data);
        if (mode === 'setup') {
          Object.assign(target, { state: 'pending_open', setup: true });
          addHistory(target, 'ผู้คุมงบลงงบประจำปี — รอ Business ขอดำเนินการใช้งบ', target.meeting.no, 'งบ ' + code);
        } else {
          target.state = 'draft';
          addHistory(target, 'สร้างร่างคำขออนุมัติงบ', '', 'งบ ' + code);
        }
        db.budgets.push(target);
      }
      save();
      setFlash('success', mode === 'setup' ? 'บันทึกงบ ' + code + ' แล้ว — รอ ' + userName(target.ownerId) + ' ขอดำเนินการใช้งบ' + (type === 'CAPEX' ? ' (ทำ Memo ให้ผู้บริหารเซ็น)' : '')
        : asDraft ? 'บันทึกแบบร่าง ' + code + ' แล้ว' + (data.incomplete ? ' — ยังกรอกไม่ครบ กลับมาแก้ไขให้ครบแล้วกด "สร้างงบ" ก่อนส่งอนุมัติ' : '')
        : 'สร้างงบ ' + code + ' แล้ว — ' + (type === 'CBS' ? 'ทำ Memo ขออนุมัติงบ OPEX ในหน้างบ ให้ผู้อนุมัติเซ็น แล้วแนบและส่งให้ผู้คุมงบ' : 'ใช้สรุปรายการที่ขอ (PDF) จากหน้างบประกอบวาระที่ประชุม เมื่อได้มติแล้วแนบมติและส่งให้ผู้คุมงบ'));
      go('#/budget/' + target.id);
    });
  }

  // ---------------------------------------------------------------- budget detail

  // ---- ไฟล์แนบ (โหมดทดลองเก็บในเบราว์เซอร์ เป็น data URL)
  const fmtSize = (n) => (n >= 1024 * 1024 ? (n / 1024 / 1024).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
  /** รายการไฟล์แนบ: opts.del = ใส่ปุ่มลบ (data-att-del) */
  /** ไฟล์ที่แสดงอยู่บนหน้า (id → ไฟล์) ใช้เปิดดูในหน้าเว็บ */
  const ATT_REG = new Map();
  const isImageFile = (f) => /^image\//.test(f.type || '') || /^data:image\//.test(f.data || '') || /\.(png|jpe?g)$/i.test(f.name || '');
  function attachList(list, opts) {
    const files = list || [];
    files.forEach((f) => { if (f.id) ATT_REG.set(f.id, f); });
    if (!files.length) return '<p class="muted small-note">' + ((opts && opts.empty) || 'ยังไม่มีไฟล์แนบ') + '</p>';
    return '<ul class="files">' + files.map((f) => '<li><span class="file-ico" aria-hidden="true">' + (isImageFile(f) ? 'IMG' : 'PDF') + '</span><div>' +
      (f.data ? '<a href="#" data-att-view="' + esc(f.id) + '" title="เปิดดูในหน้าเว็บ">' + esc(f.name) + '</a>' +
        ' <a class="file-dl" href="' + f.data + '" download="' + esc(f.name) + '" title="ดาวน์โหลด">ดาวน์โหลด</a>' : '<span>' + esc(f.name) + '</span>') +
      '<small>' + (f.sample ? 'ไฟล์ตัวอย่าง (ไม่มีเนื้อหา)' : fmtSize(f.size)) + ' · ' + esc(userName(f.by)) + ' · ' + fmtDate(f.at) + '</small></div>' +
      (opts && opts.del ? '<button type="button" class="btn small bad" data-att-del="' + esc(f.id) + '" title="ลบไฟล์" aria-label="ลบไฟล์">' + ICO.close + '</button>' : '') + '</li>').join('') + '</ul>';
  }
  /** เปิดดูไฟล์แนบในหน้าเว็บ (PDF ด้วยตัวแสดง PDF ของเบราว์เซอร์ · รูปภาพแสดงเต็มกรอบ) */
  function openAttachment(f) {
    if (!f || !f.data) return;
    let url = f.data;
    try {
      const [head, b64] = f.data.split(',');
      const mime = (head.match(/^data:([^;]+)/) || [])[1] || f.type || 'application/pdf';
      const bin = atob(b64);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      url = URL.createObjectURL(new Blob([arr], { type: mime }));
    } catch (err) { /* ใช้ data URL เดิม */ }
    const box = document.createElement('div');
    box.className = 'viewer';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.innerHTML = '<div class="viewer-panel"><div class="viewer-head"><strong class="viewer-name">' + esc(f.name) + '</strong>' +
      '<div class="viewer-actions"><a class="btn small" href="' + url + '" target="_blank" rel="noopener">เปิดในแท็บใหม่</a>' +
      '<a class="btn small" href="' + f.data + '" download="' + esc(f.name) + '">ดาวน์โหลด</a>' +
      '<button type="button" class="btn small" data-viewer-close>ปิด ' + ICO.close + '</button></div></div>' +
      '<div class="viewer-body">' + (isImageFile(f) ? '<img src="' + url + '" alt="' + esc(f.name) + '">' : '<iframe src="' + url + '" title="' + esc(f.name) + '"></iframe>') + '</div></div>';
    const close = () => { box.remove(); document.removeEventListener('keydown', onKey); if (url !== f.data) setTimeout(() => URL.revokeObjectURL(url), 1000); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    box.addEventListener('click', (e) => { if (e.target === box || e.target.closest('[data-viewer-close]')) close(); });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(box);
    box.querySelector('[data-viewer-close]').focus();
  }
  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-att-view]');
    if (!a) return;
    e.preventDefault();
    openAttachment(ATT_REG.get(a.dataset.attView));
  });

  /** อ่านไฟล์จาก input — รับ PDF/รูปภาพ ไม่เกิน ATTACH_MAX (โหมดทดลอง) */
  function readFiles(input, slot) {
    const files = Array.from(input.files || []);
    const bad = files.filter((f) => !/pdf|png|jpe?g/i.test(f.type || f.name));
    const big = files.filter((f) => f.size > ATTACH_MAX);
    if (bad.length) { alert('รับเฉพาะไฟล์ PDF หรือรูปภาพ (PNG/JPG)'); return Promise.resolve([]); }
    if (big.length) { alert('โหมดทดลองเก็บไฟล์ในเบราว์เซอร์ได้ไม่เกิน ' + fmtSize(ATTACH_MAX) + ' ต่อไฟล์ (ระบบจริงรับไฟล์ใหญ่กว่านี้ได้)\n' + big.map((f) => f.name + ' = ' + fmtSize(f.size)).join('\n')); return Promise.resolve([]); }
    return Promise.all(files.map((f) => new Promise((resolve) => {
      const rd = new FileReader();
      rd.onload = () => resolve({ id: nextId('f'), slot, name: f.name, size: f.size, type: f.type, data: rd.result, at: new Date().toISOString(), by: me().id });
      rd.readAsDataURL(f);
    })));
  }

  const budgetStateBadge = (b) => badge(BUDGET_STATE_BADGE[b.state || 'active'], BUDGET_STATE[b.state || 'active']);
  const tlItem = (cls, title, sub, note) => '<li class="' + cls + '"><span class="tl-dot"></span><div><strong>' + title + '</strong>' +
    (sub ? '<div class="muted">' + sub + '</div>' : '') + (note ? '<div class="tl-note">' + esc(note) + '</div>' : '') + '</div></li>';
  /**
   * ประวัติการดำเนินการ (ใหม่สุดอยู่บน) — การ์ดด้านข้างแสดงล่าสุด HISTORY_LATEST รายการ
   * ที่เหลือเป็นลิงก์ข้อความ "ดูประวัติทั้งหมด" ไปหน้า #/timeline/:kind/:id (มีปุ่มย้อนกลับมาหน้าเดิม)
   * ref = { kind: 'budget' | 'request' | 'change', id } · ไม่ส่ง ref = แสดงทั้งหมดในการ์ด (หน้าประวัติเต็มใช้แบบนี้)
   */
  const HISTORY_LATEST = 3;
  const historyItems = (items) => '<ol class="timeline">' + items.map((h) => tlItem('done', esc(h.action), esc(userName(h.by)) + ' · ' + fmtDate(h.at), h.note)).join('') + '</ol>';
  function historyCard(list, title, ref) {
    const items = (list || []).slice().reverse();
    const shown = ref ? items.slice(0, HISTORY_LATEST) : items;
    return '<div class="card"><h3 class="side-title">' + (title || 'ประวัติการดำเนินการ') + '</h3>' +
      (items.length ? historyItems(shown) : '<p class="muted">ยังไม่มีประวัติ</p>') +
      (ref && items.length > HISTORY_LATEST ? '<p class="history-more"><a href="#/timeline/' + ref.kind + '/' + esc(ref.id) + '">ดูประวัติทั้งหมด (' + items.length + ' รายการ)</a></p>' : '') + '</div>';
  }
  /** หน้าประวัติเต็ม (#/timeline/:kind/:id) */
  function viewTimeline(kind, id) {
    let list, title, head, sub;
    if (kind === 'budget') {
      const b = budgetById(id);
      if (!b) return notFound();
      list = b.history; title = 'ประวัติการดำเนินการ'; head = 'งบ ' + b.code; sub = b.name;
    } else if (kind === 'request') {
      const r = requestById(id);
      if (!r || !budgetById(r.budgetId)) return notFound();
      list = r.events; title = 'บันทึกการดำเนินการ'; head = 'ใบเบิกใช้งบ ' + (r.docNo || r.no); sub = (budgetById(r.budgetId) || {}).name || '';
    } else if (kind === 'change') {
      const c = changeById(id);
      if (!c) return notFound();
      list = c.history; title = 'ประวัติการดำเนินการ'; head = 'คำขอเพิ่มงบ ' + c.no; sub = '';
    } else return notFound();
    return '<div class="page-head"><div><h1>' + title + ' · ' + esc(head) + '</h1>' + (sub ? '<div class="page-sub">' + esc(sub) + '</div>' : '') + '</div></div>' +
      '<div class="detail-layout"><div class="detail-main">' + historyCard(list, title) + '</div></div>';
  }
  /** แถบขั้นตอนของวงจรงบ (ชุดเดียวกับหน้าสร้างงบ) */
  /** กล่องขั้นตอน (การ์ดของตัวเอง ทุกหน้าเหมือนกัน) · note = ข้อความสถานะใต้แถบ (ถ้ามี) */
  const stepperHtml = (labels, idx, note) => '<div class="card stepper-card"><ol class="stepper stepper-' + labels.length + '">' + labels.map((label, i) =>
    '<li class="' + (i < idx ? 'done' : i === idx ? 'current' : '') + '"><span>' + (i + 1) + '</span><em>' + label + '</em></li>').join('') + '</ol>' + (note || '') + '</div>';
  function budgetStepper(b, note) {
    const setup = !!b.setup;
    return stepperHtml(setup ? FLOW_CTL : FLOW_BU, flowIndex(b, setup), note);
  }

  function viewBudgetDetail(id) {
    const b = budgetById(id);
    if (!b) return notFound();
    const u = me();
    const state = b.state || 'active';
    const closedB = state === 'closed';
    const active = state === 'active' || closedB; // งบที่ปิดแล้วยังแสดงยอดใช้ / ประวัติการเบิกเหมือนงบเปิดใช้
    const own = b.ownerId === u.id;
    const acts = actsFor(b); // เจ้าของงบ หรือธุรการในบริษัทที่มีสิทธิ์ (เปิดใช้งบครั้งแรกใช้ own / canOpenBudget เท่านั้น)
    const editable = acts && (state === 'draft' || state === 'returned');
    // ผู้ดูแบบสรุป (จัดซื้อ / บัญชี / Admin ที่ไม่ใช่เจ้าของงบ): เห็นข้อมูลงบ + Item + ยอด — ไม่เห็นหลักฐานอนุมัติ / Memo / ใบเบิก / คำขอเพิ่มงบ / ประวัติ
    const brief = summaryViewer() && !own && !acts;
    const us = usage(b);
    const reqs = db.requests.filter((r) => r.budgetId === b.id);
    const chgs = (db.changes || []).filter((c) => c.budgetId === b.id);
    const canRequest = state === 'active' && can('request.create') && acts;
    const manageSub = canManageSubItems(b);
    const isCapex = b.type === 'CAPEX';
    const isProject = b.structure === 'project';
    const first = (b.revisions && b.revisions[0]) ? b.revisions[0].items : [];

    // ---- หัวหน้า + ปุ่มคำสั่ง
    const actions = [];
    if (canRequest) {
      actions.push('<a class="btn primary" href="#/request/new/' + b.id + '">ขอเบิกใช้งบ</a>');
      actions.push('<a class="btn" href="#/change/new/' + b.id + '">ขอเพิ่มงบ</a>');
    } // ผู้คุมงบเพิ่มงบที่ปุ่ม "ปรับปรุงงบ" (แท็บเพิ่มงบ) ไม่มีปุ่มเพิ่มงบแยกที่หน้างบ
    if (editable) actions.push('<a class="btn" href="#/budget/' + b.id + '/edit">แก้ไขร่าง</a>');
    // คัดลอกเป็นงบใหม่: Business เจ้าของงบ (ทุกประเภท) · ผู้คุมงบ (ทุกงบ — ลงให้ Business)
    if (state !== 'cancelled' && ((acts && can('budget.create') && !proxyOnly()) || (!can('budget.create') && can('budget.manage')))) {
      // OPEX ของ Business: คัดลอกทุกอย่างเป็นงบร่างทันที (copyOpexAsDraft) · อื่นๆ เปิดฟอร์มสร้างงบที่เติมข้อมูลไว้
      actions.push(copiesAsDraft(b) ? '<button type="button" class="btn" id="copyOpexDraft" data-id="' + b.id + '">คัดลอกเป็นงบใหม่</button>'
        : '<a class="btn" href="#/budget/new?copy=' + b.id + '">คัดลอกเป็นงบใหม่</a>');
    }
    const setupEdit = b.setup && waitingOpen(b) && can('budget.manage');
    if (setupEdit) actions.push('<a class="btn" href="#/budget/' + b.id + '/edit">แก้ไขงบ</a>');
    if (canEditBudgetInfo(b)) actions.push('<a class="btn" href="#/budget/' + b.id + '/info">แก้ไขงบ</a>');
    // งบที่เปิดใช้แล้วไม่ต้องทำ Memo ขอดำเนินการใช้งบอีก (ไม่มีปุ่มที่หัวหน้า — Memo เดิมยังเปิดดูได้ในส่วน "ขอดำเนินการใช้งบครั้งแรก")
    if (!brief && !active && openFlow(b) && groupLead(b).openMemo && b.type === 'CAPEX' && (own || canViewAll() || actsFor(b))) actions.push('<a class="btn" href="#/budget/' + b.id + '/memo' + (canEditOpenMemo(groupLead(b)) ? '' : '?view=1') + '">Memo ขอดำเนินการใช้งบ</a>');
    // OPEX ที่ Business สร้างเอง ใช้ Memo ขออนุมัติงบแทนแบบฟอร์ม (ไม่มีปุ่มพิมพ์แบบฟอร์ม) · CAPEX = สรุปรายการที่ขอ (PDF)
    if (!brief && !b.setup && !usesApprMemo(b) && (own || canViewAll() || actsFor(b))) actions.push('<a class="btn" href="#/budget/' + b.id + '/form">สรุปรายการที่ขอ (PDF)</a>');
    if (!brief && usesApprMemo(b) && b.apprMemo && (own || canViewAll() || actsFor(b))) actions.push('<a class="btn" href="#/budget/' + b.id + '/memo' + (canEditApprMemo(b) ? '' : '?view=1') + '">Memo ขออนุมัติงบ</a>');
    if (manageSub) actions.push('<a class="btn" href="#/budget/' + b.id + '/items">จัดการ Item ย่อย</a>');
    if (canEditGl(b)) actions.push('<a class="btn" href="#/budget/' + b.id + '/gl">ใส่ GL Code</a>');
    if (canPlanCashflow(b)) actions.push('<a class="btn" href="#/budget/' + b.id + '/cashflow">' + (hasCashflow(b) ? 'แก้ไข Plan Cashflow' : 'วาง Plan Cashflow') + '</a>');
    if (state === 'active' && can('budget.adjust')) actions.push('<a class="btn" href="#/adjust?budget=' + b.id + '">ปรับปรุงงบ</a>');
    // ปิดงบ / เปิดงบอีกครั้ง: ผู้คุมงบเท่านั้น (งบหมดแล้วระบบไม่ปิดให้เอง)
    if (controllerOf(b) && state === 'active') actions.push('<a class="btn" id="closeBudget" href="#/budget/' + b.id + '/close">ปิดงบ</a>');
    if (controllerOf(b) && closedB) actions.push('<a class="btn" id="editClose" href="#/budget/' + b.id + '/close">แก้ไขรายละเอียดการปิดงบ</a>');
    if (controllerOf(b) && closedB) actions.push('<button type="button" class="btn" id="reopenBudget" data-id="' + b.id + '">เปิดงบอีกครั้ง</button>');
    if (editable || (setupEdit && b.state === 'pending_open')) actions.push('<button type="button" class="btn bad" id="cancelBudget">ยกเลิกงบ</button>');
    let html = '<div class="page-head detail-head"><div>' +
      '<div class="eyebrow">' + (isCapex ? 'งบลงทุน' : 'งบดำเนินงาน (' + OPEX_NOTE + ')') + ' · ' + badge(b.type, TYPE_SHORT[b.type]) + ' ' + esc(b.code) +
      ' · ' + budgetStateBadge(b) + '</div>' +
      '<h1>' + esc(b.name) + '</h1></div>' +
      (actions.length ? '<div class="head-actions">' + actions.join('') + '</div>' : '') + '</div>' + takeFlash();

    if (closedB) {
      const assets = closeAssetsOf(b);
      html += '<div class="alert warn" id="closedNote"><strong>ปิดงบแล้ว</strong> · ' + esc(userName(b.closedBy)) + ' · ' + fmtDate(b.closedAt) +
        (b.closeNote ? '<br>เหตุผล: ' + esc(b.closeNote) : '') + '<br><small>ขอเบิกใช้งบ / ขอเพิ่มงบ / ปรับปรุงงบไม่ได้ — ใบเบิกที่ออกเอกสารแล้วยังตัดงบและปิดยอดต่อได้ · งบคงเหลือค้างอยู่เท่าเดิม · ผู้คุมงบเปิดงบอีกครั้งได้</small></div>' +
        '<section class="card" id="closeAssetsCard"><h2 class="section-title">รายละเอียด Asset ที่ลงทุน</h2>' + (assets.length
          ? '<div class="table-wrap"><table class="rr-data-table"><thead><tr><th>รหัส Asset</th><th>ชื่อ Asset</th><th class="num">จำนวนเงิน (บาท)</th></tr></thead><tbody>' +
            assets.map((a) => '<tr><td class="mono">' + esc(a.code) + '</td><td>' + esc(a.name) + '</td><td class="num">' + money(a.amount) + '</td></tr>').join('') +
            '</tbody><tfoot><tr><td colspan="2"><strong>รวม ' + assets.length + ' รายการ</strong></td><td class="num"><strong>' + money(closeAssetTotal(b)) + '</strong></td></tr></tfoot></table></div>'
          : '<p class="muted">ไม่ได้บันทึกรายการ Asset ตอนปิดงบ</p>') + '</section>';
    }
    if (!active) {
      const owner = ownerLabel(b);
      const msg = {
        draft: acts ? (isCapex ? 'ร่างนี้ยังไม่ได้ส่ง — ใช้สรุปรายการที่ขอ (PDF) ประกอบวาระที่ประชุม เมื่อที่ประชุมอนุมัติแล้ว แนบมติและส่งให้ผู้คุมงบตรวจสอบด้านล่าง (ร่างค้างไว้ได้ไม่จำกัดเวลา)'
          : usesApprMemo(b) ? 'ร่างนี้ยังไม่ได้ส่ง — ทำ Memo ขออนุมัติงบ OPEX ให้ผู้อนุมัติเซ็น แล้วแนบ Memo ที่เซ็นแล้วและส่งให้ผู้คุมงบตรวจสอบด้านล่าง (ร่างค้างไว้ได้ไม่จำกัดเวลา)'
            : 'ร่างนี้ยังไม่ได้ส่ง — แนบเอกสารอนุมัติผู้บริหาร แล้วส่งให้ผู้คุมงบตรวจสอบด้านล่าง (ร่างค้างไว้ได้ไม่จำกัดเวลา)')
          : 'ร่างนี้ยังไม่ได้ส่ง (' + owner + ' ยังกรอกอยู่)',
        returned: 'ผู้คุมงบส่งกลับให้แก้ไข: ' + (b.returnReason || ''),
        review: 'ส่งแล้ว — รอผู้คุมงบตรวจ' + (isCapex ? 'มติ' : usesApprMemo(b) && b.apprMemo ? ' Memo ขออนุมัติงบ' : 'เอกสารอนุมัติ') + 'ว่าผ่านหรือส่งกลับ (ผู้อนุมัติเซ็นเอกสารนอกระบบ)',
        pending_open: own
          ? (b.setup ? 'ผู้คุมงบสร้างงบนี้ให้คุณแล้ว — ' : 'ผู้คุมงบตรวจผ่านแล้ว — ') + (needsItems(b) ? 'ลงรายละเอียด Item ให้ครบวงเงินก่อน (ด้านล่าง)' + (isCapex ? ' แล้วทำ Memo ขอดำเนินการใช้งบ' : '') : isCapex ? 'เปิดใช้งบโดยทำ Memo ให้ผู้บริหารเซ็น แนบไฟล์ที่เซ็นแล้ว และส่งให้ผู้คุมงบยืนยัน (ด้านล่าง)' : opexConfirm(b) ? 'ตรวจ Item แล้วกด "ส่งให้ผู้คุมงบยืนยัน" ด้านล่าง' : 'กด "ขอดำเนินการใช้งบ" ด้านล่างเพื่อเปิดใช้งบ')
          : 'รอ ' + owner + ' เปิดใช้งบ' + (isCapex ? ' (ทำ Memo ให้ผู้บริหารเซ็น แล้วส่งให้ผู้คุมงบตรวจ)' : ''),
        open_review: b.type === 'CBS' ? 'ส่งรายการ Item แล้ว รอผู้คุมงบยืนยัน Item และเปิดใช้งบ' : 'แนบ Memo ที่ผู้บริหารเซ็นแล้ว รอผู้คุมงบตรวจ Memo และยืนยันเปิดใช้งบ',
        open_returned: b.type === 'CBS' ? 'ผู้คุมงบส่ง Item กลับให้แก้ไข: ' + (b.returnReason || '') : 'ผู้คุมงบส่ง Memo กลับให้แก้ไข: ' + (b.returnReason || ''),
        cancelled: 'งบนี้ถูกยกเลิกแล้ว'
      }[state];
      html += budgetStepper(b, '<p class="' + (state === 'returned' || state === 'open_returned' ? 'neg' : 'muted') + '">' + esc(msg) + '</p>');
    }

    // ---- ข้อมูลหลักแบบตาราง
    const fact = (label, value, wide) => (value || value === 0
      ? '<div class="fact' + (wide ? ' wide' : '') + '"><span>' + label + '</span><strong>' + value + '</strong></div>' : '');
    const facts = '<section class="card"><div class="facts">' +
      fact('บริษัท', esc(b.company) + '<small>' + esc(companyMap()[b.company] || '') + '</small>') +
      fact('ปีงบประมาณ', esc(b.fiscalYear)) +
      fact('กลุ่มรายการ', esc(b.listGroup)) +
      fact('กลุ่ม Priority', esc(b.priorityGroup)) +
      fact('กลุ่ม Priority การลงทุน', esc(b.investGroup)) +
      fact('เจ้าของฝ่ายการเงิน (ติดตามร่วม)', esc(b.financeOwner)) +
      fact('เหตุผลสนับสนุน Priority', esc(b.priorityReason), true) +
      fact('หน่วยงาน', esc(deptLabel(b.department))) +
      fact('Business เจ้าของงบ', esc(ownerLabel(b))) +
      fact('โครงสร้างงบ', isProject ? 'งบรวมทั้งโครงการ' : (isCapex ? b.items.length + ' รายการย่อย' : ledgerItems(b).length + ' Item หลัก')) +
      fact(apprOf(b.type).short, b.meeting && b.meeting.no ? esc(b.meeting.no) + (b.meeting.date || b.meeting.by ? '<small>' + (b.meeting.date ? fmtDay(b.meeting.date) : '') + (b.meeting.by ? ' · ' + esc(b.meeting.by) : '') + '</small>' : '') : '') +
      fact('หมายเหตุ', esc(b.note), true) +
      '</div></section>';

    // ---- ตารางรายการ
    const reqBtn = (i) => (canRequest ? '<td><a class="btn small" href="#/request/new/' + b.id + '?item=' + i.id + '">ขอใช้</a></td>' : '');
    let items;
    if (isProject) {
      const it = b.items[0] || {};
      const cats = {};
      reqs.filter((r) => ['memo', 'pending', 'approved', 'closed'].includes(r.status)).forEach((r) => r.lines.forEach((l) => {
        const k = l.category || 'ไม่ระบุหมวด';
        cats[k] = round2((cats[k] || 0) + l.amount);
      }));
      items = '<h2>งบรวมทั้งโครงการ</h2><div class="table-wrap"><table><thead><tr><th>รายการ</th><th class="num">งบ</th>' +
        (active ? '<th class="num">ตัดงบแล้ว</th><th class="num">จองไว้</th><th class="num">คงเหลือ</th>' : '') + '</tr></thead><tbody>' +
        '<tr><td>' + esc(it.name || 'งบรวมทั้งโครงการ') + '' + '</td>' +
        '<td class="num">' + money(budgetTotal(b)) + '</td>' +
        (active ? '<td class="num">' + money(us.used) + '</td><td class="num">' + money(us.reserved) + '</td><td class="num"><strong>' + moneyCell(us.remaining) + '</strong></td>' : '') +
        '</tr></tbody></table></div>' +
        (active ? '<h2>สรุปการใช้งบตามรายการ</h2>' + (Object.keys(cats).length
          ? '<div class="table-wrap"><table><thead><tr><th>รายการ</th><th class="num">ยอดที่ขอใช้ (ไม่รวมที่ยกเลิก/ส่งกลับ)</th></tr></thead><tbody>' +
            Object.keys(cats).sort((x, y) => cats[y] - cats[x]).map((k) => '<tr><td>' + esc(k) + '</td><td class="num">' + money(cats[k]) + '</td></tr>').join('') + '</tbody></table></div>'
          : '<p class="muted">ยังไม่มีการเบิกใช้งบ</p>') : '');
    } else if (isCapex) {
      items = '<h2>รายการย่อย (Item No.)</h2><div class="table-wrap"><table><thead><tr>' +
        '<th>รหัสรายการย่อย</th><th>รายการ</th><th class="num">งบ</th>' + (active ? '<th class="num">ตัดงบแล้ว</th><th class="num">จองไว้</th><th class="num">คงเหลือ</th>' : '') +
        (canRequest ? '<th></th>' : '') + '</tr></thead><tbody>' +
        b.items.map((i) => {
          const iu = usage(b, i.id);
          const orig = first.find((x) => x.code === i.code);
          const origNote = !active ? '' : !orig ? '<div class="muted">เพิ่มภายหลัง</div>'
            : orig.total !== iu.approved ? '<div class="muted">เดิม ' + money(orig.total) + '</div>' : '';
          return '<tr><td class="nowrap">' + esc(i.code) + '</td><td>' + esc(i.name) +
            '</td>' +
            '<td class="num">' + money(itemTotal(i)) + origNote + '</td>' +
            (active ? '<td class="num">' + money(iu.used) + '</td><td class="num">' + money(iu.reserved) +
              '</td><td class="num nowrap"><strong>' + moneyCell(iu.remaining) + '</strong>' + (iu.remaining < 0 ? ' <span class="badge rejected">เกินงบรายการ</span>' : '') + '</td>' : '') +
            reqBtn(i) + '</tr>';
        }).join('') + '</tbody></table></div>';
    } else {
      items = '<h2>Item ของงบ (Item หลัก / Item ย่อย)</h2>' +
        '<p class="muted small-note">Item หลักกำหนดตอนตั้งงบ (ไม่มีจำนวน/หน่วย) · Item ย่อย 2 ระดับ (1.1 และ 1.1.1) เพิ่มได้เรื่อย ๆ หลังงบเปิดใช้แล้ว วงเงินรวมไม่เกิน Item หลัก และจะกำหนดวงเงินหรือไม่ก็ได้' +
        (manageSub ? ' <a class="btn small" href="#/budget/' + b.id + '/items">จัดการ Item ย่อย</a>' : '') + '</p>' +
        '<div class="table-wrap"><table><thead><tr>' +
        '<th>รหัส</th><th style="min-width:14rem">รายการ</th><th>GL</th><th class="num">งบ (รวม VAT)</th>' + (active ? '<th class="num">ตัดงบแล้ว</th><th class="num">จองไว้</th><th class="num">คงเหลือ</th>' : '') +
        (canRequest ? '<th></th>' : '') + '</tr></thead><tbody>' +
        sortedItems(b).map((i) => {
          const own = hasOwnBudget(b, i);
          const main = isMainItem(b, i);
          const iu = own ? usage(b, i.id) : usageOwn(b, i);
          const node = budgetNodeOf(b, i);
          const qty = (i.qty || i.unit) ? '<div class="muted">' + esc((i.qty ? Number(i.qty).toLocaleString('th-TH') : '') + ' ' + (i.unit || '')) + '</div>' : '';
          const alloc = childrenOf(b, i).length && own ? '<div class="muted">จัดสรรให้ Item ย่อย ' + money(allocatedOf(b, i)) + ' · ยังไม่จัดสรร ' + money(round2(itemTotal(i) - allocatedOf(b, i))) + '</div>' : '';
          return '<tr class="' + (main ? 'parent-row' : '') + '"><td class="nowrap">' + esc(i.code) + '</td>' +
            '<td style="padding-left:' + (0.75 + depth(i) * 1.1) + 'rem">' + esc(i.name) + qty + alloc + '</td>' +
            '<td>' + (i.glCode ? esc(i.glCode) + '<div class="muted">' + esc(i.glName) + '</div>' : itemGl(b, i).code ? '<span class="muted">ตาม ' + esc(itemGl(b, i).code) + '</span>' : isMainItem(b, i) ? '<span class="muted">รอบัญชี</span>' : '') + '</td>' +
            '<td class="num">' + (own ? money(itemTotal(i)) : '<span class="muted">ไม่กำหนดวงเงิน</span>') + '</td>' +
            (active ? '<td class="num">' + money(iu.used) + '</td><td class="num">' + money(iu.reserved) + '</td>' +
              '<td class="num nowrap">' + (own ? moneyCell(iu.remaining) + (iu.remaining < 0 ? ' <span class="badge rejected">เกินงบ</span>' : '') : '<span class="muted">ใช้วงเงิน Item ' + esc(node.code) + '</span>') + '</td>' : '') +
            (canRequest ? reqBtn(i) : '') + '</tr>';
        }).join('') + '</tbody></table></div>';
    }

    // ---- GL Code ที่ยังรอฝ่ายบัญชี (OPEX)
    if (missingGl(b).length) {
      items = '<div class="alert ' + (canEditGl(b) ? 'warn' : 'info') + '">ยังไม่มี GL Code ' + missingGl(b).length + ' Item หลัก (' + missingGl(b).map((x) => esc(x.code)).join(', ') + ') — ฝ่ายบัญชีใส่ทีหลังได้' +
        (canEditGl(b) ? ' <a class="btn small" href="#/budget/' + b.id + '/gl">ใส่ GL Code</a>' : '') + '</div>' + items;
    }

    // ---- Plan Cashflow (CAPEX ตั้งแต่ผู้คุมงบลงให้ Business — ยังไม่เปิดใช้งบก็วางแผนได้)
    if (cfAssigned(b) && !brief) {
      const canCf = canPlanCashflow(b);
      items += '<h2>Plan Cashflow (แผนการใช้เงินรายเดือน — งบก้อนใหญ่)</h2>' + (hasCashflow(b)
        ? (cashflowDue(b) && canCf ? '<div class="alert warn">ใช้จริง + แผนที่เหลือไม่เท่าวงเงินงบ (' + (cfNumbers(b).gap > 0 ? 'ยังไม่ได้วางแผน ' + money(cfNumbers(b).gap) : 'เกินวงเงิน ' + money(-cfNumbers(b).gap)) + ' บาท) <a class="btn small" href="#/budget/' + b.id + '/cashflow">ปรับแผนเดือนนี้เป็นต้นไป</a></div>' : '') +
          '<section class="card">' + cashflowSummary(b) + '</section>'
        : '<div class="alert ' + (canCf && actsFor(b) ? 'warn' : 'info') + '">ยังไม่ได้วาง Plan Cashflow' +
          (canCf ? ' (' + (b.type === 'CAPEX' && !isActive(b) ? 'ต้องวางให้ครบวงเงินก่อนส่ง Memo ขอเปิดใช้งบ' : 'ควรวางให้ครบวงเงิน') + ' · ไม่ต้องรอเปิดใช้งบ) <a class="btn small" href="#/budget/' + b.id + '/cashflow">วางแผนการใช้เงินรายเดือน</a>' : '') + '</div>');
    }

    // ---- หลักฐานการอนุมัติ (CAPEX: มติที่ประชุม · CBS: เอกสารอนุมัติผู้บริหาร)
    const ap = apprOf(b.type);
    let evidence = '<h2>' + ap.title + ' / หลักฐานการอนุมัติ</h2><section class="card evidence-card">';
    if (editable && b.incomplete && b.copiedFrom) {
      evidence += '<div class="alert warn">ร่างนี้คัดลอกมาจาก ' + esc(b.copiedFrom) + ' <a class="btn small" href="#/budget/' + b.id + '/edit">แก้ไขร่าง</a> ตรวจรหัสโครงการ (ระบบเติม -COPY ไว้) ปีงบประมาณ ชื่อ และวงเงิน แล้วกด "บันทึกและสร้างงบ" ก่อน จึงจะแนบเอกสารอนุมัติและส่งให้ผู้คุมงบตรวจได้</div>';
    } else if (editable && b.incomplete) {
      evidence += '<div class="alert warn">ร่างนี้ยังกรอกไม่ครบ <a class="btn small" href="#/budget/' + b.id + '/edit">แก้ไขร่าง</a> ให้ครบแล้วกด "บันทึกและสร้างงบ" ก่อน จึงจะแนบหลักฐานและส่งอนุมัติได้</div>';
    } else if (editable && usesApprMemo(b)) {
      // OPEX ที่ Business สร้างเอง: ทำ Memo → พิมพ์ให้ผู้อนุมัติเซ็น → แนบไฟล์ที่เซ็นแล้ว → ส่งผู้คุมงบตรวจ (แทนการกรอกเลขที่เอกสาร / ผู้อนุมัติเอง)
      const am = b.apprMemo;
      const afiles = b.attachments || [];
      evidence += '<form id="submitBudget" data-id="' + b.id + '" data-memo="' + (am ? esc(am.no) : '') + '"><ol class="open-steps">' +
        '<li class="' + (am ? 'done' : 'current') + '"><strong>1. ทำ Memo ขออนุมัติงบ OPEX (ใส่รายละเอียด)</strong>' + (am ? '<span>เลขที่ ' + esc(am.no) + '</span>' : '') +
          '<div class="actions"><a class="btn small' + (am ? '' : ' primary') + '" href="#/budget/' + b.id + '/memo">' + (am ? 'แก้ไข Memo' : 'ทำ Memo') + '</a>' + (am ? '<a class="btn small" href="#/budget/' + b.id + '/memo?view=1">ฉบับพิมพ์ / บันทึก PDF</a>' : '') + '</div></li>' +
        '<li class="' + (am && !afiles.length ? 'current' : am ? 'done' : '') + '"><strong>2. พิมพ์ให้ผู้อนุมัติเซ็น แล้วแนบไฟล์ Memo ที่เซ็นแล้ว (PDF หรือรูปภาพ) <span class="req-mark">*</span></strong>' +
          (am ? '<div class="field">' + attachList(afiles, { del: true, empty: 'ยังไม่ได้แนบ Memo ที่เซ็นแล้ว' }) +
            '<label class="btn small file-btn">+ แนบ Memo ที่เซ็นแล้ว<input type="file" id="budgetFiles" accept="application/pdf,image/png,image/jpeg" multiple hidden></label></div>' : '') + '</li>' +
        '<li class="' + (am && afiles.length ? 'current' : '') + '"><strong>3. ส่งให้ผู้คุมงบตรวจสอบ</strong>' +
          (am ? '<div class="actions"><button class="btn primary" type="submit"' + (afiles.length ? '' : ' disabled') + '>ส่งให้ผู้คุมงบตรวจสอบ</button>' +
            (afiles.length ? '' : '<span class="guard-hint">ต้องแนบ Memo ที่ผู้อนุมัติเซ็นแล้วก่อน</span>') + '</div>' : '') + '</li></ol></form>';
    } else if (editable) {
      // CAPEX ที่ Business เริ่มขอเอง: สรุปรายการที่ขอเป็นเอกสาร (บันทึกเป็น PDF) ไปแนบประกอบการขออนุมัติ / วาระที่ประชุม
      if (b.type === 'CAPEX' && !b.setup) {
        evidence += '<div class="alert info">ดาวน์โหลดเอกสารสรุปรายการที่ขอ (' + (b.items || []).length + ' รายการ · รวม ' + money(budgetTotal(b)) + ' บาท) ไปแนบประกอบการขออนุมัติ ' +
          '<a class="btn small" href="#/budget/' + b.id + '/form">สรุปรายการที่ขอ (PDF)</a></div>';
      }
      evidence += '<form id="submitBudget" data-id="' + b.id + '"><div class="form-grid">' +
        '<label class="field"><span>' + ap.date + '</span><input name="meetingDate" type="date" value="' + esc((b.meeting && b.meeting.date) || '') + '"></label>' +
        '<label class="field"><span>' + ap.no + '</span><input name="meetingNo" placeholder="' + ap.noEx + '" value="' + esc((b.meeting && b.meeting.no) || '') + '"></label>' +
        (ap.exec ? '<label class="field full"><span>' + ap.by + '</span><input name="meetingBy" placeholder="' + ap.byEx + '" value="' + esc((b.meeting && b.meeting.by) || '') + '"></label>' : '') +
        '<label class="field full"><span>' + ap.note + '</span><input name="meetingNote" placeholder="เช่น อนุมัติเต็มจำนวน / อนุมัติบางส่วน" value="' + esc((b.meeting && b.meeting.note) || '') + '"></label></div>' +
        '<div class="field"><span>' + ap.file + ' (PDF หรือรูปภาพ)</span>' + attachList(b.attachments, { del: true, empty: ap.empty }) +
        '<label class="btn small file-btn">+ แนบไฟล์<input type="file" id="budgetFiles" accept="application/pdf,image/png,image/jpeg" multiple hidden></label></div>' +
        '<div class="actions"><button class="btn primary" type="submit">ส่งให้ผู้คุมงบตรวจสอบ</button><button class="btn" type="button" id="saveMeeting">บันทึกข้อมูล' + (ap.exec ? 'การอนุมัติ' : 'มติ') + 'ไว้ก่อน</button></div></form>';
    } else if (usesApprMemo(b) && b.apprMemo) {
      evidence += '<p>Memo เลขที่ ' + esc(b.apprMemo.no) + apprMetaText(ap, b.meeting) + ' <a class="btn small" href="#/budget/' + b.id + '/memo?view=1">เปิด Memo</a></p>' +
        attachList(b.attachments, { empty: 'ยังไม่ได้แนบ Memo ที่เซ็นแล้ว' });
    } else {
      evidence += (b.meeting && b.meeting.no
        ? '<p>' + esc(b.meeting.no) + apprMetaText(ap, b.meeting) + (b.meeting.note ? ' · ' + esc(b.meeting.note) : '') + '</p>'
        : '<p class="muted">' + ap.none + '</p>') + attachList(b.attachments, { empty: ap.empty });
    }
    evidence += '</section>';
    // ขั้น "เปิดใช้": งบที่ผู้คุมงบสร้าง แสดงเฉพาะส่วนเปิดใช้ · งบที่ Business สร้าง แสดงหลักฐานการอนุมัติควบคู่ด้วย
    if (b.setup) evidence = openSection(b, own);
    else if (b.opening && !active) evidence = evidence + openSection(b, own);

    const chgList = chgs.length
      ? '<h2>คำขอเพิ่มงบ <span class="muted count-note">(' + chgs.length + ')</span></h2><div class="table-wrap"><table><thead><tr><th>เลขที่</th><th>เหตุผล</th><th class="num">ขอเพิ่ม</th><th>สถานะ</th></tr></thead><tbody>' +
        chgs.map((c) => '<tr><td class="nowrap"><a href="#/change/' + c.id + '">' + esc(c.no) + '</a><div class="muted">' + fmtDay(c.createdAt) + '</div></td><td>' + esc(c.reason) + '</td>' +
          '<td class="num">' + money(changeTotal(c)) + '</td><td>' + badge(CHANGE_STATE_BADGE[c.state], CHANGE_STATE[c.state]) + '</td></tr>').join('') + '</tbody></table></div>'
      : '';
    const main = brief ? facts + items : (active ? '' : evidence) + facts + items + (active ? evidence : '') + chgList +
      (active ? '<h2>ประวัติการเบิกใช้งบ <span class="muted count-note">(' + reqs.length + ')</span></h2>' + requestTable(reqs, false) : '');

    // ---- คอลัมน์ขวา
    let side = '';
    if (active) {
      side += '<div class="card total-card"><span class="muted">งบคงเหลือ</span>' +
        '<div class="total-amount' + (us.remaining < 0 ? ' neg' : '') + '">' + money(us.remaining) + ' <small>บาท</small></div>' +
        '<div style="margin:.75rem 0 .9rem">' + usageBar(us) + '</div>' +
        '<dl class="kv compact"><dt>งบที่ได้รับอนุมัติ</dt><dd>' + money(us.approved) + '</dd>' +
        '<dt>ตัดงบแล้ว</dt><dd>' + money(us.used) + '</dd>' +
        '<dt>จองไว้ (ยังไม่ตัดงบ)</dt><dd>' + money(us.reserved) + '</dd></dl></div>';
    }
    if (active && !brief) {
      const count = (st) => reqs.filter((r) => r.status === st).length;
      const stat = (label, n, cls) => '<div class="stat' + (cls ? ' ' + cls : '') + '"><strong>' + n + '</strong><span>' + label + '</span></div>';
      side += '<div class="card"><h3 class="side-title">ภาพรวมการเบิกใช้งบ</h3><div class="stats">' +
        stat('รอผู้คุมงบตรวจสอบ', count('pending'), count('pending') ? 'warn' : '') +
        stat('ออกเอกสารแล้ว (ยังไม่ปิดยอด)', count('approved')) +
        stat('ปิดยอดแล้ว', count('closed')) +
        stat('ส่งกลับ / ยกเลิก', count('rejected') + count('cancelled')) + '</div></div>';
    }
    if (!active) {
      side += '<div class="card total-card"><span class="muted">' + (b.setup ? 'วงเงินงบ' : 'วงเงินที่ขออนุมัติ') + '</span>' +
        '<div class="total-amount">' + money(budgetTotal(b)) + ' <small>บาท</small></div>' +
        '<p class="muted small-note" style="margin:var(--s-2) 0 0">สถานะ: ' + esc(BUDGET_STATE[state]) + '</p></div>';
    }
    if (state === 'review' && can('budget.verify')) {
      side += '<div class="card decision"><h3 class="side-title">' + (usesApprMemo(b) && b.apprMemo ? 'ตรวจ Memo ขออนุมัติงบ' : ap.verify) + ' (อนุมัติงบ)</h3>' +
        '<p class="muted small-note" style="margin:0 0 var(--s-3)">ตรวจว่า' + (usesApprMemo(b) && b.apprMemo ? 'Memo ที่แนบมีผู้อนุมัติลงนามครบ และ' : ap.exec ? 'เอกสารอนุมัติของผู้บริหาร' : 'มติ') + 'ตรงกับวงเงินและรายการในคำขอ ผู้คุมงบแก้ตัวงบไม่ได้ ถ้าไม่ตรงให้ส่งกลับ</p>' +
        '<form id="verifyBudget" data-id="' + b.id + '"><label class="field"><span>หมายเหตุ (จำเป็นเมื่อส่งกลับ)</span><textarea name="comment" rows="3"></textarea></label>' +
        '<div class="actions"><button class="btn primary" type="submit" data-verify="active">' + (b.type === 'CBS' ? 'ตรวจผ่านและเปิดใช้งบ' : 'ตรวจผ่าน (อนุมัติ)') + '</button>' +
        '<button class="btn bad" type="submit" data-verify="returned">ส่งกลับให้แก้ไข</button></div></form></div>';
    }
    if (state === 'open_review' && can('budget.verify') && b.type === 'CBS') {
      side += '<div class="card decision"><h3 class="side-title">ยืนยัน Item และเปิดใช้งบ</h3>' +
        '<p class="muted small-note" style="margin:0 0 var(--s-3)">Business ลงรายการ Item ของงบรวมนี้เอง — ตรวจว่ารายการและวงเงินสมเหตุสมผล ผลรวมเท่ากับวงเงินงบ ถ้าไม่ถูกต้องให้ส่งกลับให้ Business แก้ไข · เมื่อยืนยันแล้วฝ่ายบัญชีจึงใส่ GL Code ได้</p>' +
        '<form id="verifyBudget" data-id="' + b.id + '"><label class="field"><span>หมายเหตุ (จำเป็นเมื่อส่งกลับ)</span><textarea name="comment" rows="3"></textarea></label>' +
        '<div class="actions"><button class="btn primary" type="submit" data-verify="active">ยืนยัน Item และเปิดใช้งบ</button>' +
        '<button class="btn bad" type="submit" data-verify="returned">ส่งกลับให้แก้ไข</button></div></form></div>';
    } else if (state === 'open_review' && can('budget.verify')) {
      side += '<div class="card decision"><h3 class="side-title">ตรวจ Memo ขอดำเนินการใช้งบ</h3>' +
        '<p class="muted small-note" style="margin:0 0 var(--s-3)">ตรวจว่า Memo ที่แนบมีผู้บริหารลงนามครบ และวงเงิน / รายการตรงกับงบ ถ้าไม่ครบให้ส่งกลับให้ Business แก้ไข</p>' +
        '<form id="verifyBudget" data-id="' + b.id + '"><label class="field"><span>หมายเหตุ (จำเป็นเมื่อส่งกลับ)</span><textarea name="comment" rows="3"></textarea></label>' +
        '<div class="actions"><button class="btn primary" type="submit" data-verify="active">ยืนยัน Memo และเปิดใช้งบ</button>' +
        '<button class="btn bad" type="submit" data-verify="returned">ส่งกลับให้แก้ไข</button></div></form></div>';
    }
    if (active && b.revisions.length && !brief) {
      side += '<div class="card"><h3 class="side-title">ประวัติการปรับงบ' + (isCapex ? '' : ' (Revise OPEX)') + '</h3><ol class="timeline">' +
        b.revisions.slice().reverse().map((rv, idx, arr) => {
          const prevRv = arr[idx + 1];
          const diff = prevRv ? round2(rv.total - prevRv.total) : 0;
          return tlItem(rv.no === 0 ? 'done' : 'approved',
            (rv.no === 0 ? 'เปิดใช้งบ' : 'ปรับครั้งที่ ' + rv.no) + ' · ' + money(rv.total) +
              (diff ? ' <span class="' + (diff > 0 ? 'pos' : 'neg') + '">(' + (diff > 0 ? '+' : '') + money(diff) + ')</span>' : ''),
            esc(userName(rv.by)) + ' · ' + fmtDate(rv.at), rv.note);
        }).join('') + '</ol></div>';
    }
    if (!brief) side += historyCard(b.history, null, { kind: 'budget', id: b.id });

    return html + '<div class="detail-layout"><div class="detail-main">' + main + '</div><aside class="detail-side">' + side + '</aside></div>';
  }

  function bindBudgetDetail() {
    bindOpenSection();
    const copyDraft = document.getElementById('copyOpexDraft');
    if (copyDraft) copyDraft.addEventListener('click', () => copyOpexAsDraft(budgetById(copyDraft.dataset.id)));
    const sub = document.getElementById('submitBudget');
    const cancel = document.getElementById('cancelBudget');
    const verify = document.getElementById('verifyBudget');
    const reopenBtn = document.getElementById('reopenBudget');
    if (reopenBtn) {
      reopenBtn.addEventListener('click', () => {
        const b = budgetById(reopenBtn.dataset.id);
        if (!b || !controllerOf(b) || !isClosedBudget(b) || !confirm('เปิดงบ ' + b.code + ' อีกครั้ง ?')) return;
        b.state = 'active';
        delete b.closedAt; delete b.closedBy; // เหตุผล / รายการ Asset เก็บไว้ใช้ต่อถ้าปิดงบอีกครั้ง
        addHistory(b, 'เปิดงบอีกครั้ง', '', 'งบ ' + b.code);
        save();
        setFlash('success', 'เปิดงบ ' + b.code + ' อีกครั้งแล้ว');
        go('#/budget/' + b.id);
      });
    }
    if (cancel) {
      cancel.addEventListener('click', () => {
        const b = budgetById(location.hash.split('/')[2]);
        const what = 'งบ';
        if (!b || !confirm('ยกเลิก' + what + ' ' + b.code + ' ?')) return;
        b.state = 'cancelled';
        addHistory(b, 'ยกเลิก' + what, '', 'งบ ' + b.code);
        save();
        setFlash('info', 'ยกเลิก' + what + ' ' + b.code + ' แล้ว');
        go('#/budget/' + b.id);
      });
    }
    if (sub) {
      const b = budgetById(sub.dataset.id);
      const keepMeeting = () => {
        if (!sub.elements.meetingNo) return; // OPEX ที่ใช้ Memo ไม่มีช่องกรอกเลขที่ / ผู้อนุมัติ — ระบบเติมจาก Memo ตอนส่ง
        b.meeting = { date: sub.elements.meetingDate.value, no: sub.elements.meetingNo.value.trim(), note: sub.elements.meetingNote.value.trim(),
          by: sub.elements.meetingBy ? sub.elements.meetingBy.value.trim() : '' };
      };
      const budgetFilesIn = sub.querySelector('#budgetFiles'); // OPEX ที่ใช้ Memo: ช่องแนบไฟล์โผล่หลังทำ Memo แล้วเท่านั้น
      if (budgetFilesIn) budgetFilesIn.addEventListener('change', async (e) => {
        const files = await readFiles(e.target, 'resolution');
        if (!files.length) return;
        keepMeeting();
        b.attachments = (b.attachments || []).concat(files);
        addHistory(b, apprOf(b.type).exec ? 'แนบไฟล์เอกสารอนุมัติ' : 'แนบไฟล์มติ', files.map((f) => f.name).join(', '), 'งบ ' + b.code);
        if (!save()) return;
        go('#/budget/' + b.id);
      });
      sub.addEventListener('click', (e) => {
        const del = e.target.closest('[data-att-del]');
        if (!del) return;
        const f = b.attachments.find((x) => x.id === del.dataset.attDel);
        if (!f || !confirm('ลบไฟล์ ' + f.name + ' ?')) return;
        keepMeeting();
        b.attachments = b.attachments.filter((x) => x !== f);
        addHistory(b, apprOf(b.type).exec ? 'ลบไฟล์เอกสารอนุมัติ' : 'ลบไฟล์มติ', f.name, 'งบ ' + b.code);
        save();
        go('#/budget/' + b.id);
      });
      const saveMeetingBtn = sub.querySelector('#saveMeeting');
      if (saveMeetingBtn) saveMeetingBtn.addEventListener('click', () => {
        keepMeeting();
        addHistory(b, apprOf(b.type).exec ? 'บันทึกข้อมูลการอนุมัติ' : 'บันทึกข้อมูลมติ', b.meeting.no, 'งบ ' + b.code);
        save();
        setFlash('success', 'บันทึกข้อมูล' + (apprOf(b.type).exec ? 'การอนุมัติ' : 'มติ') + 'ไว้แล้ว (ยังไม่ได้ส่งตรวจ)');
        go('#/budget/' + b.id);
      });
      sub.addEventListener('submit', (e) => {
        e.preventDefault();
        keepMeeting();
        const errors = [];
        const ap = apprOf(b.type);
        const viaMemo = usesApprMemo(b);
        if (viaMemo) {
          if (!b.apprMemo) errors.push('กรุณาทำ Memo ขออนุมัติงบ OPEX ก่อน');
          if (!(b.attachments || []).length) errors.push('กรุณาแนบไฟล์ Memo ที่ผู้อนุมัติเซ็นแล้ว');
        } else {
          if (!b.meeting.no) errors.push('กรุณาระบุ' + ap.no);
          if (ap.exec && !b.meeting.by) errors.push('กรุณาระบุ' + ap.by);
          if (!b.attachments.length) errors.push('กรุณาแนบ' + ap.file);
        }
        if (errors.length) { alert(errors.join('\n')); return; }
        // เติมข้อมูลหลักฐานจาก Memo (เลขที่ Memo / ผู้อนุมัติ) ให้รายงาน / ส่งออกยังอ่านได้เหมือนเดิม
        if (viaMemo) b.meeting = { date: today(), no: b.apprMemo.no, note: '', by: ((b.apprMemo.doc || {}).approvers || [])[0] || (b.apprMemo.doc || {}).signerName || '' };
        b.state = 'review';
        b.submittedAt = new Date().toISOString();
        addHistory(b, viaMemo ? 'แนบ Memo ที่ผู้อนุมัติเซ็นแล้วและส่งให้ผู้คุมงบตรวจสอบ' : ap.exec ? 'แนบเอกสารอนุมัติผู้บริหารและส่งให้ผู้คุมงบตรวจสอบ' : 'แนบมติที่ประชุมและส่งให้ผู้คุมงบตรวจสอบ', b.meeting.no, 'งบ ' + b.code);
        save();
        setFlash('success', 'ส่งงบ ' + b.code + ' ให้ผู้คุมงบตรวจสอบแล้ว');
        go('#/budget/' + b.id);
      });
    }
    if (verify) {
      let decision = 'active';
      verify.querySelectorAll('[data-verify]').forEach((btn) => btn.addEventListener('click', () => { decision = btn.dataset.verify; }));
      verify.addEventListener('submit', (e) => {
        e.preventDefault();
        const b = budgetById(verify.dataset.id);
        const comment = verify.elements.comment.value.trim();
        if (decision === 'returned' && !comment) { alert('กรุณาระบุเหตุผลที่ส่งกลับ'); return; }
        const at = new Date().toISOString();
        if (b.state === 'open_review' && b.type === 'CBS') {
          // OPEX ที่ Business ลง Item เอง: ผู้คุมงบยืนยัน Item (ไม่มี Memo) → เปิดใช้งบ · หรือส่งกลับให้แก้ Item
          if (decision === 'active') {
            b.breakdown = Object.assign({}, b.breakdown, { confirmedBy: me().id, confirmedAt: at });
            activateBudget(b, me().id, 'ผู้คุมงบยืนยัน Item และเปิดใช้งบ' + (comment ? ' — ' + comment : ''));
            addHistory(b, 'ผู้คุมงบยืนยัน Item และเปิดใช้งบ', comment, 'งบ ' + b.code);
            setFlash('success', 'ยืนยัน Item และเปิดใช้งบ ' + b.code + ' แล้ว — ' + userName(b.ownerId) + ' ขอเบิกใช้งบได้ · ฝ่ายบัญชีใส่ GL Code ได้');
          } else {
            Object.assign(b, { state: 'open_returned', returnReason: comment });
            addHistory(b, 'ส่งรายการ Item กลับให้แก้ไข', comment, 'งบ ' + b.code);
            setFlash('info', 'ส่ง ' + b.code + ' กลับให้ Business แก้ไข Item แล้ว');
          }
          save();
          go('#/budget/' + b.id);
          return;
        }
        if (b.state === 'open_review') {
          const lead = groupLead(b);
          const members = groupMembers(lead);
          const memoNo = lead.openMemo.no;
          const codes = members.map((x) => x.code).join(', ');
          if (decision === 'active' && cfNotReady(members).length) { alert('Plan Cashflow ของ ' + cfNotReady(members).map((x) => x.code).join(', ') + ' ยังไม่ครบวงเงินงบ — ส่งกลับให้ Business วางแผนให้ครบก่อน'); return; }
          if (decision === 'active') {
            members.forEach((m) => {
              activateBudget(m, me().id, 'ขอดำเนินการใช้งบตาม Memo ' + memoNo + (comment ? ' — ' + comment : ''));
              addHistory(m, 'ผู้คุมงบยืนยัน Memo และเปิดใช้งบ', comment, memoNo);
            });
            setFlash('success', 'ยืนยัน Memo และเปิดใช้งบ ' + codes + ' แล้ว — Business ขอเบิกใช้งบได้');
          } else {
            members.forEach((m) => {
              Object.assign(m, { state: 'open_returned', returnReason: comment });
              addHistory(m, 'ส่ง Memo ขอดำเนินการใช้งบกลับให้แก้ไข', comment, memoNo);
            });
            setFlash('info', 'ส่ง Memo ขอดำเนินการใช้งบ ' + codes + ' กลับให้ Business แก้ไขแล้ว');
          }
          save();
          go('#/budget/' + b.id);
          return;
        }
        if (decision === 'active' && b.type === 'CBS') {
          // OPEX ที่ Business สร้าง: ผู้คุมงบตรวจเอกสารอนุมัติ (ไม่มี Memo) แล้วยืนยันเปิดใช้งบเลย — ขั้นเดียว
          Object.assign(b, { approvedAt: at, approvedBy: me().id });
          activateBudget(b, me().id, 'ผู้คุมงบตรวจเอกสารอนุมัติและยืนยันเปิดใช้งบ' + (comment ? ' — ' + comment : ''));
          addHistory(b, 'ผู้คุมงบตรวจเอกสารอนุมัติและยืนยันเปิดใช้งบ', comment, 'งบ ' + b.code);
          setFlash('success', 'ตรวจผ่านและเปิดใช้งบ ' + b.code + ' แล้ว — ' + userName(b.ownerId) + ' ขอเบิกใช้งบได้');
        } else if (decision === 'active') {
          // ตรวจผ่าน = อนุมัติ → เข้าขั้น "เปิดใช้" (CAPEX: Business ทำ Memo ให้ผู้บริหารเซ็น ส่งให้ผู้คุมงบยืนยัน)
          Object.assign(b, { state: 'pending_open', opening: true, approvedAt: at, approvedBy: me().id, returnReason: '' });
          addHistory(b, 'ผู้คุมงบตรวจผ่าน (อนุมัติ) — รอ Business เปิดใช้งบ', comment, 'งบ ' + b.code);
          setFlash('success', 'ตรวจผ่านงบ ' + b.code + ' แล้ว — รอ ' + userName(b.ownerId) + ' เปิดใช้งบ' + (b.type === 'CAPEX' ? ' (ทำ Memo ให้ผู้บริหารเซ็น)' : ''));
        } else {
          Object.assign(b, { state: 'returned', returnReason: comment });
          addHistory(b, 'ส่งกลับให้แก้ไข', comment, 'งบ ' + b.code);
          setFlash('info', 'ส่งงบ ' + b.code + ' กลับให้ Business แก้ไขแล้ว');
        }
        save();
        go('#/budget/' + b.id);
      });
    }
  }

  // ---------------------------------------------------------------- ขอดำเนินการใช้งบครั้งแรก (งบที่ผู้คุมงบลงไว้)

  /** เปิดใช้งบ: บันทึกวงเงินตั้งต้น (ครั้งที่ 0) ไว้เทียบเมื่อปรับงบภายหลัง */
  function activateBudget(b, by, note) {
    const at = new Date().toISOString();
    Object.assign(b, { state: 'active', activatedAt: at, activatedBy: by, returnReason: '' });
    b.revisions = [{ no: 0, at, by, note, total: budgetTotal(b), items: snapshotItems(b) }];
  }
  /** Business เจ้าของงบทำ Memo / กดขอดำเนินการใช้งบได้ */
  /** เปิดใช้งบครั้งแรก: Business เจ้าของงบเท่านั้น — ธุรการ (business.proxy) ทำแทนไม่ได้ */
  /**
   * งบที่ผู้คุมงบลงเป็น "งบรวมทั้งโครงการ" ต้องลงรายละเอียด Item ให้ครบ (ผลรวม = วงเงินรวม) ก่อน Business ทำ Memo / ขอเปิดใช้งบ
   * Business เจ้าของงบหรือธุรการลงรายละเอียดได้ที่ #/budget/:id/breakdown
   */
  const needsItems = (b) => b.structure === 'project' && openFlow(b) && waitingOpen(b);
  /** OPEX ที่ Business ลง Item เอง (งบรวมที่ผู้คุมงบลงไว้): ผู้คุมงบต้องยืนยัน Item ก่อนเปิดใช้งบ · b.breakdown = { by, at } บันทึกตอนลง Item */
  const opexConfirm = (b) => b.type === 'CBS' && !!b.breakdown;
  /** ผู้คุมงบส่งกลับแล้ว Business แก้ Item ใหม่ได้ */
  const redoBreakdown = (b) => opexConfirm(b) && b.state === 'open_returned';
  const canBreakdown = (b) => (needsItems(b) || redoBreakdown(b)) && actsFor(b) && can('request.create');
  /** Memo รวมหลายงบ (CAPEX): งบหลัก (lead) เก็บ Memo ทั้งใบใน openMemo (มี group = รายการ id) · งบที่รวมเก็บ openGroup { lead, no } */
  const groupLead = (b) => (b.openGroup && budgetById(b.openGroup.lead)) || b;
  const groupMembers = (lead) => ((lead.openMemo && lead.openMemo.group) || [lead.id]).map(budgetById).filter(Boolean);
  const canOpenBudget = (b) => openFlow(b) && waitingOpen(b) && b.ownerId === me().id && can('request.create') && !isProxy() && !needsItems(b) && groupLead(b) === b;
  const canEditOpenMemo = (b) => b.type === 'CAPEX' && canOpenBudget(b);
  /**
   * Memo ขออนุมัติงบ OPEX (Business สร้างงบเอง): เก็บที่ b.apprMemo = { no, doc, createdAt } — ไฟล์ Memo ที่ผู้อนุมัติเซ็นแล้วอยู่ใน b.attachments (slot resolution)
   * ขั้นตอนเหมือน Memo ขอเปิดใช้งบของ CAPEX: ทำ Memo → พิมพ์ / บันทึก PDF → ผู้อนุมัติเซ็น → แนบไฟล์ที่เซ็นแล้ว → ส่งผู้คุมงบตรวจ
   */
  const memoKeyOf = (b) => (b.type === 'CBS' ? 'apprMemo' : 'openMemo');
  const usesApprMemo = (b) => b.type === 'CBS' && !b.setup;
  const canEditApprMemo = (b) => usesApprMemo(b) && !b.incomplete && actsFor(b) && (b.state === 'draft' || b.state === 'returned');

  /** ส่วน "ขอดำเนินการใช้งบครั้งแรก" ในหน้างบ */
  function openSection(b, own) {
    const capex = b.type === 'CAPEX';
    const m = b.openMemo;
    let h = '<h2>ขอดำเนินการใช้งบครั้งแรก</h2><section class="card evidence-card open-card">';
    if (needsItems(b)) {
      h += '<div class="alert warn">งบนี้ผู้คุมงบลงเป็น "งบรวมทั้งโครงการ" — ต้องลงรายละเอียด Item ให้ครบ (ผลรวมเท่ากับวงเงิน ' + money(budgetTotal(b)) + ' บาท) ก่อน' +
        (capex ? 'ทำ Memo ขอดำเนินการใช้งบ' : 'ขอดำเนินการใช้งบ') + '</div>' +
        (canBreakdown(b) ? '<div class="actions"><a class="btn primary" href="#/budget/' + b.id + '/breakdown">ลงรายละเอียด Item</a></div>'
          : '<p class="muted">รอ ' + esc(ownerLabel(b)) + ' (หรือธุรการ) ลงรายละเอียด Item</p>');
      return h + '</section>';
    }
    const lead = groupLead(b);
    if (lead !== b) {
      return h + '<p>งบนี้รวมอยู่ใน Memo เลขที่ ' + esc((lead.openMemo || {}).no || (b.openGroup || {}).no) + ' ร่วมกับงบ <a href="#/budget/' + lead.id + '">' + esc(lead.code) +
        '</a> — ทำ Memo แนบไฟล์ และส่งให้ผู้คุมงบที่งบหลักนั้น (สถานะ: ' + esc(BUDGET_STATE[b.state]) + ')</p></section>';
    }
    const members = capex ? groupMembers(b) : [b];
    if (members.length > 1) {
      h += '<div class="alert info">Memo เลขที่ ' + esc(b.openMemo.no) + ' รวม ' + members.length + ' งบ: ' + members.map((x) => '<a href="#/budget/' + x.id + '">' + esc(x.code) + '</a> (' + money(budgetTotal(x)) + ')').join(' · ') +
        ' · รวมวงเงิน ' + money(members.reduce((n, x) => n + budgetTotal(x), 0)) + ' บาท' +
        (canOpenBudget(b) ? ' <button type="button" class="btn small" id="ungroupMemo" data-id="' + b.id + '">ยกเลิกการรวม Memo</button>' : '') + '</div>';
    }
    if (!capex) {
      if (isLive(b)) h += '<p>เปิดใช้งบแล้วโดย ' + esc(userName(b.activatedBy)) + ' · ' + fmtDate(b.activatedAt) +
        (opexConfirm(b) && b.breakdown.confirmedBy ? ' · ผู้คุมงบยืนยัน Item โดย ' + esc(userName(b.breakdown.confirmedBy)) : '') + '</p>';
      else if (b.state === 'open_review') h += '<p>ส่งรายการ Item ให้ผู้คุมงบยืนยันแล้ว' + (b.submittedAt ? ' เมื่อ ' + fmtDate(b.submittedAt) : '') + ' — รอผู้คุมงบยืนยัน Item และเปิดใช้งบ (ระหว่างนี้แก้ Item ไม่ได้)</p>';
      else if (canOpenBudget(b) && opexConfirm(b)) {
        h += (b.state === 'open_returned' ? '<div class="alert warn">ผู้คุมงบส่งกลับให้แก้ไข: ' + esc(b.returnReason || '') + '</div>' : '') +
          '<p class="muted small-note">ตรวจรายการ Item และวงเงินด้านล่าง ถ้าถูกต้องกด "ส่งให้ผู้คุมงบยืนยัน" — ผู้คุมงบยืนยัน Item แล้วงบจึงเปิดใช้ (OPEX ไม่ต้องทำ Memo · GL ฝ่ายบัญชีใส่ได้หลังเปิดใช้งบ)</p>' +
          '<div class="actions"><button type="button" class="btn primary" id="submitOpexConfirm" data-id="' + b.id + '">ส่งให้ผู้คุมงบยืนยัน</button>' +
          (canBreakdown(b) ? '<a class="btn" href="#/budget/' + b.id + '/breakdown">แก้รายการ Item</a>' : '') + '</div>';
      } else if (canOpenBudget(b)) {
        h += '<p class="muted small-note">ตรวจรายการและวงเงินด้านล่าง ถ้าถูกต้องกด "ขอดำเนินการใช้งบ" เพื่อเริ่มขอเบิกใช้งบ (OPEX ไม่ต้องทำ Memo) · ถ้าวงเงิน / Item ไม่ถูกต้อง แจ้งผู้คุมงบให้แก้ก่อน</p>' +
          '<div class="actions"><button type="button" class="btn primary" id="openBudget" data-id="' + b.id + '">ขอดำเนินการใช้งบ</button></div>';
      } else h += '<p class="muted">รอ ' + esc(ownerLabel(b)) + ' กดขอดำเนินการใช้งบ</p>';
      return h + '</section>';
    }
    // CAPEX: Memo ขอดำเนินการใช้งบ
    if (canOpenBudget(b)) {
      const files = (m && m.files) || [];
      h += '<ol class="open-steps">' +
        '<li class="' + (m ? 'done' : 'current') + '"><strong>1. กรอก Memo ขอดำเนินการใช้งบ</strong>' + (m ? '<span>เลขที่ ' + esc(m.no) + '</span>' : '') +
          '<div class="actions"><a class="btn small' + (m ? '' : ' primary') + '" href="#/budget/' + b.id + '/memo">' + (m ? 'แก้ไข Memo' : 'ทำ Memo') + '</a>' + (m ? '<a class="btn small" href="#/budget/' + b.id + '/memo?view=1">ฉบับพิมพ์ / บันทึก PDF</a>' : '') + '</div></li>' +
        '<li class="' + (m && !files.length ? 'current' : m ? 'done' : '') + '"><strong>2. พิมพ์ให้ผู้บริหารเซ็น แล้วแนบไฟล์ที่เซ็นแล้ว <span class="req-mark">*</span></strong>' +
          (m ? '<div id="openMemoFiles" data-id="' + b.id + '">' + attachList(files, { del: true, empty: 'ยังไม่ได้แนบ Memo ที่เซ็นแล้ว' }) +
            '<label class="btn small file-btn">+ แนบ Memo ที่เซ็นแล้ว<input type="file" id="openMemoFile" accept="application/pdf,image/png,image/jpeg" multiple hidden></label></div>' : '') + '</li>' +
        '<li class="' + (m && files.length ? 'current' : '') + '"><strong>3. ส่งให้ผู้คุมงบตรวจ Memo และยืนยันขอดำเนินการใช้งบ</strong>' +
          (m ? '<div class="actions"><button type="button" class="btn primary" id="submitOpenMemo" data-id="' + b.id + '"' + (files.length && !cfNotReady(groupMembers(b)).length ? '' : ' disabled') + '>ส่ง Memo ให้ผู้คุมงบ</button>' +
            (files.length ? '' : '<span class="guard-hint">ต้องแนบ Memo ที่ผู้บริหารเซ็นแล้วก่อน</span>') + '</div>' : '') + '</li></ol>' +
        (cfNotReady(groupMembers(b)).length ? '<div class="alert warn">ต้องวาง Plan Cashflow ให้ครบวงเงินงบก่อนส่ง Memo ขอเปิดใช้งบ: ' +
          cfNotReady(groupMembers(b)).map((x) => esc(x.code) + ' (' + (cfOpenGap(x) > 0 ? 'ยังไม่ได้วางแผน ' + money(cfOpenGap(x)) : 'แผนเกินวงเงิน ' + money(-cfOpenGap(x))) + ' บาท) <a class="btn small" href="#/budget/' + x.id + '/cashflow">วาง Plan Cashflow</a>').join(' · ') + '</div>' : '');
    } else if (m) {
      h += '<p>Memo เลขที่ ' + esc(m.no) + (m.signers ? ' · ผู้บริหารที่ลงนาม: ' + esc(m.signers) : '') +
        (m.submittedAt ? ' · ส่งเมื่อ ' + fmtDate(m.submittedAt) : '') + ' <a class="btn small" href="#/budget/' + b.id + '/memo?view=1">เปิด Memo</a></p>' +
        attachList(m.files, { empty: 'ยังไม่ได้แนบ Memo ที่เซ็นแล้ว' }) +
        (isLive(b) ? '<p class="muted small-note">เปิดใช้งบแล้วโดย ' + esc(userName(b.activatedBy)) + ' · ' + fmtDate(b.activatedAt) + '</p>' : '');
    } else {
      h += '<p class="muted">รอ ' + esc(ownerLabel(b)) + ' ทำ Memo ขอดำเนินการใช้งบ ให้ผู้บริหารเซ็น แล้วส่งให้ผู้คุมงบตรวจ</p>';
    }
    return h + '</section>';
  }

  /** OPEX ที่ Business ลง Item เอง: ส่งให้ผู้คุมงบยืนยัน (ไม่มี Memo) */
  function submitOpexConfirm(b, note) {
    Object.assign(b, { state: 'open_review', submittedAt: new Date().toISOString(), returnReason: '' });
    addHistory(b, 'Business ส่งรายการ Item ให้ผู้คุมงบยืนยันเปิดใช้งบ', note || '', 'งบ ' + b.code);
  }

  function bindOpenSection() {
    const openBtn = document.getElementById('openBudget');
    if (openBtn) openBtn.addEventListener('click', () => {
      const b = budgetById(openBtn.dataset.id);
      if (!canOpenBudget(b) || !confirm('ขอดำเนินการใช้งบ ' + b.code + ' วงเงิน ' + money(budgetTotal(b)) + ' บาท ?')) return;
      activateBudget(b, me().id, 'Business ขอดำเนินการใช้งบ');
      addHistory(b, 'Business ขอดำเนินการใช้งบ', '', 'งบ ' + b.code);
      save();
      setFlash('success', 'ขอดำเนินการใช้งบ ' + b.code + ' แล้ว — ขอเบิกใช้งบได้');
      go('#/budget/' + b.id);
    });
    const confirmBtn = document.getElementById('submitOpexConfirm');
    if (confirmBtn) confirmBtn.addEventListener('click', () => {
      const b = budgetById(confirmBtn.dataset.id);
      if (!canOpenBudget(b) || !opexConfirm(b) || !confirm('ส่งรายการ Item ของ ' + b.code + ' วงเงิน ' + money(budgetTotal(b)) + ' บาท ให้ผู้คุมงบยืนยัน ?')) return;
      submitOpexConfirm(b);
      save();
      setFlash('success', 'ส่ง ' + b.code + ' ให้ผู้คุมงบยืนยัน Item แล้ว — เมื่อยืนยันงบจะเปิดใช้');
      go('#/budget/' + b.id);
    });
    const box = document.getElementById('openMemoFiles');
    if (box) {
      const b = budgetById(box.dataset.id);
      box.querySelector('#openMemoFile').addEventListener('change', async (e) => {
        const files = await readFiles(e.target, 'openMemo');
        if (!files.length) return;
        b.openMemo.files = (b.openMemo.files || []).concat(files);
        addHistory(b, 'แนบ Memo ขอดำเนินการใช้งบที่เซ็นแล้ว', files.map((f) => f.name).join(', '), b.openMemo.no);
        if (!save()) return;
        render();
      });
      box.addEventListener('click', (e) => {
        const del = e.target.closest('[data-att-del]');
        if (!del) return;
        const f = b.openMemo.files.find((x) => x.id === del.dataset.attDel);
        if (!f || !confirm('ลบไฟล์ ' + f.name + ' ?')) return;
        b.openMemo.files = b.openMemo.files.filter((x) => x !== f);
        addHistory(b, 'ลบไฟล์ Memo ขอดำเนินการใช้งบ', f.name, b.openMemo.no);
        save();
        render();
      });
    }
    const ungroup = document.getElementById('ungroupMemo');
    if (ungroup) ungroup.addEventListener('click', () => {
      const lead = budgetById(ungroup.dataset.id);
      if (!canOpenBudget(lead) || !confirm('ยกเลิกการรวม Memo ' + lead.openMemo.no + ' ? (งบที่รวมไว้จะกลับไปรอทำ Memo แยก และ Memo ใบนี้จะถูกลบ)')) return;
      groupMembers(lead).forEach((m) => { delete m.openGroup; addHistory(m, 'ยกเลิกการรวม Memo ขอดำเนินการใช้งบ', '', lead.openMemo.no); });
      delete lead.openMemo;
      save();
      setFlash('info', 'ยกเลิกการรวม Memo แล้ว');
      go('#/budget/' + lead.id);
    });
    const send = document.getElementById('submitOpenMemo');
    if (send) send.addEventListener('click', () => {
      const b = budgetById(send.dataset.id);
      if (!canOpenBudget(b)) return;
      if (!(b.openMemo.files || []).length) { alert('กรุณาแนบไฟล์ Memo ที่ผู้บริหารเซ็นแล้วก่อนส่งให้ผู้คุมงบ'); return; }
      const members = groupMembers(b);
      const notReady = cfNotReady(members);
      if (notReady.length) { alert('วาง Plan Cashflow ให้ครบวงเงินงบก่อนส่ง Memo: ' + notReady.map((x) => x.code).join(', ')); return; }
      b.openMemo.signers = openMemoDocOf(b).approvers.join(' / ');
      b.openMemo.submittedAt = new Date().toISOString();
      members.forEach((m) => {
        m.state = 'open_review';
        m.submittedAt = b.openMemo.submittedAt;
        addHistory(m, 'ส่ง Memo ขอดำเนินการใช้งบให้ผู้คุมงบตรวจ' + (members.length > 1 ? ' (Memo รวม ' + members.length + ' งบ)' : ''), b.openMemo.signers, b.openMemo.no);
      });
      save();
      setFlash('success', 'ส่ง Memo ' + b.openMemo.no + (members.length > 1 ? ' (รวม ' + members.length + ' งบ)' : '') + ' ให้ผู้คุมงบตรวจแล้ว — รอยืนยันขอดำเนินการใช้งบ');
      go('#/budget/' + b.id);
    });
  }

  /** ค่าเริ่มต้นของ Memo ขอดำเนินการใช้งบ (CAPEX) */
  function openMemoModel(b) {
    const cname = (c) => companyMap()[c] || c;
    const mp = defaultMemoParties(b, b.company);
    const m = b.meeting || {};
    const members = groupMembers(groupLead(b));
    const multi = members.length > 1;
    const total = round2(members.reduce((n, x) => n + budgetTotal(x), 0));
    const amt = (v) => money(v) + ' บาท (' + bahtText(v) + ')';
    const items = multi
      ? members.reduce((arr, x) => arr.concat((x.structure === 'project' ? [] : leaves(x)).map((it) => Object.assign({}, it, { code: x.code + ' / ' + it.code }))), [])
      : (b.structure === 'project' ? [] : b.type === 'CBS' ? ledgerItems(b) : leaves(b)); // OPEX: แสดง Item หลัก · Item ย่อยแสดงใต้ Item หลักในตาราง
    const defaults = {
      to: (mp.to.length ? mp.to : ['ผู้บริหาร']).concat([cname(b.company)]).join('\n'),
      date: fmtDay(new Date().toISOString()),
      cc: mp.cc.join(' , '),
      subject: 'ขออนุมัติดำเนินการใช้งบประมาณ ' + (multi ? members.map((x) => x.code).join(', ') : b.code),
      ref: m.no ? m.no + (m.date ? ' วันที่ ' + fmtDay(m.date) : '') : 'งบประมาณลงทุน (CAPEX) ประจำปี ' + b.fiscalYear,
      background: 'ตามที่' + cname(b.company) + ' ได้รับการจัดสรรงบประมาณลงทุน (CAPEX) ประจำปี ' + b.fiscalYear + ' ' + (multi ? members.length + ' โครงการ ได้แก่ ' + members.map((x) => x.code + ' ' + x.name).join(' , ')
          : 'โครงการ ' + b.code + ' ' + b.name + ' ' + (b.department ? 'ของ' + b.department + ' ' : '')) + ' กรอบวงเงินรวมทั้งสิ้น ' + amt(total) + (!multi && b.note ? '\n\n' + b.note : ''),
      consider: 'เพื่อให้สามารถดำเนินโครงการตามแผนได้ จึงขออนุมัติดำเนินการใช้งบประมาณโครงการ ' + (multi ? members.map((x) => x.code).join(', ') : b.code) + ' ทั้งโครงการ ตามรายการดังนี้',
      propose: 'จึงเรียนเสนอเพื่อโปรดพิจารณาอนุมัติงบประมาณดำเนินการโครงการ ' + (multi ? members.map((x) => x.code).join(', ') : b.code),
      doaSize: '', doaVersion: '', doaClause: '', doaReviewer: '', doaApprover: '',
      signerName: ownerText(b),
      signerTitle: mp.proposer || '',
      reviewers: mp.reviewers.slice(),
      approvers: mp.approvers.slice()
    };
    if (b.type === 'CBS') {
      Object.assign(defaults, {
        subject: 'ขออนุมัติงบประมาณดำเนินงาน (OPEX) ' + b.code + ' ' + b.name,
        ref: 'งบดำเนินงาน (OPEX) ประจำปี ' + b.fiscalYear,
        background: 'ตามที่' + (b.department ? ' ' + b.department + ' ' : ' ') + cname(b.company) + ' มีความจำเป็นต้องใช้งบดำเนินงาน (OPEX) ประจำปี ' + b.fiscalYear +
          ' สำหรับ ' + b.code + ' ' + b.name + ' กรอบวงเงินรวมทั้งสิ้น ' + amt(total) + (b.note ? '\n\n' + b.note : ''),
        consider: 'เพื่อให้สามารถดำเนินงานตามแผนได้ จึงขออนุมัติงบประมาณดำเนินงาน (OPEX) ' + b.code + ' ' + b.name + ' วงเงิน ' + amt(total) + ' ตามรายการดังนี้',
        propose: 'จึงเรียนเสนอเพื่อโปรดพิจารณาอนุมัติงบประมาณดำเนินงาน (OPEX) ' + b.code
      });
    }
    return { b, r: { memoDoc: (b[memoKeyOf(b)] || {}).doc }, total, items, amt, defaults };
  }
  const openMemoDocOf = (b) => memoDocOf(openMemoModel(b));

  /** Memo ขอดำเนินการใช้งบ — โครงเดียวกับ Memo ขอเบิกใช้งบ (หัวกระดาษ / ตารางหัว / ตารางผู้ลงนาม) */
  function openMemoHtml(b, edit) {
    const opex = b.type === 'CBS';
    const M = openMemoModel(b);
    const d = memoDocOf(M);
    const rq = edit ? ' <span class="req-mark">*</span>' : ''; // โหมดกรอก: ช่องที่ระบบบังคับก่อนบันทึก (ไม่ขึ้นในฉบับพิมพ์)
    const text = (v) => esc(v || '').replace(/\n/g, '<br>');
    const paras = (v) => String(v || '').split(/\n\s*\n/).map((p) => '<p>' + text(p.trim()) + '</p>').join('');
    const inp = (k, ph, cls) => (edit ? '<input class="mf' + (cls ? ' ' + cls : '') + '" name="md_' + k + '" value="' + esc(d[k]) + '" placeholder="' + esc(ph || '') + '" aria-label="' + esc(ph || k) + '">' : text(d[k]));
    const area = (k, rows, ph) => '<textarea class="mf" name="md_' + k + '" rows="' + rows + '" placeholder="' + esc(ph || '') + '" aria-label="' + esc(ph || k) + '">' + esc(d[k]) + '</textarea>';
    // ช่องกรอกแทรกในประโยค (ขนาดโครงการ / Delegation of Authority / ผู้เห็นชอบ-อนุมัติ) — ไม่กรอก = จุดไข่ปลาให้เขียนมือ
    const fld = (k, ph, cls) => (edit ? '<input class="mf mf-inline ' + cls + '" name="md_' + k + '" value="' + esc(d[k]) + '" placeholder="' + esc(ph) + '" aria-label="' + esc(ph) + '">' : (esc(d[k]) || '..............'));
    const signRows = (k) => (d[k].length ? d[k] : ['']).map((x) => '<tr>' + (edit
      ? '<td><div class="mf-row"><input class="mf" name="md_' + k + '" value="' + esc(x) + '" placeholder="ชื่อ / ตำแหน่ง" aria-label="ชื่อ / ตำแหน่ง">' +
        '<button type="button" class="btn small bad no-print" data-mf-del title="ลบแถว" aria-label="ลบแถว">' + ICO.close + '</button></div></td>'
      : '<td>' + esc(x) + '</td>') + '<td>' + (k === 'reviewers' ? '☐ เห็นชอบ &nbsp; ☐ ไม่เห็นชอบ' : '☐ อนุมัติ &nbsp; ☐ ไม่อนุมัติ') + '</td><td></td><td></td></tr>').join('');
    // หัวข้อ + ตารางลงนามอยู่หน้าเดียวกันเสมอตอนพิมพ์ / บันทึก PDF (.memo-sign-block ห้ามแยกหน้า)
    const signTable = (k, title) => '<div class="memo-sign-block"><h2 class="memo-h">' + title + '</h2>' +
      '<table class="memo-sign"><thead><tr><th>ชื่อ / ตำแหน่ง</th><th style="width:11.5rem">ผลการพิจารณา</th><th style="width:11rem">ลงนามอนุมัติ</th><th style="width:6rem">วันที่</th></tr></thead>' +
      '<tbody data-mf-list="' + k + '">' + signRows(k) + '</tbody></table></div>' +
      (edit ? '<button type="button" class="btn small no-print mf-add" data-mf-add="' + k + '">+ เพิ่มผู้ลงนาม</button>' : '');
    const rows = M.items.length ? M.items : [{ code: b.code, name: 'งบรวมทั้งโครงการ', amount: M.total }];
    return '<article class="doc memo-doc' + (edit ? ' memo-edit' : '') + '">' +
      memoLetterhead(b.company) +
      '<table class="memo-head"><tbody>' +
      '<tr><td><div class="mh-row"><span class="lbl">เรียน' + rq + '</span><div class="mh-val">' + (edit ? area('to', 2, 'ชื่อ (ตำแหน่ง) และบริษัท — บรรทัดละรายการ') : String(d.to || '').split('\n').map(esc).join('<br>')) + '</div></div></td>' +
      '<td class="memo-date"><div class="mh-row"><span class="lbl lbl-s">วันที่</span><div class="mh-val">' + inp('date', 'วันที่', 'mf-date') + '</div></div>' +
        '<div class="mh-row"><span class="lbl lbl-s">เลขที่</span><div class="mh-val">' + esc((b[memoKeyOf(b)] || {}).no || '........') + '</div></div>' +
        '<div class="mh-row mh-sub"><span class="lbl lbl-s">รหัสงบ</span><div class="mh-val">' + esc(groupMembers(groupLead(b)).map((x) => x.code).join(', ')) + '</div></div></td></tr>' +
      '<tr><td colspan="2"><div class="mh-row"><span class="lbl">เรื่อง' + rq + '</span><div class="mh-val">' + inp('subject', 'เรื่อง') + '</div></div></td></tr>' +
      '<tr><td colspan="2"><div class="mh-row"><span class="lbl">เอกสารแนบ</span><div class="mh-val">' + (edit ? area('ref', 1, 'เอกสารที่แนบประกอบ เช่น งบประมาณลงทุน (CAPEX) ประจำปี') : text(d.ref)) + '</div></div></td></tr>' +
      '</tbody></table>' +
      '<h2 class="memo-h">1. เรื่องสืบเนื่อง' + rq + '</h2>' +
      (edit ? area('background', 6, 'ที่มาของงบและกรอบวงเงินที่ได้รับจัดสรร') : '<div class="memo-text">' + paras(d.background) + '</div>') +
      '<h2 class="memo-h">2. เรื่องเพื่อพิจารณา</h2>' +
      (edit ? area('consider', 3, 'ความประสงค์ในการขอดำเนินการใช้งบ') : '<div class="memo-text">' + paras(d.consider) + '</div>') +
      '<h2 class="memo-h">รายละเอียดงานที่ขออนุมัติ</h2>' +
      '<table class="memo-sum"><thead><tr><th style="width:3rem">ลำดับ</th><th>รายการ</th><th class="num" style="width:9rem">วงเงิน (บาท)</th></tr></thead><tbody>' +
      rows.map((it, i) => '<tr><td class="center">' + (i + 1) + '</td><td>' + esc(it.code + ' ' + it.name) +
        (b.type === 'CBS' && it.id ? sortedItems(b).filter((x) => depth(x) >= 1 && rootOf(b, x) === it).map((x) =>
          '<br><small>- ' + esc(x.code + ' ' + x.name) + (hasOwnBudget(b, x) ? ' ' + money(itemTotal(x)) + ' บาท' : '') + '</small>').join('') : '') +
        '</td>' +
        '<td class="num">' + money(it.amount !== undefined && M.items.length ? itemTotal(it) : it.amount) + '</td></tr>').join('') +
      '<tr><td></td><td><strong>' + (opex ? 'รวมวงเงินที่ขออนุมัติ' : 'รวมงบประมาณที่ขอดำเนินการใช้') + '</strong></td><td class="num"><strong>' + money(M.total) + '</strong></td></tr></tbody></table>' +
      (edit ? '<p class="mf-note no-print">' + (opex ? 'รายการและวงเงินดึงจากงบที่ขออนุมัติ — ถ้าไม่ถูกต้องให้แก้ไขงบก่อน' : 'รายการและวงเงินดึงจากงบที่ผู้คุมงบลงไว้ — ถ้าไม่ถูกต้องให้แจ้งผู้คุมงบแก้ไขงบ') + '</p>' : '') +
      '<h2 class="memo-h">3. เรื่องเสนอเพื่อพิจารณาอนุมัติ</h2>' +
      (edit ? area('propose', 2, 'ข้อเสนอเพื่อพิจารณาอนุมัติ') : '<div class="memo-text">' + paras(d.propose) + '</div>') +
      '<p class="memo-line"><strong>รวมเป็นเงินทั้งสิ้น ' + esc(M.amt(M.total)) + ' รวมภาษีมูลค่าเพิ่ม 7% แล้ว</strong></p>' +
      '<p class="memo-line">ทั้งนี้ยอดรวมงบประมาณโครงการ ' + esc(money(M.total)) + ' บาท คิดเป็นขนาดโครงการ ' + fld('doaSize', 'เช่น 0.00% (ขนาดเล็ก)', 'mf-w-m') + '</p>' +
      '<p class="memo-line">ซึ่งอำนาจอนุมัติระดับบริษัทตาม Company Delegation of Authority ฉบับที่ ' + fld('doaVersion', 'เช่น 44', 'mf-w-s') + '</p>' +
      '<p class="memo-line">ข้อ ' + fld('doaClause', 'เช่น 2.4.3.3 (2) การทำรายการได้มา/จำหน่ายไปซึ่งทรัพย์สินน้อยกว่า 1 ล้านบาท', 'mf-w-l') + '</p>' +
      '<p class="memo-line">เห็นชอบโดย ' + fld('doaReviewer', 'ตำแหน่ง', 'mf-w-s') + ' และ อนุมัติโดย ' + fld('doaApprover', 'ตำแหน่ง', 'mf-w-s') + '</p>' +
      '<p class="memo-close">จึงเรียนมาเพื่อโปรดพิจารณาลงนาม</p>' +
      '<div class="memo-signoff"><div>ขอแสดงความนับถือ</div><div class="memo-sig-line"></div>' +
      '<div>(' + inp('signerName', 'ชื่อผู้ลงนามเสนอ', 'mf-center') + ')</div><div>' + inp('signerTitle', 'ตำแหน่ง', 'mf-center') + '</div></div>' +
      signTable('reviewers', 'ทบทวน และให้ความเห็นชอบ') +
      signTable('approvers', 'ผู้พิจารณาอนุมัติ' + rq) +
      (edit ? '' : '<p class="note no-print">' + (opex ? 'เมื่อผู้อนุมัติลงนามแล้ว ให้สแกน / ถ่ายรูป แนบในหน้างบ (หัวข้อหลักฐานการอนุมัติ) แล้วส่งให้ผู้คุมงบตรวจสอบ' : 'เมื่อผู้บริหารลงนามแล้ว ให้สแกน / ถ่ายรูป แนบในหน้างบ (ขอดำเนินการใช้งบครั้งแรก) แล้วส่งให้ผู้คุมงบตรวจ') + '</p>') +
      '</article>';
  }

  /** หน้า Memo ขอดำเนินการใช้งบ (#/budget/:id/memo) — ?view=1 = ฉบับพิมพ์ */
  function viewOpenMemo(id, params) {
    const b0 = budgetById(id);
    if (!b0) return notFound();
    const opex = b0.type === 'CBS';
    const b = opex ? b0 : groupLead(b0); // งบที่รวม Memo ใช้ Memo ของงบหลัก
    if (opex ? !usesApprMemo(b) : (!openFlow(b) || b.type !== 'CAPEX')) {
      return '<div class="alert error">' + (opex ? 'Memo ขออนุมัติงบ OPEX ใช้กับงบ OPEX ที่ Business สร้างขออนุมัติเองเท่านั้น' : 'Memo ขอดำเนินการใช้งบใช้กับงบ CAPEX ที่ถึงขั้นเปิดใช้งบแล้วเท่านั้น') + '</div>';
    }
    const editable = opex ? canEditApprMemo(b) : canEditOpenMemo(b);
    const mem = b[memoKeyOf(b)];
    const mTitle = opex ? 'Memo ขออนุมัติงบ OPEX' : 'Memo ขอดำเนินการใช้งบ';
    if (!mem && !editable) return '<div class="alert info">ยังไม่มี ' + mTitle + '</div>';
    if (editable && !(params && params.get('view'))) {
      return '<div class="page-head no-print"><div><h1>' + mTitle + ' · ' + esc(b.code) + '</h1>' +
        '<div class="page-sub">' + (opex ? 'ขออนุมัติงบ OPEX ต้องมี Memo ที่ผู้อนุมัติเซ็น' : 'ขอดำเนินการใช้งบ CAPEX ครั้งแรกต้องมี Memo ที่ผู้บริหารเซ็น') + ' — กรอกในช่องตามโครงแบบฟอร์ม Memo ของบริษัท แล้วกด "บันทึกและดูฉบับพิมพ์"' +
        (mem ? '' : ' (ระบบออกเลขที่ Memo เมื่อบันทึกครั้งแรก)') + '</div></div></div>' +
        takeFlash() +
        '<form id="memoDocForm" data-kind="budget" data-id="' + b.id + '">' +
        '<div class="actions no-print memo-toolbar"><button class="btn primary" type="submit" data-mf-go="view">บันทึกและดูฉบับพิมพ์</button>' +
        '<button class="btn" type="submit" data-mf-go="stay">บันทึก</button>' +
        (mem && mem.doc ? '<button class="btn" type="button" id="memoDocReset">ใช้ค่าเริ่มต้นจากระบบ</button>' : '') +
        '<a class="btn" href="#/budget/' + b.id + '">กลับไปที่งบ</a></div>' +
        openMemoHtml(b, true) + '</form>';
    }
    return '<div class="actions no-print" style="margin:0 0 1rem"><button class="btn primary" onclick="window.print()">พิมพ์ / บันทึกเป็น PDF</button>' +
      (editable ? '<a class="btn" href="#/budget/' + b.id + '/memo">แก้ไข Memo</a>' : '') +
      '<a class="btn" href="#/budget/' + b.id + '">กลับไปที่งบ</a></div>' + takeFlash() + openMemoHtml(b, false);
  }

  // ---------------------------------------------------------------- ลงรายละเอียด Item ของงบรวมทั้งโครงการ · เลือกเปิดใช้งบหลายตัวพร้อมกัน

  /** ลงรายละเอียด Item (#/budget/:id/breakdown): งบรวมทั้งโครงการที่ผู้คุมงบลงไว้ → แบ่งเป็น Item ผลรวมเท่าวงเงินเดิม */
  function viewBreakdown(id) {
    const b = budgetById(id);
    if (!b) return notFound();
    if (!canBreakdown(b)) return '<div class="alert error">ลงรายละเอียด Item ได้เฉพาะงบรวมทั้งโครงการที่รอเปิดใช้งบ โดย Business เจ้าของงบหรือธุรการ</div>';
    const total = budgetTotal(b);
    const rowOf = (it) => '<tr><td><input name="bdCode" aria-label="รหัสรายการ" placeholder="' + (b.type === 'CBS' ? '1' : 'รหัส') + '" value="' + esc(it ? it.code : '') + '"></td>' +
      '<td><input name="bdName" aria-label="ชื่อรายการ" value="' + esc(it ? it.name : '') + '"></td>' +
      '<td><input name="bdAmt" type="number" min="0" step="0.01" class="right" aria-label="วงเงิน (รวม VAT)" value="' + (it ? esc(it.amount) : '') + '"></td>' +
      '<td><button type="button" class="btn small bad" data-bd-del title="ลบแถว" aria-label="ลบแถว">' + ICO.close + '</button></td></tr>';
    const redo = redoBreakdown(b); // ผู้คุมงบส่งกลับ → แก้ Item เดิม
    const startRows = redo ? b.items.map(rowOf).join('') : rowOf() + rowOf();
    return '<div class="page-head"><div><h1>ลงรายละเอียด Item · ' + esc(b.code) + '</h1><div class="page-sub">' + esc(b.name) +
      ' — ผู้คุมงบลงงบนี้เป็น "งบรวมทั้งโครงการ" วงเงิน ' + money(total) + ' บาท · แบ่งเป็นรายการ (Item) ให้ผลรวมเท่ากับวงเงินนี้ ก่อน' +
      (b.type === 'CAPEX' ? 'ทำ Memo ขอดำเนินการใช้งบ' : 'ส่งให้ผู้คุมงบยืนยัน') + (redo && b.returnReason ? ' · ผู้คุมงบส่งกลับ: ' + esc(b.returnReason) : '') + '</div></div></div>' +
      '<div id="formError"></div>' +
      '<form id="bdForm" data-id="' + b.id + '" data-total="' + total + '"><section class="card form-section"><div class="table-wrap"><table class="edit-table"><thead><tr>' +
      '<th class="req" style="width:9rem">รหัสรายการ' + (b.type === 'CBS' ? ' (ไม่มีจุด เช่น 1, 2)' : '') + '</th><th class="req">ชื่อรายการ</th><th class="num req" style="width:12rem">วงเงิน (รวม VAT)</th><th style="width:3rem"></th></tr></thead>' +
      '<tbody id="bdRows">' + startRows + '</tbody></table></div>' +
      '<button type="button" class="link-add" id="bdAdd">+ เพิ่มรายการ</button><p id="bdSum" class="muted"></p></section>' +
      '<div class="actions"><button class="btn primary" type="submit">บันทึกรายการ</button><a class="btn" data-back href="#/budget/' + b.id + '">ยกเลิก</a></div></form>';
  }

  function bindBreakdown() {
    const form = document.getElementById('bdForm');
    if (!form) return;
    const b = budgetById(form.dataset.id);
    const total = Number(form.dataset.total);
    const tbody = document.getElementById('bdRows');
    const rows = () => Array.from(tbody.querySelectorAll('tr'));
    const val = (tr, n) => tr.querySelector('[name="' + n + '"]').value;
    const sum = () => round2(rows().reduce((n, tr) => n + Number(val(tr, 'bdAmt') || 0), 0));
    const refresh = () => {
      const sm = sum();
      const diff = round2(total - sm);
      const el = document.getElementById('bdSum');
      el.className = diff === 0 ? 'muted' : 'neg';
      el.innerHTML = 'รวม ' + money(sm) + ' จากวงเงิน ' + money(total) + ' บาท' + (diff === 0 ? ' ' + ICO.check + ' ครบ' : diff > 0 ? ' — ยังขาด ' + money(diff) : ' — เกิน ' + money(-diff));
    };
    form.addEventListener('input', refresh);
    document.getElementById('bdAdd').addEventListener('click', () => {
      const tr = rows()[0].cloneNode(true);
      tr.querySelectorAll('input').forEach((i) => { i.value = ''; });
      tbody.appendChild(tr);
      refresh();
    });
    tbody.addEventListener('click', (e) => {
      const del = e.target.closest('[data-bd-del]');
      if (!del) return;
      if (rows().length > 1) del.closest('tr').remove();
      refresh();
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const list = rows().map((tr) => ({ code: val(tr, 'bdCode').trim(), name: val(tr, 'bdName').trim(), amount: round2(val(tr, 'bdAmt')) })).filter((x) => x.code || x.name || x.amount);
      const errors = [];
      if (!list.length) errors.push('ต้องมีรายการอย่างน้อย 1 รายการ');
      if (list.some((x) => !x.code || !x.name)) errors.push('กรอกรหัสและชื่อรายการให้ครบทุกแถว');
      if (list.some((x) => !(x.amount > 0))) errors.push('วงเงินของแต่ละรายการต้องมากกว่า 0');
      const dup = list.map((x) => x.code).filter((c, i, arr) => c && arr.indexOf(c) !== i);
      if (dup.length) errors.push('รหัสรายการซ้ำ: ' + uniq(dup).join(', '));
      if (b.type === 'CBS' && list.some((x) => x.code.includes('.'))) errors.push('Item หลักใช้รหัสไม่มีจุด (เช่น 1, 2, 3) — Item ย่อยเพิ่มได้หลังเปิดใช้งบ');
      if (round2(total - sum()) !== 0) errors.push('ผลรวมวงเงินของรายการต้องเท่ากับวงเงินงบ ' + money(total) + ' บาท (ตอนนี้ ' + money(sum()) + ')');
      if (errors.length) { showErrors(errors); return; }
      b.items = list.map((x) => Object.assign({ id: nextId('i'), code: x.code, name: x.name, amount: x.amount, vat: 0 }, b.type === 'CBS' ? { qty: '', unit: '', glCode: '', glName: '' } : {}));
      b.structure = 'items';
      if (b.type === 'CBS') b.breakdown = { by: me().id, at: new Date().toISOString() }; // OPEX: Item ที่ Business ลงเองต้องให้ผู้คุมงบยืนยันก่อนเปิดใช้งบ
      addHistory(b, redoBreakdown(b) ? 'แก้รายการ Item ตามที่ผู้คุมงบส่งกลับ' : 'ลงรายละเอียด Item ของงบรวมทั้งโครงการ', list.length + ' รายการ · รวม ' + money(total) + ' บาท', 'งบ ' + b.code);
      save();
      setFlash('success', 'บันทึกรายการของ ' + b.code + ' แล้ว — ' + (b.type === 'CAPEX' ? 'ทำ Memo ขอดำเนินการใช้งบได้' : 'ส่งให้ผู้คุมงบยืนยันได้'));
      go('#/budget/' + b.id);
    });
    refresh();
  }

  /** ตารางงบรอเปิดใช้ของ Business พร้อมช่องเลือก — CAPEX รวม Memo ใบเดียว · OPEX เปิดใช้หลายตัวในครั้งเดียว (แยกประเภทกัน) */
  function openPickTable(list) {
    if (!list.length) return '<div class="card empty">ไม่มีรายการ</div>';
    return '<div id="openPick"><p class="muted small-note">เลือกงบที่ต้องการเปิดใช้พร้อมกัน — <b>CAPEX</b> ทำ Memo ใบเดียวรวมหลายงบ (บริษัทเดียวกัน) · <b>OPEX</b> ขอดำเนินการใช้งบหลายตัวในครั้งเดียว · CAPEX กับ OPEX แยกกัน</p>' +
      '<div class="actions"><button type="button" class="btn primary" data-open-capex disabled>ทำ Memo รวม (CAPEX ที่เลือก)</button>' +
      '<button type="button" class="btn primary" data-open-opex disabled>ขอดำเนินการใช้งบที่เลือก (OPEX)</button><span class="muted" id="openPickNote"></span></div>' +
      '<div class="table-wrap"><table><thead><tr><th style="width:2.5rem"></th><th>งบ</th><th>บริษัท / ปี</th><th class="num">วงเงิน</th><th>หมายเหตุ</th></tr></thead><tbody>' +
      list.map((b) => {
        const reason = needsItems(b) ? '' : b.openGroup ? 'รวมอยู่ใน Memo ' + esc(b.openGroup.no)
          : b.type === 'CAPEX' && b.openMemo ? 'มี Memo ของตัวเองแล้ว (เปิดที่หน้างบ)' : '';
        const blocked = needsItems(b) || !!reason;
        return '<tr><td><input type="checkbox" data-open-pick="' + b.id + '" aria-label="เลือก ' + esc(b.code) + '"' + (blocked ? ' disabled' : '') + '></td>' +
          '<td>' + badge(b.type, TYPE_SHORT[b.type]) + ' <a href="#/budget/' + b.id + '">' + esc(b.code) + '</a><div class="muted">' + esc(b.name) + '</div></td>' +
          '<td class="nowrap">' + esc(b.company) + ' · ' + esc(b.fiscalYear) + '</td><td class="num">' + money(budgetTotal(b)) + '</td>' +
          '<td>' + (b.state === 'open_returned' ? '<div class="neg">ผู้คุมงบส่งกลับ: ' + esc(b.returnReason || '') + '</div>' : '') +
          (needsItems(b) ? '<a class="btn small" href="#/budget/' + b.id + '/breakdown">ลงรายละเอียด Item ก่อน</a>' : reason ? '<span class="muted">' + reason + '</span>' : '') + '</td></tr>';
      }).join('') + '</tbody></table></div></div>';
  }

  function bindOpenPick() {
    const box = document.getElementById('openPick');
    if (!box) return;
    const picked = () => Array.from(box.querySelectorAll('[data-open-pick]:checked')).map((x) => budgetById(x.dataset.openPick)).filter(Boolean);
    const split = () => { const sel = picked(); return { cap: sel.filter((x) => x.type === 'CAPEX'), opx: sel.filter((x) => x.type === 'CBS') }; };
    const refresh = () => {
      const { cap, opx } = split();
      const sameCo = cap.every((x) => x.company === cap[0].company);
      box.querySelector('[data-open-capex]').disabled = !(cap.length >= 2 && sameCo);
      box.querySelector('[data-open-opex]').disabled = !opx.length;
      document.getElementById('openPickNote').textContent = cap.length >= 2 && !sameCo ? 'Memo รวมได้เฉพาะงบของบริษัทเดียวกัน' : cap.length === 1 ? 'เลือก CAPEX อย่างน้อย 2 งบถึงจะรวม Memo ได้ (งบเดียวทำ Memo ที่หน้างบ)' : '';
    };
    box.addEventListener('change', refresh);
    box.querySelector('[data-open-capex]').addEventListener('click', () => {
      const sel = split().cap.filter((x) => canOpenBudget(x) && !x.openMemo && !x.openGroup);
      if (sel.length < 2 || !sel.every((x) => x.company === sel[0].company)) return;
      const lead = sel[0];
      const no = nextMemoNo(lead.type, lead.company);
      lead.openMemo = { no, files: [], createdAt: new Date().toISOString(), group: sel.map((x) => x.id) };
      sel.slice(1).forEach((x) => { x.openGroup = { lead: lead.id, no }; });
      sel.forEach((x) => addHistory(x, 'รวม Memo ขอดำเนินการใช้งบ ' + sel.length + ' งบ', sel.map((y) => y.code).join(', '), no));
      save();
      setFlash('success', 'รวม ' + sel.length + ' งบเป็น Memo เดียว — กรอก Memo แล้วพิมพ์ให้ผู้บริหารเซ็น');
      go('#/budget/' + lead.id + '/memo');
    });
    box.querySelector('[data-open-opex]').addEventListener('click', () => {
      const sel = split().opx.filter((x) => canOpenBudget(x));
      if (!sel.length) return;
      const tot = round2(sel.reduce((n, x) => n + budgetTotal(x), 0));
      const toConfirm = sel.filter(opexConfirm); // Item ที่ Business ลงเอง → ส่งให้ผู้คุมงบยืนยัน ยังไม่เปิดใช้
      const toOpen = sel.filter((x) => !opexConfirm(x));
      if (!confirm('ขอดำเนินการใช้งบ ' + sel.length + ' งบ (' + sel.map((x) => x.code).join(', ') + ') รวมวงเงิน ' + money(tot) + ' บาท ?' +
        (toConfirm.length ? '\n\n' + toConfirm.length + ' งบ (' + toConfirm.map((x) => x.code).join(', ') + ') ลง Item เอง — จะส่งให้ผู้คุมงบยืนยันก่อนเปิดใช้' : ''))) return;
      toOpen.forEach((x) => {
        activateBudget(x, me().id, 'Business ขอดำเนินการใช้งบ (เปิดพร้อมกัน ' + sel.length + ' งบ)');
        addHistory(x, 'Business ขอดำเนินการใช้งบ', sel.length > 1 ? 'เปิดพร้อมกัน ' + sel.length + ' งบ' : '', 'งบ ' + x.code);
      });
      toConfirm.forEach((x) => submitOpexConfirm(x, sel.length > 1 ? 'ส่งพร้อมกัน ' + sel.length + ' งบ' : ''));
      save();
      setFlash('success', (toOpen.length ? 'ขอดำเนินการใช้งบ ' + toOpen.length + ' งบแล้ว — ขอเบิกใช้งบได้' : '') + (toOpen.length && toConfirm.length ? ' · ' : '') +
        (toConfirm.length ? 'ส่ง ' + toConfirm.length + ' งบให้ผู้คุมงบยืนยัน Item แล้ว' : ''));
      go('#/tasks?tab=toopen');
    });
    refresh();
  }

  // ---------------------------------------------------------------- Import งบจาก Excel (ผู้คุมงบ)

  /** คอลัมน์ของไฟล์ Import (1 แถว = 1 Item · แถวที่รหัสโครงการเดียวกัน = งบเดียวกัน) */
  const IMPORT_COLS = [
    { k: 'type', h: 'ประเภทงบ (CAPEX/OPEX)', w: 14 }, { k: 'year', h: 'ปีงบประมาณ', w: 11, num: true },
    { k: 'code', h: 'รหัสโครงการ', w: 14 }, { k: 'name', h: 'ชื่อโครงการ / ชื่องบ', w: 30 },
    { k: 'dept', h: 'หน่วยงาน', w: 16 }, { k: 'owner', h: 'Business เจ้าของงบ', w: 18 }, { k: 'itCode', h: 'รหัส Item', w: 12 },
    { k: 'itName', h: 'ชื่อ Item', w: 28 }, { k: 'amount', h: 'วงเงิน (รวม VAT)', w: 18, num: true },
    { k: 'ref', h: 'อ้างอิงการอนุมัติ (ถ้ามี)', w: 20 }, { k: 'note', h: 'หมายเหตุ', w: 24 }
  ];
  let importPreview = null; // { file, company, budgets: [{ data, errors, rows }] }
  /**
   * บริษัทของแท็บชีท: อ่านจาก "ตัวย่อบริษัท" (รหัสบริษัทในข้อมูลหลัก เช่น PBI) ที่อยู่ในชื่อแท็บ — "PBI Capex Request", "Opex Request PCC", "PBI สรุปโปรเจ็ค"
   * ตัวย่อต้องเป็นคำเดี่ยว (ไม่ติดกับตัวอักษร / ตัวเลขอื่น) ไม่สนตัวพิมพ์เล็ก-ใหญ่ · เจอหลายบริษัทใช้รหัสที่ยาวสุด
   * ไม่เจอตัวย่อ: ถ้าผู้คุมงบมีสิทธิ์บริษัทเดียว ถือว่าเป็นบริษัทนั้น (assumed) · ไม่งั้นแจ้งข้อผิดพลาดที่งบของแท็บนั้น
   * คืน { code, ok (มีสิทธิ์), assumed, error }
   */
  function sheetCompany(name) {
    const all = (db.master.companies || []).map((c) => c.code).filter(Boolean).sort((a, b) => b.length - a.length);
    const hit = all.find((c) => new RegExp('(^|[^A-Za-z0-9])' + c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^A-Za-z0-9])', 'i').test(String(name || '')));
    if (hit) return scopeOk(hit) ? { code: hit, ok: true } : { code: hit, ok: false, error: 'ไม่มีสิทธิ์นำเข้างบของบริษัท ' + hit + ' (ตามตัวย่อในชื่อแผ่น "' + name + '")' };
    const mine = (db.master.companies || []).filter((c) => c.code && scopeOk(c.code));
    if (mine.length === 1) return { code: mine[0].code, ok: true, assumed: true };
    return { code: '', ok: false, error: 'ชื่อแผ่น "' + name + '" ไม่มีตัวย่อบริษัท (เช่น "' + ((mine[0] || {}).code || 'PBI') + ' Capex Request") — ใส่ตัวย่อบริษัทในชื่อแผ่นแล้วเลือกไฟล์ใหม่' };
  }
  let importPick = new Set(); // ลำดับ (index ใน importPreview.budgets) ของงบที่เลือกจะนำเข้า — ตรวจไฟล์ใหม่ = เลือกทุกงบที่พร้อมนำเข้า
  let importRaw = null; // { file, sheets } ไฟล์ที่อ่านแล้ว — เปลี่ยนบริษัทแล้วตรวจใหม่ได้โดยไม่ต้องเลือกไฟล์อีก
  function runImport() {
    if (!importRaw) { importPreview = null; return; }
    try {
      const res = govImport(importRaw.sheets) || importBudgets(importRaw.sheets[0].rows, importRaw.sheets[0].name);
      importPreview = Object.assign({ file: importRaw.file }, res.error ? { error: res.error } : res);
      if (!res.error) importPreview.companies = uniq(res.budgets.map((x) => x.data.company).filter(Boolean)).sort();
      if (!res.error && !res.budgets.length) importPreview.error = 'ไม่พบข้อมูลในไฟล์';
    } catch (err) {
      importPreview = { file: importRaw.file, error: err.message || 'อ่านไฟล์ไม่ได้' };
    }
    importPick = new Set(importPreview && importPreview.budgets ? importPreview.budgets.map((x, i) => (x.errors.length ? -1 : i)).filter((i) => i >= 0) : []);
  }

  /** อ่านไฟล์ ZIP (xlsx) — รองรับไฟล์ที่บีบอัดแบบ deflate ด้วย DecompressionStream ของเบราว์เซอร์ */
  async function readZip(buf) {
    const u8 = new Uint8Array(buf);
    const dv = new DataView(buf);
    let e = u8.length - 22;
    while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e -= 1;
    if (e < 0) throw new Error('ไฟล์ไม่ใช่ .xlsx');
    const n = dv.getUint16(e + 10, true);
    let p = dv.getUint32(e + 16, true);
    const dec = new TextDecoder();
    const out = {};
    for (let i = 0; i < n; i++) {
      const method = dv.getUint16(p + 10, true);
      const csize = dv.getUint32(p + 20, true);
      const nl = dv.getUint16(p + 28, true);
      const xl = dv.getUint16(p + 30, true);
      const cl = dv.getUint16(p + 32, true);
      const off = dv.getUint32(p + 42, true);
      const name = dec.decode(u8.subarray(p + 46, p + 46 + nl));
      const start = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
      out[name] = { method, data: u8.subarray(start, start + csize) };
      p += 46 + nl + xl + cl;
    }
    const text = async (name) => {
      const f = out[name];
      if (!f) return null;
      if (f.method === 0) return dec.decode(f.data);
      if (f.method !== 8 || typeof DecompressionStream === 'undefined') throw new Error('เบราว์เซอร์นี้อ่านไฟล์ .xlsx ที่บีบอัดไม่ได้ — บันทึกเป็น .csv แล้ว Import แทน');
      const stream = new Blob([f.data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return dec.decode(await new Response(stream).arrayBuffer());
    };
    return { names: Object.keys(out), text };
  }

  /** ทุกแผ่นงานของ .xlsx → [{ name, rows }] (rows = array ของ array ข้อความ/ตัวเลข · แถวว่างคงตำแหน่งไว้ให้เลขแถวตรงกับ Excel) */
  async function readXlsxSheets(buf) {
    const zip = await readZip(buf);
    const xml = (t) => new DOMParser().parseFromString(t, 'application/xml');
    const tags = (node, name) => Array.from(node.getElementsByTagName(name));
    const wb = xml(await zip.text('xl/workbook.xml') || '');
    const list = tags(wb, 'sheet');
    if (!list.length) throw new Error('ไม่พบแผ่นงานในไฟล์');
    const rels = xml(await zip.text('xl/_rels/workbook.xml.rels') || '<x/>');
    const ssText = await zip.text('xl/sharedStrings.xml');
    const shared = ssText ? tags(xml(ssText), 'si').map((si) => tags(si, 't').filter((t) => !t.closest('rPh')).map((t) => t.textContent).join('')) : [];
    const colIdx = (ref) => { let n = 0; for (const ch of String(ref).replace(/\d+/g, '')) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
    const out = [];
    for (let k = 0; k < list.length; k++) {
      const sh = list[k];
      const rid = sh.getAttribute('r:id') || sh.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
      const rel = tags(rels, 'Relationship').find((r) => r.getAttribute('Id') === rid);
      let target = rel ? rel.getAttribute('Target') : 'worksheets/sheet' + (k + 1) + '.xml';
      target = target.startsWith('/') ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '');
      const sheet = xml(await zip.text(target) || '<x/>');
      const rows = [];
      tags(sheet, 'row').forEach((row, ri) => {
        const cells = [];
        tags(row, 'c').forEach((c, i) => {
          const t = c.getAttribute('t');
          const v = (tags(c, 'v')[0] || {}).textContent;
          let val = '';
          if (t === 's') val = shared[Number(v)] || '';
          else if (t === 'inlineStr') val = tags(c, 't').map((x) => x.textContent).join('');
          else if (t === 'str' || t === 'b' || t === 'e') val = v || '';
          else if (v !== undefined && v !== '') val = Number(v);
          cells[c.getAttribute('r') ? colIdx(c.getAttribute('r')) : i] = val;
        });
        const rn = Number(row.getAttribute('r')) || ri + 1;
        if (rn > 0 && rn < 200000) rows[rn - 1] = Array.from(cells, (x) => (x === undefined ? '' : x));
      });
      out.push({ name: sh.getAttribute('name') || 'Sheet' + (k + 1), rows: Array.from(rows, (x) => x || []) });
    }
    return out;
  }
  /** แผ่นงานแรกของ .xlsx → แถว */
  async function readXlsxRows(buf) { return (await readXlsxSheets(buf))[0].rows; }

  /** CSV (UTF-8) → แถว */
  function parseCsv(text) {
    const rows = [];
    let row = [];
    let cur = '';
    let q = false;
    const t = text.replace(/^﻿/, '');
    for (let i = 0; i < t.length; i++) {
      const ch = t[i];
      if (q) {
        if (ch === '"' && t[i + 1] === '"') { cur += '"'; i += 1; } else if (ch === '"') q = false; else cur += ch;
      } else if (ch === '"') q = true;
      else if (ch === ',') { row.push(cur); cur = ''; } else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && t[i + 1] === '\n') i += 1;
        row.push(cur); rows.push(row); row = []; cur = '';
      } else cur += ch;
    }
    if (cur || row.length) { row.push(cur); rows.push(row); }
    return rows;
  }

  /** แถวจากไฟล์ → งบ (จัดกลุ่มตามรหัสโครงการ) พร้อมตรวจความถูกต้อง */
  function importBudgets(rows, sheetName) {
    const sc = sheetCompany(sheetName);
    const company = sc.code;
    const norm = (x) => String(x == null ? '' : x).replace(/\s+/g, '').toLowerCase();
    const head = (rows[0] || []).map(norm);
    const idx = {};
    IMPORT_COLS.forEach((c) => {
      const full = norm(c.h);
      const short = norm(c.h.replace(/\s*\(.*$/, ''));
      let i = head.indexOf(full);
      if (i < 0) i = head.findIndex((h) => h && (h === short || h.startsWith(short)));
      idx[c.k] = i;
    });
    const missingCols = ['type', 'code', 'name', 'owner', 'itCode', 'itName', 'amount'].filter((k) => idx[k] < 0)
      .map((k) => IMPORT_COLS.find((c) => c.k === k).h);
    if (missingCols.length) return { error: 'ไม่พบคอลัมน์: ' + missingCols.join(', ') + ' — ใช้ไฟล์ตัวอย่าง (Template) เป็นแบบ' };
    const get = (r, k) => (idx[k] >= 0 && r[idx[k]] !== undefined ? String(r[idx[k]]).trim() : '');
    const num = (v) => Number(String(v).replace(/[,\s฿]/g, ''));
    const groups = [];
    rows.slice(1).forEach((r, i) => {
      if (!r.some((x) => String(x).trim())) return;
      const code = get(r, 'code');
      let g = groups.find((x) => x.code === code);
      if (!g) { g = { code, rows: [] }; groups.push(g); }
      g.rows.push({ line: i + 2, r });
    });
    const owners = USERS.filter(canRequestUser);
    const findOwner = (v) => owners.find((x) => [x.id, x.name, x.email].filter(Boolean).map(norm).includes(norm(v)));
    const year = new Date().getFullYear();
    const budgets = groups.map((g) => {
      const r0 = g.rows[0].r;
      const errors = [];
      const typeRaw = get(r0, 'type').toUpperCase();
      const type = typeRaw === 'CAPEX' ? 'CAPEX' : '';
      if (!type) errors.push(typeRaw === 'OPEX' || typeRaw === 'CBS' ? 'งบ OPEX ให้ Business เป็นผู้สร้างและส่งอนุมัติเอง — Import ได้เฉพาะ CAPEX' : 'ประเภทงบต้องเป็น CAPEX');
      const fy = num(get(r0, 'year')) || year + 1;
      const owner = findOwner(get(r0, 'owner'));
      if (!owner) errors.push('ไม่พบ Business เจ้าของงบ "' + get(r0, 'owner') + '" (ใส่ชื่อ หรือรหัสผู้ใช้)');
      const dept = get(r0, 'dept');
      if (dept && !findDept(dept)) errors.push('ไม่พบหน่วยงาน "' + dept + '" ในข้อมูลหลัก (ใส่รหัสหรือชื่อเต็มของหน่วยงาน)');
      if (!dept) errors.push('ไม่ได้ระบุหน่วยงาน');
      else if (findDept(dept) && sc.ok) { const re = ownerRightsError(owner, findDept(dept).code, company); if (re) errors.push(re); }
      if (sc.error) errors.push(sc.error);
      if (!g.code) errors.push('ไม่ได้ระบุรหัสโครงการ');
      else if (codeTaken(g.code)) errors.push('รหัสโครงการ "' + g.code + '" มีอยู่แล้วในระบบ');
      if (!get(r0, 'name')) errors.push('ไม่ได้ระบุชื่อโครงการ');
      const items = g.rows.map(({ line, r }) => {
        const amount = round2(num(get(r, 'amount')));
        const it = { id: '', code: get(r, 'itCode'), name: get(r, 'itName'), amount, line };
        if (!it.code || !it.name) errors.push('แถว ' + line + ': ไม่ได้ระบุรหัส / ชื่อ Item');
        if (!(amount > 0)) errors.push('แถว ' + line + ': วงเงินต้องมากกว่า 0');
        return it;
      });
      const dup = items.map((x) => x.code).filter((c, i, a) => c && a.indexOf(c) !== i);
      if (dup.length) errors.push('รหัส Item ซ้ำ: ' + uniq(dup).join(', '));
      // แถวที่รหัสโครงการเดียวกันรวมเป็นงบเดียว — ถ้าชื่อ / ประเภท / เจ้าของ / หน่วยงานไม่ตรงกัน น่าจะเป็นคนละงบที่ใช้รหัสซ้ำ
      if (g.code && g.rows.length > 1) {
        const labels = { name: 'ชื่อโครงการ', type: 'ประเภทงบ', owner: 'เจ้าของงบ', dept: 'หน่วยงาน', year: 'ปีงบประมาณ' };
        g.rows.slice(1).forEach(({ line, r }) => {
          const diff = Object.keys(labels).filter((k) => get(r, k) && norm(get(r, k)) !== norm(get(r0, k)));
          if (diff.length) errors.push('แถว ' + line + ': รหัสโครงการ "' + g.code + '" ซ้ำกับแถว ' + g.rows[0].line + ' แต่' + diff.map((k) => labels[k]).join(' / ') + 'ไม่ตรงกัน — ถ้าเป็นคนละงบให้ใช้รหัสต่างกัน');
        });
      }
      const data = {
        type: type || 'CAPEX', code: g.code, name: get(r0, 'name'), company, fiscalYear: fy, department: (findDept(dept) || {}).code || dept,
        ownerId: owner ? owner.id : '', structure: 'items', note: get(r0, 'note'), items,
        meeting: { date: '', no: get(r0, 'ref'), note: '', by: '' }
      };
      return { data, errors: uniq(errors), lines: g.rows.length };
    });
    // แถวที่รหัสโครงการเดียวกัน = Item ของงบเดียวกัน (ต้องชื่อ / ประเภท / เจ้าของ / หน่วยงาน / ปีตรงกัน ไม่งั้นผิด — ดูด้านบน)
    return { budgets, sheetMap: [{ sheet: sheetName, company: sc.code, assumed: !!sc.assumed, error: sc.error || '' }] };
  }

  /** ตัวย่อบริษัทแรกที่ผู้คุมงบมีสิทธิ์ — ใช้ตั้งชื่อแท็บในไฟล์ตัวอย่าง */
  const importCoCode = () => ((db.master.companies || []).find((c) => c.code && scopeOk(c.code)) || (db.master.companies || [])[0] || { code: 'PBI' }).code;

  function importTemplate() {
    const y = new Date().getFullYear() + 1;
    const ownerA = (USERS.filter(canRequestUser)[0] || {}).name || '';
    const dept = (db.master.departments[0] || {}).code || '';
    const rows = [
      ['CAPEX', y, 'CP-' + y + '-01', 'ตัวอย่าง: เครื่องจักรสายการผลิตใหม่', dept, ownerA, 'CP-' + y + '-01-01', 'เครื่องจักรหลัก', 1500000, '', ''],
      ['CAPEX', y, 'CP-' + y + '-01', 'ตัวอย่าง: เครื่องจักรสายการผลิตใหม่', dept, ownerA, 'CP-' + y + '-01-02', 'งานติดตั้ง', 300000, '', ''],
      ['CAPEX', y, 'CP-' + y + '-02', 'ตัวอย่าง: ปรับปรุงอาคารคลังสินค้า', dept, ownerA, 'CP-' + y + '-02-01', 'งานก่อสร้าง', 500000, '', '']
    ];
    const guide = [
      ['1 แถว = 1 Item · แถวที่ "รหัสโครงการ" เดียวกันรวมเป็นงบเดียวกัน (ข้อมูลระดับงบใช้จากแถวแรกของโครงการ)'],
      ['ประเภทงบ: CAPEX เท่านั้น (OPEX ใช้ไฟล์รูปแบบ Governance) · ไม่ต้องใส่บริษัทในไฟล์ · ไม่ต้องเลือกบริษัทที่หน้า Import — ระบบอ่านบริษัทจาก"ตัวย่อบริษัท" ในชื่อแท็บชีทแรก (เช่น "' + importCoCode() + ' งบประจำปี") ทุกงบในไฟล์เป็นบริษัทนั้น · ไฟล์ .csv ใช้ตัวย่อในชื่อไฟล์'],
      ['Business เจ้าของงบ: ชื่อ หรือรหัสผู้ใช้ (' + USERS.filter(canRequestUser).map((u) => u.name).join(', ') + ')'],
      ['หน่วยงาน: ใส่รหัสหน่วยงานตามข้อมูลหลัก (' + db.master.departments.map((d) => d.code + (d.name ? ' = ' + d.name : '')).join(', ') + ')'],
      ['วงเงินรวม VAT'],
      ['หลัง Import งบจะอยู่สถานะ "ยังไม่เปิดใช้งบ" — Business ต้องทำ Memo ให้ผู้บริหารเซ็น แนบไฟล์ แล้วผู้คุมงบตรวจและยืนยัน'],
      ['บันทึกเป็น .xlsx หรือ .csv (UTF-8) ก็ได้']
    ];
    return buildXlsx([
      { name: importCoCode() + ' งบประจำปี', cols: IMPORT_COLS.map((c) => ({ h: c.h, w: c.w, num: c.num })), rows },
      { name: 'คำอธิบาย', cols: [{ h: 'วิธีกรอก', w: 120 }], rows: guide }
    ]);
  }

  function viewImport() {
    if (!can('budget.manage')) return '<div class="alert error">Import งบได้เฉพาะผู้คุมงบ</div>';
    let html = '<div class="page-head"><div><h1>Import งบประจำปีจาก Excel</h1><div class="page-sub">ลงงบ CAPEX / OPEX หลายงบพร้อมกันจากไฟล์ Governance Framework — งบที่ Import จะรอ Business เจ้าของงบ ขอดำเนินการใช้งบครั้งแรก</div></div></div>' +
      takeFlash() +
      '<section class="card form-section"><ol class="import-steps"><li><strong>เลือกไฟล์</strong> .xlsx หรือ .csv (ใช้ไฟล์ Governance Framework ตัวจริงได้เลย หรือดาวน์โหลดไฟล์ตัวอย่างไปกรอก) — <strong>ไม่ต้องเลือกบริษัท</strong> ระบบอ่านบริษัทจาก<strong>ตัวย่อในชื่อแท็บชีท</strong> (เช่น "PBI Capex Request", "PCC Opex Request") ระบบจะแสดงตัวอย่างและตรวจข้อมูลก่อน</li><li>กด "นำเข้า" — งบที่มีข้อผิดพลาดจะไม่ถูกนำเข้า</li></ol>' +
      '<div class="alert info">รองรับ 2 รูปแบบ: <strong>ไฟล์ Capex / Opex Governance Framework</strong> (แผ่นที่มีหัวตาราง "Capex ID" / "Opex ID" — ระบบรู้เองจากหัวตาราง · ชื่อแท็บต้องมีตัวย่อบริษัทตามข้อมูลหลัก ไฟล์เดียวมีหลายบริษัทได้ แท็บละบริษัท · เพิ่มแท็บ <strong>"ตัวย่อบริษัท Items"</strong> (คอลัมน์ Capex / Opex ID · Item NO. · ชื่อ Item · วงเงิน) ถ้าต้องการนำเข้างบที่มี Item — OPEX ลำดับชั้น 1 / 1.1 / 1.1.1 ได้ · ผลรวม Item ต้องเท่ายอดงบ) และรูปแบบรายการ Item เดิม (1 แถว = 1 Item, CAPEX เท่านั้น)</div>' +
      '<div class="actions"><button type="button" class="btn" id="importTemplateGov">ไฟล์ตัวอย่างรูปแบบ Governance (.xlsx)</button>' +
      '<button type="button" class="btn" id="importTemplate">ไฟล์ตัวอย่างรูปแบบรายการ Item (.xlsx)</button>' +
      '<label class="btn primary file-btn" id="importFileBtn">เลือกไฟล์ Excel / CSV<input type="file" id="importFile" accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" hidden></label>' +
      '<a class="btn" href="#/budgets">กลับ</a></div></section>';
    const pv = importPreview;
    if (!pv) return html;
    if (pv.error) return html + '<div class="alert error">' + esc(pv.file) + ': ' + esc(pv.error) + '</div>';
    const okList = pv.budgets.filter((x) => !x.errors.length);
    // บริษัทที่อ่านได้จากชื่อแท็บ (แท็บละบริษัท) — แท็บที่อ่านไม่ได้แจ้งที่งบของแท็บนั้นในตารางด้านล่าง
    html += '<div class="alert info">บริษัทที่อ่านจากชื่อแท็บชีท: ' + (pv.sheetMap || []).map((m) => '"' + esc(m.sheet) + '" → <strong>' + (m.company ? esc(m.company) : 'อ่านไม่ได้') + '</strong>' + (m.assumed ? ' (ไม่มีตัวย่อในชื่อแท็บ — ใช้บริษัทเดียวที่คุณมีสิทธิ์)' : '')).join(' · ') + '</div>';
    if (pv.kind === 'gov') {
      html += '<div class="alert info">อ่านไฟล์รูปแบบ Governance: พบ ' + pv.sheets + ' แผ่นรายการ' + (pv.skipped.length ? ' · <strong>ข้าม ' + pv.skipped.length + ' แถวที่สถานะไม่ใช่ "' + GOV_APPROVED + '"</strong> (' +
        esc(pv.skipped.slice(0, 8).map((x) => x.code || 'แถว ' + x.line).join(', ')) + (pv.skipped.length > 8 ? ' …' : '') + ')' : '') + '</div>' +
        pv.notes.map((n) => '<div class="alert info">' + esc(n) + '</div>').join('');
    }
    const picked = pv.budgets.filter((x, i) => !x.errors.length && importPick.has(i)).length;
    // ปัญหาของไฟล์ที่ไม่ใช่ของงบใดงบหนึ่ง (เช่น Item ที่จับคู่กับงบไม่ได้) — ต้องแก้ไฟล์ก่อน มิฉะนั้นงบที่ควรมี Item อาจถูกนำเข้าเป็นงบรวมโดยไม่รู้ตัว
    const fileErrs = pv.fileErrors || [];
    html += fileErrs.map((m) => '<div class="alert error">' + esc(m) + '</div>').join('') + (fileErrs.length ? '<div class="alert error">มีข้อผิดพลาดของไฟล์ ' + fileErrs.length + ' ข้อ — แก้ในไฟล์แล้วเลือกไฟล์ใหม่ จึงจะนำเข้าได้</div>' : '');
    html += '<h2>ตรวจข้อมูลจาก ' + esc(pv.file) + ' <span class="muted count-note">(' + pv.budgets.length + ' งบ · พร้อมนำเข้า ' + okList.length + ')</span></h2>' +
      '<p class="muted small-note">ติ๊กเลือกงบที่จะนำเข้า (เริ่มต้นเลือกทุกงบที่พร้อมนำเข้า) · ช่องบนหัวตาราง = เลือก / ไม่เลือกทั้งหมด' +
      (pv.budgets.length >= SEARCH_MIN_ROWS ? ' — ถ้าพิมพ์ค้นหาไว้ จะเลือกเฉพาะงบที่แสดงอยู่' : '') + '</p>' +
      '<div class="table-wrap"><table class="import-table"><thead><tr><th class="center" style="width:2.5rem"><input type="checkbox" id="importPickAll" aria-label="เลือก / ไม่เลือกทุกงบที่พร้อมนำเข้า"' +
      (okList.length ? '' : ' disabled') + (okList.length && picked === okList.length ? ' checked' : '') + '></th><th>งบ</th><th>บริษัท / ปี</th><th>Business</th><th class="num">Item</th><th class="num">วงเงิน (รวม VAT)</th><th>ผลตรวจ</th></tr></thead><tbody>' +
      pv.budgets.map((x, i) => {
        const d = x.data;
        return '<tr class="' + (x.errors.length ? 'row-bad' : '') + '"><td class="center"><input type="checkbox" data-import-pick="' + i + '" aria-label="นำเข้า ' + esc(d.code || '') + '"' +
          (x.errors.length ? ' disabled title="มีข้อผิดพลาด นำเข้าไม่ได้"' : importPick.has(i) ? ' checked' : '') + '></td><td>' + badge(d.type, TYPE_SHORT[d.type]) + ' <strong>' + esc(d.code || '-') + '</strong><div class="muted">' + esc(d.name) + '</div></td>' +
          '<td class="nowrap">' + esc(d.company) + ' · ' + esc(d.fiscalYear) + '<div class="muted">' + esc(d.department) + '</div></td>' +
          '<td class="nowrap">' + esc(d.ownerId ? userName(d.ownerId) : d.ownerName || '-') + '</td><td class="num">' + (d.structure === 'project' ? 'งบรวม' : d.items.length) + '</td>' +
          '<td class="num">' + money(budgetTotal(d)) + '</td>' +
          '<td>' + (x.errors.length ? '<ul class="err-list">' + x.errors.map((e) => '<li>' + esc(e) + '</li>').join('') + '</ul>' : '<span class="badge approved">พร้อมนำเข้า</span>') +
          (x.warnings || []).map((w) => '<div class="muted">' + esc(w) + '</div>').join('') + '</td></tr>';
      }).join('') + '</tbody></table></div>' +
      '<div class="actions"><button type="button" class="btn primary" id="importGo"' + (picked && !fileErrs.length ? '' : ' disabled') + '>นำเข้า <span id="importPickCount">' + picked + '</span> งบที่เลือก (ยังไม่เปิดใช้งบ)</button>' +
      '<button type="button" class="btn" id="importClear">ล้าง</button>' +
      (okList.length < pv.budgets.length ? '<span class="guard-hint">งบที่มีข้อผิดพลาด ' + (pv.budgets.length - okList.length) + ' งบจะไม่ถูกนำเข้า — แก้ในไฟล์แล้วเลือกไฟล์ใหม่</span>' : '') + '</div>';
    return html;
  }

  function bindImport() {
    const tpl = document.getElementById('importTemplate');
    if (!tpl) return;
    const download = (bytes, name) => {
      const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    };
    tpl.addEventListener('click', () => download(importTemplate(), 'budget-import-template.xlsx'));
    document.getElementById('importTemplateGov').addEventListener('click', () => download(govTemplate(), 'budget-governance-template.xlsx'));
    document.getElementById('importFile').addEventListener('change', async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try {
        importRaw = { file: f.name, sheets: /\.csv$/i.test(f.name) ? [{ name: f.name, rows: parseCsv(await f.text()) }] : await readXlsxSheets(await f.arrayBuffer()) };
        runImport();
      } catch (err) {
        importRaw = null;
        importPreview = { file: f.name, error: err.message || 'อ่านไฟล์ไม่ได้' };
      }
      render();
    });
    const clear = document.getElementById('importClear');
    if (clear) clear.addEventListener('click', () => { importPreview = null; importRaw = null; importPick = new Set(); render(); });
    const goBtn = document.getElementById('importGo');
    const pickAll = document.getElementById('importPickAll');
    const boxes = () => Array.from(document.querySelectorAll('[data-import-pick]:not(:disabled)'));
    const shown = (el) => { const tr = el.closest('tr'); return !!tr && !tr.hidden && tr.offsetParent !== null; };
    const syncPick = () => {
      const n = importPreview.budgets.filter((x, i) => !x.errors.length && importPick.has(i)).length;
      const cnt = document.getElementById('importPickCount');
      if (cnt) cnt.textContent = n;
      if (goBtn) goBtn.disabled = !n || !!(importPreview.fileErrors || []).length;
      if (pickAll) {
        const vis = boxes().filter(shown);
        const on = vis.filter((b) => b.checked).length;
        pickAll.checked = vis.length > 0 && on === vis.length;
        pickAll.indeterminate = on > 0 && on < vis.length;
      }
    };
    boxes().forEach((b) => b.addEventListener('change', () => {
      const i = Number(b.dataset.importPick);
      if (b.checked) importPick.add(i); else importPick.delete(i);
      syncPick();
    }));
    if (pickAll) {
      pickAll.addEventListener('change', () => {
        boxes().filter(shown).forEach((b) => { b.checked = pickAll.checked; const i = Number(b.dataset.importPick); if (b.checked) importPick.add(i); else importPick.delete(i); });
        syncPick();
      });
      // ช่องค้นหาในตาราง (มีเมื่องบเยอะ): หัวตารางสะท้อนเฉพาะงบที่แสดงอยู่
      const search = document.querySelector('.table-search input');
      if (search) search.addEventListener('input', () => setTimeout(syncPick, 0));
      syncPick();
    }
    if (goBtn) goBtn.addEventListener('click', () => {
      const ok = importPreview.budgets.filter((x, i) => importPick.has(i) && !x.errors.length && !codeTaken(x.data.code));
      if (!ok.length || !confirm('นำเข้า ' + ok.length + ' งบ ?')) return;
      const at = new Date().toISOString();
      ok.forEach((x) => {
        const items = x.data.items.map((it) => { const c = Object.assign({}, it, { id: nextId('i') }); delete c.line; return c; });
        const b = Object.assign({ id: nextId('b'), createdAt: at, createdBy: me().id, attachments: [], history: [], revisions: [] }, x.data,
          { items, state: 'pending_open', setup: true });
        addHistory(b, 'ผู้คุมงบลงงบประจำปี (Import Excel' + (importPreview.kind === 'gov' ? ' รูปแบบ Governance' : '') + ') — รอ Business ขอดำเนินการใช้งบ', importPreview.file, 'งบ ' + b.code);
        db.budgets.push(b);
      });
      ensureMaster(db);
      logAction('Import งบจาก Excel', '', importPreview.file + ' · บริษัท ' + uniq(ok.map((x) => x.data.company)).join(', ') + ' · ' + ok.length + ' งบ');
      save();
      const co = uniq(ok.map((x) => x.data.company)).join(', ');
      importPreview = null;
      importRaw = null;
      importPick = new Set();
      setFlash('success', 'นำเข้า ' + ok.length + ' งบของบริษัท ' + co + ' แล้ว — รอ Business เจ้าของงบ เปิดใช้งบ');
      go('#/budgets');
    });
  }

  // ---------------------------------------------------------------- Item ย่อยของ OPEX (เพิ่มทีหลังได้เมื่องบเปิดใช้แล้ว)

  /** เพิ่ม/แก้ Item ย่อยได้: งบ OPEX ที่เปิดใช้แล้ว โดย Business เจ้าของงบ หรือผู้คุมงบ */
  const canManageSubItems = (b) => b.type === 'CBS' && b.structure !== 'project' && isActive(b) && ((actsFor(b) && can('request.create')) || can('budget.manage'));
  /** มีคำขอใช้ Item นี้ (หรือ Item ย่อยใต้ Item นี้) แล้ว: แก้รหัส / ลบไม่ได้ */
  const itemInUse = (b, it) => db.requests.some((r) => r.budgetId === b.id && r.lines.some((l) => leafIdsUnder(b, it).includes(l.itemId)));

  /** แถว Item ย่อย (ระดับ 2 = 1.1, ระดับ 3 = 1.1.1) */
  function subItemRow(b, it, locked) {
    const lv = it.code ? depth(it) : 1;
    return '<tr data-item-id="' + esc(it.id || '') + '" data-level="' + lv + '" class="lv' + lv + '">' +
      '<td><div class="si-code"><input name="siCode" value="' + esc(it.code || '') + '" placeholder="1.1" aria-label="รหัส Item ย่อย"' +
        (locked ? ' readonly class="locked" title="มีการขอใช้แล้ว แก้รหัสไม่ได้"' : '') + '></div></td>' +
      '<td><input name="siName" value="' + esc(it.name || '') + '" aria-label="ชื่อรายการ"></td>' +
      '<td><input name="siQty" type="number" min="0" step="any" value="' + esc(it.qty || '') + '" aria-label="จำนวน"></td>' +
      '<td><input name="siUnit" value="' + esc(it.unit || '') + '" aria-label="หน่วย"></td>' +
      '<td><input name="siAmount" type="number" min="0" step="0.01" class="right" value="' + esc(it.amount || '') + '" placeholder="ไม่กำหนด" aria-label="วงเงินก่อน VAT เว้นว่าง = ไม่กำหนด"></td>' +
      '<td class="center"><input name="siVat" type="checkbox"' + (Number(it.vat) > 0 ? ' checked' : '') + ' aria-label="VAT 7%"></td>' +
      '<td><input name="siGl" value="' + esc(it.glCode || '') + '" aria-label="GL Code"></td>' +
      '<td><div class="item-acts">' + (lv === 1 ? '<button type="button" class="btn small" data-add-child title="เพิ่ม Item ย่อยระดับถัดไป (เช่น 1.1.1)">+ ย่อย</button>' : '') +
      (locked ? '<span class="muted" title="มีการขอใช้แล้ว ลบไม่ได้" aria-label="มีการขอใช้แล้ว ลบไม่ได้">' + ICO.lock + '</span>' : '<button type="button" class="btn small bad" data-remove-sub title="ลบ" aria-label="ลบ">' + ICO.close + '</button>') + '</div></td></tr>';
  }

  /**
   * ปิดงบ (ผู้คุมงบเท่านั้น): กรอกรายละเอียด Asset ที่งบนี้ลงทุนไป (รหัส / ชื่อ / จำนวนเงิน) · Import จาก Excel / CSV ได้
   * งบที่ยังเหลือ (ใช้ไม่หมด) ปิดได้โดยระบุเหตุผล — ยอดที่เหลือค้างอยู่เท่าเดิม ไม่โอนคืน / ไม่ตัดทิ้ง · เก็บใน b.closeAssets / b.closeNote
   */
  const closeAssetsOf = (b) => (Array.isArray(b.closeAssets) ? b.closeAssets : []);
  const closeAssetTotal = (b) => round2(closeAssetsOf(b).reduce((x, a) => x + Number(a.amount || 0), 0));
  function assetRow(a) {
    return '<tr><td><input name="asCode" value="' + esc(a.code || '') + '" placeholder="เช่น FA-0001" aria-label="รหัส Asset"></td>' +
      '<td><input name="asName" value="' + esc(a.name || '') + '" aria-label="ชื่อ Asset"></td>' +
      '<td><input name="asAmount" type="number" min="0" step="0.01" class="right" value="' + esc(a.amount || '') + '" placeholder="0.00" aria-label="จำนวนเงิน (บาท)"></td>' +
      '<td class="nowrap"><button type="button" class="btn small bad" data-remove-asset title="ลบ" aria-label="ลบ">' + ICO.close + '</button></td></tr>';
  }
  /** อ่านตาราง Asset จากไฟล์ (แถวหัวตารางมี "รหัส" / "ชื่อ" / "จำนวนเงิน") → { assets, errors } */
  function parseAssetRows(rows) {
    const norm = (v) => String(v == null ? '' : v).toLowerCase().replace(/[\s_.()\-/]/g, '');
    const KEYS = {
      code: ['รหัสasset', 'assetcode', 'assetid', 'รหัสสินทรัพย์', 'รหัส', 'code', 'id'],
      name: ['ชื่อasset', 'assetname', 'ชื่อสินทรัพย์', 'ชื่อ', 'name', 'รายการ', 'description'],
      amount: ['จำนวนเงิน', 'จำนวนเงินบาท', 'amount', 'มูลค่า', 'ราคา', 'value']
    };
    let hi = -1; let col = {};
    for (let i = 0; i < Math.min(rows.length, 15) && hi < 0; i += 1) {
      const c = {};
      (rows[i] || []).forEach((cell, j) => { const n = norm(cell); Object.keys(KEYS).forEach((k) => { if (c[k] === undefined && KEYS[k].includes(n)) c[k] = j; }); });
      if (c.code !== undefined && c.amount !== undefined) { hi = i; col = c; if (c.name === undefined) col.name = -1; }
    }
    if (hi < 0) return { assets: [], errors: ['ไม่พบหัวตาราง — ต้องมีคอลัมน์ "รหัส Asset" และ "จำนวนเงิน" (และ "ชื่อ Asset") ดาวน์โหลดไฟล์ตัวอย่างได้ที่ปุ่มด้านบน'] };
    const assets = []; const errors = [];
    rows.slice(hi + 1).forEach((r, k) => {
      const line = hi + 2 + k;
      const code = String((r || [])[col.code] == null ? '' : r[col.code]).trim();
      const name = col.name >= 0 ? String(r[col.name] == null ? '' : r[col.name]).trim() : '';
      const rawAmt = String((r || [])[col.amount] == null ? '' : r[col.amount]).replace(/[,\s]/g, '');
      if (!code && !name && !rawAmt) return;
      const amount = Number(rawAmt);
      if (!code) errors.push('แถว ' + line + ': ไม่มีรหัส Asset');
      else if (!name) errors.push('แถว ' + line + ' (' + code + '): ไม่มีชื่อ Asset');
      else if (!(amount > 0)) errors.push('แถว ' + line + ' (' + code + '): จำนวนเงินต้องมากกว่า 0');
      else assets.push({ code, name, amount: round2(amount) });
    });
    return { assets, errors };
  }
  function assetTemplate() {
    return buildXlsx([
      { name: 'Asset', cols: [{ h: 'รหัส Asset', w: 22 }, { h: 'ชื่อ Asset', w: 50 }, { h: 'จำนวนเงิน (บาท)', w: 20, num: true }],
        rows: [['FA-0001', 'ตัวอย่าง: เครื่องจักรสายการผลิตใหม่', 1250000], ['FA-0002', 'ตัวอย่าง: ระบบไฟฟ้าและติดตั้ง', 380000.5]] },
      { name: 'คำอธิบาย', cols: [{ h: 'วิธีกรอก', w: 110 }], rows: [
        ['1 แถว = 1 Asset · คอลัมน์: รหัส Asset · ชื่อ Asset · จำนวนเงิน (บาท)'],
        ['รหัส Asset ห้ามซ้ำกันในงบเดียวกัน · จำนวนเงินต้องมากกว่า 0'],
        ['Import แล้วจะเพิ่มต่อท้ายรายการที่กรอกไว้ในหน้าปิดงบ (ตรวจ / แก้ได้ก่อนกดปิดงบ)'],
        ['บันทึกเป็น .xlsx หรือ .csv (UTF-8) ก็ได้']] }
    ]);
  }
  function viewBudgetClose(id) {
    const b = budgetById(id);
    if (!b) return notFound();
    if (!controllerOf(b) || !['active', 'closed'].includes(b.state || 'active')) return '<div class="alert error">ปิดงบได้เฉพาะผู้คุมงบ และเฉพาะงบที่เปิดใช้งบแล้ว</div>';
    const closed = isClosedBudget(b);
    const us = usage(b);
    const left = round2(us.remaining);
    const fact = (label, value, cls) => '<div class="fact"><span>' + label + '</span><strong' + (cls ? ' class="' + cls + '"' : '') + '>' + value + '</strong></div>';
    const assets = closeAssetsOf(b);
    return '<div class="crumb">งบประมาณ / ' + esc(b.code) + ' / ' + (closed ? 'รายละเอียดการปิดงบ' : 'ปิดงบ') + '</div>' +
      '<div class="page-head"><div><h1>' + (closed ? 'รายละเอียดการปิดงบ' : 'ปิดงบ') + ' · ' + esc(b.code) + '</h1><div class="page-sub">' + esc(b.name) +
      ' — ' + (closed ? 'แก้ไขเหตุผล / รายการ Asset ของงบที่ปิดแล้ว' : 'กรอกรายละเอียด Asset ที่งบนี้ลงทุนไป แล้วกดปิดงบ (งบหมดระบบไม่ปิดให้เอง)') + '</div></div></div>' + takeFlash() +
      '<div id="formError"></div>' +
      '<form id="budgetCloseForm" class="budget-form" data-id="' + b.id + '" data-left="' + left + '" data-used="' + us.used + '"><div class="form-main">' +
      '<section class="card form-section"><div class="facts">' + fact('วงเงินงบ', money(us.approved)) + fact('ตัดงบแล้ว', money(us.used)) + fact('จองไว้', money(us.reserved)) +
        fact('คงเหลือ', money(left), left > 0.005 ? 'pos' : '') + '</div></section>' +
      '<section class="card form-section">' +
      (left > 0.005 ? '<div class="alert warn" id="closeLeftNote">ยังเหลืองบ <strong>' + money(left) + '</strong> บาท — ปิดงบได้โดยระบุเหตุผล ยอดที่เหลือจะค้างอยู่เท่าเดิม (ไม่โอนคืน / ไม่ตัดทิ้ง)</div>' : '') + '<div class="form-grid"><label class="field full' + (left > 0.005 ? ' req' : '') + '"><span>เหตุผลการปิดงบ' + (left > 0.005 ? '' : ' (ไม่บังคับ)') + '</span>' +
        '<textarea name="closeNote" rows="3" placeholder="' + (left > 0.005 ? 'เช่น จบโครงการแล้ว งบที่เหลือไม่ได้ใช้' : 'หมายเหตุการปิดงบ') + '">' + esc(b.closeNote || '') + '</textarea></label></div></section>' +
      '<section class="card form-section"><div class="section-head"><div><h2 class="section-title">รายละเอียด Asset ที่ลงทุน</h2>' +
        '<div class="muted section-hint">สรุปว่างบนี้ลงทุนไปกับอะไรบ้าง (ไม่ต้องมี Asset ก็ปิดงบได้ — แต่ถ้าเพิ่มแถวแล้วต้องกรอกครบทั้ง 3 ช่อง) · รหัส Asset ห้ามซ้ำ · เพิ่มทีละแถว หรือ Import จากไฟล์ Excel / CSV</div></div>' +
        '<div class="actions"><button type="button" class="btn" id="assetAdd">+ เพิ่ม Asset</button>' +
        '<label class="btn file-btn" id="assetFileBtn">Import Asset (Excel / CSV)<input type="file" id="assetFile" accept=".xlsx,.csv" hidden></label>' +
        '<button type="button" class="btn" id="assetTemplate">ไฟล์ตัวอย่าง (.xlsx)</button></div></div>' +
        '<div id="assetImportMsg"></div>' +
        '<div class="table-wrap"><table class="edit-table"><thead><tr><th class="req" style="width:11rem">รหัส Asset</th><th class="req" style="min-width:14rem">ชื่อ Asset</th><th class="num req" style="width:10rem">จำนวนเงิน (บาท)</th><th style="width:4rem"></th></tr></thead>' +
        '<tbody id="assetBody">' + assets.map(assetRow).join('') + '</tbody>' +
        '<tfoot><tr><td colspan="2"><strong>รวม Asset <span data-asset-count>0</span> รายการ</strong></td><td class="num"><strong data-asset-total>0.00</strong></td><td></td></tr></tfoot></table></div>' +
        '<p class="muted small-note" id="assetCompare"></p></section>' +
      '<div class="actions" id="closeSubmitActions"><button class="btn primary" type="submit">' + (closed ? 'บันทึกรายละเอียดการปิดงบ' : 'ปิดงบ') + '</button><a class="btn" data-back href="#/budget/' + b.id + '">ยกเลิก</a></div></div>' +
      '<template id="assetTpl">' + assetRow({}) + '</template></form>';
  }
  function bindBudgetClose() {
    const form = document.getElementById('budgetCloseForm');
    if (!form) return;
    const b = budgetById(form.dataset.id);
    const left = Number(form.dataset.left);
    const used = Number(form.dataset.used);
    const tbody = document.getElementById('assetBody');
    const tpl = document.getElementById('assetTpl').innerHTML;
    const rows = () => Array.from(tbody.querySelectorAll('tr')).map((tr) => {
      const q = (n) => tr.querySelector('[name="' + n + '"]');
      return { tr, code: q('asCode').value.trim(), name: q('asName').value.trim(), amount: round2(q('asAmount').value || 0) };
    }).filter((r) => r.code || r.name || r.amount);
    const errorsNow = () => {
      const out = [];
      if (left > 0.005 && !form.querySelector('[name="closeNote"]').value.trim()) out.push('ระบุเหตุผลการปิดงบ (งบยังเหลือ ' + money(left) + ' บาท)');
      const rs = rows();
      rs.forEach((r, i) => {
        if (!r.code) out.push('Asset แถวที่ ' + (i + 1) + ' ยังไม่มีรหัส');
        else if (!r.name) out.push('Asset ' + r.code + ' ยังไม่มีชื่อ');
        if (!(r.amount > 0)) out.push('Asset ' + (r.code || 'แถวที่ ' + (i + 1)) + ' ต้องมีจำนวนเงินมากกว่า 0');
      });
      const dup = rs.map((r) => r.code).filter((c, i, arr) => c && arr.indexOf(c) !== i);
      if (dup.length) out.push('รหัส Asset ซ้ำ: ' + uniq(dup).join(', '));
      return uniq(out);
    };
    const recalc = () => {
      const rs = rows();
      const total = round2(rs.reduce((x, r) => x + r.amount, 0));
      form.querySelector('[data-asset-count]').textContent = rs.length;
      form.querySelector('[data-asset-total]').textContent = money(total);
      document.getElementById('assetCompare').textContent = rs.length
        ? 'รวม Asset ' + money(total) + ' บาท · ยอดตัดงบแล้ว ' + money(used) + ' บาท' + (Math.abs(total - used) > 0.005 ? ' · ผลต่าง ' + money(round2(total - used)) + ' บาท (เป็นข้อมูลสรุป ไม่บังคับให้ตรงกัน)' : ' · ตรงกัน') : '';
    };
    const msg = document.getElementById('assetImportMsg');
    document.getElementById('assetAdd').addEventListener('click', () => {
      tbody.insertAdjacentHTML('beforeend', tpl);
      tbody.lastElementChild.querySelector('[name="asCode"]').focus();
      recalc();
    });
    document.getElementById('assetTemplate').addEventListener('click', () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([assetTemplate()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      a.download = 'asset-import-template.xlsx';
      document.body.appendChild(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    });
    document.getElementById('assetFile').addEventListener('change', async (e) => {
      const f = e.target.files[0];
      e.target.value = '';
      if (!f) return;
      try {
        const sheets = /\.csv$/i.test(f.name) ? [{ name: f.name, rows: parseCsv(await f.text()) }] : await readXlsxSheets(await f.arrayBuffer());
        let res = { assets: [], errors: ['ไม่พบข้อมูล'] };
        for (const sh of sheets) { res = parseAssetRows(sh.rows); if (res.assets.length || res.errors.length) { if (res.assets.length) break; } }
        const have = new Set(rows().map((r) => r.code));
        const fresh = res.assets.filter((a) => !have.has(a.code) && have.add(a.code));
        const skipped = res.assets.length - fresh.length;
        fresh.forEach((a) => tbody.insertAdjacentHTML('beforeend', assetRow(a)));
        recalc();
        msg.innerHTML = (fresh.length ? '<div class="alert info">นำเข้า ' + fresh.length + ' รายการจาก ' + esc(f.name) + (skipped ? ' · ข้าม ' + skipped + ' รายการที่รหัสซ้ำกับที่มีอยู่' : '') + '</div>' : '') +
          (res.errors.length ? '<div class="alert error">' + res.errors.slice(0, 10).map(esc).join('<br>') + (res.errors.length > 10 ? '<br>… อีก ' + (res.errors.length - 10) + ' รายการ' : '') + '</div>' : '');
      } catch (err) {
        msg.innerHTML = '<div class="alert error">' + esc(f.name) + ': ' + esc(err.message || 'อ่านไฟล์ไม่ได้') + '</div>';
      }
    });
    form.addEventListener('click', (e) => {
      const rm = e.target.closest('[data-remove-asset]');
      if (rm) { rm.closest('tr').remove(); recalc(); }
    });
    form.addEventListener('input', recalc);
    guard(form, [{ btn: 'button[type="submit"]', missing: () => errorsNow() }], '#closeSubmitActions');
    recalc();
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const errors = errorsNow();
      if (errors.length) { showErrors(errors); return; }
      const wasClosed = isClosedBudget(b);
      if (!wasClosed) {
        if (!controllerOf(b) || b.state !== 'active') return;
        const waiting = db.requests.filter((r) => r.budgetId === b.id && ['memo', 'pending'].includes(r.status));
        if (waiting.length) { alert('ปิดงบไม่ได้ — ยังมีคำขอเบิกที่รอตรวจ / รอแนบ Memo ' + waiting.length + ' รายการ (ตัดสินคำขอเหล่านั้นก่อน)'); return; }
        const open = db.requests.filter((r) => r.budgetId === b.id && r.status === 'approved').length;
        if (!confirm('ปิดงบ ' + b.code + ' ?\nคงเหลือ ' + money(left) + ' บาท (ยอดที่เหลือจะค้างอยู่เท่าเดิม)' + (open ? ' · ยังมีใบเบิกที่ออกเอกสารแล้วและยังไม่ปิดยอด ' + open + ' รายการ (ตัดงบ / ปิดยอดต่อได้)' : '') +
          '\nปิดแล้วขอเบิกใช้งบ / ขอเพิ่มงบ / ปรับปรุงงบไม่ได้ จนกว่าผู้คุมงบจะเปิดงบอีกครั้ง')) return;
      }
      const note = form.querySelector('[name="closeNote"]').value.trim();
      const list = rows().map((r) => ({ code: r.code, name: r.name, amount: r.amount }));
      const total = round2(list.reduce((x, a) => x + a.amount, 0));
      b.closeNote = note;
      b.closeAssets = list;
      if (!wasClosed) { b.state = 'closed'; b.closedAt = new Date().toISOString(); b.closedBy = me().id; }
      addHistory(b, wasClosed ? 'แก้ไขรายละเอียดการปิดงบ' : 'ปิดงบ', (note ? 'เหตุผล: ' + note + ' · ' : '') + 'Asset ' + list.length + ' รายการ รวม ' + money(total) + ' บาท' +
        (!wasClosed && left > 0.005 ? ' · งบคงเหลือที่ค้าง ' + money(left) + ' บาท' : ''), 'งบ ' + b.code);
      save();
      setFlash('success', wasClosed ? 'บันทึกรายละเอียดการปิดงบ ' + b.code + ' แล้ว' : 'ปิดงบ ' + b.code + ' แล้ว');
      go('#/budget/' + b.id);
    });
  }

  function viewSubItems(id) {
    const b = budgetById(id);
    if (!b) return notFound();
    if (b.type !== 'CBS' || b.structure === 'project') return '<div class="alert error">Item ย่อยใช้กับงบ OPEX ที่แยก Item เท่านั้น</div>';
    if (!canManageSubItems(b)) return '<div class="alert error">เพิ่ม Item ย่อยได้เมื่องบเปิดใช้งบแล้ว โดย Business เจ้าของงบหรือผู้คุมงบ</div>';
    const mains = sortedItems(b).filter((x) => depth(x) === 0);
    const sections = mains.map((m) => {
      const subs = sortedItems(b).filter((x) => depth(x) >= 1 && depth(x) <= 2 && rootOf(b, x) === m);
      return '<section class="card form-section sub-sec" data-main="' + esc(m.id) + '" data-code="' + esc(m.code) + '" data-total="' + itemTotal(m) + '">' +
        '<div class="section-head"><div><h2 class="section-title">' + esc(m.code + ' ' + m.name) + '</h2>' +
        '<div class="muted section-hint">วงเงิน Item หลัก <strong>' + money(itemTotal(m)) + '</strong> บาท · จัดสรรให้ Item ย่อยแล้ว <strong data-alloc>0.00</strong> · ยังไม่จัดสรร <strong data-free>0.00</strong></div></div>' +
        '<button type="button" class="btn" data-add-sub="' + esc(m.id) + '">+ เพิ่ม Item ย่อย</button></div>' +
        '<div class="table-wrap"><table class="edit-table"><thead><tr><th class="req" style="width:8.5rem">รหัส</th><th class="req" style="min-width:12rem">รายการ</th><th style="width:6rem">จำนวน</th><th style="width:5.5rem">หน่วย</th>' +
        '<th class="num" style="width:9rem">วงเงินก่อน VAT</th><th style="width:4rem">VAT 7%</th><th style="width:7rem">GL Code <small class="muted">(ไม่บังคับ)</small></th><th style="width:8rem"></th></tr></thead>' +
        '<tbody>' + subs.map((x) => subItemRow(b, x, itemInUse(b, x))).join('') + '</tbody></table></div>' +
        '</section>';
    }).join('');
    return '<div class="page-head"><div><h1>จัดการ Item ย่อย · ' + esc(b.code) + '</h1><div class="page-sub">' + esc(b.name) +
      ' — เพิ่ม Item ย่อยได้ 2 ระดับใต้ Item หลัก (1 → 1.1 → 1.1.1) และเพิ่มได้เรื่อย ๆ · เงื่อนไข: วงเงินรวมของ Item ย่อยต้องไม่เกิน Item หลัก · จะกำหนดวงเงินของ Item ย่อยหรือไม่ก็ได้ (เว้นว่าง = ใช้วงเงินของ Item แม่) · จำนวน / หน่วย กรอกที่ Item ย่อย</div></div></div>' +
      '<div id="formError"></div>' +
      '<form id="subItemsForm" data-id="' + b.id + '"><div class="form-main">' + sections +
      '<div class="actions"><button class="btn primary" type="submit">บันทึก Item ย่อย</button><a class="btn" data-back href="#/budget/' + b.id + '">ยกเลิก</a></div></div>' +
      '<template id="subTpl">' + subItemRow(b, {}, false) + '</template></form>';
  }

  function bindSubItems() {
    const form = document.getElementById('subItemsForm');
    if (!form) return;
    const b = budgetById(form.dataset.id);
    const tpl = document.getElementById('subTpl').innerHTML;
    const sections = () => Array.from(form.querySelectorAll('[data-main]'));
    const mainOf = (sec) => itemById(b, sec.dataset.main);
    const readRows = (sec) => Array.from(sec.querySelectorAll('tbody tr')).map((tr) => {
      const q = (n) => tr.querySelector('[name="' + n + '"]');
      const amount = round2(q('siAmount').value);
      return { tr, id: tr.dataset.itemId || '', code: q('siCode').value.trim(), name: q('siName').value.trim(), qty: q('siQty').value === '' ? '' : Number(q('siQty').value),
        unit: q('siUnit').value.trim(), amount, vat: q('siVat').checked ? round2(amount * VAT_RATE) : 0, glCode: q('siGl').value.trim() };
    }).filter((r) => r.code || r.name || r.amount);
    /** งบทั้งหมดหลังแก้: Item หลัก + Item ย่อยทุกระดับจากฟอร์ม */
    const draftItems = () => {
      const out = b.items.filter((x) => depth(x) === 0).map((x) => Object.assign({}, x));
      sections().forEach((sec) => readRows(sec).forEach((r) => out.push({ id: r.id || '(new)' + r.code, code: r.code, name: r.name, amount: r.amount, vat: r.vat })));
      return out;
    };
    const errorsNow = () => {
      const out = [];
      const all = draftItems();
      sections().forEach((sec) => {
        const m = mainOf(sec);
        const rows = readRows(sec);
        const codes = new Set(rows.map((r) => r.code));
        rows.forEach((r) => {
          const parts = r.code.split('.');
          const okFmt = r.code.startsWith(m.code + '.') && /^\d+(\.\d+){1,2}$/.test(r.code) && parts.length <= 3;
          if (!okFmt) out.push('รหัส ' + (r.code || '(ว่าง)') + ' ต้องเป็น ' + m.code + '.1 หรือ ' + m.code + '.1.1 (ไม่เกิน 3 ระดับ)');
          else if (parts.length === 3 && !codes.has(parts.slice(0, 2).join('.'))) out.push('ยังไม่มี Item ' + parts.slice(0, 2).join('.') + ' สำหรับ ' + r.code);
          if (!r.name) out.push('กรุณากรอกชื่อรายการของ ' + (r.code || 'Item ย่อย'));
        });
      });
      const dup = all.map((x) => x.code).filter((c, i, arr) => c && arr.indexOf(c) !== i);
      if (dup.length) out.push('รหัสซ้ำ: ' + uniq(dup).join(', '));
      return uniq(out.concat(treeErrors({ type: 'CBS', items: all })));
    };
    const recalc = () => {
      const tmp = { type: 'CBS', items: draftItems() };
      sections().forEach((sec) => {
        const m = tmp.items.find((x) => x.id === sec.dataset.main);
        const alloc = m ? allocatedOf(tmp, m) : 0;
        const total = Number(sec.dataset.total);
        sec.querySelector('[data-alloc]').textContent = money(alloc);
        const free = sec.querySelector('[data-free]');
        free.textContent = money(round2(total - alloc));
        free.classList.toggle('neg', alloc > total + 0.005);
        // ระดับของแถวตามรหัส (เยื้องให้เห็นลำดับชั้น)
        sec.querySelectorAll('tbody tr').forEach((tr) => {
          const lv = Math.min(2, Math.max(1, tr.querySelector('[name="siCode"]').value.split('.').length - 1));
          tr.className = 'lv' + lv;
          tr.dataset.level = lv;
        });
      });
    };
    const nextChildCode = (sec, parentCode) => {
      const nums = readRows(sec).map((r) => r.code).filter((c) => c.startsWith(parentCode + '.') && c.split('.').length === parentCode.split('.').length + 1)
        .map((c) => Number(c.split('.').pop())).filter((x) => !isNaN(x));
      return parentCode + '.' + ((nums.length ? Math.max.apply(null, nums) : 0) + 1);
    };
    form.addEventListener('click', (e) => {
      const add = e.target.closest('[data-add-sub]');
      if (add) {
        const sec = form.querySelector('[data-main="' + add.dataset.addSub + '"]');
        const tbody = sec.querySelector('tbody');
        tbody.insertAdjacentHTML('beforeend', tpl);
        const row = tbody.lastElementChild;
        row.querySelector('[name="siCode"]').value = nextChildCode(sec, mainOf(sec).code);
        row.querySelector('[name="siName"]').focus();
        recalc();
        return;
      }
      const child = e.target.closest('[data-add-child]');
      if (child) {
        const tr = child.closest('tr');
        const sec = tr.closest('[data-main]');
        const pcode = tr.querySelector('[name="siCode"]').value.trim();
        if (!pcode) return;
        // แทรกต่อจากแถวสุดท้ายที่อยู่ใต้ Item นี้
        let after = tr;
        Array.from(sec.querySelectorAll('tbody tr')).forEach((x) => { if (x.querySelector('[name="siCode"]').value.trim().startsWith(pcode + '.')) after = x; });
        after.insertAdjacentHTML('afterend', tpl);
        const row = after.nextElementSibling;
        row.querySelector('[name="siCode"]').value = nextChildCode(sec, pcode);
        row.querySelector('[name="siName"]').focus();
        recalc();
        return;
      }
      if (e.target.matches('[data-remove-sub]')) {
        const tr = e.target.closest('tr');
        const code = tr.querySelector('[name="siCode"]').value.trim();
        const sec = tr.closest('[data-main]');
        const kids = code ? Array.from(sec.querySelectorAll('tbody tr')).filter((x) => x !== tr && x.querySelector('[name="siCode"]').value.trim().startsWith(code + '.')) : [];
        if (kids.some((x) => x.querySelector('.locked'))) { alert('ลบไม่ได้ — มี Item ย่อยใต้ ' + code + ' ที่มีการขอใช้แล้ว'); return; }
        if (kids.length && !confirm('ลบ ' + code + ' พร้อม Item ย่อยข้างใต้อีก ' + kids.length + ' รายการ?')) return;
        kids.forEach((x) => x.remove());
        tr.remove();
        recalc();
      }
    });
    form.addEventListener('input', recalc);
    form.addEventListener('change', recalc);
    guard(form, [{ btn: 'button[type="submit"]', missing: () => errorsNow() }], '.actions');
    recalc();
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const errors = errorsNow();
      if (errors.length) { showErrors(errors); return; }
      let added = 0;
      let edited = 0;
      let removed = 0;
      const keepIds = new Set(b.items.filter((x) => depth(x) === 0).map((x) => x.id));
      const apply = (target, r) => {
        const glChanged = (target.glCode || '') !== (r.glCode || '');
        Object.assign(target, { code: r.code, name: r.name, qty: r.qty, unit: r.unit, amount: r.amount, vat: r.vat, glCode: r.glCode });
        // เปลี่ยน / ล้าง GL Code แล้ว ชื่อ GL เดิมไม่ตรง: ใช้ชื่อของ Item อื่นในงบที่มี GL Code เดียวกัน (ไม่มี = ว่าง ให้บัญชีใส่ที่หน้าจัดการ GL)
        if (glChanged) { const same = r.glCode ? b.items.find((x) => x !== target && x.glCode === r.glCode && x.glName) : null; target.glName = same ? same.glName : ''; } else target.glName = target.glName || '';
      };
      sections().forEach((sec) => {
        readRows(sec).forEach((r) => {
          const ex = r.id ? itemById(b, r.id) : null;
          if (ex) { apply(ex, r); edited += 1; keepIds.add(ex.id); } else {
            const it = { id: nextId('i') };
            apply(it, r);
            b.items.push(it);
            keepIds.add(it.id);
            added += 1;
          }
        });
      });
      // ลบ Item ย่อยที่เอาออกจากฟอร์ม (ที่ยังไม่มีการขอใช้)
      const before = b.items.length;
      b.items = b.items.filter((x) => keepIds.has(x.id) || itemInUse(b, x));
      removed = before - b.items.length;
      addHistory(b, 'จัดการ Item ย่อย', 'เพิ่ม ' + added + ' · แก้ไข ' + edited + ' · ลบ ' + removed + ' รายการ (งบรวมไม่เปลี่ยน)', 'งบ ' + b.code);
      save();
      setFlash('success', 'บันทึก Item ย่อยของ ' + b.code + ' แล้ว (เพิ่ม ' + added + ' · แก้ไข ' + edited + ' · ลบ ' + removed + ')');
      go('#/budget/' + b.id);
    });
  }

  // ---------------------------------------------------------------- Plan Cashflow (CAPEX): แผนการใช้เงินรายเดือนของ "งบก้อนใหญ่" (ไม่แยก Item)
  /*
   * วิธีทำงาน (ตามที่เจ้าของระบบกำหนด):
   *  1. ตั้งแต่ผู้คุมงบลงงบให้ (ยังไม่เปิดใช้งบก็ได้ — เป็น Flow แยกจากการขอเปิดดำเนินการ) Business เจ้าของงบวางแผนการใช้เงินของงบทั้งก้อน
   *     ลงในแต่ละเดือนให้ครบวงเงิน — ไม่ต้องแยกเป็น Item มองเป็นงบก้อนใหญ่
   *  2. ผ่านเดือนไปแล้ว: เดือนนั้นกลายเป็น "ใช้จริง (Actual)" แสดงเทียบกับแผนเดิม (แผนไม่ถูกลบ) และแก้ของเดือนที่ผ่านมาไม่ได้อีก (ฐานข้อมูลบังคับ)
   *  3. Actual ไม่ตรงแผน → ใช้จริง + แผนที่เหลือ ไม่เท่าวงเงิน → Business ต้องปรับแผนของเดือนปัจจุบัน / เดือนถัดไปให้ครบ ทำเรื่อยๆ จนงบหมด
   * ข้อมูล: b.cashflow = { 'YYYY-MM': จำนวนเงินตามแผน } (รุ่นเก่าแยกตาม Item { itemId: { 'YYYY-MM': จำนวน } } อ่านได้ — รวมเป็นรายเดือน แล้วบันทึกใหม่เป็นรายเดือน)
   */

  /** เดือนของปีงบประมาณ: ['2026-01', … '2026-12'] */
  const fyMonths = (b) => Array.from({ length: 12 }, (_, i) => b.fiscalYear + '-' + String(i + 1).padStart(2, '0'));
  /** เดือนปัจจุบัน 'YYYY-MM' */
  const curYm = () => today().slice(0, 7);
  const isMonthKey = (k) => /^\d{4}-\d{2}$/.test(k);
  const addMonths = (ym, n) => { const [y, m] = ym.split('-').map(Number); const t = y * 12 + (m - 1) + n; return Math.floor(t / 12) + '-' + String((t % 12) + 1).padStart(2, '0'); };
  /** งบ CAPEX ที่วางแผนได้: ตั้งแต่ผู้คุมงบลงให้ Business (รอเปิดใช้ / ส่งตรวจ / ส่งกลับ) จนถึงเปิดใช้แล้ว */
  const CF_STATES = ['pending_open', 'open_review', 'open_returned', 'active', 'closed'];
  const cfAssigned = (b) => !!b && b.type === 'CAPEX' && CF_STATES.includes(b.state || 'active');
  /** วางแผนได้: Business เจ้าของงบ (ตั้งแต่ได้รับงบ — ธุรการช่วยได้เมื่อเปิดใช้แล้ว เพราะธุรการเห็นเฉพาะงบที่เปิดใช้) หรือผู้คุมงบในบริษัทที่ดูแล */
  const canPlanCashflow = (b) => cfAssigned(b) && !isClosedBudget(b) && (((b.state || 'active') === 'active' ? actsFor(b) : !!b.ownerId && b.ownerId === me().id) && can('request.create') || (can('budget.manage') && budgetScoped(b)));
  /** แผนรายเดือนของทั้งงบ { 'YYYY-MM': จำนวน } (รวมรุ่นเก่าที่แยกตาม Item) */
  function cfPlanMap(b) {
    const cf = b.cashflow || {};
    const out = {};
    const put = (ym, v) => { const n = Number(v || 0); if (n && isMonthKey(ym)) out[ym] = round2((out[ym] || 0) + n); };
    Object.keys(cf).forEach((k) => {
      if (isMonthKey(k)) put(k, cf[k]);
      else if (cf[k] && typeof cf[k] === 'object') Object.keys(cf[k]).forEach((ym) => put(ym, cf[k][ym]));
    });
    return out;
  }
  const hasCashflow = (b) => Object.keys(cfPlanMap(b)).length > 0;
  /** ผลรวมแผนทุกเดือน */
  const cfPlanSum = (b) => round2(Object.values(cfPlanMap(b)).reduce((s, v) => s + v, 0));
  /** ส่วนต่างระหว่างวงเงินงบกับแผนรวม (ใช้ก่อนเปิดใช้งบ: ยังไม่มียอดใช้จริง) */
  const cfOpenGap = (b) => round2(budgetTotal(b) - cfPlanSum(b));
  /** พร้อมขอเปิดใช้งบหรือยัง: CAPEX ต้องวาง Plan Cashflow ให้ครบวงเงิน (ฐานข้อมูลบังคับเหมือนกัน) · OPEX ไม่ต้อง */
  const cfReadyToOpen = (b) => b.type !== 'CAPEX' || Math.abs(cfOpenGap(b)) <= 0.005;
  const cfNotReady = (list) => list.filter((x) => !cfReadyToOpen(x));
  /** ยอดตัดงบจริงรายเดือนของงบ: ใบที่มีหลายบรรทัดนับรวมทั้งใบ */
  function actualByMonth(b) {
    const out = {};
    usageReqs().forEach((r) => {
      if (r.budgetId !== b.id || !['approved', 'closed'].includes(r.status) || !(r.amount > 0)) return;
      (r.cuts || []).forEach((c) => {
        const ym = String(c.date || c.at || '').slice(0, 7);
        if (ym) out[ym] = round2((out[ym] || 0) + Number(c.amount || 0));
      });
    });
    return out;
  }
  /** เดือนที่แสดง: 12 เดือนของปีงบ — ขยายอีกปีเมื่อปีงบผ่านไปแล้ว หรือมีแผน / ยอดใช้จริงเลยปีงบ (งบที่ยกไปใช้ต่อปีถัดไป) */
  function cfMonths(b, plan, actual) {
    const months = fyMonths(b);
    const keys = Object.keys(plan || cfPlanMap(b)).concat(Object.keys(actual || actualByMonth(b))).concat([curYm()]);
    while (months.length < 60 && keys.some((ym) => ym > months[months.length - 1])) for (let i = 1; i <= 12; i++) months.push(addMonths(months[months.length - 1], 1));
    return months;
  }
  /**
   * ตัวเลขรวม: ใช้จริงของเดือนที่ผ่านมา + แผนของเดือนนี้เป็นต้นไป เทียบวงเงินงบ
   * gap > 0 = ยังวางแผนไม่ครบ (ต้องวางเพิ่ม) · gap < 0 = เกินวงเงิน · gap = 0 = วางแผนครบ
   */
  function cfNumbers(b, planOverride) {
    const plan = planOverride || cfPlanMap(b), actual = actualByMonth(b), cur = curYm();
    const months = cfMonths(b, plan, actual);
    const pastActual = round2(Object.keys(actual).filter((ym) => ym < cur).reduce((s, ym) => s + actual[ym], 0));
    const futurePlan = round2(months.filter((ym) => ym >= cur).reduce((s, ym) => s + (plan[ym] || 0), 0));
    const total = round2(budgetTotal(b));
    return { plan, actual, cur, months, pastActual, futurePlan, forecast: round2(pastActual + futurePlan), total, gap: round2(total - pastActual - futurePlan) };
  }
  /**
   * ถึงเวลาวาง / ปรับ Plan Cashflow: งบ CAPEX ที่ลงให้ Business แล้ว ยอดใช้จริง + แผนที่เหลือยังไม่ครบวงเงิน (ยังมีเดือนให้วางแผน)
   * → เป็นงานของ Business เจ้าของงบ · ผ่านเดือนไปแล้ว Actual ไม่ตรงแผน งานนี้จะกลับมาเองให้ปรับแผนเดือนที่เหลือ จนงบหมด
   */
  const cashflowDue = (b) => { if (!cfAssigned(b) || isClosedBudget(b)) return false; const n = cfNumbers(b); return Math.abs(n.gap) > 0.005 && n.months.some((ym) => ym >= n.cur); };
  /** งบที่ผู้ใช้ต้องวาง / ปรับ Plan Cashflow (เจ้าของงบ / ธุรการ) */
  const cashflowTodo = () => db.budgets.filter((b) => actsFor(b) && can('request.create') && canPlanCashflow(b) && cashflowDue(b));
  /**
   * วงเงินงบเปลี่ยน (เพิ่มงบ / โยกเข้า-ออก / ลดงบ) → ปรับ Plan Cashflow ให้ยอดครบวงเงินใหม่เอง (เฉพาะ CAPEX ที่วางแผนไว้แล้ว · แตะเฉพาะเดือนนี้เป็นต้นไป)
   *  ขาด → เติมที่เดือนสุดท้ายที่มีแผน (ไม่มีแผนเหลือ → เดือนนี้) · เกิน → ตัดจากเดือนท้ายสุดย้อนขึ้นมา
   *  คืนข้อความสรุปสำหรับแจ้งผู้ใช้ (ว่าง = ไม่มีการปรับ) — Business เกลี่ยแผนรายเดือนใหม่ได้ที่หน้า Plan Cashflow
   */
  function cfRebalance(b) {
    if (!cfAssigned(b) || !hasCashflow(b)) return '';
    const n = cfNumbers(b);
    let gap = n.gap;
    if (Math.abs(gap) <= 0.005) return '';
    const plan = {};
    Object.keys(n.plan).forEach((ym) => { plan[ym] = n.plan[ym]; });
    const future = Object.keys(plan).filter((ym) => ym >= n.cur).sort();
    if (gap > 0) {
      const ym = future.length ? future[future.length - 1] : n.cur;
      plan[ym] = round2((plan[ym] || 0) + gap);
    } else {
      for (let i = future.length - 1; i >= 0 && gap < -0.005; i--) {
        const cut = Math.min(plan[future[i]], -gap);
        plan[future[i]] = round2(plan[future[i]] - cut);
        if (plan[future[i]] <= 0) delete plan[future[i]];
        gap = round2(gap + cut);
      }
    }
    b.cashflow = plan;
    b.cashflowAt = new Date().toISOString();
    b.cashflowBy = me().id;
    const left = cfNumbers(b).gap;
    const note = 'ระบบปรับ Plan Cashflow ตามวงเงินงบที่เปลี่ยน ' + (n.gap > 0 ? '(เติม ' : '(ลด ') + money(Math.abs(n.gap) - Math.abs(left)) + ' บาท ที่เดือนปลายแผน)' + (Math.abs(left) > 0.005 ? ' · ยังไม่ครบ ' + money(Math.abs(left)) + ' บาท — ให้ Business ปรับแผน' : '');
    addHistory(b, 'ปรับ Plan Cashflow อัตโนมัติ', note, 'งบ ' + b.code);
    return b.code + ': ' + note;
  }
  function cashflowTable(list) {
    if (!list.length) return '<div class="card empty">ไม่มีรายการ</div>';
    return '<div class="table-wrap"><table><thead><tr><th>งบ</th><th>บริษัท / ปี</th><th>สถานะงบ</th><th class="num">วงเงิน</th><th class="num">ส่วนต่างจากวงเงิน</th><th></th></tr></thead><tbody>' +
      list.map((b) => '<tr><td>' + badge(b.type, TYPE_SHORT[b.type]) + ' <a href="#/budget/' + b.id + '">' + esc(b.code) + '</a><div class="muted">' + esc(b.name) + '</div></td>' +
        '<td class="nowrap">' + esc(b.company) + ' · ' + esc(b.fiscalYear) + '</td><td>' + budgetStateBadge(b) + '</td><td class="num">' + money(budgetTotal(b)) + '</td>' +
        '<td class="num"><strong>' + money(Math.abs(cfNumbers(b).gap)) + '</strong><div class="muted">' + (!hasCashflow(b) ? 'ยังไม่ได้วางแผน' : cfNumbers(b).gap < 0 ? 'เกินวงเงิน (ลดแผนเดือนที่เหลือ)' : 'ยังไม่ครบวงเงิน') + '</div></td>' +
        '<td class="num nowrap"><a class="btn small primary" href="#/budget/' + b.id + '/cashflow">' + (hasCashflow(b) ? 'ปรับ Plan Cashflow' : 'วาง Plan Cashflow') + '</a></td></tr>').join('') + '</tbody></table></div>';
  }
  /** หัวคอลัมน์เดือน: ป้าย "ผ่านแล้ว" / "เดือนนี้" */
  const cfHead = (ym, cur) => '<th class="num">' + esc(monthLabel(ym)) + (ym < cur ? '<div class="muted small-note">ผ่านแล้ว</div>' : ym === cur ? '<div class="muted small-note">เดือนนี้</div>' : '') + '</th>';
  /** ตารางสรุป Plan Cashflow ในหน้ารายละเอียดงบ */
  function cashflowSummary(b) {
    const n = cfNumbers(b);
    const cell = (v) => (v ? money(v) : '<span class="muted">-</span>');
    const diff = (ym) => (ym < n.cur && (n.plan[ym] || n.actual[ym]) ? moneyCell(round2((n.actual[ym] || 0) - (n.plan[ym] || 0))) : '<span class="muted">-</span>');
    const totalPlan = round2(n.months.reduce((s, ym) => s + (n.plan[ym] || 0), 0));
    const totalActual = round2(n.months.reduce((s, ym) => s + (n.actual[ym] || 0), 0));
    return '<div class="table-wrap"><table class="cf-table"><thead><tr><th>เดือน</th>' + n.months.map((ym) => cfHead(ym, n.cur)).join('') + '<th class="num">รวม</th></tr></thead><tbody>' +
      '<tr><td class="nowrap">แผน (Plan)</td>' + n.months.map((ym) => '<td class="num">' + (ym < n.cur ? '<span class="muted">' + cell(n.plan[ym]) + '</span>' : cell(n.plan[ym])) + '</td>').join('') + '<td class="num"><strong>' + money(totalPlan) + '</strong></td></tr>' +
      '<tr><td class="nowrap">ใช้จริง (Actual)</td>' + n.months.map((ym) => '<td class="num">' + (ym < n.cur && n.actual[ym] ? '<strong>' + money(n.actual[ym]) + '</strong>' : cell(n.actual[ym])) + '</td>').join('') + '<td class="num"><strong>' + money(totalActual) + '</strong></td></tr>' +
      '<tr><td class="nowrap">ผลต่าง (Actual − Plan)</td>' + n.months.map((ym) => '<td class="num">' + diff(ym) + '</td>').join('') + '<td class="num"></td></tr>' +
      '</tbody></table></div>' +
      '<p class="muted small-note">ใช้จริงของเดือนที่ผ่านมา ' + money(n.pastActual) + ' + แผนของเดือนนี้เป็นต้นไป ' + money(n.futurePlan) + ' = ' + money(n.forecast) + ' จากงบ ' + money(n.total) + ' บาท' +
      (n.gap > 0.005 ? ' · <strong>ยังไม่ได้วางแผน ' + money(n.gap) + ' บาท</strong>' : n.gap < -0.005 ? ' · <strong>เกินวงเงิน ' + money(-n.gap) + ' บาท</strong>' : ' · วางแผนครบวงเงินแล้ว') +
      (b.cashflowAt ? ' · ปรับปรุงล่าสุด ' + fmtDate(b.cashflowAt) + ' โดย ' + esc(userName(b.cashflowBy)) : '') + '</p>';
  }

  const TH_MONTH_FULL = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
  /** สัดส่วน % (ทศนิยม 2 ตำแหน่ง) */
  const pct = (part, whole) => (whole > 0 ? Math.round((part / whole) * 10000) / 100 : 0).toFixed(2) + '%';

  /** หน้าวาง / ปรับ Plan Cashflow: การ์ดตัวเลข · สัดส่วนการจัดสรรงบ · ตารางรายเดือน (เดือน / แผน / ใช้จริง / สถานะ — ดู docs/STYLE.md → Plan Cashflow) */
  function viewCashflow(id) {
    const b = budgetById(id);
    if (!b) return notFound();
    if (b.type !== 'CAPEX') return '<div class="alert error">Plan Cashflow ใช้กับงบ CAPEX</div>';
    if (!canPlanCashflow(b)) return '<div class="alert error">วาง Plan Cashflow ได้ตั้งแต่ผู้คุมงบลงงบให้ Business (ยังไม่เปิดใช้งบก็ได้) โดย Business เจ้าของงบหรือผู้คุมงบ</div>';
    const n = cfNumbers(b);
    const used = round2(n.pastActual + n.futurePlan);
    const planned = n.months.filter((ym) => (ym < n.cur ? n.plan[ym] : n.plan[ym] > 0)).length;
    const STATUS = { plan: ['มีแผนแล้ว', 'badge plan'], none: ['ยังไม่วางแผน', 'badge'], past: ['ผ่านแล้ว', 'badge closed'] };
    const statusBadge = (k) => '<span class="' + STATUS[k][1] + '" data-status>' + STATUS[k][0] + '</span>';
    const monthRow = (ym) => {
      const past = ym < n.cur, planV = n.plan[ym] || 0, act = n.actual[ym] || 0;
      const half = (Number(ym.slice(5)) <= 6 ? 'ครึ่งปีแรก' : 'ครึ่งปีหลัง') + (ym === n.cur ? ' · เดือนนี้' : '');
      return '<tr class="cf-row' + (past ? ' is-past' : '') + (planV ? ' has-plan' : '') + '" data-month="' + ym + '" data-plan="' + planV + '">' +
        '<td><strong class="cf-month-name">' + esc(monthLabel(ym)) + '</strong><div class="muted small-note">' + half + '</div></td>' +
        '<td class="num">' +
          (past ? '<div class="cf-plan-ro" id="cf-' + ym + '">' + (planV ? money(planV) : '<span class="muted">ไม่มีแผน</span>') + '</div>'
            : '<input id="cf-' + ym + '" name="cf" aria-label="แผน ' + esc(monthLabel(ym)) + ' (บาท)" data-ym="' + ym + '" type="number" min="0" step="0.01" placeholder="ยังไม่ระบุ" value="' + (planV || '') + '">') + '</td>' +
        '<td class="num">' + (act ? money(act) : '<span class="muted">—</span>') + '</td>' +
        '<td>' + statusBadge(past ? 'past' : planV ? 'plan' : 'none') + '</td></tr>';
    };
    const totalPlanAll = round2(n.months.reduce((sum, ym) => sum + (n.plan[ym] || 0), 0));
    const totalActualAll = round2(n.months.reduce((sum, ym) => sum + (n.actual[ym] || 0), 0));
    const planTable = '<div class="cf-table-wrap"><table class="rr-data-table cf-plan-table"><thead><tr><th>เดือน / ปี</th><th class="num">แผนรายเดือน (บาท)</th><th class="num">ใช้จริง / Actual (บาท)</th><th>สถานะการวางแผน</th></tr></thead><tbody>' +
      n.months.map(monthRow).join('') + '</tbody>' +
      '<tfoot><tr class="cf-total"><td><strong>รวมแผนที่ระบุ</strong><div class="muted small-note">ยังไม่รวมเดือนที่เว้นว่าง</div></td>' +
      '<td class="num"><strong class="cf-share-used" data-plan-total>' + money(totalPlanAll) + '</strong></td>' +
      '<td class="num">' + (totalActualAll ? '<strong>' + money(totalActualAll) + '</strong>' : '<span class="muted">—</span>') + '</td>' +
      '<td><strong class="small-note cf-share-used"><span data-filled>' + planned + '</span> จาก ' + n.months.length + ' เดือน</strong></td></tr></tfoot></table></div>';
    const tile = (cls, label, value, sub, attr) => '<div class="stat-tile' + cls + '"><div class="stat-head"><span class="stat-label">' + label + '</span><span class="stat-unit">บาท</span></div>' +
      '<div class="stat-value"' + (attr || '') + '>' + value + '</div><div class="stat-sub">' + sub + '</div></div>';
    return '<div class="page-head"><div><h1>แผน Cashflow ' + esc(b.code) + '</h1><div class="page-sub">โครงการ: ' + esc(b.name) + '</div></div>' +
      '<div class="stat-tile cf-year"><span class="stat-label">ปีแผน Cashflow</span><span class="stat-value">' + (Number(b.fiscalYear) + 543) + '</span></div></div>' +
      '<div id="formError"></div>' +
      '<form id="cashflowForm" data-id="' + b.id + '" data-total="' + n.total + '" data-past="' + n.pastActual + '">' +
      '<div class="stat-tiles">' +
        tile('', 'วงเงินงบ', money(n.total), 'วงเงินทั้งหมดสำหรับวางแผน') +
        tile('', 'ใช้จริงของเดือนที่ผ่านมา', money(n.pastActual), 'ยอดตัดงบจริงสะสม') +
        tile('', 'แผนของเดือนนี้เป็นต้นไป', money(n.futurePlan), 'ยอดแผนที่กรอกแล้ว', ' data-future') +
        tile(' is-brand', 'ยังไม่ได้วางแผน', money(n.gap), '<span data-left-sub>' + (n.gap < 0 ? 'เกินวงเงิน — ลดแผนลง' : 'วงเงินที่ยังจัดสรรได้') + '</span>', ' data-left') +
      '</div>' +
      '<section class="card cf-share"><div class="cf-share-head"><strong>สัดส่วนการจัดสรรงบ</strong><span class="small-note"><strong class="cf-share-used">ใช้จริง + วางแผนแล้ว <span data-share-used>' + pct(used, n.total) + '</span></strong> <span class="muted">| ยังไม่ได้วางแผน <span data-share-left>' + pct(Math.max(0, n.gap), n.total) + '</span></span></span></div>' +
        '<div class="bar"><span class="plan" data-bar style="width:' + Math.min(100, n.total > 0 ? (used / n.total) * 100 : 0) + '%"></span></div>' +
        '<p class="muted small-note">ยังไม่ได้วางแผน = วงเงินงบ − ใช้จริงของเดือนที่ผ่านมา − แผนของเดือนนี้เป็นต้นไป</p></section>' +
      '<section class="card cf-plan"><div class="cf-plan-head"><div><h2>กรอกแผนรายเดือน</h2><p class="muted small-note">ระบุยอดแผนเป็นบาท · เว้นว่างได้หากยังไม่ได้วางแผน</p></div>' +
        '<div class="actions"><button type="button" class="btn" data-spread title="แบ่งยอดที่ยังไม่ได้วางแผนเท่าๆ กันในเดือนที่เหลือของปีงบ (เดือนที่ผ่านมาแล้วไม่ถูกแตะ)">กระจายยอดที่เหลือเท่า ๆ กัน</button><button type="button" class="btn" data-clear>ล้างแผน</button></div></div>' +
        '<div class="cf-note"><strong>หมายเหตุ</strong> เดือนที่ผ่านมาแก้ไขแผนไม่ได้ · ยอดใช้จริง (Actual) แสดงยอดตัดงบจริงของเดือนนั้น</div>' +
        planTable +
        '<div class="cf-foot"><span class="muted small-note">— ยังไม่มียอดใช้จริงในเดือนนั้น</span><strong class="small-note cf-share-used">กรอกแผนแล้ว <span data-filled>' + planned + '</span> จาก ' + n.months.length + ' เดือน</strong></div></section>' +
      '<div class="card form-bar"><p class="muted bar-hint">ตรวจสอบยอดแผนและวงเงินคงเหลือก่อนบันทึก</p><div class="actions"><a class="btn" data-back href="#/budget/' + b.id + '">ยกเลิก</a><button class="btn primary" type="submit">บันทึก Plan Cashflow</button></div></div></form>';
  }

  function bindCashflow() {
    const form = document.getElementById('cashflowForm');
    if (!form) return;
    const b = budgetById(form.dataset.id);
    const total = Number(form.dataset.total), past = Number(form.dataset.past);
    const inputs = () => Array.from(form.querySelectorAll('[name="cf"]'));
    const futureSum = () => round2(inputs().reduce((s, i) => s + Number(i.value || 0), 0));
    const gap = () => round2(total - past - futureSum());
    const over = () => (gap() < -0.005 ? ['ใช้จริง + แผน เกินวงเงินงบ ' + money(-gap()) + ' บาท'] : []);
    const recalc = () => {
      const left = gap(), usedNow = round2(past + futureSum());
      form.querySelector('[data-future]').textContent = money(futureSum());
      form.querySelector('[data-left]').textContent = money(left);
      form.querySelector('[data-left-sub]').textContent = left < -0.005 ? 'เกินวงเงิน — ลดแผนลง' : 'วงเงินที่ยังจัดสรรได้';
      form.querySelector('[data-share-used]').textContent = pct(usedNow, total);
      form.querySelector('[data-share-left]').textContent = pct(Math.max(0, left), total);
      form.querySelector('[data-bar]').style.width = Math.min(100, total > 0 ? (usedNow / total) * 100 : 0) + '%';
      let filled = form.querySelectorAll('.cf-row.is-past.has-plan').length;
      let planAll = Array.from(form.querySelectorAll('.cf-row.is-past')).reduce((sum, r) => sum + Number(r.dataset.plan || 0), 0);
      inputs().forEach((i) => {
        const has = Number(i.value || 0) > 0;
        if (has) filled++;
        planAll += Number(i.value || 0);
        const row = i.closest('.cf-row');
        row.classList.toggle('has-plan', has);
        const st = row.querySelector('[data-status]');
        st.className = has ? 'badge plan' : 'badge';
        st.textContent = has ? 'มีแผนแล้ว' : 'ยังไม่วางแผน';
      });
      form.querySelector('[data-plan-total]').textContent = money(round2(planAll));
      form.querySelectorAll('[data-filled]').forEach((el) => { el.textContent = filled; });
    };
    form.addEventListener('input', recalc);
    form.addEventListener('click', (e) => {
      if (e.target.matches('[data-clear]')) { inputs().forEach((i) => { i.value = ''; }); recalc(); }
      if (e.target.matches('[data-spread]')) {
        const left = gap();
        if (left <= 0) return;
        const fy = new Set(fyMonths(b));
        const inFy = inputs().filter((i) => fy.has(i.dataset.ym));
        const use = inFy.length ? inFy : inputs();
        if (!use.length) return;
        const per = Math.floor((left / use.length) * 100) / 100;
        use.forEach((inp, i) => { const add = i === use.length - 1 ? round2(left - per * (use.length - 1)) : per; inp.value = round2(Number(inp.value || 0) + add) || ''; });
        recalc();
      }
    });
    guard(form, [{ btn: 'button[type="submit"]', missing: () => over() }]);
    recalc();
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const bad = over();
      if (bad.length) { showErrors(bad); return; }
      // เดือนที่ผ่านมาแล้วคงแผนเดิมไว้ (ไม่ลบ ไม่แก้) · เดือนนี้เป็นต้นไปใช้ค่าที่กรอก
      const cur = curYm();
      const old = cfPlanMap(b);
      const plan = {};
      Object.keys(old).forEach((ym) => { if (ym < cur) plan[ym] = old[ym]; });
      inputs().forEach((i) => { const v = round2(i.value); if (v > 0) plan[i.dataset.ym] = v; });
      const first = !hasCashflow(b);
      b.cashflow = plan;
      b.cashflowAt = new Date().toISOString();
      b.cashflowBy = me().id;
      const left = round2(total - past - futureSum());
      addHistory(b, first ? 'วาง Plan Cashflow' : 'ปรับ Plan Cashflow', 'แผนเดือน ' + monthLabel(cur) + ' เป็นต้นไป ' + money(futureSum()) + ' + ใช้จริงที่ผ่านมา ' + money(past) + ' จากงบ ' + money(total) + ' บาท' + (left > 0.005 ? ' · ยังไม่ได้วางแผน ' + money(left) : ''), 'งบ ' + b.code);
      save();
      setFlash(left > 0.005 ? 'warn' : 'success', 'บันทึก Plan Cashflow ของ ' + b.code + ' แล้ว' + (left > 0.005 ? ' — ยังไม่ได้วางแผนอีก ' + money(left) + ' บาท (วางให้ครบวงเงิน)' : ' — วางแผนครบวงเงินแล้ว'));
      go('#/budget/' + b.id);
    });
  }

  // ---------------------------------------------------------------- ส่งออกข้อมูลการเงิน / บัญชี เป็นไฟล์ Excel (.xlsx) — เขียนไฟล์เองในเบราว์เซอร์ ไม่ใช้ไลบรารีภายนอก

  /** สร้างไฟล์ .xlsx จาก [{ name, cols: [{ h, w, num }], rows: [[...]] }] คืน Uint8Array */
  function buildXlsx(sheets) {
    const enc = new TextEncoder();
    const xmlEsc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
    const colName = (i) => { let s = ''; i += 1; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
    const cell = (ref, v, num, style) => {
      if (v === null || v === undefined || v === '') return '';
      if (num && typeof v === 'number' && isFinite(v)) return '<c r="' + ref + '" s="1"><v>' + v + '</v></c>';
      return '<c r="' + ref + '" t="inlineStr"' + (style ? ' s="' + style + '"' : '') + '><is><t xml:space="preserve">' + xmlEsc(v) + '</t></is></c>';
    };
    /** เซลล์ของแผ่นงานแบบกริด: ค่าธรรมดา หรือ { v, s: สไตล์, f: สูตร }  สไตล์: m เงิน · h หัวตารางอ่อน · H หัวตารางเข้ม · t ชื่อเรื่อง · b ตัวหนา · B ตัวหนา+เงิน */
    const STY = { m: 1, h: 2, H: 3, t: 4, b: 5, B: 6 };
    const cellG = (ref, spec) => {
      if (spec === null || spec === undefined || spec === '') return '';
      let v = spec;
      let sid = 0;
      let f = '';
      if (typeof spec === 'object') { v = spec.v; sid = STY[spec.s] || 0; f = spec.f || ''; }
      const sa = sid ? ' s="' + sid + '"' : '';
      if (typeof v === 'number' && isFinite(v)) return '<c r="' + ref + '"' + sa + '>' + (f ? '<f>' + xmlEsc(f) + '</f>' : '') + '<v>' + v + '</v></c>';
      if (v === null || v === undefined || v === '') return '';
      return '<c r="' + ref + '" t="inlineStr"' + sa + '><is><t xml:space="preserve">' + xmlEsc(v) + '</t></is></c>';
    };
    const gridXml = (sh) => {
      const fr = sh.freeze;
      const pane = fr ? '<pane' + (fr.x ? ' xSplit="' + fr.x + '"' : '') + ' ySplit="' + fr.y + '" topLeftCell="' + colName(fr.x || 0) + (fr.y + 1) + '" activePane="' + (fr.x ? 'bottomRight' : 'bottomLeft') + '" state="frozen"/>' : '';
      return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0">' + pane + '</sheetView></sheetViews>' +
        '<cols>' + (sh.widths || []).map((w, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>').join('') + '</cols>' +
        '<sheetData>' + sh.grid.map((row, ri) => {
          const cells = row.map((spec, ci) => cellG(colName(ci) + (ri + 1), spec)).join('');
          return cells ? '<row r="' + (ri + 1) + '">' + cells + '</row>' : '';
        }).join('') + '</sheetData>' + (sh.filter ? '<autoFilter ref="' + sh.filter + '"/>' : '') + '</worksheet>';
    };
    const filterOf = (sh) => (sh.grid ? sh.filter || '' : (sh.rows.length ? 'A1:' + colName(sh.cols.length - 1) + (sh.rows.length + 1) : ''));
    const absRef = (r) => r.replace(/([A-Z]+)(\d+)/g, (m, c, n) => '$' + c + '$' + n);
    const sheetXml = (sh) => {
      if (sh.grid) return gridXml(sh);
      const last = colName(Math.max(sh.cols.length - 1, 0)) + (sh.rows.length + 1);
      return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
        '<cols>' + sh.cols.map((c, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + (c.w || 14) + '" customWidth="1"/>').join('') + '</cols>' +
        '<sheetData><row r="1">' + sh.cols.map((c, i) => cell(colName(i) + '1', c.h, false, 2)).join('') + '</row>' +
        sh.rows.map((r, ri) => '<row r="' + (ri + 2) + '">' + r.map((v, ci) => cell(colName(ci) + (ri + 2), v, sh.cols[ci] && sh.cols[ci].num)).join('') + '</row>').join('') +
        '</sheetData>' + (sh.rows.length ? '<autoFilter ref="A1:' + last + '"/>' : '') + '</worksheet>';
    };
    const files = [
      ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        sheets.map((s, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') + '</Types>'],
      ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
      ['xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
        sheets.map((s, i) => '<sheet name="' + xmlEsc(s.name.slice(0, 31)) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') + '</sheets>' +
        (sheets.some((s) => filterOf(s)) ? '<definedNames>' + sheets.map((s, i) => filterOf(s) ? '<definedName name="_xlnm._FilterDatabase" localSheetId="' + i + '" hidden="1">\'' + xmlEsc(s.name.slice(0, 31)) + '\'!' + absRef(filterOf(s)) + '</definedName>' : '').join('') + '</definedNames>' : '') +
        '</workbook>'],
      ['xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        sheets.map((s, i) => '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('') +
        '<Relationship Id="rId' + (sheets.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'],
      ['xl/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        '<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts>' +
        '<fonts count="4"><font><sz val="11"/><name val="Tahoma"/></font><font><b/><sz val="11"/><name val="Tahoma"/></font>' +
        '<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Tahoma"/></font><font><b/><sz val="14"/><name val="Tahoma"/></font></fonts>' +
        '<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8EEF7"/><bgColor indexed="64"/></patternFill></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FF1F4E78"/><bgColor indexed="64"/></patternFill></fill></fills>' +
        '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
        '<cellXfs count="7"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
        '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
        '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>' +
        '<xf numFmtId="0" fontId="2" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>' +
        '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
        '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
        '<xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyNumberFormat="1"/></cellXfs>' +
        '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>']
    ].concat(sheets.map((s, i) => ['xl/worksheets/sheet' + (i + 1) + '.xml', sheetXml(s)]));
    // ZIP แบบไม่บีบอัด (stored)
    const crcTable = buildXlsx.crc || (buildXlsx.crc = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; }));
    const crc32 = (buf) => { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    const parts = [];
    const central = [];
    let offset = 0;
    const u16 = (v) => [v & 0xff, (v >>> 8) & 0xff];
    const u32 = (v) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
    const d = new Date();
    const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
    const dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    files.forEach(([name, text]) => {
      const nameB = enc.encode(name);
      const data = enc.encode(text);
      const crc = crc32(data);
      const head = [].concat(u32(0x04034b50), u16(20), u16(0x0800), u16(0), u16(dosTime), u16(dosDate), u32(crc), u32(data.length), u32(data.length), u16(nameB.length), u16(0));
      parts.push(new Uint8Array(head), nameB, data);
      central.push(new Uint8Array([].concat(u32(0x02014b50), u16(20), u16(20), u16(0x0800), u16(0), u16(dosTime), u16(dosDate), u32(crc), u32(data.length), u32(data.length),
        u16(nameB.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset))), nameB);
      offset += head.length + nameB.length + data.length;
    });
    const cdSize = central.reduce((s, p) => s + p.length, 0);
    const end = new Uint8Array([].concat(u32(0x06054b50), u16(0), u16(0), u16(files.length), u16(files.length), u32(cdSize), u32(offset), u16(0)));
    const all = parts.concat(central, [end]);
    const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
    let pos = 0;
    all.forEach((p) => { out.set(p, pos); pos += p.length; });
    return out;
  }


  // ---------------------------------------------------------------- รูปแบบไฟล์ Capex / Opex Governance Framework (ใช้ทั้ง Export และไฟล์ตัวอย่าง Import)

  /** สถานะอนุมัติของงบ ตามคอลัมน์ "สถานะอนุมัติ" ในไฟล์ */
  const govStatus = (b) => {
    const st = b.state || 'active';
    if (st === 'cancelled') return 'ยกเลิก';
    return ['active', 'closed', 'pending_open', 'open_review', 'open_returned'].includes(st) ? 'อนุมัติแล้ว' : 'รออนุมัติ';
  };
  const GOV_HEAD_CAPEX = ['Capex ID', 'ชื่อโครงการ', 'หน่วยงานที่ขอ', 'กลุ่ม Priority', 'กลุ่ม Priority การลงทุน\n(กลุ่มการลงทุน New)', 'เหตุผลสนับสนุน Priority (ย่อ)',
    'มูลค่า Capex รวม (บาท)', 'เฉลี่ยปีที่ลงทุน', 'Owner \n(หลัก 1 คน)', 'เจ้าของฝ่ายการเงิน \n(ติดตามร่วม)', 'สถานะอนุมัติ'];
  const GOV_HEAD_OPEX = ['Opex ID', 'ชื่อรายการ/โครงการ', 'หน่วยงานที่ขอ', 'กลุ่ม Priority', 'เหตุผลสนับสนุน Priority (ย่อ)', 'มูลค่ารวมที่ขออนุมัติ (บาท)',
    'ปีงบประมาณ', 'เจ้าของ Action Plan (หน่วยงาน)', 'เจ้าของฝ่ายการเงิน (ติดตามร่วม)', 'สถานะอนุมัติ'];
  const GOV_HEAD_SUMMARY = ['กลุ่มรายการ', 'ID', 'หน่วยงานที่ขอ', 'ชื่อรายการ/โครงการ', 'มูลค่า', 'ประเภทงบประมาณ'];
  const GOV_NO_GROUP = '(ไม่ระบุกลุ่ม)';

  /** ระเบียนกลางของแต่ละงบสำหรับเขียนลงไฟล์ */
  const govRec = (b) => ({
    type: b.type, code: b.code, name: b.name, dept: b.department || '', prio: b.priorityGroup || '', invest: b.investGroup || '', reason: b.priorityReason || '',
    total: budgetTotal(b), year: b.fiscalYear, owner: ownerText(b), fin: b.financeOwner || '', status: govStatus(b), group: b.listGroup || ''
  });

  /** แผ่น Capex Request / Opex Request: แถว 1 ชื่อเรื่อง · แถว 2 คำอธิบาย + ยอดรวม (SUBTOTAL) · แถว 3 หัวตาราง · แถว 4 เป็นต้นไป ข้อมูล */
  function govListSheet(kind, co, recs, subtitle) {
    const capex = kind === 'CAPEX';
    const head = capex ? GOV_HEAD_CAPEX : GOV_HEAD_OPEX;
    const n = recs.length;
    const totalCol = 6; // G (CAPEX) / F (OPEX)
    const tc = capex ? 'G' : 'F';
    const total = round2(recs.reduce((x, r) => x + r.total, 0));
    const title = [{ v: capex ? 'CAPEX REQUEST & FINANCIAL STATEMENT LINKAGE' : 'OPEX REQUEST & FINANCIAL STATEMENT LINKAGE', s: 't' }];
    const sub = [subtitle];
    const tcIdx = capex ? 6 : 5;
    while (sub.length < tcIdx) sub.push(null);
    sub.push({ v: total, f: 'SUBTOTAL(9,' + tc + '4:' + tc + (3 + n) + ')', s: 'B' });
    const grid = [title, sub, head.map((h) => ({ v: h, s: 'H' }))];
    recs.forEach((r) => grid.push(capex
      ? [r.code, r.name, r.dept, r.prio, r.invest, r.reason, { v: r.total, s: 'm' }, r.year, r.owner, r.fin, r.status]
      : [r.code, r.name, r.dept, r.prio, r.reason, { v: r.total, s: 'm' }, r.year, r.owner, r.fin, r.status]));
    return {
      name: co + (capex ? ' Capex Request' : ' Opex Request'), grid, gov: true, kind: capex ? 'capex' : 'opex', count: n,
      widths: capex ? [22, 41, 14, 27, 30, 43, 19, 15, 16, 18, 14] : [18, 39, 14, 24, 41, 19, 12, 22, 22, 14],
      freeze: { x: 3, y: 3 }, filter: 'A3:' + colName(head.length - 1) + (3 + Math.max(n, 1)), totalCol
    };
  }
  const colName = (i) => { let t = ''; let k = i + 1; while (k > 0) { const m = (k - 1) % 26; t = String.fromCharCode(65 + m) + t; k = Math.floor((k - 1) / 26); } return t; };

  /** แผ่น "สรุปโปรเจ็ค": ตารางรายโครงการจัดกลุ่มตามกลุ่มรายการ (คอลัมน์ B–G) + ตารางสรุปหน่วยงาน × CAPEX / OPEX (คอลัมน์ J–N เป็นค่าคงที่ ไม่ใช่ Pivot Table) */
  function govSummarySheet(co, recs, subtitle) {
    const grpOf = (r) => r.group || GOV_NO_GROUP;
    const sorted = recs.slice().sort((x, y) => (grpOf(x) === GOV_NO_GROUP) - (grpOf(y) === GOV_NO_GROUP) || grpOf(x).localeCompare(grpOf(y), 'th', { numeric: true }) || String(x.code).localeCompare(String(y.code), 'th', { numeric: true }));
    const years = uniq(recs.map((r) => r.year)).sort().join(', ');
    const rows = [];
    rows[0] = [null, { v: 'List โครงการ ' + co + (years ? ' ' + years : ''), s: 't' }];
    rows[1] = [null, subtitle];
    rows[3] = [null].concat(GOV_HEAD_SUMMARY.map((h) => ({ v: h, s: 'H' })));
    const row = (i) => { if (!rows[i]) rows[i] = []; return rows[i]; };
    sorted.forEach((r, k) => {
      const t = row(4 + k);
      t[1] = grpOf(r); t[2] = r.code; t[3] = r.dept; t[4] = r.name; t[5] = { v: r.total, s: 'm' }; t[6] = T_GOV(r.type);
    });
    // ตารางสรุป
    const put = (i, c, v) => { row(i)[c] = v; };
    put(3, 9, { v: 'Sum of มูลค่า', s: 'H' }); put(3, 10, { v: '', s: 'H' }); put(3, 11, { v: 'Column Labels', s: 'H' }); put(3, 12, { v: '', s: 'H' }); put(3, 13, { v: '', s: 'H' });
    ['Row Labels', 'หน่วยงานที่ขอ', 'CAPEX', 'OPEX', 'Grand Total'].forEach((h, k) => put(4, 9 + k, { v: h, s: 'H' }));
    let pr = 5;
    const sum = (list, t) => round2(list.filter((r) => !t || r.type === t).reduce((x, r) => x + r.total, 0));
    uniq(sorted.map(grpOf)).forEach((g) => {
      const inG = sorted.filter((r) => grpOf(r) === g);
      uniq(inG.map((r) => r.dept || '(ไม่ระบุ)')).sort().forEach((d, k) => {
        const inD = inG.filter((r) => (r.dept || '(ไม่ระบุ)') === d);
        if (k === 0) put(pr, 9, g);
        put(pr, 10, d); put(pr, 11, { v: sum(inD, 'CAPEX'), s: 'm' }); put(pr, 12, { v: sum(inD, 'CBS'), s: 'm' }); put(pr, 13, { v: sum(inD), s: 'm' });
        pr += 1;
      });
      put(pr, 9, { v: g + ' Total', s: 'b' }); put(pr, 11, { v: sum(inG, 'CAPEX'), s: 'B' }); put(pr, 12, { v: sum(inG, 'CBS'), s: 'B' }); put(pr, 13, { v: sum(inG), s: 'B' });
      pr += 1;
    });
    put(pr, 9, { v: 'Grand Total', s: 'b' }); put(pr, 11, { v: sum(sorted, 'CAPEX'), s: 'B' }); put(pr, 12, { v: sum(sorted, 'CBS'), s: 'B' }); put(pr, 13, { v: sum(sorted), s: 'B' });
    const grid = [];
    for (let i = 0; i < rows.length; i++) grid.push(rows[i] || []);
    return {
      name: co + ' สรุปโปรเจ็ค', grid, gov: true, kind: 'summary', count: sorted.length,
      widths: [4, 28, 18, 14, 60, 17, 16, 4, 4, 30, 16, 16, 14, 16], freeze: { x: 0, y: 4 }, filter: 'B4:G' + (4 + Math.max(sorted.length, 1))
    };
  }
  const T_GOV = (t) => (t === 'CAPEX' ? 'CAPEX' : 'OPEX');

  /** แผ่นงาน Governance จากระเบียนที่จัดตามบริษัท { บริษัท: [govRec] } : สรุปโปรเจ็ค · Capex Request · Opex Request */
  function govSheetsOf(byCo, subtitle) {
    const out = [];
    Object.keys(byCo).sort().forEach((co) => {
      const mine = byCo[co];
      out.push(govSummarySheet(co, mine, subtitle));
      const caps = mine.filter((r) => r.type === 'CAPEX');
      const ops = mine.filter((r) => r.type === 'CBS');
      if (caps.length) out.push(govListSheet('CAPEX', co, caps, 'รายการคำขอ CAPEX · ' + subtitle));
      if (ops.length) out.push(govListSheet('OPEX', co, ops, 'รายการคำขอ OPEX · ' + subtitle));
    });
    return out;
  }
  /** แผ่นงาน Governance ของงบทั้งหมด แยกตามบริษัท */
  function govSheets(budgets) {
    const byCo = {};
    budgets.slice().sort((x, y) => String(x.code).localeCompare(String(y.code), 'th', { numeric: true })).forEach((b) => { (byCo[b.company] = byCo[b.company] || []).push(govRec(b)); });
    return govSheetsOf(byCo, 'ส่งออกจากระบบขอเบิกใช้งบประมาณ ณ ' + new Date().toISOString().slice(0, 10) + ' · สถานะอนุมัติคำนวณจากสถานะงบในระบบ');
  }

  // ---------------------------------------------------------------- Import รูปแบบ Governance (ไฟล์ Capex / Opex Governance Framework)

  const normTxt = (x) => String(x == null ? '' : x).replace(/\s+/g, '').toLowerCase();
  const GOV_APPROVED = 'อนุมัติแล้ว';

  /** ไฟล์ตัวอย่างรูปแบบ Governance (ข้อมูลสมมติทั้งหมด) */
  function govTemplate() {
    const co = importCoCode();
    const y = new Date().getFullYear() + 1;
    const dept = (db.master.departments[0] || {}).code || 'ฝ่ายตัวอย่าง';
    const owner = (USERS.filter(canRequestUser)[0] || {}).name || 'ชื่อ นามสกุล';
    const pg = (db.master.priorityGroups || []).map((x) => x.name);
    const rec = (type, n, name, total, group, prio, invest) => ({ type, code: (type === 'CAPEX' ? 'CX-' : 'OX-') + y + '-' + String(n).padStart(3, '0'), name, dept, prio: prio || pg[0] || '', invest: invest || '', reason: 'ตัวอย่างเหตุผลสนับสนุน',
      total, year: y, owner, fin: 'ชื่อ นามสกุล (การเงิน)', status: GOV_APPROVED, group });
    const recs = [
      rec('CAPEX', 1, 'ตัวอย่าง: เครื่องจักรสายการผลิตใหม่', 1800000, 'กลุ่มรายการ ก', pg[0], 'กลุ่มการลงทุน ก'),
      rec('CAPEX', 2, 'ตัวอย่าง: ปรับปรุงอาคารคลังสินค้า', 500000, 'กลุ่มรายการ ข', pg[1], 'กลุ่มการลงทุน ข'),
      rec('CBS', 1, 'ตัวอย่าง: ค่าใช้จ่ายดำเนินงานประจำปี', 240000, 'กลุ่มรายการ ก', pg[3])
    ];
    const guide = [
      ['รูปแบบเดียวกับไฟล์ Capex / Opex Governance Framework และไฟล์ที่ระบบ Export (เลือก "รูปแบบไฟล์ Governance")'],
      ['ไม่ต้องเลือกบริษัทที่หน้า Import — ระบบอ่านบริษัทจาก"ตัวย่อบริษัท" (รหัสบริษัทในข้อมูลหลัก) ในชื่อแท็บชีท เช่น "' + co + ' Capex Request", "' + co + ' Opex Request", "' + co + ' สรุปโปรเจ็ค" · ไฟล์เดียวมีหลายบริษัทได้ แท็บละบริษัท · ชื่อแท็บไม่มีตัวย่อ: ใช้ได้เฉพาะผู้คุมงบที่มีสิทธิ์บริษัทเดียว (ไม่งั้นงบของแท็บนั้นนำเข้าไม่ได้) · ระบบหาแผ่นรายการจากหัวตาราง "Capex ID" / "Opex ID"'],
      ['หัวตารางอยู่แถวที่ 3 ข้อมูลเริ่มแถวที่ 4 (ระบบหาแถวหัวตารางจาก "Capex ID" / "Opex ID" ให้เอง) · แถวที่ไม่มี ID (เช่น แถวรวม) จะถูกข้าม'],
      ['นำเข้าเฉพาะแถวที่ "สถานะอนุมัติ" = "' + GOV_APPROVED + '" · แถวอื่นถูกข้าม และแจ้งในหน้าตรวจข้อมูล'],
      ['แผ่น "สรุปโปรเจ็ค" (ถ้ามี) ใช้อ่าน "กลุ่มรายการ" ของแต่ละ ID · ตาราง Pivot ด้านขวาไม่ถูกนำเข้า'],
      ['มูลค่า = วงเงินรวมต่อโครงการ · ถ้าไม่มี Item ในแท็บ Items — CAPEX / OPEX นำเข้าเป็น "งบรวมทั้งโครงการ" (Business ลง Item ภายหลัง)'],
      ['แท็บ "' + co + ' Items" (ไม่บังคับ): 1 แถว = 1 Item ของงบ — คอลัมน์ ID งบ (Capex ID / Opex ID ตรงกับแท็บรายการงบ) · Item NO. · ชื่อ Item · วงเงิน (รวม VAT) · ระบบจับคู่ด้วย ID + บริษัทจากตัวย่อในชื่อแท็บ'],
      ['OPEX: Item NO. เป็นลำดับชั้นได้ (1, 1.1, 1.1.1) · Item หลัก (1, 2) ต้องมีวงเงิน · Item ย่อยมีวงเงินของตัวเองได้ (รวมกันต้องไม่เกิน Item แม่) · ผลรวมของ Item หลักต้องเท่ากับยอดงบ · CAPEX: Item ระดับเดียว ผลรวมทุก Item ต้องเท่ากับยอดงบ'],
      ['งบที่ Item ไม่ครบหรือผลรวมไม่ตรง จะนำเข้าไม่ได้ (แจ้งในหน้าตรวจข้อมูล) · Item ที่จับคู่กับงบไม่ได้ = ข้อผิดพลาดของไฟล์ ต้องแก้ก่อนนำเข้า'],
      ['Owner / ชื่อเจ้าของ: ถ้าตรงกับชื่อผู้ใช้ในระบบจะผูกให้อัตโนมัติ ถ้าไม่ตรงจะเก็บเป็นชื่อตามไฟล์ แล้วผู้คุมงบเลือกผู้ใช้ที่หน้าแก้ไขงบ'],
      ['หลัง Import งบอยู่สถานะ "ยังไม่เปิดใช้งบ" — Business ขอดำเนินการใช้งบ (CAPEX: ผู้คุมงบยืนยัน · OPEX: เปิดใช้ทันที) · งบที่นำเข้าเป็นงบรวมต้องให้ Business ลง Item ก่อน']
    ];
    const itemRowsT = [
      [recs[0].code, '1', 'ตัวอย่าง: ตัวเครื่องจักร', 1500000], [recs[0].code, '2', 'ตัวอย่าง: ติดตั้งและทดสอบ', 300000],
      [recs[2].code, '1', 'ตัวอย่าง: ค่าบริการ', 150000], [recs[2].code, '1.1', 'ตัวอย่าง: ค่าบริการรายเดือน', 100000], [recs[2].code, '1.1.1', 'ตัวอย่าง: ค่าบริการ Site A', 60000],
      [recs[2].code, '2', 'ตัวอย่าง: ค่าสาธารณูปโภค', 90000]
    ];
    const itemsSheet = { name: co + ' Items', cols: [{ h: 'Capex / Opex ID', w: 18 }, { h: 'Item NO.', w: 10 }, { h: 'ชื่อ Item / รายละเอียด', w: 40 }, { h: 'วงเงิน (รวม VAT)', w: 18, num: true }], rows: itemRowsT };
    return buildXlsx(govSheetsOf({ [co]: recs }, 'ไฟล์ตัวอย่าง (ข้อมูลสมมติ)').concat([itemsSheet, { name: 'คำอธิบาย', cols: [{ h: 'วิธีกรอก', w: 130 }], rows: guide }]));
  }

  /**
   * อ่านไฟล์รูปแบบ Governance → { budgets, skipped, notes } · คืน null ถ้าไฟล์นี้ไม่ใช่รูปแบบ Governance
   * sheets = [{ name, rows }]
   */
  function govImport(sheets) {
    const headOf = (sh, test) => {
      for (let i = 0; i < Math.min(sh.rows.length, 12); i++) {
        const h = (sh.rows[i] || []).map(normTxt);
        const r = test(h);
        if (r) return { i, h, r };
      }
      return null;
    };
    const lists = [];
    const summaries = [];
    const itemSheets = [];
    // แท็บ Items (รายการ Item ของงบ): มีคอลัมน์ ID งบ (Capex ID / Opex ID / ID) + Item NO. — ตรวจก่อนแท็บรายการงบ เพราะหัวตารางมี "Capex ID" เหมือนกัน
    const isItemNo = (x) => /^(itemno|itemnumber|itemcode|รหัสitem|เลขที่item)/.test(x);
    sheets.forEach((sh) => {
      const it = headOf(sh, (h) => (h.some(isItemNo) && h.some((x) => x === 'capexid' || x === 'opexid' || x === 'id' || x === 'idงบ' || x === 'capex/opexid' || x === 'capexopexid' || x === 'รหัสโครงการ') ? 'ITEMS' : ''));
      if (it) { itemSheets.push({ sh, i: it.i, h: it.h }); return; }
      const l = headOf(sh, (h) => (h.includes('capexid') ? 'CAPEX' : h.includes('opexid') ? 'CBS' : ''));
      if (l) { lists.push({ sh, i: l.i, h: l.h, type: l.r }); return; }
      const sm = headOf(sh, (h) => h.includes('กลุ่มรายการ') && h.includes('id'));
      if (sm) summaries.push({ sh, i: sm.i, h: sm.h });
    });
    if (!lists.length) return null;
    const groupOf = {};
    // กลุ่มรายการแยกตามบริษัทของแท็บ (ตัวย่อในชื่อแท็บ เช่น "PBI สรุปโปรเจ็ค") — ID ซ้ำข้ามบริษัทไม่ปนกัน
    summaries.forEach(({ sh, i, h }) => {
      const gi = h.indexOf('กลุ่มรายการ');
      const ii = h.indexOf('id');
      const co = sheetCompany(sh.name).code;
      sh.rows.slice(i + 1).forEach((r) => {
        const id = String(r[ii] == null ? '' : r[ii]).trim();
        const g = String(r[gi] == null ? '' : r[gi]).trim();
        if (id && g && g !== GOV_NO_GROUP && !((co + '|' + id) in groupOf)) groupOf[co + '|' + id] = g;
      });
    });
    const owners = USERS.filter(canRequestUser);
    const findOwner = (v) => (normTxt(v) ? owners.find((x) => [x.id, x.name, x.email].filter(Boolean).map(normTxt).includes(normTxt(v))) : null);
    const num = (v) => (typeof v === 'number' ? v : Number(String(v).replace(/[,\s฿]/g, '')));
    const asYear = (v) => {
      const m = String(v == null ? '' : v).match(/(\d{4})/);
      if (!m) return 0;
      const y = Number(m[1]);
      return y >= 2400 ? y - 543 : y;
    };
    const budgets = [];
    const skipped = [];
    const notes = [];
    const seen = new Set();
    const newDepts = new Set();
    const sheetMap = [];
    lists.forEach(({ sh, i, h, type }) => {
      const col = (test) => h.findIndex((x) => x && test(x));
      const ix = {
        id: col((x) => x === 'capexid' || x === 'opexid'), name: col((x) => x.startsWith('ชื่อโครงการ') || x.startsWith('ชื่อรายการ')),
        dept: col((x) => x.startsWith('หน่วยงานที่ขอ')), prio: col((x) => x === 'กลุ่มpriority'), invest: col((x) => x.startsWith('กลุ่มpriorityการลงทุน')),
        reason: col((x) => x.startsWith('เหตุผลสนับสนุน')), amount: col((x) => x.startsWith('มูลค่า')), year: col((x) => x.startsWith('เฉลี่ยปี') || x === 'ปีงบประมาณ'),
        owner: col((x) => x.startsWith('owner') || x.startsWith('เจ้าของactionplan')), fin: col((x) => x.startsWith('เจ้าของฝ่ายการเงิน')), status: col((x) => x.startsWith('สถานะอนุมัติ'))
      };
      // บริษัทมาจากตัวย่อในชื่อแท็บ ("PBI Capex Request") — ไม่ต้องเลือกบริษัทที่หน้า Import
      const sc = sheetCompany(sh.name);
      const company = sc.code;
      sheetMap.push({ sheet: sh.name, company, assumed: !!sc.assumed, error: sc.error || '' });
      const get = (r, k) => (ix[k] >= 0 && r[ix[k]] !== undefined && r[ix[k]] !== null ? String(r[ix[k]]).trim() : '');
      sh.rows.slice(i + 1).forEach((r, k) => {
        const line = i + k + 2;
        const code = get(r, 'id');
        const name = get(r, 'name');
        if (!code && !name) return;
        const errors = [];
        const warnings = [];
        if (!code) errors.push('แถว ' + line + ' ไม่มี ID');
        if (ix.status >= 0 && normTxt(get(r, 'status')) !== normTxt(GOV_APPROVED)) {
          skipped.push({ sheet: sh.name, line, code, status: get(r, 'status') });
          return;
        }
        if (sc.error) errors.push(sc.error);
        if (!name) errors.push('ไม่ได้ระบุชื่อโครงการ');
        const amount = round2(num(get(r, 'amount')));
        if (!(amount > 0)) errors.push('มูลค่าต้องมากกว่า 0 (ถ้าเป็นสูตร ให้เปิดไฟล์ใน Excel แล้วบันทึกอีกครั้ง เพื่อให้มีค่าที่คำนวณแล้ว)');
        if (code) {
          seen.add(code);
          if (codeTaken(code)) errors.push('ID "' + code + '" มีอยู่แล้วในระบบ');
        }
        const dept = get(r, 'dept');
        if (!dept) warnings.push('ไม่ได้ระบุหน่วยงานที่ขอ');
        else if (!findDept(dept)) newDepts.add(dept);
        const ownerRaw = get(r, 'owner');
        const owner = findOwner(ownerRaw);
        if (sc.ok) { const re = ownerRightsError(owner, dept ? (findDept(dept) || {}).code || dept : '', company); if (re) errors.push(re); }
        if (!ownerRaw) warnings.push('ไม่ได้ระบุ Owner');
        else if (!owner) warnings.push('ยังไม่พบผู้ใช้ชื่อ "' + ownerRaw + '" ในระบบ — เก็บเป็นชื่อตามไฟล์ (ผู้คุมงบผูกกับผู้ใช้ได้ที่หน้าแก้ไขงบ)');
        const fy = asYear(get(r, 'year'));
        if (!fy) warnings.push('ไม่พบปีงบประมาณ — ใช้ปี ' + (new Date().getFullYear() + 1));
        const item = Object.assign({ id: '', code: code || '-', name: 'งบรวมทั้งโครงการ', amount, vat: 0, qty: '', unit: '', glCode: '', glName: '' },
          {});
        const data = {
          type, code, name, company, fiscalYear: fy || new Date().getFullYear() + 1, department: (findDept(dept) || {}).code || dept,
          ownerId: owner ? owner.id : '', ownerName: owner ? '' : ownerRaw, structure: 'project', note: '', items: [item],
          listGroup: groupOf[company + '|' + code] || '', priorityGroup: get(r, 'prio'), investGroup: type === 'CAPEX' ? get(r, 'invest') : '',
          priorityReason: get(r, 'reason'), financeOwner: get(r, 'fin'), meeting: { date: '', no: '', note: '', by: '' }
        };
        budgets.push({ data, errors, warnings, lines: 1, sheet: sh.name, line });
      });
    });
    // ---- แท็บ Items: จับคู่กับงบด้วย ID งบ + บริษัท (จากชื่อแท็บ) → งบแยก Item (OPEX หลายชั้น 1.1 / 1.1.1 มีวงเงินของ Item ย่อยได้ · CAPEX ระดับเดียว)
    const fileErrors = [];
    const skippedKeys = new Set(skipped.map((x) => (sheetCompany(x.sheet).code || '') + '|' + x.code));
    const itemRows = {};
    itemSheets.forEach(({ sh, i, h }) => {
      const col = (test) => h.findIndex((x) => x && test(x));
      const ix = {
        id: col((x) => x === 'capexid' || x === 'opexid' || x === 'id' || x === 'idงบ' || x === 'capex/opexid' || x === 'capexopexid' || x === 'รหัสโครงการ'),
        no: col(isItemNo),
        name: col((x) => x.startsWith('ชื่อitem') || x.startsWith('รายการitem') || x === 'รายการ' || x.startsWith('รายละเอียด') || x === 'ชื่อรายการ'),
        amount: col((x) => x.startsWith('วงเงิน') || x.startsWith('มูลค่า') || x.startsWith('จำนวนเงิน') || x.startsWith('amount'))
      };
      const miss = [ix.id < 0 && 'ID งบ', ix.no < 0 && 'Item NO.', ix.name < 0 && 'ชื่อ Item / รายละเอียด', ix.amount < 0 && 'วงเงิน'].filter(Boolean);
      if (miss.length) { fileErrors.push('แท็บ "' + sh.name + '": ไม่พบคอลัมน์ ' + miss.join(', ')); return; }
      const sc = sheetCompany(sh.name);
      sheetMap.push({ sheet: sh.name, company: sc.code, assumed: !!sc.assumed, error: sc.error || '', items: true });
      if (sc.error) { fileErrors.push('แท็บ "' + sh.name + '": ' + sc.error); return; }
      sh.rows.slice(i + 1).forEach((r, k) => {
        const g = (c) => (c >= 0 && r[c] !== undefined && r[c] !== null ? String(r[c]).trim() : '');
        const id = g(ix.id), no = g(ix.no), name = g(ix.name);
        if (!id && !no && !name) return;
        (itemRows[sc.code + '|' + id] = itemRows[sc.code + '|' + id] || []).push({ line: i + k + 2, sheet: sh.name, no, name, amountRaw: g(ix.amount), amount: round2(num(g(ix.amount))) });
      });
    });
    const used = new Set();
    budgets.forEach((x) => {
      const key = x.data.company + '|' + x.data.code;
      const rows = itemRows[key];
      if (!rows) return;
      used.add(key);
      const total = round2(x.data.items[0].amount);
      const items = rows.map((r) => ({ id: '', code: r.no, name: r.name, amount: r.amountRaw === '' ? 0 : r.amount, vat: 0, qty: '', unit: '', glCode: '', glName: '', line: r.line }));
      const here = (r) => 'แท็บ "' + r.sheet + '" แถว ' + r.line;
      rows.forEach((r) => {
        if (!r.no) x.errors.push(here(r) + ': ไม่ได้ระบุ Item NO.');
        if (!r.name) x.errors.push(here(r) + ': ไม่ได้ระบุชื่อ Item');
        if (r.amountRaw !== '' && !isFinite(num(r.amountRaw))) x.errors.push(here(r) + ': วงเงินไม่ใช่ตัวเลข');
      });
      const nos = rows.map((r) => r.no).filter(Boolean);
      const dup = uniq(nos.filter((c, n) => nos.indexOf(c) !== n));
      if (dup.length) x.errors.push('Item NO. ซ้ำในงบ ' + x.data.code + ': ' + dup.join(', '));
      const isCbs = x.data.type === 'CBS';
      const mains = items.filter((it) => !String(it.code).includes('.'));
      if (isCbs) {
        // OPEX: Item หลัก (1, 2, 3) ต้องมีวงเงิน · Item ย่อย (1.1, 1.1.1) กำหนดวงเงินหรือไม่ก็ได้ แต่ต้องมี Item หลักของมัน
        mains.forEach((it) => { if (!(it.amount > 0)) x.errors.push('Item หลัก ' + it.code + ': วงเงินต้องมากกว่า 0'); });
        items.filter((it) => String(it.code).includes('.')).forEach((it) => {
          const root = String(it.code).split('.')[0];
          if (!items.some((m) => m.code === root)) x.errors.push('Item ' + it.code + ': ไม่พบ Item หลัก ' + root + ' ของมัน');
          else if (!(it.amount >= 0)) x.errors.push('Item ' + it.code + ': วงเงินต้องไม่ติดลบ');
        });
        treeErrors({ type: 'CBS', items }).forEach((m) => x.errors.push(m));
      } else {
        // CAPEX: Item ระดับเดียว (ไม่มี Item ย่อยซ้อน) ทุก Item ต้องมีวงเงิน
        items.forEach((it) => { if (!(it.amount > 0)) x.errors.push('Item ' + it.code + ': วงเงินต้องมากกว่า 0'); });
        items.forEach((it) => { if (items.some((o) => o !== it && String(o.code).startsWith(it.code + '.'))) x.errors.push('Item ' + it.code + ': CAPEX ไม่รองรับ Item ย่อยซ้อนใน Item (ใช้ Item NO. ระดับเดียว)'); });
      }
      const sum = round2((isCbs ? mains : items).reduce((t, it) => t + (it.amount || 0), 0));
      if (Math.abs(sum - total) > 0.005) x.errors.push('ผลรวม Item ' + (isCbs ? 'หลัก ' : '') + money(sum) + ' ไม่เท่ากับยอดงบ ' + money(total) + ' บาท (ผลต่าง ' + money(round2(sum - total)) + ')');
      x.data.items = items;
      x.data.structure = 'items';
      x.lines = rows.length;
      x.errors = uniq(x.errors);
      x.warnings.push('Item จากแท็บ Items ' + rows.length + ' รายการ — นำเข้าเป็นงบแยก Item');
    });
    Object.keys(itemRows).forEach((key) => {
      if (used.has(key) || skippedKeys.has(key)) return;
      const [co, id] = key.split('|');
      fileErrors.push('แท็บ Items: ID "' + id + '" (บริษัท ' + co + ') ' + itemRows[key].length + ' รายการ ไม่มีงบที่จับคู่ได้ (ตรวจ ID / ตัวย่อบริษัทในชื่อแท็บ — งบนั้นต้องสถานะ "' + GOV_APPROVED + '" ในแท็บ Capex / Opex Request)');
    });
    // ID ซ้ำในไฟล์: ทุกแถวที่ซ้ำผิดหมด (ไม่เลือกแถวใดแถวหนึ่งให้เอง) — แก้ไฟล์ให้เหลือแถวเดียวแล้วเลือกไฟล์ใหม่
    const byCode = {};
    budgets.forEach((x) => { if (x.data.code) (byCode[x.data.code] = byCode[x.data.code] || []).push(x); });
    Object.values(byCode).filter((l) => l.length > 1).forEach((l) => {
      const where = l.map((x) => 'แผ่น "' + x.sheet + '" แถว ' + x.line).join(', ');
      l.forEach((x) => x.errors.push('ID "' + x.data.code + '" ซ้ำในไฟล์ ' + l.length + ' แถว (' + where + ') — แก้ไฟล์ให้เหลือแถวเดียว'));
    });
    if (newDepts.size) notes.push('หน่วยงานที่ยังไม่มีในข้อมูลหลัก (จะเพิ่มให้อัตโนมัติ): ' + Array.from(newDepts).join(', '));
    if (itemSheets.length) notes.push('แท็บ Items: จับคู่กับงบด้วย ID งบ + บริษัทจากชื่อแท็บ — งบที่มี Item นำเข้าเป็นงบแยก Item · งบที่ไม่มี Item ในแท็บนี้นำเข้าเป็นงบรวมทั้งโครงการ');
    return { kind: 'gov', budgets, skipped, notes, sheets: lists.length, sheetMap, fileErrors };
  }

  const EXPORT_SHEETS = [
    ['gov', 'รูปแบบไฟล์ Governance', 'เหมือนไฟล์ Capex / Opex Governance Framework: แยกตามบริษัท ได้ แผ่น "สรุปโปรเจ็ค", "Capex Request", "Opex Request" — นำกลับเข้าระบบด้วย Import ได้'],
    ['budgets', 'งบประมาณ', 'สรุปรายงบ: งบอนุมัติ ตัดงบแล้ว จองไว้ คงเหลือ'],
    ['items', 'Item', 'รายการ Item ของแต่ละงบ พร้อม GL และยอดคงเหลือ'],
    ['requests', 'เบิกใช้งบ', 'คำขอ / ใบเบิกใช้งบ: เลขที่ ประเภท สถานะ ยอดเงิน ยอดตัดงบ ปิดยอด'],
    ['lines', 'รายการในใบ', 'บรรทัดในใบเบิกใช้งบ: Item / หมวด / GL / บริษัทที่ลงทุน / ยอดเงิน'],
    ['cuts', 'ตัดงบ-จ่ายเงิน', 'การตัดงบ: PO / เคลียร์เงินทดรอง / จ่ายคืนพนักงาน / จ่าย Supplier'],
    ['changes', 'ปรับงบ', 'ขอเพิ่มงบ (INC) โยกงบ (TRF) ลดงบ (DEC)'],
    ['cashflow', 'Plan Cashflow', 'แผนการใช้เงินรายเดือนของงบ CAPEX (ทั้งก้อน ไม่แยก Item) เทียบยอดใช้จริง (Actual)']
  ];
  const canExport = () => can('data.export');
  /** ชีตที่ส่งออกได้: ทุกบทบาทที่มีสิทธิ์ส่งออก (data.export) ได้ครบทุกชีตเหมือนกัน — ไม่แยกตามบทบาท */
  const exportSheets = () => EXPORT_SHEETS;
  /**
   * ชุดข้อมูลเต็มสำหรับส่งออก (โหมด Supabase): โหลดจาก v2_export_load ตอนเปิดหน้านี้ — ใบเบิกเต็ม + คำขอเพิ่มงบ แม้บทบาทนั้นเปิดดูในเว็บแบบสรุป
   * ใช้เฉพาะระหว่างสร้างไฟล์ (สลับ db ชั่วคราวแล้วคืนค่า) — หน้าอื่นยังเห็นข้อมูลตามสิทธิ์เดิม
   */
  let exportDb = null;
  const withExportDb = (fn) => {
    if (!exportDb) return fn();
    const keep = { budgets: db.budgets, requests: db.requests, changes: db.changes, reqUsage: db.reqUsage };
    db.budgets = exportDb.budgets; db.requests = exportDb.requests; db.changes = exportDb.changes; db.reqUsage = [];
    try { return fn(); } finally { Object.assign(db, keep); }
  };
  async function loadExportDb() {
    const res = await window.RemoteApi.v2ExportLoad();
    const shell = emptyDb();
    shell.budgets = []; shell.requests = []; shell.changes = []; shell.log = [];
    shell.master = JSON.parse(JSON.stringify(db.master)); // migrate อาจเติมข้อมูลหลักจากงบ — ทำกับสำเนา ไม่แตะของจริง
    SYNC_KINDS.forEach(([kind, col]) => { shell[col] = res.docs.filter((d) => d.kind === kind).map((d) => d.data); });
    migrate(shell);
    exportDb = { budgets: shell.budgets, requests: shell.requests, changes: shell.changes };
  }
  const exportYears = () => uniq(withExportDb(() => db.budgets.filter(budgetScoped)).map((b) => String(b.fiscalYear))).sort().reverse();

  const exportData = (f) => withExportDb(() => exportDataRaw(f));
  /** งบที่อยู่ในขอบเขตตัวกรอง ปี / บริษัท / ประเภท (ยังไม่นับตัวเลือกรายโครงการ) — เรียกภายใน withExportDb */
  const exportBudgets = (f) => db.budgets.filter((b) => b && (!f.year || String(b.fiscalYear) === f.year) && (!f.company || b.company === f.company) && (!f.type || b.type === f.type) && budgetScoped(b));
  function exportDataRaw(f) {
    f = Object.assign({}, f, { sheets: (f.sheets || []).filter((k) => exportSheets().some((x) => x[0] === k)) });
    const pickIds = f.budgetIds || [];
    const budgets = exportBudgets(f).filter((b) => !pickIds.length || pickIds.includes(b.id)); // เลือกโครงการ (งบ) ได้หลายงบ — ไม่เลือก = ทุกงบตามตัวกรอง
    const bIds = new Set(budgets.map((b) => b.id));
    const reqs = db.requests.filter((r) => bIds.has(r.budgetId));
    const day = (v) => (v ? String(v).slice(0, 10) : '');
    const T = (t) => TYPE_SHORT[t] || t;
    const sheets = [];
    if (f.sheets.includes('gov')) govSheets(budgets).forEach((g) => sheets.push(g));
    const add = (key, cols, rows) => { if (f.sheets.includes(key)) sheets.push({ name: EXPORT_SHEETS.find((x) => x[0] === key)[1], cols, rows }); };
    const N = (h, w) => ({ h, w: w || 15, num: true });
    const S = (h, w) => ({ h, w: w || 14 });

    add('budgets', [S('บริษัท', 8), S('ประเภทงบ', 9), S('ปีงบประมาณ', 10), S('รหัสโครงการ'), S('ชื่อโครงการ', 34), S('หน่วยงาน', 16), S('Business เจ้าของงบ', 18),
      S('สถานะ', 12), S('โครงสร้าง', 14), S('เลขที่มติ / อนุมัติ', 22), S('วันที่อนุมัติ', 12), N('งบอนุมัติ (รวม VAT)', 17), N('ตัดงบแล้ว'), N('จองไว้'), N('คงเหลือ')],
    budgets.map((b) => { const u = usage(b); return [b.company, T(b.type), b.fiscalYear, b.code, b.name, b.department, ownerText(b), BUDGET_STATE[b.state || 'active'] || '',
      b.structure === 'project' ? 'งบรวมทั้งโครงการ' : 'แยก Item', (b.meeting || {}).no || '', day((b.meeting || {}).date), budgetTotal(b), u.used, u.reserved, u.remaining]; }));

    const itemRows = [];
    budgets.forEach((b) => sortedItems(b).forEach((it) => {
      const own = b.type !== 'CBS' || hasOwnBudget(b, it);
      const u = own ? usage(b, it.id) : null;
      itemRows.push([b.company, T(b.type), b.code, it.code, it.name, b.type === 'CBS' ? depth(it) + 1 : 1, itemGl(b, it).code, itemGl(b, it).name,
        it.qty === '' || it.qty == null ? '' : Number(it.qty), it.unit || '', own ? round2(Number(it.amount || 0)) : '', own ? round2(Number(it.vat || 0)) : '', own ? itemTotal(it) : '',
        u ? u.used : '', u ? u.reserved : '', u ? u.remaining : '', own ? '' : 'ใช้วงเงิน Item ' + (budgetNodeOf(b, it) || {}).code]);
    }));
    add('items', [S('บริษัท', 8), S('ประเภทงบ', 9), S('รหัสโครงการ'), S('รหัส Item', 16), S('ชื่อรายการ', 32), { h: 'ระดับ', w: 7, num: true },
      S('GL Code', 10), S('GL Name', 20), { h: 'จำนวน', w: 9, num: true }, S('หน่วย', 8), N('ก่อน VAT'), N('VAT'), N('งบ (รวม VAT)'), N('ตัดงบแล้ว'), N('จองไว้'), N('คงเหลือ'), S('หมายเหตุ', 20)], itemRows);

    add('requests', [S('เลขที่คำขอ', 15), S('เลขที่เอกสาร', 16), S('เลขที่ Memo', 16), S('บริษัท', 8), S('ประเภทงบ', 9), S('รหัสโครงการ'), S('ประเภทการใช้งบ', 22), S('สถานะ', 20),
      S('ผู้ขอ', 16), S('วันที่ขอ', 11), S('วันที่ส่งมอบ/วางบิล', 13), S('วันที่กำหนดจ่ายเงิน', 13), S('วันที่อนุมัติ', 11), S('วัตถุประสงค์', 34), S('Supplier / ผู้รับเงิน', 22), S('PO No.', 14), N('ก่อน VAT'), N('VAT'), N('รวม'),
      N('ตัดงบแล้ว'), N('ปิดยอด: ใช้จริง'), N('ปิดยอด: คืนงบ'), S('วันที่ปิดยอด', 11), S('Note ผู้คุมงบ', 24)],
    reqs.map((r) => { const b = budgetById(r.budgetId); return [r.no, r.docNo || '', (r.memo || {}).no || '', b.company, T(r.type), b.code, (USE_TYPES[r.useType] || {}).label || '', STATUS_LABEL[r.status] || r.status,
      userName(r.requesterId), day(r.createdAt), r.deliveryDate || '', r.payDueDate || '', day(r.approvedAt), r.purpose || '', r.payee || '', r.poNo && r.poNo !== 'N/A' ? r.poNo : '', r.amountBeforeVat, r.vat, r.amount,
      cutTotal(r), r.closed ? r.closed.actual : '', r.closed ? r.closed.returned : '', r.closed ? day(r.closed.at) : '', r.approverNote || '']; }));

    const lineRows = [];
    reqs.forEach((r) => { const b = budgetById(r.budgetId); r.lines.forEach((l, i) => { const it = itemById(b, l.itemId) || {};
      lineRows.push([r.no, r.docNo || '', b.code, i + 1, b.structure === 'project' ? '' : it.code || '', b.structure === 'project' ? '' : it.name || '', l.category || '', lineGl(b, l).code, lineGl(b, l).name,
        lineInvestor(b, l), l.description || '', l.supplier || '', l.purpose || '', l.amountBeforeVat, l.vat, l.amount, STATUS_LABEL[r.status] || r.status]); }); });
    add('lines', [S('เลขที่คำขอ', 15), S('เลขที่เอกสาร', 16), S('รหัสโครงการ'), { h: 'บรรทัด', w: 7, num: true }, S('รหัส Item', 16), S('ชื่อ Item', 26), S('รายการ (งบรวมโครงการ)', 22), S('GL Code', 10), S('GL Name', 20),
      S('บริษัทที่ลงทุน', 12), S('รายละเอียด', 34), S('Supplier', 22), S('วัตถุประสงค์', 30), N('ก่อน VAT'), N('VAT'), N('รวม'), S('สถานะ', 20)], lineRows);

    const cutRows = [];
    reqs.forEach((r) => { const b = budgetById(r.budgetId); (r.cuts || []).forEach((c) => cutRows.push([r.docNo || '', r.no, b.company, T(r.type), b.code, CUT_KIND[c.kind] || c.kind, day(c.date || c.at), c.amount,
      c.prNo || '', c.poNo || '', c.ref || '', c.note || '', userName(c.by)])); });
    add('cuts', [S('เลขที่เอกสาร', 16), S('เลขที่คำขอ', 15), S('บริษัท', 8), S('ประเภทงบ', 9), S('รหัสโครงการ'), S('ประเภทการตัดงบ', 18), S('วันที่', 11), N('จำนวนเงิน'), S('PR No.', 12), S('PO No.', 12),
      S('อ้างอิง', 18), S('หมายเหตุ', 24), S('บันทึกโดย', 16)], cutRows);

    const chRows = [];
    (db.changes || []).filter((c) => bIds.has(c.budgetId)).forEach((c) => { const b = budgetById(c.budgetId);
      chRows.push([c.no, 'ขอเพิ่มงบ', b.company, T(b.type), b.code, day(c.createdAt), CHANGE_STATE[c.state] || c.state, changeTotal(c), (c.meeting || {}).no || '', c.reason || '', userName(c.createdBy)]); });
    budgets.forEach((b) => (b.history || []).filter((h) => /^(TRF|DEC)-/.test(h.ref || '') && h.action !== 'รับงบที่โยกเข้า').forEach((h) => {
      const amt = Number(String(h.note || '').replace(/^[A-Z]+-\d+-\d+ · /, '').split(' บาท')[0].replace(/,/g, '')) || '';
      chRows.push([h.ref, h.ref.startsWith('TRF') ? 'โยกงบ' : 'ลดงบ', b.company, T(b.type), b.code, day(h.at), 'บันทึกแล้ว', h.ref.startsWith('DEC') && amt ? -amt : amt, '', h.note || '', userName(h.by)]);
    }));
    add('changes', [S('เลขที่', 15), S('ประเภท', 11), S('บริษัท', 8), S('ประเภทงบ', 9), S('รหัสโครงการ (ต้นทาง)'), S('วันที่', 11), S('สถานะ', 14), N('จำนวนเงิน'), S('เลขที่มติ / อนุมัติ', 20),
      S('เหตุผล / รายละเอียด', 44), S('โดย', 16)], chRows);

    const cfRows = [];
    budgets.filter(cfAssigned).forEach((b) => {
      const n = cfNumbers(b);
      n.months.forEach((ym) => {
        const plan = n.plan[ym] || 0, a = n.actual[ym] || 0;
        if (plan || a) cfRows.push([b.company, b.code, b.name, n.total, ym, ym < n.cur ? 'ผ่านแล้ว (Actual)' : ym === n.cur ? 'เดือนนี้' : 'ล่วงหน้า (แผน)', plan, round2(a), round2(a - plan)]);
      });
    });
    add('cashflow', [S('บริษัท', 8), S('รหัสโครงการ'), S('ชื่อโครงการ', 34), N('วงเงินงบ'), S('เดือน (ปี-เดือน)', 12), S('สถานะเดือน', 18), N('แผน (Plan)'), N('ใช้จริง (Actual)'), N('ผลต่าง (Actual − Plan)')], cfRows);
    return sheets;
  }

  function viewExport() {
    if (!canExport()) return '<div class="alert error">ไม่มีสิทธิ์ส่งออกข้อมูล</div>';
    const years = exportYears();
    const sel = (name, label, opts) => '<label class="field"><span>' + label + '</span><div class="select-wrap"><select name="' + name + '">' + opts + '</select></div></label>';
    return '<div class="page-head"><div><h1>ส่งออกข้อมูล (Excel)</h1><div class="page-sub">ข้อมูลการเงินและบัญชีสำหรับทำรายงาน / บันทึกบัญชี — ไฟล์ .xlsx เปิดด้วย Excel ได้ทันที แต่ละหัวข้อเป็นแผ่นงาน (Sheet) แยกกัน</div></div></div>' +
      '<form id="exportForm" class="form-main"><section class="card form-section"><div class="form-grid">' +
      sel('year', 'ปีงบประมาณ', '<option value="">ทุกปี</option>' + years.map((y) => opt(y, y, String(new Date().getFullYear()))).join('')) +
      sel('company', 'บริษัท', '<option value="">ทุกบริษัท</option>' + optList(db.master.companies, 'code', (c) => c.code + (c.name ? ' — ' + c.name : ''), '')) +
      sel('type', 'ประเภทงบ', '<option value="">ทั้ง CAPEX และ OPEX</option>' + opt('CAPEX', TYPE_LABEL.CAPEX, '') + opt('CBS', TYPE_LABEL.CBS, '')) +
      '<div class="field"><span id="budLbl">โครงการ (งบ)</span><div class="bud-pick" id="budPick"><button type="button" class="bud-pick-btn" id="budBtn" aria-haspopup="listbox" aria-expanded="false" aria-labelledby="budLbl budVal"><span id="budVal" data-bud-label>ทั้งหมด</span>' + ICO.down + '</button>' +
      '<div class="bud-pick-pop" id="budPop" hidden><label class="input-wrap search">' + ICON_SEARCH + '<input id="budSearch" type="search" placeholder="ค้นหารหัส / ชื่อโครงการ" aria-label="ค้นหาโครงการ" autocomplete="off"></label>' +
      '<div class="bud-pick-opts" id="budOpts" role="listbox" aria-multiselectable="true" aria-label="โครงการ (งบ)"></div></div></div></div>' +
      '</div></section>' +
      '<section class="card form-section"><h2 class="section-title">ข้อมูลที่ต้องการ</h2><div class="export-list">' +
      exportSheets().map(([k, t, hint]) => '<label class="export-opt"><input type="checkbox" name="sheet" value="' + k + '" checked><span><strong>' + t + '</strong><small>' + hint + '</small></span><em data-count="' + k + '"></em></label>').join('') +
      '</div></section><div class="actions"><button class="btn primary" type="submit">ดาวน์โหลดไฟล์ Excel</button></div></form>';
  }

  function bindExport() {
    const form = document.getElementById('exportForm');
    if (!form) return;
    exportDb = null;
    let loading = AUTH_REMOTE; // โหมด Supabase: รอโหลดชุดข้อมูลเต็มก่อนจึงนับ / ดาวน์โหลดได้
    const picked = new Set(); // รหัสงบที่เลือกไว้ (เก็บแยกจากช่องติ๊ก เพราะรายการถูกกรอง / ซ่อนด้วยการค้นหาได้)
    const scope = () => ({ year: form.elements.year.value, company: form.elements.company.value, type: form.elements.type.value });
    const filters = () => Object.assign(scope(), { budgetIds: Array.from(picked), sheets: Array.from(form.querySelectorAll('[name="sheet"]:checked')).map((x) => x.value) });
    const budBtn = form.querySelector('#budBtn'), budPop = form.querySelector('#budPop'), budOpts = form.querySelector('#budOpts'), budSearch = form.querySelector('#budSearch');
    let shown = []; // งบในขอบเขตตัวกรอง ปี / บริษัท / ประเภท
    const tag = (b) => esc(b.company) + ' · ' + esc(TYPE_SHORT[b.type] || b.type);
    /** ป้ายในช่อง: ไม่เลือก = ทั้งหมด · เลือกแล้วบอกจำนวน + รหัสงบ (ยาวเกินช่องตัด …) */
    const budCount = () => {
      const list = shown.filter((b) => picked.has(b.id));
      form.querySelector('[data-bud-label]').textContent = !list.length ? 'ทั้งหมด' : list.length === 1 ? list[0].code : 'เลือก ' + list.length + ' งบ: ' + list.map((b) => b.code).join(', ');
    };
    /** ตัวเลือกใน Dropdown: ทุกงบตามตัวกรอง กรองตามช่องค้นหา · งบที่เลือกแล้วติ๊กถูก กดซ้ำเพื่อเอาออก (Dropdown ยังเปิดอยู่) */
    const renderOpts = () => {
      const q = budSearch.value.trim().toLowerCase();
      const found = shown.filter((b) => !q || (b.code + ' ' + b.name + ' ' + b.company).toLowerCase().includes(q));
      const more = found.filter((b) => !picked.has(b.id));
      budOpts.innerHTML = '<button type="button" class="bud-opt" role="option" data-bud-all aria-selected="' + (picked.size === 0) + '"><strong>ทั้งหมด</strong><small>ไม่จำกัดโครงการ — ทุกงบตามตัวกรอง (' + shown.length + ' งบ)</small><em>' + (picked.size === 0 ? ICO.check : '') + '</em></button>' +
        (q && more.length ? '<button type="button" class="bud-opt" role="option" data-bud-found aria-selected="false"><strong>เลือกทั้งหมดที่ค้นเจอ</strong><small>' + more.length + ' งบ</small></button>' : '') +
        (found.length ? found.map((b) => { const on = picked.has(b.id); return '<button type="button" class="bud-opt" role="option" data-bud-add="' + esc(b.id) + '" aria-selected="' + on + '"><strong>' + esc(b.code) + '</strong><small>' + esc(b.name) + ' · ' + tag(b) + '</small><em>' + (on ? ICO.check : '') + '</em></button>'; }).join('')
          : '<p class="muted small-note bud-none">' + (shown.length ? 'ไม่พบงบที่ค้นหา' : 'ไม่มีงบตามตัวกรองนี้') + '</p>');
    };
    const renderBuds = () => {
      shown = withExportDb(() => exportBudgets(scope())).slice().sort((a, b) => (a.company + a.code).localeCompare(b.company + b.code));
      const ids = new Set(shown.map((b) => b.id));
      Array.from(picked).forEach((id) => { if (!ids.has(id)) picked.delete(id); });
      renderOpts(); budCount();
    };
    const popOpen = (on) => { budPop.hidden = !on; budBtn.setAttribute('aria-expanded', String(on)); if (on) { renderOpts(); budSearch.focus(); } };
    const budChanged = () => { renderOpts(); budCount(); counts(); };
    const counts = () => {
      const all = exportData(Object.assign(filters(), { sheets: exportSheets().map((x) => x[0]) }));
      exportSheets().forEach(([k, t]) => {
        const n = k === 'gov' ? all.filter((x) => x.gov && x.kind !== 'summary').reduce((c, x) => c + x.count, 0) : ((all.find((x) => x.name === t) || {}).rows || []).length;
        form.querySelector('[data-count="' + k + '"]').textContent = n.toLocaleString('th-TH') + (k === 'gov' ? ' งบ' : ' แถว');
      });
    };
    form.addEventListener('change', (e) => {
      if (['year', 'company', 'type'].includes(e.target.name)) renderBuds();
      counts();
    });
    budSearch.addEventListener('input', renderOpts);
    budBtn.addEventListener('click', () => popOpen(budPop.hidden));
    form.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !budPop.hidden) { popOpen(false); budBtn.focus(); } });
    document.addEventListener('click', (e) => { if (!document.body.contains(form)) return; if (!budPop.hidden && !e.composedPath().includes(form.querySelector('#budPick'))) popOpen(false); }); // composedPath: ตัวเลือกที่กดถูกวาดใหม่จนหลุดจาก DOM แล้ว e.target.closest จะหาไม่เจอ
    form.addEventListener('click', (e) => {
      const add = e.target.closest('[data-bud-add]');
      if (add) { const id = add.dataset.budAdd; if (picked.has(id)) picked.delete(id); else picked.add(id); budChanged(); budSearch.focus(); }
      else if (e.target.closest('[data-bud-found]')) { budOpts.querySelectorAll('[data-bud-add][aria-selected="false"]').forEach((o) => picked.add(o.dataset.budAdd)); budSearch.value = ''; budChanged(); }
      else if (e.target.closest('[data-bud-all]')) { picked.clear(); budSearch.value = ''; budChanged(); popOpen(false); }
    });
    renderBuds();
    counts();
    guard(form, [{ btn: 'button[type="submit"]', missing: (f) => [loading && 'กำลังโหลดข้อมูลทั้งหมดสำหรับส่งออก', !f.querySelector('[name="sheet"]:checked') && 'เลือกข้อมูลอย่างน้อย 1 หัวข้อ'] }]);
    if (AUTH_REMOTE) {
      loadExportDb().then(() => {
        const ys = form.elements.year, cur = ys.value;
        ys.innerHTML = '<option value="">ทุกปี</option>' + exportYears().map((y) => opt(y, y, cur)).join('');
        if (Array.from(ys.options).some((o) => o.value === cur)) ys.value = cur;
        renderBuds();
      }).catch((ex) => {
        const box = document.createElement('div'); box.className = 'alert error'; box.setAttribute('role', 'alert');
        box.textContent = 'โหลดข้อมูลสำหรับส่งออกไม่สำเร็จ: ' + ((ex && ex.message) || 'ไม่ทราบสาเหตุ') + ' — ถ้าเพิ่งอัปเดตเว็บ ให้ผู้ดูแลระบบรันไฟล์ schema_v2_all.sql ใหม่';
        form.prepend(box);
      }).finally(() => { loading = false; counts(); form.dispatchEvent(new Event('change')); });
    }
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const fl = filters();
      if (!fl.sheets.length) return;
      const bytes = buildXlsx(exportData(fl));
      const one = fl.budgetIds.length === 1 ? (withExportDb(() => budgetById(fl.budgetIds[0])) || {}).code : '';
      const name = 'budget-export-' + [fl.year || 'all', fl.company, fl.type ? TYPE_SHORT[fl.type] : '', one, fl.budgetIds.length > 1 ? fl.budgetIds.length + '-budgets' : ''].filter(Boolean).join('-') + '-' + new Date().toISOString().slice(0, 10) + '.xlsx';
      const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      logAction('ส่งออกข้อมูล (Excel)', '', name + ' · ' + fl.sheets.length + ' หัวข้อ' + (fl.budgetIds.length ? ' · เลือก ' + fl.budgetIds.length + ' งบ' : ''));
      save();
    });
  }

  // ---------------------------------------------------------------- GL Code (OPEX): ฝ่ายบัญชีใส่ทีหลังได้

  /** GL ของ Item: ของตัวเอง หรือของ Item แม่ที่ใกล้ที่สุด (Item ย่อยใช้ GL ของ Item หลักได้) */
  function itemGl(b, it) {
    let n = it;
    while (n) {
      if (n.glCode) return { code: n.glCode, name: n.glName || '', own: n === it };
      n = b.type === 'CBS' ? parentOf(b, n) : null;
    }
    return { code: '', name: '', own: false };
  }
  /** GL ของบรรทัด: GL ปัจจุบันของ Item (บัญชีจับคู่ / แก้ได้ทุกเมื่อ → เอกสารและ Export ตามค่าล่าสุด) · Item ไม่มี GL ค่อยใช้ค่าที่บันทึกในบรรทัดตอนอนุมัติ */
  const lineGl = (b, l) => {
    const it = !(b.structure === 'project' && l.category) ? itemById(b, l.itemId) : null;
    const g = it ? itemGl(b, it) : { code: '' };
    return g.code ? { code: g.code, name: g.name || '' } : { code: l.glCode || '', name: l.glCode ? l.glName || '' : '' };
  };
  /** Item หลักของ OPEX ที่ยังไม่มี GL */
  const missingGl = (b) => (b.type === 'CBS' && b.structure !== 'project' ? b.items.filter((it) => isMainItem(b, it) && !it.glCode) : []);
  /**
   * บัญชี (gl.manage — ไม่ใช่ผู้คุมงบ) ใส่ / แก้ GL ของ OPEX ได้เมื่อ Item ถูกผู้คุมงบยืนยันแล้ว = งบเปิดใช้งบแล้วเท่านั้น
   * (Business ลง Item แล้วผู้คุมงบตรวจผ่านจึงเปิดใช้ · ระหว่างร่าง / รออนุมัติ / รอยืนยัน / ส่งกลับ ยังใส่ไม่ได้)
   */
  const glStateOk = (b) => isLive(b);
  const isGlBudget = (b) => b.type === 'CBS' && b.structure !== 'project';
  const canEditGl = (b) => isGlBudget(b) && glStateOk(b) && can('gl.manage');
  /** งบ OPEX ในขอบเขตของบัญชีที่ใส่ GL ได้ (หน้าจัดการ GL / งานของบัญชี) */
  const glBudgets = () => db.budgets.filter((b) => budgetScoped(b) && isGlBudget(b) && glStateOk(b));

  function glTable(list) {
    if (!list.length) return '<div class="card empty">ไม่มีรายการ</div>';
    return '<div class="table-wrap"><table><thead><tr><th>งบ</th><th>บริษัท / ปี</th><th>Business เจ้าของ</th><th>สถานะ</th><th class="num">Item หลักที่ยังไม่มี GL</th><th></th></tr></thead><tbody>' +
      list.map((b) => {
        const miss = missingGl(b).length;
        const total = b.items.filter((it) => isMainItem(b, it)).length;
        return '<tr><td>' + badge(b.type, TYPE_SHORT[b.type]) + ' <a href="#/budget/' + b.id + '">' + esc(b.code) + '</a><div class="muted">' + esc(b.name) + '</div></td>' +
          '<td class="nowrap">' + esc(b.company) + ' · ' + esc(b.fiscalYear) + '</td><td>' + esc(ownerLabel(b)) + '</td>' +
          '<td>' + budgetStateBadge(b) + '</td><td class="num">' + (miss ? '<b>' + miss + '</b> / ' + total : '<span class="muted">ครบ (' + total + ')</span>') + '</td>' +
          '<td class="num"><a class="btn small' + (miss ? ' primary' : '') + '" href="#/budget/' + b.id + '/gl">ใส่ GL Code</a></td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  /** หน้าจัดการ GL (#/gl) — งบ OPEX ที่ใส่ GL ได้ แยกที่ยังไม่ครบ / ครบแล้ว */
  function viewGlQueue() {
    if (!can('gl.manage')) return '<div class="alert error">หน้านี้สำหรับบัญชีที่มีสิทธิ์ใส่ GL</div>';
    const all = glBudgets().sort((x, y) => compareCode(x.code, y.code));
    const todo = all.filter((b) => missingGl(b).length);
    const done = all.filter((b) => !missingGl(b).length);
    return '<div class="page-head"><div><h1>จัดการ GL</h1><div class="page-sub">งบ OPEX ที่ใส่ GL Code ได้ — เฉพาะงบที่ผู้คุมงบยืนยัน Item แล้วและเปิดใช้งบ · เลือกงบแล้วใส่ GL ของแต่ละ Item หลัก</div></div></div>' + takeFlash() +
      '<h2>ยังมี Item หลักไม่มี GL <span class="muted">(' + todo.length + ')</span></h2>' + glTable(todo) +
      '<h2>ใส่ GL ครบแล้ว <span class="muted">(' + done.length + ')</span></h2>' + glTable(done);
  }


  /** ผู้คุมงบแก้ข้อมูลหัวงบ / โอนงบให้ Business คนอื่น — งบที่ส่งตรวจแล้วทุกสถานะ (ยกเว้นร่าง / ยกเลิก · งบที่ลงไว้รอเปิดใช้ใช้ฟอร์ม "แก้ไขงบ")
   *  วงเงิน / Item แก้ผ่านปรับงบ · ขอเพิ่มงบ เหมือนเดิม */
  const canEditBudgetInfo = (b) => !!b && can('budget.manage') && budgetScoped(b) && !['draft', 'cancelled'].includes(b.state || 'active') && !(b.setup && waitingOpen(b));
  /** ผู้คุมงบแก้ไขงบที่ส่งตรวจแล้ว / เปิดใช้แล้ว — หน้าตาเดียวกับฟอร์มสร้างงบ แก้ข้อมูลโครงการ บริษัท หน่วยงาน เจ้าของงบ (โอนงบ) ได้ ·
   *  ประเภท / โครงสร้าง / Item / วงเงิน แสดงอย่างเดียว (ปรับผ่าน "ปรับปรุงงบ" / "ขอเพิ่มงบ" เพื่อให้ยอดใช้ไป / จองไว้ไม่เพี้ยน)
   *  เลือกหน่วยงานและเจ้าของงบได้อิสระ (หน่วยงานของงบไม่ผูกกับสังกัดของเจ้าของงบ) ·
   *  บริษัทเลือกได้เฉพาะบริษัทที่ผู้คุมงบดูแล */
  const infoOwners = (keepId) => USERS.filter((x) => (canRequestUser(x) && x.active !== false) || x.id === keepId);
  function infoOwnerOptions(current, ownerName) {
    const list = infoOwners(current);
    if (!list.length) return '<option value="">— ไม่มี Business —</option>';
    return '<option value="">— เลือกเจ้าของงบ —' + (!current && ownerName ? ' (เดิม: ' + esc(ownerName) + ')' : '') + '</option>' +
      list.map((x) => opt(x.id, x.name + (x.title ? ' — ' + x.title : '') + (x.id === current ? ' (ปัจจุบัน)' : ''), current || '')).join('');
  }
  function viewBudgetInfo(id) {
    const b = budgetById(id);
    if (!b) return notFound();
    if (!canEditBudgetInfo(b)) return '<div class="alert error">แก้ไขงบได้เฉพาะผู้คุมงบ กับงบที่ส่งตรวจแล้วในบริษัทที่รับผิดชอบ</div>';
    const field = (label, inner, extra) => '<label class="field"' + (extra || '') + '><span>' + label + '</span>' + inner + '</label>';
    const select = (name, inner, attrs) => '<div class="select-wrap"><select name="' + name + '"' + (attrs || '') + '>' + inner + '</select></div>';
    const capex = b.type === 'CAPEX';
    const dual = (c, o) => (capex ? c : o);
    const finNames = uniq(USERS.filter((x) => permsOf(x).includes('budget.manage')).map((x) => x.name).concat(db.budgets.map((x) => x.financeOwner).filter(Boolean)).concat(b.financeOwner ? [b.financeOwner] : []));
    const items = sortedItems(b);
    const card1 = '<section class="card form-section">' +
      '<div class="section-head"><div><h2 class="section-title"><span class="step">1</span>ข้อมูลโครงการ</h2><div class="section-sub">ข้อมูลตาม ' + dual('Capex Request', 'Opex Request') + ' (Capex / Opex Governance Framework)</div></div>' +
      '<div>' + badge(b.type, TYPE_SHORT[b.type]) + ' <span class="muted">' + (capex ? 'งบลงทุน' : 'งบดำเนินการ (' + OPEX_NOTE + ')') + ' (เปลี่ยนประเภทไม่ได้)</span></div></div>' +
      '<div class="row">' +
      field(dual('Capex ID', 'Opex ID') + ' (รหัสโครงการ)', '<input name="code" required value="' + esc(b.code) + '">') +
      field(dual('ชื่อโครงการ', 'ชื่อรายการ/โครงการ'), '<input name="name" required value="' + esc(b.name || '') + '">') +
      '</div><div class="row row-3">' +
      field('บริษัท', select('company', budgetCompanyOptions(b.ownerId, b.company), ' required')) +
      field('หน่วยงานของงบ', select('department', budgetDeptOptions(b.ownerId, b.department), ' required')) +
      field('เจ้าของงบ', select('ownerId', infoOwnerOptions(b.ownerId, b.ownerName), ' required')) +
      '</div><div class="form-divider"></div><div class="row">' +
      field('กลุ่ม Priority', select('priorityGroup', '<option value="">— เลือก —</option>' + optList(db.master.priorityGroups, 'name', (x) => x.name, b.priorityGroup || ''))) +
      (capex ? field('กลุ่ม Priority การลงทุน (กลุ่มการลงทุน New)', select('investGroup', '<option value="">— เลือก —</option>' + optList(db.master.investGroups, 'name', (x) => x.name, b.investGroup || ''))) : '') +
      '</div><div class="row">' +
      field('กลุ่มรายการ (ใช้จัดกลุ่มในไฟล์สรุปโปรเจ็ค)', select('listGroup', '<option value="">— ไม่ระบุกลุ่ม —</option>' + optList(db.master.listGroups, 'name', (x) => x.name, b.listGroup || ''))) +
      (b.meeting ? field('เลขที่มติ / อ้างอิงการอนุมัติ', '<input name="meetingNo" value="' + esc(b.meeting.no || '') + '">') : '') +
      '</div>' +
      field('เหตุผลสนับสนุน Priority (ย่อ)', '<textarea name="priorityReason" rows="2">' + esc(b.priorityReason || '') + '</textarea>') +
      '<div class="form-divider"></div><div class="row">' +
      field(dual('ปีที่ลงทุน', 'ปีงบประมาณ'), '<input name="fiscalYear" type="number" required value="' + esc(b.fiscalYear) + '">') +
      field('เจ้าของฝ่ายการเงิน (ติดตามร่วม)', select('financeOwner', '<option value="">— เลือก —</option>' + finNames.map((n) => opt(n, n, b.financeOwner || '')).join(''))) +
      '</div></section>';
    const card2 = '<section class="card form-section">' +
      '<div class="section-head"><div><h2 class="section-title"><span class="step">2</span>โครงสร้างงบและรายการย่อย</h2>' +
      '<div class="section-sub">' + (b.structure === 'project' ? 'งบรวมทั้งโครงการ' : 'แยกรายการย่อย') + ' — Item / วงเงินแก้ที่นี่ไม่ได้: ใช้ "ปรับปรุงงบ" หรือ "ขอเพิ่มงบ"' + (capex ? '' : ' · Item ย่อยใช้ "จัดการ Item ย่อย"') + '</div></div></div>' +
      '<div class="table-wrap"><table class="edit-table group-table item-table"><colgroup><col class="c-code"><col><col class="c-amt"></colgroup>' +
      '<thead><tr><th>รหัสรายการย่อย</th><th>ชื่อรายการ</th><th class="num">วงเงิน (รวม VAT)</th></tr></thead><tbody>' +
      items.map((it) => '<tr><td class="nowrap">' + esc(it.code || '-') + '</td><td style="padding-left:' + (0.75 + (capex ? 0 : depth(it)) * 1.1) + 'rem">' + esc(it.name || '') + '</td>' +
        '<td class="num">' + money(Number(it.amount || 0) + Number(it.vat || 0)) + '</td></tr>').join('') +
      '<tr><td colspan="2" class="right"><strong>รวม</strong></td><td class="num"><strong>' + money(budgetTotal(b)) + '</strong></td></tr></tbody></table></div></section>';
    const side = '<aside class="detail-side"><div class="card total-card"><h3 class="side-title">สรุปงบ</h3>' +
      '<div class="sum-box"><span>' + dual('มูลค่า Capex รวม (บาท)', 'มูลค่ารวม (บาท)') + '</span><div class="total-amount">' + money(budgetTotal(b)) + '</div><small>รวม VAT แล้ว</small></div>' +
      '<dl class="kv compact"><dt>ประเภทงบ</dt><dd>' + esc(TYPE_SHORT[b.type]) + '</dd><dt>รายการย่อย</dt><dd>' + items.length + '</dd><dt>สถานะ</dt><dd>' + budgetStateBadge(b) + '</dd></dl></div>' +
      '<div class="card"><h3 class="side-title">หมายเหตุ / ความจำเป็นของโครงการ</h3><textarea name="note" rows="5" aria-label="หมายเหตุ / ความจำเป็นของโครงการ">' + esc(b.note || '') + '</textarea></div></aside>';
    const bar = '<div class="card form-bar"><p class="muted bar-hint">เปลี่ยนเจ้าของงบ = Business คนใหม่เห็นและทำรายการของงบนี้ต่อ (รวมใบเบิก / คำขอเพิ่มงบเดิม)</p><div class="actions">' +
      '<a class="btn" data-back href="#/budget/' + esc(b.id) + '">ยกเลิก</a><button class="btn primary" type="submit">บันทึกงบ</button></div></div>';
    return '<div class="page-head"><div><h1>แก้ไขงบ ' + esc(b.code) + '</h1><div class="page-sub">ผู้คุมงบแก้ข้อมูลงบที่ส่งตรวจแล้ว / เปิดใช้แล้ว และเปลี่ยนเจ้าของงบได้ — วงเงิน / Item ปรับผ่าน "ปรับปรุงงบ" หรือ "ขอเพิ่มงบ"</div></div></div>' +
      '<div id="formError"></div>' +
      '<form id="budgetInfoForm" class="budget-form" data-id="' + esc(b.id) + '" novalidate>' +
      '<div class="detail-layout"><div class="detail-main form-main">' + card1 + card2 + '</div>' + side + '</div>' + bar + '</form>';
  }
  function bindBudgetInfo() {
    const form = document.getElementById('budgetInfoForm');
    if (!form) return;
    const b = budgetById(form.dataset.id);
    const f = form.elements;
    f.ownerId.addEventListener('change', () => {
      const cd = f.department.value, cc = f.company.value;
      f.department.innerHTML = budgetDeptOptions(f.ownerId.value, '');
      f.company.innerHTML = budgetCompanyOptions(f.ownerId.value, '');
      if (Array.from(f.department.options).some((o) => o.value === cd)) f.department.value = cd;
      if (Array.from(f.company.options).some((o) => o.value === cc)) f.company.value = cc;
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const errs = [];
      const code = f.code.value.trim();
      const fy = Number(f.fiscalYear.value);
      if (!code) errs.push('กรุณาระบุรหัสโครงการ');
      else if (codeTaken(code, b.id)) errs.push('รหัส "' + code + '" มีอยู่แล้วในระบบ (รหัสโครงการต้องไม่ซ้ำกันทั้งระบบ ทุกบริษัท)');
      if (!f.name.value.trim()) errs.push('กรุณาระบุชื่องบ');
      if (!f.company.value) errs.push('เลือกบริษัท');
      if (!(fy > 0)) errs.push('กรุณาระบุ' + (b.type === 'CAPEX' ? 'ปีที่ลงทุน' : 'ปีงบประมาณ'));
      if (!f.department.value) errs.push('เลือกหน่วยงานของงบ');
      if (!f.ownerId.value) errs.push('เลือกเจ้าของงบ');
      else {
        const ow = user(f.ownerId.value), od = ownerDepts(ow), oc = ownerCompanies(ow);
        if (od && f.department.value && !od.includes(f.department.value) && f.department.value !== b.department) errs.push('หน่วยงานของงบต้องเป็นหน่วยงานที่เจ้าของงบได้รับสิทธิ์');
        if (oc && f.company.value && !oc.includes(f.company.value) && f.company.value !== b.company) errs.push('บริษัทของงบต้องเป็นบริษัทที่เจ้าของงบได้รับสิทธิ์');
      }
      if (errs.length) { document.getElementById('formError').innerHTML = '<div class="alert error" role="alert">' + errs.map(esc).join('<br>') + '</div>'; window.scrollTo(0, 0); return; }
      const next = { code, name: f.name.value.trim(), company: f.company.value, fiscalYear: fy, listGroup: f.listGroup.value, priorityGroup: f.priorityGroup.value,
        investGroup: f.investGroup ? f.investGroup.value : b.investGroup || '', financeOwner: f.financeOwner.value, priorityReason: f.priorityReason.value.trim(), note: f.note.value.trim() };
      const changed = Object.keys(next).filter((k) => String(b[k] === undefined ? '' : b[k]) !== String(next[k]));
      if (f.meetingNo && (b.meeting.no || '') !== f.meetingNo.value.trim()) changed.push('meeting');
      const transfer = f.ownerId.value !== b.ownerId, deptMove = f.department.value !== b.department;
      if (!changed.length && !transfer && !deptMove) { go('#/budget/' + b.id); return; }
      const oldOwner = b.ownerId ? userName(b.ownerId) : (b.ownerName || 'ยังไม่มีเจ้าของ');
      const oldCode = b.code;
      Object.assign(b, next, { department: f.department.value, updatedAt: new Date().toISOString(), updatedBy: me().id });
      if (f.meetingNo) b.meeting = Object.assign({}, b.meeting, { no: f.meetingNo.value.trim() });
      if (changed.length) addHistory(b, 'ผู้คุมงบแก้ไขงบ', changed.length + ' ช่อง' + (oldCode !== code ? ' · รหัส ' + oldCode + ' → ' + code : ''), 'งบ ' + b.code);
      if (transfer) {
        b.ownerId = f.ownerId.value; b.ownerName = '';
        addHistory(b, 'เปลี่ยนเจ้าของงบ', oldOwner + ' → ' + userName(b.ownerId) + ' · หน่วยงาน ' + b.department, 'งบ ' + b.code);
      } else if (deptMove) addHistory(b, 'เปลี่ยนหน่วยงานของงบ', b.department, 'งบ ' + b.code);
      if (!save()) return;
      setFlash('success', transfer ? 'เปลี่ยนเจ้าของงบ ' + b.code + ' เป็น ' + userName(b.ownerId) + ' แล้ว' : 'บันทึกงบ ' + b.code + ' แล้ว');
      go('#/budget/' + b.id);
    });
  }

  function viewGl(id) {
    const b = budgetById(id);
    if (!b) return notFound();
    if (!canEditGl(b)) return '<div class="alert error">ใส่ GL Code ได้เฉพาะงบ OPEX ที่ผู้คุมงบยืนยัน Item และเปิดใช้งบแล้ว โดยบัญชี (สิทธิ์ใส่ GL)</div>';
    const rows = sortedItems(b).map((it) => {
      const inh = itemGl(b, it);
      const ph = !it.glCode && inh.code ? 'ตาม Item แม่ (' + inh.code + ')' : '';
      return '<tr data-item="' + esc(it.id) + '" class="' + (isMainItem(b, it) ? 'parent-row' : '') + '"><td class="nowrap">' + esc(it.code) + '</td>' +
        '<td style="padding-left:' + (0.75 + depth(it) * 1.1) + 'rem">' + esc(it.name) + '</td>' +
        '<td><input name="gl" value="' + esc(it.glCode || '') + '" placeholder="' + esc(ph || (isMainItem(b, it) ? 'ยังไม่มี' : '')) + '" aria-label="GL Code ' + esc(it.code) + '"></td>' +
        '<td><input name="glName" value="' + esc(it.glName || '') + '" aria-label="GL Name ' + esc(it.code) + '"></td></tr>';
    }).join('');
    return '<div class="page-head"><div><h1>ใส่ GL Code · ' + esc(b.code) + '</h1><div class="page-sub">' + esc(b.name) +
      ' — ฝ่ายบัญชีใส่ GL ของแต่ละ Item ได้ทุกเมื่อหลังเปิดใช้งบ (ตอนตั้งงบไม่ต้องกรอก) · Item ย่อยที่เว้นว่างใช้ GL ของ Item แม่ · ใบเบิกใช้งบที่ยังไม่มี GL จะใช้ GL ล่าสุดของ Item</div></div></div>' +
      '<div id="formError"></div>' +
      '<form id="glForm" data-id="' + b.id + '"><section class="card form-section"><div class="table-wrap"><table class="edit-table"><thead><tr><th style="width:6rem">รหัส</th><th>รายการ</th>' +
      '<th style="width:11rem">GL Code</th><th style="width:16rem">GL Name</th></tr></thead><tbody>' + rows + '</tbody></table></div></section>' +
      '<div class="actions"><button class="btn primary" type="submit">บันทึก GL Code</button><a class="btn" data-back href="#/budget/' + b.id + '">ยกเลิก</a></div></form>';
  }

  function bindGl() {
    const form = document.getElementById('glForm');
    if (!form) return;
    const b = budgetById(form.dataset.id);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      let changed = 0;
      form.querySelectorAll('tbody tr').forEach((tr) => {
        const it = itemById(b, tr.dataset.item);
        const code = tr.querySelector('[name="gl"]').value.trim();
        const name = code ? tr.querySelector('[name="glName"]').value.trim() : '';
        if ((it.glCode || '') !== code || (it.glName || '') !== name) changed += 1;
        it.glCode = code;
        it.glName = name;
      });
      addHistory(b, 'บัญชีใส่ / แก้ GL Code', changed + ' รายการ', 'งบ ' + b.code);
      save();
      setFlash('success', 'บันทึก GL Code ของ ' + b.code + ' แล้ว (' + changed + ' รายการ)');
      go('#/gl');
    });
  }

  /**
   * ผู้ลงนามท้ายใบสรุปขออนุมัติงบ — โครงเดียวกับผู้ลงนามใน Memo (ช่องผู้ลงนามเสนอ + ตารางลงนาม) แต่ไม่มีช่องติ๊กเห็นชอบ / อนุมัติ
   * (ผลพิจารณาอยู่ในส่วน "ผลการพิจารณา" ด้านบนแล้ว) · เก็บที่ b.formSign = { signerName, signerTitle, reviewers[], approvers[] }
   */
  const FORM_SIGN_KEYS = ['signerName', 'signerTitle', 'reviewers', 'approvers'];
  function formSignOf(b) {
    const saved = b.formSign || {};
    const def = { signerName: ownerLabel(b), signerTitle: '', reviewers: [''], approvers: [''] };
    const out = {};
    FORM_SIGN_KEYS.forEach((k) => { out[k] = saved[k] !== undefined ? saved[k] : def[k]; });
    return out;
  }
  function formSignHtml(b, edit) {
    const d = formSignOf(b);
    const isCapex = b.type === 'CAPEX';
    const inp = (k, ph, cls) => (edit ? '<input class="mf' + (cls ? ' ' + cls : '') + '" name="fs_' + k + '" value="' + esc(d[k]) + '" placeholder="' + esc(ph) + '" aria-label="' + esc(ph) + '">' : esc(d[k]));
    const row = (k, x) => '<tr>' + (edit
      ? '<td><div class="mf-row"><input class="mf" name="fs_' + k + '" value="' + esc(x) + '" placeholder="ชื่อ / ตำแหน่ง" aria-label="ชื่อ / ตำแหน่ง">' +
        '<button type="button" class="btn small bad no-print" data-mf-del title="ลบแถว" aria-label="ลบแถว">' + ICO.close + '</button></div></td>'
      : '<td>' + esc(x) + '</td>') + '<td></td><td></td></tr>';
    const table = (k, title) => '<div class="memo-sign-block"><h2 class="memo-h">' + title + '</h2>' +
      '<table class="memo-sign"><thead><tr><th>ชื่อ / ตำแหน่ง</th><th style="width:11rem">ลงนาม</th><th style="width:6rem">วันที่</th></tr></thead>' +
      '<tbody data-mf-list="' + k + '">' + (d[k].length ? d[k] : ['']).map((x) => row(k, x)).join('') + '</tbody></table></div>' +
      (edit ? '<button type="button" class="btn small no-print mf-add" data-mf-add="' + k + '">+ เพิ่มผู้ลงนาม</button>' : '');
    const body = '<div class="memo-signoff"><div>ผู้ขออนุมัติ</div><div class="memo-sig-line"></div>' +
      '<div>' + (edit ? '(' + inp('signerName', 'ชื่อผู้ขออนุมัติ', 'mf-center') + ')' : '(' + inp('signerName') + ')') + '</div><div>' + inp('signerTitle', 'ตำแหน่ง', 'mf-center') + '</div></div>' +
      table('reviewers', 'ผู้บังคับบัญชา') + table('approvers', isCapex ? 'ประธานที่ประชุม' : 'ผู้บริหารผู้อนุมัติ');
    return '<div class="memo-doc' + (edit ? ' memo-edit' : '') + '">' +
      (edit ? '<form id="formSignForm" data-id="' + esc(b.id) + '">' + body +
        '<div class="actions no-print"><button type="submit" class="btn primary">บันทึก</button><a class="btn" href="#/budget/' + b.id + '/form">ยกเลิก</a>' +
        '<button type="button" class="btn small" id="formSignReset">ใช้ค่าเริ่มต้น</button></div></form>' : body) + '</div>';
  }
  function bindFormSign() {
    const form = document.getElementById('formSignForm');
    if (!form) return;
    const b = budgetById(form.dataset.id);
    if (!b || !actsFor(b)) return;
    form.addEventListener('click', (e) => {
      const add = e.target.closest('[data-mf-add]');
      if (add) {
        const k = add.dataset.mfAdd;
        const tb = form.querySelector('[data-mf-list="' + k + '"]');
        tb.insertAdjacentHTML('beforeend', '<tr><td><div class="mf-row"><input class="mf" name="fs_' + k + '" placeholder="ชื่อ / ตำแหน่ง" aria-label="ชื่อ / ตำแหน่ง">' +
          '<button type="button" class="btn small bad no-print" data-mf-del title="ลบแถว" aria-label="ลบแถว">' + ICO.close + '</button></div></td><td></td><td></td></tr>');
        tb.lastElementChild.querySelector('input').focus();
      }
      if (e.target.closest('[data-mf-del]')) e.target.closest('tr').remove();
    });
    const reset = document.getElementById('formSignReset');
    if (reset) reset.addEventListener('click', () => {
      if (!confirm('ล้างผู้ลงนามที่แก้ไว้ แล้วใช้ค่าเริ่มต้น?')) return;
      delete b.formSign;
      save();
      go('#/budget/' + b.id + '/form');
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const val = (k) => (form.elements['fs_' + k] ? form.elements['fs_' + k].value.trim() : '');
      const list = (k) => Array.from(form.querySelectorAll('[name="fs_' + k + '"]')).map((x) => x.value.trim()).filter(Boolean);
      b.formSign = { signerName: val('signerName'), signerTitle: val('signerTitle'), reviewers: list('reviewers'), approvers: list('approvers') };
      addHistory(b, 'แก้ไขผู้ลงนามในใบสรุปขออนุมัติงบ', '', '');
      save();
      setFlash('success', 'บันทึกผู้ลงนามแล้ว');
      go('#/budget/' + b.id + '/form');
    });
  }

  /** แบบฟอร์มขออนุมัติงบสำหรับเข้าที่ประชุม (ฟอร์มชั่วคราว รอแบบฟอร์มจริงจากทีมผู้ใช้) */
  function viewBudgetRequestForm(id, params) {
    const b = budgetById(id);
    if (!b) return notFound();
    const isCapex = b.type === 'CAPEX';
    const edit = !!(params && params.get('edit')) && actsFor(b);
    const tr = (k, v) => '<tr><th style="width:30%">' + k + '</th><td>' + v + '</td></tr>';
    const rows = b.structure === 'project'
      ? '<tr><td>1</td><td>งบรวมทั้งโครงการ (ยังไม่แยกรายการย่อย)</td><td class="num">-</td><td class="num">-</td><td class="num">' + money(budgetTotal(b)) + '</td></tr>'
      : ledgerItems(b).map((i, n) => '<tr><td>' + (n + 1) + '</td><td>' + esc(i.code + ' ' + i.name) + (i.qty ? '<div class="muted">' + esc(i.qty + ' ' + (i.unit || '')) + '</div>' : '') +
        '</td><td class="num">' + money(i.amount) + '</td><td class="num">' + money(i.vat || 0) + '</td><td class="num">' + money(itemTotal(i)) + '</td></tr>').join('');
    const bar = edit ? '' : '<div class="actions no-print" style="margin:0 0 1rem"><button class="btn primary" onclick="window.print()">ดาวน์โหลด / พิมพ์ (บันทึกเป็น PDF)</button>' +
      (actsFor(b) ? '<a class="btn" href="#/budget/' + b.id + '/form?edit=1">แก้ไขผู้ลงนาม</a>' : '') +
      '<a class="btn" href="#/budget/' + b.id + '">กลับไปที่งบ</a></div>';
    return bar +
      (edit ? '<div class="alert info no-print">แก้ชื่อ / ตำแหน่งผู้ลงนามท้ายเอกสาร (เพิ่ม / ลบแถวได้) แล้วกด "บันทึก" — ผลการพิจารณาของที่ประชุมกรอกด้วยมือในส่วนด้านบน</div>' : '<div class="alert info no-print">กด "ดาวน์โหลด / พิมพ์" แล้วเลือก "บันทึกเป็น PDF" ในหน้าต่างพิมพ์ — นำไฟล์ไปแนบประกอบการขออนุมัติ' + (isCapex ? ' / วาระที่ประชุม' : '') + '</div>') +
      '<article class="doc"><header><div><h1>' + esc(companyMap()[b.company] || b.company) + '</h1><div class="doc-sub">' + (isCapex ? 'สรุปรายการที่ขออนุมัติงบประมาณ ' : 'สรุปรายการที่ขออนุมัติงบประมาณ (เสนอผู้บริหาร) ') +
      (isCapex ? '(งบลงทุน CAPEX)' : '(งบดำเนินงาน OPEX)') + '</div></div><div class="docno">ปีงบประมาณ <strong>' + esc(b.fiscalYear) + '</strong><br>พิมพ์วันที่ ' + fmtDay(new Date().toISOString()) + '</div></header>' +
      '<div class="section"><table><tbody>' + tr('รหัสโครงการ', esc(b.code)) + tr('ชื่อโครงการ', esc(b.name)) + tr('หน่วยงาน', esc(deptLabel(b.department))) +
      tr('ผู้ขออนุมัติ (Business)', esc(ownerLabel(b))) + tr('ความจำเป็น / หมายเหตุ', esc(b.note || '-')) + '</tbody></table></div>' +
      '<div class="section"><h2>รายการที่ขออนุมัติ</h2><table><thead><tr><th style="width:2rem">#</th><th>รายการ</th><th class="num">ก่อน VAT</th><th class="num">VAT</th><th class="num">วงเงิน (รวม VAT)</th></tr></thead><tbody>' + rows +
      '<tr><th colspan="4" class="right">รวมทั้งสิ้น (' + esc(bahtText(budgetTotal(b))) + ')</th><td class="num"><strong>' + money(budgetTotal(b)) + '</strong></td></tr></tbody></table></div>' +
      '<div class="section"><h2>' + apprOf(b.type).result + '</h2><table><tbody>' +
      tr(isCapex ? 'มติ' : 'ผลการพิจารณา', '☐ อนุมัติเต็มจำนวน &nbsp; ☐ อนุมัติบางส่วน จำนวน ........................ บาท &nbsp; ☐ ไม่อนุมัติ') +
      tr(isCapex ? 'ครั้งที่ / วันที่ประชุม' : 'วันที่อนุมัติ', '.......................................') + tr('หมายเหตุ', '<br><br>') + '</tbody></table></div>' +
      formSignHtml(b, edit) +
      '</article>';
  }

  // ---------------------------------------------------------------- request form

  /** Supplier ในช่อง: ใช้สะกดตามข้อมูลหลักถ้ามีชื่อเดียวกันอยู่แล้ว · ชื่อใหม่เพิ่มเข้าข้อมูลหลักตอนบันทึกคำขอ */
  const canonSupplier = (name) => {
    const n = String(name || '').trim();
    const hit = n ? (db.master.suppliers || []).find((x) => normTxt(x.name) === normTxt(n)) : null;
    return hit ? hit.name : n;
  };
  const rememberSupplier = (name) => {
    if (!name) return;
    db.master.suppliers = db.master.suppliers || [];
    if (!db.master.suppliers.some((x) => x.name === name)) db.master.suppliers.push({ name });
    // โหมด Supabase: เพิ่มเข้าข้อมูลหลักกลางด้วย (ทุกคนเลือกชื่อนี้ได้) — เบื้องหลัง ไม่ขวางการส่งคำขอ
    if (AUTH_REMOTE) {
      window.RemoteApi.v2MasterAddSupplier(name).then((r) => {
        if (r && Array.isArray(r.items)) { db.master.suppliers = r.items; masterMeta.suppliers = r.updatedAt; save(); }
      }).catch((e) => console.warn('เพิ่ม Supplier เข้าข้อมูลหลักบนเซิร์ฟเวอร์ไม่สำเร็จ', e && e.message));
    }
  };

  /** ตัวเลือกรายการ (เฉพาะรายการล่างสุด) พร้อมยอดคงเหลือ ไม่นับยอดที่คำขอนี้จองไว้เอง */
  function itemOptions(b, existing, selected, isCapex) {
    return sortedItems(b).filter((i) => b.type === 'CBS' || isLeaf(b, i)).map((i) => {
      const remaining = remainingFor(b, i.id, existing);
      const node = budgetNodeOf(b, i);
      const note = node !== i ? ' (ใช้วงเงิน Item ' + node.code + ')' : '';
      return '<option value="' + i.id + '" data-remaining="' + remaining + '"' + (i.id === selected ? ' selected' : '') + '>' +
        (b.type === 'CBS' ? '\u00a0\u00a0'.repeat(depth(i)) : '') + esc(i.code + ' ' + i.name) + ' — คงเหลือ ' + money(remaining) + ' บาท' + note + '</option>';
    }).join('');
  }

  // ---- ฟอร์มขอเบิก (CAPEX / OPEX): จัดกลุ่มตาม Item — หรือตามหมวดค่าใช้จ่าย + บริษัทที่ลงทุน สำหรับงบรวมทั้งโครงการ
  //      แต่ละกลุ่มมีหลายบรรทัด (Supplier · รายละเอียด · จำนวนเงิน · VAT)
  const SUP_NEW = '__new';
  const ICON_TRASH = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>';
  const GROUP_COLS = '<colgroup><col class="c-no"><col class="c-sup"><col><col class="c-amt"><col class="c-vat"><col class="c-tot"><col class="c-del"></colgroup>';
  function supplierOptions(selected) {
    const names = (db.master.suppliers || []).map((x) => x.name).sort((x, y) => x.localeCompare(y, 'th'));
    if (selected && !names.includes(selected)) names.unshift(selected);
    return '<option value="">— เลือก —</option>' + names.map((n) => '<option value="' + esc(n) + '"' + (n === selected ? ' selected' : '') + '>' + esc(n) + '</option>').join('') +
      '<option value="' + SUP_NEW + '">+ เพิ่มชื่อใหม่…</option>';
  }
  function supRow(line, capex) {
    const vat = line.vat === undefined ? !!capex : Number(line.vat) > 0;
    return '<tr class="line-row"><td class="line-no"></td>' +
      '<td><div class="select-wrap"><select name="lnSupplier" aria-label="Supplier">' + supplierOptions(line.supplier || '') + '</select></div></td>' +
      '<td><input name="lnDesc" value="' + esc(line.description || '') + '" aria-label="รายละเอียด" placeholder="' + (capex ? 'เช่น เครื่องชั่งดิจิตอล 1 mg' : 'เช่น ค่าแรงดูแลกล้า') + '"></td>' +
      '<td><input name="lnAmount" type="number" min="0" step="0.01" class="right" placeholder="0.00" value="' + esc(line.amountBeforeVat || '') + '" aria-label="จำนวนก่อน VAT"></td>' +
      '<td class="center"><input name="lnVat" type="checkbox"' + (vat ? ' checked' : '') + ' aria-label="VAT 7%"></td>' +
      '<td class="num ln-total">0.00</td>' +
      '<td class="center"><button type="button" class="row-x" data-remove-line title="ลบบรรทัด" aria-label="ลบบรรทัด">' + ICO.close + '</button></td></tr>';
  }
  function itemGroup(b, existing, key, rows) {
    const capex = b.type === 'CAPEX';
    const pick = b.structure === 'project'
      ? '<div class="group-pick"><input name="lnCat" class="group-title" value="' + esc(key.category || '') + '" aria-label="ชื่อรายการ" placeholder="พิมพ์ชื่อรายการ เช่น งานติดตั้งระบบไฟ" autocomplete="off"><span class="req-mark" aria-hidden="true">*</span>' +
        '</div>'
      : '<div class="req-wrap"><div class="select-wrap"><select name="lnItem" aria-label="' + (capex ? 'รายการย่อย (Item No.)' : 'รายการต้นทุน (Item)') + '"><option value="">— เลือก Item —</option>' +
        itemOptions(b, existing, key.itemId || '', false) + '</select></div><span class="req-mark" aria-hidden="true">*</span></div>';
    return '<div class="item-group">' +
      '<div class="item-group-head">' + pick +
      '<button type="button" class="group-del" data-remove-group title="ลบรายการนี้" aria-label="ลบรายการนี้">' + ICON_TRASH + '</button></div>' +
      (capex ? '<label class="field group-purpose req"><span>วัตถุประสงค์ของรายการนี้</span><input name="grpPurpose" required value="' + esc(rows.map((l) => l.purpose).find(Boolean) || '') + '" aria-label="วัตถุประสงค์ของรายการนี้" placeholder="วัตถุประสงค์ของรายการนี้ เช่น จัดซื้อเครื่องชั่งสำหรับห้องปฏิบัติการ"></label>' : '') +
      '<div class="table-wrap"><table class="edit-table group-table">' + GROUP_COLS +
      '<thead><tr><th>No.</th><th data-sup>Supplier</th><th class="req">รายละเอียด</th><th class="num req">จำนวนก่อน VAT</th><th class="center">VAT 7%</th><th class="num">รวม</th><th></th></tr></thead>' +
      '<tbody class="group-rows">' + rows.map((l) => supRow(l, capex)).join('') + '</tbody></table></div>' +
      '<button type="button" class="link-add" data-add-row>+ เพิ่ม Supplier</button></div>';
  }
  /** บรรทัดเดิม → กลุ่ม (เรียงตามที่พบก่อน): ตาม Item หรือ ตามชื่อรายการ (งบรวมโครงการ) */
  const groupLines = (b, lines) => {
    const project = b.structure === 'project';
    const keyOf = (l) => (project ? { category: l.category || '' } : { itemId: l.itemId || '' });
    const out = [];
    lines.forEach((l) => {
      const key = keyOf(l);
      const id = JSON.stringify(key);
      let g = out.find((x) => x.id === id);
      if (!g) { g = { id, key, rows: [] }; out.push(g); }
      g.rows.push(l);
    });
    return out.length ? out : [{ key: keyOf({}), rows: [{}] }];
  };

  function viewRequestForm(budgetId, requestId, params) {
    const existing = requestId ? requestById(requestId) : null;
    if (requestId && !existing) return notFound();
    const b = budgetById(existing ? existing.budgetId : budgetId);
    if (!b) return notFound();
    const u = me();
    if (!actsFor(b) || !can('request.create')) return '<div class="alert error">ขอเบิกใช้งบได้เฉพาะ Business ผู้สร้างงบนี้หรือธุรการ</div>';
    if (isClosedBudget(b)) return '<div class="alert error">งบนี้ปิดงบแล้ว ขอเบิกใช้งบไม่ได้ — ให้ผู้คุมงบเปิดงบอีกครั้งก่อน</div>';
    if (!isActive(b)) return '<div class="alert error">งบนี้ยังไม่เปิดใช้งบ (สถานะ: ' + esc(BUDGET_STATE[b.state]) + ') — ต้องให้ผู้คุมงบยืนยันเปิดใช้ก่อน</div>';
    if (existing && existing.status !== 'rejected' && existing.status !== 'memo') return '<div class="alert error">แก้ไขได้เฉพาะคำขอที่ถูกส่งกลับเท่านั้น</div>';
    const isProject = b.structure === 'project';
    // งบที่แยก Item (CAPEX / OPEX): เลือก Item ทีละบรรทัด ใบเดียวใช้ได้หลาย Item · งบรวมโครงการ: เลือกหมวดค่าใช้จ่ายแทน
    const perLine = !isProject;
    const single = !perLine;
    // ทำซ้ำรายการเบิก: คัดลอกคำขอเดิมของตนเอง (งบเดียวกัน) มาเป็นร่างฟอร์มใหม่ — ได้เลขที่คำขอใหม่เมื่อส่ง
    const src = !existing && params.get('copy') ? requestById(params.get('copy')) : null;
    const dup = src && src.budgetId === b.id && (src.requesterId === u.id || proxyOf(b)) ? src : null;
    const dupLines = dup ? dup.lines.map((l) => Object.assign({}, l, { itemId: perLine && !itemById(b, l.itemId) ? '' : l.itemId }, { supplier: l.supplier || dup.payee || '' })) : null;
    const v = existing || (dup ? { itemId: isProject ? b.items[0].id : '', useType: dup.useType || 'prpo', purpose: dup.purpose, payee: dup.payee, paymentPlan: dup.paymentPlan }
      : { itemId: params.get('item') || (isProject ? b.items[0].id : ''), useType: 'prpo' });
    const lines = existing ? existing.lines : dupLines && dupLines.length ? dupLines : [{ itemId: perLine ? params.get('item') || '' : '' }];
    const val = (k) => ' value="' + esc(v[k] == null ? '' : v[k]) + '"';
    const field = (label, inner, extra) => '<label class="field"' + (extra || '') + '><span>' + label + '</span>' + inner + '</label>';
    const lastReject = existing ? existing.steps.find((s) => s.status === 'rejected') : null;
    const mv = (existing && existing.memo) || {};
    const mp = (existing && existing.memoParties) || defaultMemoParties(b, b.company);

    const remaining = usage(b).remaining;
    const step = (n, title, extra) => '<div class="section-head"><h2 class="section-title"><span class="step">' + n + '</span>' + title + '</h2>' + (extra || '') + '</div>';
    const opex = b.type === 'CBS';
    const typeCard = (k) => '<label class="choice-opt"><input type="radio" name="useType" value="' + k + '"' + (v.useType === k ? ' checked' : '') + '>' +
      '<span><strong>' + USE_TYPES[k].label + '</strong><small>' + (USE_TYPES[k].hint || USE_TYPES[k].cut) + '</small></span></label>';
    const typeSub = (k) => (USE_TYPES[k] ? USE_TYPES[k].label + ': ' + USE_TYPES[k].cut : '');
    const projOwn = existing && isReserving(existing) ? existing.amount : 0;
    const general = '<section class="card form-section">' +
        '<div class="section-head"><div><h2 class="section-title"><span class="step">1</span>ประเภทการเบิกใช้งบ</h2><div class="section-sub" id="useTypeSub">' + esc(typeSub(v.useType)) + '</div></div></div>' +
        '<div class="choice choice-4">' + Object.keys(USE_TYPES).map(typeCard).join('') + '</div></section>';

    const today = new Date().toISOString().slice(0, 10);
    // คำขอ CAPEX เดิมที่มีวัตถุประสงค์ระดับใบ (ยังไม่แยกรายกลุ่ม): ใช้เป็นวัตถุประสงค์ตั้งต้นของทุกกลุ่ม
    const oldSrc = existing || dup;
    const oldPurpose = (ls) => (b.type === 'CAPEX' && oldSrc && oldSrc.purpose ? ls.map((l) => (l.purpose ? l : Object.assign({}, l, { purpose: oldSrc.purpose }))) : ls);
    const projUsage = usage(b);
    const projRemain = round2(projUsage.remaining + projOwn);
    const itemsCard = '<section class="card form-section">' +
      step(2, 'ข้อมูลการดำเนินการ', '<button type="button" class="btn" id="addGroup">+ เพิ่มรายการใหม่</button>') +
      '<div class="form-grid req-dates">' +
        field('วันที่ส่งมอบ/วางบิล', '<input type="date" name="deliveryDate" required value="' + esc((existing && existing.deliveryDate) || today) + '">') +
        field('วันที่กำหนดจ่ายเงิน', '<input type="date" name="payDueDate" required value="' + esc((existing && existing.payDueDate) || today) + '">') + '</div>' +
      (isProject ? '<input type="hidden" name="itemId" value="' + esc(b.items[0].id) + '" data-remaining="' + projRemain + '">' +
        '<p class="group-note">งบรวมทั้งโครงการ ' + esc(b.code) + ' — คงเหลือ <strong>' + money(projRemain) + '</strong> บาท · แต่ละกลุ่มพิมพ์ชื่อรายการ</p>' : '') +
      '<div class="groups-box"><div id="itemGroups">' + groupLines(b, oldPurpose(lines)).map((g) => itemGroup(b, existing, g.key, g.rows)).join('') + '</div>' +
      '<div class="table-wrap group-sum"><table class="edit-table group-table">' + GROUP_COLS +
      '<tbody><tr><td colspan="3" class="right"><strong>รวม</strong></td><td class="num"><strong id="sumBefore">0.00</strong></td><td class="num"><strong id="sumVat">0.00</strong></td><td class="num"><strong id="sumTotal">0.00</strong></td><td></td></tr></tbody></table></div></div>' +
      '<template id="groupTpl">' + itemGroup(b, existing, {}, [{}]) + '</template><template id="supRowTpl">' + supRow({}, b.type === 'CAPEX') + '</template>' +
      '<div class="req-meta"><div class="field req"><span>เอกสารประกอบ</span><div class="attach-box"><label class="btn small file-btn">+ แนบไฟล์<input type="file" id="reqFileInput" accept="application/pdf,image/png,image/jpeg" multiple hidden></label>' +
      '<div id="reqFiles">' + attachList(v.attachments, { del: true, empty: 'ยังไม่มีไฟล์แนบ' }) + '</div></div></div></div>' +
      '<div id="overBudget" hidden>' +
      '<div class="alert warn" id="overText"></div>' +
          field('เหตุผลที่ต้องใช้เกินงบ (ถ้ามี — ผู้คุมงบใช้ประกอบการพิจารณา)', '<textarea name="requesterReason" rows="2">' + esc(v.requesterReason || '') + '</textarea>') +
      '</div></section>';

    const side = '<div class="card total-card"><h3 class="side-title">สรุปคำขอเบิก</h3><span class="muted">ยอดขอใช้ครั้งนี้ (รวม VAT)</span>' +
      '<div class="total-amount"><span id="sideTotal">0.00</span> <small>บาท</small></div>' +
      '<dl class="kv compact"><dt>วงเงินงบทั้งหมด</dt><dd>' + moneyCell(projUsage.approved) + '</dd>' +
      '<dt>ตัดงบแล้ว</dt><dd>' + moneyCell(projUsage.used) + '</dd>' +
      '<dt>จองไว้ (คำขออื่นที่ยังไม่ตัดงบ)</dt><dd>' + moneyCell(round2(projUsage.reserved - projOwn)) + '</dd>' +
      '<dt>งบคงเหลือก่อนขอ</dt><dd>' + moneyCell(projRemain) + '</dd>' +
      '<dt>ยอดที่ขอเบิกครั้งนี้</dt><dd id="sideReq">' + moneyCell(0) + '</dd>' +
      '<dt>ประมาณการคงเหลือหลังตัดงบสำเร็จ</dt><dd id="sideAfter">' + moneyCell(projRemain) + '</dd></dl>' +
      '<div class="actions side-actions">' +
      '<button class="btn primary tall" type="submit" data-action="send"' + '>' + (existing && existing.status === 'rejected' ? 'ส่งให้ผู้คุมงบตรวจสอบอีกครั้ง' : 'ส่งให้ผู้คุมงบตรวจสอบ') + '</button>' +
      '<a class="btn" data-back href="' + (existing ? '#/request/' + existing.id : '#/budget/' + b.id) + '">ยกเลิก</a></div>' +
      '</div>' +
      '<div class="card form-tip"><h3 class="side-title">คำแนะนำในการเบิก</h3><p class="tip-head">กรณีขอเกินงบประมาณ</p><p class="muted">' + (opex
          ? 'OPEX ขอเกินวงเงินของแต่ละ Item (หรืองบรวมทั้งโครงการ) ไม่ได้ — ถ้าไม่พอ ต้องขอเพิ่มงบ หรือให้ผู้คุมงบโยกงบก่อน'
          : 'CAPEX ขอเกินวงเงินรายการย่อยได้ โดยผู้คุมงบต้องใส่ Note แต่ห้ามเกินยอดคงเหลือของงบรวมโครงการ — ถ้าไม่พอ ต้องขอเพิ่มงบ / โยกงบก่อน') + '</p>' +
        '<p class="tip-head">หลาย Supplier ในรายการเดียว</p><p class="muted">กด "+ เพิ่ม Supplier" ใต้รายการ' + (opex ? ' เช่น ค่าแรงคนงานหลายคน' : '') + ' · Supplier ใหม่เลือก "+ เพิ่มชื่อใหม่…" ในช่อง Supplier</p>' +
        (isProject ? '<p class="tip-head">งบรวมทั้งโครงการ</p><p class="muted">ไม่มี Item ให้เลือก — แต่ละกลุ่มพิมพ์ชื่อรายการเอง</p>' : '') + '</div>';

    return '<div class="page-head"><div><h1>' + (existing ? 'แก้ไขคำขอ ' + esc(existing.no) : 'ขอเบิกใช้งบ') + '</h1>' +
      '<div class="page-sub">' + badge(b.type, TYPE_SHORT[b.type]) + ' ' + esc(b.code + ' ' + b.name) + '</div></div>' +
      '<div class="head-actions">' + (existing ? badge(existing.status, statusText(existing)) : badge('draft', 'แบบร่าง')) + '</div></div>' +
      (lastReject ? '<div class="alert error">เหตุผลที่ส่งกลับ: ' + esc(lastReject.comment) + '</div>' : '') +
      (dup ? '<div class="alert info">ทำซ้ำจากคำขอ <strong>' + esc(dup.no) + '</strong> — เพิ่ม ลด หรือแก้รายการและจำนวนเงินได้ · ได้เลขที่คำขอใหม่เมื่อส่ง · ไม่คัดลอกไฟล์แนบและ Memo · <a href="#/request/new/' + b.id + '">เริ่มใหม่โดยไม่คัดลอก</a></div>' : '') +
      '<div id="formError"></div>' +
      '<form id="requestForm" class="req-form" data-budget="' + b.id + '" data-request="' + esc(requestId || '') + '" data-remaining="' + projRemain + '">' +
      '<div class="detail-layout"><div class="detail-main form-main">' + general + itemsCard +
      '<div id="planWrap">' + planFieldset(existing ? existing.paymentPlan : dup && dup.paymentPlan, 3) + '</div>' +
      '</div><aside class="detail-side">' + side + '</aside></div></form>';
  }

  function planRow(x) {
    return '<tr><td class="line-no"></td>' +
      '<td><input name="planPct" type="number" min="0.01" max="100" step="0.01" class="right" value="' + esc(x.pct || '') + '" aria-label="% ของยอดรวม"></td>' +
      '<td class="num plan-amt">0.00</td>' +
      '<td><input name="planNote" value="' + esc(x.note || '') + '" placeholder="เช่น เมื่อส่งมอบเครื่อง / หลังติดตั้งแล้วเสร็จ" aria-label="เงื่อนไขของงวด"></td>' +
      '<td><button type="button" class="btn small bad" data-remove-plan title="ลบงวด">' + ICO.close + '</button></td></tr>';
  }

  /** เงื่อนไขการจ่าย (CAPEX): จ่ายครั้งเดียว หรือแบ่งเป็นงวดตาม % */
  function planFieldset(plan, stepNo) {
    const mode = plan && plan.mode === 'installments' ? 'installments' : 'single';
    const rows = mode === 'installments' ? plan.installments : [{}, {}];
    const opt2 = (value, title, sub) => '<label class="choice-opt"><input type="radio" name="payMode" value="' + value + '"' +
      (mode === value ? ' checked' : '') + '><span><strong>' + title + '</strong><small>' + sub + '</small></span></label>';
    return '<section class="card form-section"><div class="section-head"><h2 class="section-title"><span class="step">' + (stepNo || 3) + '</span>เงื่อนไขการจ่าย</h2></div><div class="choice">' +
      opt2('single', 'จ่ายครั้งเดียว', 'จ่ายเต็มจำนวนในงวดเดียว') +
      opt2('installments', 'แบ่งจ่ายเป็นงวด', 'กำหนด % ของแต่ละงวด รวมต้องได้ 100%') + '</div>' +
      '<div id="planBox"' + (mode === 'installments' ? '' : ' hidden') + '>' +
      '<div class="table-wrap"><table class="edit-table lines-table plan-table"><thead><tr><th style="width:3.5rem">งวด</th>' +
      '<th class="num req" style="width:9rem">% ของยอดรวม</th><th class="num" style="width:10rem">ยอดโดยประมาณ</th><th>เงื่อนไขของงวด</th><th style="width:3rem"></th></tr></thead>' +
      '<tbody id="planRows">' + rows.map(planRow).join('') + '</tbody>' +
      '<tfoot><tr><td class="right"><strong>รวม</strong></td><td class="num" id="planPctSum">0%</td><td class="num" id="planAmtSum">0.00</td>' +
      '<td><div class="plan-tools"><button type="button" class="btn small" id="addPlan">+ เพิ่มงวด</button><span class="muted">แบบสำเร็จรูป:</span>' +
      ['50,50', '40,60', '30,70', '30,40,30'].map((p) => '<button type="button" class="btn small" data-preset="' + p + '">' + p.replace(/,/g, '/') + '</button>').join('') +
      '</div></td><td></td></tr></tfoot></table></div></div>' +
      '<template id="planTpl">' + planRow({}) + '</template></section>';
  }

  function readPlan(form) {
    if (!form.querySelector('[name="payMode"]')) return null;
    const mode = form.querySelector('[name="payMode"]:checked').value;
    if (mode !== 'installments') return { mode: 'single', installments: [] };
    return {
      mode,
      installments: Array.from(form.querySelectorAll('#planRows tr')).map((tr) => ({
        pct: round2(tr.querySelector('[name="planPct"]').value),
        note: tr.querySelector('[name="planNote"]').value.trim()
      })).filter((x) => x.pct || x.note)
    };
  }

  /** บรรทัดรายการในฟอร์มขอเบิก และช่องเลือก Item ของบรรทัด (ในบรรทัดเอง หรือหัวกลุ่ม) */
  const lineTrs = (form) => Array.from(form.querySelectorAll('tr.line-row'));
  const rowField = (tr, name) => tr.querySelector('[name="' + name + '"]') || (tr.closest('.item-group') ? tr.closest('.item-group').querySelector('[name="' + name + '"]') : null);
  const rowItemSel = (tr) => rowField(tr, 'lnItem');
  const rowSupplier = (tr) => {
    const el = tr.querySelector('[name="lnSupplier"]');
    if (!el) return undefined;
    return el.value === SUP_NEW ? '' : canonSupplier(el.value);
  };

  /** อ่านบรรทัดจากตาราง (ข้ามบรรทัดว่าง) */
  function readLines(form, isCapex) {
    return lineTrs(form).map((tr) => {
      const before = round2(tr.querySelector('[name="lnAmount"]').value);
      const vat = tr.querySelector('[name="lnVat"]').checked ? round2(before * VAT_RATE) : 0;
      return {
        tr,
        itemId: isCapex ? form.elements.itemId.value : (rowItemSel(tr) || {}).value || '',
        category: rowField(tr, 'lnCat') ? rowField(tr, 'lnCat').value.trim() : undefined,
        description: tr.querySelector('[name="lnDesc"]').value.trim(),
        supplier: rowSupplier(tr),
        purpose: rowField(tr, 'grpPurpose') ? rowField(tr, 'grpPurpose').value.trim() : '',
        amountBeforeVat: before, vat, amount: round2(before + vat)
      };
    }).filter((l) => l.description || l.amountBeforeVat);
  }

  /** ยอดที่เกินคงเหลือ แยกตามรายการ: [{ item, remaining, amount }] */
  function overItems(form, b, lines, isCapex) {
    const remainingOf = (id) => {
      const sel = isCapex ? form.elements.itemId : form.querySelector('[name="lnItem"]');
      if (sel && sel.type === 'hidden') return Number(sel.dataset.remaining);
      const o = sel && Array.from(sel.options).find((x) => x.value === id);
      return o ? Number(o.dataset.remaining) : 0;
    };
    const byItem = {};
    lines.forEach((l) => { if (l.itemId) byItem[l.itemId] = round2((byItem[l.itemId] || 0) + l.amount); });
    return Object.keys(byItem).map((id) => ({ item: itemById(b, id), remaining: remainingOf(id), amount: byItem[id] }))
      .filter((x) => x.amount > x.remaining);
  }

  /**
   * ตรวจวงเงินของคำขอเบิก
   *   OPEX: เกินวงเงินต่อ Item ไม่ได้ (งบรวมทั้งโครงการ = เกินยอดคงเหลือรวมไม่ได้) — ต้องขอเพิ่มงบ / โยกงบก่อน
   *   CAPEX: เกินวงเงินต่อรายการได้ (ผู้คุมงบต้องใส่ Note) แต่ห้ามเกินยอดคงเหลือของงบรวม
   * คืน { block: [ข้อความที่ส่งไม่ได้], note: [ข้อความเตือน] }
   */
  function requestLimitIssues(form) {
    const b = budgetById(form.dataset.budget);
    const project = b.structure === 'project';
    const lines = readLines(form, project);
    const total = round2(lines.reduce((x, l) => x + l.amount, 0));
    const projRem = Number(form.dataset.remaining);
    const out = { block: [], note: [] };
    const overTotal = round2(total - projRem);
    const itemOver = !project ? overItems(form, b, lines, false) : [];
    if (b.type === 'CBS') {
      itemOver.forEach((x) => out.block.push('เกินวงเงินรายการ ' + (x.item ? x.item.code + ' ' + x.item.name : '') + ' อยู่ ' + money(round2(x.amount - x.remaining)) + ' บาท'));
      if (project && overTotal > 0) out.block.push('เกินวงเงินงบรวมทั้งโครงการ ' + money(overTotal) + ' บาท');
      if (!project && overTotal > 0 && !itemOver.length) out.block.push('เกินงบคงเหลือของโครงการ ' + money(overTotal) + ' บาท');
    } else {
      if (overTotal > 0) out.block.push('เกินงบคงเหลือของโครงการ ' + money(overTotal) + ' บาท');
      itemOver.forEach((x) => out.note.push('เกินงบรายการ ' + (x.item ? x.item.code : '') + ' อยู่ ' + money(round2(x.amount - x.remaining)) + ' บาท' + (overTotal > 0 ? '' : ' — ไม่เกินงบรวมของโครงการ ขอได้ แต่ผู้คุมงบต้องใส่ Note เมื่ออนุมัติ')));
    }
    return out;
  }

  function bindRequestForm() {
    const form = document.getElementById('requestForm');
    if (!form) return;
    const f = form.elements;
    const b = budgetById(form.dataset.budget);
    const perLine = b.structure !== 'project'; // เลือก Item ทีละบรรทัด (ใบเดียวหลาย Item)
    const isCapex = !perLine; // ชื่อเดิม: = งบรวมโครงการ (ใช้ f.itemId ที่ซ่อนไว้)
    const existing = form.dataset.request ? requestById(form.dataset.request) : null;
    let files = existing ? (existing.attachments || []).slice() : [];
    const fileInput = document.getElementById('reqFileInput');
    const showFiles = () => {
      document.getElementById('reqFiles').innerHTML = attachList(files, { del: true, empty: 'ยังไม่มีไฟล์' });
      form.dispatchEvent(new Event('change')); // ให้ตัวตรวจช่องที่ขาดคำนวณใหม่ (ต้องแนบไฟล์อย่างน้อย 1 ไฟล์)
    };
    if (fileInput) {
      fileInput.addEventListener('change', async (e) => {
        files = files.concat(await readFiles(e.target, 'request'));
        e.target.value = '';
        showFiles();
      });
      document.getElementById('reqFiles').addEventListener('click', (e) => {
        const del = e.target.closest('[data-att-del]');
        if (del) { files = files.filter((x) => x.id !== del.dataset.attDel); showFiles(); }
      });
    }
    const useType = () => (form.querySelector('[name="useType"]:checked') || {}).value;
    const syncType = () => {
      const t = useType();
      const payee = { prpo: 'Supplier ที่จะสั่งซื้อ (ถ้าทราบ)', advance: 'ผู้รับเงินทดรอง', reimburse: 'พนักงานผู้สำรองจ่าย', direct: 'Supplier ผู้รับเงิน' }[t];
      const pl = document.getElementById('payeeLabel');
      if (pl) pl.textContent = payee || 'Supplier / ผู้รับเงิน';
      if (f.payee) f.payee.required = t !== 'prpo';
      form.querySelectorAll('th[data-sup]').forEach((th) => {
        th.classList.toggle('req', t !== 'prpo');
        th.textContent = { prpo: 'Supplier (ถ้าทราบ)', advance: 'ผู้รับเงินทดรอง', reimburse: 'พนักงานผู้สำรองจ่าย' }[t] || 'Supplier';
      });
      const sub = document.getElementById('useTypeSub');
      if (sub && USE_TYPES[t]) sub.textContent = USE_TYPES[t].label + ': ' + USE_TYPES[t].cut;
      document.getElementById('planWrap').hidden = !(t === 'prpo' || t === 'direct');
    };
    form.querySelectorAll('[name="useType"]').forEach((el) => el.addEventListener('change', syncType));
    syncType();

    const update = () => {
      let sb = 0;
      let sv = 0;
      const groupsEl = form.querySelectorAll('.item-group');
      if (groupsEl.length) groupsEl.forEach((g) => g.querySelectorAll('tr.line-row').forEach((tr, i) => { tr.querySelector('.line-no').textContent = i + 1; }));
      lineTrs(form).forEach((tr, i) => {
        if (!groupsEl.length) tr.querySelector('.line-no').textContent = i + 1;
        const before = round2(tr.querySelector('[name="lnAmount"]').value);
        const vat = tr.querySelector('[name="lnVat"]').checked ? round2(before * VAT_RATE) : 0;
        tr.querySelector('.ln-total').textContent = money(before + vat);
        sb += before;
        sv += vat;
      });
      document.getElementById('sumBefore').textContent = money(sb);
      document.getElementById('sumVat').textContent = money(sv);
      document.getElementById('sumTotal').textContent = money(sb + sv);
      document.getElementById('sideTotal').textContent = money(sb + sv);
      document.getElementById('sideReq').innerHTML = moneyCell(round2(sb + sv));
      const after = round2(Number(form.dataset.remaining) - (sb + sv));
      const afterEl = document.getElementById('sideAfter');
      afterEl.innerHTML = moneyCell(after);
      const lim = requestLimitIssues(form);
      const box = document.getElementById('overBudget');
      const txt = document.getElementById('overText');
      box.hidden = !(lim.block.length || lim.note.length);
      txt.className = lim.block.length ? 'alert error' : 'alert warn';
      txt.innerHTML = lim.block.length
        ? lim.block.map(esc).join('<br>') + '<br><strong>ขอเกินวงเงินไม่ได้</strong> — ต้องขอเพิ่มงบ / ให้ผู้คุมงบโยกงบก่อน แล้วจึงขอเบิกได้'
        : lim.note.map(esc).join('<br>');
      const reason = box.querySelector('.field');
      if (reason) reason.hidden = !!lim.block.length || !lim.note.length;
    };
    const planRows = document.getElementById('planRows');
    const updatePlan = () => {
      if (!planRows) return;
      const mode = form.querySelector('[name="payMode"]:checked').value;
      document.getElementById('planBox').hidden = mode !== 'installments';
      const total = round2(readLines(form, isCapex).reduce((s, l) => s + l.amount, 0));
      const pcts = Array.from(planRows.rows).map((tr) => tr.querySelector('[name="planPct"]').value);
      const amts = planAmounts(total, pcts);
      Array.from(planRows.rows).forEach((tr, i) => {
        tr.querySelector('.line-no').textContent = i + 1;
        tr.querySelector('.plan-amt').textContent = money(amts[i]);
      });
      const sumPct = round2(pcts.reduce((s, p) => s + Number(p || 0), 0));
      const sumEl = document.getElementById('planPctSum');
      sumEl.textContent = sumPct + '%';
      sumEl.className = 'num ' + (sumPct === 100 ? 'pos' : 'neg');
      document.getElementById('planAmtSum').textContent = money(amts.reduce((s, x) => s + x, 0));
    };
    if (planRows) {
      document.getElementById('addPlan').addEventListener('click', () => {
        planRows.insertAdjacentHTML('beforeend', document.getElementById('planTpl').innerHTML);
        updatePlan();
      });
      form.querySelectorAll('[data-preset]').forEach((btn) => btn.addEventListener('click', () => {
        const pcts = btn.dataset.preset.split(',');
        const notes = Array.from(planRows.rows).map((tr) => tr.querySelector('[name="planNote"]').value);
        planRows.innerHTML = pcts.map((p, i) => planRow({ pct: p, note: notes[i] || '' })).join('');
        updatePlan();
      }));
      planRows.addEventListener('click', (e) => {
        if (e.target.matches('[data-remove-plan]') && planRows.rows.length > 1) {
          e.target.closest('tr').remove();
          updatePlan();
        }
      });
    }
    form.addEventListener('input', () => { update(); updatePlan(); });
    form.addEventListener('change', () => { update(); updatePlan(); });
    updatePlan();
    const groupsBox = document.getElementById('itemGroups');
    if (groupsBox) {
      const addGroup = () => {
        groupsBox.insertAdjacentHTML('beforeend', document.getElementById('groupTpl').innerHTML);
        syncType();
        update();
      };
      document.getElementById('addGroup').addEventListener('click', () => {
        addGroup();
        groupsBox.lastElementChild.querySelector('.item-group-head select').focus();
      });
      groupsBox.addEventListener('click', (e) => {
        const g = e.target.closest('.item-group');
        if (e.target.closest('[data-add-row]')) {
          g.querySelector('.group-rows').insertAdjacentHTML('beforeend', document.getElementById('supRowTpl').innerHTML);
          g.querySelector('.group-rows').lastElementChild.querySelector('[name="lnSupplier"]').focus();
          update();
        } else if (e.target.closest('[data-remove-group]')) {
          g.remove();
          if (!groupsBox.querySelector('.item-group')) addGroup();
          update();
        } else if (e.target.closest('[data-remove-line]')) {
          e.target.closest('tr').remove();
          if (!g.querySelector('tr.line-row')) g.remove();
          if (!groupsBox.querySelector('.item-group')) addGroup();
          update();
        }
      });
      // Supplier ใหม่: พิมพ์ชื่อ → เพิ่มเป็นตัวเลือกในทุกช่อง (บันทึกเข้าข้อมูลหลักเมื่อส่งคำขอ)
      groupsBox.addEventListener('change', (e) => {
        const sel = e.target.closest('select[name="lnSupplier"]');
        if (!sel || sel.value !== SUP_NEW) return;
        const name = canonSupplier(window.prompt('ชื่อ Supplier ใหม่') || '');
        if (!name) { sel.value = ''; return; }
        const addOpt = (el) => {
          if (Array.from(el.options).some((o) => o.value === name)) return;
          const o = document.createElement('option');
          o.value = name; o.textContent = name;
          el.insertBefore(o, el.querySelector('option[value="' + SUP_NEW + '"]'));
        };
        form.querySelectorAll('select[name="lnSupplier"]').forEach(addOpt);
        const tpl = document.getElementById('supRowTpl');
        tpl.content.querySelectorAll('select[name="lnSupplier"]').forEach(addOpt);
        document.getElementById('groupTpl').content.querySelectorAll('select[name="lnSupplier"]').forEach(addOpt);
        sel.value = name;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      });
    }
    update();

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const lines = readLines(form, isCapex);
      const errors = [];
      if (!useType()) errors.push('กรุณาเลือกประเภทการเบิกใช้งบ');
      if (f.payee && f.payee.required && !f.payee.value.trim()) errors.push('กรุณาระบุผู้รับเงิน');
      if (!lines.length) errors.push('กรุณาใส่รายการที่ขอเบิกอย่างน้อย 1 บรรทัด');
      requestLimitIssues(form).block.forEach((m) => errors.push(m + ' — ขอเกินวงเงินไม่ได้ ต้องขอเพิ่มงบ / ให้ผู้คุมงบโยกงบก่อน'));
      if (!files.length) errors.push('กรุณาแนบเอกสารประกอบอย่างน้อย 1 ไฟล์');
      if (f.deliveryDate && !f.deliveryDate.value) errors.push('กรุณาระบุวันที่ส่งมอบ/วางบิล');
      if (f.payDueDate && !f.payDueDate.value) errors.push('กรุณาระบุวันที่กำหนดจ่ายเงิน');
      lines.forEach((l, i) => {
        const no = 'บรรทัดที่ ' + (lineTrs(form).indexOf(l.tr) + 1) + ': ';
        if (perLine && !l.itemId) errors.push(no + (b.type === 'CAPEX' ? 'กรุณาเลือกรายการย่อย (Item No.)' : 'กรุณาเลือกรายการต้นทุน'));
        if (l.category === '') errors.push(no + 'กรุณาพิมพ์ชื่อรายการ');
        if (!l.description) errors.push(no + 'กรุณาระบุรายการ');
        if (!(l.amountBeforeVat > 0)) errors.push(no + 'จำนวนเงินต้องมากกว่า 0');
        if (l.supplier !== undefined && useType() !== 'prpo' && !l.supplier) errors.push(no + 'กรุณาระบุ Supplier');
        if (rowField(l.tr, 'grpPurpose') && !l.purpose) errors.push(no + 'กรุณาระบุวัตถุประสงค์ของรายการ');
      });
      const plan = useType() === 'prpo' || useType() === 'direct' ? readPlan(form) : { mode: 'single', installments: [] };
      if (plan && plan.mode === 'installments') {
        const sumPct = round2(plan.installments.reduce((s, x) => s + x.pct, 0));
        if (plan.installments.length < 2) errors.push('แบ่งจ่ายเป็นงวดต้องมีอย่างน้อย 2 งวด');
        if (plan.installments.some((x) => !(x.pct > 0))) errors.push('กรุณาระบุ % ของทุกงวด');
        if (sumPct !== 100) errors.push('เปอร์เซ็นต์รวมของทุกงวดต้องเท่ากับ 100% (ตอนนี้ ' + sumPct + '%)');
      }
      if (errors.length) { showErrors(errors); return; }

      const now = new Date().toISOString();
      const clean = lines.map((l) => Object.assign({ itemId: l.itemId, description: l.description, amountBeforeVat: l.amountBeforeVat, vat: l.vat, amount: l.amount },
        l.category !== undefined ? { category: l.category } : {}, l.investor !== undefined ? { investor: l.investor } : {}, l.supplier ? { supplier: l.supplier } : {}, l.purpose ? { purpose: l.purpose } : {}));
      const fields = {
        itemId: isCapex ? f.itemId.value : (clean[0] || {}).itemId,
        lines: clean,
        payee: (f.payee ? f.payee.value.trim() : '') || ((names) => (names.length > 3 ? 'Supplier ' + names.length + ' ราย (ดูรายการ)' : names.join(', ')))(uniq(clean.map((l) => l.supplier).filter(Boolean))),
        poNo: 'N/A',
        amountBeforeVat: round2(clean.reduce((s, l) => s + l.amountBeforeVat, 0)),
        vat: round2(clean.reduce((s, l) => s + l.vat, 0)),
        amount: round2(clean.reduce((s, l) => s + l.amount, 0))
      };
      fields.purpose = uniq(clean.map((l) => l.purpose).filter(Boolean)).join(' · ');
      if (f.deliveryDate) fields.deliveryDate = f.deliveryDate.value;
      if (f.payDueDate) fields.payDueDate = f.payDueDate.value;
      clean.forEach((l) => { if (l.supplier) rememberSupplier(l.supplier); });
      fields.memoBackground = f.memoBackground ? f.memoBackground.value.trim() : '';
      fields.useType = useType();
      fields.paymentPlan = plan;
      fields.paymentTerms = planText({ paymentPlan: plan });
      fields.payments = [];
      fields.cuts = [];
      fields.attachments = files;
      const reasonBox = document.querySelector('#overBudget .field');
      fields.requesterReason = f.requesterReason && !document.getElementById('overBudget').hidden && reasonBox && !reasonBox.hidden ? f.requesterReason.value.trim() : '';

      let r;
      if (existing) {
        // แก้ไขแล้วส่งใหม่: เก็บผลตรวจสอบรอบก่อนไว้เป็นประวัติ
        r = existing;
        if (existing.status === 'rejected') r.history = (r.history || []).concat(r.steps);
        Object.assign(r, fields, { status: 'pending', steps: stepsFor(b), resubmittedAt: now });
      } else {
        r = Object.assign({
          id: nextId('r'), no: nextReqNo(b.company), budgetId: b.id, type: b.type,
          requesterId: b.ownerId || me().id, createdAt: now, status: 'pending', steps: stepsFor(b), history: [], events: []
        }, isProxy() && b.ownerId !== me().id ? { proxyBy: me().id } : {}, fields);
        db.requests.push(r);
      }
      addEvent(r, existing ? 'แก้ไขและส่งใหม่' : 'ส่งขอเบิกใช้งบ (' + USE_TYPES[r.useType].short + ')', '');

      if (!r.steps.length) {
        issueDocument(r, b, now);
        setFlash('success', 'จัดทำเอกสารเรียบร้อย เลขที่ ' + r.docNo + (r.overBudget ? ' (ใช้เกินงบ — บันทึกเหตุผลแล้ว)' : ''));
      } else {
        setFlash('success', (existing ? 'ส่งคำขอ ' + r.no + ' อีกครั้ง' : 'ส่งคำขอ ' + r.no) + ' เรียบร้อยแล้ว รอผู้คุมงบตรวจสอบ');
      }
      save();
      go('#/request/' + r.id);
    });
  }

  function issueDocument(r, b, at) {
    r.status = 'approved';
    r.approvedAt = at;
    r.docNo = nextDocNo(r, b, at);
    // กฎตัดงบ (cutRule 2): PR/PO = จัดซื้อบันทึก PO · เงินทดรอง = ผู้คุมงบอนุมัติ = จ่ายเงินทดรอง แล้ว Business/ธุรการเคลียร์ตามใบเสร็จ ·
    // สำรองจ่าย / จ่ายตรง Supplier = ตัดงบและปิดยอดทันทีด้วยยอดที่อนุมัติ (ไม่ต้องให้ผู้ใดบันทึกอีก)
    r.cutRule = 2;
    const nowIso = new Date().toISOString();
    if (r.useType === 'advance') {
      r.advance = { date: nowIso.slice(0, 10), amount: r.amount, by: me().id, at: nowIso, auto: true };
      addEvent(r, 'จ่ายเงินทดรอง (ผู้คุมงบอนุมัติ)', money(r.amount) + ' บาท — รอ Business / ธุรการส่งหลักฐานเคลียร์ให้ผู้คุมงบตรวจ');
    } else if (r.useType === 'reimburse' || r.useType === 'direct') {
      const kind = CUT_FOR_TYPE[r.useType];
      r.cuts = (r.cuts || []).concat({ id: nextId('x'), kind, date: nowIso.slice(0, 10), amount: r.amount, note: 'ตัดงบอัตโนมัติเมื่อผู้คุมงบตรวจผ่าน', by: me().id, at: nowIso, attachments: [], asset: 0, expense: 0, ref: '', auto: true });
      addEvent(r, 'ตัดงบอัตโนมัติ (' + CUT_KIND[kind] + ')', money(r.amount) + ' บาท');
      closeRequest(r, 'ตัดงบและปิดยอดอัตโนมัติเมื่อผู้คุมงบตรวจผ่าน');
    }
    if (r.type === 'CBS') {
      // GL ตั้งต้นจากรายการต้นทุน (งบรวมทั้งโครงการ: จากหมวดค่าใช้จ่าย)
      r.lines.forEach((l) => {
        const g = lineGl(b, Object.assign({}, l, { glCode: '' }));
        l.glCode = g.code;
        l.glName = g.name;
      });
    }
  }

  // ---------------------------------------------------------------- request lists

  /** Item ที่คำขอนี้ใช้ (ใบเดียวใช้ได้หลาย Item ทั้ง CAPEX และ OPEX) */
  const reqItems = (b, r) => reqItemIds(r).map((id) => itemById(b, id)).filter(Boolean);
  function itemCodesCell(b, r) {
    const items = reqItems(b, r);
    if (!items.length) return '-';
    if (items.length === 1) return '<span class="nowrap">' + esc(items[0].code) + '</span><div class="muted">' + esc(items[0].name) + '</div>';
    return esc(items.map((i) => i.code).join(', ')) + '<div class="muted">' + items.length + ' รายการ</div>';
  }

  function requestTable(list, showBudget) {
    if (!list.length) return '<div class="card empty">ยังไม่มีคำขอเบิกใช้งบ</div>';
    list = list.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return '<div class="table-wrap"><table><thead><tr><th>เลขที่คำขอ</th>' +
      (showBudget ? '<th>งบ</th>' : '') +
      '<th>รายการ</th><th>รายละเอียด</th><th>ผู้ขอ</th><th class="num">จำนวนเงิน</th><th>สถานะ</th><th>เอกสาร</th></tr></thead><tbody>' +
      list.map((r) => {
        const b = budgetById(r.budgetId);
        const step = currentStep(r);
        return '<tr><td class="nowrap"><a href="#/request/' + r.id + '">' + esc(r.no) + '</a><div class="muted">' + fmtDate(r.createdAt) + '</div></td>' +
          (showBudget ? '<td>' + badge(r.type, TYPE_SHORT[r.type]) + ' ' + esc(b ? b.code : '-') + (r.useType && USE_TYPES[r.useType] ? '<div class="muted">' + esc(USE_TYPES[r.useType].short) + '</div>' : '') + '</td>' : '') +
          '<td>' + itemCodesCell(b, r) + '</td>' +
          '<td>' + esc(reqSummary(r)) + (r.overBudget ? ' <span class="badge rejected">เกินงบ</span>' : '') + '</td>' +
          '<td class="nowrap">' + esc(userName(r.requesterId)) + '</td>' +
          '<td class="num">' + money(r.amount) +
          ((r.status === 'approved' || r.status === 'closed') ? '<div class="muted">ตัดงบ ' + money(cutTotal(r)) + '</div>' : '') + '</td>' +
          '<td>' + badge(r.status, statusText(r)) + (needsPO(r) ? '<div class="muted">รอจัดซื้อออก PO</div>' : needsPoClose(r) ? '<div class="muted">บันทึก PO แล้ว · รอปิดยอด</div>' : '') +
          '</td>' +
          '<td class="nowrap">' + (!r.docNo ? '-' : r.status === 'cancelled' ? '<s>' + esc(r.docNo) + '</s> <span class="muted">(ยกเลิก)</span>'
            : '<a href="#/doc/' + r.id + '">' + esc(r.docNo) + '</a>') + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  function viewRequests() {
    const u = me();
    const list = canViewAll() ? db.requests.filter(reqScoped) : db.requests.filter((r) => r.requesterId === u.id || proxyOf(budgetById(r.budgetId)) || deptSees(budgetById(r.budgetId)));
    return '<div class="page-head"><h1>' + 'รายการเบิกใช้งบ' + '</h1></div>' + takeFlash() + requestTable(list, true);
  }


  // ---------------------------------------------------------------- request detail

  function linesTable(b, r, withGl) {
    const isCapex = r.type === 'CAPEX';
    const withCat = r.lines.some((l) => l.category !== undefined);
    const withSup = r.lines.some((l) => l.supplier);
    const withItem = !withCat && b.structure !== 'project';
    return '<div class="table-wrap"><table><thead><tr><th style="width:2.5rem">#</th>' +
      (withCat ? '<th>รายการ</th>' : withItem ? '<th>' + (isCapex ? 'รายการย่อย (Item No.)' : 'รายการต้นทุน') + '</th>' : '') + (withGl ? '<th>GL</th>' : '') +
      (withSup ? '<th>Supplier</th>' : '') + '<th>' + (isCapex ? 'รายการที่ซื้อ / จ่าย' : 'รายละเอียด') + '</th><th class="num">ก่อน VAT</th><th class="num">VAT 7%</th><th class="num">รวม</th></tr></thead><tbody>' +
      r.lines.map((l, i) => {
        const it = itemById(b, l.itemId) || {};
        return '<tr><td>' + (i + 1) + '</td>' +
          (withCat ? '<td>' + esc(l.category || '-') + '</td>' : withItem ? '<td>' + esc(it.code) + '<div class="muted">' + esc(it.name) + '</div></td>' : '') +
          (withGl ? '<td>' + esc(lineGl(b, l).code || '-') + '<div class="muted">' + esc(lineGl(b, l).code ? lineGl(b, l).name : 'รอบัญชีใส่ GL') + '</div></td>' : '') +
          (withSup ? '<td>' + esc(l.supplier || '-') + '</td>' : '') +
          '<td>' + esc(l.description) + '</td><td class="num">' + money(l.amountBeforeVat) + '</td><td class="num">' + money(l.vat) +
          '</td><td class="num">' + money(l.amount) + '</td></tr>';
      }).join('') + '</tbody><tfoot><tr><td colspan="' + (2 + (withSup ? 1 : 0) + (withCat || withItem ? 1 : 0) + (withGl ? 1 : 0)) + '" class="right"><strong>รวม</strong></td>' +
      '<td class="num">' + money(r.amountBeforeVat) + '</td><td class="num">' + money(r.vat) + '</td><td class="num"><strong>' + money(r.amount) + '</strong></td></tr></tfoot></table></div>';
  }

  /**
   * ยอดที่เกินงบรายการ / เกินงบคงเหลือของโครงการ (คำขอที่รออยู่ไม่นับตัวเองซ้ำ)
   * items = รายการที่เกิน (ใบ OPEX มีได้หลายรายการต้นทุน) · item = ยอดเกินรวมของรายการเหล่านั้น
   */
  function capexOver(r) {
    const b = budgetById(r.budgetId);
    const own = isReserving(r) ? r.amount : 0;
    const projRem = round2(usage(b).remaining + own);
    const items = [];
    if (b.structure !== 'project') {
      // ตรวจทุก Item ที่มีวงเงินในสายของแต่ละบรรทัด (เช่น Item ย่อยที่กำหนดวงเงิน และ Item หลัก)
      const seen = new Set();
      reqItemIds(r).forEach((id) => {
        let it = itemById(b, id);
        while (it) {
          if (hasOwnBudget(b, it) && !seen.has(it.id)) {
            seen.add(it.id);
            const amt = linesAmount(r, leafIdsUnder(b, it));
            const rem = round2(usage(b, it.id).remaining + (isReserving(r) ? amt : 0));
            if (amt > rem) items.push({ item: it, remaining: rem, over: round2(amt - rem), root: rootOf(b, it) });
          }
          it = b.type === 'CBS' ? parentOf(b, it) : null;
        }
      });
    }
    // ยอดเกินรวม: แต่ละสาย (Item หลัก) นับค่าสูงสุดของสายนั้น แล้วรวมทุกสาย
    const perRoot = {};
    items.forEach((x) => { perRoot[x.root.id] = Math.max(perRoot[x.root.id] || 0, x.over); });
    const itemRem = items.length === 1 ? items[0].remaining : projRem;
    return { itemRem, projRem, items, item: round2(Object.values(perRoot).reduce((x, i) => x + i, 0)), project: Math.max(0, round2(r.amount - projRem)) };
  }

  const CUT_KIND = { po: 'ใบสั่งซื้อ (PO)', clear: 'เคลียร์เงินทดรอง', reimburse: 'จ่ายคืนพนักงาน', payment: 'จ่ายเงิน Supplier' };
  const CUT_FOR_TYPE = { prpo: 'po', advance: 'clear', reimburse: 'reimburse', direct: 'payment' };
  /** ประเภทที่บันทึกครั้งเดียวแล้วปิดยอดทันที (ยอดจริงชัดเจนจากใบเสร็จ) · PO ไม่อยู่ในนี้: จัดซื้อบันทึก PO ได้หลายรายการ (ตัดงบตามยอดที่ลง ยังไม่ปิดยอด) แล้วกด "ปิดยอด" แยกต่างหาก */
  const CUT_CLOSES = { clear: true, reimburse: true };
  const cutPerm = (r) => (r.useType === 'prpo' ? 'po.record' : 'cut.record');

  /** ส่วนหลักฐานเคลียร์เงินทดรอง (กฎใหม่): สถานะ + ข้อมูลที่ Business แจ้ง + ฟอร์มส่ง / ปุ่มตรวจของผู้คุมงบ */
  function clearStatusHtml(r) {
    const cl = r.clearing || null;
    const st = clearStatus(r);
    const mine = isRequesterOrProxy(r);
    const ctl = can('cut.record');
    const info = cl ? '<dl class="kv"><dt>ยอดที่ใช้จริง</dt><dd>' + money(cl.amount) + ' บาท</dd><dt>วันที่เคลียร์</dt><dd>' + fmtDay(cl.date) + '</dd>' +
      '<dt>เลขที่ใบเสร็จ</dt><dd>' + esc(cl.ref || '-') + '</dd><dt>ผู้ส่ง</dt><dd>' + esc(userName(cl.by)) + ' · ' + fmtDate(cl.at) + '</dd>' +
      (cl.note ? '<dt>หมายเหตุ</dt><dd>' + esc(cl.note) + '</dd>' : '') + '</dl>' + attachList(cl.attachments, { empty: 'ไม่มีหลักฐานแนบ' }) : '';
    let h = '';
    if (st === 'pending') {
      h += '<div class="alert info">ส่งหลักฐานเคลียร์เงินทดรองแล้ว — รอผู้คุมงบตรวจ (ตรวจผ่านแล้วงบจะถูกตัดตามยอดที่แจ้ง และปิดยอด)</div>' + info;
      if (ctl) {
        h += '<form id="clearReviewForm" class="cut-form" data-id="' + r.id + '"><h3>ตรวจหลักฐานเคลียร์เงินทดรอง</h3>' +
          '<p class="muted small-note">ผู้คุมงบแก้ยอดไม่ได้ — ตรวจหลักฐานให้ตรงกับยอดที่ Business แจ้ง ถ้าไม่ตรงให้ส่งกลับพร้อมเหตุผล</p>' +
          '<label class="field"><span>เหตุผล (จำเป็นเมื่อส่งกลับ)</span><input name="reason"></label>' +
          '<div class="actions"><button class="btn ok" type="submit" data-act="approve">ตรวจผ่าน — ตัดงบ ' + money(cl.amount) + ' บาท และปิดยอด</button>' +
          '<button class="btn bad" type="submit" data-act="return">ส่งกลับให้ Business แก้</button></div></form>';
      }
      return h;
    }
    if (st === 'returned') {
      h += '<div class="alert warn">ผู้คุมงบส่งหลักฐานเคลียร์กลับให้แก้ไข: ' + esc(cl.returnReason || '-') + '</div>' + info;
    } else if (mine) {
      h += '<div class="alert warn">รอ ' + esc(userName(r.requesterId)) + ' (หรือธุรการ) เคลียร์เงินทดรอง — กรอกยอดที่ใช้จริง แนบใบเสร็จ / หลักฐาน แล้วส่งให้ผู้คุมงบตรวจ งบจะถูกตัดหลังผู้คุมงบตรวจผ่าน</div>';
    } else {
      h += '<div class="alert info">รอ ' + esc(userName(r.requesterId)) + ' (หรือธุรการ) ส่งหลักฐานเคลียร์เงินทดรองให้ผู้คุมงบตรวจ</div>';
    }
    if (mine) {
      const v = cl || {};
      h += '<form id="clearForm" class="cut-form" data-id="' + r.id + '"><h3>ส่งหลักฐานเคลียร์เงินทดรอง (ให้ผู้คุมงบตรวจก่อนตัดงบ)</h3><div class="row">' +
        '<label class="field"><span>เลขที่ใบเสร็จ / ใบแจ้งหนี้</span><input name="ref" value="' + esc(v.ref || '') + '"></label>' +
        '<label class="field"><span>วันที่เคลียร์</span><input name="date" type="date" required value="' + esc(v.date || today()) + '"></label>' +
        '<label class="field"><span>ยอดใช้จริงตามใบเสร็จ (รวม VAT)</span><input name="amount" type="number" min="0.01" step="0.01" class="right" required value="' + (v.amount || '') + '"></label></div>' +
        '<label class="field"><span>หมายเหตุ (จำเป็นถ้ายอดเกินที่ขอ)</span><input name="note" value="' + esc(v.note || '') + '"></label>' +
        // ส่งครั้งแรก = บังคับแนบ (มี *) · ส่งใหม่หลังถูกส่งกลับ ไฟล์เดิมยังใช้ได้ จึงแนบใหม่เฉพาะเมื่อต้องการเปลี่ยน
        '<div class="field' + (cl && (cl.attachments || []).length ? '' : ' req') + '"><span>แนบหลักฐาน ใบเสร็จ / ใบกำกับภาษี</span><input type="file" name="files" accept="application/pdf,image/png,image/jpeg" multiple></div>' +
        (cl && (cl.attachments || []).length ? '<p class="muted small-note">ไฟล์เดิมที่แนบไว้ยังอยู่ — แนบเพิ่มได้ ถ้าต้องการเปลี่ยนไฟล์ให้ส่งไฟล์ใหม่ทับ (ไฟล์ใหม่จะใช้แทนไฟล์เดิมทั้งหมด)</p>' : '') +
        '<div class="actions"><button class="btn primary" type="submit">' + (st === 'returned' ? 'ส่งหลักฐานใหม่ให้ผู้คุมงบตรวจ' : 'ส่งหลักฐานให้ผู้คุมงบตรวจ') + '</button></div></form>';
    }
    return h;
  }

  /** การตัดงบของใบเบิกใช้งบ CAPEX ตามประเภท */
  function cutPanel(r) {
    const t = r.useType || 'direct';
    const kind = CUT_FOR_TYPE[t];
    const closed = r.status === 'closed';
    const cut = cutTotal(r);
    // กฎใหม่: เงินทดรองเคลียร์โดย Business / ธุรการ (ผู้ขอ) · กฎเก่า / PR-PO ใช้สิทธิ์เดิม
    const clearByBusiness = r.cutRule === 2 && t === 'advance';
    const canCut = !closed && !clearByBusiness && can(cutPerm(r)) && (t !== 'advance' || r.advance);
    let html = '<h2>การตัดงบ · ' + esc(USE_TYPES[t].label) + '</h2><section class="card cut-card">' +
      '<p class="muted small-note" style="margin:0 0 var(--s-3)">' + esc(USE_TYPES[t].cut) + ' · ผู้บันทึก: ' + esc(USE_TYPES[t].who) + '</p>' +
      '<div class="cut-summary"><div><span>ขอไว้</span><strong>' + money(r.amount) + '</strong></div>' +
      '<div><span>ตัดงบแล้ว</span><strong>' + money(cut) + '</strong></div>' +
      '<div><span>' + (closed ? 'คืนเข้างบ' : 'ยังจองไว้') + '</span><strong>' + money(closed ? r.closed.returned : Math.max(0, round2(r.amount - cut))) + '</strong></div></div>';
    if (cut > r.amount) html += '<div class="alert warn">ยอดจริงเกินที่ขอ ' + money(round2(cut - r.amount)) + ' บาท</div>';
    // PR/PO: บันทึก PO หลายรายการได้ (ตัดงบตามยอดที่ลง ยังไม่ปิดยอด) แล้วปิดยอดแยกต่างหาก · แบ่งจ่ายเป็นงวด = ตารางสถานะการลงยอดรายงวด
    const ins = poInstStatus(r);
    const poN = (r.cuts || []).filter((c) => c.kind === 'po').length;
    if (t === 'prpo' && !closed && poN) {
      html += '<p class="cut-step">บันทึก PO แล้ว ' + poN + ' รายการ (ตัดงบแล้ว ' + money(cut) + ' บาท) — ยังบันทึก PO เพิ่มได้ · เมื่อบันทึกครบแล้วให้กด "ปิดยอด" ด้านล่าง (ปิดแล้วบันทึกเพิ่มไม่ได้)</p>';
    }
    if (ins.length) {
      const sum = (k) => round2(ins.reduce((x, i) => x + i[k], 0));
      html += '<p class="muted small-note" style="margin:0 0 var(--s-2)"><strong>สถานะการลงยอด PO รายงวด</strong> — แบ่งจ่าย ' + ins.length + ' งวด · ปิดยอดได้เมื่อทุกงวดมี PO อย่างน้อย 1 รายการ</p>' +
        '<div class="table-wrap"><table id="instStatus"><thead><tr><th>งวดที่</th><th class="num">%</th><th class="num">ยอดตามแผน</th><th class="num">ยอด PO ที่ลงแล้ว</th><th>สถานะ</th></tr></thead><tbody>' +
        ins.map((x) => '<tr><td class="nowrap">งวดที่ ' + x.no + (x.note ? '<div class="muted">' + esc(x.note) + '</div>' : '') + '</td><td class="num">' + x.pct + '%</td><td class="num">' + money(x.plan) + '</td>' +
          '<td class="num">' + (x.n ? money(x.amount) + '<div class="muted">' + x.n + ' รายการ</div>' : '-') + '</td>' +
          '<td>' + (x.n ? badge('approved', 'ลงแล้ว') : badge('pending', 'ยังไม่ลง')) + '</td></tr>').join('') +
        '</tbody><tfoot><tr><td><strong>รวม</strong></td><td class="num">' + round2(ins.reduce((x, i) => x + Number(i.pct || 0), 0)) + '%</td><td class="num">' + money(sum('plan')) + '</td><td class="num">' + money(sum('amount')) + '</td>' +
        '<td>ลงแล้ว ' + ins.filter((x) => x.n).length + ' / ' + ins.length + ' งวด</td></tr></tfoot></table></div>';
    }

    if (t === 'advance') {
      if (r.advance) {
        html += '<p class="cut-step done">' + ICO.check + ' จ่ายเงินทดรองแล้ว ' + money(r.advance.amount) + ' บาท · ' + fmtDay(r.advance.date) + ' · ' + esc(userName(r.advance.by)) + (r.advance.auto ? ' (ผู้คุมงบอนุมัติ = จ่ายเงินทดรอง)' : '') + '</p>' +
          (clearByBusiness && !closed ? clearStatusHtml(r) : '');
      } else if (!closed && can('cut.record')) {
        html += '<form id="advForm" class="cut-form" data-id="' + r.id + '"><h3>ขั้นที่ 1: จ่ายเงินทดรอง</h3><div class="row">' +
          '<label class="field"><span>วันที่จ่าย</span><input name="date" type="date" required value="' + today() + '"></label>' +
          '<label class="field"><span>ยอดเงินทดรอง (บาท)</span><input name="amount" type="number" min="0.01" step="0.01" class="right" required value="' + r.amount + '"></label></div>' +
          '<p class="muted small-note">จ่ายเงินทดรองยังไม่ตัดงบ — ตัดงบเมื่อเคลียร์ตามใบเสร็จ</p>' +
          '<div class="actions"><button class="btn primary" type="submit">บันทึกการจ่ายเงินทดรอง</button></div></form>';
      } else {
        html += '<p class="cut-step">รอผู้คุมงบจ่ายเงินทดรอง</p>';
      }
    }

    if ((r.cuts || []).length) {
      const ownPo = (c) => !closed && c.kind === 'po' && c.by === me().id && can('po.record');
      const anyOwn = r.cuts.some(ownPo);
      html += '<div class="table-wrap"><table><thead><tr><th>วันที่</th><th>รายการ</th><th>เลขที่อ้างอิง</th><th class="num">ยอด (รวม VAT)</th><th>ไฟล์</th><th>ผู้บันทึก</th>' + (anyOwn ? '<th></th>' : '') + '</tr></thead><tbody>' +
        r.cuts.map((c) => '<tr><td class="nowrap">' + fmtDay(c.date) + '</td><td>' + esc(CUT_KIND[c.kind] || c.kind) +
          (c.kind === 'po' && c.inst ? '<div class="muted">งวดที่ ' + esc(c.inst) + '</div>' : '') +
          (c.asset || c.expense ? '<div class="muted">Asset ' + money(c.asset || 0) + ' · Expense ' + money(c.expense || 0) + '</div>' : '') +
          (c.note ? '<div class="muted">' + esc(c.note) + '</div>' : '') + '</td>' +
          '<td>' + (c.prNo ? 'PR ' + esc(c.prNo) + '<br>' : '') + (c.poNo ? 'PO ' + esc(c.poNo) : esc(c.ref || '-')) + '</td>' +
          '<td class="num">' + money(c.amount) + '</td><td>' + ((c.attachments || []).length ? attachList(c.attachments) : '<span class="muted">-</span>') + '</td>' +
          '<td class="nowrap">' + esc(userName(c.by)) + (c.editedAt ? '<div class="muted">แก้ไข ' + fmtDate(c.editedAt) + '</div>' : '') + '</td>' +
          (anyOwn ? '<td class="nowrap">' + (ownPo(c) ? '<button type="button" class="btn small" data-cut-edit="' + esc(c.id) + '">แก้ไข</button> <button type="button" class="btn small bad" data-cut-del="' + esc(c.id) + '">ลบ</button>' : '') + '</td>' : '') +
          '</tr>').join('') + '</tbody></table></div>';
    } else if (!(t === 'advance' && !r.advance)) {
      html += '<p class="muted">ยังไม่มีการตัดงบ' + (t === 'prpo' ? ' — รอจัดซื้อบันทึก PO' : '') + '</p>';
    }

    if (canCut) {
      const isPo = kind === 'po';
      const left = Math.max(0, round2(r.amount - cut));
      const title = { po: 'ขั้นที่ 1: บันทึก PR / PO (ตัดงบตามยอด PO · ยังไม่ปิดยอด)', clear: 'ขั้นที่ 2: เคลียร์เงินทดรอง (ตัดงบตามใบเสร็จและปิดยอด)', reimburse: 'จ่ายคืนพนักงาน (ตัดงบตามใบเสร็จและปิดยอด)', payment: 'บันทึกการจ่ายเงิน Supplier' }[kind];
      html += '<form id="cutForm" class="cut-form" data-id="' + r.id + '" data-kind="' + kind + '"><h3>' + title + '</h3><div class="row">' +
        (isPo ? '<label class="field"><span>เลขที่ PR</span><input name="prNo" required></label><label class="field"><span>เลขที่ PO</span><input name="poNo" required></label>' +
          (ins.length ? '<label class="field"><span>งวดที่</span><div class="select-wrap"><select name="inst" required><option value="">— เลือกงวด —</option>' +
            ins.map((x) => '<option value="' + x.no + '" data-plan="' + x.plan + '">งวดที่ ' + x.no + ' · ' + x.pct + '% · ' + money(x.plan) + ' บาท' + (x.n ? ' (ลงแล้ว)' : '') + '</option>').join('') + '</select></div></label>' : '')
          : '<label class="field"><span>เลขที่ใบเสร็จ / ใบแจ้งหนี้</span><input name="ref"></label>') +
        '<label class="field"><span>' + (isPo ? 'วันที่ PO' : 'วันที่จ่าย') + '</span><input name="date" type="date" required value="' + today() + '"></label>' +
        '<label class="field"><span>' + (isPo ? 'ยอด PO (รวม VAT)' : kind === 'clear' ? 'ยอดใช้จริงตามใบเสร็จ' : 'ยอดจ่าย (รวม VAT)') + '</span>' +
        '<input name="amount" type="number" min="0.01" step="0.01" class="right" required value="' + (ins.length ? '' : left || '') + '"></label></div>' +
        (isPo || r.type !== 'CAPEX' || clearByBusiness ? '' : '<div class="row"><label class="field"><span>Asset (บัญชี — ไม่บังคับ)</span><input name="asset" type="number" min="0" step="0.01" class="right"></label>' +
          '<label class="field"><span>Expenses (บัญชี — ไม่บังคับ)</span><input name="expense" type="number" min="0" step="0.01" class="right"></label></div>') +
        '<label class="field"><span>หมายเหตุ (จำเป็นถ้ายอดรวมเกินที่ขอ)</span><input name="note"></label>' +
        '<div class="field' + (isPo ? ' req' : '') + '" data-file-field><span>แนบไฟล์ ' + (isPo ? 'PO' : 'ใบเสร็จ / หลักฐานการจ่าย') + '</span><input type="file" name="files" accept="application/pdf,image/png,image/jpeg" multiple></div>' +
        (isPo ? '<p class="muted small-note">บันทึกแล้วระบบตัดงบตามยอดนี้ แต่<strong>ยังไม่ปิดยอด</strong> — บันทึก PO เพิ่มได้ (ก่อนปิดยอด)' + (ins.length ? ' · ยอด PO ตั้งต้นเป็นยอดตามแผนของงวดที่เลือก แก้ได้ถ้า PO จริงต่างจากแผน' : '') + ' · ปิดยอดที่ฟอร์ม "ขั้นที่ 2" ด้านล่าง</p>' : '') +
        '<div class="actions"><button class="btn primary" type="submit">' + (CUT_CLOSES[kind] ? 'บันทึกและปิดยอด' : 'บันทึก') + '</button></div></form>';
    }
    if (!closed && (cut > 0 || t === 'prpo') && !CUT_CLOSES[kind] && (can(cutPerm(r)) || can('cut.record'))) {
      const poMiss = t === 'prpo' ? poCloseMissing(r) : [];
      html += '<form id="closeForm" class="cut-form" data-id="' + r.id + '"><h3>' + (t === 'prpo' ? 'ขั้นที่ 2: ' : '') + 'ยืนยันยอดจริงและปิดยอด</h3>' +
        '<p class="muted small-note">' + (t === 'prpo'
          ? (cut ? 'ปิดแล้วจะคืนส่วนต่าง ' + money(Math.max(0, round2(r.amount - cut))) + ' บาทเข้างบ และบันทึก PO เพิ่มไม่ได้อีก' : 'ปิดแล้วบันทึก PO เพิ่มไม่ได้อีก') +
            ' · ปิดยอดได้เมื่อมี PO อย่างน้อย 1 รายการ' + (ins.length ? ' และทุกงวดมี PO อย่างน้อย 1 รายการ' : '')
          : 'ปิดแล้วจะคืนส่วนต่าง ' + money(Math.max(0, round2(r.amount - cut))) + ' บาทเข้างบ และบันทึกการตัดงบเพิ่มไม่ได้อีก') + '</p>' +
        (poMiss.length ? '<p class="cut-step">ยังปิดยอดไม่ได้ — ยังขาด ' + esc(poMiss.join(' · ')) + '</p>' : '') +
        '<label class="field"><span>หมายเหตุ (จำเป็นถ้ายอดจริงเกินที่ขอ)</span><input name="note"></label>' +
        '<div class="actions"><button class="btn ok" type="submit">ปิดยอด</button></div></form>';
    }
    if (closed) {
      html += '<div class="alert ok">ปิดยอดแล้ว · ยอดจริง ' + money(r.closed.actual) + ' บาท' + (r.closed.returned ? ' · คืนเข้างบ ' + money(r.closed.returned) + ' บาท' : '') +
        (r.closed.over ? ' · เกินที่ขอ ' + money(r.closed.over) + ' บาท' : '') + '<br><small>' + esc(userName(r.closed.by)) + ' · ' + fmtDate(r.closed.at) +
        (r.closed.note ? ' · ' + esc(r.closed.note) : '') + '</small>' +
        (t === 'advance' && r.advance ? '<br><small>' + (r.advance.amount > r.closed.actual ? 'พนักงานต้องคืนเงินทดรองส่วนที่เหลือ ' + money(round2(r.advance.amount - r.closed.actual)) + ' บาท'
          : r.advance.amount < r.closed.actual ? 'บริษัทต้องจ่ายเพิ่มให้พนักงาน ' + money(round2(r.closed.actual - r.advance.amount)) + ' บาท' : 'ยอดเคลียร์เท่ากับเงินทดรอง') + '</small>' : '') + '</div>';
    }
    return html + '</section>';
  }

  /** ปิดยอด: ยืนยันยอดจริง คืนส่วนต่างเข้างบ */
  function closeRequest(r, note) {
    const actual = cutTotal(r);
    r.status = 'closed';
    r.closed = { at: new Date().toISOString(), by: me().id, actual, returned: Math.max(0, round2(r.amount - actual)), over: Math.max(0, round2(actual - r.amount)), note: note || '' };
    addEvent(r, 'ปิดยอด (ยืนยันยอดจริง)', 'ยอดจริง ' + money(actual) + (r.closed.returned ? ' · คืนเข้างบ ' + money(r.closed.returned) : '') +
      (r.closed.over ? ' · เกินที่ขอ ' + money(r.closed.over) : '') + (note ? ' · ' + note : ''));
  }

  function bindCuts() {
    const adv = document.getElementById('advForm');
    if (adv) {
      adv.addEventListener('submit', (e) => {
        e.preventDefault();
        const r = requestById(adv.dataset.id);
        const amount = round2(adv.elements.amount.value);
        if (!(amount > 0)) { alert('จำนวนเงินต้องมากกว่า 0'); return; }
        r.advance = { date: adv.elements.date.value, amount, by: me().id, at: new Date().toISOString() };
        addEvent(r, 'จ่ายเงินทดรอง', money(amount) + ' บาท');
        save();
        setFlash('success', 'บันทึกการจ่ายเงินทดรอง ' + money(amount) + ' บาทแล้ว — ตัดงบเมื่อเคลียร์ตามใบเสร็จ');
        go('#/request/' + r.id);
      });
    }
    // เงินทดรอง (กฎใหม่): Business / ธุรการส่งหลักฐานเคลียร์ให้ผู้คุมงบตรวจ
    const clf = document.getElementById('clearForm');
    if (clf) {
      clf.addEventListener('submit', async (e) => {
        e.preventDefault();
        const r = requestById(clf.dataset.id);
        const f = clf.elements;
        const amount = round2(f.amount.value);
        const note = f.note.value.trim();
        if (!(amount > 0)) { alert('ยอดที่ใช้จริงต้องมากกว่า 0'); return; }
        if (amount > r.amount + 0.005 && !note) { alert('ยอดใช้จริงเกินที่ขอ ' + money(round2(amount - r.amount)) + ' บาท — กรุณาระบุหมายเหตุ'); return; }
        const files = await readFiles(f.files, 'clear');
        if (f.files.files.length && !files.length) return;
        const prev = r.clearing || {};
        const attachments = files.length ? files : (prev.attachments || []);
        const capMsg = budgetCapIssue(r, amount);
        if (capMsg) { alert('ยอดเคลียร์ ' + money(amount) + ' บาท — ' + capMsg); return; }
        if (!attachments.length) { alert('ต้องแนบหลักฐานการเคลียร์ (ใบเสร็จ / ใบกำกับภาษี) อย่างน้อย 1 ไฟล์ก่อนส่งให้ผู้คุมงบตรวจ'); return; }
        r.clearing = { date: f.date.value, amount, ref: f.ref.value.trim(), note, attachments, by: me().id, at: new Date().toISOString(), status: 'pending' };
        addEvent(r, prev.status === 'returned' ? 'ส่งหลักฐานเคลียร์เงินทดรองใหม่ให้ผู้คุมงบตรวจ' : 'ส่งหลักฐานเคลียร์เงินทดรองให้ผู้คุมงบตรวจ',
          'ยอดใช้จริง ' + money(amount) + ' บาท' + (r.clearing.ref ? ' · ' + r.clearing.ref : ''));
        if (!save()) return;
        setFlash('success', 'ส่งหลักฐานเคลียร์เงินทดรอง ' + money(amount) + ' บาทให้ผู้คุมงบตรวจแล้ว — งบจะถูกตัดหลังผู้คุมงบตรวจผ่าน');
        go('#/request/' + r.id);
      });
    }
    // ผู้คุมงบตรวจหลักฐานเคลียร์: ผ่าน = ตัดงบตามยอดที่ Business แจ้ง + ปิดยอด · ไม่ผ่าน = ส่งกลับ
    const crf = document.getElementById('clearReviewForm');
    if (crf) {
      let act = 'approve';
      crf.querySelectorAll('button[data-act]').forEach((b) => b.addEventListener('click', () => { act = b.dataset.act; }));
      crf.addEventListener('submit', (e) => {
        e.preventDefault();
        const r = requestById(crf.dataset.id);
        const cl = r && r.clearing;
        if (!cl || cl.status !== 'pending') return;
        const reason = crf.elements.reason.value.trim();
        if (act === 'return') {
          if (!reason) { alert('ส่งกลับต้องระบุเหตุผล'); return; }
          cl.status = 'returned'; cl.returnReason = reason; cl.returnedBy = me().id; cl.returnedAt = new Date().toISOString();
          addEvent(r, 'ส่งหลักฐานเคลียร์เงินทดรองกลับให้แก้ไข', reason);
          if (!save()) return;
          setFlash('success', 'ส่งหลักฐานเคลียร์กลับให้ ' + userName(cl.by) + ' แก้ไขแล้ว');
          go('#/request/' + r.id);
          return;
        }
        const capMsg = budgetCapIssue(r, round2(cutTotal(r) + cl.amount));
        if (capMsg) { alert('ตัดงบ ' + money(cl.amount) + ' บาทไม่ได้ — ' + capMsg); return; }
        if (!confirm('ตรวจหลักฐานแล้ว ตัดงบ ' + money(cl.amount) + ' บาท และปิดยอด ' + (r.docNo || r.no) + ' ?')) return;
        const c = { id: nextId('x'), kind: 'clear', date: cl.date, amount: cl.amount, note: cl.note || '', by: me().id, at: new Date().toISOString(),
          attachments: cl.attachments || [], asset: 0, expense: 0, ref: cl.ref || '', clearedBy: cl.by };
        cl.status = 'approved'; cl.reviewedBy = me().id; cl.reviewedAt = c.at;
        r.cuts = (r.cuts || []).concat(c);
        addEvent(r, 'ตรวจหลักฐานเคลียร์เงินทดรองผ่าน — ตัดงบ', money(cl.amount) + ' บาท' + (cl.ref ? ' · ' + cl.ref : ''));
        closeRequest(r, cl.note || '');
        if (!save()) return;
        setFlash('success', 'ตรวจผ่านแล้ว — ตัดงบ ' + money(cl.amount) + ' บาท และปิดยอด' + (r.closed.returned ? ' (คืน ' + money(r.closed.returned) + ' บาทเข้างบ)' : ''));
        go('#/request/' + r.id);
      });
    }
    // จัดซื้อแก้ / ลบ PR/PO ที่ตัวเองบันทึก (ก่อนปิดยอด)
    const cutRef = (c) => (c.poNo ? 'PO ' + c.poNo : '') + (c.prNo ? ' · PR ' + c.prNo : '');
    document.querySelectorAll('[data-cut-del]').forEach((btn) => btn.addEventListener('click', () => {
      const r = requestById(btn.closest('[data-req-id]') ? btn.closest('[data-req-id]').dataset.reqId : location.hash.split('?')[0].split('/')[2]);
      const c = r && (r.cuts || []).find((x) => x.id === btn.dataset.cutDel);
      if (!c || !confirm('ลบรายการ ' + cutRef(c) + ' ยอด ' + money(c.amount) + ' บาท ?\nยอดนี้จะกลับเป็น "จองไว้" ของงบ')) return;
      r.cuts = r.cuts.filter((x) => x !== c);
      r.poNo = r.cuts.filter((x) => x.kind === 'po').map((x) => x.poNo).join(', ');
      addEvent(r, 'ลบ' + CUT_KIND.po, money(c.amount) + ' บาท · ' + cutRef(c));
      if (!save()) return;
      setFlash('success', 'ลบรายการ ' + cutRef(c) + ' แล้ว');
      go('#/request/' + r.id);
    }));
    const cf = document.getElementById('cutForm');
    if (cf) {
      document.querySelectorAll('[data-cut-edit]').forEach((btn) => btn.addEventListener('click', () => {
        const r = requestById(cf.dataset.id);
        const c = (r.cuts || []).find((x) => x.id === btn.dataset.cutEdit);
        if (!c) return;
        const f = cf.elements;
        cf.dataset.edit = c.id;
        f.prNo.value = c.prNo || ''; f.poNo.value = c.poNo || ''; f.date.value = c.date || ''; f.amount.value = c.amount; f.note.value = c.note || '';
        if (f.inst) f.inst.value = c.inst || '';
        // แก้ PO เดิมที่มีไฟล์แนบอยู่แล้ว: แนบใหม่เฉพาะเมื่ออยากเพิ่ม (ไม่บังคับซ้ำ จึงเอาดอกจันออก)
        const ff = cf.querySelector('[data-file-field]');
        if (ff && cf.dataset.kind === 'po') ff.classList.toggle('req', !(c.attachments || []).length);
        cf.querySelector('h3').textContent = 'แก้ไข ' + cutRef(c);
        cf.querySelector('button[type=submit]').textContent = 'บันทึกการแก้ไข';
        if (!cf.querySelector('[data-cut-edit-cancel]')) cf.querySelector('.actions').insertAdjacentHTML('beforeend', '<button type="button" class="btn" data-cut-edit-cancel>ยกเลิกการแก้ไข</button>');
        cf.querySelector('[data-cut-edit-cancel]').onclick = () => go('#/request/' + r.id);
        f.amount.dispatchEvent(new Event('input', { bubbles: true })); // ให้ตัวตรวจช่องที่ขาดคำนวณใหม่
        cf.scrollIntoView({ block: 'center' }); f.poNo.focus();
      }));
      // แบ่งจ่ายเป็นงวด: เลือกงวดแล้วใส่ยอด PO ตั้งต้นเป็นยอดตามแผนของงวดนั้น (แก้ได้) — ตอนแก้รายการเดิมไม่ทับยอดที่กรอกไว้
      if (cf.elements.inst) cf.elements.inst.addEventListener('change', (e) => {
        const o = e.target.selectedOptions[0];
        if (o && o.dataset.plan && !cf.dataset.edit) { cf.elements.amount.value = o.dataset.plan; cf.elements.amount.dispatchEvent(new Event('input', { bubbles: true })); }
      });
      cf.addEventListener('submit', async (e) => {
        e.preventDefault();
        const r = requestById(cf.dataset.id);
        const f = cf.elements;
        const kind = cf.dataset.kind;
        const amount = round2(f.amount.value);
        const note = f.note.value.trim();
        const inst = f.inst ? Number(f.inst.value) : 0;
        if (f.inst && !(inst > 0)) { alert('กรุณาเลือก "งวดที่" ของ PO นี้'); return; }
        if (!(amount > 0)) { alert('จำนวนเงินต้องมากกว่า 0'); return; }
        const editing = cf.dataset.edit ? (r.cuts || []).find((x) => x.id === cf.dataset.edit) : null;
        if (kind === 'po' && !f.files.files.length && !(editing && (editing.attachments || []).length)) { alert('กรุณาแนบไฟล์ PO อย่างน้อย 1 ไฟล์'); return; }
        if (editing) {
          const others = round2(cutTotal(r) - editing.amount);
          const capMsg = budgetCapIssue(r, r.status === 'closed' ? round2(others + amount) : Math.max(Number(r.amount || 0), round2(others + amount)));
          if (capMsg) { alert('แก้ยอดเป็น ' + money(amount) + ' บาทไม่ได้ — ' + capMsg); return; }
          if (round2(others + amount) > r.amount + 0.005 && !note) { alert('ยอดรวมเกินที่ขอ ' + money(round2(others + amount - r.amount)) + ' บาท — กรุณาระบุหมายเหตุ'); return; }
          const files = await readFiles(f.files, kind);
          if (f.files.files.length && !files.length) return;
          const before = cutRef(editing) + ' ' + money(editing.amount);
          const next = Object.assign({}, editing, { prNo: f.prNo.value.trim(), poNo: f.poNo.value.trim(), date: f.date.value, amount, note,
            attachments: (editing.attachments || []).concat(files), editedAt: new Date().toISOString() }, f.inst ? { inst } : {});
          r.cuts = r.cuts.map((x) => (x === editing ? next : x));
          r.poNo = r.cuts.filter((x) => x.kind === 'po').map((x) => x.poNo).join(', ');
          addEvent(r, 'แก้ไข' + CUT_KIND.po, before + ' → ' + cutRef(next) + ' ' + money(amount) + ' บาท');
          if (!save()) return;
          setFlash('success', 'แก้ไขรายการ ' + cutRef(next) + ' แล้ว');
          go('#/request/' + r.id);
          return;
        }
        {
          const newTotal = round2(cutTotal(r) + amount);
          const capMsg = budgetCapIssue(r, CUT_CLOSES[kind] ? newTotal : Math.max(Number(r.amount || 0), newTotal));
          if (capMsg) { alert('บันทึกยอด ' + money(amount) + ' บาทไม่ได้ — ' + capMsg); return; }
        }
        if (round2(cutTotal(r) + amount) > r.amount + 0.005 && !note) { alert('ยอดรวมเกินที่ขอ ' + money(round2(cutTotal(r) + amount - r.amount)) + ' บาท — กรุณาระบุหมายเหตุ'); return; }
        const asset = f.asset && f.asset.value !== '' ? round2(f.asset.value) : 0;
        const expense = f.expense && f.expense.value !== '' ? round2(f.expense.value) : 0;
        if (asset + expense > amount + 0.005) { alert('Asset + Expenses เกินยอดที่บันทึก'); return; }
        const files = await readFiles(f.files, kind);
        if (f.files.files.length && !files.length) return;
        const c = { id: nextId('x'), kind, date: f.date.value, amount, note, by: me().id, at: new Date().toISOString(), attachments: files, asset, expense };
        if (kind === 'po') Object.assign(c, { prNo: f.prNo.value.trim(), poNo: f.poNo.value.trim() }, f.inst ? { inst } : {});
        else c.ref = f.ref.value.trim();
        r.cuts = (r.cuts || []).concat(c);
        if (kind === 'po') r.poNo = r.cuts.filter((x) => x.kind === 'po').map((x) => x.poNo).join(', ');
        addEvent(r, 'บันทึก' + CUT_KIND[kind], money(amount) + ' บาท' + (c.poNo ? ' · PO ' + c.poNo : c.ref ? ' · ' + c.ref : '') + (c.inst ? ' · งวดที่ ' + c.inst : ''));
        if (CUT_CLOSES[kind]) closeRequest(r, note);
        if (!save()) return;
        setFlash('success', 'บันทึก' + CUT_KIND[kind] + ' ' + money(amount) + ' บาทแล้ว' + (CUT_CLOSES[kind] ? ' และปิดยอดเรียบร้อย'
          : kind === 'po' ? ' — ตัดงบแล้ว แต่ยังไม่ปิดยอด (บันทึก PO เพิ่มได้ · เมื่อครบแล้วกด "ปิดยอด")' : ''));
        go('#/request/' + r.id);
      });
    }
    const cl = document.getElementById('closeForm');
    if (cl) {
      cl.addEventListener('submit', (e) => {
        e.preventDefault();
        const r = requestById(cl.dataset.id);
        const note = cl.elements.note.value.trim();
        const miss = r.useType === 'prpo' ? poCloseMissing(r) : [];
        if (miss.length) { alert('ปิดยอดไม่ได้ — ยังขาด ' + miss.join(' · ')); return; }
        if (cutTotal(r) > r.amount + 0.005 && !note) { alert('ยอดจริงเกินที่ขอ — กรุณาระบุหมายเหตุ'); return; }
        if (!confirm('ยืนยันยอดจริง ' + money(cutTotal(r)) + ' บาท และปิดยอด?' + (r.useType === 'prpo' ? '\nปิดแล้วบันทึก PO เพิ่มไม่ได้อีก' : ''))) return;
        closeRequest(r, note);
        save();
        setFlash('success', 'ปิดยอด ' + (r.docNo || r.no) + ' แล้ว' + (r.closed.returned ? ' คืน ' + money(r.closed.returned) + ' บาทเข้างบ' : ''));
        go('#/request/' + r.id);
      });
    }
  }

  function viewRequestDetail(id) {
    const r = requestById(id);
    if (!r) return notFound();
    const b = budgetById(r.budgetId);
    const u = me();
    const step = currentStep(r);
    const isCapex = true; // ชื่อเดิม: OPEX ใช้ขั้นตอนเดียวกับ CAPEX จึงเป็น true เสมอ
    const isOwner = r.requesterId === u.id || (!!b && b.ownerId === u.id) || proxyOf(b); // เจ้าของงบปัจจุบัน (รวมหลังโอนงบ)

    // ---- ปุ่มคำสั่งของหน้า (อยู่บนหัวหน้า เห็นได้ทันที)
    const actions = [];
    if (r.docNo && (r.status === 'approved' || r.status === 'closed')) actions.push('<a class="btn primary" href="#/doc/' + r.id + '">เปิดเอกสาร ' + esc(r.docNo) + '</a>');
    if (r.status === 'rejected' && isOwner) actions.push('<a class="btn primary" href="#/request/' + r.id + '/edit">แก้ไขและส่งใหม่</a>');
    if (r.status === 'memo' && isOwner) actions.push('<a class="btn" href="#/request/' + r.id + '/edit">แก้ไขคำขอ</a>');
    if (r.memo && r.memo.no) actions.push('<a class="btn' + (r.status === 'memo' ? ' primary' : '') + '" href="#/request/' + r.id + '/memo">พิมพ์ Memo ' + esc(r.memo.no) + '</a>');
    if (isOwner && can('request.create') && b && isActive(b)) actions.push('<a class="btn" href="#/request/new/' + b.id + '?copy=' + r.id + '">ทำซ้ำรายการเบิก (Duplicate)</a>');
    if ((r.status === 'pending' || r.status === 'rejected' || r.status === 'memo') && isOwner) {
      actions.push('<button class="btn bad" id="cancelRequest" data-id="' + r.id + '">ยกเลิกคำขอ</button>');
    }

    let html = '<div class="page-head detail-head"><div>' +
      '<div class="eyebrow">เบิกใช้งบ · ' + esc(USE_TYPES[r.useType || 'direct'].label) + ' · ' + badge(b.type, TYPE_SHORT[b.type]) +
      ' <a href="#/budget/' + b.id + '">' + esc(b.code) + '</a> ' + esc(b.name) + '</div>' +
      '<h1>' + esc(r.no) + ' ' + badge(r.status, statusText(r)) + '</h1></div>' +
      (actions.length ? '<div class="head-actions">' + actions.join('') + '</div>' : '') + '</div>' + takeFlash();

    if (r.status === 'cancelled') {
      html += '<div class="alert error">ยกเลิกโดย ' + esc(userName(r.cancelledBy || r.requesterId)) + ' เมื่อ ' + fmtDate(r.cancelledAt) +
        (r.docNo ? ' · เอกสารเลขที่ ' + esc(r.docNo) + ' ใช้ไม่ได้แล้ว และคืนยอดเข้างบเรียบร้อย' : '') +
        (r.cancelReason ? '<br>เหตุผล: ' + esc(r.cancelReason) : '') + '</div>';
    }
    if (r.overBudget) html += '<div class="alert warn">ใช้เกินงบของรายการต้นทุน · เหตุผล: ' + esc(r.overBudgetReason) + '</div>';
    if (r.status === 'pending') {
      const ov = capexOver(r);
      if (ov.project > 0) html += '<div class="alert error">เกินงบคงเหลือของโครงการ ' + money(ov.project) + ' บาท (คงเหลือ ' + money(ov.projRem) + ') — ผู้คุมงบต้องโยกงบเข้าก่อนจึงอนุมัติได้ หรือส่งกลับให้ขอเพิ่มงบ</div>';
      else if (ov.item > 0) html += '<div class="alert warn">ขอเกินงบ' + (ov.items.length === 1 && b.type === 'CAPEX' ? 'รายการย่อย' : 'รายการ ') + ov.items.map((x) => (x.item ? esc(x.item.code) + ' ' : '') + 'อยู่ ' + money(x.over) + ' บาท (คงเหลือ ' + money(x.remaining) + ')').join(' · ') + ' แต่ยังไม่เกินงบรวมของโครงการ — ผู้คุมงบต้องใส่ Note เมื่ออนุมัติ</div>';
    }
    if (isCapex && r.approverNote) html += '<div class="alert info">Note ผู้คุมงบ' + (r.overItem ? ' (อนุมัติเกินงบรายการ ' + money(r.overItem) + ' บาท)' : '') + ': ' + esc(r.approverNote) + '</div>';

    // ---- ข้อมูลหลักแบบตาราง (ประหยัดพื้นที่)
    const fact = (label, value, wide) => (value || value === 0
      ? '<div class="fact' + (wide ? ' wide' : '') + '"><span>' + label + '</span><strong>' + value + '</strong></div>' : '');
    const facts = '<section class="card"><div class="facts">' +
      (isCapex ? fact('ประเภท', esc(USE_TYPES[r.useType || 'direct'].label) + '<small>' + esc(USE_TYPES[r.useType || 'direct'].cut) + '</small>') : '') +
      fact(b.structure === 'project' ? 'งบที่ใช้' : b.type === 'CBS' ? 'รายการต้นทุน' : 'รายการย่อย', b.structure === 'project' ? 'งบรวมทั้งโครงการ'
        : itemCodesCell(b, r)) +
      fact('ผู้ขอ', esc(userName(r.requesterId)) + '<small>' + esc(b.department) + '</small>' + (r.proxyBy ? '<small>ทำแทนโดย ' + esc(userName(r.proxyBy)) + '</small>' : '')) +
      fact(isCapex ? 'วันที่ขอ' : 'วันที่เบิก', isCapex ? fmtDate(r.createdAt) : fmtDay(r.expenseDate)) +
      fact(isCapex ? (r.useType === 'advance' || r.useType === 'reimburse' ? 'ผู้รับเงิน (พนักงาน)' : 'Supplier (ผู้รับเงิน)') : 'ผู้รับเงิน', esc(r.payee)) +
      fact('PO No.', isCapex && r.useType === 'prpo' ? (hasPO(r) ? esc(r.poNo) : '<span class="muted">' + (r.status === 'approved' ? 'รอจัดซื้อออก PO' : 'ออกหลังผู้คุมงบอนุมัติ') + '</span>')
        : isCapex ? '<span class="muted">ไม่ต้องออก PO</span>' : esc(r.poNo)) +
      (isCapex && (r.useType === 'prpo' || r.useType === 'direct') ? fact('เงื่อนไขการจ่าย', esc(planText(r))) : '') +
      (r.deliveryDate ? fact('วันที่ส่งมอบ/วางบิล', fmtDay(r.deliveryDate)) : '') +
      (r.payDueDate ? fact('วันที่กำหนดจ่ายเงิน', fmtDay(r.payDueDate)) : '') +
      (r.requestDate ? fact('วันที่เบิก', fmtDay(r.requestDate)) : '') +
      (isCapex && r.purpose ? fact('วัตถุประสงค์', esc(r.purpose), true) : '') +
      (r.memoBackground ? fact('เรื่องสืบเนื่อง / ความเป็นมา (Memo)', esc(r.memoBackground).replace(/\n/g, '<br>'), true) : '') +
      (r.memo ? fact('Memo', esc(r.memo.no) + '<small><a class="btn small" href="#/request/' + r.id + '/memo' + (canEditMemo(r) ? '' : '?view=1') + '">' + (canEditMemo(r) ? 'กรอก / แก้ไข Memo' : 'เปิด Memo') + '</a></small>') : '') +
      (isCapex && r.requesterReason ? fact('เหตุผลที่ขอเกินงบ (ผู้ขอ)', esc(r.requesterReason), true) : '') +
      '</div></section>';

    // ---- คอลัมน์ขวา: ยอดเงิน + สถานะ + ฟอร์มตัดสินใจ
    let side = '<div class="card total-card"><span class="muted">รวมจำนวนเงิน</span>' +
      '<div class="total-amount">' + money(r.amount) + ' <small>บาท</small></div>' +
      '<div class="total-split"><span>ก่อน VAT ' + money(r.amountBeforeVat) + '</span><span>VAT ' + money(r.vat) + '</span><span>' + r.lines.length + ' บรรทัด</span></div>';
    if (isCapex && (r.status === 'approved' || r.status === 'closed')) {
      const cut = cutTotal(r);
      const pct = r.amount > 0 ? Math.min(100, (cut / r.amount) * 100) : 0;
      side += '<div class="paid-bar"><div class="bar"><div class="used" style="width:' + pct + '%"></div></div>' +
        '<div class="muted small-note" style="margin:.4rem 0 0">ตัดงบแล้ว ' + money(cut) + (r.status === 'closed' ? ' · ปิดยอดแล้ว' : ' · ยังจองไว้ ' + money(Math.max(0, round2(r.amount - cut)))) + '</div></div>';
    }
    side += '</div>';
    if (b) {
      const closedReq = r.status === 'closed', dead = r.status === 'rejected' || r.status === 'cancelled' || r.status === 'draft';
      side += '<div class="card"><h3 class="side-title">สรุปงบ <a href="#/budget/' + b.id + '">' + esc(b.code) + '</a></h3>' +
        budgetSummary(b, { own: reqContrib(r), label: closedReq ? 'ตัดงบจริง (ปิดยอดแล้ว)' : 'ยอดที่ขอเบิก' + (dead ? ' (ยังไม่ถูกจอง)' : ''), amount: closedReq ? cutTotal(r) : r.amount,
          delta: -(closedReq ? cutTotal(r) : r.amount), afterLabel: closedReq ? 'คงเหลือหลังปิดยอด' : dead ? 'ประมาณการคงเหลือ (ถ้าอนุมัติ)' : 'ประมาณการคงเหลือหลังตัดงบสำเร็จ' }) + '</div>';
    }

    const tl = (cls, title, sub, note) => '<li class="' + cls + '"><span class="tl-dot"></span><div><strong>' + title + '</strong>' +
      (sub ? '<div class="muted">' + sub + '</div>' : '') + (note ? '<div class="tl-note">“' + esc(note) + '”</div>' : '') + '</div></li>';
    const stepLi = (s) => tl(s.status === 'waiting' ? (s === step ? 'current' : '') : s.status,
      esc(s.label) + (s.status === 'rejected' ? ' — ไม่อนุมัติ' : ''),
      s.by ? esc(userName(s.by)) + ' · ' + fmtDate(s.at) : s === step ? 'กำลังรอ ' + esc(stepAssigneeText(s)) : esc(stepAssigneeText(s)),
      s.comment);
    let timeline = tl('done', r.memo && r.memo.no ? 'บันทึกคำขอ / ออก Memo ' + esc(r.memo.no) : 'ส่งคำขอ', esc(userName(r.requesterId)) + ' · ' + fmtDate(r.createdAt));
    if (r.memo && r.memo.no) {
      timeline += r.status === 'memo'
        ? tl('current', 'รอผู้บริหารเซ็น Memo', 'ผู้ขอพิมพ์ Memo ไปให้ผู้บริหารเซ็น แล้วแนบกลับเข้าระบบ')
        : tl('done', 'แนบ Memo ที่เซ็นแล้ว', (r.memo.by ? 'เซ็นโดย ' + esc(r.memo.by) : '') + (r.memo.at ? ' · ' + fmtDate(r.memo.at) : ''));
    }
    if (r.history && r.history.length) {
      timeline += r.history.map(stepLi).join('') + tl('done', 'แก้ไขและส่งใหม่', fmtDate(r.resubmittedAt));
    }
    timeline += r.steps.map(stepLi).join('');
    if (r.status === 'approved' || r.status === 'closed') timeline += tl('approved', 'ออก' + docTitle(r) + ' ' + esc(r.docNo), fmtDate(r.approvedAt));
    if (r.status === 'closed') timeline += tl('approved', 'ปิดยอดแล้ว', esc(userName(r.closed.by)) + ' · ' + fmtDate(r.closed.at));
    if (r.status === 'cancelled') timeline += tl('rejected', 'ยกเลิก', esc(userName(r.cancelledBy || r.requesterId)) + ' · ' + fmtDate(r.cancelledAt));

    side += '<div class="card"><h3 class="side-title">สถานะ</h3><ol class="timeline">' + timeline + '</ol>';
    if (canAct(u, step)) {
      const ov = isCapex ? capexOver(r) : { item: 0, project: 0 };
      side += '<form id="decisionForm" class="decision" data-id="' + r.id + '">' +
        (ov.project > 0
          ? '<div class="alert error small">เกินงบโครงการ ' + money(ov.project) + ' บาท — โยกงบเข้าก่อน หรือส่งกลับให้ขอเพิ่มงบ</div>' +
            '<a class="btn" style="width:100%;margin-bottom:var(--s-3)" href="#/adjust?to=' + b.id + '&item=' + r.itemId + '&amount=' + ov.project + '">โยกงบเข้าโครงการนี้</a>'
          : '') +
        '<label class="field"><span>' + (ov.item > 0 && ov.project <= 0 ? 'Note เหตุผลที่ให้ผ่าน (จำเป็น — ขอเกินงบรายการ ' + money(ov.item) + ' บาท)' : 'Note / เหตุผล (จำเป็นเมื่อส่งกลับ)') + '</span>' +
        '<textarea name="comment" rows="2" placeholder="เช่น ควรใช้งบตัวไหนแทน"></textarea></label>' +
        '<div class="decision-actions"><button class="btn ok" type="submit" data-decision="approved"' + (ov.project > 0 ? ' disabled title="เกินงบโครงการ"' : '') + '>' +
        (isCapex ? 'อนุมัติ ออกใบเบิกใช้งบ' : 'อนุมัติเอกสาร') + '</button>' +
        '<button class="btn bad" type="submit" data-decision="rejected">ส่งกลับให้แก้ไข</button></div></form>';
    }
    side += '</div>';
    if (isCapex) side += historyCard(r.events, 'บันทึกการดำเนินการ', { kind: 'request', id: r.id });

    let main = facts + '<h2>' + (isCapex ? 'รายการที่ขอใช้' : 'รายการที่ขอเบิก') + '</h2>' + linesTable(b, r, r.type === 'CBS');
    if (r.status === 'memo') {
      main = (isOwner
        ? '<section class="card memo-card"><h2 class="section-title">ขั้นถัดไป: ให้ผู้บริหารเซ็น Memo แล้วแนบกลับเข้าระบบ</h2>' +
          '<ol class="memo-steps"><li class="done">บันทึกคำขอและออก Memo เลขที่ <strong>' + esc(r.memo.no) + '</strong> แล้ว (จองงบไว้ ' + money(r.amount) + ' บาท)</li>' +
          '<li class="current"><a href="#/request/' + r.id + '/memo">กรอก / พิมพ์ Memo</a>' + (r.memoDoc ? ' (กรอกแล้ว)' : '') + ' แล้วนำไปให้ผู้บริหารเซ็น</li>' +
          '<li>แนบไฟล์ Memo ที่เซ็นแล้วด้านล่าง แล้วส่งให้ผู้คุมงบตรวจสอบ</li></ol>' +
          '<form id="memoSubmit" data-id="' + r.id + '"><div class="form-grid">' +
          '<div class="field full"><span>ไฟล์ Memo ที่เซ็นแล้ว (PDF หรือรูปภาพ)</span>' + attachList(r.memo.files, { del: true, empty: 'ยังไม่ได้แนบ Memo' }) +
          '<label class="btn small file-btn">+ แนบไฟล์ Memo<input type="file" id="memoFileInput" accept="application/pdf,image/png,image/jpeg" multiple hidden></label></div></div>' +
          '<div class="actions"><button class="btn primary" type="submit">ส่งให้ผู้คุมงบตรวจสอบ</button></div></form></section>'
        : '<div class="alert info">รอผู้ขอนำ Memo เลขที่ ' + esc(r.memo.no) + ' ไปให้ผู้บริหารเซ็นและแนบกลับเข้าระบบ — ผู้คุมงบจะตรวจสอบได้เมื่อแนบแล้ว</div>') + main;
    } else if (r.memo && (r.memo.files || []).length) {
      main += '<h2>Memo ผู้บริหารเซ็น</h2><section class="card"><p class="memo-meta">เลขที่ <strong>' + esc(r.memo.no) + '</strong>' + (r.memo.by ? ' · เซ็นโดย <strong>' + esc(r.memo.by) + '</strong>' : '') + '</p>' +
        attachList(r.memo.files, { empty: 'ยังไม่ได้แนบ Memo' }) + '</section>';
    }
    if ((r.attachments || []).length) main += '<h2>เอกสารประกอบ</h2><section class="card">' + attachList(r.attachments) + '</section>';
    if (r.status === 'approved' || r.status === 'closed') main += cutPanel(r);

    return html + '<div class="detail-layout"><div class="detail-main">' + main + '</div><aside class="detail-side">' + side + '</aside></div>';
  }

  function bindRequestDetail() {
    const ms = document.getElementById('memoSubmit');
    if (ms) {
      const r = requestById(ms.dataset.id);
      // ผู้บริหารที่เซ็น = ผู้พิจารณาอนุมัติที่กรอกไว้ใน Memo (ไม่ต้องพิมพ์ซ้ำ)
      const keepBy = () => { r.memo.by = memoSigners(r); };
      document.getElementById('memoFileInput').addEventListener('change', async (e) => {
        const files = await readFiles(e.target, 'memo');
        if (!files.length) return;
        keepBy();
        r.memo.files = (r.memo.files || []).concat(files);
        addEvent(r, 'แนบไฟล์ Memo ที่เซ็นแล้ว', files.map((x) => x.name).join(', '));
        if (save()) go('#/request/' + r.id);
      });
      ms.addEventListener('click', (e) => {
        const del = e.target.closest('[data-att-del]');
        if (!del) return;
        keepBy();
        r.memo.files = r.memo.files.filter((x) => x.id !== del.dataset.attDel);
        save();
        go('#/request/' + r.id);
      });
      ms.addEventListener('submit', (e) => {
        e.preventDefault();
        keepBy();
        const errors = [];
        if (!(r.memo.files || []).length) errors.push('กรุณาแนบไฟล์ Memo ที่ผู้บริหารเซ็นแล้ว');
        if (errors.length) { alert(errors.join('\n')); return; }
        r.memo.at = new Date().toISOString();
        r.status = 'pending';
        addEvent(r, 'แนบ Memo ที่เซ็นแล้วและส่งให้ผู้คุมงบตรวจสอบ', r.memo.no + (r.memo.by ? ' · ' + r.memo.by : ''));
        save();
        setFlash('success', 'ส่งคำขอ ' + r.no + ' พร้อม Memo ที่เซ็นแล้วให้ผู้คุมงบตรวจสอบแล้ว');
        go('#/request/' + r.id);
      });
    }
    const form = document.getElementById('decisionForm');
    if (form) {
      let decision = 'approved';
      form.querySelectorAll('[data-decision]').forEach((btn) =>
        btn.addEventListener('click', () => { decision = btn.dataset.decision; }));
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        let r = requestById(form.dataset.id);
        const b = budgetById(r.budgetId);
        const step = currentStep(r);
        const u = me();
        if (!canAct(u, step)) return;
        const comment = form.elements.comment.value.trim();
        if (decision === 'rejected' && !comment) {
          alert('กรุณาแจ้งเหตุผลที่ส่งกลับ');
          return;
        }
        let ov = { item: 0, project: 0 };
        if (decision === 'approved') {
          ov = capexOver(r);
          if (ov.project > 0) { alert('เกินงบคงเหลือของโครงการ ' + money(ov.project) + ' บาท — โยกงบเข้าก่อน หรือส่งกลับให้ขอเพิ่มงบ'); return; }
          if (ov.item > 0 && !comment) { alert('ขอเกินงบรายการ ' + money(ov.item) + ' บาท — กรุณาใส่ Note เหตุผลที่ให้ผ่าน'); return; }
        }
        if (REMOTE) {
          if (!(await runAndReload(() => window.RemoteApi.decide(r.id, decision, comment)))) return;
          r = requestById(r.id);
          setFlash(decision === 'rejected' ? 'info' : 'success', decision === 'rejected'
            ? 'ไม่อนุมัติคำขอ ' + r.no + ' แล้ว แจ้งเหตุผลให้ผู้ขอแก้ไขหรือยกเลิก งบที่จองไว้ถูกคืนเรียบร้อย'
            : 'อนุมัติเอกสารแล้ว ออกใบเบิกงบประมาณเลขที่ ' + r.docNo);
          go('#/request/' + r.id);
          return;
        }
        Object.assign(step, { status: decision, by: u.id, at: new Date().toISOString(), comment });
        if (decision === 'rejected') {
          r.status = 'rejected';
          addEvent(r, 'ส่งกลับให้แก้ไข', comment);
          setFlash('info', 'ส่งคำขอ ' + r.no + ' กลับให้ผู้ขอแก้ไขแล้ว งบที่จองไว้ถูกคืนเรียบร้อย');
        } else {
          Object.assign(r, { approverNote: comment, overItem: ov.item });
          issueDocument(r, b, step.at);
          addEvent(r, 'อนุมัติ ออก' + docTitle(r) + ' ' + r.docNo, comment);
          setFlash('success', 'อนุมัติแล้ว ออก' + docTitle(r) + 'เลขที่ ' + r.docNo + (r.useType === 'prpo' ? ' — รอจัดซื้อบันทึก PO' : ''));
        }
        save();
        go('#/request/' + r.id);
      });
    }

    const cancel = document.getElementById('cancelRequest');
    if (cancel) {
      cancel.addEventListener('click', async () => {
        let r = requestById(cancel.dataset.id);
        let reason = '';
        if (r.status === 'approved') {
          // เอกสารที่ออกไปแล้วต้องระบุเหตุผลการยกเลิกไว้ตรวจสอบย้อนหลัง
          reason = (prompt('ระบุเหตุผลที่ยกเลิกเอกสาร ' + r.docNo + ' (เช่น เลือกตัวงบผิด / ยอดผิด)') || '').trim();
          if (!reason) return;
        } else if (!confirm('ยืนยันการยกเลิกคำขอนี้?')) {
          return;
        }
        const wasIssued = r.status === 'approved';
        if (REMOTE) {
          if (!(await runAndReload(() => window.RemoteApi.cancel(r.id, reason)))) return;
          r = requestById(r.id);
        } else {
          r.status = 'cancelled';
          r.cancelledAt = new Date().toISOString();
          r.cancelledBy = me().id;
          r.cancelReason = reason;
          addEvent(r, 'ยกเลิกคำขอ', reason);
          save();
        }
        setFlash('info', wasIssued
          ? 'ยกเลิกเอกสาร ' + r.docNo + ' แล้ว คืนยอด ' + money(r.amount) + ' บาทเข้างบเรียบร้อย'
          : 'ยกเลิกคำขอ ' + r.no + ' แล้ว');
        go('#/request/' + r.id);
      });
    }
  }

  // ---------------------------------------------------------------- documents

  // ---- ยอดเงินเป็นตัวอักษรไทย เช่น 4,300,000 → สี่ล้านสามแสนบาทถ้วน
  const TH_DIGIT = ['ศูนย์', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'];
  const TH_POS = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน'];
  function thaiGroup(str, prefixed) {
    const t = str.replace(/^0+/, '');
    let out = '';
    for (let i = 0; i < t.length; i += 1) {
      const d = Number(t[i]);
      const pos = t.length - 1 - i;
      if (!d) continue;
      if (pos === 0) out += d === 1 && (t.length > 1 || prefixed) ? 'เอ็ด' : TH_DIGIT[d];
      else if (pos === 1) out += (d === 1 ? '' : d === 2 ? 'ยี่' : TH_DIGIT[d]) + 'สิบ';
      else out += TH_DIGIT[d] + TH_POS[pos];
    }
    return out;
  }
  function thaiInt(str) {
    const t = String(str).replace(/^0+/, '');
    if (!t) return 'ศูนย์';
    if (t.length <= 6) return thaiGroup(t, false);
    return thaiInt(t.slice(0, -6)) + 'ล้าน' + thaiGroup(t.slice(-6), true);
  }
  function bahtText(n) {
    const v = Math.round(Math.abs(Number(n) || 0) * 100);
    const baht = Math.floor(v / 100);
    const sat = v % 100;
    if (!baht && sat) return thaiInt(String(sat)) + 'สตางค์';
    return thaiInt(String(baht)) + 'บาท' + (sat ? thaiInt(String(sat)) + 'สตางค์' : 'ถ้วน');
  }

  /** ข้อมูลที่ระบบคำนวณให้ใน Memo (ยอดเงิน ครั้งที่ ฯลฯ) และค่าเริ่มต้นของช่องที่ผู้ขอกรอกเองได้ */
  function memoModel(b, r) {
    const cname = (c) => companyMap()[c] || c;
    const t = USE_TYPES[r.useType] || {};
    const perLine = b.structure !== 'project';
    // CAPEX: กรอบวงเงินใน Memo = Item ที่ขอใช้ (ใบเดียวมีได้หลาย Item) · OPEX / งบรวมโครงการ = ทั้งโครงการ
    const capexItems = b.type === 'CAPEX' && perLine ? reqItems(b, r) : [];
    const ids = capexItems.length ? uniq([].concat(...capexItems.map((x) => leafIdsUnder(b, x)))) : null;
    const scopeCodes = capexItems.map((x) => x.code).join(', ');
    const scopeNames = capexItems.map((x) => x.code + ' ' + x.name).join(', ');

    // บริษัทที่ลงทุน (ถ้ามีหลายบริษัท ใช้บริษัทที่ลงทุนมากที่สุดเป็นผู้พิจารณา)
    const byInv = {};
    r.lines.forEach((l) => { const c = lineInvestor(b, l); byInv[c] = round2((byInv[c] || 0) + l.amount); });
    const invCodes = Object.keys(byInv).sort((x, y) => byInv[y] - byInv[x]);
    const investor = invCodes[0] || b.company;
    const mp = r.memoParties || defaultMemoParties(b, investor);

    // ครั้งที่ และยอดที่เบิกไปแล้วก่อนหน้า
    const live = ['memo', 'pending', 'approved', 'closed'];
    const prior = db.requests.filter((x) => x.budgetId === b.id && x.id !== r.id && live.includes(x.status) && x.createdAt < r.createdAt)
      .sort((x, y) => x.createdAt.localeCompare(y.createdAt));
    const seq = prior.length + 1;
    const approved = ids ? round2(b.items.filter((x) => ids.includes(x.id)).reduce((s2, x) => s2 + itemTotal(x), 0)) : budgetTotal(b);
    const share = (x) => { const a = linesAmount(x, ids); return x.status === 'closed' && x.amount > 0 ? cutTotal(x) * a / x.amount : a; };
    const priorRows = prior.map((x, i) => ({ label: 'ครั้งที่ ' + (i + 1) + ' (' + (x.docNo || x.no) + ')' + (x.purpose ? ' — ' + x.purpose : ''), amount: round2(share(x)) })).filter((x) => x.amount > 0);
    const priorSum = round2(priorRows.reduce((s2, x) => s2 + x.amount, 0));
    const now = ids ? linesAmount(r, ids) : r.amount;
    const after = round2(approved - priorSum - now);

    // รายการที่ขอใช้ครั้งนี้ จัดกลุ่มตามหมวด / รายการ
    const groups = [];
    r.lines.forEach((l) => {
      const it = itemById(b, l.itemId) || {};
      const key = l.category || (perLine ? ((it.code || '') + ' ' + (it.name || '')).trim() : b.name);
      let g = groups.find((x) => x.key === key);
      if (!g) { g = { key, amount: 0, descs: [] }; groups.push(g); }
      g.amount = round2(g.amount + l.amount);
      g.descs.push(l.description + (invCodes.length > 1 ? ' [ลงทุนโดย ' + lineInvestor(b, l) + ']' : ''));
    });

    // อ้างอิงหลักฐานการอนุมัติงบ (มติที่ประชุม / เอกสารอนุมัติผู้บริหาร)
    const m = b.meeting || {};
    const ap = apprOf(b.type);
    const refText = m.no
      ? (ap.exec ? 'เอกสารอนุมัติจากผู้บริหาร เลขที่ ' + m.no + (m.by ? ' (ผู้อนุมัติ: ' + m.by + ')' : '') : 'มติที่ประชุม ' + m.no) + (m.date ? ' วันที่ ' + fmtDay(m.date) : '')
      : 'งบ ' + b.code + ' ' + b.name;

    const amt = (v) => money(v) + ' บาท (' + bahtText(v) + ')';
    const items = b.structure === 'project' ? [] : leaves(b);
    const background = 'สืบเนื่องจาก' + refText + ' ได้อนุมัติงบ ' + b.code + ' ' + b.name + ' กรอบวงเงิน' +
      (capexItems.length ? 'ของรายการ ' + scopeNames + ' ' : 'รวมทั้งสิ้น ') + amt(approved) +
      (r.memoBackground ? '\n\n' + r.memoBackground : '') +
      (items.length ? '\n\nโดยมีกรอบวงเงินแยกตามรายการ ดังนี้:\n' + items.map((it, i) => '1.' + (i + 1) + ' ' + it.code + ' ' + it.name + ' จำนวน ' +
        money(itemTotal(it)) + ' บาท').join('\n') : '');
    const consider = (r.purpose ? 'เพื่อ' + r.purpose + ' ' : '') + cname(b.company) + ' จึงมีความประสงค์ขอเบิกใช้งบ ครั้งที่ ' + seq + ' (' + (t.label || '') + ')' +
      (r.payee ? ' ผู้รับเงิน / Supplier: ' + r.payee : '') + ' ในหมวด';
    const defaults = {
      to: (mp.to.length ? mp.to : ['ผู้บริหาร']).concat([cname(investor)]).join('\n'),
      date: fmtDay(r.createdAt),
      cc: mp.cc.join(' , '),
      subject: 'ขอเบิกใช้งบ ' + b.name + ' ครั้งที่ ' + seq,
      ref: refText,
      background,
      consider,
      signerName: userName(r.requesterId),
      signerTitle: mp.proposer || '',
      reviewers: mp.reviewers.slice(),
      approvers: mp.approvers.slice()
    };
    return { b, r, cname, seq, approved, priorRows, after, groups, invCodes, byInv, scopeCodes, capexItems, amt, defaults };
  }
  const MEMO_DOC_KEYS = ['to', 'date', 'cc', 'subject', 'ref', 'background', 'consider', 'propose', 'doaSize', 'doaVersion', 'doaClause', 'doaReviewer', 'doaApprover', 'signerName', 'signerTitle', 'reviewers', 'approvers'];
  /** ค่าที่ใช้ใน Memo: ค่าที่ผู้ขอกรอกไว้ (r.memoDoc) ทับค่าเริ่มต้นจากระบบ */
  function memoDocOf(model) {
    const saved = model.r.memoDoc || {};
    const out = {};
    MEMO_DOC_KEYS.forEach((k) => { out[k] = saved[k] !== undefined ? saved[k] : model.defaults[k]; });
    return out;
  }

  /**
   * Memo ตามโครงแบบฟอร์มจริงของบริษัท — edit = แสดงเป็นช่องกรอกในตำแหน่งเดียวกับเอกสาร
   * ช่องที่กรอกได้: เรียน · วันที่ · สำเนาถึง · เรื่อง · อ้างอิง · 1. เรื่องสืบเนื่อง · 2. เรื่องเพื่อพิจารณาลงนาม ·
   * ผู้ลงนามเสนอ · ผู้ทบทวน · ผู้พิจารณาอนุมัติ — ส่วนยอดเงินและตารางสรุประบบคำนวณจากคำขอ (แก้ที่คำขอ)
   */
  function memoHtml(b, r, edit) {
    const M = memoModel(b, r);
    const d = memoDocOf(M);
    const rq = edit ? ' <span class="req-mark">*</span>' : ''; // โหมดกรอก: ช่องที่ระบบบังคับก่อนบันทึก (ไม่ขึ้นในฉบับพิมพ์)
    const text = (v) => esc(v || '').replace(/\n/g, '<br>');
    const paras = (v) => String(v || '').split(/\n\s*\n/).map((p) => '<p>' + text(p.trim()) + '</p>').join('');
    const inp = (k, ph, cls) => (edit ? '<input class="mf' + (cls ? ' ' + cls : '') + '" name="md_' + k + '" value="' + esc(d[k]) + '" placeholder="' + esc(ph || '') + '" aria-label="' + esc(ph || k) + '">' : text(d[k]));
    const area = (k, rows, ph) => (edit ? '<textarea class="mf" name="md_' + k + '" rows="' + rows + '" placeholder="' + esc(ph || '') + '" aria-label="' + esc(ph || k) + '">' + esc(d[k]) + '</textarea>' : null);
    const cell = (v) => '<td class="num">' + v + '</td>';
    const paren = (v) => '(' + money(v) + ')';
    const signRows = (k) => {
      const list = d[k].length ? d[k] : [''];
      return list.map((x) => '<tr>' + (edit
        ? '<td><div class="mf-row"><input class="mf" name="md_' + k + '" value="' + esc(x) + '" placeholder="ชื่อ / ตำแหน่ง" aria-label="ชื่อ / ตำแหน่ง">' +
          '<button type="button" class="btn small bad no-print" data-mf-del title="ลบแถว" aria-label="ลบแถว">' + ICO.close + '</button></div></td>'
        : '<td>' + esc(x) + '</td>') + '<td>☐ อนุมัติ &nbsp; ☐ ไม่อนุมัติ</td><td></td><td></td></tr>').join('');
    };
    const signTable = (k, title) => '<div class="memo-sign-block"><h2 class="memo-h">' + title + '</h2>' +
      '<table class="memo-sign"><thead><tr><th>ชื่อ / ตำแหน่ง</th><th style="width:9rem">ผลการพิจารณา</th><th style="width:11rem">ลงนามอนุมัติ</th><th style="width:6rem">วันที่</th></tr></thead>' +
      '<tbody data-mf-list="' + k + '">' + signRows(k) + '</tbody></table></div>' +
      (edit ? '<button type="button" class="btn small no-print mf-add" data-mf-add="' + k + '">+ เพิ่มผู้ลงนาม</button>' : '');
    const toLines = String(d.to || '').split('\n');
    const g = M.groups;

    return '<article class="doc memo-doc' + (edit ? ' memo-edit' : '') + '">' +
      memoLetterhead(b.company) +
      '<table class="memo-head"><tbody>' +
      '<tr><td><div class="mh-row"><span class="lbl">เรียน' + rq + '</span><div class="mh-val">' +
        (edit ? area('to', 2, 'ชื่อ (ตำแหน่ง) และบริษัท — บรรทัดละรายการ') : toLines.map(esc).join('<br>')) + '</div></div></td>' +
      '<td class="memo-date"><div class="mh-row"><span class="lbl lbl-s">วันที่</span><div class="mh-val">' + inp('date', 'วันที่', 'mf-date') + '</div></div>' +
        '<div class="mh-row"><span class="lbl lbl-s">เลขที่</span><div class="mh-val">' + esc((r.memo || {}).no || '........') + '</div></div>' +
        '<div class="mh-row mh-sub"><span class="lbl lbl-s">คำขอ</span><div class="mh-val">' + esc(r.no) + '</div></div></td></tr>' +
      '<tr><td colspan="2"><div class="mh-row"><span class="lbl">เรื่อง' + rq + '</span><div class="mh-val">' + inp('subject', 'เรื่อง') + '</div></div></td></tr>' +
      '<tr><td colspan="2"><div class="mh-row"><span class="lbl">สำเนาถึง</span><div class="mh-val">' + inp('cc', 'ผู้รับสำเนา (คั่นด้วย ,)') + '</div></div></td></tr>' +
      '<tr><td colspan="2"><div class="mh-row"><span class="lbl">อ้างอิง</span><div class="mh-val">' + (edit ? area('ref', 1, 'มติ / เอกสารอนุมัติที่อ้างอิง') : text(d.ref)) + '</div></div></td></tr>' +
      '</tbody></table>' +

      '<h2 class="memo-h">1. เรื่องสืบเนื่อง' + rq + '</h2>' +
      (edit ? area('background', 9, 'ที่มา เหตุผลความจำเป็น และกรอบวงเงินที่ได้รับอนุมัติ') : '<div class="memo-text">' + paras(d.background) + '</div>') +

      '<h2 class="memo-h">2. เรื่องเพื่อพิจารณาลงนาม</h2>' +
      (edit ? area('consider', 3, 'วัตถุประสงค์และความประสงค์ในการขอเบิกใช้งบครั้งนี้') : '<div class="memo-text">' + paras(d.consider) + '</div>') +
      '<ol class="memo-list">' + g.map((x, i) => '<li>' + (i + 1) + '. ' + esc(x.key) + ' เป็นจำนวนเงิน ' + esc(M.amt(x.amount)) +
        '<br><small>' + x.descs.map(esc).join(' · ') + '</small></li>').join('') +
      '<li class="memo-total">รวมเป็นจำนวนเงินทั้งสิ้น ' + esc(M.amt(r.amount)) + '</li></ol>' +
      (M.invCodes.length > 1 ? '<p class="memo-inv">บริษัทที่ลงทุน: ' + M.invCodes.map((c) => esc(c) + ' ' + money(M.byInv[c]) + ' บาท').join(' · ') + '</p>' : '') +
      (edit ? '<p class="mf-note no-print">ยอดเงินในรายการด้านบนและตารางด้านล่างระบบคำนวณจากคำขอ — ถ้าต้องการเปลี่ยนยอด ให้แก้ที่คำขอ</p>' : '') +

      '<table class="memo-sum"><thead><tr><th style="width:3rem">ลำดับ</th><th>รายการงบประมาณ</th><th class="num" style="width:9rem">จำนวนเงิน (บาท)</th></tr></thead><tbody>' +
      '<tr><td class="center">1</td><td>กรอบวงเงินงบที่ได้รับอนุมัติ' + (M.capexItems.length ? ' (' + esc(M.scopeCodes) + ')' : ' (' + esc(b.code) + ')') + '</td>' + cell(money(M.approved)) + '</tr>' +
      '<tr><td class="center">2</td><td>หัก : เบิกใช้งบไปแล้ว' + (M.priorRows.length ? M.priorRows.map((x) => '<br><small>- ' + esc(x.label) + '</small>').join('') : '<br><small>- ยังไม่มี</small>') + '</td>' +
      cell(M.priorRows.length ? M.priorRows.map((x) => paren(x.amount)).join('<br><br>') : '-') + '</tr>' +
      '<tr><td class="center">3</td><td>ขอเบิกใช้ ครั้งที่ ' + M.seq + ' :' + g.map((x) => '<br><small>- ' + esc(x.key) + '</small>').join('') + '</td>' +
      cell(g.map((x) => money(x.amount)).join('<br>')) + '</tr>' +
      '<tr><td></td><td><strong>งบประมาณคงเหลือหลังการเบิกใช้ ครั้งที่ ' + M.seq + '</strong></td>' + cell('<strong>' + moneyCell(M.after) + '</strong>') + '</tr></tbody></table>' +
      '<p>จึงขอเบิกใช้งบ ครั้งที่ ' + M.seq + ' รวมเป็นเงินทั้งสิ้น ' + esc(M.amt(r.amount)) + '</p>' +

      '<p class="memo-close">จึงเรียนมาเพื่อโปรดพิจารณาลงนาม</p>' +
      '<div class="memo-signoff"><div>ขอแสดงความนับถือ</div><div class="memo-sig-line"></div>' +
      '<div>(' + inp('signerName', 'ชื่อผู้ลงนามเสนอ', 'mf-center') + ')</div><div>' + inp('signerTitle', 'ตำแหน่ง', 'mf-center') + '</div></div>' +

      signTable('reviewers', 'ทบทวน และให้ความเห็นชอบ') +
      signTable('approvers', 'ผู้พิจารณาอนุมัติ' + rq) +
      (edit ? '' : '<p class="note no-print">เมื่อผู้บริหารลงนามแล้ว ให้สแกน / ถ่ายรูป แนบในคำขอเบิกใช้งบ พร้อมชื่อผู้บริหารที่ลงนาม ก่อนส่งให้ผู้คุมงบตรวจสอบ</p>') +
      '</article>';
  }

  const MEMO_LOGO = 'img/logo-precise.png?v=1';
  /** หัวกระดาษ Memo: โลโก้ของบริษัท (ตั้งที่ ข้อมูลหลัก > บริษัท) หรือโลโก้กลุ่มบริษัท และคำว่า Memo ชิดขวา */
  function memoLetterhead(code) {
    const c = db.master.companies.find((x) => x.code === code) || { code };
    // โลโก้ตั้งต้น = โลโก้กลุ่มบริษัท (img/logo-precise.png) · อัปโหลดโลโก้เฉพาะบริษัทได้ที่ข้อมูลหลัก
    const src = c.logo && /^data:image\//.test(c.logo) ? c.logo : MEMO_LOGO;
    const logo = '<img class="lh-img" src="' + esc(src) + '" alt="' + esc(c.name || c.code || 'โลโก้บริษัท') + '">';
    return '<div class="memo-letterhead"><div class="lh-logo">' + logo + '</div><div class="lh-title">Memo</div></div>';
  }
  /** ผู้บริหารที่ลงนามอนุมัติ Memo = รายชื่อผู้พิจารณาอนุมัติใน Memo */
  const memoSigners = (r) => memoDocOf(memoModel(budgetById(r.budgetId), r)).approvers.join(' / ');
  /** ผู้ขอแก้ไข Memo ได้ระหว่างรอแนบ Memo ที่เซ็นแล้ว */
  const canEditMemo = (r) => r.status === 'memo' && (r.requesterId === me().id || proxyOf(budgetById(r.budgetId))) && can('request.create');

  /** หน้า Memo ของคำขอ (#/request/:id/memo) — กรอกตามโครงเอกสาร · ?view=1 = ฉบับพิมพ์ */
  function viewRequestMemo(id, params) {
    const r = requestById(id);
    if (!r) return notFound();
    const b = budgetById(r.budgetId);
    const editable = canEditMemo(r);
    if (editable && !(params && params.get('view'))) {
      return '<div class="page-head no-print"><div><h1>กรอก Memo · ' + esc((r.memo || {}).no || r.no) + '</h1>' +
        '<div class="page-sub">กรอกข้อมูลในช่องตามโครงแบบฟอร์ม Memo ของบริษัท (ค่าเริ่มต้นดึงจากคำขอและข้อมูลหลัก) แล้วกด "บันทึกและดูฉบับพิมพ์"</div></div></div>' +
        takeFlash() +
        '<form id="memoDocForm" data-id="' + r.id + '">' +
        '<div class="actions no-print memo-toolbar"><button class="btn primary" type="submit" data-mf-go="view">บันทึกและดูฉบับพิมพ์</button>' +
        '<button class="btn" type="submit" data-mf-go="stay">บันทึก</button>' +
        (r.memoDoc ? '<button class="btn" type="button" id="memoDocReset">ใช้ค่าเริ่มต้นจากระบบ</button>' : '') +
        '<a class="btn" href="#/request/' + r.id + '">กลับไปที่คำขอ</a></div>' +
        memoHtml(b, r, true) + '</form>';
    }
    return '<div class="actions no-print" style="margin:0 0 1rem"><button class="btn primary" onclick="window.print()">พิมพ์ / บันทึกเป็น PDF</button>' +
      (editable ? '<a class="btn" href="#/request/' + r.id + '/memo">แก้ไข Memo</a>' : '') +
      '<a class="btn" href="#/request/' + r.id + '">กลับไปที่คำขอ</a></div>' + takeFlash() + memoHtml(b, r, false);
  }

  function bindMemoDoc() {
    const form = document.getElementById('memoDocForm');
    if (!form) return;
    const isBudget = form.dataset.kind === 'budget';
    const r = isBudget ? null : requestById(form.dataset.id);
    const ob = isBudget ? budgetById(form.dataset.id) : null;
    let goView = true;
    form.querySelectorAll('[data-mf-go]').forEach((btn) => btn.addEventListener('click', () => { goView = btn.dataset.mfGo === 'view'; }));
    // ช่องข้อความยืดตามเนื้อหา
    const grow = (el) => { el.style.height = 'auto'; el.style.height = el.scrollHeight + 2 + 'px'; };
    form.querySelectorAll('textarea.mf').forEach(grow);
    form.addEventListener('input', (e) => { if (e.target.matches('textarea.mf')) grow(e.target); });
    form.addEventListener('click', (e) => {
      const add = e.target.closest('[data-mf-add]');
      if (add) {
        const k = add.dataset.mfAdd;
        const tb = form.querySelector('[data-mf-list="' + k + '"]');
        tb.insertAdjacentHTML('beforeend', '<tr><td><div class="mf-row"><input class="mf" name="md_' + k + '" placeholder="ชื่อ / ตำแหน่ง" aria-label="ชื่อ / ตำแหน่ง">' +
          '<button type="button" class="btn small bad no-print" data-mf-del title="ลบแถว" aria-label="ลบแถว">' + ICO.close + '</button></div></td><td>' + (k === 'reviewers' ? '☐ เห็นชอบ &nbsp; ☐ ไม่เห็นชอบ' : '☐ อนุมัติ &nbsp; ☐ ไม่อนุมัติ') + '</td><td></td><td></td></tr>');
        tb.lastElementChild.querySelector('input').focus();
      }
      if (e.target.matches('[data-mf-del]')) e.target.closest('tr').remove();
    });
    const reset = document.getElementById('memoDocReset');
    if (reset) reset.addEventListener('click', () => {
      if (!confirm('ล้างข้อความที่กรอกไว้ แล้วใช้ค่าเริ่มต้นจากคำขอและข้อมูลหลัก?')) return;
      if (isBudget) delete ob[memoKeyOf(ob)].doc; else delete r.memoDoc;
      save();
      render();
    });
    guard(form, [{ btn: 'button[type="submit"]', missing: (f) => [
      !filled(f.elements.md_to) && 'เรียน',
      !filled(f.elements.md_subject) && 'เรื่อง',
      !filled(f.elements.md_background) && 'เรื่องสืบเนื่อง',
      !Array.from(form.querySelectorAll('[name="md_approvers"]')).some((x) => x.value.trim()) && 'ผู้พิจารณาอนุมัติอย่างน้อย 1 คน'
    ] }], '.memo-toolbar');
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const val = (k) => (form.elements['md_' + k] ? form.elements['md_' + k].value.trim() : '');
      const list = (k) => Array.from(form.querySelectorAll('[name="md_' + k + '"]')).map((x) => x.value.trim()).filter(Boolean);
      const doc = {};
      MEMO_DOC_KEYS.forEach((k) => { doc[k] = k === 'reviewers' || k === 'approvers' ? list(k) : val(k); });
      if (isBudget) {
        const key = memoKeyOf(ob);
        const first = !ob[key];
        if (first) ob[key] = { no: nextMemoNo(ob.type, ob.company), files: [], createdAt: new Date().toISOString() };
        ob[key].doc = doc;
        addHistory(ob, (first ? 'ทำ' : 'แก้ไข') + (ob.type === 'CBS' ? ' Memo ขออนุมัติงบ OPEX' : ' Memo ขอดำเนินการใช้งบ'), '', ob[key].no);
        save();
        setFlash('success', 'บันทึก Memo ' + ob[key].no + ' แล้ว' + (goView ? ' — พิมพ์ให้' + (ob.type === 'CBS' ? 'ผู้อนุมัติ' : 'ผู้บริหาร') + 'เซ็น แล้วแนบไฟล์ที่เซ็นแล้วในหน้างบ' : ''));
        if (goView) go('#/budget/' + ob.id + '/memo?view=1'); else render();
        return;
      }
      r.memoDoc = doc;
      addEvent(r, 'กรอก / แก้ไข Memo ' + ((r.memo || {}).no || ''), '');
      save();
      setFlash('success', 'บันทึก Memo แล้ว' + (goView ? ' — พิมพ์ให้ผู้บริหารเซ็น แล้วแนบไฟล์ที่เซ็นแล้วในหน้าคำขอ' : ''));
      if (goView) go('#/request/' + r.id + '/memo?view=1'); else render();
    });
  }

  /** ยอด ณ วันที่ออกเอกสาร ของทั้งโครงการ (ids = null) หรือของรายการที่ระบุ: งบ / ใช้ก่อนหน้า / ครั้งนี้ / คงเหลือ */
  function balanceAt(r, b, ids, approvedOverride) {
    const approved = approvedOverride !== undefined ? approvedOverride : ids ? round2(b.items.filter((x) => ids.includes(x.id)).reduce((s, x) => s + itemTotal(x), 0)) : budgetTotal(b);
    const before = round2(db.requests
      .filter((x) => x.budgetId === b.id && x.id !== r.id && (x.status === 'approved' || x.status === 'closed') && x.approvedAt <= r.approvedAt)
      .reduce((s, x) => s + (x.status === 'closed' ? (linesAmount(x, ids) ? cutTotal(x) * linesAmount(x, ids) / x.amount : 0) : linesAmount(x, ids)), 0));
    const now = linesAmount(r, ids);
    return { approved, before, now, after: round2(approved - before - now) };
  }

  function viewDocument(id) {
    const r = requestById(id);
    if (!r) return notFound();
    if (r.status === 'cancelled' && r.docNo) return '<div class="alert error">เอกสารเลขที่ ' + esc(r.docNo) + ' ถูกยกเลิกแล้ว ใช้แนบขอซื้อไม่ได้</div>';
    if (r.status !== 'approved' && r.status !== 'closed') return '<div class="alert error">คำขอนี้ยังไม่ผ่านการตรวจสอบของผู้คุมงบ จึงยังไม่มีเอกสาร</div>';
    const b = budgetById(r.budgetId);
    const isCapex = r.type === 'CAPEX';
    const perItem = b.structure !== 'project';
    const proj = balanceAt(r, b, null);
    const tr = (k, v) => '<tr><th style="width:34%">' + k + '</th><td>' + v + '</td></tr>';
    const balanceTable = (title, bal) => '<table><thead><tr><th colspan="2">' + title + '</th></tr></thead><tbody>' +
      tr('จำนวนเงินงบประมาณ (รวม VAT)', '<span class="num-cell">' + money(bal.approved) + ' บาท</span>') +
      tr('ใช้/จองงบประมาณไปแล้วก่อนหน้า', '<span class="num-cell">' + money(bal.before) + ' บาท</span>') +
      tr('จำนวนงบประมาณที่ขอใช้ครั้งนี้ (รวม VAT)', '<span class="num-cell"><strong>' + money(bal.now) + ' บาท</strong></span>') +
      tr('งบประมาณคงเหลือ (หลังใช้ครั้งนี้)', '<span class="num-cell">' + moneyCell(bal.after) + ' บาท</span>') + '</tbody></table>';

    const head = '<header><div><h1>' + esc(companyMap()[b.company] || b.company) + '</h1><div class="doc-sub">' +
      'ใบเบิกใช้งบ (' + (isCapex ? 'งบลงทุน CAPEX' : 'งบดำเนินงาน OPEX') + ')</div></div>' +
      '<div class="docno">เลขที่เบิกใช้งบ <strong>' + esc(r.docNo) + '</strong><br>วันที่ออกเอกสาร ' + fmtDay(r.approvedAt) +
      '<br><span class="stamp">ผู้คุมงบตรวจสอบแล้ว</span>' + (r.status === 'closed' ? '<br><span class="stamp">ปิดยอดแล้ว</span>' : '') + '</div></header>';
    const poCuts = (r.cuts || []).filter((c) => c.kind === 'po');
    const poText = r.useType !== 'prpo' ? '- (ไม่ต้องออก PO)' : poCuts.length
      ? poCuts.map((c) => esc((c.inst ? 'งวดที่ ' + c.inst + ' · ' : '') + (c.prNo ? 'PR ' + c.prNo + ' / ' : '') + 'PO ' + c.poNo) + ' · ' + money(c.amount) + ' บาท').join('<br>') : 'รอจัดซื้อออก PO';

    const info = '<div class="section"><table><tbody>' +
      tr('รหัสโครงการ (Project No.)', esc(b.code + ' ' + b.name)) +
      (isCapex && perItem ? tr('รหัสรายการย่อย (Item No.)', reqItems(b, r).map((x) => esc(x.code + ' ' + x.name)).join('<br>')) : '') +
      tr('ประเภทการใช้งบ', esc((USE_TYPES[r.useType] || {}).label || '-')) +   // เอกสารบอกแค่ประเภท ไม่ต้องอธิบายขั้นตอน
      tr('วันที่ขอใช้งบ', fmtDay(r.createdAt)) +
      tr('ชื่อผู้ขอใช้งบประมาณ', esc(userName(r.requesterId) + ' · ' + b.department)) +
      (r.deliveryDate ? tr('วันที่ส่งมอบ/วางบิล', fmtDay(r.deliveryDate)) : '') +
      (r.payDueDate ? tr('วันที่กำหนดจ่ายเงิน', fmtDay(r.payDueDate)) : '') +
      (r.requestDate ? tr('วันที่เบิก', fmtDay(r.requestDate)) : '') +
      (r.purpose ? tr('วัตถุประสงค์ในการใช้งบ', esc(r.purpose)) : '') +
      tr(r.useType === 'advance' || r.useType === 'reimburse' ? 'ผู้รับเงิน (พนักงาน)' : 'Supplier (ผู้รับเงิน)', esc(r.payee || '-')) +
      tr('PR / PO No.', poText) +
      (r.overItem > 0 ? tr('หมายเหตุ: ใช้เกินงบรายการ', money(r.overItem) + ' บาท (อยู่ในงบรวมของโครงการ)' + (r.requesterReason ? '<br>เหตุผลผู้ขอ: ' + esc(r.requesterReason) : '')) : '') +
      (r.memo ? tr('Memo ผู้บริหาร', 'เลขที่ ' + esc(r.memo.no) + (r.memo.by ? ' · เซ็นโดย ' + esc(r.memo.by) : '')) : '') +
      (r.approverNote ? tr('Note ผู้คุมงบ', esc(r.approverNote)) : '') +
      (r.status === 'closed' && r.closed ? tr('ปิดยอด', 'ใช้จริง ' + money(r.closed.actual) + ' บาท' + (r.closed.returned > 0 ? ' · คืนเข้างบ ' + money(r.closed.returned) + ' บาท' : '') + (r.closed.over > 0 ? ' · เกินที่ขอ ' + money(r.closed.over) + ' บาท' : '')) : '') +
      (planText(r) ? tr('เงื่อนไขการจ่าย', planDetailHtml(r)) : '') +
      '</tbody></table></div>';

    let detail = '<div class="section"><h2>รายละเอียดการใช้งบประมาณ</h2>';
    if (!perItem) {
      detail += balanceTable('ระดับโครงการ: ' + esc(b.code), proj);
    } else {
      detail += balanceTable('ระดับโครงการ: ' + esc(b.code), proj) +
        '<table style="margin-top:.75rem"><thead><tr><th>' + (isCapex ? 'ระดับรายการย่อย (Item No.)' : 'รายการต้นทุน') + '</th><th class="num">งบ</th><th class="num">ใช้ก่อนหน้า</th><th class="num">ครั้งนี้</th><th class="num">คงเหลือ</th></tr></thead><tbody>' +
        uniq(reqItemIds(r).map((iid) => (budgetNodeOf(b, itemById(b, iid) || {}) || {}).id)).map((nid) => {
          const it = itemById(b, nid) || {};
          const bal = balanceAt(r, b, leafIdsUnder(b, it), itemTotal(it));
          return '<tr><td>' + esc(it.code + ' ' + it.name) + '</td><td class="num">' + money(bal.approved) + '</td><td class="num">' + money(bal.before) +
            '</td><td class="num">' + money(bal.now) + '</td><td class="num">' + moneyCell(bal.after) + '</td></tr>';
        }).join('') + '</tbody></table>';
    }
    detail += '</div>';

    const withCat = isCapex && r.lines.some((l) => l.category);
    const withSup = r.lines.some((l) => l.supplier);
    const lines = '<div class="section"><h2>รายการที่ขอใช้ครั้งนี้</h2><table><thead><tr><th style="width:2rem">#</th>' +
      (withCat ? '<th>รายการ</th>' : isCapex ? (perItem ? '<th>รายการย่อย (Item No.)</th>' : '') : '<th>รายการต้นทุน / GL</th>') + (withSup ? '<th>Supplier</th>' : '') + '<th>' + (isCapex ? 'รายการที่ซื้อ / จ่าย' : 'รายละเอียด') + '</th>' +
      '<th class="num">ก่อน VAT</th><th class="num">VAT 7%</th><th class="num">รวม</th></tr></thead><tbody>' +
      r.lines.map((l, i) => {
        const it = itemById(b, l.itemId) || {};
        return '<tr><td>' + (i + 1) + '</td>' +
          (withCat ? '<td>' + esc(l.category || '-') + '</td>' : isCapex ? (perItem ? '<td>' + esc(it.code + ' ' + it.name) + '</td>' : '') : '<td>' + esc(it.code + ' ' + it.name) + (lineGl(b, l).code ? '<br><small>GL ' + esc(lineGl(b, l).code + ' ' + (lineGl(b, l).name || '')) + '</small>' : '') + '</td>') +
          (withSup ? '<td>' + esc(l.supplier || '-') + '</td>' : '') + '<td>' + esc(l.description) + '</td><td class="num">' + money(l.amountBeforeVat) + '</td><td class="num">' + money(l.vat) + '</td><td class="num">' + money(l.amount) + '</td></tr>';
      }).join('') +
      '<tr><th colspan="' + ((isCapex && !withCat && !perItem ? 2 : 3) + (withSup ? 1 : 0)) + '" class="right">รวมทั้งสิ้น</th><td class="num">' + money(r.amountBeforeVat) + '</td><td class="num">' + money(r.vat) +
      '</td><td class="num"><strong>' + money(r.amount) + '</strong></td></tr></tbody></table></div>';

    // ท้ายกระดาษ: ใบเบิกใช้งบอนุมัติในระบบแล้ว ไม่ต้องเซ็น — แสดงว่าใครสร้าง ใครอนุมัติ เมื่อไร (พิมพ์แนบงานอื่นต่อได้เลย)
    const who = (id) => { const x = user(id); return x ? esc(x.name) + (x.title ? '<br><small>' + esc(x.title) + '</small>' : '') : esc(userName(id)); };
    const approved = (r.steps || []).filter((x) => x.status === 'approved' && x.by);
    const trail = [['สร้างคำขอ', who(r.requesterId) + (r.proxyBy ? '<br><small>ทำแทนโดย ' + esc(userName(r.proxyBy)) + '</small>' : ''), fmtDate(r.createdAt)]]
      .concat(approved.length
        ? approved.map((x) => ['อนุมัติ' + (x.label ? ' (' + esc(x.label) + ')' : ''), who(x.by), fmtDate(x.at)])
        : [['อนุมัติ (ผู้คุมงบตรวจสอบ)', '-', fmtDate(r.approvedAt)]]);
    const signs = '<div class="section approval-trail"><h2>การอนุมัติในระบบ</h2><table><thead><tr><th style="width:26%">ขั้นตอน</th><th>ผู้ดำเนินการ</th><th style="width:24%">วันที่ / เวลา</th></tr></thead><tbody>' +
      trail.map((t) => '<tr><td>' + t[0] + '</td><td>' + t[1] + '</td><td>' + t[2] + '</td></tr>').join('') + '</tbody></table></div>';   // ท้ายเอกสารไม่มีข้อความอธิบาย

    // หน้าสุดท้าย (ขึ้นหน้าใหม่ตอนพิมพ์): รายการที่เคยเบิกใช้ไปแล้วของงบนี้ก่อนใบนี้ — ไว้ตรวจสอบเมื่อ Business นำเอกสารไปแนบต่อที่อื่น
    // เงื่อนไขเดียวกับ "ใช้/จองไปแล้วก่อนหน้า" ใน balanceAt (ยอดรวมท้ายตารางจึงตรงกัน)
    const prevReqs = db.requests
      .filter((x) => x.budgetId === b.id && x.id !== r.id && (x.status === 'approved' || x.status === 'closed') && x.approvedAt <= r.approvedAt)
      .sort((x, y) => String(x.approvedAt).localeCompare(String(y.approvedAt)) || String(x.docNo || '').localeCompare(String(y.docNo || '')));
    const prevAmt = (x) => (x.status === 'closed' ? cutTotal(x) : linesAmount(x, null));
    const prevText = (x) => esc(x.purpose || ((x.lines || [])[0] || {}).description || '-');
    // เป็นกระดาษแผ่นแยก (article.doc ของตัวเอง) ทั้งตอน Preview บนจอและตอนพิมพ์ — มีหัวบริษัท + เลขที่ใบเบิกกำกับ เผื่อแยกแนบเฉพาะแผ่นนี้
    const prevPage = '<article class="doc doc-prev"><header><div><h1>' + esc(companyMap()[b.company] || b.company) + '</h1><div class="doc-sub">รายการที่เคยเบิกใช้ไปแล้วของงบนี้</div></div>' +
      '<div class="docno">แนบใบเบิกใช้งบเลขที่ <strong>' + esc(r.docNo) + '</strong><br>วันที่ออกเอกสาร ' + fmtDay(r.approvedAt) + '</div></header><div class="section">' +
      '<table><tbody>' + tr('รหัสโครงการ (Project No.)', esc(b.code + ' ' + b.name)) +
      tr('จำนวนเงินงบประมาณ (รวม VAT)', '<span class="num-cell">' + money(proj.approved) + ' บาท</span>') + '</tbody></table>' +
      (prevReqs.length
        ? '<table style="margin-top:.75rem"><thead><tr><th style="width:2rem">#</th><th>เลขที่เบิกใช้งบ</th><th>วันที่อนุมัติ</th><th>วัตถุประสงค์ / รายการ</th><th>ผู้รับเงิน</th><th class="num">จำนวนเงิน (รวม VAT)</th></tr></thead><tbody>' +
          prevReqs.map((x, i) => '<tr><td>' + (i + 1) + '</td><td>' + esc(x.docNo || x.no || '-') + (x.status === 'closed' ? '<br><small>ปิดยอดแล้ว</small>' : '') + '</td><td>' + fmtDay(x.approvedAt) + '</td><td>' + prevText(x) +
            '</td><td>' + esc(x.payee || '-') + '</td><td class="num">' + money(prevAmt(x)) + '</td></tr>').join('') +
          '<tr><th colspan="5" class="right">รวมใช้/จองไปแล้วก่อนหน้า</th><td class="num"><strong>' + money(proj.before) + '</strong></td></tr></tbody></table>'
        : '<p style="margin-top:.75rem">ยังไม่เคยมีการเบิกใช้งบนี้มาก่อนใบนี้</p>') +
      '<table style="margin-top:.75rem"><tbody>' +
      tr('ใช้/จองไปแล้วก่อนหน้า', '<span class="num-cell">' + money(proj.before) + ' บาท</span>') +
      tr('ใบเบิกนี้ (เลขที่ ' + esc(r.docNo) + ')', '<span class="num-cell">' + money(proj.now) + ' บาท</span>') +
      tr('งบประมาณคงเหลือ (หลังใช้ครั้งนี้)', '<span class="num-cell"><strong>' + moneyCell(proj.after) + ' บาท</strong></span>') + '</tbody></table></div></article>';

    return '<div class="actions no-print" style="margin:0 0 1rem">' +
      '<button class="btn primary" onclick="window.print()">พิมพ์ / บันทึกเป็น PDF</button></div>' +
      '<article class="doc">' + head + info + detail + lines + signs + '</article>' + prevPage;
  }


  // ---------------------------------------------------------------- dashboard

  const TH_MONTH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  const monthLabel = (key) => TH_MONTH[Number(key.slice(5, 7)) - 1] + ' ' + String((Number(key.slice(0, 4)) + 543) % 100);

  // ---------------------------------------------------------------- รายงานการใช้งบประมาณ (#/dashboard) — ตามแบบที่เจ้าของระบบกำหนด
  /*
   * งบที่ "อนุมัติแล้ว" = ผู้คุมงบลงงบให้แล้ว (รอเปิดใช้ / ส่ง Memo / ส่งกลับ Memo) + เปิดใช้แล้ว — ไม่นับร่าง / รอตรวจ / ส่งกลับ / ยกเลิก
   * ตัดงบแล้ว / จองไว้ / คงเหลือใช้ได้ คิดจากงบที่เปิดใช้แล้วเท่านั้น (usage()) · คงเหลือใช้ได้ = งบเปิดใช้ − ตัดงบแล้ว − จองไว้
   */
  const RP_TYPES = [['CAPEX', 'CAPEX'], ['CBS', 'OPEX']];
  /** ตัวกรองของหน้ารายงาน (ปี / บริษัท / ประเภท) จาก URL */
  function reportFilter(params) {
    // งบที่อนุมัติแล้ว (ลงงบให้ Business แล้ว + เปิดใช้แล้ว) ที่ผู้ใช้มองเห็น — งบที่ยังไม่เปิดใช้ Business เห็นเฉพาะของตน (ธุรการเห็นเฉพาะที่เปิดใช้แล้ว)
    const all = db.budgets.filter((b) => CF_STATES.includes(b.state || 'active') && (canViewAll() ? budgetScoped(b) : isLive(b) ? actsFor(b) || deptSees(b) : !!b.ownerId && b.ownerId === me().id));
    const years = uniq(all.map((b) => String(b.fiscalYear))).sort().reverse();
    const thisYear = String(new Date().getFullYear());
    const year = params.has('year') ? params.get('year') : (years.includes(thisYear) ? thisYear : 'all');
    const company = params.get('company') || 'all';
    const type = TYPE_LABEL[params.get('type')] ? params.get('type') : 'all';
    const list = all.filter((b) => (year === 'all' || String(b.fiscalYear) === year) && (company === 'all' || b.company === company) && (type === 'all' || b.type === type));
    return { all, years, year, company, type, list, qs: 'year=' + encodeURIComponent(year) + '&company=' + encodeURIComponent(company) + '&type=' + encodeURIComponent(type) };
  }
  /** ช่องตัวกรอง (ใช้ซ้ำทั้งหัวหน้าและแผงตาราง — data-dash ชื่อเดียวกัน) */
  function reportFilters(f, opts) {
    const sel = (name, label, options, cur) => '<label class="field"><span>' + label + '</span><div class="select-wrap"><select data-dash="' + name + '" aria-label="' + label + '">' +
      options.map(([v, t]) => opt(v, t, cur)).join('') + '</select></div></label>';
    return sel('year', 'ปีงบประมาณ', [['all', 'ทุกปี']].concat(f.years.map((y) => [y, y])), f.year) +
      sel('company', 'บริษัท', [['all', 'ทุกบริษัท']].concat(uniq(f.all.map((b) => b.company)).sort().map((c) => [c, c])), f.company) +
      (opts && opts.noType ? '' : sel('type', 'ประเภทงบ', [['all', 'ทั้งหมด']].concat(RP_TYPES.map(([k, n]) => [k, k === 'CBS' ? n + ' (' + OPEX_NOTE + ')' : n])), f.type));
  }
  const rpPct = (v, of) => (of > 0 ? ((v / of) * 100).toFixed(2) : '0.00') + '%';
  const rpBarW = (v, of) => (of > 0 ? Math.max(0, Math.min(100, (v / of) * 100)) : 0);
  /** ยอดรวมของชุดงบ: อนุมัติแล้ว (ทั้งหมด) / เปิดใช้แล้ว + ตัดงบ / จอง / คงเหลือ ของงบที่เปิดใช้แล้ว */
  function reportSums(list) {
    const t = { n: 0, approved: 0, openN: 0, open: 0, used: 0, reserved: 0, remaining: 0 };
    list.forEach((b) => {
      if (!CF_STATES.includes(b.state || 'active')) return;
      t.n += 1;
      t.approved = round2(t.approved + budgetTotal(b));
      if (!isLive(b)) return;
      const u = usage(b);
      t.openN += 1;
      t.open = round2(t.open + u.approved); t.used = round2(t.used + u.used); t.reserved = round2(t.reserved + u.reserved); t.remaining = round2(t.remaining + u.remaining);
    });
    return t;
  }
  const rpTile = (label, value, sub, foot, cls, valCls) => '<div class="stat-tile' + (cls ? ' ' + cls : '') + '"><div class="stat-head"><span class="stat-label">' + label + '</span><span class="stat-unit">บาท</span></div>' +
    '<span class="stat-value' + (valCls ? ' ' + valCls : '') + '">' + value + '</span><span class="stat-sub">' + sub + '</span>' + (foot ? '<span class="stat-foot">' + foot + '</span>' : '') + '</div>';

  function viewDashboard(params) {
    if (!can('report.view')) return '<div class="alert error">ไม่มีสิทธิ์ดูรายงาน</div>';
    const f = reportFilter(params);
    const t = reportSums(f.list);
    const approvedList = f.list.filter((b) => CF_STATES.includes(b.state || 'active'));
    const activeList = approvedList.filter(isLive);
    const coCount = uniq(activeList.map((b) => b.company)).length;

    // ---- สรุปงบประมาณ (อนุมัติแล้วทั้งหมด / เปิดใช้แล้ว / ยังไม่เปิดใช้)
    const notOpen = round2(t.approved - t.open);
    const summary = '<div class="rp-sec"><h2>สรุปงบประมาณ</h2><span class="muted">' + (canViewAll() ? 'ทุกงบที่คุณเห็น' : 'งบของคุณและของหน่วยงานเดียวกัน') + ' · ตามตัวกรองด้านบน</span></div>' +
      '<div class="stat-tiles cols-3">' +
      rpTile('งบประมาณทั้งหมด', money(t.approved), 'รวมวงเงินงบที่เปิดใช้แล้วและยังไม่เปิดใช้', 'งบทั้งหมด ' + t.n + ' งบ', '', 'is-accent') +
      rpTile('งบประมาณที่เปิดใช้แล้ว', money(t.open), rpPct(t.open, t.approved) + ' ของงบประมาณทั้งหมด', 'งบที่เปิดใช้แล้ว ' + t.openN + ' งบ') +
      rpTile('งบประมาณคงเหลือที่ยังไม่เปิดใช้', money(notOpen), rpPct(notOpen, t.approved) + ' ของงบประมาณทั้งหมด', 'งบที่ยังไม่เปิดใช้ ' + (t.n - t.openN) + ' งบ', 'is-warn', 'is-warn') + '</div>';

    // ---- สรุปการใช้งบที่เปิดใช้แล้ว
    const usageTiles = '<div class="rp-sec"><h2>สรุปการใช้งบที่เปิดใช้แล้ว</h2><span class="muted">' + t.openN + ' งบ · ' + coCount + ' บริษัท</span></div>' +
      '<div class="stat-tiles">' +
      rpTile('วงเงินงบที่เปิดใช้แล้ว', money(t.open), 'เปิดใช้แล้ว ' + t.openN + ' งบ · ' + coCount + ' บริษัท') +
      rpTile('ตัดงบแล้ว', money(t.used), rpPct(t.used, t.open) + ' ของงบประมาณที่เปิดใช้แล้ว', '', '', 'is-accent') +
      rpTile('จองไว้ (ยังไม่ตัดงบ)', money(t.reserved), rpPct(t.reserved, t.open) + ' ของงบประมาณที่เปิดใช้แล้ว', '', '', 'is-warn') +
      rpTile('คงเหลือใช้ได้', moneyCell(t.remaining), rpPct(t.remaining, t.open) + ' ของงบประมาณที่เปิดใช้แล้ว', '', t.remaining < 0 ? '' : 'is-ok', t.remaining < 0 ? 'is-bad' : 'is-ok') + '</div>';

    // ---- ภาพรวมการใช้งบประมาณ แยก CAPEX / OPEX
    const types = RP_TYPES.filter(([k]) => f.type === 'all' || f.type === k);
    const typeCard = ([k, name]) => {
      const s = reportSums(f.list.filter((b) => b.type === k));
      const spent = round2(s.used + s.reserved);
      return '<section class="card type-card is-' + k + '"><div class="type-card-head"><span class="type-pct">' + name + ' ' + rpPct(spent, s.open) + '</span>' +
        '<div><strong>ตัดงบแล้วและจองไว้รวม ' + money(spent) + ' บาท</strong><div class="muted section-hint">' + (k === 'CBS' ? 'OPEX ' + OPEX_NOTE + ' · ' : '') + 'จากวงเงินที่เปิดใช้แล้ว ' + money(s.open) + ' บาท</div></div></div>' +
        '<div class="bar" role="img" aria-label="' + name + ' ตัดงบแล้ว ' + rpPct(s.used, s.open) + ' จองไว้ ' + rpPct(s.reserved, s.open) + '">' +
        '<div class="used" style="width:' + rpBarW(s.used, s.open) + '%"></div><div class="reserved" style="width:' + rpBarW(s.reserved, s.open) + '%"></div></div>' +
        '<div class="type-vals"><div><span class="lbl is-used">ตัดงบแล้ว · ' + rpPct(s.used, s.open) + '</span><strong>' + money(s.used) + '</strong></div>' +
        '<div><span class="lbl is-warn">จองไว้ · ' + rpPct(s.reserved, s.open) + '</span><strong>' + money(s.reserved) + '</strong></div>' +
        '<div><span class="lbl is-ok">คงเหลือใช้ได้ · ' + rpPct(s.remaining, s.open) + '</span><strong>' + moneyCell(s.remaining) + '</strong></div></div>' +
        '<p class="muted small-note">ยอดคงเหลือหักทั้งยอดตัดงบและยอดจองแล้ว เพื่อให้เห็นวงเงินที่พร้อมใช้งานจริง' + (s.openN ? '' : ' · ยังไม่มีงบ ' + name + ' ที่เปิดใช้') + '</p></section>';
    };
    const nType = (k) => activeList.filter((b) => b.type === k).length;
    const overview = '<div class="rp-sec"><h2>ภาพรวมการใช้งบประมาณ</h2><span class="muted">' + types.map(([k, name]) => name + ' ' + nType(k) + ' งบ').join(' · ') + '</span></div>' +
      '<div class="type-cards' + (types.length === 1 ? ' is-single' : '') + '">' + types.map(typeCard).join('') + '</div>';

    // ---- สรุปงบตามบริษัท → หน่วยงาน (ยอดรายหน่วยงานรวมอยู่ในยอดบริษัทแล้ว)
    const cos = uniq(approvedList.map((b) => b.company)).sort();
    const cells = (s) => '<td class="num">' + s.openN + '</td><td class="num">' + money(s.approved) + '</td><td class="num">' + money(s.open) + '</td><td class="num">' + money(s.used) +
      '</td><td class="num">' + money(s.reserved) + '</td>';
    let deptN = 0;
    const body = cos.map((co) => {
      const inCo = approvedList.filter((b) => b.company === co);
      const s = reportSums(inCo);
      const depts = uniq(inCo.map((b) => b.department || '')).sort();
      deptN += depts.length;
      return '<tbody class="rp-co" data-co="' + esc(co) + '"><tr class="co-row"><td><div class="rp-name"><button type="button" class="rp-toggle" data-rp-toggle aria-expanded="true" aria-label="ซ่อน / แสดงหน่วยงานของ ' + esc(co) + '">' + ICO.down + '</button>' +
        '<div><strong>' + esc(co) + '</strong><div class="muted">' + esc(companyMap()[co] || '') + '</div></div></div></td>' + cells(s) +
        '<td class="num is-ok"><strong>' + moneyCell(s.remaining) + '</strong></td></tr>' +
        depts.map((d) => {
          const sd = reportSums(inCo.filter((b) => (b.department || '') === d));
          return '<tr class="dept-row"><td><div class="rp-dept"><strong>' + esc(d ? (deptName(d) && deptName(d) !== d ? d + ' · ' + deptName(d) : d) : 'ไม่ระบุหน่วยงาน') + '</strong><div class="muted">ภายใต้บริษัท ' + esc(co) + '</div></div></td>' +
            cells(sd) + '<td class="num">' + moneyCell(sd.remaining) + '</td></tr>';
        }).join('') + '</tbody>';
    }).join('');
    const table = '<section class="rr-panel rp-panel"><div class="rr-panel-head"><div><h2 class="rr-panel-title">สรุปงบตามบริษัท</h2><div class="muted section-hint">เปรียบเทียบวงเงิน ยอดคงเหลือ และสัดส่วนที่ตัดงบหรือจองไว้</div></div></div>' +
      (cos.length
        ? '<div class="rr-table-scroll"><table class="rr-data-table rp-table"><thead><tr><th>บริษัท / หน่วยงานที่ใช้งบ</th><th class="num">งบเปิดใช้</th><th class="num">งบที่อนุมัติทั้งหมด</th>' +
          '<th class="num">งบที่เปิดใช้แล้ว</th><th class="num">ตัดงบแล้ว</th><th class="num">จองไว้</th><th class="num">คงเหลือใช้ได้</th></tr></thead>' + body +
          '<tfoot><tr><td>รวมทั้งหมด</td>' + cells(t) + '<td class="num is-ok">' + moneyCell(t.remaining) + '</td></tr>' +
          '<tr class="rp-note"><td colspan="7" class="muted">ยอดรายหน่วยงานรวมอยู่ในยอดบริษัทแล้ว ไม่ต้องบวกซ้ำ</td></tr></tfoot></table></div>' +
          '<div class="rr-panel-foot rp-foot muted"><span>แสดง ' + cos.length + ' บริษัท · ' + deptN + ' หน่วยงาน · รวม ' + t.openN + ' งบที่เปิดใช้</span><span>คงเหลือใช้ได้ = งบเปิดใช้ − ตัดงบแล้ว − จองไว้</span></div>'
        : '<div class="empty">ไม่มีงบที่อนุมัติแล้วตามเงื่อนไขที่เลือก</div>') + '</section>';

    // ---- ไปหน้าแผนเทียบใช้จริงรายเดือน
    const banner = '<section class="rp-banner"><div><h2>เปรียบเทียบแผนกับการใช้จริงรายเดือน</h2><p class="muted">ดูแผน Cashflow รวมของงบ CAPEX เทียบยอดตัดงบจริงรายเดือน ตามปีงบประมาณ / บริษัทที่เลือก</p></div>' +
      '<a class="btn" href="#/dashboard/cashflow?' + f.qs + '">Cashflow →</a></section>';

    return '<div class="crumb">รายงาน / ภาพรวมงบประมาณ</div>' +
      '<div class="page-head"><div><h1>รายงานการใช้งบประมาณ</h1><div class="page-sub">ติดตามวงเงิน การตัดงบ และยอดคงเหลือ</div></div>' +
      (can('data.export') ? '<div class="head-actions"><a class="btn primary" href="#/export">ส่งออกรายงาน</a></div>' : '') + '</div>' +
      '<section class="card rp-filters">' + reportFilters(f) + '</section>' +
      summary + usageTiles + overview + table + banner;
  }

  // ---------------------------------------------------------------- สรุปการใช้งบประมาณ (บริษัท → หน่วยงาน → งบ → รายการดำเนินการ)

  /** ตัวกรองหน้าสรุปการใช้งบ (จำไว้ตลอดการใช้งาน — กลับมาหน้านี้แล้วยังเป็นค่าเดิม) · cos / depts ว่าง = ทั้งหมดที่มีสิทธิ์ */
  const bsFilter = { year: null, type: 'all', cos: [], depts: [], shut: new Set() }; // shut = งบที่ผู้ใช้ย่อรายการดำเนินการไว้ (ค่าเริ่มต้น = แสดงทุกงบ)
  /**
   * ชุดข้อมูลหน้าสรุป (โหมด Supabase): โหลดจาก v2_summary_load ทุกครั้งที่เปิดหน้านี้ — Business ได้ทุกงบของหน่วยงานตัวเอง (ดูอย่างเดียว)
   * ใบเบิกของคนอื่นเป็นแบบย่อ (_redacted: ยอด / สถานะ / เลขที่) แยกไว้ที่ reqUsage · ใช้เฉพาะหน้านี้ (สลับ db ชั่วคราวแล้วคืนค่า) — หน้าอื่นยังตามสิทธิ์เดิม
   */
  let bsDb = null;
  const withBsDb = (fn) => {
    if (!bsDb || bsDb.uid !== me().id) return fn();
    const keep = { budgets: db.budgets, requests: db.requests, reqUsage: db.reqUsage };
    db.budgets = bsDb.budgets; db.requests = bsDb.requests; db.reqUsage = bsDb.brief;
    try { return fn(); } finally { Object.assign(db, keep); }
  };
  async function loadBsDb() {
    const res = await window.RemoteApi.v2SummaryLoad();
    const isBrief = (d) => d.kind === 'request' && d.data && d.data._redacted;
    const shell = emptyDb();
    shell.budgets = res.docs.filter((d) => d.kind === 'budget').map((d) => d.data);
    shell.requests = res.docs.filter((d) => d.kind === 'request' && !isBrief(d)).map((d) => d.data);
    shell.changes = []; shell.log = [];
    shell.master = JSON.parse(JSON.stringify(db.master)); // migrate อาจเติมข้อมูลหลักจากงบ — ทำกับสำเนา ไม่แตะของจริง
    migrate(shell);
    bsDb = { uid: me().id, budgets: shell.budgets, requests: shell.requests, brief: res.docs.filter(isBrief).map((d) => d.data) };
  }
  /** Business เห็นทุกงบของหน่วยงานที่ตัวเองมีสิทธิ์ (ไม่ผูกกับเจ้าของงบ) — ตรงกับ v2_summary_load */
  const bsDeptOk = deptSees;
  /** งบที่ผู้ใช้มีสิทธิ์ดู: เฉพาะงบที่เปิดใช้แล้ว / ปิดงบแล้ว · ผู้คุมงบ / ผู้ดูทุกงบ = ทุกงบในบริษัทที่ดูแล · Business = ทุกงบของหน่วยงานตัวเอง · ธุรการ = งบที่ดูแลแทน */
  const bsVisible = () => db.budgets.filter((b) => isLive(b) && (canViewAll() ? budgetScoped(b) : actsFor(b) || bsDeptOk(b)));
  /** วงเงินตอนเปิดใช้งบ (ฉบับแรกของประวัติการปรับงบ) — ไม่มีประวัติ = วงเงินปัจจุบัน */
  const bsOpened = (b) => { const r = b.revisions && b.revisions[0]; return r && Number.isFinite(Number(r.total)) ? round2(Number(r.total)) : budgetTotal(b); };
  function bsSums(list) {
    const t = { n: 0, opened: 0, adjust: 0, avail: 0, spent: 0, remaining: 0 };
    list.forEach((b) => {
      const u = usage(b), o = bsOpened(b);
      t.n += 1;
      t.opened = round2(t.opened + o); t.adjust = round2(t.adjust + u.approved - o); t.avail = round2(t.avail + u.approved);
      t.spent = round2(t.spent + u.used + u.reserved); t.remaining = round2(t.remaining + u.remaining);
    });
    return t;
  }
  /** ยอดที่ใบเบิกนี้ตัด / จองจากทั้งงบ — สูตรเดียวกับ usageCalc (รวมทุกใบแล้วเท่ากับยอดใช้แล้วของงบ) */
  function bsReqUse(r) {
    if (!['memo', 'pending', 'approved', 'closed'].includes(r.status)) return null;
    const amt = linesAmount(r, null);
    if (isReserving(r)) return { used: 0, reserved: amt };
    const cut = r.amount > 0 ? cutTotal(r) * (amt / r.amount) : 0;
    return { used: round2(cut), reserved: r.status === 'approved' ? round2(Math.max(amt - cut, 0)) : 0 };
  }
  /** รายการดำเนินการของงบ เรียงตามวันที่: เปิดใช้งบ · ปรับเพิ่ม / ลด / โยกงบ (ประวัติการปรับงบฉบับถัดไป) · เบิกใช้งบ (ตัด + จองของใบนั้น) + คงเหลือสะสม */
  function bsLedger(b) {
    const revs = (b.revisions || []).slice().sort((x, y) => (Number(x.no) || 0) - (Number(y.no) || 0));
    const ev = [];
    if (!revs.length) ev.push({ at: b.activatedAt || '', k: 'open', amt: budgetTotal(b), seq: 0 });
    revs.forEach((rv, i) => {
      const tot = round2(Number(rv.total) || 0);
      ev.push(i === 0 ? { at: rv.at || b.activatedAt || '', k: 'open', amt: tot, note: rv.note, seq: 0 }
        : { at: rv.at || '', k: 'adj', amt: round2(tot - (Number(revs[i - 1].total) || 0)), note: rv.note, seq: i });
    });
    usageReqs().forEach((r) => {
      if (r.budgetId !== b.id) return;
      const c = bsReqUse(r);
      if (c) ev.push({ at: r.createdAt || r.submittedAt || '', k: 'req', amt: round2(c.used + c.reserved), c, r, seq: 1e6 });
    });
    // รายการที่ตัวเลขไม่เปลี่ยน (เช่น โยกงบภายในโครงการที่วงเงินรวมเท่าเดิม · ใบเบิกที่ยอดเป็น 0) ไม่ต้องขึ้น — ลิสนี้สรุปตัวเลขของงบ
    for (let i = ev.length - 1; i >= 0; i--) if (ev[i].k !== 'open' && Math.abs(ev[i].amt) < 0.005) ev.splice(i, 1);
    // เปิดใช้งบอยู่บนสุดเสมอ · ที่เหลือเรียงตามวันที่ (วันเดียวกัน: ปรับงบก่อนเบิก)
    ev.sort((x, y) => (y.k === 'open') - (x.k === 'open') || String(x.at).localeCompare(String(y.at)) || x.seq - y.seq);
    let bal = 0;
    ev.forEach((e) => { bal = round2(bal + (e.k === 'req' ? -e.amt : e.amt)); e.bal = bal; });
    return ev;
  }
  /** แถวรายการดำเนินการ: แสดงเฉพาะตัวเลขในคอลัมน์ที่ตรงกัน (เปิดใช้ / ปรับปรุง / ใช้แล้ว / คงเหลือสะสม) — รายละเอียด (วันที่ · ชนิด · เลขที่ใบเบิก · หมายเหตุ) อยู่ใน tooltip ของแถว */
  function bsLedgerRow(b, e, open) {
    const sign = (v) => (v > 0.005 ? '+' : '') + money(v);
    const r = e.r || {};
    const what = e.k === 'open' ? 'เปิดใช้งบ' : e.k === 'adj' ? (e.amt > 0.005 ? 'ปรับเพิ่มงบ' : e.amt < -0.005 ? 'ปรับลดงบ' : 'ปรับปรุงงบ (วงเงินเท่าเดิม)')
      : [r.no || r.docNo || 'เบิกใช้งบ', r.purpose, statusText(r)].filter(Boolean).join(' · ');
    const tip = [e.at ? fmtDay(e.at) : '', what, e.k !== 'req' ? e.note : ''].filter(Boolean).join(' · ');
    return '<tr class="led-row" data-bud="' + esc(b.id) + '"' + (open === false ? ' hidden' : '') + ' title="' + esc(tip) + '"><td></td>' +
      '<td class="num"></td><td class="num">' + (e.k === 'open' ? money(e.amt) : '') + '</td>' +
      '<td class="num' + (e.k === 'adj' ? (e.amt > 0.005 ? ' pos' : e.amt < -0.005 ? ' neg' : '') : '') + '">' + (e.k === 'adj' ? sign(e.amt) : '') + '</td>' +
      '<td class="num"></td><td class="num">' + (e.k === 'req' ? money(e.amt) : '') + '</td><td class="num">' + moneyCell(e.bal) + '</td></tr>';
  }
  /** ขอบเขตตามตัวกรอง: ตัวเลือกบริษัท / หน่วยงาน มาจากงบที่มีสิทธิ์ดูเท่านั้น (ตัดค่าที่เลือกไว้แต่ไม่มีสิทธิ์ / ไม่มีงบออก) — เรียกภายใน withBsDb */
  function bsScope() {
    const all = bsVisible();
    const years = uniq(all.map((b) => String(b.fiscalYear))).sort().reverse();
    const thisYear = String(new Date().getFullYear());
    if (bsFilter.year === null || (bsFilter.year !== 'all' && !years.includes(bsFilter.year))) bsFilter.year = years.includes(thisYear) ? thisYear : 'all';
    if (!RP_TYPES.some(([k]) => k === bsFilter.type)) bsFilter.type = 'all';
    const inYear = all.filter((b) => (bsFilter.year === 'all' || String(b.fiscalYear) === bsFilter.year) && (bsFilter.type === 'all' || b.type === bsFilter.type));
    const cos = uniq(all.map((b) => b.company)).sort();
    bsFilter.cos = bsFilter.cos.filter((c) => cos.includes(c));
    const inCos = all.filter((b) => !bsFilter.cos.length || bsFilter.cos.includes(b.company));
    const depts = uniq(inCos.map((b) => b.department || '')).sort();
    bsFilter.depts = bsFilter.depts.filter((d) => depts.includes(d));
    const list = inYear.filter((b) => (!bsFilter.cos.length || bsFilter.cos.includes(b.company)) && (!bsFilter.depts.length || bsFilter.depts.includes(b.department || '')));
    return { all, years, cos, depts, list };
  }
  const bsDeptText = (d) => (d ? deptLabel(d) : 'ไม่ระบุหน่วยงาน');
  const bsPickLabel = (key) => {
    const cur = bsFilter[key];
    if (!cur.length) return key === 'cos' ? 'ทุกบริษัท' : 'ทุกหน่วยงาน';
    if (cur.length === 1) return key === 'cos' ? cur[0] : bsDeptText(cur[0]);
    return 'เลือก ' + cur.length + (key === 'cos' ? ' บริษัท: ' + cur.join(', ') : ' หน่วยงาน: ' + cur.map((d) => d || 'ไม่ระบุ').join(', '));
  };
  const bsYearOpts = (s) => [['all', 'ทุกปี']].concat(s.years.map((y) => [y, y])).map(([v, t]) => opt(v, t, bsFilter.year)).join('');
  /** ช่องเลือกหลายรายการ (ใช้ bud-pick เดียวกับหน้าส่งออก) */
  const bsPick = (key, label) => '<div class="field"><span id="bsLbl-' + key + '">' + label + '</span><div class="bud-pick" data-bs-pick="' + key + '">' +
    '<button type="button" class="bud-pick-btn" aria-haspopup="listbox" aria-expanded="false" aria-labelledby="bsLbl-' + key + ' bsVal-' + key + '"><span id="bsVal-' + key + '" data-bs-label>' + esc(bsPickLabel(key)) + '</span>' + ICO.down + '</button>' +
    '<div class="bud-pick-pop" hidden><label class="input-wrap search">' + ICON_SEARCH + '<input type="search" data-bs-search placeholder="ค้นหารหัส / ชื่อ' + label + '" aria-label="ค้นหา' + label + '" autocomplete="off"></label>' +
    '<div class="bud-pick-opts" role="listbox" aria-multiselectable="true" aria-label="' + label + '"></div></div></div></div>';
  function bsOpts(key, s, q) {
    const cur = bsFilter[key];
    const vals = key === 'cos' ? s.cos : s.depts;
    const name = (v) => (key === 'cos' ? companyMap()[v] || '' : deptName(v) && deptName(v) !== v ? deptName(v) : '');
    const shown = vals.filter((v) => !q || ((v || 'ไม่ระบุหน่วยงาน') + ' ' + name(v)).toLowerCase().includes(q));
    const all = key === 'cos' ? 'ทุกบริษัท' : 'ทุกหน่วยงาน';
    return '<button type="button" class="bud-opt" role="option" data-bs-all aria-selected="' + !cur.length + '"><strong>' + all + '</strong><small>' +
      (key === 'cos' ? 'ทุกบริษัทที่คุณมีสิทธิ์ดู (' + vals.length + ' บริษัท)' : 'ทุกหน่วยงานของบริษัทที่เลือก (' + vals.length + ' หน่วยงาน)') + '</small><em>' + (cur.length ? '' : ICO.check) + '</em></button>' +
      (shown.length ? shown.map((v) => {
        const on = cur.includes(v);
        return '<button type="button" class="bud-opt" role="option" data-bs-val="' + esc(v) + '" aria-selected="' + on + '"><strong>' + esc(v || 'ไม่ระบุหน่วยงาน') + '</strong>' +
          (name(v) ? '<small>' + esc(name(v)) + '</small>' : '') + '<em>' + (on ? ICO.check : '') + '</em></button>';
      }).join('') : '<p class="muted small-note bud-none">' + (vals.length ? 'ไม่พบรายการที่ค้นหา' : 'ไม่มีรายการ') + '</p>');
  }
  function bsTable(s) {
    const cells = (t, count) => '<td class="num">' + (count ? t.n : '-') + '</td><td class="num">' + money(t.opened) + '</td><td class="num' + (t.adjust > 0.005 ? ' pos' : t.adjust < -0.005 ? ' neg' : '') + '">' +
      (t.adjust > 0.005 ? '+' : '') + money(t.adjust) + '</td><td class="num">' + money(t.avail) + '</td><td class="num">' + money(t.spent) + '</td>';
    const cos = uniq(s.list.map((b) => b.company)).sort();
    let deptN = 0;
    const body = cos.map((co) => {
      const inCo = s.list.filter((b) => b.company === co);
      const sc = bsSums(inCo);
      const depts = uniq(inCo.map((b) => b.department || '')).sort();
      deptN += depts.length;
      return '<tbody class="rp-co" data-co="' + esc(co) + '"><tr class="co-row"><td><div class="rp-name"><button type="button" class="rp-toggle" data-rp-toggle aria-expanded="true" aria-label="ซ่อน / แสดงหน่วยงานของ ' + esc(co) + '">' + ICO.down + '</button>' +
        '<div><strong>' + esc(co) + '</strong><div class="muted">' + esc(companyMap()[co] || '') + '</div></div></div></td>' + cells(sc, true) +
        '<td class="num is-ok"><strong>' + moneyCell(sc.remaining) + '</strong></td></tr>' +
        depts.map((d) => {
          const inD = inCo.filter((b) => (b.department || '') === d).sort((a, b) => String(a.code).localeCompare(String(b.code)));
          const sd = bsSums(inD);
          return '<tr class="dept-row parent-row"><td><strong>' + esc(bsDeptText(d)) + '</strong></td>' + cells(sd, false) + '<td class="num">' + moneyCell(sd.remaining) + '</td></tr>' +
            inD.map((b) => {
              const sb = bsSums([b]), led = bsLedger(b);
              const open = !bsFilter.shut.has(b.id);
              return '<tr class="bud-row"><td><div class="rp-name"><button type="button" class="rp-toggle" data-bs-led="' + esc(b.id) + '" aria-expanded="' + open + '"' + (led.length ? '' : ' disabled') +
                ' aria-label="ซ่อน / แสดงรายการดำเนินการของ ' + esc(b.code) + '">' + ICO.down + '</button><div><a href="#/budget/' + esc(b.id) + '"><strong>' + esc(b.code) + '</strong></a> ' + esc(b.name) + (isClosedBudget(b) ? ' ' + badge('closed', BUDGET_STATE.closed) : '') +
                '<span class="muted">' + led.length + ' รายการดำเนินการ</span></div></div></td>' +
                cells(sb, false) + '<td class="num">' + moneyCell(sb.remaining) + '</td></tr>' + led.map((e) => bsLedgerRow(b, e, open)).join('');
            }).join('');
        }).join('') + '</tbody>';
    }).join('');
    const t = bsSums(s.list);
    return cos.length
      ? '<div class="rr-table-scroll bs-scroll"><table class="rr-data-table rp-table"><thead><tr><th>บริษัท / งบประมาณ</th><th class="num">จำนวนงบ</th><th class="num">งบที่เปิดใช้ทั้งหมด</th>' +
        '<th class="num">การปรับปรุงงบ</th><th class="num">งบที่ใช้ได้</th><th class="num">งบใช้แล้ว</th><th class="num">งบคงเหลือ</th></tr></thead>' + body +
        '<tfoot><tr><td>รวมทั้งหมด</td>' + cells(t, true) + '<td class="num is-ok">' + moneyCell(t.remaining) + '</td></tr>' +
        '<tr class="rp-note"><td colspan="7" class="muted">ยอดรายหน่วยงานรวมอยู่ในยอดบริษัทแล้ว ไม่ต้องบวกซ้ำ · งบใช้แล้ว = ตัดงบแล้ว + จองไว้ · รายการดำเนินการ: ช่องงบคงเหลือเป็นยอดคงเหลือสะสมหลังรายการนั้น</td></tr></tfoot></table></div>' +
        '<div class="rr-panel-foot rp-foot muted"><span data-bs-count>แสดง ' + cos.length + ' บริษัท · ' + deptN + ' หน่วยงาน · รวม ' + t.n + ' งบที่เปิดใช้</span><span>คงเหลือใช้ได้ = งบเปิดใช้ − ตัดงบแล้ว − จองไว้</span></div>'
      : '<div class="empty">ไม่มีงบที่เปิดใช้แล้วตามเงื่อนไขที่เลือก</div>';
  }

  function viewBudgetSummary() {
    const s = withBsDb(bsScope);
    const loading = AUTH_REMOTE && !(bsDb && bsDb.uid === me().id);
    const sel = (name, label, options) => '<label class="field"><span>' + label + '</span><div class="select-wrap"><select data-bs="' + name + '" aria-label="' + label + '">' + options + '</select></div></label>';
    return '<div class="crumb">งบประมาณ / สรุปการใช้งบ</div>' +
      '<div class="page-head"><div><h1>สรุปการใช้งบประมาณ</h1><div class="page-sub">' + (canViewAll() ? 'งบที่เปิดใช้แล้วในบริษัทที่คุณดูแล' : 'งบที่เปิดใช้แล้วของหน่วยงานคุณ') + ' — ติดตามวงเงิน การตัดงบ และยอดคงเหลือ</div></div></div>' +
      '<section class="card rp-filters cols-4" id="bsFilters">' +
      sel('year', 'ปีงบประมาณ', bsYearOpts(s)) + bsPick('cos', 'บริษัท') + bsPick('depts', 'หน่วยงาน') +
      sel('type', 'ประเภทงบ', [['all', 'ทั้งหมด']].concat(RP_TYPES.map(([k, n]) => [k, k === 'CBS' ? n + ' (' + OPEX_NOTE + ')' : n])).map(([v, t]) => opt(v, t, bsFilter.type)).join('')) + '</section>' +
      '<section class="rr-panel rp-panel bs-panel"><div class="rr-panel-head"><div><h2 class="rr-panel-title">สรุปงบตามบริษัท / หน่วยงาน</h2><div class="muted section-hint">วงเงินที่เปิดใช้ การปรับปรุงงบ ยอดที่ใช้แล้ว และยอดคงเหลือ · ใต้แต่ละงบคือรายการดำเนินการของงบนั้น</div></div></div>' +
      '<div id="bsTable">' + (loading ? '<div class="empty">กำลังโหลดข้อมูล…</div>' : withBsDb(() => bsTable(s))) + '</div></section>';
  }

  function bindBudgetSummary() {
    const box = document.getElementById('bsFilters');
    if (!box) return;
    const table = document.getElementById('bsTable');
    let s = withBsDb(bsScope);
    let ready = !(AUTH_REMOTE && !(bsDb && bsDb.uid === me().id));
    const pickEl = (key) => box.querySelector('[data-bs-pick="' + key + '"]');
    const fillOpts = (key) => {
      const p = pickEl(key);
      p.querySelector('.bud-pick-opts').innerHTML = bsOpts(key, s, p.querySelector('[data-bs-search]').value.trim().toLowerCase());
    };
    const refresh = () => {
      s = withBsDb(bsScope);
      box.querySelector('[data-bs="year"]').innerHTML = bsYearOpts(s);
      ['cos', 'depts'].forEach((k) => { pickEl(k).querySelector('[data-bs-label]').textContent = bsPickLabel(k); if (!pickEl(k).querySelector('.bud-pick-pop').hidden) fillOpts(k); });
      if (ready) table.innerHTML = withBsDb(() => bsTable(s));
    };
    const popOpen = (key, on) => {
      const p = pickEl(key), pop = p.querySelector('.bud-pick-pop');
      pop.hidden = !on; p.querySelector('.bud-pick-btn').setAttribute('aria-expanded', String(on));
      if (on) { p.querySelector('[data-bs-search]').value = ''; fillOpts(key); p.querySelector('[data-bs-search]').focus(); }
    };
    box.querySelectorAll('[data-bs]').forEach((el) => el.addEventListener('change', () => { bsFilter[el.dataset.bs] = el.value; refresh(); }));
    box.querySelectorAll('[data-bs-search]').forEach((el) => el.addEventListener('input', () => fillOpts(el.closest('[data-bs-pick]').dataset.bsPick)));
    box.addEventListener('click', (e) => {
      const p = e.target.closest('[data-bs-pick]');
      if (!p) return;
      const key = p.dataset.bsPick;
      if (e.target.closest('.bud-pick-btn')) { const on = p.querySelector('.bud-pick-pop').hidden; ['cos', 'depts'].forEach((k) => popOpen(k, k === key && on)); return; }
      const val = e.target.closest('[data-bs-val]');
      if (val) {
        const v = val.dataset.bsVal, cur = bsFilter[key];
        bsFilter[key] = cur.includes(v) ? cur.filter((x) => x !== v) : cur.concat(v);
        refresh();
      } else if (e.target.closest('[data-bs-all]')) { bsFilter[key] = []; refresh(); popOpen(key, false); }
    });
    box.addEventListener('keydown', (e) => {
      const p = e.target.closest('[data-bs-pick]');
      if (e.key === 'Escape' && p && !p.querySelector('.bud-pick-pop').hidden) { popOpen(p.dataset.bsPick, false); p.querySelector('.bud-pick-btn').focus(); }
    });
    // composedPath: ตัวเลือกที่กดถูกวาดใหม่จนหลุดจาก DOM แล้ว e.target.closest จะหาไม่เจอ
    document.addEventListener('click', (e) => {
      if (!document.body.contains(box)) return;
      ['cos', 'depts'].forEach((k) => { if (!pickEl(k).querySelector('.bud-pick-pop').hidden && !e.composedPath().includes(pickEl(k))) popOpen(k, false); });
    });
    table.addEventListener('click', (e) => {
      const led = e.target.closest('[data-bs-led]');
      if (led) {
        const id = led.dataset.bsLed, open = led.getAttribute('aria-expanded') !== 'true';
        if (open) bsFilter.shut.delete(id); else bsFilter.shut.add(id);
        led.setAttribute('aria-expanded', String(open));
        led.closest('tbody').querySelectorAll('tr.led-row').forEach((tr) => { if (tr.dataset.bud === id) tr.hidden = !open; });
        return;
      }
      const btn = e.target.closest('[data-rp-toggle]');
      if (!btn) return;
      const open = btn.getAttribute('aria-expanded') !== 'true';
      btn.setAttribute('aria-expanded', String(open));
      btn.closest('tbody').querySelectorAll('tr.dept-row, tr.bud-row, tr.led-row').forEach((tr) => { tr.hidden = !open || (tr.classList.contains('led-row') && bsFilter.shut.has(tr.dataset.bud)); });
    });
    if (AUTH_REMOTE) {
      loadBsDb().then(() => { if (document.body.contains(box)) { ready = true; refresh(); } }).catch((ex) => {
        if (!document.body.contains(box)) return;
        // โหลดไม่ได้ (เช่น ฐานข้อมูลยังไม่ได้รันสคีมา 36) → แสดงตามข้อมูลที่เห็นในหน้าอื่นไปก่อน
        ready = true; refresh();
        const warn = document.createElement('div'); warn.className = 'alert warn'; warn.setAttribute('role', 'alert');
        warn.textContent = 'โหลดข้อมูลสรุปทั้งหน่วยงานไม่สำเร็จ — แสดงเฉพาะงบที่คุณเห็นในหน้างบประมาณ (' + ((ex && ex.message) || 'ไม่ทราบสาเหตุ') + ')';
        table.prepend(warn);
      });
    }
  }

  /** แผน Cashflow (งบ CAPEX ทั้งหมดตามตัวกรอง) เทียบยอดตัดงบจริงรายเดือน */
  function viewReportCashflow(params) {
    if (!can('report.view')) return '<div class="alert error">ไม่มีสิทธิ์ดูรายงาน</div>';
    const f0 = reportFilter(params);
    const f = Object.assign({}, f0, { list: f0.list.filter((b) => b.type === 'CAPEX' && cfAssigned(b)) });
    const plan = {}, actual = {};
    f.list.forEach((b) => {
      const p = cfPlanMap(b), a = actualByMonth(b);
      Object.keys(p).forEach((ym) => { plan[ym] = round2((plan[ym] || 0) + p[ym]); });
      Object.keys(a).forEach((ym) => { actual[ym] = round2((actual[ym] || 0) + a[ym]); });
    });
    const keys = Object.keys(plan).concat(Object.keys(actual));
    let months = [];
    if (f.year !== 'all') months = fyMonths({ fiscalYear: Number(f.year) });
    if (keys.length) {
      const all = keys.concat(months).sort();
      for (let ym = all[0]; ym <= all[all.length - 1]; ym = addMonths(ym, 1)) months.push(ym);
    }
    months = uniq(months).sort();
    const cur = curYm();
    const total = round2(f.list.reduce((s2, b) => s2 + budgetTotal(b), 0));
    const sumP = round2(months.reduce((s2, ym) => s2 + (plan[ym] || 0), 0));
    const sumA = round2(months.reduce((s2, ym) => s2 + (actual[ym] || 0), 0));
    const gapAll = round2(f.list.reduce((s2, b) => s2 + Math.max(0, cfNumbers(b).gap), 0));
    const tiles = '<div class="stat-tiles">' +
      rpTile('วงเงินงบ CAPEX', money(total), f.list.length + ' งบ (ลงงบให้ Business แล้ว)') +
      rpTile('แผนรวม (Plan)', money(sumP), rpPct(sumP, total) + ' ของวงเงิน', '', '', 'is-accent') +
      rpTile('ใช้จริง (Actual)', money(sumA), rpPct(sumA, sumP) + ' ของแผน', '', '', 'is-ok') +
      rpTile('ยังไม่ได้วางแผน', money(gapAll), 'รวมส่วนที่แผน + ใช้จริงยังไม่ครบวงเงิน', '', gapAll > 0.005 ? 'is-warn' : '', gapAll > 0.005 ? 'is-warn' : '') + '</div>';
    let cp = 0, ca = 0;
    const rows = months.map((ym) => {
      const pv = plan[ym] || 0, av = actual[ym] || 0;
      cp = round2(cp + pv); ca = round2(ca + av);
      const past = ym < cur;
      return '<tr><td class="nowrap">' + esc(monthLabel(ym)) + (ym === cur ? ' <span class="badge pending">เดือนนี้</span>' : '') + '</td><td class="num">' + money(pv) + '</td>' +
        '<td class="num">' + (past || ym === cur || av ? money(av) : '<span class="muted">–</span>') + '</td>' +
        '<td class="num">' + (past ? moneyCell(round2(av - pv)) : '<span class="muted">–</span>') + '</td>' +
        '<td class="num">' + money(cp) + '</td><td class="num">' + money(ca) + '</td></tr>';
    }).join('');
    const monthly = '<section class="rr-panel"><div class="rr-panel-head"><div><h2 class="rr-panel-title">แผนเทียบใช้จริงรายเดือน</h2><div class="muted section-hint">ผลต่างแสดงเฉพาะเดือนที่ผ่านไปแล้ว (ใช้จริง − แผน) · ใช้จริง = ยอดตัดงบตามวันที่ตัดงบ</div></div></div>' +
      (months.length
        ? '<div class="rr-table-scroll"><table class="rr-data-table"><thead><tr><th>เดือน</th><th class="num">แผน (Plan)</th><th class="num">ใช้จริง (Actual)</th><th class="num">ผลต่าง</th><th class="num">แผนสะสม</th><th class="num">ใช้จริงสะสม</th></tr></thead><tbody>' + rows +
          '</tbody><tfoot><tr><td>รวม</td><td class="num">' + money(sumP) + '</td><td class="num">' + money(sumA) + '</td><td></td><td></td><td></td></tr></tfoot></table></div>'
        : '<div class="empty">ยังไม่มีแผน Cashflow หรือยอดใช้จริงตามเงื่อนไขที่เลือก</div>') + '</section>';
    const per = f.list.slice().sort((a, b) => String(a.code).localeCompare(String(b.code)));
    const budgets = '<section class="rr-panel"><div class="rr-panel-head"><div class="rr-panel-title-row"><h2 class="rr-panel-title">รายงบ</h2><span class="rr-count">' + per.length + ' งบ</span></div></div>' +
      (per.length
        ? '<div class="rr-table-scroll"><table class="rr-data-table"><thead><tr><th>งบ</th><th>บริษัท</th><th class="num">วงเงิน</th><th class="num">แผนรวม</th><th class="num">ใช้จริง</th><th class="num">ส่วนต่างจากวงเงิน</th></tr></thead><tbody>' +
          per.map((b) => {
            const n = cfNumbers(b);
            return '<tr><td><a href="#/budget/' + b.id + '/cashflow">' + esc(b.code) + '</a><div class="muted">' + esc(b.name) + '</div></td><td class="nowrap">' + esc(b.company) + '</td>' +
              '<td class="num">' + money(n.total) + '</td><td class="num">' + money(cfPlanSum(b)) + '</td><td class="num">' + money(round2(Object.values(n.actual).reduce((s2, v) => s2 + v, 0))) + '</td>' +
              '<td class="num">' + (Math.abs(n.gap) <= 0.005 ? '<span class="muted">ครบวงเงิน</span>' : moneyCell(n.gap) + '<div class="muted">' + (n.gap > 0 ? 'ยังไม่ได้วางแผน' : 'เกินวงเงิน') + '</div>') + '</td></tr>';
          }).join('') + '</tbody></table></div>'
        : '<div class="empty">ไม่มีงบ CAPEX ตามเงื่อนไขที่เลือก</div>') + '</section>';
    return '<div class="crumb">รายงาน / แผนเทียบใช้จริงรายเดือน</div>' +
      '<div class="page-head"><div><h1>แผน Cashflow เทียบใช้จริงรายเดือน</h1><div class="page-sub">งบ CAPEX ที่ผู้คุมงบลงให้ Business แล้ว · Plan Cashflow รวมทุกงบเทียบยอดตัดงบจริง</div></div></div>' +
      '<section class="card rp-filters">' + reportFilters(f, { noType: true }) + '</section>' + tiles + monthly + budgets;
  }

  function bindDashboard() {
    document.querySelectorAll('[data-dash]').forEach((el) => el.addEventListener('change', () => {
      const [path, qs] = location.hash.split('?');
      const cur = new URLSearchParams(qs || '');
      cur.set(el.dataset.dash, el.value);
      keepScrollY = window.scrollY;
      setTimeout(() => { keepScrollY = null; }, 1500); // กันค้างถ้าครั้งนี้ไม่ได้วาดหน้าใหม่
      go(path + '?' + cur.toString());
    }));
    document.querySelectorAll('[data-rp-toggle]').forEach((btn) => btn.addEventListener('click', () => {
      const open = btn.getAttribute('aria-expanded') !== 'true';
      btn.setAttribute('aria-expanded', String(open));
      btn.closest('tbody').querySelectorAll('tr.dept-row').forEach((tr) => { tr.hidden = !open; });
    }));
  }

  // ---------------------------------------------------------------- master data (finance)

  /** รายการข้อมูลหลัก: cols[0] เป็นรหัส/ชื่อที่ใช้อ้างอิง — รหัส (lock) แก้ไม่ได้หลังสร้าง, ชื่อที่ใช้อ้างอิง (เช่น หน่วยงาน) เปลี่ยนแล้วระบบแก้ให้ทุกงบ */
  const MASTER_SECTIONS = [
    { key: 'companies', title: 'บริษัท', hint: 'บริษัทของงบ — กำหนดว่าผู้คุมงบ / จัดซื้อ / บัญชีคนไหนเห็นและจัดการงบได้ · รหัสบริษัทแก้ไม่ได้หลังสร้าง (ข้อมูลอื่นอ้างด้วยรหัส) · โลโก้ใช้ที่หัวกระดาษ Memo · บริษัทกับหน่วยงานไม่เกี่ยวข้องกัน (หน่วยงานตั้งแยกที่เมนู หน่วยงาน)', lock: true,
      cols: [{ k: 'code', label: 'รหัสบริษัท', w: '10rem' }, { k: 'name', label: 'ชื่อบริษัท' }, 
        { k: 'logo', label: 'โลโก้หัวกระดาษ Memo', type: 'image', w: '14rem' }],
      inUse: (it) => db.budgets.some((b) => b.company === it.code) },
    { key: 'departments', title: 'หน่วยงาน', hint: 'หน่วยงานของงบและของผู้ใช้ — รหัสหน่วยงานคือค่าที่งบ / ผู้ใช้เก็บอ้างอิง (แก้ไม่ได้หลังสร้าง · ต้องไม่ซ้ำกัน) ส่วนชื่อหน่วยงาน (ชื่อเต็ม) แก้ได้ตลอด · ไม่ผูกกับบริษัท (เลือกหน่วยงานกับบริษัทของงบแยกกัน) · Import ใส่รหัสหรือชื่อเต็มก็ได้', lock: true,
      cols: [{ k: 'code', label: 'รหัสหน่วยงาน', w: '16rem' }, { k: 'name', label: 'ชื่อหน่วยงาน (ชื่อเต็ม)' }],
      inUse: (it) => db.budgets.some((b) => b.department === it.code) || USERS.some((u) => deptsOf(u).includes(it.code)) },
    { key: 'listGroups', title: 'กลุ่มรายการ', hint: 'จัดกลุ่มโครงการตามที่ใช้ในไฟล์สรุปโปรเจ็ค เช่น "1. วงศ์สว่าง" (ตั้งว่างไว้ได้ — Import จากไฟล์จะเพิ่มให้เอง)', lock: false, optional: true,
      cols: [{ k: 'name', label: 'กลุ่มรายการ' }],
      inUse: (it) => db.budgets.some((b) => b.listGroup === it.name),
      rename: (from, to) => db.budgets.forEach((b) => { if (b.listGroup === from) b.listGroup = to; }) },
    { key: 'suppliers', title: 'Supplier (เจ้าหนี้)', hint: 'ชื่อ Supplier / เจ้าหนี้ / คนงานที่เลือกได้ในแต่ละรายการตอนขอเบิกใช้งบ (CAPEX / OPEX) — Business พิมพ์ชื่อใหม่เองตอนขอเบิกได้ ชื่อใหม่จะถูกเพิ่มที่นี่ให้อัตโนมัติ (ตั้งว่างไว้ได้)', lock: false, optional: true,
      cols: [{ k: 'name', label: 'ชื่อ Supplier' }],
      inUse: (it) => db.requests.some((r) => r.lines.some((l) => l.supplier === it.name)),
      rename: (from, to) => db.requests.forEach((r) => r.lines.forEach((l) => { if (l.supplier === from) l.supplier = to; })) },
    { key: 'priorityGroups', title: 'กลุ่ม Priority', hint: 'ตัวเลือก "กลุ่ม Priority" ของงบทุกประเภท', lock: false,
      cols: [{ k: 'name', label: 'กลุ่ม Priority' }],
      inUse: (it) => db.budgets.some((b) => b.priorityGroup === it.name),
      rename: (from, to) => db.budgets.forEach((b) => { if (b.priorityGroup === from) b.priorityGroup = to; }) },
    { key: 'investGroups', title: 'กลุ่ม Priority การลงทุน (CAPEX)', hint: 'ตัวเลือก "กลุ่ม Priority การลงทุน (กลุ่มการลงทุน New)" ของงบ CAPEX (ตั้งว่างไว้ได้ — Import จากไฟล์จะเพิ่มให้เอง)', lock: false, optional: true,
      cols: [{ k: 'name', label: 'กลุ่ม Priority การลงทุน' }],
      inUse: (it) => db.budgets.some((b) => b.investGroup === it.name),
      rename: (from, to) => db.budgets.forEach((b) => { if (b.investGroup === from) b.investGroup = to; }) }
  ];

  /** เมนูย่อยของข้อมูลหลัก: [key, ชื่อเมนู] */
  const MASTER_NAV = [['companies', 'บริษัท'], ['departments', 'หน่วยงาน'], ['suppliers', 'Supplier'], ['listGroups', 'กลุ่มรายการ'], ['priorityGroups', 'กลุ่ม Priority'], ['investGroups', 'กลุ่ม Priority การลงทุน']];

  function masterRow(sec, it, isNew) {
    return '<tr data-orig="' + (isNew ? '' : esc(it[sec.cols[0].k])) + '">' + sec.cols.map((c, i) => (c.type === 'image'
      ? '<td' + (c.w ? ' style="width:' + c.w + '"' : '') + '><div class="logo-cell"><input type="hidden" data-k="' + c.k + '" value="' + esc(isNew ? '' : it[c.k] || '') + '">' +
        '<span class="logo-prev">' + (!isNew && it[c.k] ? '<img src="' + esc(it[c.k]) + '" alt="">' : '<span class="muted">ไม่มี</span>') + '</span>' +
        '<label class="btn small file-btn">เลือกรูป<input type="file" accept="image/png,image/jpeg,image/svg+xml" data-logo-file hidden></label>' +
        '<button type="button" class="btn small" data-logo-clear title="ลบโลโก้">ลบ</button></div></td>'
      : c.type === 'select'
      ? '<td' + (c.w ? ' style="width:' + c.w + '"' : '') + '><div class="select-wrap"><select data-k="' + c.k + '" aria-label="' + esc(c.label) + '">' +
        (typeof c.options === 'function' ? c.options() : c.options).map(([v, t]) => opt(v, t, isNew ? '' : it[c.k] || '')).join('') + '</select></div></td>'
      : '<td' + (c.w ? ' style="width:' + c.w + '"' : '') + '><input data-k="' + c.k + '" value="' + esc(it[c.k] || '') + '" aria-label="' + esc(c.label) + '"' +
      (sec.lock && i === 0 && !isNew ? ' readonly class="locked"' : '') + '></td>')).join('') +
      '<td style="width:3rem"><button type="button" class="btn small bad" data-m-remove title="ลบ">' + ICO.close + '</button></td></tr>';
  }


  function viewMaster(sub) {
    if (!can('master.manage')) return '<div class="alert error">ไม่มีสิทธิ์จัดการข้อมูลหลัก</div>';
    const key = MASTER_NAV.some(([k]) => k === sub) ? sub : MASTER_NAV[0][0];
    const navTitle = MASTER_NAV.find(([k]) => k === key)[1];
    const sections = MASTER_SECTIONS.filter((sec) => sec.key === key).map((sec) => ('<section class="card form-section"><div class="section-head"><div><h2 class="section-title">' + sec.title +
      '</h2><div class="muted section-hint">' + sec.hint + '</div></div></div>' +
      '<form class="master-form" data-key="' + sec.key + '"><div class="table-wrap"><table class="edit-table" data-searchable="always" data-search-placeholder="ค้นหา' + esc(sec.title) + '"><thead><tr>' +
      sec.cols.map((c, i) => '<th' + (i === 0 ? ' class="req"' : '') + '>' + c.label + '</th>').join('') + '<th></th></tr></thead><tbody>' +
      db.master[sec.key].map((it) => masterRow(sec, it, false)).join('') + '</tbody></table></div>' +
      '<template>' + masterRow(sec, {}, true) + '</template>' +
      '<div class="actions"><button type="button" class="btn" data-m-add>+ เพิ่ม</button><button class="btn primary" type="submit">บันทึก' + sec.title + '</button></div></form></section>')).join('');

    return '<div class="page-head"><div><h1>' + esc(navTitle) + '</h1><div class="page-sub">ข้อมูลหลัก — ค่าที่ใช้เป็นตัวเลือกในฟอร์มและรายงาน</div></div></div>' + takeFlash() +
      (AUTH_REMOTE ? (masterOnline
        ? '<div class="alert info small">ข้อมูลหลักเก็บบนเซิร์ฟเวอร์ — ทุกคนเห็นชุดเดียวกับที่บันทึกที่นี่ · ชื่อที่ถูกใช้อยู่ในงบหรือเอกสารแล้วลบหรือเปลี่ยนชื่อไม่ได้ (ตรวจจากเอกสารที่คุณมองเห็น — ถ้าต้องการชื่อใหม่ ให้เพิ่มชื่อใหม่และคงชื่อเดิมไว้)</div>'
        : '<div class="alert error small">เชื่อมข้อมูลหลักกับเซิร์ฟเวอร์ไม่ได้ — ' + esc(masterError || 'ยังไม่ได้โหลด') + ' · บันทึกไม่ได้จนกว่าจะเชื่อมต่อได้ (ถ้าเพิ่งอัปเดตระบบ ให้รัน supabase/schema_v2.sql ใน SQL Editor แล้วโหลดหน้าใหม่)</div>') : '') +
      '<div id="formError"></div><div class="form-main">' + sections +
      '</div>';
  }

  /** โหมด Supabase: ชื่อ/รายการที่ถูกใช้อยู่ในงบหรือเอกสารแล้ว เปลี่ยนชื่อไม่ได้ (เพิ่มชื่อใหม่แทนและคงชื่อเดิมไว้) — คืนข้อความผิดพลาดของแต่ละรายการที่ถูกเปลี่ยนชื่อ */
  function renameBlockedErrors(sec, rows) {
    if (!AUTH_REMOTE || !sec.rename) return [];
    const keyCol = sec.cols[0].k;
    return rows.filter((it) => it.orig && it.orig !== it[keyCol]).map((it) => ({ it, item: db.master[sec.key].find((x) => x[keyCol] === it.orig) }))
      .filter((x) => x.item && sec.inUse(x.item))
      .map((x) => 'เปลี่ยนชื่อ "' + x.it.orig + '" ไม่ได้ — ถูกใช้อยู่ในงบหรือเอกสารแล้ว (เพิ่มชื่อใหม่แทน และคงชื่อเดิมไว้)');
  }

  /** บันทึกข้อมูลหลัก 1 รายการ (key) ตามโหมด — คืน true เมื่อสำเร็จ · ล้มเหลวแล้วแสดงข้อผิดพลาด/พากลับหน้า คืน false · rows = แถวที่มี orig (ชื่อ/รหัสเดิม) ไว้เปลี่ยนชื่อที่งบ */
  async function saveMasterData(sec, data, rows, returnTo) {
    const keyCol = sec.cols[0].k;
    if (REMOTE) {
      const renames = sec.rename ? rows.filter((it) => it.orig && it.orig !== it[keyCol]).map((it) => ({ from: it.orig, to: it[keyCol] })) : [];
      return !!(await runAndReload(() => window.RemoteApi.saveMaster(sec.key, data, renames)));
    }
    if (AUTH_REMOTE) {
      // โหมด Supabase: บันทึกที่เซิร์ฟเวอร์ก่อน สำเร็จแล้วค่อยแก้ชื่อที่งบในเครื่อง
      if (!masterOnline && !(await loadRemoteMaster().then(() => masterOnline, () => false))) { showErrors(['เชื่อมข้อมูลหลักกับเซิร์ฟเวอร์ไม่ได้ — ' + (masterError || 'ลองใหม่อีกครั้ง')]); return false; }
      let res = null;
      document.body.classList.add('busy');
      try {
        res = { value: await window.RemoteApi.v2MasterSave(sec.key, data, masterMeta[sec.key] || null) };
      } catch (ex) {
        if (ex && ex.code === 'AUTH') { showLoginDemo('login', { error: ex.message }); return false; }
        // เช่น มีคนอื่นแก้ไปก่อน: โหลดค่าล่าสุดมาแสดง แล้วบอกให้แก้อีกครั้ง
        await loadRemoteMaster().catch(() => false);
        setFlash('error', (ex && ex.message) || 'บันทึกข้อมูลหลักไม่สำเร็จ');
        go(returnTo);
        return false;
      } finally {
        document.body.classList.remove('busy');
      }
      // โหมด Supabase ไม่แก้ชื่อย้อนลงเอกสาร (ผู้จัดการข้อมูลหลักไม่มีสิทธิ์เขียนเอกสารของ Business) — ชื่อที่ถูกใช้อยู่เปลี่ยนไม่ได้ (ตรวจก่อนบันทึกด้วย renameBlockedErrors)
      db.master[sec.key] = res.value.items;
      masterMeta[sec.key] = res.value.updatedAt;
      save();
      return true;
    }
    if (sec.rename) rows.forEach((it) => { if (it.orig && it.orig !== it[keyCol]) sec.rename(it.orig, it[keyCol]); });
    db.master[sec.key] = data;
    save();
    return true;
  }

  /** โลโก้บริษัท: อ่านรูปเป็น data URL (ไม่เกิน 300 KB) · ปุ่มลบโลโก้ */
  function bindLogoCells(form) {
    form.addEventListener('change', (e) => {
      if (!e.target.matches('[data-logo-file]')) return;
      const file = e.target.files[0];
      const cell = e.target.closest('.logo-cell');
      e.target.value = '';
      if (!file) return;
      if (file.size > 300 * 1024) { alert('รูปโลโก้ต้องไม่เกิน 300 KB'); return; }
      const rd = new FileReader();
      rd.onload = () => {
        cell.querySelector('input[type="hidden"]').value = rd.result;
        cell.querySelector('.logo-prev').innerHTML = '<img src="' + esc(rd.result) + '" alt="">';
      };
      rd.readAsDataURL(file);
    });
    form.addEventListener('click', (e) => {
      if (!e.target.matches('[data-logo-clear]')) return;
      const cell = e.target.closest('.logo-cell');
      cell.querySelector('input[type="hidden"]').value = '';
      cell.querySelector('.logo-prev').innerHTML = '<span class="muted">ไม่มี</span>';
    });
  }

  function bindMaster() {
    document.querySelectorAll('.master-form').forEach((form) => {
      const sec = MASTER_SECTIONS.find((x) => x.key === form.dataset.key);
      bindLogoCells(form);
      const tbody = form.querySelector('tbody');
      form.addEventListener('click', (e) => {
        if (e.target.matches('[data-m-add]')) {
          tbody.insertAdjacentHTML('beforeend', form.querySelector('template').innerHTML);
          tbody.lastElementChild.querySelector('input:not([type="hidden"])').focus();
        } else if (e.target.matches('[data-m-remove]')) {
          const tr = e.target.closest('tr');
          const orig = tr.dataset.orig;
          const item = orig && db.master[sec.key].find((x) => x[sec.cols[0].k] === orig);
          if (item && sec.inUse(item)) { alert('ลบไม่ได้ — "' + orig + '" ถูกใช้อยู่ในงบหรือเอกสารแล้ว'); return; }
          tr.remove();
        }
      });
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const keyCol = sec.cols[0].k;
        const rows = Array.from(tbody.rows).filter((tr) => !tr.matches('.search-empty')).map((tr) => {
          const it = { orig: tr.dataset.orig };
          sec.cols.forEach((c) => {
            const el = tr.querySelector('[data-k="' + c.k + '"]');
            it[c.k] = el.tagName === 'SELECT' ? el.value : el.value.trim();
          });
          return it;
        }).filter((it) => it[keyCol] || it.orig);
        const errors = [];
        if (!rows.length && !sec.optional) errors.push('ต้องมีอย่างน้อย 1 รายการ');
        rows.forEach((it) => { if (!it[keyCol]) errors.push('กรุณากรอก' + sec.cols[0].label); });
        const keys = rows.map((it) => it[keyCol].toLowerCase());
        if (keys.some((k, i) => k && keys.indexOf(k) !== i)) errors.push(sec.cols[0].label + 'ซ้ำกัน');
        errors.push(...renameBlockedErrors(sec, rows));
        if (errors.length) { showErrors(errors); return; }
        const data = rows.map((it) => { const o = {}; sec.cols.forEach((c) => { o[c.k] = it[c.k]; }); return o; });
        if (!(await saveMasterData(sec, data, rows, '#/master/' + sec.key))) return;
        setFlash('success', 'บันทึก' + sec.title + 'แล้ว');
        go('#/master/' + sec.key);
      });
    });
  }


  // ---------------------------------------------------------------- Admin: ผู้ใช้ บทบาท สิทธิ์ (โหมด Supabase)

  /** บทบาทที่เห็นงบ/งานของคนอื่น (ต้องกำหนดบริษัทที่ดูได้) */
  const roleSeesWork = (roles) => ['budget.view_all', 'budget.view_detail', 'budget.manage', 'budget.verify', 'request.decide', 'cut.record', 'po.record', 'gl.manage', 'data.export'].some((k) => [].concat(roles).some((rk) => (DEMO_ROLE_PERMS[rk] || []).includes(k)));
  const adminResetCount = () => (!REMOTE && can('user.manage') ? USERS.filter((u) => accountState(u).key === 'reset_requested').length : 0);

  function viewAdmin(params) {
    if (!can('user.manage')) return '<div class="alert error">ไม่มีสิทธิ์จัดการผู้ใช้และสิทธิ์</div>';
    if (!REMOTE) return viewAdminDemo(params);
    const tab = params.get('tab') === 'roles' ? 'roles' : 'users';
    const t = (key, label) => '<a href="#/admin' + (key === 'roles' ? '?tab=roles' : '') + '"' + (tab === key ? ' class="active" aria-current="page"' : '') + '>' + label + '</a>';
    return '<div class="page-head"><div><h1>ผู้ใช้และสิทธิ์</h1><div class="page-sub">จัดการผู้ใช้ บทบาท และสิทธิ์ของแต่ละบทบาท — มีผลทันที ตรวจสอบที่ฝั่งฐานข้อมูล</div></div></div>' + takeFlash() +
      '<nav class="tabs" aria-label="หมวด">' + t('users', 'ผู้ใช้') + t('roles', 'บทบาทและสิทธิ์') + '</nav>' +
      '<div id="adminBox" data-tab="' + tab + '"><p class="muted">กำลังโหลด…</p></div>';
  }

  async function bindAdmin() {
    const box = document.getElementById('adminBox');
    if (!box) return;
    if (!REMOTE) { bindAdminDemo(box); return; }
    const [ru, rr] = await Promise.all([run(() => window.RemoteApi.listUsers()), run(() => window.RemoteApi.listRoles())]);
    if (!ru || !rr || !document.getElementById('adminBox')) return;
    const users = ru.value;
    const { roles, catalog } = rr.value;
    adminCounts.pending = users.filter((x) => x.active && !x.role).length;
    renderNav(location.hash.split('?')[0]);
    if (box.dataset.tab === 'roles') renderRolesTab(box, users, roles, catalog); else renderUsersTab(box, users, roles);
  }

  function renderUsersTab(box, users, roles) {
    const stat = (label, n, cls) => '<div class="stat' + (cls ? ' ' + cls : '') + '"><strong>' + n + '</strong><span>' + label + '</span></div>';
    const pending = users.filter((x) => x.active && !x.role).length;
    const disabled = users.filter((x) => !x.active).length;
    const roleOpts = (cur) => opt('', '— ยังไม่กำหนดสิทธิ์ —', cur || '') + roles.map((r) => opt(r.key, r.name, cur || '')).join('');
    box.innerHTML =
      '<div class="admin-stats">' + stat('ผู้ใช้ทั้งหมด', users.length) + stat('รอกำหนดบทบาท', pending, pending ? 'warn' : '') + stat('ปิดการใช้งาน', disabled) + '</div>' +
      '<section class="card form-section"><div class="section-head"><div><h2 class="section-title">รายชื่อผู้ใช้</h2>' +
      '<div class="muted section-hint">เพิ่มผู้ใช้ใหม่ที่ Supabase Dashboard → Authentication → Users → Add user (ใส่อีเมลและรหัสผ่าน) ผู้ใช้จะปรากฏที่นี่เองเป็น "รอกำหนดบทบาท" แล้วมากำหนดชื่อและบทบาทให้</div></div></div>' +
      '<div class="admin-filters"><label class="input-wrap search">' + ICON_SEARCH + '<input id="uSearch" type="search" placeholder="ค้นหาชื่อ อีเมล หน่วยงาน" aria-label="ค้นหา"></label>' +
      '<div class="select-wrap"><select id="uRole" aria-label="กรองตามบทบาท">' + opt('', 'บทบาท: ทั้งหมด', '') + opt('none', 'บทบาท: รอกำหนด', '') + roles.map((r) => opt(r.key, 'บทบาท: ' + r.name, '')).join('') + '</select></div>' +
      '<div class="select-wrap"><select id="uStatus" aria-label="กรองตามสถานะ">' + opt('', 'สถานะ: ทั้งหมด', '') + opt('on', 'สถานะ: ใช้งาน', '') + opt('off', 'สถานะ: ปิดการใช้งาน', '') + '</select></div></div>' +
      '<datalist id="deptList">' + db.master.departments.map((d) => '<option value="' + esc(d.code) + '">' + esc(d.name) + '</option>').join('') + '</datalist>' +
      '<div class="table-wrap"><table class="edit-table users-table"><thead><tr><th>อีเมล</th><th>ชื่อ-นามสกุล</th><th>ตำแหน่ง</th><th>หน่วยงาน</th><th>บทบาท</th><th>ใช้งาน</th><th></th></tr></thead><tbody id="uRows">' +
      users.map((u) => '<tr data-uid="' + esc(u.id) + '" data-search="' + esc((u.email + ' ' + u.name + ' ' + u.department).toLowerCase()) + '" data-role="' + esc(u.role || 'none') + '" data-active="' + (u.active ? 'on' : 'off') + '">' +
        '<td class="nowrap">' + esc(u.email) + (u.id === me().id ? ' <span class="muted">(คุณ)</span>' : '') + (!u.role && u.active ? '<div><span class="badge pending">รอกำหนดบทบาท</span></div>' : '') + '</td>' +
        '<td><input data-u="name" value="' + esc(u.name) + '" aria-label="ชื่อ"></td><td><input data-u="title" value="' + esc(u.title) + '" aria-label="ตำแหน่ง"></td>' +
        '<td><input data-u="department" list="deptList" value="' + esc(u.department) + '" aria-label="หน่วยงาน"></td>' +
        '<td><div class="select-wrap"><select data-u="role" aria-label="บทบาท">' + roleOpts(u.role) + '</select></div></td>' +
        '<td class="center"><input type="checkbox" data-u="active" aria-label="ใช้งาน"' + (u.active ? ' checked' : '') + '></td>' +
        '<td><button type="button" class="btn small primary" data-u-save>บันทึก</button></td></tr>').join('') + '</tbody></table></div>' +
      '<p class="muted small-note" id="uEmpty" hidden>ไม่พบผู้ใช้ตามเงื่อนไข</p></section>';
    const rows = Array.from(box.querySelectorAll('#uRows tr'));
    const apply = () => {
      const q = box.querySelector('#uSearch').value.trim().toLowerCase();
      const r = box.querySelector('#uRole').value;
      const st = box.querySelector('#uStatus').value;
      let shown = 0;
      rows.forEach((tr) => {
        const okRow = (!q || tr.dataset.search.includes(q)) && (!r || tr.dataset.role === r) && (!st || tr.dataset.active === st);
        tr.hidden = !okRow;
        if (okRow) shown += 1;
      });
      box.querySelector('#uEmpty').hidden = shown > 0;
    };
    ['#uSearch', '#uRole', '#uStatus'].forEach((sel) => box.querySelector(sel).addEventListener('input', apply));
    box.querySelector('#uRows').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-u-save]');
      if (!btn) return;
      const tr = btn.closest('tr');
      const val = (k) => tr.querySelector('[data-u="' + k + '"]');
      const next = { id: tr.dataset.uid, name: val('name').value.trim(), title: val('title').value.trim(), department: val('department').value.trim(), role: val('role').value, active: val('active').checked };
      if (next.role && !next.name) { alert('กรุณากรอกชื่อ-นามสกุลก่อนกำหนดบทบาท'); return; }
      if (!(await runAndReload(() => window.RemoteApi.updateUser(next)))) return;
      setFlash('success', 'บันทึกข้อมูลผู้ใช้ ' + (next.name || '') + ' แล้ว');
      go('#/admin');
    });
  }

  function renderRolesTab(box, users, roles, catalog) {
    const groups = [];
    PERMISSIONS.filter((p) => catalog.includes(p.key)).forEach((p) => {
      let g = groups.find((x) => x.name === p.group);
      if (!g) { g = { name: p.group, items: [] }; groups.push(g); }
      g.items.push(p);
    });
    const IMPLIES_VIEW = ['budget.manage', 'request.decide', 'payment.record'];
    const locked = (r, perm) => r.key === 'admin' && perm === 'user.manage';
    const cols = roles.length + 1;
    const matrix = '<div class="table-wrap"><table class="perm-matrix"><thead><tr><th>สิทธิ์</th>' +
      roles.map((r) => '<th class="perm-col"><div class="role-name">' + esc(r.name) + '</div><div class="muted">' + esc(r.key) + ' · ' + r.users + ' คน</div></th>').join('') + '</tr></thead><tbody>' +
      groups.map((g) => '<tr class="perm-group"><td colspan="' + cols + '">' + esc(g.name) + '</td></tr>' + g.items.map((p) =>
        '<tr><td><strong>' + esc(p.label) + '</strong><div class="muted">' + esc(p.hint) + '</div></td>' + roles.map((r) =>
          '<td class="center"><input type="checkbox" data-role="' + esc(r.key) + '" data-perm="' + p.key + '"' + (r.permissions.includes(p.key) || locked(r, p.key) ? ' checked' : '') +
          (locked(r, p.key) ? ' disabled title="Admin ต้องมีสิทธิ์นี้เสมอ"' : '') + ' aria-label="' + esc(r.name + ': ' + p.label) + '"></td>').join('') + '</tr>').join('')).join('') +
      '</tbody></table></div>';
    const details = '<div class="table-wrap"><table class="edit-table"><thead><tr><th>รหัส</th><th class="req">ชื่อบทบาท</th><th>คำอธิบาย</th><th>ผู้ใช้</th><th></th></tr></thead><tbody>' +
      roles.map((r) => '<tr data-rkey="' + esc(r.key) + '"><td class="nowrap">' + esc(r.key) + (r.isSystem ? '<div class="muted">บทบาทตั้งต้น</div>' : '') + '</td>' +
        '<td><input data-r="name" value="' + esc(r.name) + '" aria-label="ชื่อบทบาท"></td><td><input data-r="description" value="' + esc(r.description) + '" aria-label="คำอธิบาย"></td>' +
        '<td class="num">' + r.users + '</td><td>' + (r.isSystem ? '' : '<button type="button" class="btn small bad" data-r-del title="' + (r.users ? 'ลบไม่ได้ — ยังมีผู้ใช้' : 'ลบบทบาท') + '"' + (r.users ? ' disabled' : '') + '>ลบ</button>') + '</td></tr>').join('') + '</tbody></table></div>';
    box.innerHTML = '<section class="card form-section"><div class="section-head"><div><h2 class="section-title">ตารางสิทธิ์ของแต่ละบทบาท</h2>' +
      '<div class="muted section-hint">ติ๊กเพื่อให้บทบาทนั้นทำสิ่งนั้นได้ — มีผลกับผู้ใช้ทุกคนในบทบาททันที สิทธิ์อนุมัติ งวดจ่าย บัญชี และจัดการงบ เห็นงบและคำขอทั้งหมดโดยอัตโนมัติ</div></div></div>' +
      matrix + '<h3 class="side-title" style="margin-top:var(--s-6)">ชื่อและคำอธิบายบทบาท</h3>' + details +
      '<div class="actions"><button type="button" class="btn primary" id="saveRoles">บันทึกการเปลี่ยนแปลง</button></div></section>' +
      '<section class="card form-section"><div class="section-head"><div><h2 class="section-title">สร้างบทบาทใหม่</h2><div class="muted section-hint">เช่น ผู้จัดการฝ่าย, ผู้ตรวจสอบ (ดูอย่างเดียว) หรือ Admin + การเงิน สำหรับทีมเล็กที่คนเดียวทำหลายหน้าที่</div></div></div>' +
      '<form id="newRole" class="form-grid"><label class="field"><span>รหัสบทบาท (อังกฤษพิมพ์เล็ก เช่น manager)</span><input name="key" required pattern="[a-z][a-z0-9_]{1,29}" maxlength="30"></label>' +
      '<label class="field"><span>ชื่อบทบาท</span><input name="name" required></label>' +
      '<label class="field full"><span>คำอธิบาย</span><input name="description"></label>' +
      '<label class="field"><span>คัดลอกสิทธิ์จาก</span><div class="select-wrap"><select name="copy">' + opt('', '— เริ่มจากไม่มีสิทธิ์ —', '') + roles.map((r) => opt(r.key, r.name, '')).join('') + '</select></div></label>' +
      '<div class="field"><span>&nbsp;</span><button class="btn primary" type="submit">สร้างบทบาท</button></div></form></section>';

    // สิทธิ์ที่ต้องเห็นเอกสารของคนอื่น → ช่อง "ดูงบและคำขอของทุกคน" ถูกรวมไว้แล้ว
    const syncImplied = () => roles.forEach((r) => {
      const view = box.querySelector('[data-role="' + r.key + '"][data-perm="budget.view_all"]');
      if (!view) return;
      const implied = IMPLIES_VIEW.some((k) => { const c = box.querySelector('[data-role="' + r.key + '"][data-perm="' + k + '"]'); return c && c.checked; });
      view.title = implied ? 'รวมอยู่แล้วจากสิทธิ์อื่นของบทบาทนี้' : '';
      view.closest('td').classList.toggle('implied', implied);
    });
    box.addEventListener('change', syncImplied);
    syncImplied();

    box.querySelector('#saveRoles').addEventListener('click', async () => {
      const changed = [];
      let invalid = false;
      roles.forEach((r) => {
        const tr = box.querySelector('tr[data-rkey="' + r.key + '"]');
        const name = tr.querySelector('[data-r="name"]').value.trim();
        const description = tr.querySelector('[data-r="description"]').value.trim();
        const permissions = PERMISSIONS.map((p) => p.key).filter((k) => catalog.includes(k) && box.querySelector('[data-role="' + r.key + '"][data-perm="' + k + '"]').checked);
        const same = name === r.name && description === r.description && permissions.length === r.permissions.length && permissions.every((k) => r.permissions.includes(k));
        if (!name) { alert('กรุณากรอกชื่อบทบาท ' + r.key); invalid = true; return; }
        if (!same) changed.push({ key: r.key, name, description, permissions });
      });
      if (invalid) return;
      if (!changed.length) { alert('ยังไม่มีการเปลี่ยนแปลง'); return; }
      for (const c of changed) {
        if (!(await run(() => window.RemoteApi.saveRole(c)))) { await run(reloadRemote); go('#/admin?tab=roles'); return; }
      }
      if (!(await run(reloadRemote))) return;
      setFlash('success', 'บันทึกสิทธิ์ของ ' + changed.length + ' บทบาทแล้ว — มีผลกับผู้ใช้ทันที');
      go('#/admin?tab=roles');
    });
    box.querySelector('table.edit-table tbody').addEventListener('click', async (e) => {
      const del = e.target.closest('[data-r-del]');
      if (!del) return;
      const key = del.closest('tr').dataset.rkey;
      if (!confirm('ลบบทบาท ' + key + ' ?')) return;
      if (!(await runAndReload(() => window.RemoteApi.deleteRole(key)))) return;
      setFlash('info', 'ลบบทบาท ' + key + ' แล้ว');
      go('#/admin?tab=roles');
    });
    box.querySelector('#newRole').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target.elements;
      const src = roles.find((r) => r.key === f.copy.value);
      const role = { key: f.key.value.trim(), name: f.name.value.trim(), description: f.description.value.trim(), permissions: src ? src.permissions.filter((k) => k !== 'user.manage') : [] };
      if (!(await runAndReload(() => window.RemoteApi.saveRole(role)))) return;
      setFlash('success', 'สร้างบทบาท ' + role.name + ' แล้ว — ติ๊กสิทธิ์ในตารางด้านบน');
      go('#/admin?tab=roles');
    });
  }

  // ---------------------------------------------------------------- คำขอเพิ่มงบ (Business → ที่ประชุม → ผู้คุมงบยืนยัน)

  /** แถวของตารางคำขอเพิ่มงบ: รายการเดิมของงบมีครบทุกรายการ (ค่าตั้งต้น 0.00 · กรอกเฉพาะรายการที่ขอเพิ่ม) · l.itemId = 'new' = รายการใหม่ที่ Business เพิ่มเอง */
  function changeLineRow(b, l) {
    const amt = '<td><input name="chAmount" type="number" min="0" step="0.01" class="right" value="' + esc(l.amount || '0.00') + '" aria-label="ขอเพิ่ม"></td>';
    if (l.itemId === 'new') {
      return '<tr data-new><td><input type="hidden" name="chItem" value="new"><div class="new-item"><div class="req-wrap"><input name="chCode" placeholder="รหัสรายการใหม่" aria-label="รหัสรายการใหม่" value="' + esc(l.code || '') +
        '"><span class="req-mark" aria-hidden="true">*</span></div><div class="req-wrap"><input name="chName" placeholder="ชื่อรายการใหม่" aria-label="ชื่อรายการใหม่" value="' + esc(l.name || '') + '"><span class="req-mark" aria-hidden="true">*</span></div></div></td><td class="num">-</td>' + amt +
        '<td><button type="button" class="btn small bad" data-remove-ch title="ลบรายการ" aria-label="ลบรายการ">' + ICO.close + '</button></td></tr>';
    }
    const it = itemById(b, l.itemId);
    return '<tr><td><input type="hidden" name="chItem" value="' + esc(l.itemId) + '"><strong>' + esc(it.code) + '</strong> ' + esc(it.name) + '</td><td class="num">' + money(itemTotal(it)) + '</td>' + amt + '<td></td></tr>';
  }

  /** แถบขั้นตอนของคำขอเพิ่มงบ (Business ต้องแนบมติ / เอกสารอนุมัติก่อนส่งผู้คุมงบ) · idx = ขั้นปัจจุบัน */
  const changeStepper = (type, idx, note) => stepperHtml(['กรอกคำขอ + เหตุผล', 'แนบ' + apprOf(type).short + ' (บังคับ)', 'ผู้คุมงบตรวจสอบ', 'เพิ่มงบแล้ว'], idx, note);

  function viewChangeForm(budgetId, changeId) {
    const c = changeId ? changeById(changeId) : null;
    if (changeId && !c) return notFound();
    const b = budgetById(c ? c.budgetId : budgetId);
    if (!b) return notFound();
    if (!((actsFor(b) && can('request.create')) || controllerOf(b))) return '<div class="alert error">ขอเพิ่มงบได้เฉพาะ Business เจ้าของงบนี้ ธุรการ หรือผู้คุมงบ</div>';
    if (isClosedBudget(b)) return '<div class="alert error">งบนี้ปิดงบแล้ว ขอเพิ่มงบไม่ได้ — ให้ผู้คุมงบเปิดงบอีกครั้งก่อน</div>';
    if (!isActive(b)) return '<div class="alert error">งบนี้ยังไม่เปิดใช้งบ</div>';
    if (c && !['draft', 'returned'].includes(c.state)) return '<div class="alert error">แก้ไขได้เฉพาะร่างหรือคำขอที่ถูกส่งกลับ</div>';
    const isProject = b.structure === 'project';
    // ตารางรายการ: ทุกรายการของงบขึ้นให้ครบ (ค่าตั้งต้น 0.00) + รายการใหม่ที่เคยเพิ่มไว้ในร่าง
    const lines = isProject ? (c ? c.lines : [{ itemId: b.items[0].id }])
      : ledgerItems(b).map((i) => ({ itemId: i.id, amount: c ? ((c.lines.find((l) => l.itemId === i.id) || {}).amount || '') : '' }))
        .concat(c ? c.lines.filter((l) => l.itemId === 'new') : []);
    return '<div class="page-head"><div><h1>' + (c ? 'แก้ไขคำขอเพิ่มงบ ' + esc(c.no) : 'ขอเพิ่มงบ') + '</h1><div class="page-sub">' + badge(b.type, TYPE_SHORT[b.type]) + ' ' + esc(b.code + ' ' + b.name) +
      ' — บันทึก → ' + (b.type === 'CBS' ? 'เสนอผู้บริหารอนุมัติ → แนบเอกสารอนุมัติ' : 'เข้าที่ประชุม → แนบมติ') + ' → ผู้คุมงบยืนยัน แล้ววงเงินจึงเพิ่ม</div></div></div>' +
      changeStepper(b.type, 0, '<p class="muted">ขั้นที่ 1 กรอกเหตุผลและจำนวนที่ขอเพิ่ม แล้วกด "บันทึก" — จากนั้นระบบพาไปขั้นที่ 2 เพื่อ<strong>แนบ' + apprOf(b.type).file + '</strong> (ต้องแนบอย่างน้อย 1 ไฟล์ จึงจะส่งให้ผู้คุมงบได้) · ยังไม่มีเอกสารก็บันทึกไว้ก่อนได้ แล้วกลับมาแนบและส่งภายหลังที่หน้างบ</p>') +
      '<div id="formError"></div>' +
      '<form id="changeForm" class="card form-section" data-budget="' + b.id + '" data-id="' + esc(changeId || '') + '">' +
      '<label class="field"><span>เหตุผลที่ขอเพิ่มงบ</span><textarea name="reason" rows="3" required>' + esc(c ? c.reason : '') + '</textarea></label>' +
      (isProject
        ? '<label class="field"><span>ขอเพิ่มวงเงินรวมทั้งโครงการ (รวม VAT)</span><input name="projAdd" type="number" min="0.01" step="0.01" class="right" required value="' + esc(c ? c.lines[0].amount : '') + '"></label>'
        : '<div class="table-wrap"><table class="edit-table"><thead><tr><th>รายการ</th><th class="num" style="width:10rem">งบปัจจุบัน</th><th class="num req" style="width:12rem">ขอเพิ่ม (รวม VAT)</th><th style="width:3rem"></th></tr></thead>' +
          '<tbody id="chRows">' + lines.map((l) => changeLineRow(b, l)).join('') + '</tbody></table></div>' +
          '<template id="chTpl">' + changeLineRow(b, { itemId: 'new' }) + '</template>' +
          '<div class="actions table-actions"><button type="button" class="btn small" id="addCh">+ เพิ่มรายการ</button><span class="muted">รวมขอเพิ่ม <strong id="chTotal">0.00</strong> บาท</span></div>') +
      '<div id="chSummary"><h3 class="side-title">สรุปงบ ' + esc(b.code) + '</h3>' +
      budgetSummary(b, { totalAfter: budgetTotal(b), label: 'ขอเพิ่มงบครั้งนี้', amount: 0, delta: 0, afterLabel: 'ประมาณการคงเหลือหลังเพิ่มงบ' }) + '</div>' +
      '<div class="actions"><button class="btn primary" type="submit">บันทึก</button><a class="btn" data-back href="#/budget/' + b.id + '">ยกเลิก</a></div></form>';
  }

  function bindChangeForm() {
    const form = document.getElementById('changeForm');
    if (!form) return;
    const b = budgetById(form.dataset.budget);
    const rows = document.getElementById('chRows');
    const recalc = () => {
      if (!rows) return;
      let t = 0;
      Array.from(rows.rows).forEach((tr) => { t += Number(tr.querySelector('[name="chAmount"]').value || 0); });
      document.getElementById('chTotal').textContent = money(t);
    };
    // สรุปงบสด: ยอดที่ขอเพิ่มเปลี่ยนตามที่กรอก (วงเงินหลังเพิ่ม / ประมาณการคงเหลือหลังเพิ่มงบ)
    const sumBox = document.getElementById('chSummary');
    const liveSummary = () => {
      let add = 0;
      if (form.elements.projAdd) add = Number(form.elements.projAdd.value || 0);
      else Array.from(form.querySelectorAll('[name="chAmount"]')).forEach((i) => { add += Number(i.value || 0); });
      add = round2(add);
      sumBox.innerHTML = '<h3 class="side-title">สรุปงบ ' + esc(b.code) + '</h3>' +
        budgetSummary(b, { totalAfter: round2(budgetTotal(b) + add), label: 'ขอเพิ่มงบครั้งนี้', amount: add, delta: add, afterLabel: 'ประมาณการคงเหลือหลังเพิ่มงบ' });
    };
    if (sumBox) { form.addEventListener('input', liveSummary); form.addEventListener('change', liveSummary); }
    if (rows) {
      document.getElementById('addCh').addEventListener('click', () => { rows.insertAdjacentHTML('beforeend', document.getElementById('chTpl').innerHTML); recalc(); });
      rows.addEventListener('click', (e) => { const rm = e.target.closest('[data-remove-ch]'); if (rm) { rm.closest('tr').remove(); recalc(); } });
      form.addEventListener('input', recalc);
      form.addEventListener('change', recalc);
      recalc();
    }
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const f = form.elements;
      const errors = [];
      const reason = f.reason.value.trim();
      if (!reason) errors.push('กรุณาระบุเหตุผล');
      let lines;
      if (b.structure === 'project') {
        lines = [{ itemId: b.items[0].id, amount: round2(f.projAdd.value) }];
      } else {
        // เก็บเฉพาะรายการที่กรอกจำนวนเงิน (รายการเดิมที่เหลือ 0.00 = ไม่ขอเพิ่ม) · รายการใหม่ที่กรอกอะไรไว้ต้องครบรหัส + ชื่อ + จำนวน
        lines = Array.from(rows.rows).map((tr) => {
          const itemId = tr.querySelector('[name="chItem"]').value;
          const l = { itemId, amount: round2(tr.querySelector('[name="chAmount"]').value) };
          if (itemId === 'new') Object.assign(l, { code: tr.querySelector('[name="chCode"]').value.trim(), name: tr.querySelector('[name="chName"]').value.trim() });
          return l;
        }).filter((l) => l.itemId !== 'new' ? l.amount > 0 : (l.amount > 0 || l.code || l.name));
        if (!lines.length) errors.push('กรุณาระบุจำนวนที่ขอเพิ่มอย่างน้อย 1 รายการ');
        lines.filter((l) => l.itemId === 'new').forEach((l) => {
          if (!l.code || !l.name) errors.push('กรุณากรอกรหัสและชื่อรายการใหม่');
          else if (b.items.some((i) => i.code === l.code)) errors.push('รหัสรายการ ' + l.code + ' มีอยู่แล้ว');
          else if (b.type === 'CBS' && String(l.code).includes('.')) errors.push('Item หลักใหม่ใช้รหัสไม่มีจุด (เช่น 5) — Item ย่อยเพิ่มที่หน้ารายละเอียดงบ');
        });
      }
      if (lines.some((l) => !(l.amount > 0))) errors.push('จำนวนเงินที่ขอเพิ่มต้องมากกว่า 0');
      if (errors.length) { showErrors(errors); return; }
      let c = form.dataset.id ? changeById(form.dataset.id) : null;
      if (c) {
        Object.assign(c, { reason, lines });
        addHistory(c, 'แก้ไขคำขอเพิ่มงบ', '', c.no);
      } else {
        c = { id: nextId('g'), no: nextNo(DOC_PREFIX.inc, b.company), budgetId: b.id, state: 'draft', reason, lines,
          meeting: {}, attachments: [], createdBy: b.ownerId || me().id, createdAt: new Date().toISOString(), history: [] };
        if (controllerOf(b) && b.ownerId !== me().id) c.filedBy = me().id; // ผู้คุมงบบันทึกแทนหน่วยงาน (หน่วยงานแจ้งผลที่อนุมัติแล้วมาทางผู้คุมงบ)
        else if (isProxy() && b.ownerId !== me().id) c.proxyBy = me().id;
        db.changes = (db.changes || []).concat(c);
        addHistory(c, 'สร้างคำขอเพิ่มงบ', money(changeTotal(c)) + ' บาท', c.no);
      }
      save();
      setFlash('success', 'บันทึกคำขอเพิ่มงบ ' + c.no + ' แล้ว (สถานะร่าง · เห็นในรายการคำขอเพิ่มงบของงบนี้) — ขั้นต่อไป: แนบ' + apprOf(b.type).file + 'และส่งให้ผู้คุมงบ จะกลับมาทำทีหลังก็ได้');
      go('#/change/' + c.id);
    });
  }

  function viewChangeDetail(id) {
    const c = changeById(id);
    if (!c) return notFound();
    const b = budgetById(c.budgetId);
    const own = c.createdBy === me().id || proxyOf(budgetById(c.budgetId)) || controllerOf(budgetById(c.budgetId));
    const editable = own && ['draft', 'returned'].includes(c.state);
    const actions = [];
    if (editable) {
      actions.push('<a class="btn" href="#/change/' + c.id + '/edit">แก้ไข</a>');
      actions.push('<button type="button" class="btn bad" id="cancelChange">ยกเลิกคำขอ</button>');
    }
    let html = '<div class="page-head detail-head"><div><div class="eyebrow">คำขอเพิ่มงบ · ' + badge(b.type, TYPE_SHORT[b.type]) + ' <a href="#/budget/' + b.id + '">' + esc(b.code) + '</a> ' + esc(b.name) + '</div>' +
      '<h1>' + esc(c.no) + ' ' + badge(CHANGE_STATE_BADGE[c.state], CHANGE_STATE[c.state]) + '</h1></div>' +
      (actions.length ? '<div class="head-actions">' + actions.join('') + '</div>' : '') + '</div>' + takeFlash();
    if (c.filedBy) html += '<div class="alert info">ผู้คุมงบ ' + esc(userName(c.filedBy)) + ' บันทึกแทนหน่วยงาน (หน่วยงานแจ้งผลที่อนุมัติแล้วมาทางผู้คุมงบ) — แนบหลักฐานการอนุมัติก่อนส่งยืนยัน</div>';
    if (c.direct) html += '<div class="alert info">ผู้คุมงบ ' + esc(userName(c.createdBy)) + ' เพิ่มงบโดยตรงที่หน้าปรับปรุงงบ (ระบุเหตุผลและแนบเอกสารประกอบ)</div>';
    if (!c.direct && c.state !== 'cancelled') {
      const stepNote = editable
        ? '<p class="muted">' + (c.attachments && c.attachments.length ? 'แนบ' + apprOf(b.type).file + 'แล้ว — กรอก' + apprOf(b.type).no + ' แล้วกด "ส่งให้ผู้คุมงบตรวจสอบ"' : 'ขั้นนี้ต้องแนบ<strong>' + apprOf(b.type).file + '</strong>อย่างน้อย 1 ไฟล์ ที่ช่อง "' + apprOf(b.type).title + '" ด้านล่าง ก่อนส่งให้ผู้คุมงบ') + '</p>'
        : '';
      html += changeStepper(b.type, c.state === 'approved' ? 3 : c.state === 'review' ? 2 : 1, stepNote);
    }
    if (c.state === 'returned') html += '<div class="alert error">ผู้คุมงบส่งกลับ: ' + esc(c.returnReason || '') + '</div>';
    const rows = c.lines.map((l) => {
      const it = l.itemId === 'new' ? null : itemById(b, l.itemId);
      return '<tr><td>' + (it ? esc(it.code + ' ' + it.name) : esc((l.code || '') + ' ' + (l.name || '')) + ' <span class="badge draft">รายการใหม่</span>') + '</td>' +
        '<td class="num">' + (it ? money(itemTotal(it)) : '-') + '</td><td class="num"><strong>+' + money(l.amount) + '</strong></td></tr>';
    }).join('');
    let main = '<section class="card"><p><strong>เหตุผล:</strong> ' + esc(c.reason) + '</p>' +
      '<div class="table-wrap"><table><thead><tr><th>รายการ</th><th class="num">งบปัจจุบัน</th><th class="num">ขอเพิ่ม</th></tr></thead><tbody>' + rows +
      '</tbody><tfoot><tr><td colspan="2" class="right"><strong>รวมขอเพิ่ม</strong></td><td class="num"><strong>+' + money(changeTotal(c)) + '</strong></td></tr></tfoot></table></div></section>';
    const ap = apprOf(b.type);
    if (!c.direct) main += '<h2>' + ap.title + '</h2><section class="card">';
    if (c.direct) {
      main += '<h2>เอกสารประกอบ</h2><section class="card">' + attachList(c.attachments, { empty: 'ไม่มีไฟล์แนบ (รายการเก่าก่อนบังคับแนบไฟล์)' }) + '</section>';
    } else if (editable) {
      main += '<form id="submitChange" data-id="' + c.id + '"><div class="form-grid">' +
        '<label class="field"><span>' + ap.date + '</span><input name="meetingDate" type="date" value="' + esc(c.meeting.date || '') + '"></label>' +
        '<label class="field"><span>' + ap.no + '</span><input name="meetingNo" value="' + esc(c.meeting.no || '') + '"></label>' +
        (ap.exec ? '<label class="field full"><span>' + ap.by + '</span><input name="meetingBy" placeholder="' + ap.byEx + '" value="' + esc(c.meeting.by || '') + '"></label>' : '') + '</div>' +
        '<div class="field"><span>' + ap.file + '</span>' + attachList(c.attachments, { del: true, empty: ap.empty }) +
        '<label class="btn small file-btn">+ แนบไฟล์<input type="file" id="changeFiles" accept="application/pdf,image/png,image/jpeg" multiple hidden></label></div>' +
        '<div class="actions"><button class="btn primary" type="submit">ส่งให้ผู้คุมงบตรวจสอบ</button></div></form>';
    } else {
      main += (c.meeting.no ? '<p>' + esc(c.meeting.no) + apprMetaText(ap, c.meeting) + '</p>' : '<p class="muted">' + ap.none + '</p>') +
        attachList(c.attachments, { empty: ap.empty });
    }
    if (!c.direct) main += '</section>';
    let side = '<div class="card total-card"><span class="muted">ขอเพิ่มงบ</span><div class="total-amount">+' + money(changeTotal(c)) + ' <small>บาท</small></div>' +
      '</div><div class="card"><h3 class="side-title">สรุปงบ <a href="#/budget/' + b.id + '">' + esc(b.code) + '</a></h3>' +
      budgetSummary(b, { total: round2(budgetTotal(b) - (c.state === 'approved' ? changeTotal(c) : 0)), totalAfter: round2(budgetTotal(b) + (c.state === 'approved' ? 0 : changeTotal(c))),
        label: 'ขอเพิ่มงบ', amount: changeTotal(c), delta: changeTotal(c), afterLabel: c.state === 'approved' ? 'คงเหลือหลังเพิ่มงบ' : 'ประมาณการคงเหลือหลังเพิ่มงบ' }) + '</div>';
    if (c.state === 'review' && can('budget.verify')) {
      side += '<div class="card decision"><h3 class="side-title">' + ap.verify + 'และเพิ่มงบ</h3><form id="verifyChange" data-id="' + c.id + '">' +
        '<label class="field"><span>หมายเหตุ (จำเป็นเมื่อส่งกลับ)</span><textarea name="comment" rows="3"></textarea></label>' +
        '<div class="actions"><button class="btn primary" type="submit" data-verify="approved">ยืนยันเพิ่มงบ</button><button class="btn bad" type="submit" data-verify="returned">ส่งกลับ</button></div></form></div>';
    }
    side += historyCard(c.history, null, { kind: 'change', id: c.id });
    return html + '<div class="detail-layout"><div class="detail-main">' + main + '</div><aside class="detail-side">' + side + '</aside></div>';
  }

  function bindChangeDetail() {
    const sub = document.getElementById('submitChange');
    if (sub) {
      const c = changeById(sub.dataset.id);
      const ap = apprOf((budgetById(c.budgetId) || {}).type);
      const keep = () => { c.meeting = { date: sub.elements.meetingDate.value, no: sub.elements.meetingNo.value.trim(), by: sub.elements.meetingBy ? sub.elements.meetingBy.value.trim() : '' }; };
      sub.querySelector('#changeFiles').addEventListener('change', async (e) => {
        const files = await readFiles(e.target, 'resolution');
        if (!files.length) return;
        keep();
        c.attachments = (c.attachments || []).concat(files);
        addHistory(c, ap.exec ? 'แนบไฟล์เอกสารอนุมัติ' : 'แนบไฟล์มติ', files.map((f) => f.name).join(', '), c.no);
        if (save()) go('#/change/' + c.id);
      });
      sub.addEventListener('click', (e) => {
        const del = e.target.closest('[data-att-del]');
        if (!del) return;
        keep();
        c.attachments = c.attachments.filter((x) => x.id !== del.dataset.attDel);
        save();
        go('#/change/' + c.id);
      });
      sub.addEventListener('submit', (e) => {
        e.preventDefault();
        keep();
        if (!c.meeting.no || !c.attachments.length || (ap.exec && !c.meeting.by)) {
          alert('กรุณาระบุ' + ap.no + (ap.exec ? ' ' + ap.by : '') + 'และแนบ' + ap.file + ' (บังคับอย่างน้อย 1 ไฟล์)'); return;
        }
        c.state = 'review';
        addHistory(c, ap.exec ? 'แนบเอกสารอนุมัติผู้บริหารและส่งให้ผู้คุมงบตรวจสอบ' : 'แนบมติที่ประชุมและส่งให้ผู้คุมงบตรวจสอบ', c.meeting.no, c.no);
        save();
        setFlash('success', 'ส่งคำขอเพิ่มงบ ' + c.no + ' ให้ผู้คุมงบแล้ว');
        go('#/change/' + c.id);
      });
    }
    const cancel = document.getElementById('cancelChange');
    if (cancel) {
      cancel.addEventListener('click', () => {
        const c = changeById(location.hash.split('/')[2]);
        if (!confirm('ยกเลิกคำขอเพิ่มงบ ' + c.no + ' ?')) return;
        c.state = 'cancelled';
        addHistory(c, 'ยกเลิกคำขอเพิ่มงบ', '', c.no);
        save();
        go('#/change/' + c.id);
      });
    }
    const ver = document.getElementById('verifyChange');
    if (ver) {
      let decision = 'approved';
      ver.querySelectorAll('[data-verify]').forEach((btn) => btn.addEventListener('click', () => { decision = btn.dataset.verify; }));
      ver.addEventListener('submit', (e) => {
        e.preventDefault();
        const c = changeById(ver.dataset.id);
        const b = budgetById(c.budgetId);
        const comment = ver.elements.comment.value.trim();
        let cfNote = '';
        if (decision === 'returned') {
          if (!comment) { alert('กรุณาระบุเหตุผลที่ส่งกลับ'); return; }
          Object.assign(c, { state: 'returned', returnReason: comment });
          addHistory(c, 'ส่งกลับให้แก้ไข', comment, c.no);
        } else {
          c.lines.forEach((l) => {
            if (l.itemId === 'new') {
              const it = { id: nextId('i'), code: l.code, name: l.name, amount: l.amount, vat: 0, qty: '', unit: '', glCode: '', glName: '' };
              b.items.push(it);
              l.itemId = it.id;
            } else {
              adjustItem(itemById(b, l.itemId), l.amount);
            }
          });
          c.lines.forEach((l) => { l.after = usage(b, l.itemId).remaining; });   // คงเหลือของรายการหลังเพิ่มงบ (แสดงในประวัติการเพิ่มงบ)
          addRevision(b, 'เพิ่มงบตามคำขอ ' + c.no + ' (' + (c.meeting.no || '') + ')' + (comment ? ' — ' + comment : ''));
          addHistory(b, 'เพิ่มงบตามคำขอ ' + c.no, '+' + money(changeTotal(c)) + ' บาท', 'งบ ' + b.code);
          Object.assign(c, { state: 'approved', approvedAt: new Date().toISOString(), approvedBy: me().id });
          addHistory(c, 'ยืนยันเพิ่มงบ', comment, c.no);
          cfNote = cfRebalance(b);
        }
        save();
        setFlash(decision === 'approved' ? 'success' : 'info', decision === 'approved' ? 'เพิ่มงบ ' + b.code + ' +' + money(changeTotal(c)) + ' บาทแล้ว' + (cfNote ? ' · Plan Cashflow ปรับให้ครบวงเงินใหม่แล้ว (เติมที่เดือนปลายแผน) — Business เกลี่ยรายเดือนใหม่ได้' : '') : 'ส่งคำขอ ' + c.no + ' กลับแล้ว');
        go('#/change/' + c.id);
      });
    }
  }

  // ---------------------------------------------------------------- ผู้คุมงบ: โยก / ลดงบ

  function itemSelectOptions(selected) {
    return db.budgets.filter((b) => isActive(b) && budgetScoped(b)).map((b) => '<optgroup label="' + esc(b.code + ' ' + b.name) + '" data-company="' + esc(b.company) + '" data-type="' + esc(b.type) + '">' +
      ledgerItems(b).map((i) => {
        const v = b.id + '|' + i.id;
        return opt(v, (b.structure === 'project' ? 'งบรวมทั้งโครงการ' : i.code + ' ' + i.name) + ' — คงเหลือ ' + money(usage(b, i.id).remaining), selected);
      }).join('') + '</optgroup>').join('');
  }

  /** แท็บของหน้าปรับปรุงงบ: [รหัส, ชื่อ, คำอธิบาย, ชื่อการ์ดสรุป, ป้ายยอด] */
  const ADJ_TABS = [
    ['move', 'โยกงบ', 'ย้ายวงเงินระหว่างรายการหรือข้ามโครงการ ภายในบริษัทและประเภทงบเดียวกัน', 'สรุปวงเงินต้นทาง', 'จำนวนเงินที่โยก'],
    ['inc', 'เพิ่มงบ', 'เพิ่มวงเงินให้รายการงบประมาณ พร้อมระบุเหตุผลในการปรับเพิ่ม', 'สรุปวงเงินรายการ', 'จำนวนเงินที่เพิ่มขึ้น'],
    ['dec', 'ลดงบ', 'ลดวงเงินกรณีซื้อได้ถูกกว่างบ โครงการยกเลิกหรือเลื่อน หรือผู้บริหารสั่งตัดงบ', 'สรุปวงเงินรายการ', 'จำนวนเงินที่ลดลง']
  ];
  const adjLabel = (b, it) => b.code + (b.structure === 'project' || !it ? '' : ' / ' + it.code);
  const adjItemName = (b, it) => (b.structure === 'project' || !it ? 'งบรวมทั้งโครงการ' : it.code + ' ' + it.name);

  /**
   * ประวัติการโยก / เพิ่ม / ลดงบ (ใหม่สุดก่อน) — ctx = งบที่เปิดดู (ไม่มี = ทุกงบที่ดูแล)
   * แถว: { at, ref, href, title, sub, amount (มีเครื่องหมาย), amountSub, after, afterSub, reason, by, internal }
   * รายการเก่าที่ไม่มีข้อมูลแยก (adj) อ่านจากข้อความรายละเอียด "เลขที่ · X บาท จาก A ไป B — เหตุผล"
   */
  function adjHistory(kind, ctx) {
    const budgets = ctx ? [ctx] : db.budgets.filter((b) => budgetScoped(b) && (b.history || []).length);
    const num = (t) => Number(String(t || '').replace(/,/g, '')) || 0;
    const rows = [];
    if (kind === 'inc') {
      (db.changes || []).filter((c) => c.state === 'approved' && budgets.some((b) => b.id === c.budgetId)).forEach((c) => {
        const b = budgetById(c.budgetId);
        const its = c.lines.map((l) => itemById(b, l.itemId)).filter(Boolean);
        const l0 = c.lines[0] || {};
        rows.push({ at: c.approvedAt || c.createdAt, ref: c.no, href: '#/change/' + c.id, title: its.length ? its.map((it) => adjItemName(b, it)).join(', ') : b.code,
          sub: (ctx ? '' : b.code + ' · ') + (c.direct ? 'ผู้คุมงบเพิ่มวงเงินรายการ' : 'ตามคำขอเพิ่มงบ'), amount: changeTotal(c), amountSub: 'บาท',
          after: c.lines.length === 1 && l0.after != null ? l0.after : null, afterSub: c.lines.length === 1 && its[0] ? adjLabel(b, its[0]) : '',
          reason: c.reason, by: c.approvedBy || c.createdBy });
      });
    } else {
      budgets.forEach((b) => (b.history || []).forEach((h) => {
        const a = h.adj || {};
        if (kind === 'dec' && h.action === 'ลดงบ') {
          const m = /· ([\d,.]+) บาท ที่ (.+?) — ([\s\S]*)$/.exec(h.note || '') || [];
          const label = a.label || m[2] || b.code;
          rows.push({ at: h.at, ref: h.ref, title: label, sub: (ctx ? '' : b.code + ' · ') + 'ปรับลดวงเงินรายการ', amount: -(a.amount != null ? a.amount : num(m[1])), amountSub: 'บาท',
            after: a.after != null ? a.after : null, afterSub: label, reason: a.reason != null ? a.reason : (m[3] || h.note), by: h.by });
        }
        if (kind === 'move' && (h.action === 'โยกงบออก' || (ctx && h.action === 'รับงบที่โยกเข้า'))) {
          const m = /· ([\d,.]+) บาท จาก (.+?) ไป (.+?) — ([\s\S]*)$/.exec(h.note || '') || [];
          const from = a.from || m[2] || '', to = a.to || m[3] || '';
          const out = h.action === 'โยกงบออก';
          const internal = a.internal != null ? a.internal : (from.split(' / ')[0] === to.split(' / ')[0]);
          const amt = a.amount != null ? a.amount : num(m[1]);
          rows.push({ at: h.at, ref: h.ref, title: 'จาก ' + from, sub: 'ไป ' + to, amount: out ? -amt : amt, amountSub: (out ? 'โยกออกจาก ' + from : 'โยกเข้า ' + to),
            after: out ? (a.srcAfter != null ? a.srcAfter : null) : (a.dstAfter != null ? a.dstAfter : null), afterSub: out ? from : to,
            reason: a.reason != null ? a.reason : (m[4] || h.note), by: h.by, internal, out });
        }
      }));
    }
    return rows.sort((x, y) => String(y.at || '').localeCompare(String(x.at || '')));
  }

  function adjHistoryPanel(kind, ctx) {
    const t = ADJ_TABS.find((x) => x[0] === kind);
    const rows = adjHistory(kind, ctx);
    const sum = (f) => round2(rows.filter(f).reduce((s, r) => s + Math.abs(r.amount), 0));
    const total = kind === 'move'
      ? (ctx ? '<span class="adj-total is-brand">โยกออก ' + money(sum((r) => r.amount < 0)) + ' · โยกเข้า ' + money(sum((r) => r.amount > 0)) + ' บาท</span>'
        : '<span class="adj-total is-brand">โยกรวม ' + money(sum(() => true)) + ' บาท</span>')
      : kind === 'inc' ? '<span class="adj-total is-brand">เพิ่มวงเงินรวม ' + money(sum(() => true)) + ' บาท</span>'
        : '<span class="adj-total is-warn">ลดวงเงินรวม ' + money(sum(() => true)) + ' บาท</span>';
    const cls = (r) => (r.amount > 0 ? 'is-ok' : kind === 'dec' ? 'is-warn' : '');
    const table = rows.length ? '<div class="rr-table-scroll"><table class="rr-data-table adj-table"><thead><tr><th>วันที่ / เลขอ้างอิง</th><th>' + (kind === 'move' ? 'ต้นทาง / ปลายทาง' : 'รายการงบประมาณ') + '</th>' +
      '<th class="num">จำนวนเงิน (รวม VAT)</th><th class="num">คงเหลือหลังรายการ</th><th>เหตุผล</th><th>ผู้ดำเนินการ</th><th>สถานะ</th></tr></thead><tbody>' +
      rows.map((r) => '<tr><td class="nowrap"><strong>' + fmtDate(r.at) + '</strong><div class="muted">' + (r.href ? '<a href="' + r.href + '">' + esc(r.ref || '') + '</a>' : esc(r.ref || '')) + '</div></td>' +
        '<td><strong>' + esc(r.title) + '</strong><div class="muted">' + esc(r.sub) + '</div></td>' +
        '<td class="num"><strong class="adj-amt ' + cls(r) + '">' + (r.amount > 0 ? '+' : '-') + money(Math.abs(r.amount)) + '</strong><div class="muted">' + esc(r.amountSub) + '</div></td>' +
        '<td class="num">' + (r.after != null ? '<strong>' + money(r.after) + '</strong><div class="muted">' + esc(r.afterSub) + '</div>' : '<span class="muted">—</span>') + '</td>' +
        '<td>' + esc(r.reason || '') + '</td><td class="nowrap">' + esc(userName(r.by)) + '<div class="muted">' + esc(roleLabel(user(r.by))) + '</div></td>' +
        '<td>' + badge('approved', 'บันทึกแล้ว') + '</td></tr>').join('') + '</tbody></table></div>'
      : '<div class="empty">ยังไม่มีรายการ' + t[1] + (ctx ? 'ของงบนี้' : '') + '</div>';
    let foot = 'แสดง ' + rows.length + ' รายการ · เรียงจากล่าสุด · ยอดคงเหลือแสดง ณ เวลาที่บันทึกแต่ละรายการ (รายการเก่าก่อนมีหน้านี้ไม่ได้เก็บไว้ แสดง —)';
    if (ctx) {
      const all = { inc: adjHistory('inc', ctx), dec: adjHistory('dec', ctx), move: adjHistory('move', ctx).filter((r) => !r.internal) };
      const s = (l, f) => round2(l.filter(f || (() => true)).reduce((x, r) => x + Math.abs(r.amount), 0));
      const inc = s(all.inc), dec = s(all.dec), mIn = s(all.move, (r) => r.amount > 0), mOut = s(all.move, (r) => r.amount < 0);
      const now = budgetTotal(ctx);
      foot += '<br>วงเงินตั้งต้น ' + money(round2(now - inc + dec - mIn + mOut)) + ' + เพิ่มงบ ' + money(inc) + ' − ลดงบ ' + money(dec) + ' + โยกเข้า ' + money(mIn) + ' − โยกออก ' + money(mOut) +
        ' = วงเงินปัจจุบัน ' + money(now) + ' บาท (โยกระหว่างรายการในงบเดียวกันไม่เปลี่ยนวงเงินรวม)';
    }
    return '<section class="rr-panel adj-history"><div class="rr-panel-head"><div><h2 class="rr-panel-title">ประวัติการ' + t[1] + '</h2>' +
      '<div class="muted section-hint">' + rows.length + ' รายการ · เรียงจากล่าสุด' + (ctx ? ' · โครงการ ' + esc(ctx.code) : ' · ทุกงบที่ดูแล') + '</div></div>' + total + '</div>' +
      table + '<div class="rr-panel-foot adj-foot-note">' + foot + '</div></section>';
  }

  function viewAdjust(params) {
    if (!can('budget.adjust')) return '<div class="alert error">ไม่มีสิทธิ์ปรับปรุงงบ</div>';
    const tab = ADJ_TABS.some((x) => x[0] === params.get('tab')) ? params.get('tab') : 'move';
    const t = ADJ_TABS.find((x) => x[0] === tab);
    const to = params.get('to') ? params.get('to') + '|' + (params.get('item') || '') : '';
    const fromB = budgetById(params.get('budget'));
    const from = fromB ? fromB.id + '|' + ((ledgerItems(fromB)[0] || {}).id || '') : '';
    const ctx0 = budgetById(params.get('budget') || params.get('to'));
    const ctx = budgetScoped(ctx0) ? ctx0 : undefined;
    const ctxQ = ctx ? (params.get('to') ? 'to=' + ctx.id : 'budget=' + ctx.id) : '';
    const tabs = '<nav class="tabs adj-tabs">' + ADJ_TABS.map((x) => '<a href="#/adjust?' + [ctxQ, 'tab=' + x[0]].filter(Boolean).join('&') + '"' + (x[0] === tab ? ' class="active"' : '') + '>' + x[1] + '</a>').join('') + '</nav>';
    const sel = (name, label, selected, ph) => '<label class="field req"><span>' + label + '</span><div class="select-wrap"><select name="' + name + '" required><option value="">' + ph + '</option>' + itemSelectOptions(selected) + '</select></div></label>';
    const amountField = (label, hint, val) => '<label class="field req"><span>' + label + '</span><input name="amount" type="number" min="0.01" step="0.01" class="right" required placeholder="0.00" value="' + esc(val || '') + '"><small class="small-note" data-amount-hint>' + hint + '</small></label>';
    const reasonField = '<label class="field full req"><span>เหตุผล</span><textarea name="reason" rows="4" required placeholder="ระบุเหตุผลในการ' + t[1] + ' เพื่อบันทึกประวัติการปรับงบ"></textarea><small class="small-note">ต้องระบุเหตุผลทุกครั้งที่มีการปรับงบ</small></label>';
    let fields;
    if (tab === 'move') {
      fields = '<div class="form-grid">' + sel('from', 'โยกจาก', from, '— เลือกรายการต้นทาง —') + sel('to', 'ไปยัง', to, '— เลือกรายการปลายทาง —') + '</div>' +
        '<div class="form-grid">' + '<label class="field full req"><span>จำนวนเงินที่โยก (บาท · รวม VAT)</span><input name="amount" type="number" min="0.01" step="0.01" class="right" required placeholder="0.00" value="' + esc(params.get('amount') || '') + '"><small class="small-note" data-amount-hint>จำนวนเงินต้องมากกว่า 0 และไม่เกินยอดคงเหลือของต้นทาง</small></label>' + reasonField + '</div>';
    } else {
      fields = '<div class="form-grid">' + sel('target', 'รายการ', from, '— เลือกรายการ —') +
        amountField(tab === 'inc' ? 'เพิ่มขึ้น (บาท · รวม VAT)' : 'ลดลง (บาท · รวม VAT)', tab === 'inc' ? 'ระบุจำนวนเงินที่ต้องการเพิ่ม โดยรวม VAT แล้ว' : 'ต้องมากกว่า 0 และไม่เกินยอดคงเหลือของรายการ (ยอดที่ตัดงบ / จองแล้วลดไม่ได้)') + reasonField + '</div>';
    }
    if (tab === 'inc') {
      fields += '<div class="form-grid"><div class="field full req"><span>เอกสารประกอบการเพิ่มงบ</span><div class="attach-box"><label class="btn small file-btn">+ แนบไฟล์<input type="file" id="incFileInput" accept="application/pdf,image/png,image/jpeg" multiple hidden></label>' +
        '<div id="incFiles">' + attachList([], { del: true, empty: 'ยังไม่มีไฟล์แนบ' }) + '</div></div><small class="small-note">บังคับแนบอย่างน้อย 1 ไฟล์ (PDF / PNG / JPG) เช่น เอกสารอนุมัติหรือมติที่อนุมัติให้เพิ่มงบ</small></div></div>';
    }
    const formId = tab === 'move' ? 'moveForm' : tab === 'inc' ? 'incBudgetForm' : 'cutBudgetForm';
    const sumId = tab === 'move' ? 'mvSummary' : tab === 'inc' ? 'incSummary' : 'cutSummary';
    return '<div class="crumb">งบประมาณ / ปรับปรุงงบ</div>' +
      '<div class="page-head"><div><h1>ปรับปรุงงบ' + (ctx ? ' · ' + esc(ctx.code) : '') + '</h1><div class="page-sub">' + (ctx ? esc(ctx.name) : 'โยก / เพิ่ม / ลดวงเงินของงบที่เปิดใช้แล้ว') + '</div></div>' +
      (ctx ? '<div class="head-actions"><a class="btn" href="#/budget/' + ctx.id + '">จัดการวงเงินงบประมาณ</a></div>' : '') + '</div>' + takeFlash() +
      '<div id="formError"></div>' +
      '<section class="card adj-card">' + tabs + '<div class="adj-body"><h2 class="section-title">' + t[1] + '</h2><p class="muted section-hint">' + t[2] + '</p>' +
      '<form id="' + formId + '" class="adj-form" data-tab="' + tab + '"><div class="adj-grid"><div class="adj-fields">' + fields + '</div>' +
      '<aside class="total-card adj-side" id="' + sumId + '"></aside></div>' +
      '<div class="adj-actions"><button class="btn primary tall" type="submit">ยืนยันการ' + t[1] + '</button></div></form></div></section>' +
      adjHistoryPanel(tab, ctx) +
      '<p class="muted section-hint adj-notes">การปรับปรุงงบทุกครั้งต้องระบุเหตุผล และเก็บเป็นประวัติการปรับงบ<br>โยกงบได้ภายในบริษัทเดียวกันและประเภทงบเดียวกันเท่านั้น · ไม่สามารถโยกข้ามบริษัท หรือข้ามระหว่าง CAPEX กับ OPEX' +
      '<br>เพิ่ม / ลด / โยกงบ CAPEX แล้ว Plan Cashflow ปรับให้ครบวงเงินใหม่อัตโนมัติ — Business เกลี่ยรายเดือนใหม่ได้</p>';
  }

  function bindAdjust() {
    const form = document.querySelector('.adj-form');
    if (!form) return;
    const tab = form.dataset.tab;
    const t = ADJ_TABS.find((x) => x[0] === tab);
    const pick = (v) => { const [bid, iid] = String(v || '').split('|'); const b = budgetById(bid); return { b, it: b && itemById(b, iid) }; };
    const label = (x) => adjLabel(x.b, x.it);
    const f = form.elements;
    // โยกงบข้ามบริษัท / ข้ามประเภทไม่ได้: ปลายทางเลือกได้เฉพาะงบของบริษัทเดียวกัน + ประเภทเดียวกับต้นทาง
    const syncTo = () => {
      if (tab !== 'move') return;
      const src = f.from.value ? pick(f.from.value) : null;
      Array.from(f.to.querySelectorAll('optgroup')).forEach((g) => { g.disabled = !!(src && src.b && (g.dataset.company !== src.b.company || g.dataset.type !== src.b.type)); });
      const cur = f.to.options[f.to.selectedIndex];
      if (cur && cur.parentElement.disabled) f.to.value = '';
    };
    if (tab === 'move') { f.from.addEventListener('change', syncTo); syncTo(); }
    // สรุปวงเงิน (ตัวเลขสด): คงเหลือก่อน · วงเงินรายการ · ตัดแล้ว · จองไว้ · ยอดรายการ · คงเหลือหลัง (+ ปลายทางของการโยก)
    const side = document.getElementById(tab === 'move' ? 'mvSummary' : tab === 'inc' ? 'incSummary' : 'cutSummary');
    const hint = form.querySelector('[data-amount-hint]');
    const dash = '<span class="muted">—</span>';
    const live = () => {
      const x = pick(tab === 'move' ? f.from.value : f.target.value);
      const amt = round2(f.amount.value);
      const sign = tab === 'inc' ? 1 : -1;
      const verb = tab === 'move' ? 'โยกงบ' : tab === 'inc' ? 'เพิ่มงบ' : 'ลดงบ';
      if (!x.it) { side.innerHTML = '<h3 class="side-title">' + t[3] + '</h3><p class="muted">เลือกรายการเพื่อดูวงเงิน</p>'; return; }
      const u = usage(x.b, x.it.id);
      if (hint && tab !== 'inc') hint.textContent = (tab === 'move' ? 'จำนวนเงินต้องมากกว่า 0 และไม่เกิน ' : 'ต้องมากกว่า 0 และไม่เกิน ') + money(u.remaining) + ' บาท';
      const rows = [['วงเงินรายการ', moneyCell(u.approved)], ['ตัดงบแล้ว', moneyCell(u.used)], ['จองไว้ (ยังไม่ตัดงบ)', moneyCell(u.reserved)],
        [t[4], amt > 0 ? (sign > 0 ? '+' : '-') + money(amt) : dash], ['คงเหลือหลัง' + verb, amt > 0 ? moneyCell(round2(u.remaining + sign * amt)) : dash, 'big']];
      if (tab === 'move') {
        const d = pick(f.to.value);
        if (d.it) {
          const du = usage(d.b, d.it.id);
          rows.push(['ปลายทาง ' + label(d) + ' คงเหลือก่อนรับโยก', moneyCell(du.remaining)], ['คงเหลือหลังรับโยก', amt > 0 ? moneyCell(round2(du.remaining + amt)) : dash, 'big']);
        }
      }
      side.innerHTML = '<h3 class="side-title">' + t[3] + '</h3><div class="muted">' + esc(x.b.code) + ' · ' + esc(adjItemName(x.b, x.it)) + '</div>' +
        '<span class="muted">คงเหลือก่อน' + verb + '</span><div class="total-amount">' + moneyCell(u.remaining) + '</div><span class="muted">บาท · รวม VAT</span>' + kvList(rows);
    };
    ['input', 'change'].forEach((ev) => form.addEventListener(ev, live));
    live();
    // เพิ่มงบโดยตรง: เอกสารประกอบ (บังคับ ≥ 1 ไฟล์)
    let incFiles = [];
    const incInput = document.getElementById('incFileInput');
    if (incInput) {
      const showInc = () => { document.getElementById('incFiles').innerHTML = attachList(incFiles, { del: true, empty: 'ยังไม่มีไฟล์แนบ' }); };
      incInput.addEventListener('change', async (e) => { incFiles = incFiles.concat(await readFiles(e.target, 'increase')); e.target.value = ''; showInc(); form.dispatchEvent(new Event('change')); }); // ให้ตัวตรวจช่องที่ขาดคำนวณใหม่
      document.getElementById('incFiles').addEventListener('click', (e) => {
        const del = e.target.closest('[data-att-del]');
        if (del) { incFiles = incFiles.filter((x) => x.id !== del.dataset.attDel); showInc(); }
      });
    }

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const amount = round2(f.amount.value);
      const reason = f.reason.value.trim();
      const errors = [];
      const now = new Date().toISOString();
      if (tab === 'move') {
        const src = pick(f.from.value), dst = pick(f.to.value);
        if (!src.it || !dst.it) errors.push('กรุณาเลือกรายการต้นทางและปลายทาง');
        else if (src.it === dst.it) errors.push('ต้นทางและปลายทางต้องไม่ใช่รายการเดียวกัน');
        else if (src.b.company !== dst.b.company) errors.push('โยกงบข้ามบริษัทไม่ได้ (ต้นทาง ' + src.b.company + ' · ปลายทาง ' + dst.b.company + ')');
        else if (src.b.type !== dst.b.type) errors.push('โยกงบข้ามประเภทไม่ได้ (ต้นทาง ' + (TYPE_SHORT[src.b.type] || src.b.type) + ' · ปลายทาง ' + (TYPE_SHORT[dst.b.type] || dst.b.type) + ')');
        else if (round2(itemTotal(src.it) - amount) < allocatedOf(src.b, src.it) - 0.005) errors.push('โยกออกแล้วต่ำกว่าวงเงินที่จัดสรรให้ Item ย่อย (' + money(allocatedOf(src.b, src.it)) + ' บาท)');
        else if (amount > usage(src.b, src.it.id).remaining + 0.005) errors.push('ต้นทางมีคงเหลือไม่พอ (คงเหลือ ' + money(usage(src.b, src.it.id).remaining) + ' บาท)');
        if (!(amount > 0)) errors.push('จำนวนเงินต้องมากกว่า 0');
        if (!reason) errors.push('กรุณาระบุเหตุผล');
        if (errors.length) { showErrors(errors); return; }
        adjustItem(src.it, -amount);
        adjustItem(dst.it, amount);
        const no = nextNo(DOC_PREFIX.trf, src.b.company);
        const detail = no + ' · ' + money(amount) + ' บาท จาก ' + label(src) + ' ไป ' + label(dst) + ' — ' + reason;
        const internal = dst.b === src.b;
        const adj = { amount, from: label(src), to: label(dst), internal, reason, srcAfter: usage(src.b, src.it.id).remaining, dstAfter: usage(dst.b, dst.it.id).remaining };
        addRevision(src.b, 'โยกออก ' + money(amount) + ' ไป ' + label(dst) + ' — ' + reason);
        if (!internal) addRevision(dst.b, 'โยกเข้า ' + money(amount) + ' จาก ' + label(src) + ' — ' + reason);
        else src.b.revisions[src.b.revisions.length - 1].note = 'โยกภายในโครงการ ' + detail;
        src.b.history.push({ at: now, by: me().id, action: 'โยกงบออก', note: detail, ref: no, adj });
        if (!internal) dst.b.history.push({ at: now, by: me().id, action: 'รับงบที่โยกเข้า', note: detail, ref: no, adj });
        logAction('โยกงบ', 'งบ ' + src.b.code, detail + (!internal ? ' (เข้างบ ' + dst.b.code + ')' : ''));
        const cfn = [!internal ? cfRebalance(src.b) : '', !internal ? cfRebalance(dst.b) : ''].filter(Boolean).length;
        save();
        setFlash('success', 'โยกงบ ' + detail + (cfn ? ' · ปรับ Plan Cashflow ของงบที่วงเงินเปลี่ยนให้ครบวงเงินแล้ว' : ''));
        go(location.hash);
        return;
      }
      const x = pick(f.target.value);
      if (!x.it) errors.push('กรุณาเลือกรายการ');
      else if (tab === 'dec' && round2(itemTotal(x.it) - amount) < allocatedOf(x.b, x.it) - 0.005) errors.push('ลดแล้วต่ำกว่าวงเงินที่จัดสรรให้ Item ย่อย (' + money(allocatedOf(x.b, x.it)) + ' บาท)');
      else if (tab === 'dec' && amount > usage(x.b, x.it.id).remaining + 0.005) errors.push('ลดได้ไม่เกินยอดคงเหลือ ' + money(usage(x.b, x.it.id).remaining) + ' บาท');
      if (!(amount > 0)) errors.push('จำนวนเงินต้องมากกว่า 0');
      if (!reason) errors.push('กรุณาระบุเหตุผล');
      if (tab === 'inc' && !incFiles.length) errors.push('กรุณาแนบเอกสารประกอบการเพิ่มงบอย่างน้อย 1 ไฟล์');
      if (errors.length) { showErrors(errors); return; }
      if (tab === 'inc') {
        // เพิ่มงบโดยตรงของผู้คุมงบ = คำขอเพิ่มงบ (INC) ที่เพิ่มงบแล้วทันที — ฐานข้อมูลยอมให้วงเงินเพิ่มเท่ายอดนี้ (v32)
        adjustItem(x.it, amount);
        const c = { id: nextId('g'), no: nextNo(DOC_PREFIX.inc, x.b.company), budgetId: x.b.id, state: 'approved', direct: true, reason,
          lines: [{ itemId: x.it.id, amount, after: usage(x.b, x.it.id).remaining }], meeting: {}, attachments: incFiles,
          createdBy: me().id, createdAt: now, approvedAt: now, approvedBy: me().id, history: [] };
        db.changes = (db.changes || []).concat(c);
        addHistory(c, 'ผู้คุมงบเพิ่มงบโดยตรง', '+' + money(amount) + ' บาท ที่ ' + label(x) + ' — ' + reason, c.no);
        addRevision(x.b, 'เพิ่มงบ ' + c.no + ' +' + money(amount) + ' ที่ ' + label(x) + ' — ' + reason);
        addHistory(x.b, 'เพิ่มงบ ' + c.no, '+' + money(amount) + ' บาท ที่ ' + label(x) + ' — ' + reason, 'งบ ' + x.b.code);
        const cfn = cfRebalance(x.b);
        save();
        setFlash('success', 'เพิ่มงบ ' + label(x) + ' +' + money(amount) + ' บาทแล้ว' + (cfn ? ' · ปรับ Plan Cashflow ให้ครบวงเงินใหม่แล้ว' : ''));
        go(location.hash);
        return;
      }
      adjustItem(x.it, -amount);
      const no = nextNo(DOC_PREFIX.dec, x.b.company);
      const detail = no + ' · ' + money(amount) + ' บาท ที่ ' + label(x) + ' — ' + reason;
      addRevision(x.b, 'ลดงบ ' + detail);
      x.b.history.push({ at: now, by: me().id, action: 'ลดงบ', note: detail, ref: no, adj: { amount, label: label(x), reason, after: usage(x.b, x.it.id).remaining } });
      logAction('ลดงบ', 'งบ ' + x.b.code, detail);
      const cfn = cfRebalance(x.b);
      save();
      setFlash('success', 'ลดงบ ' + detail + (cfn ? ' · ปรับ Plan Cashflow ให้ครบวงเงินใหม่แล้ว' : ''));
      go(location.hash);
    });
  }

  // ---------------------------------------------------------------- คิวงาน / Log / สิ่งที่รอยืนยัน

  function budgetQueueTable(list) {
    if (!list.length) return '<div class="card empty">ไม่มีรายการ</div>';
    return '<div class="table-wrap"><table><thead><tr><th>งบ</th><th>Business</th><th>มติ / เอกสารอนุมัติ / Memo</th><th class="num">วงเงิน</th><th>ส่งเมื่อ</th></tr></thead><tbody>' +
      list.map((b) => '<tr><td>' + badge(b.type, TYPE_SHORT[b.type]) + ' <a href="#/budget/' + b.id + '">' + esc(b.code) + '</a><div class="muted">' + esc(b.name) + '</div></td>' +
        '<td class="nowrap">' + esc(ownerLabel(b)) + '</td><td>' + (groupLead(b).openMemo
          ? 'Memo ' + esc(groupLead(b).openMemo.no) + (groupMembers(groupLead(b)).length > 1 ? ' (รวม ' + groupMembers(groupLead(b)).length + ' งบ)' : '') + '<div class="muted">' + (groupLead(b).openMemo.files || []).length + ' ไฟล์' + (groupLead(b).openMemo.signers ? ' · ' + esc(groupLead(b).openMemo.signers) : '') + '</div>'
          : esc((b.meeting && b.meeting.no) || '-') + '<div class="muted">' + (b.attachments || []).length + ' ไฟล์</div>') + '</td>' +
        '<td class="num">' + money(budgetTotal(b)) + '</td><td class="nowrap">' + fmtDay(b.submittedAt || (b.history.slice(-1)[0] || {}).at) + '</td></tr>').join('') + '</tbody></table></div>';
  }
  function changeQueueTable(list) {
    if (!list.length) return '<div class="card empty">ไม่มีรายการ</div>';
    return '<div class="table-wrap"><table><thead><tr><th>เลขที่</th><th>งบ</th><th>เหตุผล</th><th class="num">ขอเพิ่ม</th><th>สถานะ</th></tr></thead><tbody>' +
      list.map((c) => { const b = budgetById(c.budgetId); return '<tr><td class="nowrap"><a href="#/change/' + c.id + '">' + esc(c.no) + '</a></td><td>' + esc(b.code) + '<div class="muted">' + esc(b.name) + '</div></td>' +
        '<td>' + esc(c.reason) + '</td><td class="num">+' + money(changeTotal(c)) + '</td><td>' + badge(CHANGE_STATE_BADGE[c.state], CHANGE_STATE[c.state]) + '</td></tr>'; }).join('') + '</tbody></table></div>';
  }

  function nextCutStep(r) {
    if (r.useType === 'prpo') return !hasPO(r) ? 'บันทึก PR / PO' : poCloseMissing(r).length ? 'ลง ' + poCloseMissing(r)[0] : 'ยืนยันยอดและปิดยอด';
    if (r.useType === 'advance') return !r.advance ? 'จ่ายเงินทดรอง' : needsClearReview(r) ? 'ตรวจหลักฐานเคลียร์ → ตัดงบ + ปิดยอด' : clearStatus(r) === 'returned' ? 'รอ Business แก้หลักฐานเคลียร์' : 'รอ Business ส่งหลักฐานเคลียร์';
    if (r.useType === 'reimburse') return 'จ่ายคืนพนักงาน';
    return cutTotal(r) > 0 ? 'บันทึกจ่ายงวดถัดไป / ปิดยอด' : 'บันทึกการจ่ายเงิน';
  }
  function cutQueueTable(list, withStep) {
    if (!list.length) return '<div class="card empty">ไม่มีรายการค้าง</div>';
    return '<div class="table-wrap"><table><thead><tr><th>เลขที่</th><th>งบ</th><th>ประเภท</th><th>ผู้ขอ</th><th class="num">ขอไว้</th><th class="num">ตัดงบแล้ว</th>' + (withStep ? '<th>ขั้นถัดไป</th>' : '') + '</tr></thead><tbody>' +
      list.map((r) => { const b = budgetById(r.budgetId); return '<tr><td class="nowrap"><a href="#/request/' + r.id + '">' + esc(r.docNo) + '</a><div class="muted">' + fmtDay(r.approvedAt) + '</div></td>' +
        '<td>' + esc(b.code) + '<div class="muted">' + esc(reqSummary(r)) + '</div></td><td class="nowrap">' + esc(USE_TYPES[r.useType].short) + '</td><td class="nowrap">' + esc(userName(r.requesterId)) + '</td>' +
        '<td class="num">' + money(r.amount) + '</td><td class="num">' + money(cutTotal(r)) + '</td>' + (withStep ? '<td>' + esc(nextCutStep(r)) + '</td>' : '') + '</tr>'; }).join('') + '</tbody></table></div>';
  }
  // ---------------------------------------------------------------- งานทั้งหมด (รวมทุกคิวงานในหน้าเดียว แยกเป็นแท็บ)

  /** ผู้ใช้ที่ทำรายการในระบบ (Business / ผู้คุมงบ / จัดซื้อ) — Admin อย่างเดียวไม่มีงานและประวัติการทำรายการ */

  function myBudgetTable(list) {
    if (!list.length) return '<div class="card empty">ไม่มีรายการ</div>';
    return '<div class="table-wrap"><table><thead><tr><th>งบ</th><th>สถานะ</th><th class="num">วงเงิน</th><th>อัปเดตล่าสุด</th></tr></thead><tbody>' +
      list.map((b) => {
        const last = b.history.slice(-1)[0] || {};
        return '<tr><td>' + badge(b.type, TYPE_SHORT[b.type]) + ' <a href="#/budget/' + b.id + '">' + esc(b.code) + '</a><div class="muted">' + esc(b.name) + '</div></td>' +
          '<td>' + badge(BUDGET_STATE_BADGE[b.state], BUDGET_STATE[b.state]) + ((b.state === 'returned' || b.state === 'open_returned') && b.returnReason ? '<div class="muted">' + esc(b.returnReason) + '</div>' : '') + '</td>' +
          '<td class="num">' + money(budgetTotal(b)) + '</td><td class="nowrap">' + fmtDay(last.at) + '<div class="muted">' + esc(last.action || '') + '</div></td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  /**
   * แท็บของหน้า "งานทั้งหมด" ตามสิทธิ์
   * act = งานที่ผู้ใช้ต้องลงมือ (นับรวมเป็นตัวเลขที่เมนู) · ไม่ act = รายการติดตามสถานะ
   */
  function taskTabs(u) {
    const has = (p) => permsOf(u).includes(p);
    const tabs = [];
    const add = (key, label, act, hint, sections) => tabs.push({ key, label, act, hint, sections, n: sections.reduce((n, x) => n + x.list.length, 0) });
    const sec = (title, list, table) => ({ title, list, table });

    if (has('gl.manage')) {
      add('gl', 'OPEX รอใส่ GL', true, 'งบ OPEX ที่ผู้คุมงบยืนยัน Item และเปิดใช้งบแล้ว แต่ยังมี Item หลักไม่มี GL',
        [sec('', glBudgets().filter((b) => missingGl(b).length), glTable)]);
    }
    if (has('budget.verify')) {
      add('budgets', 'งบรออนุมัติ / ตรวจ Memo', true, 'Memo ขอดำเนินการใช้งบ CAPEX ที่ผู้บริหารเซ็นแล้ว · Item ของ OPEX งบรวมที่ Business ลงเอง และคำขอตั้งงบใหม่ของ Business (CAPEX: มติที่ประชุม · OPEX: Memo ขออนุมัติงบที่เซ็นแล้ว) — ตรวจแล้วยืนยันเปิดใช้ หรือส่งกลับให้ Business แก้ไข',
        [sec('ขอดำเนินการใช้งบ (CAPEX: Memo · OPEX: Item ที่ Business ลง)', db.budgets.filter((b) => budgetScoped(b) && b.state === 'open_review'), budgetQueueTable),
          sec('คำขอตั้งงบใหม่ของ Business', db.budgets.filter((b) => budgetScoped(b) && b.state === 'review'), budgetQueueTable)]);
      if (has('budget.manage')) {
        add('setup', 'งบที่ผ่านอนุมัติ / ลงไว้ ยังไม่เปิดใช้งบ', false, 'งบ CAPEX / OPEX ที่ผู้คุมงบลงไว้ (สร้าง / Import Excel) หรือที่ตรวจผ่านอนุมัติแล้ว ยังไม่เปิดใช้งบ — งบที่ผู้คุมงบลงเองแก้ไข / ยกเลิกได้จนกว่า Business ส่ง Memo / ส่งยืนยัน Item หรือเปิดใช้',
          [sec('', db.budgets.filter((b) => budgetScoped(b) && openFlow(b) && waitingOpen(b)), myBudgetTable)]);
      }
      add('changes', 'คำขอเพิ่มงบ', true, 'ตรวจมติ / เอกสารอนุมัติผู้บริหารแล้วยืนยันเพิ่มงบ หรือส่งกลับ',
        [sec('', (db.changes || []).filter((c) => chgScoped(c) && c.state === 'review'), changeQueueTable)]);
    }
    if (has('request.decide')) {
      add('requests', 'คำขอเบิกใช้งบ', true, 'ตรวจคำขอแล้วอนุมัติออกใบเบิกใช้งบ หรือส่งกลับ — ขอเกินงบรายการต้องใส่ Note',
        [sec('', inbox(u), (l) => requestTable(l, true))]);
    }
    if (has('po.record')) {
      add('po', 'รอออก PO / ปิดยอด', true, 'ใบเบิกใช้งบประเภท PR/PO ที่ผู้คุมงบอนุมัติแล้ว — ขั้นที่ 1 บันทึกเลข PR/PO และยอด PO (ลงได้หลายรายการ ระบบตัดงบตามยอดที่ลง · ถ้าแบ่งจ่ายเป็นงวดต้องเลือกงวดที่) · ขั้นที่ 2 กด "ปิดยอด" เมื่อบันทึกครบแล้ว (แบ่งงวดต้องมี PO ครบทุกงวด) — ผู้คุมงบไม่ต้องทำอะไรต่อ',
        [sec('รอบันทึก PR / PO (ยังไม่มี PO)', db.requests.filter((r) => reqScoped(r) && needsPO(r)), (l) => cutQueueTable(l, false)),
          sec('บันทึก PO แล้ว รอปิดยอด', db.requests.filter((r) => reqScoped(r) && needsPoClose(r)), (l) => cutQueueTable(l, true))]);
    }
    if (has('cut.record')) {
      add('clearreview', 'รอตรวจหลักฐานเคลียร์เงินทดรอง', true, 'Business / ธุรการส่งหลักฐานเคลียร์เงินทดรองแล้ว — ตรวจให้ตรงกับยอดที่แจ้ง ตรวจผ่านแล้วระบบตัดงบและปิดยอด · ไม่ตรงให้ส่งกลับพร้อมเหตุผล (ผู้คุมงบแก้ยอดเองไม่ได้)',
        [sec('', db.requests.filter((r) => reqScoped(r) && needsClearReview(r)), (l) => cutQueueTable(l, true))]);
    }
    // แท็บนี้ไม่ใช่งานปกติของผู้คุมงบอีกแล้ว (กฎตัดงบใหม่ตัดงบ + ปิดยอดอัตโนมัติ) — โผล่เฉพาะเมื่อมีใบเก่าตกค้างที่ยังไม่ถูกย้ายเข้ากฎใหม่
    if (has('cut.record') && db.requests.some((r) => reqScoped(r) && needsCut(r))) {
      add('cuts', 'รอตัดงบ / ปิดยอด (ใบเก่าตกค้าง)', true, 'ใบเบิกใช้งบที่ออกก่อนกฎตัดงบใหม่และยังไม่ปิดยอด (กฎใหม่ไม่ต้องให้ผู้คุมงบตัดงบ / ปิดยอดแล้ว)',
        [sec('', db.requests.filter((r) => reqScoped(r) && needsCut(r)), (l) => cutQueueTable(l, true))]);
    }
    if (has('budget.create') || has('request.create')) {
      const mineB = db.budgets.filter(actsFor);
      const mineR = db.requests.filter((r) => r.requesterId === u.id || proxyOf(budgetById(r.budgetId)));
      const mineC = (db.changes || []).filter((c) => c.createdBy === u.id || proxyOf(budgetById(c.budgetId)));
      add('toopen', 'งบรอขอดำเนินการใช้งบ', true, 'งบที่ผู้คุมงบลงไว้ให้คุณ (รวมงบที่ถูกส่งกลับให้แก้) — CAPEX: ทำ Memo ขอดำเนินการใช้งบ ให้ผู้บริหารเซ็น แนบไฟล์ที่เซ็นแล้วส่งให้ผู้คุมงบยืนยัน · OPEX: ลง Item ให้ครบแล้วส่งให้ผู้คุมงบยืนยัน หรือกดขอดำเนินการใช้งบ',
        [sec('', mineB.filter((b) => waitingOpen(b) && b.ownerId === u.id), openPickTable)]);
      add('fix', 'ส่งกลับแก้ไข', true, 'ผู้คุมงบส่งกลับพร้อมเหตุผล — แก้ไขแล้วส่งใหม่ หรือยกเลิก', [
        sec('งบ', mineB.filter((b) => b.state === 'returned'), myBudgetTable),
        sec('คำขอเบิกใช้งบ', mineR.filter((r) => r.status === 'rejected'), (l) => requestTable(l, true)),
        sec('คำขอเพิ่มงบ', mineC.filter((c) => c.state === 'returned'), changeQueueTable)]);
      add('drafts', 'ร่าง', false, 'ร่างที่ยังไม่ได้ส่ง — CAPEX แนบมติที่ประชุม · OPEX ทำ Memo ขออนุมัติงบแล้วแนบ Memo ที่เซ็นแล้ว จากนั้นส่งให้ผู้คุมงบ (ร่างค้างไว้ได้ไม่จำกัดเวลา)', [
        sec('งบ', mineB.filter((b) => b.state === 'draft'), myBudgetTable),
        sec('คำขอเพิ่มงบ', mineC.filter((c) => c.state === 'draft'), changeQueueTable)]);
      add('waiting', 'รอผู้คุมงบ', false, 'ส่งแล้ว รอผู้คุมงบตรวจสอบ', [
        sec('งบ', mineB.filter((b) => b.state === 'review' || b.state === 'open_review'), myBudgetTable),
        sec('คำขอเบิกใช้งบ', mineR.filter((r) => r.status === 'pending'), (l) => requestTable(l, true)),
        sec('หลักฐานเคลียร์เงินทดรอง (รอผู้คุมงบตรวจ)', mineR.filter(needsClearReview), (l) => cutQueueTable(l, false)),
        sec('คำขอเพิ่มงบ', mineC.filter((c) => c.state === 'review'), changeQueueTable)]);
      add('cashflow', 'Plan Cashflow', true, 'งบ CAPEX ที่ผู้คุมงบลงให้แล้ว (ยังไม่เปิดใช้งบก็วางแผนได้) แต่ ใช้จริงของเดือนที่ผ่านมา + แผนเดือนนี้เป็นต้นไป ไม่เท่าวงเงิน (ขาดหรือเกิน) — วางแผนการใช้เงินของงบทั้งก้อนรายเดือนให้เท่าวงเงิน (ผ่านเดือนไปแล้ว ยอดใช้จริงไม่ตรงแผน งานนี้จะกลับมาให้ปรับแผนเดือนที่เหลือ)',
        [sec('', cashflowTodo(), cashflowTable)]);
      add('clear', 'รอเคลียร์เงินทดรอง', true, 'ผู้คุมงบอนุมัติ = จ่ายเงินทดรองแล้ว — Business / ธุรการส่งหลักฐานเคลียร์ (ใบเสร็จ) ให้ผู้คุมงบตรวจ · ถ้าผู้คุมงบส่งกลับ แก้แล้วส่งใหม่ — งบจะถูกตัดตามยอดที่เคลียร์',
        [sec('', mineR.filter(needsClear), (l) => cutQueueTable(l, false))]);
      add('open', 'รอจัดซื้อออก PO', false, 'ใบเบิกแบบ PR/PO ที่อนุมัติแล้ว — จัดซื้อบันทึก PO (ระบบตัดงบตามยอด PO) แล้วกดปิดยอด จึงคืนส่วนต่างเข้างบ',
        [sec('', mineR.filter((r) => r.status === 'approved' && !needsClear(r) && !needsClearReview(r)), (l) => requestTable(l, true))]);
    }
    return tabs;
  }

  /** เส้นทางเดิม (#/approvals, #/po ฯลฯ) → แท็บในหน้างานทั้งหมด */
  const OLD_TASK_ROUTES = { approvals: 'requests', po: 'po', cuts: 'cuts', payments: 'cuts', accounting: 'cuts' };

  function viewTasks(params, oldRoute) {
    const tabs = taskTabs(me());
    if (!tabs.length) return '<div class="alert info">บทบาทนี้ไม่มีงานที่ต้องทำ</div>';
    let key = params.get('tab') || OLD_TASK_ROUTES[oldRoute];
    if (oldRoute === 'approvals' && !tabs.some((t) => t.key === 'requests' && t.n)) key = (tabs.find((t) => t.n) || tabs[0]).key;
    const tab = tabs.find((t) => t.key === key) || tabs.find((t) => t.act && t.n) || tabs.find((t) => t.n) || tabs[0];
    const nav = '<nav class="tabs task-tabs" aria-label="ประเภทงาน">' + tabs.map((t) => '<a href="#/tasks?tab=' + t.key + '"' + (t === tab ? ' class="active" aria-current="page"' : '') + '>' +
      esc(t.label) + '<span class="tab-badge' + (t.act && t.n ? ' act' : '') + '">' + t.n + '</span></a>').join('') + '</nav>';
    const multi = tab.sections.length > 1;
    const body = tab.sections.map((x) => (multi ? '<h2>' + x.title + ' <span class="muted count-note">(' + x.list.length + ')</span></h2>' : '') + x.table(x.list)).join('');
    return '<div class="page-head"><div><h1>งานทั้งหมด</h1><div class="page-sub">' + esc(roleLabel(me())) + '</div></div></div>' + takeFlash() + nav +
      '<p class="muted tab-hint">' + esc(tab.hint) + '</p>' + body;
  }

  // ---------------------------------------------------------------- ประวัติการทำรายการ (ผู้ใช้ทั่วไป)

  /** ลิงก์ไปยังเรื่องของรายการใน Log (ref = "งบ CODE" / เลขที่คำขอ / เลขที่เอกสาร / INC-…) */
  function refLink(ref) {
    if (!ref) return { href: '', mine: false };
    const u = me();
    if (ref.startsWith('งบ ')) {
      const b = db.budgets.find((x) => x.code === ref.slice(3));
      return { href: b ? '#/budget/' + b.id : '', owner: b && b.ownerId };
    }
    const r = db.requests.find((x) => x.no === ref || x.docNo === ref);
    if (r) return { href: '#/request/' + r.id, owner: r.requesterId };
    const c = (db.changes || []).find((x) => x.no === ref);
    if (c) return { href: '#/change/' + c.id, owner: c.createdBy };
    const codes = ref.split(' → ').map((code) => db.budgets.find((x) => x.code === code)).filter(Boolean);
    if (codes.length) return { href: '#/budget/' + codes[0].id, owner: codes.some((b) => b.ownerId === u.id) ? u.id : codes[0].ownerId };
    return { href: '', owner: null };
  }

  function viewHistory(params) {
    const u = me();
    if (!can('history.view')) return '<div class="alert error">ไม่มีสิทธิ์ดูประวัติการทำรายการ</div>';
    const scope = params.get('scope') === 'mine' ? 'mine' : 'all';
    const q = (params.get('q') || '').toLowerCase();
    const rows = (db.log || []).map((x) => Object.assign({ link: refLink(x.ref) }, x))
      .filter((x) => x.by === u.id || x.link.owner === u.id);
    const list = rows.filter((x) => (scope === 'all' || x.by === u.id) && (!q || (x.action + ' ' + x.ref + ' ' + x.detail).toLowerCase().includes(q))).reverse();
    const t = (key, label, n) => '<a href="#/history' + (key === 'mine' ? '?scope=mine' : '') + '"' + (scope === key ? ' class="active" aria-current="page"' : '') + '>' + label + '<span class="tab-badge">' + n + '</span></a>';
    return '<div class="page-head"><div><h1>ประวัติการทำรายการ</h1><div class="page-sub">รายการที่คุณทำ และสิ่งที่ผู้อื่นทำกับงบ / เอกสารของคุณ</div></div></div>' +
      '<nav class="tabs task-tabs" aria-label="ขอบเขต">' + t('all', 'ทั้งหมด', rows.length) + t('mine', 'ที่ฉันทำ', rows.filter((x) => x.by === u.id).length) + '</nav>' +
      '<form id="historyFilter" class="admin-filters" data-scope="' + scope + '"><label class="input-wrap search">' + ICON_SEARCH +
      '<input name="q" type="search" placeholder="ค้นหาการกระทำ เลขที่ รายละเอียด" value="' + esc(params.get('q') || '') + '"></label><button class="btn" type="submit">ค้นหา</button></form>' +
      '<div class="table-wrap"><table><thead><tr><th>เวลา</th><th>ผู้ทำ</th><th>การกระทำ</th><th>เรื่อง</th><th>รายละเอียด</th></tr></thead><tbody>' +
      (list.length ? list.slice(0, 300).map((x) => '<tr><td class="nowrap">' + fmtDate(x.at) + '</td><td class="nowrap">' + (x.by === u.id ? '<strong>คุณ</strong>' : esc(userName(x.by))) + '</td>' +
        '<td>' + esc(x.action) + '</td><td class="nowrap">' + (x.link.href ? '<a href="' + x.link.href + '">' + esc(x.ref) + '</a>' : esc(x.ref)) + '</td><td>' + esc(x.detail) + '</td></tr>').join('')
        : '<tr><td colspan="5" class="muted">ไม่พบรายการ</td></tr>') + '</tbody></table></div>';
  }
  function bindHistory() {
    const f = document.getElementById('historyFilter');
    if (!f) return;
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      go('#/history?' + (f.dataset.scope === 'mine' ? 'scope=mine&' : '') + 'q=' + encodeURIComponent(f.elements.q.value.trim()));
    });
  }

  // ---------------------------------------------------------------- Admin: ผู้ใช้ / บทบาทและสิทธิ์ (โหมดทดลอง แก้ไขได้ เก็บในเบราว์เซอร์)

  const ACCOUNT_BADGE = { pending: 'draft', ok: 'approved', reset_requested: 'pending', inactive: 'cancelled' };
  const ACCOUNT_STATES = [['pending', 'รอตั้งรหัสผ่าน'], ['ok', 'ใช้งานได้'], ['reset_requested', 'ขอรีเซ็ตรหัสผ่าน'], ['inactive', 'ปิดการใช้งาน']];
  const roleKeys = () => Object.keys(DEMO_ROLE_PERMS);

  function viewAdminDemo(params) {
    const tab = params && params.get('tab') === 'roles' ? 'roles' : 'users';
    const store = AUTH_REMOTE ? 'บัญชีและสิทธิ์เก็บบนเซิร์ฟเวอร์' : 'โหมดทดลองเก็บในเบราว์เซอร์นี้เท่านั้น';
    return '<div class="page-head"><div><h1>' + (tab === 'roles' ? 'บทบาทและสิทธิ์' : 'ผู้ใช้') + '</h1><div class="page-sub">' +
      (tab === 'roles' ? 'กำหนดว่าแต่ละบทบาททำอะไรได้บ้าง · สร้างบทบาทเพิ่มได้ — ' : 'เพิ่ม แก้ไข เปิด/ปิดใช้งานผู้ใช้ และรีเซ็ตรหัสผ่าน — ') + store + '</div></div></div>' +
      takeFlash() + '<div id="formError"></div><div id="adminBox">' + (tab === 'roles' ? viewAdminRoles() : viewAdminUsers()) + '</div>';
  }


  // ---------------------------------------------------------------- ช่องค้นหาในตาราง (ใช้ร่วมกันทุกหน้า)

  /** ข้อความที่ใช้ค้นของแถว: ข้อความในแถว + ค่าในช่องกรอก + ตัวเลือกที่เลือกในช่องเลือก (ตารางข้อมูลหลักเป็นช่องกรอก) */
  function rowSearchText(tr) {
    let t = tr.textContent;
    tr.querySelectorAll('input:not([type=hidden]):not([type=file]):not([type=checkbox]):not([type=radio]), textarea').forEach((i) => { t += ' ' + i.value; });
    tr.querySelectorAll('select').forEach((sel) => { const o = sel.options[sel.selectedIndex]; if (o && o.value) t += ' ' + o.text; });
    return t.toLowerCase().replace(/\s+/g, ' ');
  }
  /**
   * ใส่ช่องค้นหา (กรองแถวฝั่งเบราว์เซอร์) ให้ตารางข้อมูลเยอะ
   *  - table[data-searchable="always"] = ใส่เสมอ (เช่นตารางข้อมูลหลัก) · data-search-placeholder = ข้อความในช่อง
   *  - ตารางรายการทั่วไป (.table-wrap) ที่มี ≥ SEARCH_MIN_ROWS แถวได้ช่องค้นหาอัตโนมัติ — ยกเว้นหน้าที่มีตัวกรองของตัวเองอยู่แล้ว · ตารางในฟอร์ม/เอกสารพิมพ์/ตารางแบบ "หัวข้อ-ค่า" · หน้าแดชบอร์ด
   *  - table[data-search-groups]: แถว .co-row เป็นหัวกลุ่ม (บริษัท) แถวถัดไปจนถึงหัวกลุ่มใหม่เป็นแถวย่อย (หน่วยงาน) — กลุ่มแสดงเมื่อหัวกลุ่มหรือแถวย่อยตรงคำค้น
   *  - แถวที่เพิ่งเพิ่มและยังไม่ได้บันทึก (data-orig="") แสดงเสมอ
   */
  const SEARCH_MIN_ROWS = 12;
  function enhanceSearchableTables(root, route) {
    const hasOwnFilter = !!root.querySelector('.admin-filters, .rr-filter-row');
    const cands = Array.from(root.querySelectorAll('table')).filter((t) => {
      if (t.dataset.searchable === 'always') return true;
      if (hasOwnFilter || route === 'dashboard') return false;
      if (!t.closest('.table-wrap') || t.closest('form, .doc, .viewer, .memo-doc') || t.matches('.perm-matrix, .edit-table')) return false;
      if (!t.tBodies[0] || t.tBodies[0].querySelector('tr:first-child > th')) return false;
      return t.tBodies[0].rows.length >= SEARCH_MIN_ROWS;
    });
    cands.forEach((table) => {
      const body = table.tBodies[0];
      const grouped = table.hasAttribute('data-search-groups');
      const bar = document.createElement('div');
      bar.className = 'admin-filters table-search';
      bar.innerHTML = '<label class="input-wrap search">' + ICON_SEARCH + '<input type="search" placeholder="' + esc(table.dataset.searchPlaceholder || 'ค้นหาในตารางนี้') + '" aria-label="ค้นหาในตาราง"></label>' +
        '<span class="muted search-count" aria-live="polite"></span>';
      (table.closest('.table-wrap') || table).insertAdjacentElement('beforebegin', bar);
      const input = bar.querySelector('input'), count = bar.querySelector('.search-count');
      const colspan = (table.tHead && table.tHead.rows[0] ? table.tHead.rows[0].cells.length : 1);
      const empty = document.createElement('tr');
      empty.className = 'search-empty'; empty.hidden = true;
      empty.innerHTML = '<td colspan="' + colspan + '" class="empty">ไม่พบรายการที่ค้นหา</td>';
      const skip = (tr) => tr.matches('.search-empty, .dept-add-row, .dept-unassigned-head');
      const isNew = (tr) => tr.dataset.orig === '';
      const apply = () => {
        const q = input.value.trim().toLowerCase();
        const rows = Array.from(body.rows).filter((tr) => !tr.matches('.search-empty'));
        const data = rows.filter((tr) => !skip(tr));
        let shown = 0;
        if (grouped) {
          let group = [];
          const flush = () => {
            if (!group.length) return;
            const head = group[0], kids = group.slice(1);
            const headHit = !q || rowSearchText(head).includes(q);
            const kidHit = new Map(kids.filter((k) => !skip(k)).map((k) => [k, !q || isNew(k) || rowSearchText(k).includes(q)]));
            const any = headHit || isNew(head) || Array.from(kidHit.values()).some(Boolean);
            head.hidden = !any;
            kids.forEach((k) => { k.hidden = !any || (skip(k) ? false : !(headHit || kidHit.get(k))); });
            group = [];
          };
          rows.forEach((tr) => { if (tr.matches('.co-row, .dept-unassigned-head')) { flush(); } group.push(tr); });
          flush();
        } else {
          data.forEach((tr) => { tr.hidden = !!q && !isNew(tr) && !rowSearchText(tr).includes(q); });
        }
        shown = data.filter((tr) => !tr.hidden).length;
        empty.hidden = !(q && shown === 0);
        count.textContent = q ? 'แสดง ' + shown + ' จาก ' + data.length + ' รายการ' : data.length + ' รายการ';
      };
      body.appendChild(empty);
      input.addEventListener('input', apply);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); }); // ช่องค้นหาอยู่ในฟอร์มข้อมูลหลัก — Enter ต้องไม่ส่งฟอร์ม
      // เพิ่ม/ลบแถวหลังค้นหาอยู่ → กรองใหม่ (แถวใหม่ที่ยังไม่บันทึกแสดงเสมอ)
      new MutationObserver((muts) => { if (muts.some((m) => m.type === 'childList')) apply(); }).observe(body, { childList: true });
      apply();
    });
  }

  /** ข้อมูลที่ฟอร์มผู้ใช้ต้องกรอก ตามสิทธิ์ของบทบาทที่ติ๊ก: ฝั่ง Business (สังกัดบริษัท+หน่วยงาน) · ธุรการ (หลายหน่วยงาน) · ผู้ทำงาน (บริษัทที่รับผิดชอบ) · Admin (ไม่ต้อง) */
  function userNeeds(roles) {
    const perms = uniq([].concat(roles).flatMap((k) => DEMO_ROLE_PERMS[k] || []));
    const all = perms.includes('scope.all_companies'); // ดูทุกบริษัท = ไม่ต้องกำหนดบริษัทที่มีสิทธิ์
    const proxy = perms.includes('business.proxy');
    const business = !proxy && (perms.includes('request.create') || perms.includes('budget.create'));
    const work = !all && roleSeesWork(roles);
    return { affil: business, deptMulti: proxy || business, companies: work || business, proxy, all };
  }
  /** สังกัดที่บทบาทของผู้ใช้ใช้จริง (ตรงกับช่องที่ฟอร์มผู้ใช้แสดง) — ค่าที่บทบาทไม่ใช้ถูกตัดออก */
  function userScopeClean(u) {
    const roles = rolesOf(u), need = userNeeds(roles);
    return {
      company: u.company || '', // ทุกบทบาทมีบริษัทสังกัดได้
      departments: need.deptMulti ? deptsOf(u) : [],
      companies: need.companies ? (Array.isArray(u.companies) ? u.companies : []) : [],
    };
  }
  /** ข้อมูลที่ค้างอยู่แต่บทบาทปัจจุบันไม่ใช้ และฟอร์มไม่มีช่องให้แก้ (เช่น หน่วยงานของผู้ที่เปลี่ยนจาก Business เป็นผู้คุมงบ) — บริษัทสังกัดใส่ได้ทุกบทบาท จึงไม่นับ */
  function userStaleScope(u) {
    const c = userScopeClean(u), out = [];
    const extraD = deptsOf(u).filter((d) => !c.departments.includes(d));
    if (extraD.length) out.push('หน่วยงาน ' + extraD.join(', '));
    const extraC = (Array.isArray(u.companies) ? u.companies : []).filter((x) => !c.companies.includes(x));
    if (extraC.length) out.push('บริษัทที่รับผิดชอบ ' + extraC.join(', '));
    return out;
  }
  /** คอลัมน์ "สังกัด / รับผิดชอบ" ในตารางผู้ใช้ — แสดงเฉพาะข้อมูลที่บทบาทใช้ · ข้อมูลค้างที่บทบาทไม่ใช้ขึ้นป้ายเตือน */
  function userScopeCell(u) {
    const roles = rolesOf(u), need = userNeeds(roles), c = userScopeClean(u), parts = [];
    if (need.all) parts.push('<span class="muted">ทุกบริษัท</span>');
    if (c.company) parts.push('<div>สังกัด ' + esc(c.company) + '</div>');
    if (need.deptMulti) {
      const lbl = need.affil ? 'หน่วยงาน ' : 'ช่วยงาน ';
      parts.push(c.departments.length ? '<div>' + lbl + esc(c.departments.join(', ')) + '</div>' : '<div><span class="badge cancelled">' + (need.affil ? 'ยังไม่กำหนดหน่วยงาน' : 'ยังไม่กำหนดหน่วยงานที่ช่วย') + '</span></div>');
    }
    if (need.companies) {
      const lbl = need.affil ? 'บริษัท ' : 'รับผิดชอบ ';
      parts.push(c.companies.length ? '<div class="muted">' + lbl + esc(c.companies.join(', ')) + '</div>' : '<div><span class="badge cancelled">' + (need.affil ? 'ยังไม่กำหนดบริษัท' : 'ยังไม่กำหนดบริษัทที่รับผิดชอบ') + '</span></div>');
    }
    const stale = userStaleScope(u);
    if (stale.length) parts.push('<div><span class="badge pending" title="' + esc('บทบาทนี้ไม่ใช้: ' + stale.join(' · ')) + '">มีข้อมูลเก่าที่บทบาทไม่ใช้</span></div>');
    return parts.join('') || '–';
  }

  function viewAdminUsers() {
    const reset = adminResetCount();
    const roleSel = (id) => '<div class="select-wrap"><select ' + id + '>' + roleKeys().map((k) => opt(k, ROLE_LABEL[k] || k, '')).join('') + '</select></div>';
    const fld = (label, inner) => '<label class="field"><span>' + label + '</span>' + inner + '</label>';
    const ROLE_DESC = { admin: 'จัดการระบบและผู้ใช้งาน', business: 'ขอเบิกงบตามหน่วยงาน', controller: 'ตรวจสอบและควบคุมงบ', purchasing: 'ดำเนินการจัดซื้อ', accountant: 'ตรวจสอบรายการทางบัญชี', assistant: 'ช่วยกรอกและจัดการข้อมูลแทน Business' };
    const roleDesc = (k) => ROLE_DESC[k] || ((DEMO_ROLE_PERMS[k] || []).length + ' สิทธิ์');
    const sec = (no, title, sub, inner, id) => '<section class="card form-section" ' + (id ? 'id="' + id + '" ' : '') + '><div class="section-head"><div><h2 class="section-title"><span class="step">' + no + '</span>' + title + '</h2><div class="section-sub" ' + (id ? 'data-sub' : '') + '>' + sub + '</div></div></div>' + inner + '</section>';
    const form = '<div class="viewer" id="userFormCard" role="dialog" aria-modal="true" aria-labelledby="userFormTitle" hidden><div class="viewer-panel is-form user-form-panel">' +
      '<div class="viewer-head"><div><div class="user-form-title"><strong class="viewer-name" id="userFormTitle">เพิ่มผู้ใช้</strong><span class="badge" id="userFormBadge" hidden></span></div>' +
      '<div class="section-sub">จัดการข้อมูล บทบาท และหน่วยงานที่ผู้ใช้สามารถเข้าถึงได้</div></div>' +
      '<div class="viewer-actions"><button type="button" class="btn small" data-user-close aria-label="ปิด">ปิด ' + ICO.close + '</button></div></div>' +
      '<form id="userForm" class="viewer-body-form" novalidate><div class="viewer-form"><div id="userFormError"></div>' +
      sec('01', 'ข้อมูลผู้ใช้', 'ข้อมูลพื้นฐานสำหรับการเข้าสู่ระบบและการติดต่อ',
        '<div class="form-grid">' +
        fld('อีเมล', '<input name="email" type="email" required autocomplete="off" placeholder="name@company.com">') +
        fld('ชื่อ-นามสกุล', '<input name="name" required placeholder="ชื่อ-นามสกุล">') +
        fld('ตำแหน่ง', '<input name="title" placeholder="ตำแหน่งงาน">') +
        fld('บริษัทสังกัด <span class="req-mark" id="companyReq" hidden>*</span>', '<div class="select-wrap"><select name="company"><option value="">— เลือกบริษัท —</option>' + db.master.companies.map((c) => opt(c.code, c.code + (c.name ? ' — ' + c.name : ''), '')).join('') + '</select></div>') +
        '</div>') +
      sec('02', 'บทบาทและสิทธิ์ <span class="req-mark">*</span>', 'เลือกได้หลายบทบาท โดยสิทธิ์ของแต่ละบทบาทจะรวมกัน (บทบาทแรกตามลำดับในรายการ = บทบาทหลัก)',
        '<div class="role-pick" id="roleField">' + roleKeys().sort((x, y) => { const o = ['admin', 'business', 'controller', 'purchasing', 'accountant', 'assistant']; const ix = (k) => (o.includes(k) ? o.indexOf(k) : 99); return ix(x) - ix(y); }).map((k) => '<label class="choice-opt"><input type="checkbox" name="roles" value="' + esc(k) + '"><span><strong>' + esc(ROLE_LABEL[k] || k) + '</strong><small>' + esc(roleDesc(k)) + '</small></span></label>').join('') + '</div>') +
      sec('03', 'บริษัทและหน่วยงาน', '', 
        '<div id="coField" style="display:none"><div class="pick-head"><span class="pick-label" id="coLabel">บริษัทที่รับผิดชอบ <span class="req-mark">*</span></span><span class="pick-count" id="coCount"></span></div><div class="actions" id="coChecks">' +
        db.master.companies.map((c) => '<label class="chip"><input type="checkbox" name="companies" value="' + esc(c.code) + '"> ' + esc(c.code) + '</label>').join('') + '</div></div>' +
        '<div id="deptField" style="display:none"><div class="pick-head"><span class="pick-label" id="deptLabelText">หน่วยงาน</span><span class="pick-count" id="deptCount"></span></div>' +
        (db.master.departments.length
          ? '<label class="input-wrap search">' + ICON_SEARCH + '<input id="deptSearch" type="search" placeholder="ค้นหารหัสหรือชื่อหน่วยงาน" aria-label="ค้นหาหน่วยงาน"></label>' +
            '<div class="dept-pick" id="deptChecks"><label class="choice-opt" id="deptAllRow"><input type="checkbox" id="deptAll"><span><strong>ทั้งหมด</strong><small>เลือกทุกหน่วยงาน</small></span></label>' +
            db.master.departments.map((d) => '<label class="choice-opt" data-dept-row data-q="' + esc((d.code + ' ' + (d.name || '')).toLowerCase()) + '"><input type="checkbox" name="departments" value="' + esc(d.code) + '"><span><strong>' + esc(d.code) + '</strong><small>' + esc(d.name && d.name !== d.code ? d.name : '') + '</small></span></label>').join('') +
            '<div class="muted" id="deptNone" hidden>ไม่พบหน่วยงานที่ค้นหา</div></div>'
          : '<div class="muted">ยังไม่มีหน่วยงาน — เพิ่มที่ข้อมูลหลัก → บริษัทและหน่วยงาน</div>') + '</div>' +
        '<div class="muted" id="scopeNone">บทบาทที่เลือกไม่ต้องระบุบริษัทหรือหน่วยงาน</div>', 'scopeSection') +
      '</div>' +
      '<div class="viewer-foot"><div class="muted" id="userFormHint">ผู้ดูแลระบบไม่ตั้งรหัสผ่านให้ — ผู้ใช้เข้าหน้าล็อกอิน → "' + (AUTH_REMOTE ? 'เปิดใช้ครั้งแรก' : 'ตั้งรหัสผ่าน') + '" แล้วกรอกอีเมลเพื่อตั้งรหัสผ่านของตัวเอง</div>' +
      '<div class="actions"><button class="btn" type="button" data-user-cancel>ยกเลิก</button><button class="btn primary" type="submit">บันทึก</button></div></div></form></div></div>';
    const rows = USERS.map((u) => {
      const st = accountState(u);
      const self = u.id === me().id;
      return '<tr data-uid="' + esc(u.id) + '" data-search="' + esc([u.email, u.name, u.title, deptsOf(u).join(' '), u.company, (u.companies || []).join(' ')].join(' ').toLowerCase()) + '" data-role="' + esc(rolesOf(u).join(' ')) + '" data-state="' + st.key + '">' +
        '<td class="nowrap">' + esc(u.name) + (self ? ' <span class="muted">(คุณ)</span>' : '') + '</td><td class="nowrap">' + esc(u.email) + '</td><td>' + esc(u.title || '–') + '</td>' +
        '<td>' + userScopeCell(u) + '</td>' +
        '<td>' + esc(roleLabel(u)) + '</td><td><span class="badge ' + ACCOUNT_BADGE[st.key] + '">' + esc(st.label) + '</span></td>' +
        '<td class="nowrap">' + (u.lastLoginAt ? fmtDate(u.lastLoginAt) : '–') + '</td>' +
        '<td class="row-actions"><button type="button" class="btn small icon-btn" data-row-menu aria-haspopup="menu" aria-expanded="false" aria-label="จัดการผู้ใช้ ' + esc(u.name) + '" title="จัดการ">' + ICON_DOTS + '</button></td></tr>';
    }).join('');
    const staleN = USERS.filter((u) => userStaleScope(u).length).length;
    return (staleN ? '<div class="alert warn" id="staleScopeAlert">มี ' + staleN + ' บัญชีที่มีข้อมูลหน่วยงาน / บริษัทที่รับผิดชอบค้างจากบทบาทเดิม แต่บทบาทปัจจุบันไม่ใช้ (ป้าย "มีข้อมูลเก่าที่บทบาทไม่ใช้") — ข้อมูลนี้ไม่มีผลต่อสิทธิ์ แต่ทำให้สับสน <button type="button" class="btn small" data-stale-clean>ล้างข้อมูลที่ไม่ใช้ทั้งหมด</button></div>' : '') +
      (reset ? '<div class="alert warn" id="resetAlert">มี ' + reset + ' บัญชีขอรีเซ็ตรหัสผ่าน — กด "รีเซ็ตรหัสผ่าน" ที่แถวนั้นเพื่อให้ผู้ใช้ตั้งรหัสใหม่เอง <button type="button" class="btn small" data-filter-reset>ดูเฉพาะที่ขอรีเซ็ต</button></div>' : '') +
      '<div class="page-head"><div class="rr-panel-title">ผู้ใช้ <span class="rr-count" id="userCount">' + USERS.length + '</span></div><div class="head-actions"><button type="button" class="btn primary" data-user-add>+ เพิ่มผู้ใช้</button></div></div>' + form +
      '<div class="admin-filters"><label class="input-wrap search">' + ICON_SEARCH + '<input id="userQ" type="search" placeholder="ค้นหาชื่อ อีเมล ตำแหน่ง หน่วยงาน" aria-label="ค้นหาผู้ใช้"></label>' +
      '<div class="select-wrap"><select id="userRoleF" aria-label="กรองบทบาท">' + opt('', 'บทบาท: ทั้งหมด', '') + roleKeys().map((k) => opt(k, ROLE_LABEL[k] || k, '')).join('') + '</select></div>' +
      '<div class="select-wrap"><select id="userStateF" aria-label="กรองสถานะ">' + opt('', 'สถานะ: ทั้งหมด', '') + ACCOUNT_STATES.map(([k, t]) => opt(k, t, '')).join('') + '</select></div></div>' +
      '<div class="user-dropdown row-menu" id="rowMenu" role="menu" hidden></div>' +
      '<div class="table-wrap"><table id="userTable"><thead><tr><th>ชื่อ</th><th>อีเมล</th><th>ตำแหน่ง</th><th>สังกัด / รับผิดชอบ</th><th>บทบาท</th><th>สถานะ</th><th>เข้าใช้ล่าสุด</th><th></th></tr></thead><tbody>' + rows +
      '<tr id="userEmpty" hidden><td colspan="8" class="empty">ไม่พบผู้ใช้</td></tr></tbody></table></div>';
  }

  // เลือกบทบาททางซ้าย → ติ๊กสิทธิ์ของบทบาทนั้นทางขวา (ไม่มีตารางทุกบทบาทพร้อมกัน) — บทบาทที่เลือกจำไว้ระหว่างเปลี่ยนหน้า
  let adminRoleSel = '';
  const roleUserCount = (k) => USERS.filter((u) => rolesOf(u).includes(k)).length;
  const roleUnknownPerm = (pm) => AUTH_REMOTE && remotePermCatalog && !remotePermCatalog.includes(pm.key);
  function viewAdminRoles() {
    const keys = roleKeys();
    if (!keys.includes(adminRoleSel)) adminRoleSel = keys[0] || '';
    const stale = PERMISSIONS.filter(roleUnknownPerm);
    const fld = (label, inner) => '<label class="field"><span>' + label + '</span>' + inner + '</label>';
    const list = keys.map((k) => '<button type="button" class="role-item' + (k === adminRoleSel ? ' active' : '') + '" data-role-pick="' + esc(k) + '"' + (k === adminRoleSel ? ' aria-current="true"' : '') + '><strong>' + esc(ROLE_LABEL[k] || k) + '</strong><span>' + roleUserCount(k) + ' คน</span></button>').join('');
    const modal = '<div class="viewer" id="roleFormCard" role="dialog" aria-modal="true" aria-labelledby="roleFormTitle" hidden><div class="viewer-panel is-form">' +
      '<div class="viewer-head"><strong class="viewer-name" id="roleFormTitle">สร้างบทบาท</strong><div class="viewer-actions"><button type="button" class="btn small" data-role-close aria-label="ปิด">ปิด ' + ICO.close + '</button></div></div>' +
      '<div class="viewer-form"><div id="roleFormError"></div><form id="roleForm" novalidate><div class="form-grid">' +
      '<label class="field full req"><span>ชื่อบทบาท</span><input name="name" required maxlength="60" placeholder="เช่น ผู้ตรวจสอบภายใน"></label>' +
      '<label class="field full" id="roleCopyField"><span>คัดลอกสิทธิ์จาก (ไม่บังคับ)</span><div class="select-wrap"><select name="copy"><option value="">— เริ่มจากไม่มีสิทธิ์ —</option>' + keys.map((k) => opt(k, ROLE_LABEL[k] || k, '')).join('') + '</select></div></label>' +
      '</div><div class="actions"><button class="btn primary" type="submit" id="roleFormSave">สร้าง</button><button class="btn" type="button" data-role-cancel>ยกเลิก</button></div></form></div></div></div>';
    return (stale.length ? '<div class="alert warn">ฐานข้อมูล Supabase ยังเป็นเวอร์ชันเก่า ไม่รู้จักสิทธิ์: ' + stale.map((x) => esc(x.label)).join(' · ') + ' — บันทึกแล้วสิทธิ์เหล่านี้จะหาย ให้ผู้ดูแลรัน <code>supabase/schema_v2.sql</code> ใหม่ใน SQL Editor ก่อน (ดู SETUP-v2.md ขั้นตอน 2)</div>' : '') + modal +
      '<div class="muted section-hint">เลือกบทบาททางซ้าย แล้วติ๊กสิทธิ์ทางขวา — 1 คนมีได้หลายบทบาท (สิทธิ์รวมกัน) · มีผลกับผู้ใช้ทุกคนในบทบาทนั้นทันทีหลังกดบันทึก (ผู้ใช้ที่ล็อกอินอยู่ต้องรีเซ็ตหน้า)</div>' +
      '<div class="role-split"><section class="card role-list-card"><div class="section-head"><h2 class="section-title">บทบาท <span class="rr-count">' + keys.length + '</span></h2>' +
      '<button type="button" class="btn small primary" data-role-new>+ สร้าง</button></div><div class="role-list" id="roleList">' + (list || '<div class="empty">ยังไม่มีบทบาท</div>') + '</div>' +
      (AUTH_REMOTE ? '' : '<div class="actions"><button class="btn small" type="button" data-roles-reset>คืนค่าเริ่มต้น</button></div>') + '</section>' +
      '<section class="card role-panel" id="rolePanel"></section></div>';
  }
  /** วาดแผงสิทธิ์ของบทบาทที่เลือก (draft = สิทธิ์ที่ติ๊กอยู่ ยังไม่บันทึก) */
  function roleCountText(k) { return 'ผู้ใช้ ' + roleUserCount(k) + ' คน'; }
  function renderRolePanel(draft) {
    const panel = document.getElementById('rolePanel');
    const k = adminRoleSel;
    if (!panel) return;
    if (!k) { panel.innerHTML = '<div class="empty">ยังไม่มีบทบาท — กด "+ สร้าง"</div>'; return; }
    let group = '';
    const body = PERMISSIONS.map((pm) => {
      const g = pm.group !== group ? '<tr class="perm-group"><td colspan="2">' + esc(pm.group) + '</td></tr>' : '';
      group = pm.group;
      const locked = k === 'admin' && pm.key === 'user.manage';
      const off = roleUnknownPerm(pm);
      return g + '<tr><td><strong>' + esc(pm.label) + '</strong>' + (pm.hint ? '<div class="muted">' + esc(pm.hint) + '</div>' : '') + '</td><td class="center"><input type="checkbox" data-perm="' + pm.key + '"' +
        (draft.has(pm.key) || locked ? ' checked' : '') + (locked ? ' disabled title="Admin ต้องมีสิทธิ์นี้เสมอ"' : off ? ' disabled title="ฐานข้อมูลยังไม่รู้จักสิทธิ์นี้ — รัน schema_v2.sql ใหม่"' : '') + ' aria-label="' + esc((ROLE_LABEL[k] || k) + ' — ' + pm.label) + '"></td></tr>';
    }).join('');
    panel.innerHTML = '<div class="section-head"><div><h2 class="section-title">' + esc(ROLE_LABEL[k] || k) + '</h2><div class="muted section-hint">' + roleCountText(k) + ' · รหัส ' + esc(k) + (isSystemRole(k) ? ' · บทบาทตั้งต้น' : '') + '</div></div>' +
      '<div class="head-actions"><button type="button" class="btn small" data-role-rename>แก้ชื่อ</button>' + (isSystemRole(k) ? '' : '<button type="button" class="btn small bad" data-role-delete>ลบบทบาท</button>') + '</div></div>' +
      '<div class="table-wrap"><table class="perm-matrix"><thead><tr><th>สิทธิ์</th><th class="perm-col">ให้บทบาทนี้</th></tr></thead><tbody>' + body + '</tbody></table></div>' +
      '<div class="actions role-foot"><span class="badge pending" id="roleDirty" hidden>ยังไม่ได้บันทึก</span><button type="button" class="btn" id="roleCancel" disabled>ยกเลิก</button><button type="button" class="btn primary" id="roleSave" disabled>บันทึก</button></div>';
  }

  function bindAdminDemo(box) {
    const app = document.getElementById('app');
    const err = (m) => { document.getElementById('formError').innerHTML = '<div class="alert error">' + esc(m) + '</div>'; window.scrollTo(0, 0); };
    const back = () => go(location.hash);
    // ----- แท็บบทบาทและสิทธิ์ (เลือกบทบาทซ้าย → ติ๊กสิทธิ์ขวา)
    const roleList = document.getElementById('roleList');
    if (roleList) {
      const savedSet = (k) => new Set(DEMO_ROLE_PERMS[k] || []);
      let draft = savedSet(adminRoleSel);
      const dirty = () => { const sv = savedSet(adminRoleSel); return sv.size !== draft.size || Array.from(draft).some((x) => !sv.has(x)); };
      const sync = () => {
        const d = dirty();
        document.getElementById('roleDirty').hidden = !d;
        document.getElementById('roleSave').disabled = !d;
        document.getElementById('roleCancel').disabled = !d;
      };
      const paint = () => { renderRolePanel(draft); sync(); };
      paint();
      const permsOfDraft = () => PERMISSIONS.map((p) => p.key).filter((x) => draft.has(x));
      roleList.addEventListener('click', (e) => {
        const b = e.target.closest('[data-role-pick]');
        if (!b || b.dataset.rolePick === adminRoleSel) return;
        if (dirty() && !confirm('สิทธิ์ของบทบาทนี้ยังไม่ได้บันทึก — ทิ้งการแก้ไขแล้วเปลี่ยนบทบาท?')) return;
        adminRoleSel = b.dataset.rolePick;
        roleList.querySelectorAll('[data-role-pick]').forEach((x) => { const on = x.dataset.rolePick === adminRoleSel; x.classList.toggle('active', on); if (on) x.setAttribute('aria-current', 'true'); else x.removeAttribute('aria-current'); });
        draft = savedSet(adminRoleSel);
        paint();
      });
      const panel = document.getElementById('rolePanel');
      panel.addEventListener('change', (e) => {
        const k = e.target.dataset && e.target.dataset.perm;
        if (!k) return;
        if (e.target.checked) draft.add(k); else draft.delete(k);
        sync();
      });
      panel.addEventListener('click', async (e) => {
        const btn = e.target.closest('button');
        if (!btn || btn.disabled) return;
        if (btn.id === 'roleCancel') { draft = savedSet(adminRoleSel); paint(); }
        else if (btn.id === 'roleSave') {
          btn.disabled = true;
          try {
            await rolesSavePerms({ [adminRoleSel]: permsOfDraft() });
            setFlash('success', 'บันทึกสิทธิ์ของ "' + (ROLE_LABEL[adminRoleSel] || adminRoleSel) + '" แล้ว');
          } catch (ex) { btn.disabled = false; err(ex.message); return; }
          back();
        } else if (btn.matches('[data-role-rename]')) openRoleForm('rename');
        else if (btn.matches('[data-role-delete]')) {
          const n = roleUserCount(adminRoleSel);
          if (n) { err('ลบบทบาทนี้ไม่ได้ — ยังมีผู้ใช้ ' + n + ' คนใช้อยู่ ย้ายผู้ใช้ไปบทบาทอื่นก่อน'); return; }
          if (!confirm('ลบบทบาท "' + (ROLE_LABEL[adminRoleSel] || adminRoleSel) + '" ?')) return;
          try { await rolesRemove(adminRoleSel); setFlash('success', 'ลบบทบาทแล้ว'); } catch (ex) { err(ex.message); return; }
          adminRoleSel = '';
          back();
        }
      });
      const rr = app.querySelector('[data-roles-reset]');
      if (rr) rr.addEventListener('click', async () => {
        if (!confirm('คืนสิทธิ์และชื่อของบทบาทตั้งต้นเป็นค่าเริ่มต้น? (บทบาทที่สร้างเพิ่มไม่ถูกแตะ)')) return;
        try { await rolesReset(); setFlash('success', 'คืนค่าเริ่มต้นแล้ว'); } catch (ex) { err(ex.message); return; }
        back();
      });
      // ----- Modal สร้าง / แก้ชื่อบทบาท
      const card = document.getElementById('roleFormCard'), form = document.getElementById('roleForm');
      let mode = 'new';
      const errModal = (m) => { document.getElementById('roleFormError').innerHTML = '<div class="alert error" role="alert">' + esc(m) + '</div>'; };
      const onEsc = (e) => { if (e.key === 'Escape') closeRoleForm(); };
      function closeRoleForm() { card.hidden = true; document.getElementById('roleFormError').innerHTML = ''; document.removeEventListener('keydown', onEsc); }
      function openRoleForm(m) {
        mode = m;
        form.reset();
        document.getElementById('roleFormError').innerHTML = '';
        document.getElementById('roleFormTitle').textContent = m === 'new' ? 'สร้างบทบาท' : 'แก้ชื่อบทบาท';
        document.getElementById('roleFormSave').textContent = m === 'new' ? 'สร้าง' : 'บันทึก';
        document.getElementById('roleCopyField').hidden = m !== 'new';
        if (m === 'rename') form.elements.name.value = ROLE_LABEL[adminRoleSel] || adminRoleSel;
        card.hidden = false;
        document.addEventListener('keydown', onEsc);
        form.elements.name.focus();
      }
      app.querySelector('[data-role-new]').addEventListener('click', () => {
        if (dirty() && !confirm('สิทธิ์ของบทบาทนี้ยังไม่ได้บันทึก — ทิ้งการแก้ไขแล้วสร้างบทบาทใหม่?')) return;
        openRoleForm('new');
      });
      card.addEventListener('click', (e) => { if (e.target === card || e.target.closest('[data-role-close], [data-role-cancel]')) closeRoleForm(); });
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = form.elements.name.value.trim();
        const copy = form.elements.copy.value;
        const submitBtn = document.getElementById('roleFormSave');
        submitBtn.disabled = true;
        try {
          if (mode === 'new') {
            const key = await rolesCreate(name);
            if (copy) await rolesSavePerms({ [key]: (DEMO_ROLE_PERMS[copy] || []).filter((x) => x !== 'user.manage') });
            adminRoleSel = key;
            setFlash('success', 'สร้างบทบาท ' + name + ' แล้ว' + (copy ? ' (คัดลอกสิทธิ์แล้ว)' : ' — ติ๊กสิทธิ์ทางขวา'));
          } else {
            // แก้ชื่อ: คงสิทธิ์ที่บันทึกไว้ (สิทธิ์ที่ติ๊กค้างอยู่ยังไม่ถูกบันทึก)
            await rolesSavePerms({ [adminRoleSel]: DEMO_ROLE_PERMS[adminRoleSel] || [] }, { [adminRoleSel]: name });
            setFlash('success', 'แก้ชื่อบทบาทเป็น ' + name + ' แล้ว');
          }
        } catch (ex) { submitBtn.disabled = false; errModal(ex.message); return; }
        closeRoleForm();
        back();
      });
      return;
    }
    // ----- แท็บผู้ใช้
    const table = document.getElementById('userTable');
    if (!table) return;
    const q = document.getElementById('userQ'), fr = document.getElementById('userRoleF'), fs = document.getElementById('userStateF');
    const filter = () => {
      let n = 0;
      table.querySelectorAll('tbody tr[data-uid]').forEach((tr) => {
        const ok = (!q.value.trim() || tr.dataset.search.includes(q.value.trim().toLowerCase())) && (!fr.value || (' ' + tr.dataset.role + ' ').includes(' ' + fr.value + ' ')) && (!fs.value || tr.dataset.state === fs.value);
        tr.hidden = !ok;
        if (ok) n += 1;
      });
      document.getElementById('userEmpty').hidden = n > 0;
      document.getElementById('userCount').textContent = n;
    };
    [q, fr, fs].forEach((el) => el.addEventListener('input', filter));
    const sc = app.querySelector('[data-stale-clean]');
    if (sc) sc.addEventListener('click', async () => {
      const list = USERS.filter((u) => userStaleScope(u).length);
      if (!confirm('ล้างข้อมูลหน่วยงาน / บริษัทที่รับผิดชอบที่บทบาทไม่ใช้ของ ' + list.length + ' บัญชี ?\n(ข้อมูลที่บทบาทใช้อยู่ไม่ถูกแตะ)')) return;
      sc.disabled = true;
      let n = 0;
      try {
        for (const u of list) { const c = userScopeClean(u); await accountUpdate(u.id, { roles: rolesOf(u), company: c.company, departments: c.departments, companies: c.companies }); n += 1; }
        setFlash('success', 'ล้างข้อมูลที่บทบาทไม่ใช้แล้ว ' + n + ' บัญชี');
      } catch (ex) { setFlash('error', 'ล้างได้ ' + n + ' บัญชี แล้วติดปัญหา: ' + ex.message); }
      back();
    });
    const fa = app.querySelector('[data-filter-reset]');
    if (fa) fa.addEventListener('click', () => { fs.value = 'reset_requested'; filter(); });
    const card = document.getElementById('userFormCard'), form = document.getElementById('userForm');
    let editId = '';
    const errModal = (m) => { document.getElementById('userFormError').innerHTML = '<div class="alert error" role="alert">' + esc(m) + '</div>'; card.querySelector('.viewer-form').scrollTop = 0; };
    const closeForm = () => { card.hidden = true; document.getElementById('userFormError').innerHTML = ''; document.removeEventListener('keydown', onEsc); };
    const onEsc = (e) => { if (e.key === 'Escape') closeForm(); };
    // ช่องที่ต้องกรอกเปลี่ยนตามบทบาทที่ติ๊ก: Business = บริษัท+หน่วยงาน (อย่างละ 1) · ธุรการ = หลายหน่วยงาน + บริษัทที่รับผิดชอบ + ช่วยงานให้ Business · ผู้คุมงบ/บัญชี/จัดซื้อ = บริษัทที่รับผิดชอบ
    const checkedRoles = () => Array.from(form.querySelectorAll('[name=roles]:checked')).map((c) => c.value);
    const showIf = (id, on) => { document.getElementById(id).style.display = on ? '' : 'none'; };
    const checkedDepts = () => Array.from(form.querySelectorAll('[name=departments]:checked')).map((c) => c.value);
    const syncProxyField = () => {
      const need = userNeeds(checkedRoles());
      const biz = need.affil; // Business: บริษัท + หน่วยงานที่มีสิทธิ์ (เลือกหลายอัน) = ตัวเลือกบริษัท / หน่วยงานของงบที่ขอ · ธุรการ: หน่วยงานที่ช่วยงาน · ผู้คุมงบ ฯลฯ: บริษัทที่รับผิดชอบ
      const showDept = need.deptMulti;
      showIf('coField', need.companies);
      showIf('deptField', showDept);
      showIf('scopeNone', !showDept && !need.companies);
      document.getElementById('companyReq').hidden = true; // บริษัทสังกัด = ข้อมูลผู้ใช้ ไม่บังคับ
      document.getElementById('deptLabelText').innerHTML = biz
        ? 'หน่วยงานที่มีสิทธิ์ <span class="req-mark">*</span> <span class="muted">(เลือกได้หลายหน่วยงาน — เลือกหน่วยงานของงบที่ขอได้เฉพาะที่เลือกไว้)</span>'
        : 'หน่วยงานที่ช่วยงาน <span class="req-mark">*</span> <span class="muted">(ธุรการ — เห็นและทำแทนเฉพาะงบที่เปิดใช้แล้วของหน่วยงานที่เลือก)</span>';
      document.getElementById('coLabel').innerHTML = biz
        ? 'บริษัทที่มีสิทธิ์ <span class="req-mark">*</span> <span class="muted">(เลือกได้หลายบริษัท — เลือกบริษัทของงบที่ขอได้เฉพาะที่เลือกไว้)</span>'
        : 'บริษัทที่มีสิทธิ์ <span class="req-mark">*</span> <span class="muted">(เห็นและทำงานของบริษัทที่เลือกเท่านั้น)</span>';
      const sub = document.querySelector('#scopeSection [data-sub]');
      sub.textContent = biz ? 'Business ต้องระบุบริษัทและอย่างน้อย 1 หน่วยงาน' : need.deptMulti || need.companies ? 'กำหนดบริษัทหรือหน่วยงานที่บทบาทนี้เข้าถึงได้' : 'ผู้ดูแลระบบเข้าถึงทุกบริษัทอยู่แล้ว';
      syncCounts();
    };
    const syncCounts = () => {
      const d = checkedDepts().length, c = form.querySelectorAll('[name=companies]:checked').length;
      document.getElementById('deptCount').textContent = d ? 'เลือกแล้ว ' + d : '';
      document.getElementById('coCount').textContent = c ? 'เลือกแล้ว ' + c : '';
      const all = document.getElementById('deptAll'); if (all) all.checked = d > 0 && d === form.querySelectorAll('[name=departments]').length;
    };
    // ค้นหาหน่วยงาน (Enter ไม่ส่งฟอร์ม)
    const ds = document.getElementById('deptSearch');
    if (ds) {
      ds.addEventListener('input', () => {
        const t = ds.value.trim().toLowerCase(); let n = 0;
        form.querySelectorAll('[data-dept-row]').forEach((r) => { const ok = !t || r.dataset.q.includes(t); r.hidden = !ok; if (ok) n += 1; });
        document.getElementById('deptNone').hidden = n > 0;
      });
      ds.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
    }
    form.addEventListener('change', (e) => {
      if (!e.target) return;
      if (e.target.name === 'roles') syncProxyField();
      else if (e.target.name === 'departments') {
        syncCounts();
      } else if (e.target.id === 'deptAll') {
        form.querySelectorAll('[data-dept-row]:not([hidden]) [name=departments]').forEach((c) => { c.checked = e.target.checked; });
        syncCounts();
      } else if (e.target.name === 'companies') syncCounts();
    });
    const openForm = (u) => {
      editId = u ? u.id : '';
      form.reset();
      document.getElementById('userFormError').innerHTML = '';
      document.getElementById('userFormTitle').textContent = u ? 'แก้ไขผู้ใช้' : 'เพิ่มผู้ใช้';
      document.getElementById('userFormHint').hidden = !!u;
      ['email', 'name', 'title'].forEach((k) => { form.elements[k].value = u ? u[k] || '' : ''; });
      const cv = u ? u.company || '' : '';
      const csel = form.elements.company;
      if (cv && !Array.from(csel.options).some((o) => o.value === cv)) csel.appendChild(new Option(cv, cv)); // ค่าเดิมที่ไม่อยู่ในข้อมูลหลักแล้ว ไม่ให้หาย
      csel.value = cv;
      const uds = u ? deptsOf(u) : [];
      // หน่วยงานเดิมที่ไม่อยู่ในข้อมูลหลักแล้ว: แสดงให้เห็นและเอาออกได้ (ไม่ให้หายเงียบๆ)
      form.querySelectorAll('[data-dept-extra]').forEach((r) => r.remove());
      uds.filter((c) => !db.master.departments.some((d) => d.code === c)).forEach((c) => {
        const row = document.createElement('label'); row.className = 'choice-opt'; row.dataset.deptRow = ''; row.dataset.deptExtra = ''; row.dataset.q = c.toLowerCase();
        row.innerHTML = '<input type="checkbox" name="departments" value="' + esc(c) + '"><span><strong>' + esc(c) + '</strong><small>ไม่อยู่ในข้อมูลหลักแล้ว</small></span>';
        document.getElementById('deptNone').before(row);
      });
      form.querySelectorAll('[name=departments]').forEach((c) => { c.checked = uds.includes(c.value); });
      if (document.getElementById('deptSearch')) { document.getElementById('deptSearch').value = ''; form.querySelectorAll('[data-dept-row]').forEach((r) => { r.hidden = false; }); document.getElementById('deptNone').hidden = true; }
      const bd = document.getElementById('userFormBadge');
      if (u) { const st = accountState(u); bd.className = 'badge ' + ACCOUNT_BADGE[st.key]; bd.textContent = st.label; bd.hidden = false; } else bd.hidden = true;
      card.querySelector('.viewer-form').scrollTop = 0;
      const rs = u ? rolesOf(u) : ['business'];
      form.querySelectorAll('[name=roles]').forEach((c) => { c.checked = rs.includes(c.value); });
      const cos = u ? (Array.isArray(u.companies) ? u.companies : []) : [];
      form.querySelectorAll('[name=companies]').forEach((c) => { c.checked = cos.includes(c.value); });
      syncProxyField();
      card.hidden = false;
      document.addEventListener('keydown', onEsc);
      form.elements.email.readOnly = !!(AUTH_REMOTE && u); // อีเมลผูกกับบัญชีล็อกอิน แก้ไม่ได้
      (form.elements.email.readOnly ? form.elements.name : form.elements.email).focus();
    };
    app.querySelector('[data-user-add]').addEventListener('click', () => openForm(null));
    card.addEventListener('click', (e) => { if (e.target === card || e.target.closest('[data-user-close], [data-user-cancel]')) closeForm(); });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = form.elements;
      const roles = checkedRoles();
      if (!roles.length) { errModal('เลือกบทบาทอย่างน้อย 1 บทบาท'); return; }
      const need = userNeeds(roles);
      const data = { email: f.email.value, name: f.name.value, title: f.title.value, roles, company: f.company.value, departments: [], companies: [] };
      if (need.deptMulti) {
        data.departments = checkedDepts();
        if (!data.departments.length) { errModal(need.affil ? 'เลือกหน่วยงานที่มีสิทธิ์อย่างน้อย 1 หน่วยงาน — Business เลือกหน่วยงานของงบได้เฉพาะที่เลือกไว้' : 'เลือกหน่วยงานที่ธุรการช่วยงานอย่างน้อย 1 หน่วยงาน'); return; }
      }
      if (need.companies) {
        data.companies = Array.from(form.querySelectorAll('[name=companies]:checked')).map((c) => c.value);
        if (!data.companies.length) { errModal(need.affil ? 'เลือกบริษัทที่มีสิทธิ์อย่างน้อย 1 บริษัท — Business เลือกบริษัทของงบได้เฉพาะที่เลือกไว้' : 'เลือกบริษัทที่รับผิดชอบอย่างน้อย 1 บริษัท — บทบาทนี้เห็นและทำงานของบริษัทที่เลือกเท่านั้น'); return; }
      }
      const submitBtn = form.querySelector('button[type=submit]');
      submitBtn.disabled = true;
      try {
        if (editId) { await accountUpdate(editId, data); setFlash('success', 'แก้ไขข้อมูลผู้ใช้แล้ว'); } else { await accountCreate(data); setFlash('success', 'เพิ่มผู้ใช้แล้ว — แจ้งผู้ใช้ให้เข้าหน้าล็อกอิน → "' + (AUTH_REMOTE ? 'เปิดใช้ครั้งแรก' : 'ตั้งรหัสผ่าน') + '" แล้วกรอกอีเมล ' + normEmail(data.email) + ' เพื่อตั้งรหัสผ่านของตัวเอง'); }
      } catch (ex) { submitBtn.disabled = false; errModal(ex.message); return; }
      closeForm();
      back();
    });
    // เมนูจุดสามจุดท้ายแถว: เมนูลอยอันเดียว วางตามปุ่มที่กด (position: fixed — ไม่ถูกตัดโดยกรอบตาราง)
    const menu = document.getElementById('rowMenu');
    let menuBtn = null;
    const closeMenu = () => { menu.hidden = true; if (menuBtn) menuBtn.setAttribute('aria-expanded', 'false'); menuBtn = null; };
    const openMenu = (btn, u) => {
      const self = u.id === me().id;
      menu.dataset.uid = u.id;
      menu.innerHTML = '<button type="button" role="menuitem" data-user-edit>แก้ไข</button>' +
        '<button type="button" role="menuitem" data-user-reset' + (u.active === false ? ' disabled' : '') + '>รีเซ็ตรหัสผ่าน</button><hr>' +
        '<button type="button" role="menuitem" data-user-toggle' + (u.active === false ? '' : ' class="danger"') + (self ? ' disabled title="ปิดบัญชีของตัวเองไม่ได้"' : '') + '>' + (u.active === false ? 'เปิดใช้งาน' : 'ปิดใช้งาน') + '</button>';
      menu.hidden = false;
      const r = btn.getBoundingClientRect(), w = menu.offsetWidth, h = menu.offsetHeight;
      menu.style.left = Math.max(8, Math.min(r.right - w, innerWidth - w - 8)) + 'px';
      menu.style.top = (r.bottom + h + 8 > innerHeight && r.top - h - 4 > 0 ? r.top - h - 4 : r.bottom + 4) + 'px';
      menuBtn = btn; btn.setAttribute('aria-expanded', 'true');
      (menu.querySelector('button:not([disabled])') || menu).focus();
    };
    document.addEventListener('click', (e) => { if (!menu.hidden && !e.target.closest('#rowMenu, [data-row-menu]')) closeMenu(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { const b = menuBtn; closeMenu(); if (b) b.focus(); } });
    window.addEventListener('scroll', () => { if (!menu.hidden) closeMenu(); }, true);
    window.addEventListener('resize', () => { if (!menu.hidden) closeMenu(); });
    table.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-row-menu]');
      const tr = e.target.closest('tr[data-uid]');
      if (!btn || !tr) return;
      const u = user(tr.dataset.uid);
      if (!u) return;
      if (btn === menuBtn && !menu.hidden) { closeMenu(); return; }
      closeMenu();
      openMenu(btn, u);
    });
    menu.addEventListener('click', async (e) => {
      const btn = e.target.closest('button');
      const u = user(menu.dataset.uid);
      if (!btn || btn.disabled || !u) return;
      closeMenu();
      if (btn.matches('[data-user-edit]')) openForm(u);
      else if (btn.matches('[data-user-reset]')) {
        const first = AUTH_REMOTE ? 'เปิดใช้ครั้งแรก' : 'ตั้งรหัสผ่าน';
        if (!confirm('รีเซ็ตรหัสผ่านของ ' + u.name + ' (' + u.email + ') ?\nรหัสเดิมจะใช้ไม่ได้ทันที — ผู้ใช้ต้องเข้า "' + first + '" เพื่อตั้งรหัสใหม่เอง')) return;
        try { await accountResetPassword(u.id); setFlash('success', 'รีเซ็ตรหัสผ่านของ ' + u.name + ' แล้ว — ให้ผู้ใช้เข้าหน้าล็อกอิน → "' + first + '" เพื่อตั้งรหัสใหม่เอง'); } catch (ex) { err(ex.message); return; }
        back();
      } else if (btn.matches('[data-user-toggle]')) {
        const on = u.active === false;
        if (!on && !confirm('ปิดการใช้งานบัญชีของ ' + u.name + ' ? ผู้ใช้จะล็อกอินไม่ได้และหลุดจากระบบทันที')) return;
        try { await accountSetActive(u.id, on); setFlash('success', (on ? 'เปิดใช้งาน' : 'ปิดการใช้งาน') + 'บัญชีของ ' + u.name + ' แล้ว'); } catch (ex) { err(ex.message); return; }
        back();
      }
    });
  }

  function viewLog(params) {
    if (!can('log.view')) return '<div class="alert error">ไม่มีสิทธิ์ดู Log</div>';
    const q = (params.get('q') || '').toLowerCase();
    const who = params.get('by') || '';
    const list = (db.log || []).slice().reverse().filter((x) => (!who || x.by === who) &&
      (!q || (x.action + ' ' + x.ref + ' ' + x.detail).toLowerCase().includes(q)));
    return '<div class="page-head"><div><h1>Log การทำงาน</h1><div class="page-sub">บันทึกทุกการกระทำในระบบ เพิ่มได้อย่างเดียว แก้หรือลบไม่ได้</div></div></div>' +
      '<form id="logFilter" class="admin-filters"><label class="input-wrap search">' + ICON_SEARCH + '<input name="q" type="search" placeholder="ค้นหาการกระทำ เลขที่ รายละเอียด" value="' + esc(params.get('q') || '') + '"></label>' +
      '<div class="select-wrap"><select name="by">' + opt('', 'ผู้ใช้: ทั้งหมด', who) + USERS.map((x) => opt(x.id, 'ผู้ใช้: ' + x.name, who)).join('') + '</select></div><button class="btn" type="submit">กรอง</button></form>' +
      '<div class="table-wrap"><table><thead><tr><th>เวลา</th><th>ผู้ใช้</th><th>การกระทำ</th><th>เรื่อง</th><th>รายละเอียด</th></tr></thead><tbody>' +
      (list.length ? list.slice(0, 300).map((x) => '<tr><td class="nowrap">' + fmtDate(x.at) + '</td><td class="nowrap">' + esc(userName(x.by)) + '</td><td>' + esc(x.action) + '</td><td class="nowrap">' + esc(x.ref) + '</td><td>' + esc(x.detail) + '</td></tr>').join('')
        : '<tr><td colspan="5" class="muted">ไม่พบรายการ</td></tr>') + '</tbody></table></div>';
  }
  function bindLog() {
    const f = document.getElementById('logFilter');
    if (!f) return;
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      go('#/log?q=' + encodeURIComponent(f.elements.q.value.trim()) + '&by=' + encodeURIComponent(f.elements.by.value));
    });
  }

  // ---------------------------------------------------------------- ช่องที่ต้องกรอก (*) และปิดปุ่มจนกว่าเงื่อนไขครบ

  /** ใส่ * สีแดงให้ช่องที่ต้องกรอก (ตามชื่อช่อง) — ช่องที่มี required อยู่แล้วได้ * จาก CSS อัตโนมัติ */
  function markReq(form, names) {
    names.forEach((n) => form.querySelectorAll('[name="' + n + '"]').forEach((el) => {
      const fld = el.closest('.field');
      if (fld) fld.classList.add('req');
    }));
  }
  /** ใส่ * ที่หัวตาราง / หัวข้อ ตามข้อความ */
  function markReqText(root, selector, re) {
    root.querySelectorAll(selector).forEach((el) => { if (re.test(el.textContent)) el.classList.add('req'); });
  }

  /**
   * ปิดปุ่มจนกว่าจะกรอกครบ และบอกใต้ปุ่มว่ายังขาดอะไร
   * rules = [{ btn: ตัวเลือกปุ่ม, label?: ชื่อสั้นของปุ่ม (เมื่อมีหลายปุ่ม), missing: (form) => ['สิ่งที่ยังขาด', ...] }]
   */
  function guard(form, rules, anchorSel) {
    if (!form) return;
    let hint = form.querySelector('.guard-hint');
    if (!hint) {
      hint = document.createElement('p');
      hint.className = 'guard-hint';
      const anchor = form.querySelector(anchorSel || '.side-actions, .decision-actions, .actions');
      if (anchor) anchor.insertAdjacentElement('afterend', hint); else form.appendChild(hint);
    }
    const run = () => {
      const notes = [];
      const per = new Map(); // ปุ่มหนึ่งอาจถูกหลายกฎตรวจ: ขาดอะไรก็ได้ = กดไม่ได้
      let active = 0;
      rules.forEach((rule) => {
        const btns = Array.from(form.querySelectorAll(rule.btn));
        if (!btns.length) return;
        active += 1;
        const miss = rule.missing(form).filter(Boolean);
        btns.forEach((btn) => per.set(btn, (per.get(btn) || []).concat(miss)));
        if (miss.length) notes.push({ label: rule.label, text: miss.join(' · ') });
      });
      per.forEach((miss, btn) => {
        btn.disabled = miss.length > 0;
        btn.title = miss.length ? 'ยังขาด: ' + miss.join(', ') : '';
      });
      hint.textContent = notes.length ? 'กรอกให้ครบก่อน: ' + notes.map((n) => (active > 1 && n.label ? n.label + ': ' : '') + n.text).join(' | ') : '';
      hint.hidden = !notes.length;
    };
    form.addEventListener('input', run);
    form.addEventListener('change', run);
    form.addEventListener('click', () => setTimeout(run, 0)); // เพิ่ม/ลบแถว
    run();
  }
  const filled = (el) => !!(el && String(el.value || '').trim());
  const fileCount = (form) => form.querySelectorAll('.files li').length;

  function bindGuards() {
    // ---- ฟอร์มตั้งงบ / นำเข้างบ
    const bf = document.getElementById('budgetForm');
    if (bf) {
      markReq(bf, ['company', 'fiscalYear', 'code', 'name', 'department', 'ownerId', 'projAmount']); // กลุ่ม Priority / กลุ่ม Priority การลงทุน / เจ้าของฝ่ายการเงิน ไม่บังคับ — ไม่ใส่ *
      markReqText(bf, '.item-table thead th', /^(รหัสรายการย่อย|ชื่อรายการ|วงเงิน \(รวม VAT\))$/);
      guard(bf, [{ btn: '[data-action="create"]', label: 'สร้างงบ', missing: (f) => budgetFormMissing(f) },
        { btn: '[data-action="draft"]', label: 'บันทึกแบบร่าง', missing: (f) => [!filled(f.elements.code) && 'รหัสโครงการ', !filled(f.elements.name) && 'ชื่อโครงการ'] }], '.form-bar .bar-hint');
    }

    // ---- แนบมติ / เอกสารอนุมัติแล้วส่งตรวจ (งบ และคำขอเพิ่มงบ)
    ['submitBudget', 'submitChange'].forEach((id) => {
      const f = document.getElementById(id);
      if (!f) return;
      markReq(f, ['meetingNo', 'meetingBy']);
      f.querySelectorAll('input[type="file"]').forEach((el) => { const fld = el.closest('.field'); if (fld) fld.classList.add('req'); });
      if (f.dataset.memo !== undefined) { // OPEX ที่ใช้ Memo: ต้องมี Memo + ไฟล์ที่เซ็นแล้ว
        guard(f, [{ btn: 'button[type="submit"]', missing: (form) => [!form.dataset.memo && 'Memo ขออนุมัติงบ', !fileCount(form) && 'ไฟล์ Memo ที่เซ็นแล้ว'] }]);
        return;
      }
      guard(f, [{ btn: 'button[type="submit"]', missing: (form) => [
        !filled(form.elements.meetingNo) && (form.elements.meetingBy ? 'เลขที่เอกสารอนุมัติ' : 'เลขที่มติ'),
        form.elements.meetingBy && !filled(form.elements.meetingBy) && 'ผู้บริหารที่อนุมัติ',
        !fileCount(form) && 'ไฟล์' + (form.elements.meetingBy ? 'เอกสารอนุมัติ' : 'มติ')
      ] }]);
    });

    // ---- ผู้คุมงบ: ส่งกลับต้องมีเหตุผล
    ['verifyBudget', 'verifyChange'].forEach((id) => {
      const f = document.getElementById(id);
      if (!f) return;
      guard(f, [{ btn: '[data-verify="returned"]', label: 'ส่งกลับ', missing: (form) => [!filled(form.elements.comment) && 'หมายเหตุ / เหตุผลที่ส่งกลับ'] }]);
    });

    // ---- ขอเบิกใช้งบ
    const rf = document.getElementById('requestForm');
    if (rf) {
      markReq(rf, ['itemId', 'deliveryDate', 'payDueDate']); // ไม่มีวัตถุประสงค์ แต่ต้องมีวันที่ส่งมอบ / กำหนดจ่าย
      markReqText(rf, '.section-title', /ประเภทการเบิกใช้งบ/);
      markReqText(rf, '.lines-table thead th', /^(รายการต้นทุน \(OPEX\)|Supplier และรายละเอียด|รายการย่อย \(Item No\.\)|หมวดค่าใช้จ่าย|รายละเอียด|ก่อน VAT)/);
      markReq(rf, ['memoTo', 'memoApprovers']);
      guard(rf, [{ btn: 'button[type="submit"]', missing: (f) => {
        const e = f.elements;
        const m = [];
        if (!f.querySelector('[name="useType"]:checked')) m.push('ประเภทการเบิกใช้งบ');

        if (e.purpose && !filled(e.purpose)) m.push('วัตถุประสงค์');
        if (e.payee && e.payee.required && !filled(e.payee)) m.push('ผู้รับเงิน');
        if (requestLimitIssues(f).block.length) m.push('ยอดไม่เกินวงเงิน');
        if (e.deliveryDate && !filled(e.deliveryDate)) m.push('วันที่ส่งมอบ/วางบิล');
        if (e.payDueDate && !filled(e.payDueDate)) m.push('วันที่กำหนดจ่ายเงิน');
        if (!fileCount(f)) m.push('เอกสารประกอบ (แนบไฟล์)');
        const rows = lineTrs(f).map((tr) => ({
          desc: filled(tr.querySelector('[name="lnDesc"]')), amt: Number(tr.querySelector('[name="lnAmount"]').value || 0),
          item: rowItemSel(tr), cat: rowField(tr, 'lnCat'), sup: tr.querySelector('[name="lnSupplier"]'), purp: rowField(tr, 'grpPurpose')
        }));
        const used = rows.filter((r) => r.desc || r.amt);
        if (!used.length) m.push('รายการที่ขอใช้อย่างน้อย 1 บรรทัด');
        if (used.some((r) => !r.desc)) m.push('รายละเอียดทุกบรรทัด');
        if (used.some((r) => !(r.amt > 0))) m.push('จำนวนเงินทุกบรรทัด');
        const rb = budgetById(f.dataset.budget) || {};
        if ((used.length ? used : rows).some((r) => r.item && !r.item.value)) m.push(rb.type === 'CAPEX' ? 'รายการย่อย (Item No.) ทุกบรรทัด' : 'รายการต้นทุนทุกบรรทัด');
        if (used.some((r) => r.cat && !filled(r.cat))) m.push('ชื่อรายการทุกกลุ่ม');
        if (used.some((r) => r.purp && !filled(r.purp))) m.push('วัตถุประสงค์ทุกรายการ');
        if (used.some((r) => r.sup && (!filled(r.sup) || r.sup.value === SUP_NEW)) && (f.querySelector('[name="useType"]:checked') || {}).value !== 'prpo') m.push('Supplier ทุกบรรทัด');
        const wrap = document.getElementById('planWrap');
        const mode = f.querySelector('[name="payMode"]:checked');
        if (wrap && !wrap.hidden && mode && mode.value === 'installments') {
          const pcts = Array.from(f.querySelectorAll('#planRows [name="planPct"]')).map((x) => Number(x.value || 0)).filter((x) => x);
          if (pcts.length < 2 || round2(pcts.reduce((s, x) => s + x, 0)) !== 100) m.push('งวดจ่ายอย่างน้อย 2 งวด รวม 100%');
        }
        return m;
      } }], '.total-card .kv');
    }

    // ---- ผู้คุมงบตรวจคำขอ
    const df = document.getElementById('decisionForm');
    if (df) {
      const r = requestById(df.dataset.id);
      const ov = capexOver(r);
      guard(df, [
        { btn: '[data-decision="approved"]', label: 'อนุมัติ', missing: (form) => [
          ov.project > 0 && 'เกินงบโครงการ ' + money(ov.project) + ' บาท — โยกงบเข้าก่อน',
          ov.project <= 0 && ov.item > 0 && !filled(form.elements.comment) && 'Note เหตุผลที่ให้ผ่าน (ขอเกินงบรายการ)'] },
        { btn: '[data-decision="rejected"]', label: 'ส่งกลับ', missing: (form) => [!filled(form.elements.comment) && 'เหตุผลที่ส่งกลับ'] }
      ]);
    }

    // ---- แนบ Memo ที่เซ็นแล้ว
    const ms = document.getElementById('memoSubmit');
    if (ms) {
      const fi = ms.querySelector('input[type="file"]');
      if (fi && fi.closest('.field')) fi.closest('.field').classList.add('req');
      guard(ms, [{ btn: 'button[type="submit"]', missing: (form) => [
        !fileCount(form) && 'ไฟล์ Memo ที่เซ็นแล้ว'] }]);
    }

    // ---- การตัดงบ
    const af = document.getElementById('advForm');
    if (af) guard(af, [{ btn: 'button[type="submit"]', missing: (f) => [!filled(f.elements.date) && 'วันที่จ่าย', !(Number(f.elements.amount.value) > 0) && 'ยอดเงินทดรอง'] }]);
    const cf = document.getElementById('cutForm');
    if (cf) {
      const r = requestById(cf.dataset.id);
      guard(cf, [{ btn: 'button[type="submit"]', missing: (f) => {
        const e = f.elements;
        const amt = Number(e.amount.value || 0);
        return [e.prNo && !filled(e.prNo) && 'เลขที่ PR', e.poNo && !filled(e.poNo) && 'เลขที่ PO', e.inst && !filled(e.inst) && 'งวดที่', !filled(e.date) && 'วันที่',
          // แก้ PO เดิม: ไม่นับยอดเดิมของรายการที่กำลังแก้
          f.dataset.kind === 'po' && !e.files.files.length && !(((r.cuts || []).find((x) => x.id === f.dataset.edit) || {}).attachments || []).length && 'ไฟล์ PO (แนบไฟล์)',
          !(amt > 0) && 'ยอดเงิน', amt > 0 && round2(cutTotal(r) - ((r.cuts || []).find((x) => x.id === f.dataset.edit) || { amount: 0 }).amount + amt) > r.amount + 0.005 && !filled(e.note) && 'หมายเหตุ (ยอดรวมเกินที่ขอ)'];
      } }]);
    }
    const clrf = document.getElementById('clearForm'); // เคลียร์เงินทดรอง (Business ส่งให้ผู้คุมงบตรวจ): ต้องแนบหลักฐานก่อนส่ง
    if (clrf) {
      const r = requestById(clrf.dataset.id);
      guard(clrf, [{ btn: 'button[type="submit"]', missing: (f) => {
        const e = f.elements;
        const amt = Number(e.amount.value || 0);
        return [!filled(e.date) && 'วันที่เคลียร์', !(amt > 0) && 'ยอดใช้จริงตามใบเสร็จ',
          amt > r.amount + 0.005 && !filled(e.note) && 'หมายเหตุ (ยอดใช้จริงเกินที่ขอ)',
          !e.files.files.length && !((r.clearing || {}).attachments || []).length && 'หลักฐาน ใบเสร็จ / ใบกำกับภาษี (แนบไฟล์)'];
      } }]);
    }
    const clf = document.getElementById('closeForm');
    if (clf) {
      const r = requestById(clf.dataset.id);
      guard(clf, [{ btn: 'button[type="submit"]', missing: (f) => (r.useType === 'prpo' ? poCloseMissing(r) : []).concat([cutTotal(r) > r.amount + 0.005 && !filled(f.elements.note) && 'หมายเหตุ (ยอดจริงเกินที่ขอ)']) }]);
    }

    // ---- คำขอเพิ่มงบ
    const chf = document.getElementById('changeForm');
    if (chf) {
      markReq(chf, ['reason', 'projAdd']);
      guard(chf, [{ btn: 'button[type="submit"]', missing: (f) => {
        const m = [];
        if (!filled(f.elements.reason)) m.push('เหตุผลที่ขอเพิ่มงบ');
        if (f.elements.projAdd) { if (!(Number(f.elements.projAdd.value) > 0)) m.push('วงเงินที่ขอเพิ่ม'); return m; }
        const rows = Array.from(f.querySelectorAll('#chRows tr'));
        const amt = (tr) => Number(tr.querySelector('[name="chAmount"]').value);
        const isNew = (tr) => tr.querySelector('[name="chItem"]').value === 'new';
        if (!rows.some((tr) => amt(tr) > 0)) m.push('จำนวนที่ขอเพิ่มอย่างน้อย 1 รายการ');
        if (rows.some((tr) => isNew(tr) && (amt(tr) > 0 || filled(tr.querySelector('[name="chCode"]')) || filled(tr.querySelector('[name="chName"]'))) && (!(amt(tr) > 0) || !filled(tr.querySelector('[name="chCode"]')) || !filled(tr.querySelector('[name="chName"]'))))) m.push('รหัสและชื่อรายการใหม่');
        return m;
      } }]);
    }

    // ---- โยก / ลดงบ
    const pick = (v) => { const [bid, iid] = String(v || '').split('|'); const b = budgetById(bid); const it = b && itemById(b, iid); return { b, it }; };
    const remainOf = (x) => (x.it ? usage(x.b, x.it.id).remaining : 0);
    const mv = document.getElementById('moveForm');
    if (mv) guard(mv, [{ btn: 'button[type="submit"]', missing: (f) => {
      const e = f.elements;
      const src = pick(e.from.value);
      const amt = Number(e.amount.value || 0);
      return [!e.from.value && 'โยกจาก', !e.to.value && 'ไปยัง', e.from.value && e.from.value === e.to.value && 'ต้นทางและปลายทางต้องต่างกัน',
        !(amt > 0) && 'จำนวนเงิน', amt > 0 && src.it && amt > remainOf(src) + 0.005 && 'ต้นทางคงเหลือไม่พอ (' + money(remainOf(src)) + ')',
        amt > 0 && src.it && round2(itemTotal(src.it) - amt) < allocatedOf(src.b, src.it) - 0.005 && 'โยกออกแล้วต่ำกว่าวงเงินที่จัดสรรให้ Item ย่อย (' + money(allocatedOf(src.b, src.it)) + ')', !filled(e.reason) && 'เหตุผล'];
    } }]);
    const ib = document.getElementById('incBudgetForm'); // เพิ่มงบโดยตรง: ต้องแนบเอกสารประกอบ ≥ 1 ไฟล์
    if (ib) guard(ib, [{ btn: 'button[type="submit"]', missing: (f) => {
      const e = f.elements;
      return [!e.target.value && 'รายการ', !(Number(e.amount.value || 0) > 0) && 'จำนวนที่เพิ่ม', !filled(e.reason) && 'เหตุผล', !fileCount(f) && 'เอกสารประกอบการเพิ่มงบ (แนบไฟล์)'];
    } }]);
    const cb = document.getElementById('cutBudgetForm');
    if (cb) guard(cb, [{ btn: 'button[type="submit"]', missing: (f) => {
      const e = f.elements;
      const t = pick(e.target.value);
      const amt = Number(e.amount.value || 0);
      return [!e.target.value && 'รายการ', !(amt > 0) && 'จำนวนที่ลด', amt > 0 && t.it && amt > remainOf(t) + 0.005 && 'ลดได้ไม่เกินคงเหลือ ' + money(remainOf(t)),
        amt > 0 && t.it && round2(itemTotal(t.it) - amt) < allocatedOf(t.b, t.it) - 0.005 && 'ลดแล้วต่ำกว่าวงเงินที่จัดสรรให้ Item ย่อย (' + money(allocatedOf(t.b, t.it)) + ')', !filled(e.reason) && 'เหตุผล'];
    } }]);
  }

  function notFound() {
    return '<div class="card empty">ไม่พบข้อมูลที่ต้องการ</div>';
  }

  // ---------------------------------------------------------------- router

  // ---- ปุ่มย้อนกลับ: กลับไปหน้าก่อนหน้าที่ผู้ใช้เปิดมาจริง ๆ (ใช้ stack ของตัวเอง แทน history ของเบราว์เซอร์
  //      เพราะหลังส่งฟอร์ม history จะพากลับไปหน้าฟอร์มเดิม) ถ้าไม่มีหน้าก่อนหน้า (เปิดลิงก์ตรง) จะกลับไปหน้า "ต้นทาง" ตามชนิดหน้า
  const NAV_KEY = DB_KEY + '.nav';
  const NAV_MAX = 40;
  let navStack = [];
  try { navStack = JSON.parse(sessionStorage.getItem(NAV_KEY) || '[]'); } catch (err) { navStack = []; }
  if (!Array.isArray(navStack)) navStack = [];

  const navPath = (hash) => hash.split('?')[0];
  /** หน้าฟอร์ม (สร้าง/แก้ไข) ไม่ใช่ที่ที่ควรย้อนกลับมา — หลังส่งหรือยกเลิกแล้วจะถูกตัดออกจาก stack */
  function isFormHash(hash) {
    const p = navPath(hash).slice(2).split('/');
    return (p[0] === 'budget' && (p[1] === 'new' || p[1] === 'import' || p[2] === 'edit' || p[2] === 'items' || p[2] === 'cashflow' || p[2] === 'gl' || p[2] === 'info' || p[2] === 'breakdown')) || (p[0] === 'request' && (p[1] === 'new' || p[2] === 'edit')) ||
      (p[0] === 'change' && (p[1] === 'new' || p[2] === 'edit')) || p[0] === 'adjust';
  }
  /** หน้าที่อ้างถึงข้อมูลที่ถูกลบไปแล้วไม่ใช้เป็นปลายทางย้อนกลับ */
  function navValid(hash) {
    const p = navPath(hash).slice(2).split('/');
    if (p[0] === 'budget' && p[1] !== 'new' && p[1] !== 'import') return !!budgetById(p[1]);
    if (p[0] === 'request' && p[1] !== 'new') return !!requestById(p[1]);
    if (p[0] === 'doc') return !!requestById(p[1]);
    if (p[0] === 'change' && p[1] !== 'new') return !!changeById(p[1]);
    return true;
  }
  function trackNav(here) {
    navStack = navStack.filter(navValid);
    const top = navStack[navStack.length - 1];
    if (top !== here) {
      if (navStack.length > 1 && navStack[navStack.length - 2] === here) {
        navStack.pop(); // ย้อนกลับ (ปุ่มย้อนกลับหรือปุ่มย้อนของเบราว์เซอร์)
      } else {
        if (top && isFormHash(top)) navStack.pop();
        const prevTop = navStack[navStack.length - 1];
        if (prevTop && navPath(prevTop) === navPath(here)) navStack.pop(); // หน้าเดิมแต่เปลี่ยนแท็บ/ตัวกรอง
        navStack.push(here);
      }
      if (navStack.length > NAV_MAX) navStack = navStack.slice(-NAV_MAX);
    }
    try { sessionStorage.setItem(NAV_KEY, JSON.stringify(navStack)); } catch (err) { /* ignore */ }
  }
  const previousPage = () => (navStack.length > 1 ? navStack[navStack.length - 2] : null);

  const LIST_PAGES = ['export', 'dashboard', 'master', 'admin', 'adjust', 'tasks', 'history', 'po', 'cuts', 'log', 'gl', 'budgets', 'my-budgets', 'requests', 'approvals', 'accounting', 'payments'];
  let lastBudgetList = null; // หน้ารายการงบล่าสุด (จำแท็บ/ตัวกรอง)
  let lastRequestParent = null; // หน้าที่เปิดคำขอมาล่าสุด: รายการคำขอ / รอตรวจสอบ / งวดจ่าย / หน้ารายละเอียดงบ

  function backLabel(hash) {
    const p = hash.slice(2).split('?')[0].split('/');
    if (p[0] === 'budget') {
      const b = budgetById(p[1]);
      return b ? b.code + ' ' + b.name : 'งบประมาณ';
    }
    if (p[0] === 'request') {
      if (p[1] === 'new') return 'ขอเบิกใช้งบ';
      const r = requestById(p[1]);
      return r ? 'คำขอ ' + r.no : 'คำขอ';
    }
    if (p[0] === 'doc') {
      const r = requestById(p[1]);
      return r && r.docNo ? 'เอกสาร ' + r.docNo : 'เอกสาร';
    }
    const titles = {
      dashboard: 'รายงาน', master: 'ข้อมูลหลัก',
      admin: 'ผู้ใช้และสิทธิ์',
      budgets: can('budget.manage') ? 'จัดการงบประมาณ' : 'งบประมาณ', 'my-budgets': 'งบประมาณ',
      requests: 'รายการเบิกใช้งบ',
      tasks: 'งานทั้งหมด', approvals: 'งานทั้งหมด', accounting: 'งานทั้งหมด', payments: 'งานทั้งหมด', po: 'งานทั้งหมด', cuts: 'งานทั้งหมด',
      history: 'ประวัติการทำรายการ', adjust: 'ปรับปรุงงบ', log: 'Log การทำงาน'
    };
    if (p[0] === 'change') {
      const c = changeById(p[1]);
      return c ? 'คำขอเพิ่มงบ ' + c.no : 'คำขอเพิ่มงบ';
    }
    return titles[p[0]] || 'กลับ';
  }

  /** ปลายทางของปุ่มย้อนกลับ ตามชนิดหน้า (null = หน้ารายการ ไม่ต้องมีปุ่ม) */
  function backTarget(parts) {
    const budgetList = lastBudgetList || (canViewAll() ? '#/budgets' : '#/my-budgets');
    if (parts[0] === 'dashboard' && parts[1] === 'cashflow') return '#/dashboard';
    if (parts[0] === 'budget' && (parts[1] === 'new' || parts[1] === 'import')) return budgetList;
    if (parts[0] === 'budget-summary') return budgetList;
    if (parts[0] === 'budget' && (parts[2] === 'edit' || parts[2] === 'form' || parts[2] === 'items' || parts[2] === 'cashflow' || parts[2] === 'gl' || parts[2] === 'info' || parts[2] === 'memo' || parts[2] === 'breakdown' || parts[2] === 'close')) return '#/budget/' + parts[1];
    if (parts[0] === 'budget') return budgetList;
    if (parts[0] === 'request' && parts[1] === 'new') return '#/budget/' + parts[2];
    if (parts[0] === 'request' && (parts[2] === 'edit' || parts[2] === 'memo')) return '#/request/' + parts[1];
    if (parts[0] === 'request') return lastRequestParent || '#/requests';
    if (parts[0] === 'doc') return '#/request/' + parts[1];
    if (parts[0] === 'adjust') {
      const q = new URLSearchParams(location.hash.split('?')[1] || '');
      const bid = q.get('budget') || q.get('to');
      return bid && budgetById(bid) ? '#/budget/' + bid : budgetList;
    }
    if (parts[0] === 'change' && parts[1] === 'new') return '#/budget/' + parts[2];
    if (parts[0] === 'change' && parts[2] === 'edit') return '#/change/' + parts[1];
    if (parts[0] === 'change') { const c = changeById(parts[1]); return c ? '#/budget/' + c.budgetId : budgetList; }
    if (parts[0] === 'timeline') return '#/' + parts[1] + '/' + parts[2]; // ปุ่มย้อนกลับ → หน้ารายละเอียดเดิม (ถ้ามีหน้าก่อนหน้า ใช้หน้านั้น)
    return null;
  }

  function render() {
    if (REMOTE && !remoteMe) return; // ยังไม่ได้ล็อกอิน
    if (AUTH_REMOTE && !accountsReady) return; // รอตรวจ session / โหลดบัญชี (หน้าล็อกอินแสดงโดย init / enterAccounts)
    if (!REMOTE) {
      // โหมดทดลอง: ต้องล็อกอินก่อน (บัญชีที่ถูกปิดการใช้งานจะถูกออกจากระบบทันที)
      const cur = user(currentUserId);
      if (!cur || cur.active === false) { showLoginDemo('login'); return; }
      document.body.classList.remove('auth-screen');
      initUserMenu();
    }
    const hash = location.hash || homeFor(me());
    const [path, query] = hash.slice(1).split('?');
    const params = new URLSearchParams(query || '');
    const parts = path.split('/').filter(Boolean);
    if (!parts.length) { location.replace(homeFor(me())); return; }
    const app = document.getElementById('app');
    let html;

    // บริษัทนอกขอบเขตของผู้ใช้: เปิดงบ / คำขอ / เอกสาร / คำขอเพิ่มงบ ของบริษัทอื่นไม่ได้
    const guardCo = () => {
      const sc = companyScope();
      if (!sc) return null;
      let b = null;
      if (parts[0] === 'budget' && parts[1] && !['new', 'import'].includes(parts[1])) b = budgetById(parts[1]);
      else if ((parts[0] === 'request' || parts[0] === 'doc') && parts[1] && parts[1] !== 'new') { const r = requestById(parts[1]); b = r && budgetById(r.budgetId); }
      else if (parts[0] === 'change' && parts[1] && parts[1] !== 'new') { const c = changeById(parts[1]); b = c && budgetById(c.budgetId); }
      else if (parts[0] === 'timeline' && parts[2]) {
        if (parts[1] === 'budget') b = budgetById(parts[2]);
        else if (parts[1] === 'request') { const r = requestById(parts[2]); b = r && budgetById(r.budgetId); }
        else if (parts[1] === 'change') { const c = changeById(parts[2]); b = c && budgetById(c.budgetId); }
      }
      return b && !scopeOk(b.company) ? b.company : null;
    };
    const outCo = guardCo();

    if (outCo) html = '<div class="alert error">ไม่มีสิทธิ์ดูข้อมูลของบริษัท ' + esc(outCo) + ' — บัญชีของคุณดูได้เฉพาะบริษัท ' + esc(companyScope().join(', ') || '(ยังไม่ได้กำหนด)') + ' · ติดต่อผู้ดูแลระบบหากต้องการเพิ่มสิทธิ์</div>';
    else if (parts[0] === 'dashboard' && parts[1] === 'cashflow') html = viewReportCashflow(params);
    else if (parts[0] === 'dashboard') html = viewDashboard(params);
    else if (parts[0] === 'budget-summary') html = viewBudgetSummary();
    else if (parts[0] === 'master') html = viewMaster(parts[1]);
    else if (parts[0] === 'admin') html = viewAdmin(params);
    else if (parts[0] === 'account') html = viewAccount();
    else if (parts[0] === 'budgets' || parts[0] === 'my-budgets') html = viewBudgets(params, parts[0] === 'my-budgets');
    else if (parts[0] === 'budget' && parts[1] === 'new') html = viewBudgetForm(null, params);
    else if (parts[0] === 'budget' && parts[1] === 'import') html = viewImport();
    else if (parts[0] === 'budget' && parts[2] === 'memo') html = viewOpenMemo(parts[1], params);
    else if (parts[0] === 'budget' && parts[2] === 'edit') html = viewBudgetForm(parts[1]);
    else if (parts[0] === 'budget' && parts[2] === 'form') html = viewBudgetRequestForm(parts[1], params);
    else if (parts[0] === 'budget' && parts[2] === 'items') html = viewSubItems(parts[1]);
    else if (parts[0] === 'budget' && parts[2] === 'close') html = viewBudgetClose(parts[1]);
    else if (parts[0] === 'budget' && parts[2] === 'cashflow') html = viewCashflow(parts[1]);
    else if (parts[0] === 'budget' && parts[2] === 'breakdown') html = viewBreakdown(parts[1]);
    else if (parts[0] === 'budget' && parts[2] === 'gl') html = viewGl(parts[1]);
    else if (parts[0] === 'budget' && parts[2] === 'info') html = viewBudgetInfo(parts[1]);
    else if (parts[0] === 'budget') html = viewBudgetDetail(parts[1]);
    else if (parts[0] === 'request' && parts[1] === 'new') html = viewRequestForm(parts[2], null, params);
    else if (parts[0] === 'request' && parts[2] === 'edit') html = viewRequestForm(null, parts[1], params);
    else if (parts[0] === 'request' && parts[2] === 'memo') html = viewRequestMemo(parts[1], params);
    else if (parts[0] === 'request') html = viewRequestDetail(parts[1]);
    else if (parts[0] === 'requests') html = viewRequests();
    else if (parts[0] === 'change' && parts[1] === 'new') html = viewChangeForm(parts[2], null);
    else if (parts[0] === 'change' && parts[2] === 'edit') html = viewChangeForm(null, parts[1]);
    else if (parts[0] === 'change') html = viewChangeDetail(parts[1]);
    else if (parts[0] === 'timeline') html = viewTimeline(parts[1], parts[2]);
    else if (parts[0] === 'adjust') html = viewAdjust(params);
    else if (parts[0] === 'tasks') html = viewTasks(params);
    else if (OLD_TASK_ROUTES[parts[0]]) html = viewTasks(params, parts[0]);
    else if (parts[0] === 'history') html = viewHistory(params);
    else if (parts[0] === 'log') html = viewLog(params);
    else if (parts[0] === 'gl') html = viewGlQueue();
    else if (parts[0] === 'export') html = viewExport();
    else if (parts[0] === 'doc') html = viewDocument(parts[1]);
    else html = notFound();

    const here = '#' + path + (query ? '?' + query : '');
    trackNav(here);
    const fallback = backTarget(parts);
    const back = fallback && (previousPage() || fallback);
    if (back) html = '<div class="back-bar no-print"><a class="back-link" href="' + esc(back) + '">' +
      '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M15 18l-6-6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
      esc(backLabel(back)) + '</a></div>' + html;
    if (parts[0] === 'budgets' || parts[0] === 'my-budgets') lastBudgetList = here;
    if (LIST_PAGES.includes(parts[0]) || (parts[0] === 'budget' && parts.length === 2 && parts[1] !== 'new' && parts[1] !== 'import')) lastRequestParent = here;

    renderNav('#' + path);
    if (AUTH_REMOTE && schemaStale) {
      html = '<div class="alert warn" id="schemaWarn">ฐานข้อมูลยังไม่อัปเดตให้ตรงกับเว็บเวอร์ชันนี้ — บางฟังก์ชันอาจใช้ไม่ได้หรือขึ้นข้อผิดพลาด ' +
        (can('user.manage') ? '· ผู้ดูแลระบบ: รันไฟล์ <code>supabase/schema_v2_all.sql</code> ใหม่ใน Supabase SQL Editor (ดู supabase/SETUP-v2.md ขั้นตอน 2) แล้วรีเฟรชหน้านี้' : '· แจ้งผู้ดูแลระบบให้อัปเดตฐานข้อมูล') + '</div>' + html;
    }
    app.innerHTML = html;
    enhanceSearchableTables(app, parts[0]);
    // ปุ่ม "ยกเลิก" ในฟอร์มกลับไปหน้าก่อนหน้าเช่นเดียวกับปุ่มย้อนกลับ
    if (back) app.querySelectorAll('[data-back]').forEach((a) => { a.setAttribute('href', back); });
    bindBudgetForm();
    bindBudgetDetail();
    bindChangeForm();
    bindSubItems();
    bindBudgetClose();
    bindMemoDoc();
    bindFormSign();
    bindCashflow();
    bindBreakdown();
    bindOpenPick();
    bindGl();
    bindBudgetInfo();
    bindImport();
    bindExport();
    bindChangeDetail();
    bindAdjust();
    bindLog();
    bindHistory();
    bindGuards();
    bindDashboard();
    bindBudgetSummary();
    bindMaster();
    bindAdmin();
    bindAccount();
    bindRequestForm();
    bindCuts();
    bindRequestDetail();
    bindBudgetFilters();
    document.body.classList.remove('nav-open');
    window.scrollTo(0, keepScrollY == null ? 0 : keepScrollY); // เปลี่ยนตัวกรองหน้ารายงาน: คงตำแหน่งเลื่อนเดิม ไม่เด้งขึ้นบนสุด
    keepScrollY = null;
  }

  /**
   * GitHub Pages ให้เบราว์เซอร์เก็บ cache หน้าเว็บได้ราว 10 นาที จึงเช็กเลขเวอร์ชันจากเซิร์ฟเวอร์โดยตรง
   * ถ้าเลขใน index.html บนเซิร์ฟเวอร์ใหม่กว่าหน้าที่เปิดอยู่ จะโหลดหน้าใหม่ให้เอง (ข้อมูลใน localStorage ไม่หาย)
   */
  function checkForUpdate() {
    const meta = document.querySelector('meta[name="app-version"]');
    if (!meta || !window.fetch || location.protocol === 'file:') return;
    fetch('index.html?check=' + Date.now(), { cache: 'no-store' })
      .then((res) => (res.ok ? res.text() : ''))
      .then((html) => {
        const m = html.match(/<meta name="app-version" content="([^"]+)"/);
        const url = new URL(location.href);
        // กันโหลดวนซ้ำ: ถ้าเคยพาไปที่ ?v=เวอร์ชันนี้แล้ว ไม่ต้องโหลดอีก
        if (!m || m[1] === meta.content || url.searchParams.get('v') === m[1]) return;
        url.searchParams.set('v', m[1]);
        location.replace(url.toString());
      })
      .catch(() => { /* ออฟไลน์หรือเช็กไม่ได้ ใช้หน้าเดิมต่อ */ });
  }

  function renderUserButton() {
    document.getElementById('userName').textContent = me().name;
    // แสดงเฉพาะตำแหน่ง — ไม่แสดงหน่วยงานที่ดูแล (บางคนดูแลหลายหน่วยงาน ยาวเกินหัวหน้า)
    document.getElementById('userPos').textContent = me().title || '';
  }

  /** เมนูผู้ใช้มุมขวาบน: บัญชีของฉัน / คู่มือการใช้งาน / ออกจากระบบ (โหมดทดลองมีเครื่องมือล้างข้อมูลทดสอบเพิ่ม) */
  /** คู่มือการใช้งาน = หน้าเว็บแยก (manual.html) เปิดในแท็บใหม่ · ส่งบทบาทของผู้ใช้ไปให้เปิดมาที่หมวดของตัวเอง */
  function openManual() {
    const order = ['business', 'assistant', 'controller', 'purchasing', 'accountant', 'admin'];
    const mine = rolesOf(me());
    const key = order.find((k) => mine.includes(k)) || 'start';
    window.open('manual.html#/' + key, '_blank', 'noopener');
  }

  function initUserMenu() {
    if (userMenuReady) { renderUserButton(); return; }
    userMenuReady = true;
    const btn = document.getElementById('userBtn');
    const menu = document.getElementById('userMenu');
    const close = () => { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
    const fill = () => {
      const who = '<div class="menu-label">เข้าสู่ระบบในฐานะ</div><div class="menu-user"><strong>' + esc(me().name) + '</strong><small>' +
        esc([me().title, roleLabel(me())].filter(Boolean).join(' · ')) + '</small>' +
        (me().email ? '<small>' + esc(me().email) + '</small>' : '') + '</div><hr>';
      menu.innerHTML = who + (REMOTE ? '' : '<button type="button" role="menuitem" data-account>บัญชีของฉัน</button>') + '<button type="button" role="menuitem" data-manual>คู่มือการใช้งาน</button>' +
        (REMOTE || AUTH_REMOTE ? '' : '<button type="button" role="menuitem" class="danger" data-clear-all>ล้างข้อมูลทดสอบ (งบ คำขอ เอกสาร Log)</button><button type="button" role="menuitem" data-reset>โหลดข้อมูลตัวอย่าง</button><hr>') +
        '<button type="button" role="menuitem" data-logout>ออกจากระบบ</button>';
    };
    renderUserButton();
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!menu.hidden) { close(); return; }
      fill();
      menu.hidden = false;
      btn.setAttribute('aria-expanded', 'true');
    });
    menu.addEventListener('click', (e) => {
      const item = e.target.closest('button');
      if (!item) return;
      e.stopPropagation();
      close();
      if (item.hasAttribute('data-logout')) { logout(); return; }
      if (item.hasAttribute('data-account')) { go('#/account'); return; }
      if (item.hasAttribute('data-manual')) { openManual(); return; }
      if (item.hasAttribute('data-clear-all')) {
        if (!confirm('ล้างข้อมูลทดสอบ (งบ คำขอ เอกสาร ไฟล์แนบ Log) เพื่อเริ่มทดสอบใหม่? — ข้อมูลหลักและบัญชีผู้ใช้ยังอยู่')) return;
        db = emptyDb(db.master);
        navStack = [];
        save();
      } else if (item.hasAttribute('data-reset')) {
        if (!confirm('แทนที่ข้อมูลงบทั้งหมดด้วยข้อมูลตัวอย่าง? — บัญชีผู้ใช้ยังอยู่')) return;
        db = seed();
        navStack = [];
        save();
      }
      go(homeFor(me()));
    });
    document.addEventListener('click', close);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  }

  // ---------------------------------------------------------------- เข้าสู่ระบบ (โหมดทดลอง: อีเมล + รหัสผ่านที่ผู้ใช้ตั้งเอง)

  const authField = (label, name, type, extra) => '<label class="field"><span>' + label + '</span><input name="' + name + '" type="' + type + '" ' + (extra || '') + ' required></label>';
  const authLinks = (items) => '<div class="actions auth-links">' + items.map((x) => '<button type="button" class="btn small" data-auth-mode="' + x[0] + '">' + x[1] + '</button>').join('') + '</div>';

  /** หน้าเข้าสู่ระบบโหมดทดลอง: mode = login | set (ตั้งรหัสผ่าน) | forgot (ลืมรหัสผ่าน) */
  function showLoginDemo(mode, opts) {
    opts = opts || {};
    document.body.classList.add('auth-screen');
    const notice = (opts.error ? '<div class="alert error" role="alert">' + esc(opts.error) + '</div>' : '') + (opts.info ? '<div class="alert info">' + esc(opts.info) + '</div>' : '');
    const emailVal = opts.email ? ' value="' + esc(opts.email) + '"' : '';
    let inner;
    if (AUTH_REMOTE && mode === 'set') mode = 'activate';
    if (mode === 'activate') {
      inner = '<h1>เปิดใช้ครั้งแรก</h1><p class="muted">กรอกอีเมลของคุณ ระบบจะตรวจว่าผู้ดูแลระบบเพิ่มอีเมลนี้แล้วหรือยัง — ถ้าเพิ่มแล้วและยังไม่เคยตั้งรหัสผ่าน คุณจะตั้งรหัสผ่านของตัวเองได้ (ใช้ตั้งรหัสผ่านใหม่หลังผู้ดูแลระบบรีเซ็ตให้ด้วย)</p>' + notice +
        '<form id="authForm" data-mode="activate">' + authField('อีเมล', 'email', 'email', 'autocomplete="username"' + emailVal) +
        '<button class="btn primary tall" type="submit">ตรวจสอบอีเมล</button></form>' + authLinks([['login', 'กลับไปเข้าสู่ระบบ']]);
    } else if (mode === 'activate-pw') {
      inner = '<h1>ตั้งรหัสผ่าน</h1><p class="muted">ตั้งรหัสผ่านของคุณเอง (ผู้ดูแลระบบไม่เห็นรหัสผ่านนี้)</p>' + notice +
        '<form id="authForm" data-mode="activate-pw">' + authField('อีเมล', 'email', 'email', 'readonly autocomplete="username"' + emailVal) +
        authField('รหัสผ่านใหม่', 'password', 'password', 'autocomplete="new-password" minlength="' + PW_MIN + '"') +
        authField('ยืนยันรหัสผ่านใหม่', 'confirm', 'password', 'autocomplete="new-password"') +
        '<p class="muted small-note">อย่างน้อย ' + PW_MIN + ' ตัวอักษร มีทั้งตัวอักษรและตัวเลข</p>' +
        '<button class="btn primary tall" type="submit">ตั้งรหัสผ่านและเข้าสู่ระบบ</button></form>' + authLinks([['activate', 'ใช้อีเมลอื่น'], ['login', 'กลับไปเข้าสู่ระบบ']]);
    } else if (mode === 'set') {
      inner = '<h1>ตั้งรหัสผ่าน</h1><p class="muted">ใช้ตั้งรหัสผ่านครั้งแรก หรือตั้งรหัสผ่านใหม่หลังผู้ดูแลระบบรีเซ็ตให้ — ใช้อีเมลที่ผู้ดูแลระบบเพิ่มไว้</p>' + notice +
        '<form id="authForm" data-mode="set">' + authField('อีเมล', 'email', 'email', 'autocomplete="username"' + emailVal) +
        authField('รหัสผ่านใหม่', 'password', 'password', 'autocomplete="new-password" minlength="' + PW_MIN + '"') +
        authField('ยืนยันรหัสผ่านใหม่', 'confirm', 'password', 'autocomplete="new-password"') +
        '<p class="muted small-note">อย่างน้อย ' + PW_MIN + ' ตัวอักษร มีทั้งตัวอักษรและตัวเลข</p>' +
        '<button class="btn primary tall" type="submit">ตั้งรหัสผ่านและเข้าสู่ระบบ</button></form>' + authLinks([['login', 'กลับไปเข้าสู่ระบบ']]);
    } else if (mode === 'forgot') {
      inner = '<h1>ลืมรหัสผ่าน</h1><p class="muted">แจ้งผู้ดูแลระบบให้รีเซ็ตรหัสผ่านให้ เมื่อรีเซ็ตแล้วให้กลับมา' + (AUTH_REMOTE ? 'กด "เปิดใช้ครั้งแรก" แล้วตั้ง' : 'ตั้ง') + 'รหัสผ่านใหม่ด้วยตัวเอง</p>' + notice +
        (opts.sent ? '' : '<form id="authForm" data-mode="forgot">' + authField('อีเมลของคุณ', 'email', 'email', 'autocomplete="username"' + emailVal) +
          '<button class="btn primary tall" type="submit">แจ้งผู้ดูแลระบบให้รีเซ็ต</button></form>') +
        authLinks(opts.sent ? [['set', AUTH_REMOTE ? 'เปิดใช้ครั้งแรก / ตั้งรหัสผ่านใหม่' : 'ตั้งรหัสผ่านใหม่'], ['login', 'กลับไปเข้าสู่ระบบ']] : [['login', 'กลับไปเข้าสู่ระบบ']]);
    } else {
      const quick = DEMO_QUICK_LOGIN && !AUTH_REMOTE ? '<details class="auth-demo"><summary>โหมดทดลอง: เข้าด้วยบัญชีตัวอย่าง (ข้ามรหัสผ่าน)</summary><div class="auth-demo-list">' +
        activeUsers().map((x) => '<button type="button" class="btn small" data-quick="' + esc(x.id) + '">' + esc(x.name) + ' — ' + esc(roleLabel(x)) + '</button>').join('') + '</div></details>' : '';
      inner = '<h1>เข้าสู่ระบบ</h1><p class="muted">ระบบขอเบิกใช้งบประมาณ</p>' + notice +
        '<form id="authForm" data-mode="login">' + authField('อีเมล', 'email', 'email', 'autocomplete="username"' + emailVal) +
        authField('รหัสผ่าน', 'password', 'password', 'autocomplete="current-password"') +
        '<button class="btn primary tall" type="submit">เข้าสู่ระบบ</button></form>' +
        authLinks(AUTH_REMOTE ? [['activate', 'เปิดใช้ครั้งแรก (ตั้งรหัสผ่าน)'], ['forgot', 'ลืมรหัสผ่าน']] : [['set', 'ตั้งรหัสผ่าน (ครั้งแรก / หลังรีเซ็ต)'], ['forgot', 'ลืมรหัสผ่าน']]) +
        '<p class="muted small-note">' + (AUTH_REMOTE ? 'บัญชีผู้ใช้เพิ่มโดยผู้ดูแลระบบ — ถ้าเพิ่งได้รับสิทธิ์ ให้กด "เปิดใช้ครั้งแรก" แล้วกรอกอีเมลของคุณ' : 'บัญชีผู้ใช้เพิ่มโดยผู้ดูแลระบบ — ถ้าไม่มีอีเมลในระบบ ให้แจ้งผู้ดูแลระบบ') + '</p>' + quick;
    }
    authShell('<div class="card auth-card" id="authCard">' + inner + '</div>');
    const card = document.getElementById('authCard');
    card.querySelectorAll('[data-auth-mode]').forEach((b) => b.addEventListener('click', () => {
      const f = document.getElementById('authForm');
      showLoginDemo(b.dataset.authMode, { email: f && f.elements.email ? f.elements.email.value.trim() : (opts.email || '') });
    }));
    card.querySelectorAll('[data-quick]').forEach((b) => b.addEventListener('click', () => enterDemo(user(b.dataset.quick), '')));
    const form = document.getElementById('authForm');
    if (form) {
      const first = form.elements.email ? (form.elements.email.value ? form.elements.password || form.elements.confirm : form.elements.email) : form.elements.password;
      if (first) first.focus();
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = form.querySelector('button[type=submit]');
        btn.disabled = true;
        const email = form.elements.email ? form.elements.email.value.trim() : '';
        const m = form.dataset.mode;
        try {
          if (AUTH_REMOTE) { await remoteAuthSubmit(m, form, email); return; }
          if (m === 'forgot') {
            authRequestReset(email);
            showLoginDemo('forgot', { sent: true, email, info: 'ส่งคำขอถึงผู้ดูแลระบบแล้ว — เมื่อผู้ดูแลระบบรีเซ็ตรหัสผ่านให้ ให้กด "ตั้งรหัสผ่านใหม่" แล้วกรอกอีเมลกับรหัสผ่านใหม่' });
            return;
          }
          if (m === 'set') {
            if (form.elements.password.value !== form.elements.confirm.value) { showLoginDemo('set', { email, error: 'รหัสผ่านทั้งสองช่องไม่ตรงกัน' }); return; }
            const r = await authSetPassword(email, form.elements.password.value);
            if (r.error) { showLoginDemo(r.error === 'has_password' ? 'login' : 'set', { email, error: r.message }); return; }
            enterDemo(r.user, 'ตั้งรหัสผ่านเรียบร้อย ยินดีต้อนรับ');
            return;
          }
          const r = await authLogin(email, form.elements.password.value);
          if (r.error === 'needs_password') { showLoginDemo('set', { email, info: r.message }); return; }
          if (r.error) { showLoginDemo('login', { email, error: r.message }); return; }
          enterDemo(r.user, '');
        } catch (err) {
          showLoginDemo(m, { email, error: 'เกิดข้อผิดพลาด: ' + ((err && err.message) || err) });
        }
      });
    }
  }


  // ---------------------------------------------------------------- ซิงก์ข้อมูลงบกับ Supabase (เฟส 2a)
  // เก็บเป็นเอกสารรายตัว (budget / request / change) + Log · ฟังก์ชันบนฐานข้อมูล v2_load / v2_save_docs (supabase/schema_v2b.sql)
  // ข้อมูลหลัก (db.master) ไม่อยู่ในชั้นนี้ — เก็บแยกที่ v2_master (loadRemoteMaster / bindMaster)
  // แอปแก้ข้อมูลใน db แล้วเรียก save() ตามเดิม → save() ตั้งเวลาให้ syncPush() ส่งเฉพาะเอกสารที่เปลี่ยน (เทียบกับ snapshot ล่าสุดที่ตรงกับเซิร์ฟเวอร์)
  // เลขเวอร์ชันสคีมาที่เว็บนี้ต้องการ — ต้องเท่ากับ v2_schema_version() ใน supabase/schema_v2b.sql (ตรวจด้วย supabase/tests/check_schema.js)
  const SCHEMA_VERSION = 40;
  let schemaStale = false; // ฐานข้อมูลยังไม่ได้รันสคีมาล่าสุด → แสดงแถบเตือน
  async function checkSchemaVersion() {
    try {
      schemaStale = Number(await window.RemoteApi.v2SchemaVersion()) < SCHEMA_VERSION;
    } catch (e) {
      // ไม่มีฟังก์ชันนี้ (404) = ยังไม่เคยรันสคีมารุ่นที่มีเลขเวอร์ชัน · ข้อผิดพลาดอื่น (ออฟไลน์ ฯลฯ) ไม่ถือว่าเก่า
      schemaStale = !!(e && (e.status === 404 || e.code === 'PGRST202'));
    }
  }
  const SYNC_KINDS = [['budget', 'budgets'], ['request', 'requests'], ['change', 'changes']];
  const sync = { docs: new Map(), since: null, timer: null, retryTimer: null, pollTimer: null, inflight: false, again: false, status: 'idle', error: '' };
  const syncKey = (kind, id) => kind + ':' + id;
  const tokenRe = /@@NO:[A-Z]{2,10}(?:-[A-Z0-9]{1,12})*-[0-9]{2,4}:[A-Za-z0-9]{4,24}@@/g;

  /** เอกสารทั้งหมดในหน่วยความจำ → [{kind,id,obj}] */
  function syncCollect() {
    const out = [];
    // ใบเบิกแบบสรุปตัวเลข (_redacted) อ่านอย่างเดียว — ไม่เคยส่งกลับไปบันทึก
    SYNC_KINDS.forEach(([kind, col]) => (db[col] || []).forEach((o) => { if (o && o.id && !o._redacted) out.push({ kind, id: o.id, obj: o }); }));
    return out;
  }
  const logMeta = (e) => {
    const l = refLink(e.ref);
    let company = '';
    const m = /^#\/(budget|request|change)\/(.+)$/.exec(l.href || '');
    if (m) {
      const doc = m[1] === 'budget' ? budgetById(m[2]) : m[1] === 'request' ? requestById(m[2]) : (db.changes || []).find((c) => c.id === m[2]);
      const b = m[1] === 'budget' ? doc : doc && budgetById(doc.budgetId);
      company = (b && b.company) || '';
    }
    return { company, ownerId: l.owner || '' };
  };
  /** สิ่งที่ต้องส่ง: เอกสารใหม่/ที่เปลี่ยน/ที่ถูกลบ + Log ที่ยังไม่ได้ส่ง */
  function syncDiff() {
    const docs = [];
    const jsons = new Map();
    const seen = new Set();
    syncCollect().forEach(({ kind, id, obj }) => {
      const key = syncKey(kind, id);
      seen.add(key);
      const json = JSON.stringify(obj);
      const snap = sync.docs.get(key);
      if (snap && snap.json === json) return;
      docs.push({ kind, id, version: snap ? snap.version : 0, data: obj });
      jsons.set(key, json);
    });
    sync.docs.forEach((snap, key) => {
      if (seen.has(key)) return;
      const [kind, id] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
      docs.push({ kind, id, version: snap.version, deleted: true });
    });
    const entries = (db.log || []).filter((x) => x.id == null);
    const log = entries.map((e) => Object.assign({ action: e.action, ref: e.ref, detail: e.detail }, logMeta(e)));
    return { docs, jsons, entries, log };
  }
  const syncDirty = () => { try { const d = syncDiff(); return d.docs.length > 0 || d.log.length > 0; } catch (e) { return false; } };

  function replaceTokensDeep(o, map) {
    if (o && typeof o === 'object') {
      Object.keys(o).forEach((k) => {
        const v = o[k];
        if (typeof v === 'string') { if (v.indexOf('@@NO:') >= 0) o[k] = v.replace(tokenRe, (t) => map[t] || t); } else replaceTokensDeep(v, map);
      });
    }
  }
  const replaceTokensStr = (str, map) => str.replace(tokenRe, (t) => map[t] || t);

  function syncSchedule() {
    clearTimeout(sync.timer);
    sync.timer = setTimeout(syncPush, 300);
  }

  async function syncPush() {
    clearTimeout(sync.timer);
    if (!AUTH_REMOTE || !accountsReady) return;
    if (sync.inflight) { sync.again = true; return; }
    const batch = syncDiff();
    if (!batch.docs.length && !batch.log.length) { syncStatus('idle'); return; }
    sync.inflight = true;
    syncStatus('saving');
    let res;
    try {
      res = await window.RemoteApi.v2SaveDocs(batch.docs, batch.log);
    } catch (e) {
      sync.inflight = false;
      await syncPushFailed(e);
      return;
    }
    sync.inflight = false;
    const tokens = res.tokens || {};
    const hasTokens = Object.keys(tokens).length > 0;
    res.docs.forEach((d) => {
      const key = syncKey(d.kind, d.id);
      const del = batch.docs.find((x) => x.kind === d.kind && x.id === d.id && x.deleted);
      if (del) sync.docs.delete(key); else sync.docs.set(key, { version: d.version, json: replaceTokensStr(batch.jsons.get(key), tokens) });
    });
    if (hasTokens) {
      SYNC_KINDS.forEach(([, col]) => (db[col] || []).forEach((o) => replaceTokensDeep(o, tokens)));
      batch.entries.forEach((e) => replaceTokensDeep(e, tokens));
    }
    batch.entries.forEach((e, i) => { const at = db.log.indexOf(e); if (at >= 0 && res.log[i]) db.log[at] = res.log[i]; });
    sync.error = '';
    if (sync.again || syncDirty()) { sync.again = false; syncSchedule(); } else syncStatus('idle');
    if (hasTokens) syncRerender();
  }

  async function syncPushFailed(e) {
    const msg = (e && e.message) || '';
    if (e && e.code === 'AUTH') { syncStatus('idle'); logoutDemo(); showLoginDemo('login', { error: e.message }); return; }
    if (/CONFLICT/.test(msg)) {
      // มีผู้อื่นแก้เอกสารเดียวกันไปก่อน → โหลดข้อมูลล่าสุดมาแทน (การแก้ไขที่ยังไม่ถูกบันทึกของเรื่องนั้นหายไป)
      syncStatus('conflict');
      try { await syncPull(true); } catch (err) { /* แสดงสถานะ conflict ต่อ */ }
      syncRerender(true);
      return;
    }
    if (e && e.code === 'NETWORK') {
      syncStatus('retry', msg);
      clearTimeout(sync.retryTimer);
      sync.retryTimer = setTimeout(syncPush, 8000);
      return;
    }
    syncStatus('error', msg);
  }

  /** โหลดเอกสารจากเซิร์ฟเวอร์: full = ทั้งหมด (แทนที่ในเครื่อง) · ไม่ใช่ = เฉพาะที่เปลี่ยนตั้งแต่ครั้งก่อน คืน true ถ้ามีอะไรเปลี่ยน */
  async function syncPull(full) {
    const res = await window.RemoteApi.v2Load(full ? null : sync.since);
    let changed = false;
    if (full) {
      const shell = emptyDb();
      shell.budgets = []; shell.requests = []; shell.changes = []; shell.log = [];
      shell.master = db.master; // ข้อมูลหลักโหลดแยก (loadRemoteMaster) — ไม่แตะ
      // ใบเบิกแบบสรุปตัวเลข (ผู้ดูแบบสรุป) แยกไว้ที่ db.reqUsage — ใช้คำนวณยอดใช้ไป / จองไว้ ไม่แสดงในรายการ และไม่บันทึกกลับ
      const isBrief = (d) => d.kind === 'request' && d.data && d.data._redacted;
      SYNC_KINDS.forEach(([kind, col]) => { shell[col] = res.docs.filter((d) => d.kind === kind && !isBrief(d)).map((d) => d.data); });
      shell.log = res.log.slice();
      db = migrate(shell);
      db.reqUsage = res.docs.filter(isBrief).map((d) => d.data);
      sync.docs = new Map();
      res.docs.forEach((d) => { if (!isBrief(d)) sync.docs.set(syncKey(d.kind, d.id), { version: d.version, json: '' }); });
      changed = true;
    } else {
      res.docs.forEach((d) => {
        const key = syncKey(d.kind, d.id);
        if (d.kind === 'request' && d.data && d.data._redacted) {
          // ใบเบิกแบบสรุปตัวเลข: เก็บแยกที่ db.reqUsage · ถ้าเคยได้เป็นใบเต็ม (เช่นใบ PR/PO ที่ถูกยกเลิก) เอาออกจากรายการและเลิกติดตามการบันทึก
          db.reqUsage = db.reqUsage || [];
          const full = db.requests.find((o) => o.id === d.id);
          if (full) db.requests.splice(db.requests.indexOf(full), 1);
          sync.docs.delete(key);
          const i = db.reqUsage.findIndex((o) => o.id === d.id);
          if (d.deleted) { if (i >= 0) db.reqUsage.splice(i, 1); } else if (i >= 0) db.reqUsage[i] = d.data; else db.reqUsage.push(d.data);
          changed = true;
          return;
        }
        if (d.kind === 'request' && db.reqUsage) {
          const i = db.reqUsage.findIndex((o) => o.id === d.id);
          if (i >= 0) { db.reqUsage.splice(i, 1); changed = true; } // ใบที่เคยเป็นแบบสรุป ได้เป็นใบเต็มแล้ว (เช่น PR/PO ที่อนุมัติแล้วสำหรับจัดซื้อ)
        }
        const snap = sync.docs.get(key);
        if (snap && snap.version === d.version) return; // ของเราเอง / ไม่เปลี่ยน
        const col = (SYNC_KINDS.find(([k]) => k === d.kind) || [])[1];
        const list = col ? db[col] : null;
        if (!list) return; // ชนิดที่ไม่รู้จัก
        const cur = list.find((o) => o.id === d.id);
        if (cur && snap && JSON.stringify(cur) !== snap.json) return; // มีการแก้ไขในเครื่องที่ยังไม่ได้ส่ง — คงไว้ (ถ้าชนจะแจ้งตอนบันทึก)
        if (d.deleted) {
          if (list && cur) list.splice(list.indexOf(cur), 1);
          sync.docs.delete(key);
          changed = true;
          return;
        }
        if (cur) list[list.indexOf(cur)] = d.data;
        else list.push(d.data);
        sync.docs.set(key, { version: d.version, json: '' });
        changed = true;
      });
      const have = new Set((db.log || []).filter((x) => x.id != null).map((x) => x.id));
      const fresh = res.log.filter((x) => !have.has(x.id));
      if (fresh.length) { db.log = (db.log || []).filter((x) => x.id != null).concat(fresh).concat((db.log || []).filter((x) => x.id == null)); changed = true; }
      if (changed) migrate(db);
    }
    // snapshot = JSON ของข้อมูลในเครื่องหลัง migrate (ให้ตรงกับที่จะเทียบตอนบันทึก — ไม่ใช่ JSON จากเซิร์ฟเวอร์ซึ่งเรียงคีย์ต่างกัน)
    syncCollectAll().forEach(({ kind, id, obj }) => {
      const key = syncKey(kind, id);
      const snap = sync.docs.get(key);
      if (snap && snap.json === '') snap.json = JSON.stringify(obj);
    });
    sync.since = res.now;
    return changed;
  }
  function syncCollectAll() {
    const out = [];
    SYNC_KINDS.forEach(([kind, col]) => (db[col] || []).forEach((o) => { if (o && o.id) out.push({ kind, id: o.id, obj: o }); }));
    return out;
  }

  let syncViewStale = false; // โหลดข้อมูลใหม่ตอนอยู่คนละแท็บ — ยังไม่ได้วาดหน้าใหม่
  let hiddenSkip = false;
  async function syncPoll() {
    if (!AUTH_REMOTE || !accountsReady || sync.inflight) return;
    const hidden = document.visibilityState !== 'visible';
    // อยู่คนละแท็บ: โหลดต่อทุก ~60 วินาที (ข้ามทุกรอบที่สอง) เพื่ออัปเดตจำนวนงานในชื่อแท็บ — ไม่วาดหน้าที่เปิดค้างไว้
    if (hidden) { hiddenSkip = !hiddenSkip; if (hiddenSkip) return; }
    try {
      let changed = await syncPull(false);
      try { if (await loadRemoteMaster()) changed = true; } catch (e) { if (e && e.code === 'AUTH') throw e; }
      if (hidden) {
        if (changed) syncViewStale = true;
        adminTabsRefresh();
        return;
      }
      // กลับมาที่แท็บแล้ว: วาดหน้าใหม่ถ้าข้อมูลเปลี่ยนตอนอยู่คนละแท็บ (ถ้ากำลังกรอกอยู่ syncRerender ข้ามเหมือนเดิม)
      if (changed || syncViewStale) { syncViewStale = false; syncRerender(); }
      await loadRemoteRoles();
      await refreshAccounts();
      adminTabsRefresh();
    } catch (e) {
      if (e && e.code === 'AUTH') { logoutDemo(); showLoginDemo('login', { error: e.message }); }
    }
  }
  const adminTabsRefresh = () => { if (accountsReady) renderNav(location.hash.split('?')[0] || ''); };
  function syncStartPolling() {
    if (sync.pollTimer) return;
    sync.pollTimer = setInterval(syncPoll, 30000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { showTaskToast(); syncPoll(); } });
    window.addEventListener('beforeunload', (e) => {
      if (accountsReady && (sync.inflight || syncDirty())) { e.preventDefault(); e.returnValue = ''; }
    });
  }
  /** วาดหน้าใหม่ถ้าไม่ได้กำลังกรอกฟอร์ม (force = วาดเสมอ เช่นหลังโหลดข้อมูลใหม่เพราะชนกัน) */
  function syncRerender(force) {
    if (!accountsReady) return;
    const ae = document.activeElement;
    const typing = ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) && document.getElementById('app').contains(ae);
    if (!force && (typing || isFormHash(location.hash || ''))) return;
    const y = window.scrollY;
    render();
    window.scrollTo(0, y);
  }

  function syncStatus(status, message) {
    sync.status = status;
    let bar = document.getElementById('syncBar');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'syncBar';
      bar.className = 'sync-bar no-print';
      bar.setAttribute('role', 'status');
      document.body.appendChild(bar);
    }
    const retryBtn = '<div class="actions"><button type="button" class="btn small" data-sync-reload>โหลดข้อมูลล่าสุด (ทิ้งการแก้ไขที่ยังไม่ได้บันทึก)</button></div>';
    const html = {
      idle: '',
      saving: '<div class="alert info">กำลังบันทึก…</div>',
      retry: '<div class="alert warn">เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ — กำลังลองบันทึกใหม่ (อย่าปิดหน้านี้)</div>',
      conflict: '<div class="alert warn">มีผู้อื่นแก้ข้อมูลเดียวกันไปก่อน — โหลดข้อมูลล่าสุดให้แล้ว การแก้ไขล่าสุดของคุณในเรื่องนั้นไม่ถูกบันทึก กรุณาตรวจแล้วทำซ้ำ <button type="button" class="btn small" data-sync-close>ปิด</button></div>',
      error: '<div class="alert error">บันทึกไม่สำเร็จ: ' + esc(message || '') + retryBtn + '</div>'
    }[status] || '';
    bar.innerHTML = html;
    bar.hidden = !html;
    const rl = bar.querySelector('[data-sync-reload]');
    if (rl) rl.addEventListener('click', async () => { try { await syncPull(true); syncStatus('idle'); syncRerender(true); } catch (e) { syncStatus('error', e.message); } });
    const cl = bar.querySelector('[data-sync-close]');
    if (cl) cl.addEventListener('click', () => syncStatus('idle'));
  }
  window.AppSync = { push: syncPush, pull: syncPull, poll: syncPoll, status: () => sync.status, dirty: syncDirty };

  // ---- เข้าสู่ระบบบน Supabase (เฟส 1) ----------------------------------------------------------
  async function remoteAuthSubmit(m, form, email) {
    const api = window.RemoteApi;
    if (m === 'forgot') {
      await api.v2RequestReset(email);
      showLoginDemo('forgot', { sent: true, email, info: 'ส่งคำขอถึงผู้ดูแลระบบแล้ว — เมื่อผู้ดูแลระบบรีเซ็ตรหัสผ่านให้ ให้กด "เปิดใช้ครั้งแรก / ตั้งรหัสผ่านใหม่" แล้วกรอกอีเมลนี้' });
      return;
    }
    if (m === 'activate') {
      // ขั้น 1: ตรวจว่าผู้ดูแลระบบเพิ่มอีเมลนี้แล้วหรือยัง
      let status;
      try { status = await api.v2ActivationStatus(email); } catch (e) { showLoginDemo('activate', { email, error: e.status === 404 ? 'ระบบยังไม่ได้อัปเดตฐานข้อมูลสำหรับขั้นตอนนี้ — แจ้งผู้ดูแลระบบให้รัน schema_v2.sql ใหม่' : e.message }); return; }
      if (status === 'not_found') { showLoginDemo('activate', { email, error: 'ไม่พบอีเมลนี้ในระบบ — ให้ผู้ดูแลระบบเพิ่มอีเมลของคุณก่อน' }); return; }
      if (status === 'inactive') { showLoginDemo('activate', { email, error: 'บัญชีนี้ถูกปิดการใช้งาน กรุณาติดต่อผู้ดูแลระบบ' }); return; }
      if (status === 'has_password') { showLoginDemo('login', { email, info: 'บัญชีนี้ตั้งรหัสผ่านแล้ว — เข้าสู่ระบบได้เลย ถ้าจำรหัสผ่านไม่ได้ให้กด "ลืมรหัสผ่าน"' }); return; }
      showLoginDemo('activate-pw', { email, info: 'พบอีเมลของคุณในระบบแล้ว — ตั้งรหัสผ่านของคุณเอง' });
      return;
    }
    if (m === 'activate-pw') {
      // ขั้น 2: ตั้งรหัสผ่านของตัวเอง (เซิร์ฟเวอร์ตรวจซ้ำว่ายังไม่เคยตั้ง) แล้วเข้าสู่ระบบ
      const pw = form.elements.password.value;
      if (pw !== form.elements.confirm.value) { showLoginDemo('activate-pw', { email, error: 'รหัสผ่านทั้งสองช่องไม่ตรงกัน' }); return; }
      const problem = passwordProblem(pw, email);
      if (problem) { showLoginDemo('activate-pw', { email, error: problem }); return; }
      try { await api.activate(email, pw); } catch (e) {
        if (e.status === 409) showLoginDemo('login', { email, info: e.message }); else showLoginDemo('activate-pw', { email, error: e.message });
        return;
      }
      try { await api.signIn(email, pw); } catch (e) { showLoginDemo('login', { email, error: 'ตั้งรหัสผ่านแล้ว แต่เข้าสู่ระบบไม่สำเร็จ: ' + e.message }); return; }
      await enterAccounts('ตั้งรหัสผ่านเรียบร้อย ยินดีต้อนรับ');
      return;
    }
    try { await api.signIn(email, form.elements.password.value); } catch (e) { showLoginDemo('login', { email, error: e.message }); return; }
    await enterAccounts('');
  }

  /** เข้าระบบหลังมี session แล้ว: โหลดโปรไฟล์ สิทธิ์ของบทบาท และรายชื่อผู้ใช้ */
  async function enterAccounts(flashText) {
    const api = window.RemoteApi;
    authShell('<div class="card auth-card"><p class="muted">กำลังเข้าสู่ระบบ…</p></div>');
    let meRow;
    try {
      meRow = await api.v2Me(true);
      if (meRow) {
        currentUserId = meRow.id;
        USERS = [profileToUser(meRow)];
        bell.seen = Date.parse(meRow.noticeSeenAt) || 0; // กระดิ่งแจ้งเตือน: เวลาที่อ่านล่าสุด (เก็บที่บัญชีผู้ใช้)
        await loadRemoteRoles();
        await refreshAccounts();
        await loadRemoteMaster(); // ข้อมูลหลักบน Supabase (v2_master)
        await checkSchemaVersion();
        await syncPull(true); // โหลดข้อมูลงบทั้งหมดที่ผู้ใช้เห็น
      }
    } catch (e) {
      if (e && e.code === 'AUTH') { showLoginDemo('login', { error: e.message }); return; }
      authShell('<div class="card auth-card"><h1>เปิดระบบไม่สำเร็จ</h1><div class="alert error">' + esc((e && e.message) || 'เกิดข้อผิดพลาด') + '</div>' +
        '<div class="actions"><button class="btn primary" id="retry">ลองใหม่</button><button class="btn" id="fatalLogout">ออกจากระบบ</button></div></div>');
      document.getElementById('retry').addEventListener('click', () => enterAccounts(flashText));
      document.getElementById('fatalLogout').addEventListener('click', logoutDemo);
      return;
    }
    if (!meRow) {
      authShell('<div class="card auth-card"><h1>บัญชีนี้ใช้งานไม่ได้</h1><p class="muted">ไม่พบบัญชีนี้ในระบบ หรือถูกปิดการใช้งาน กรุณาติดต่อผู้ดูแลระบบ</p>' +
        '<p><strong>' + esc((api.sessionUser() || {}).email || '') + '</strong></p><div class="actions"><button class="btn" id="pendingLogout">ออกจากระบบ</button></div></div>');
      document.getElementById('pendingLogout').addEventListener('click', logoutDemo);
      return;
    }
    accountsReady = true;
    initBell();
    syncStartPolling();
    syncSchedule(); // ผู้ดูแลระบบเข้าครั้งแรก: สร้างเอกสารข้อมูลหลักตั้งต้นบนเซิร์ฟเวอร์
    lastBudgetList = null;
    lastRequestParent = null;
    navStack = [];
    if (flashText) setFlash('success', flashText);
    render();
  }

  function enterDemo(u, flashText) {
    if (!u) return;
    currentUserId = u.id;
    lastBudgetList = null;
    lastRequestParent = null;
    navStack = [];
    try { localStorage.setItem(DB_KEY + '.user', currentUserId); } catch (e) { /* ignore */ }
    if (flashText) setFlash('success', flashText);
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* ignore */ }
    render();
  }

  function logoutDemo() {
    if (AUTH_REMOTE) {
      window.RemoteApi.signOut();
      accountsReady = false;
      USERS = [];
      clearTimeout(sync.timer); clearTimeout(sync.retryTimer);
      sync.docs = new Map(); sync.since = null; sync.inflight = false; sync.again = false;
      db = emptyDb(); // ไม่ทิ้งข้อมูลของผู้ใช้เดิมไว้ในหน่วยความจำ
      syncStatus('idle');
    } else authLog(me(), 'ออกจากระบบ', '');
    currentUserId = '';
    navStack = [];
    try { localStorage.removeItem(DB_KEY + '.user'); } catch (e) { /* ignore */ }
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* ignore */ }
    showLoginDemo('login');
  }

  // ---------------------------------------------------------------- บัญชีของฉัน (โหมดทดลอง)

  function viewAccount() {
    const u = me();
    const row = (k, v) => '<tr><th scope="row">' + k + '</th><td>' + (v ? esc(v) : '<span class="muted">-</span>') + '</td></tr>';
    return '<div class="page-head"><div><h1>บัญชีของฉัน</h1><div class="page-sub">ข้อมูลบัญชีให้ผู้ดูแลระบบแก้ไข — เปลี่ยนรหัสผ่านได้เอง</div></div></div>' + takeFlash() +
      '<section class="card form-section"><div class="section-head"><h2 class="section-title">ข้อมูลบัญชี</h2></div><div class="table-wrap"><table><tbody>' +
      row('ชื่อ', u.name) + row('อีเมล', u.email) + row('ตำแหน่ง', u.title) + (userNeeds(rolesOf(u)).deptMulti ? row(userNeeds(rolesOf(u)).affil ? 'หน่วยงานที่มีสิทธิ์' : 'หน่วยงานที่ช่วยงาน', userScopeClean(u).departments.join(', ')) : '') + row('บริษัทสังกัด', u.company) + (userNeeds(rolesOf(u)).companies ? row('บริษัทที่ดูงบ / งานได้', userScopeClean(u).companies.join(', ') || 'ยังไม่ได้กำหนด — ติดต่อผู้ดูแลระบบ') : '') + row('บทบาท', roleLabel(u)) +
      '</tbody></table></div></section>' +
      (REMOTE ? '' : '<section class="card form-section"><div class="section-head"><h2 class="section-title">เปลี่ยนรหัสผ่าน</h2></div>' +
        (u.pwHash ? '<form id="pwForm" class="form-narrow"><div id="pwMsg"></div>' +
          authField('รหัสผ่านเดิม', 'current', 'password', 'autocomplete="current-password"') +
          authField('รหัสผ่านใหม่', 'next', 'password', 'autocomplete="new-password" minlength="' + PW_MIN + '"') +
          authField('ยืนยันรหัสผ่านใหม่', 'confirm', 'password', 'autocomplete="new-password"') +
          '<p class="muted small-note">อย่างน้อย ' + PW_MIN + ' ตัวอักษร มีทั้งตัวอักษรและตัวเลข · ถ้าลืมรหัสผ่านเดิม ให้ออกจากระบบแล้วแจ้งผู้ดูแลระบบรีเซ็ต</p>' +
          '<div class="actions"><button class="btn primary" type="submit">เปลี่ยนรหัสผ่าน</button></div></form>'
          : '<p class="muted">บัญชีนี้เข้าสู่ระบบด้วยบัญชีตัวอย่าง (ข้ามรหัสผ่าน) จึงยังไม่มีรหัสผ่าน — ออกจากระบบแล้วใช้ "ตั้งรหัสผ่าน" เพื่อกำหนดรหัสผ่านของตัวเอง</p>') + '</section>');
  }
  function bindAccount() {
    const form = document.getElementById('pwForm');
    if (!form) return;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const msg = document.getElementById('pwMsg');
      if (form.elements.next.value !== form.elements.confirm.value) { msg.innerHTML = '<div class="alert error" role="alert">รหัสผ่านใหม่ทั้งสองช่องไม่ตรงกัน</div>'; return; }
      const r = await authChangePassword(me(), form.elements.current.value, form.elements.next.value);
      if (r.error) { msg.innerHTML = '<div class="alert error" role="alert">' + esc(r.message) + '</div>'; return; }
      form.reset();
      msg.innerHTML = '<div class="alert success">เปลี่ยนรหัสผ่านเรียบร้อย</div>';
    });
  }

  // ---------------------------------------------------------------- เข้าสู่ระบบ (โหมด Supabase)

  function authShell(inner) {
    resetTaskNotice();
    document.body.classList.add('auth-screen');
    document.getElementById('app').innerHTML = '<div class="auth-wrap">' + inner + '</div>';
  }

  function showLogin(message) {
    remoteMe = null;
    db = null;
    navStack = [];
    authShell('<div class="card auth-card"><h1>เข้าสู่ระบบ</h1><p class="muted">ระบบขอเบิกใช้งบประมาณ</p>' +
      '<div id="loginError">' + (message ? '<div class="alert error">' + esc(message) + '</div>' : '') + '</div>' +
      '<form id="loginForm"><label class="field"><span>อีเมล</span><input name="email" type="email" autocomplete="username" required></label>' +
      '<label class="field"><span>รหัสผ่าน</span><input name="password" type="password" autocomplete="current-password" required></label>' +
      '<button class="btn primary tall" type="submit">เข้าสู่ระบบ</button></form>' +
      '<p class="muted small-note">บัญชีผู้ใช้สร้างโดยผู้ดูแลระบบ หากเข้าสู่ระบบไม่ได้กรุณาติดต่อฝ่ายการเงิน</p></div>');
    const form = document.getElementById('loginForm');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = form.querySelector('button');
      btn.disabled = true;
      try {
        await window.RemoteApi.signIn(form.elements.email.value.trim(), form.elements.password.value);
      } catch (err) {
        document.getElementById('loginError').innerHTML = '<div class="alert error">' + esc(err.message) + '</div>';
        btn.disabled = false;
        return;
      }
      await enterApp();
    });
    form.elements.email.focus();
  }

  function showPending(meRow) {
    const inactive = meRow && meRow.active === false;
    authShell('<div class="card auth-card"><h1>' + (inactive ? 'บัญชีถูกปิดการใช้งาน' : 'รอผู้ดูแลกำหนดสิทธิ์') + '</h1>' +
      '<p class="muted">' + (inactive
        ? 'บัญชีนี้ถูกปิดการใช้งาน กรุณาติดต่อฝ่ายการเงิน'
        : 'เข้าสู่ระบบสำเร็จ แต่ยังไม่ได้รับสิทธิ์ใช้งาน กรุณาแจ้งฝ่ายการเงินให้กำหนดชื่อและบทบาทให้บัญชีนี้') + '</p>' +
      '<p><strong>' + esc((meRow && meRow.email) || (window.RemoteApi.sessionUser() || {}).email || '') + '</strong></p>' +
      '<div class="actions"><button class="btn primary" id="recheck">ตรวจสอบอีกครั้ง</button><button class="btn" id="pendingLogout">ออกจากระบบ</button></div></div>');
    document.getElementById('recheck').addEventListener('click', enterApp);
    document.getElementById('pendingLogout').addEventListener('click', logout);
  }

  function showFatal(message) {
    authShell('<div class="card auth-card"><h1>เปิดระบบไม่สำเร็จ</h1><div class="alert error">' + esc(message) + '</div>' +
      '<div class="actions"><button class="btn primary" id="retry">ลองใหม่</button><button class="btn" id="fatalLogout">ออกจากระบบ</button></div></div>');
    document.getElementById('retry').addEventListener('click', enterApp);
    document.getElementById('fatalLogout').addEventListener('click', logout);
  }

  /** ออกจากระบบเมื่อหมดเวลาเข้าใช้งาน (session หมดอายุ) */
  function signedOut(message) {
    window.RemoteApi.signOut();
    showLogin(message);
  }

  async function logout() {
    if (!REMOTE) { logoutDemo(); return; }
    await window.RemoteApi.signOut();
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* ignore */ }
    showLogin();
  }

  async function enterApp() {
    authShell('<div class="card auth-card"><p class="muted">กำลังเข้าสู่ระบบ…</p></div>');
    let meRow;
    try {
      meRow = await window.RemoteApi.me();
      if (meRow && meRow.active && meRow.role) await reloadRemote();
    } catch (e) {
      if (e && e.code === 'AUTH') showLogin(e.message); else showFatal((e && e.message) || 'เกิดข้อผิดพลาด');
      return;
    }
    if (!meRow || !meRow.active || !meRow.role) { showPending(meRow); return; }
    document.body.classList.remove('auth-screen');
    renderUserButton();
    initUserMenu();
    startPolling();
    render();
  }

  // โหลดข้อมูลใหม่เป็นระยะ (และเมื่อกลับมาที่แท็บ) เพื่อให้เห็นงานที่คนอื่นทำ — ข้ามเมื่อกำลังกรอกฟอร์ม
  let pollTimer = null;
  async function silentRefresh() {
    if (!REMOTE || !remoteMe || document.visibilityState !== 'visible' || isFormHash(location.hash || '')) return;
    const ae = document.activeElement;
    if (ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) && document.getElementById('app').contains(ae)) return;
    const before = remoteSnapshot;
    try {
      await reloadRemote();
    } catch (e) {
      if (e && e.code === 'AUTH') signedOut('หมดเวลาเข้าใช้งาน กรุณาเข้าสู่ระบบใหม่');
      return;
    }
    if (remoteSnapshot !== before) {
      const y = window.scrollY;
      render();
      window.scrollTo(0, y);
    }
  }
  function startPolling() {
    if (pollTimer) return;
    pollTimer = setInterval(silentRefresh, 60000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') silentRefresh(); });
  }

  let userMenuReady = false;

  // ---------------------------------------------------------------- Dropdown ที่ค้นหาได้
  /**
   * <select> ที่มีตัวเลือกมาก (ตั้งแต่ SEARCH_SELECT_MIN รายการ) กดแล้วเปิดกล่องค้นหา + รายการ แทนรายการยาวของเบราว์เซอร์
   * ตัว <select> เดิมยังอยู่ในหน้า (หน้าตา / ค่า / เหตุการณ์ change เหมือนเดิม) — เลือกแล้วตั้งค่าและยิง change ให้
   * ใช้ตัวเดียวทั้งระบบ (event delegation) · ไม่ใช้กับ select หลายค่า / select ที่ปิดอยู่ / select ที่ใส่ data-native
   */
  const SEARCH_SELECT_MIN = 8;
  function initSearchSelect() {
    let pop = null; let cur = null; let activeIdx = -1;
    const eligible = (el) => el && el.tagName === 'SELECT' && !el.multiple && !el.disabled && !el.hasAttribute('data-native') && el.options.length >= SEARCH_SELECT_MIN;
    const norm = (t) => String(t || '').toLowerCase().replace(/\s+/g, '');
    const rows = () => (pop ? Array.from(pop.querySelectorAll('.ss-opt:not(.ss-off)')) : []);
    function close(refocus) {
      if (!pop) return;
      const sel = cur;
      pop.remove(); pop = null; cur = null; activeIdx = -1;
      if (sel) sel.setAttribute('aria-expanded', 'false');
      if (refocus && sel && sel.isConnected) sel.focus();
    }
    function setActive(i, scroll) {
      const list = rows();
      if (!list.length) { activeIdx = -1; return; }
      activeIdx = (i + list.length) % list.length;
      list.forEach((li, k) => li.classList.toggle('active', k === activeIdx));
      if (scroll) list[activeIdx].scrollIntoView({ block: 'nearest' });
    }
    function choose(idx) {
      const sel = cur;
      if (!sel) return;
      const changed = sel.selectedIndex !== idx;
      sel.selectedIndex = idx;
      close(true);
      if (changed) {
        sel.dispatchEvent(new Event('input', { bubbles: true }));
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
    function fill(q) {
      const key = norm(q);
      const list = pop.querySelector('.ss-list');
      list.innerHTML = '';
      let shown = 0; let group = null; let groupEl = null;
      Array.from(cur.options).forEach((o, i) => {
        const g = o.parentElement && o.parentElement.tagName === 'OPTGROUP' ? o.parentElement : null;
        if (key && !norm(o.textContent).includes(key)) return;
        if (g && g !== group) { groupEl = document.createElement('li'); groupEl.className = 'ss-group'; groupEl.textContent = g.label; list.appendChild(groupEl); }
        group = g;
        const li = document.createElement('li');
        li.className = 'ss-opt' + (o.disabled ? ' ss-off' : '') + (i === cur.selectedIndex ? ' selected' : '');
        li.setAttribute('role', 'option');
        li.dataset.idx = String(i);
        li.textContent = o.textContent || '\u00a0';
        if (i === cur.selectedIndex) li.setAttribute('aria-selected', 'true');
        list.appendChild(li);
        shown += 1;
      });
      if (!shown) { const li = document.createElement('li'); li.className = 'ss-empty'; li.textContent = 'ไม่พบรายการ'; list.appendChild(li); }
      const items = rows();
      const selIdx = items.findIndex((li) => li.classList.contains('selected'));
      setActive(key ? 0 : selIdx >= 0 ? selIdx : 0, true);
    }
    function place() {
      if (!pop || !cur) return;
      const r = cur.getBoundingClientRect();
      const width = Math.max(r.width, 240);
      const left = Math.min(Math.max(8, r.left), Math.max(8, window.innerWidth - width - 8));
      const below = window.innerHeight - r.bottom;
      pop.style.width = width + 'px';
      pop.style.left = left + 'px';
      const h = pop.offsetHeight;
      if (below < h + 12 && r.top > below) { pop.style.top = Math.max(8, r.top - h - 4) + 'px'; } else { pop.style.top = (r.bottom + 4) + 'px'; }
    }
    function open(sel) {
      if (pop) close(false);
      cur = sel;
      sel.focus({ preventScroll: true });
      sel.setAttribute('aria-expanded', 'true');
      pop = document.createElement('div');
      pop.className = 'ss-pop no-print';
      pop.innerHTML = '<input class="ss-search" type="search" placeholder="พิมพ์ค้นหา…" aria-label="ค้นหาในรายการ" autocomplete="off"><ul class="ss-list" role="listbox"></ul>';
      document.body.appendChild(pop);
      fill('');
      place();
      const input = pop.querySelector('.ss-search');
      input.addEventListener('input', () => { fill(input.value); place(); });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); setActive(activeIdx + 1, true); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(activeIdx - 1, true); }
        else if (e.key === 'Enter') { e.preventDefault(); const li = rows()[activeIdx]; if (li) choose(Number(li.dataset.idx)); }
        else if (e.key === 'Escape') { e.preventDefault(); close(true); }
        else if (e.key === 'Tab') close(false);
      });
      pop.addEventListener('mousedown', (e) => { if (e.target !== input) e.preventDefault(); });
      pop.addEventListener('click', (e) => { const li = e.target.closest('.ss-opt'); if (li && !li.classList.contains('ss-off')) choose(Number(li.dataset.idx)); });
      pop.addEventListener('mousemove', (e) => { const li = e.target.closest('.ss-opt'); if (li) { const k = rows().indexOf(li); if (k >= 0 && k !== activeIdx) setActive(k, false); } });
      input.focus();
    }
    document.addEventListener('mousedown', (e) => {
      const t = e.target;
      if (pop && !pop.contains(t)) {
        const same = t === cur;
        close(false);
        if (same) { e.preventDefault(); return; }
      }
      if (!pop && eligible(t) && e.button === 0) { e.preventDefault(); open(t); }
    }, true);
    document.addEventListener('keydown', (e) => {
      const t = e.target;
      if (pop || !eligible(t) || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); open(t); }
    }, true);
    window.addEventListener('resize', () => close(false));
    window.addEventListener('hashchange', () => close(false));
    window.addEventListener('scroll', (e) => { if (!pop || pop.contains(e.target)) return; if (!cur || !cur.isConnected) close(false); else place(); }, true);
  }

  // ---- ช่องรหัสผ่าน: ปุ่มรูปตาแสดง / ซ่อนรหัสที่พิมพ์ — ใส่ให้ทุกช่อง type=password อัตโนมัติ (หน้าเข้าสู่ระบบ ตั้ง / เปลี่ยน / รีเซ็ตรหัสผ่าน)
  const ICON_EYE = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';
  const ICON_EYE_OFF = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M4 4l16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
  function enhancePasswordInputs(root) {
    if (!root || !root.querySelectorAll) return;
    const list = root.matches && root.matches('input[type="password"]') ? [root] : Array.from(root.querySelectorAll('input[type="password"]'));
    list.forEach((inp) => {
      if (inp.dataset.pw) return;
      inp.dataset.pw = '1';
      const wrap = document.createElement('span');
      wrap.className = 'pw-wrap';
      inp.parentNode.insertBefore(wrap, inp);
      wrap.appendChild(inp);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pw-toggle';
      btn.setAttribute('aria-label', 'แสดงรหัสผ่าน');
      btn.setAttribute('aria-pressed', 'false');
      btn.title = 'แสดงรหัสผ่าน';
      btn.innerHTML = ICON_EYE;
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        const show = inp.type === 'password';
        inp.type = show ? 'text' : 'password';
        btn.innerHTML = show ? ICON_EYE_OFF : ICON_EYE;
        btn.setAttribute('aria-label', show ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน');
        btn.title = show ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน';
        btn.setAttribute('aria-pressed', String(show));
        inp.focus();
      });
      wrap.appendChild(btn);
    });
  }
  function watchPasswordInputs() {
    enhancePasswordInputs(document.body);
    new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => { if (n.nodeType === 1) enhancePasswordInputs(n); })))
      .observe(document.body, { childList: true, subtree: true });
  }

  // ---- ช่องตัวเลข: แสดงเครื่องหมาย , คั่นหลักพันระหว่างพิมพ์ (ทุกช่อง input[type=number] ยกเว้นปี) — โค้ดเดิมอ่าน .value ได้เลขล้วนเหมือนเดิม
  const NUM_PLAIN = ['fiscalYear']; // ช่องที่ไม่ใช่จำนวนเงิน (ปี พ.ศ./ค.ศ.) ไม่ใส่ ,
  const NUM_VALUE = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  /** จัดรูปข้อความตัวเลข: เก็บเฉพาะตัวเลข จุดทศนิยม (และ - เมื่ออนุญาต) แล้วใส่ , ทุก 3 หลักของส่วนจำนวนเต็ม */
  function fmtNumText(v, allowNeg) {
    let t = String(v == null ? '' : v).replace(/,/g, '');
    const neg = allowNeg && /^\s*-/.test(t);
    t = t.replace(/[^\d.]/g, '');
    const dot = t.indexOf('.');
    let int = dot < 0 ? t : t.slice(0, dot);
    const dec = dot < 0 ? '' : t.slice(dot + 1).replace(/\./g, '');
    int = int.replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (neg ? '-' : '') + (dot < 0 && !int ? '' : int || '0') + (dot < 0 ? '' : '.' + dec);
  }
  /** แทนที่การตรวจ min / max / step ของ input[type=number] (ช่องที่เป็นข้อความแล้วไม่มีให้) */
  function checkNumInput(el) {
    const raw = NUM_VALUE.get.call(el).replace(/,/g, '');
    let msg = '';
    if (raw !== '') {
      const n = Number(raw), min = el.getAttribute('min'), max = el.getAttribute('max'), step = el.getAttribute('step');
      if (!isFinite(n)) msg = 'กรอกเป็นตัวเลข';
      else if (min !== null && n < Number(min)) msg = 'ค่าต้องไม่น้อยกว่า ' + min;
      else if (max !== null && n > Number(max)) msg = 'ค่าต้องไม่เกิน ' + max;
      else if (step && step !== 'any' && Number(step) > 0) {
        const r = (n - Number(min || 0)) / Number(step);
        if (Math.abs(r - Math.round(r)) > 1e-4) msg = 'ทศนิยมได้ไม่เกิน ' + (String(step).split('.')[1] || '').length + ' ตำแหน่ง';
      }
    }
    el.setCustomValidity(msg);
  }
  function enhanceNumberInputs(root) {
    if (!root || !root.querySelectorAll) return;
    const list = root.matches && root.matches('input[type="number"]') ? [root] : Array.from(root.querySelectorAll('input[type="number"]'));
    list.forEach((el) => {
      if (el.dataset.numFmt || NUM_PLAIN.includes(el.name)) return;
      const allowNeg = el.getAttribute('min') !== null && Number(el.getAttribute('min')) < 0;
      const init = el.value;
      el.dataset.numFmt = '1';
      el.type = 'text';
      el.setAttribute('inputmode', 'decimal');
      el.setAttribute('autocomplete', 'off');
      Object.defineProperty(el, 'value', { configurable: true,
        get() { return NUM_VALUE.get.call(this).replace(/,/g, ''); },
        set(v) { NUM_VALUE.set.call(this, fmtNumText(v, allowNeg)); checkNumInput(this); } });
      el.value = init;
      el.addEventListener('input', () => {
        const raw = NUM_VALUE.get.call(el);
        const f = fmtNumText(raw, allowNeg);
        if (f !== raw) {
          const keep = raw.slice(0, el.selectionStart == null ? raw.length : el.selectionStart).replace(/[^\d.\-]/g, '').length;
          NUM_VALUE.set.call(el, f);
          let n = 0, i = 0;
          for (; i < f.length && n < keep; i++) if (/[\d.\-]/.test(f[i])) n++;
          try { el.setSelectionRange(i, i); } catch (e) { /* ช่องไม่รองรับ */ }
        }
        checkNumInput(el);
      });
      el.addEventListener('focus', () => { try { el.select(); } catch (e) { /* ไม่รองรับ */ } });
    });
  }
  function watchNumberInputs() {
    enhanceNumberInputs(document.body);
    new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => { if (n.nodeType === 1) enhanceNumberInputs(n); })))
      .observe(document.body, { childList: true, subtree: true });
  }

  function init() {
    watchPasswordInputs();
    watchNumberInputs();
    if (AUTH_REMOTE) db = emptyDb(); else if (!REMOTE) db = load(); // โหมด Supabase: ข้อมูลโหลดจากเซิร์ฟเวอร์หลังล็อกอิน (ไม่ใช้ localStorage)
    if (AUTH_REMOTE) { const note = document.querySelector('.sidebar-note'); if (note) note.textContent = 'ข้อมูลเก็บบนเซิร์ฟเวอร์ — ทุกคนเห็นข้อมูลเดียวกันตามสิทธิ์และบริษัทของตน · ตอนนี้เป็นช่วงทดสอบ'; }
    checkForUpdate();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') checkForUpdate();
    });
    // โหมด Supabase: กลับมาที่แท็บแล้วโหลดข้อมูลหลักล่าสุด (คนอื่นอาจแก้ไว้) — ถ้าเปลี่ยนและไม่ได้กรอกฟอร์มอยู่ ให้วาดหน้าใหม่
    if (AUTH_REMOTE) {
      document.addEventListener('visibilitychange', async () => {
        if (document.visibilityState !== 'visible' || !accountsReady || !window.RemoteApi.hasSession()) return;
        let changed = false;
        try { changed = await loadRemoteMaster(); } catch (e) { return; }
        const ae = document.activeElement;
        const typing = ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) && document.getElementById('app').contains(ae);
        if (changed && !typing && !isFormHash(location.hash || '')) { const y = window.scrollY; render(); window.scrollTo(0, y); }
      });
    }
    if (REMOTE) {
      document.body.classList.add('remote');
      const note = document.querySelector('.sidebar-note');
      if (note) note.textContent = 'ข้อมูลเก็บบนเซิร์ฟเวอร์ — ทุกคนในองค์กรเห็นข้อมูลเดียวกันตามสิทธิ์ของบทบาท';
    }
    const toggle = document.getElementById('menuToggle');
    const backdrop = document.createElement('div');
    backdrop.className = 'backdrop no-print';
    document.body.appendChild(backdrop);
    const setNav = (open) => {
      document.body.classList.toggle('nav-open', open);
      toggle.setAttribute('aria-expanded', String(open));
    };
    toggle.addEventListener('click', () => setNav(!document.body.classList.contains('nav-open')));
    backdrop.addEventListener('click', () => setNav(false));
    window.addEventListener('hashchange', render);
    initSearchSelect();
    if (AUTH_REMOTE) {
      document.body.classList.add('auth-screen');
      if (window.RemoteApi.hasSession()) enterAccounts('');
      else showLoginDemo('login');
    } else if (REMOTE) {
      document.body.classList.add('auth-screen');
      if (window.RemoteApi.hasSession()) enterApp(); else showLogin();
    } else {
      render();
    }
  }

  init();
})();
