/*
 * ทดสอบเฟส 2 (ข้อมูลหลักบนเซิร์ฟเวอร์) ทั้งระบบ: หน้าเว็บจริง (Playwright) ↔ Supabase จำลอง (fake-supabase.js) ↔ Postgres จริง
 *
 *   createdb sp && psql -d sp -f shim.sql -f ../schema_v2.sql
 *   PGHOST=/tmp/pgtest PGPORT=5544 PGUSER=postgres node web_master.js
 */
const path = require('path');
const { chromium } = require('playwright');
const { startFake } = require('./fake-supabase');

const PAGE = 'file://' + path.resolve(__dirname, '../../index.html');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass += 1; else { fail += 1; console.log('FAIL', m); } };

(async () => {
  const fake = await startFake({ database: process.env.PGDATABASE || 'sp' });
  const sql = (q, params) => fake.admin('sql', { sql: q, params });
  await sql('truncate public.v2_master, public.v2_master_history');
  await sql('delete from public.v2_profiles');
  await sql('delete from auth.users');   // shim ไม่มี unique ที่อีเมล — ล้างก่อนเพื่อรันซ้ำได้
  const mk = async (email, name, role) => {
    const u = await fake.admin('user', { email, password: 'Passw0rd1' });
    await sql("insert into public.v2_profiles (id, email, name, role, companies, password_set_at) values ($1, $2, $3, $4, '{PBI,PCC}', now())", [u.id, email, name, role]);
    return u.id;
  };
  await mk('admin1@example.com', 'แอดมิน หนึ่ง', 'admin');
  await mk('admin2@example.com', 'แอดมิน สอง', 'admin');
  await mk('biz@example.com', 'ผู้ขอ', 'business');

  const browser = await chromium.launch();
  const open = async (email) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.addInitScript((cfg) => { window.PROCUREMENT_CONFIG = cfg; }, { supabaseUrl: fake.url, supabaseAnonKey: fake.anonKey });
    const p = await ctx.newPage();
    p.setDefaultTimeout(5000);
    p.errs = []; p.on('pageerror', (e) => p.errs.push(e.message)); p.on('dialog', (d) => d.accept());
    await p.goto(PAGE);
    await p.fill('[name=email]', email); await p.fill('[name=password]', 'Passw0rd1');
    await p.click('#authForm button[type=submit]');
    await p.waitForSelector('#userBtn', { state: 'visible' });
    await p.waitForTimeout(500);
    return p;
  };
  // หน่วยงาน = รหัส + ชื่อเต็ม (ตารางแยกที่ #/master/departments · ไม่ผูกกับบริษัท): กด "+ เพิ่ม" แล้วพิมพ์รหัส (ช่องใหม่ได้ focus เอง) + ชื่อเต็ม
  const addDept = async (p, code, name) => { await p.click('.master-form [data-m-add]'); await p.keyboard.type(code); await p.locator('.master-form tbody tr:last-child input[data-k=name]').fill(name || ''); };
  const go = async (p, h) => { await p.evaluate((x) => { location.hash = x; }, h); await p.waitForTimeout(400); };
  const keys = async () => (await sql('select key from public.v2_master order by key')).map((r) => r.key);
  const items = async (k) => (await sql('select items from public.v2_master where key = $1', [k]))[0].items;

  // ---- Admin คนแรกเข้าระบบ: บันทึกค่าตั้งต้นขึ้นเซิร์ฟเวอร์ (ครั้งเดียว)
  const a1 = await open('admin1@example.com');
  const ks = await keys();
  ok(['companies', 'departments', 'investGroups', 'listGroups', 'priorityGroups', 'suppliers'].every((k) => ks.includes(k)), 'admin login seeds all master keys: ' + ks.join());
  ok((await items('companies')).some((c) => c.code === 'PBI'), 'seeded companies include PBI');
  const hist0 = (await sql('select count(*)::int n from public.v2_master_history'))[0].n;
  ok(hist0 === 6, 'history has 6 seed rows: ' + hist0);

  // ---- Admin แก้หน่วยงาน → ขึ้นเซิร์ฟเวอร์ (รหัส + ชื่อเต็ม · ไม่มีบริษัท)
  await go(a1, '#/master/departments');
  ok(!!(await a1.$('.alert.info')) && !(await a1.$('.alert.error')), 'master page shows server-backed notice');
  ok(!(await a1.$('.master-form select[data-k=company]')) && /รหัสหน่วยงาน/.test(await a1.textContent('.master-form thead')) && /ชื่อหน่วยงาน/.test(await a1.textContent('.master-form thead')), 'departments page: code + full name columns, no company');
  await addDept(a1, 'DEP-NEW', 'ฝ่ายใหม่ (เฟส 2)');
  await a1.click('.master-form button[type=submit]'); await a1.waitForTimeout(700);
  ok((await items('departments')).some((d) => d.code === 'DEP-NEW' && d.name === 'ฝ่ายใหม่ (เฟส 2)' && d.company === undefined), 'department saved on server as {code, name} (no company)');
  await go(a1, '#/master/departments');
  ok((await a1.$$eval('.master-form tbody tr input[data-k=code]', (x) => x.filter((i) => i.value === 'DEP-NEW' && i.readOnly).length)) === 1, 'saved department code is locked');
  ok(/บันทึกหน่วยงานแล้ว|บันทึก/.test(await a1.textContent('#app')), 'success flash');

  // ---- ผู้ใช้อื่นเห็นค่าที่ Admin บันทึก (เครื่อง/เบราว์เซอร์คนละ context)
  // หน่วยงานในฟอร์มงบ = ทุกหน่วยงานในข้อมูลหลัก (Admin เพิ่ม — Admin ตั้งให้ผู้ขอจากหน่วยงานที่เพิ่งบันทึกในข้อมูลหลัก)
  await sql("update public.v2_profiles set departments = array['DEP-NEW'], company = 'PBI' where lower(email) = 'biz@example.com'");
  const biz = await open('biz@example.com');
  await go(biz, '#/budget/new');
  const opts = await biz.$$eval('[name=department] option', (o) => o.map((x) => x.value));
  ok(opts.length === 1 && opts[0] === 'DEP-NEW', 'business budget form offers only the departments the owner was granted (auto-selected): ' + opts.join('|'));
  const label = await biz.$eval('[name=department] option[value="DEP-NEW"]', (o) => o.textContent.trim());
  ok(label === 'DEP-NEW — ฝ่ายใหม่ (เฟส 2)', 'department option shows "code — full name": ' + label);
  await go(biz, '#/master/companies');
  ok(/ไม่มีสิทธิ์จัดการข้อมูลหลัก/.test(await biz.textContent('#app')), 'business cannot open master page');

  // ---- บันทึกทับกัน: Admin2 แก้ก่อน → Admin1 บันทึกด้วยค่าเก่าถูกปฏิเสธ
  const a2 = await open('admin2@example.com');
  await go(a2, '#/master/departments');
  await addDept(a2, 'ADM2', 'โดย Admin2');
  await a2.click('.master-form button[type=submit]'); await a2.waitForTimeout(700);
  await go(a1, '#/master/departments');
  await a1.evaluate(() => { window.__stale = true; });
  await addDept(a1, 'ADM1', 'โดย Admin1');   // a1 ยังอยู่หน้าเดิมที่โหลดค่าเก่าไว้ (ก่อน Admin2 บันทึก)
  await a1.click('.master-form button[type=submit]'); await a1.waitForTimeout(900);
  const txt = await a1.textContent('#app');
  ok(/มีผู้อื่นแก้ข้อมูลหลักนี้ไปก่อน/.test(txt), 'stale save rejected with message');
  const deps = (await items('departments')).map((d) => d.code);
  ok(deps.includes('ADM2') && !deps.includes('ADM1'), 'server keeps the other admin change: ' + deps.join('|'));
  ok((await a1.$$eval('.master-form input[data-k=code]', (x) => x.map((i) => i.value))).includes('ADM2'), 'page reloaded with the latest list');
  // แก้ซ้ำหลังเห็นค่าล่าสุดได้
  await addDept(a1, 'ADM1', 'โดย Admin1');
  await a1.click('.master-form button[type=submit]'); await a1.waitForTimeout(700);
  ok((await items('departments')).some((d) => d.code === 'ADM1'), 'second attempt saves');
  // แก้ชื่อเต็มของหน่วยงานที่ผู้ใช้สังกัดอยู่ได้ · ลบไม่ได้ · รหัสซ้ำไม่ได้
  await go(a1, '#/master/departments');
  await a1.fill('.master-form tbody tr:has(input[data-k=code][value="DEP-NEW"]) input[data-k=name]', 'ฝ่ายใหม่ ชื่อแก้แล้ว');
  await a1.click('.master-form button[type=submit]'); await a1.waitForTimeout(700);
  ok((await items('departments')).some((d) => d.code === 'DEP-NEW' && d.name === 'ฝ่ายใหม่ ชื่อแก้แล้ว'), 'full name editable even when the code is in use');
  await go(a1, '#/master/departments');
  a1.once('dialog', (d) => d.accept());
  await a1.click('.master-form tbody tr:has(input[data-k=code][value="DEP-NEW"]) [data-m-remove]'); await a1.waitForTimeout(300);
  // (หน้าเว็บของ a1 โหลดรายชื่อผู้ใช้ก่อนที่ผู้ใช้จะถูกกำหนดหน่วยงาน จึงยังลบแถวได้ — ฐานข้อมูลเป็นด่านสุดท้ายที่ปฏิเสธ)
  await a1.click('.master-form button[type=submit]'); await a1.waitForTimeout(800);
  ok((await items('departments')).some((d) => d.code === 'DEP-NEW') && /ไม่ได้ — ถูกใช้อยู่/.test(await a1.textContent('#app')), 'department used by a user cannot be removed (server refuses)');
  await go(a1, '#/master/departments');
  await addDept(a1, 'adm1', 'ซ้ำรหัส');
  await a1.click('.master-form button[type=submit]'); await a1.waitForTimeout(500);
  ok(/ซ้ำกัน/.test(await a1.textContent('#app')), 'duplicate department code is rejected');

  // ---- เปลี่ยนชื่อบริษัท / ลบ: ส่งขึ้นเซิร์ฟเวอร์ และ business เห็นเมื่อโหลดใหม่
  await go(a1, '#/master/companies');
  await a1.fill('.master-form tbody tr:first-child input[data-k=name]', 'ชื่อบริษัทใหม่');
  await a1.click('.master-form button[type=submit]'); await a1.waitForTimeout(700);
  ok((await items('companies'))[0].name === 'ชื่อบริษัทใหม่', 'company rename saved on server');
  await biz.reload(); await biz.waitForTimeout(800);
  await go(biz, '#/budget/new');
  ok((await biz.textContent('#app')).includes('ชื่อบริษัทใหม่'), 'business sees the renamed company after reload');

  // ---- ไม่มีฟังก์ชันบนเซิร์ฟเวอร์ (ยังไม่ได้รันสคริปต์) / ออฟไลน์ → ระบบยังเปิดได้ แต่บันทึกไม่ได้
  await sql('alter function public.v2_master_get() rename to v2_master_get_off');
  const a3 = await open('admin1@example.com');
  await go(a3, '#/master/suppliers');
  ok(!!(await a3.$('.alert.error')) && /เชื่อมข้อมูลหลักกับเซิร์ฟเวอร์ไม่ได้/.test(await a3.textContent('#app')), 'server master unavailable → clear error, app still opens');
  await a3.click('[data-m-add]');
  await a3.fill('.master-form tbody tr:last-child input[data-k=name]', 'ไม่ควรบันทึก');
  await a3.click('.master-form button[type=submit]'); await a3.waitForTimeout(700);
  ok(!(await items('suppliers')).some((s) => s.name === 'ไม่ควรบันทึก'), 'nothing saved while server master unavailable');
  await sql('alter function public.v2_master_get_off() rename to v2_master_get');

  const errs = [].concat(a1.errs, a2.errs, a3.errs, biz.errs);
  ok(errs.length === 0, 'page errors: ' + errs.join(' | '));
  console.log('pass', pass, 'fail', fail);
  await browser.close();
  await fake.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
