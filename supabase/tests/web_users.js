/*
 * ทดสอบหน่วยงาน/ผู้ใช้/ฟอร์มงบ (หน้าเว็บจริง ↔ Supabase จำลอง ↔ Postgres): หน่วยงานต้องมีบริษัท · ฟอร์มผู้ใช้ตามบทบาท (Business 1 หน่วยงาน · ธุรการหลายหน่วยงาน · ผู้คุมงบบริษัทที่รับผิดชอบ) · ฟอร์มงบใช้หน่วยงานของเจ้าของ · ธุรการสร้างงบไม่ได้
 *   PGDATABASE=sp node web_users.js   (ฐานข้อมูล sp ต้องรัน shim.sql + schema_v2.sql + schema_v2b.sql แล้ว)
 */
const T = __dirname + '/';

const { chromium } = require('playwright');
const { startFake } = require(T + 'fake-supabase');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
(async () => {
  const fake = await startFake({ database: process.env.PGDATABASE || 'sp' });
  const sql = (q, p) => fake.admin('sql', { sql: q, params: p });
  await sql('truncate public.v2_master, public.v2_master_history, public.v2_docs, public.v2_log, public.v2_counters');
  await sql('delete from public.v2_profiles'); await sql('delete from auth.users');
  const mk = async (email, name, role, extra) => { const u = await fake.admin('user', { email, password: 'Passw0rd1' });
    await sql("insert into public.v2_profiles (id,email,name,role,companies,company,departments,password_set_at) values ($1,$2,$3,$4,$5,$6,$7,now())", [u.id, email, name, role, (extra && extra.companies) || '{}', (extra && extra.company) || '', (extra && extra.departments) || '{}']); return u.id; };
  await mk('admin1@example.com', 'แอดมิน', 'admin');
  const bizId = await mk('biz@example.com', 'ผู้ขอ', 'business', { company: 'PBI', departments: '{PBI101}' });
  const astId = await mk('ast@example.com', 'ธุรการ', 'assistant', { companies: '{PBI}' });
  const ctlId = await mk('ctl@example.com', 'ผู้คุมงบ', 'controller', { companies: '{PBI}' });
  const b = await chromium.launch();
  const open = async (email) => { const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.addInitScript((c) => { window.PROCUREMENT_CONFIG = c; }, { supabaseUrl: fake.url, supabaseAnonKey: fake.anonKey });
    const p = await ctx.newPage(); p.setDefaultTimeout(5000); p.on('pageerror', e => console.log('PAGEERR', e.message)); p.on('dialog', d => d.accept());
    await p.goto('file://' + require('path').resolve(__dirname, '../../index.html') + '');
    await p.fill('[name=email]', email); await p.fill('[name=password]', 'Passw0rd1');
    await p.click('#authForm button[type=submit]'); await p.waitForSelector('#userBtn', { state: 'visible' }); await p.waitForTimeout(700); return p; };
  const go = async (p, h) => { await p.evaluate((x) => { location.hash = x; }, h); await p.waitForTimeout(600); };
  const a = await open('admin1@example.com');

  // ---- ข้อมูลหลัก: บริษัท / หน่วยงาน แยกหน้ากัน (หน่วยงาน = รหัส + ชื่อเต็ม ไม่ผูกกับบริษัท)
  await go(a, '#/master/companies');
  ok(!!(await a.$('#nav a[href="#/master/departments"]')) && !(await a.$('.master-form tr.dept-row')) && !(await a.$('.master-form select[data-k=company]')), 'separate department menu; companies page has no department rows');
  // รุ่นเดิมเก็บหน่วยงานเป็น { name, company } → แปลงเป็นรหัส (ชื่อเต็มว่าง ไม่มีบริษัท)
  const items = (await sql("select items from public.v2_master where key='departments'"))[0].items;
  ok(items.length >= 5 && items.every((d) => d.code && d.name === '' && d.company === undefined), 'default departments stored as {code, name:""} without company: ' + JSON.stringify(items.slice(0, 2)));
  // เพิ่มบริษัทใหม่ (ไม่มีหน่วยงานใต้บริษัทแล้ว)
  await a.click('.master-form [data-m-add]'); await a.keyboard.type('NEWCO');
  await a.locator('.master-form tbody tr:last-child input[data-k=name]').fill('บริษัทใหม่');
  await a.click('.master-form button[type=submit]'); await a.waitForTimeout(1000);
  const cos = (await sql("select items from public.v2_master where key='companies'"))[0].items;
  ok(cos.some((c) => c.code === 'NEWCO' && c.name === 'บริษัทใหม่'), 'new company saved');
  // รหัสบริษัทแก้ไม่ได้หลังสร้าง · ลบบริษัทที่ไม่มีใครใช้ได้
  await go(a, '#/master/companies');
  ok(await a.$eval('.master-form tbody tr:has(input[data-k=code][value=NEWCO]) input[data-k=code]', (e) => e.readOnly), 'company code is locked after it is saved');
  await a.locator('.master-form tbody tr', { has: a.locator('input[data-k=code][value=NEWCO]') }).locator('[data-m-remove]').click();
  await a.click('.master-form button[type=submit]'); await a.waitForTimeout(1000);
  ok(!(await sql("select items from public.v2_master where key='companies'"))[0].items.some((c) => c.code === 'NEWCO'), 'unused company removed');
  // หน่วยงาน: เพิ่มรหัส + ชื่อเต็ม · รหัสแก้ไม่ได้หลังสร้าง
  await go(a, '#/master/departments');
  await a.click('.master-form [data-m-add]'); await a.keyboard.type('DEP-X');
  await a.locator('.master-form tbody tr:last-child input[data-k=name]').fill('หน่วยงานเอ็กซ์');
  await a.click('.master-form button[type=submit]'); await a.waitForTimeout(1000);
  const ds2 = (await sql("select items from public.v2_master where key='departments'"))[0].items;
  ok(ds2.some((d) => d.code === 'DEP-X' && d.name === 'หน่วยงานเอ็กซ์' && d.company === undefined), 'new department saved with code + full name');
  await go(a, '#/master/departments');
  ok(await a.$eval('.master-form tbody tr:has(input[data-k=code][value="DEP-X"]) input[data-k=code]', (e) => e.readOnly), 'department code is locked after it is saved');

  // ---- ผู้ใช้: Business = บริษัทสังกัด (ไม่บังคับ) + บริษัทที่มีสิทธิ์ (หลายอัน) + หน่วยงานที่มีสิทธิ์ (หลายอัน)
  const openUser = async (pg, id) => { await pg.click('tr[data-uid="' + id + '"] [data-row-menu]'); await pg.click('#rowMenu [data-user-edit]'); };
  await go(a, '#/admin');
  // ---- ท้ายแถว = ปุ่มจุดสามจุด → เมนู แก้ไข / รีเซ็ตรหัสผ่าน / ปิดใช้งาน (เมนูลอย ไม่ถูกตัดโดยกรอบตาราง)
  ok(!(await a.$('#userTable [data-user-edit], #userTable [data-user-reset], #userTable [data-user-toggle]')) && (await a.$$('#userTable [data-row-menu]')).length === 4, 'row actions collapsed into one dots button per row');
  const adminRow = await a.$eval('#userTable tbody tr[data-uid]', (tr) => tr.dataset.uid);
  ok(await a.$eval('#rowMenu', (e) => e.hidden), 'menu closed by default');
  await a.click('#userTable tr[data-uid="' + bizId + '"] [data-row-menu]');
  const menuItems = await a.$$eval('#rowMenu button', (e) => e.map((x) => x.textContent.trim() + (x.disabled ? '(off)' : '')));
  ok(JSON.stringify(menuItems) === '["แก้ไข","รีเซ็ตรหัสผ่าน","ปิดใช้งาน"]', 'menu items: ' + menuItems.join(' | '));
  const box = await a.$eval('#rowMenu', (e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; });
  ok(box, 'menu stays inside the window');
  await a.keyboard.press('Escape');
  ok(await a.$eval('#rowMenu', (e) => e.hidden), 'Esc closes the menu');
  await a.click('#userTable tr[data-uid="' + bizId + '"] [data-row-menu]');
  await a.click('h1, .page-head'); await a.waitForTimeout(100);
  ok(await a.$eval('#rowMenu', (e) => e.hidden), 'clicking outside closes the menu');
  // บัญชีตัวเอง: ปิดใช้งานไม่ได้
  await a.click('#userTable tr[data-uid="' + (await a.$$eval('#userTable tbody tr[data-uid]', (r) => r.map((x) => x.dataset.uid)))[0] + '"] [data-row-menu]');
  const selfRow = await a.$$eval('#userTable tbody tr[data-uid]', (r) => r.find((x) => /\(คุณ\)/.test(x.innerText)).dataset.uid);
  await a.keyboard.press('Escape');
  await a.click('#userTable tr[data-uid="' + selfRow + '"] [data-row-menu]');
  ok(await a.$eval('#rowMenu [data-user-toggle]', (e) => e.disabled), 'cannot deactivate your own account (menu item disabled)');
  await a.keyboard.press('Escape');
  // ชื่อกับอีเมลไม่ตัดขึ้นบรรทัดใหม่
  const oneLine = await a.$$eval('#userTable tbody tr[data-uid] td:nth-child(-n+2)', (tds) => tds.every((t) => getComputedStyle(t).whiteSpace === 'nowrap'));
  ok(oneLine, 'name and email stay on one line');
  await openUser(a, bizId);
  const shown = async (sel) => a.$eval(sel, e => e.style.display !== 'none' && !e.hidden);
  ok(await shown('#deptField') && await shown('#coField') && await shown('#deptAllRow'), 'business: permitted companies + permitted departments (multi, with "all")');
  ok(await a.isVisible('#userForm [name=company]') && !(await a.$('[name=department]')), 'company affiliation select in section 01; departments are checkboxes');
  ok(await a.$eval('#companyReq', (e) => e.hidden), 'company affiliation is not required');
  const dnames = await a.$$eval('#userForm [name=departments]', e => e.map(x => x.value));
  ok(dnames.includes('PBI101') && dnames.includes('DEP-X'), 'business department list offers every department: ' + dnames.join());
  const labelX = await a.$eval('#userForm [data-dept-row]:has([value="DEP-X"])', (o) => o.innerText.replace(/\s+/g, ' ').trim());
  ok(/DEP-X/.test(labelX) && /หน่วยงานเอ็กซ์/.test(labelX), 'department row shows code + full name: ' + labelX);
  ok(await a.isChecked('#userForm [name=departments][value=PBI101]') && /เลือกแล้ว 1/.test(await a.textContent('#deptCount')), 'existing department pre-checked with count');
  await a.fill('#deptSearch', 'เอ็กซ์');
  ok((await a.$$eval('#userForm [data-dept-row]:not([hidden])', e => e.length)) === 1, 'department search filters the list');
  await a.fill('#deptSearch', '');
  // ไม่ใส่บริษัทสังกัดได้ · แต่ต้องมีบริษัทที่มีสิทธิ์ + หน่วยงานที่มีสิทธิ์
  await a.selectOption('#userForm [name=company]', '');
  await a.uncheck('#userForm [name=departments][value=PBI101]');
  await a.click('#userForm button[type=submit]'); await a.waitForTimeout(400);
  ok(/เลือกหน่วยงานที่มีสิทธิ์/.test(await a.evaluate(() => document.getElementById('userFormError').innerText)), 'business requires at least one department');
  await a.check('#userForm [name=departments][value=PBI101]');
  await a.click('#userForm button[type=submit]'); await a.waitForTimeout(400);
  ok(/เลือกบริษัทที่มีสิทธิ์/.test(await a.evaluate(() => document.getElementById('userFormError').innerText)), 'business requires at least one permitted company');
  await a.check('#userForm [name=companies][value=PBI]'); await a.check('#userForm [name=companies][value=PCC]');
  ok(/เลือกแล้ว 2/.test(await a.textContent('#coCount')), 'permitted companies count shown');
  await a.check('#userForm [name=departments][value=PBI103]');
  const foot = await a.$eval('#userForm .viewer-foot', (e) => { const r = e.getBoundingClientRect(); return r.bottom <= innerHeight && r.height > 0; });
  ok(foot, 'footer with save button is always on screen');
  await a.click('#userForm button[type=submit]'); await a.waitForTimeout(900);
  const bz = (await sql('select company, departments, companies from public.v2_profiles where id=$1', [bizId]))[0];
  ok(bz.company === '' && JSON.stringify(bz.departments) === '["PBI101","PBI103"]' && JSON.stringify(bz.companies) === '["PBI","PCC"]', 'business saved without affiliation, 2 companies + 2 departments: ' + JSON.stringify(bz));
  // บริษัทสังกัด (ข้อมูล) กับบริษัทที่มีสิทธิ์ แยกกัน
  await openUser(a, bizId);
  await a.selectOption('#userForm [name=company]', 'PBI');
  await a.uncheck('#userForm [name=companies][value=PBI]');
  await a.click('#userForm button[type=submit]'); await a.waitForTimeout(900);
  const bz2 = (await sql('select company, companies from public.v2_profiles where id=$1', [bizId]))[0];
  ok(bz2.company === 'PBI' && JSON.stringify(bz2.companies) === '["PCC"]', 'affiliation company and permitted companies are independent: ' + JSON.stringify(bz2));
  const cell = await a.$eval('tr[data-uid="' + bizId + '"] td:nth-child(4)', e => e.innerText);
  ok(/สังกัด PBI/.test(cell) && /PBI101, PBI103/.test(cell) && /บริษัท PCC/.test(cell), 'scope cell: ' + cell);
  await sql("update public.v2_profiles set companies = '{PBI,PCC}' where id = $1", [bizId]);

  // ---- ธุรการ: หลายหน่วยงาน + บริษัทที่รับผิดชอบ
  await openUser(a, astId);
  ok(await shown('#deptField') && await shown('#deptAllRow') && !(await shown('#coField')) && !(await a.$('#proxyField')), 'assistant: multi-department list with "all" row (no companies, no pick-a-person field)');
  const rows = await a.$$eval('#userForm [data-dept-row]', (e) => e.map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
  ok(rows.length >= 6 && rows.some((t) => /DEP-X/.test(t) && /หน่วยงานเอ็กซ์/.test(t)), 'assistant departments: one flat list (code + full name): ' + rows.join(' | '));
  for (const c of await a.$$('#userForm [name=departments]:checked')) await c.uncheck();
  await a.click('#userForm button[type=submit]'); await a.waitForTimeout(400);
  ok(/เลือกหน่วยงานที่ธุรการช่วยงาน/.test(await a.evaluate(() => document.getElementById('userFormError').innerText)), 'assistant requires at least one department');
  await a.check('#userForm [name=departments][value=PBI101]'); await a.check('#userForm [name=departments][value=PBI104]');
  ok(/เลือกแล้ว 2/.test(await a.textContent('#deptCount')), 'selected count shown');
  await a.check('#deptAll');
  ok((await a.$$('#userForm [name=departments]:checked')).length === (await a.$$('#userForm [name=departments]')).length, '"all" selects every department');
  await a.uncheck('#deptAll');
  ok((await a.$$('#userForm [name=departments]:checked')).length === 0, 'unchecking "all" clears every department');
  await a.check('#userForm [name=departments][value=PBI101]'); await a.check('#userForm [name=departments][value=PBI104]');
  await a.click('#userForm button[type=submit]'); await a.waitForTimeout(900);
  const as = (await sql('select departments, companies from public.v2_profiles where id=$1', [astId]))[0];
  ok(JSON.stringify(as.departments) === '["PBI101","PBI104"]', 'assistant multi dept: ' + JSON.stringify(as));

  // ---- ผู้คุมงบ: บริษัทที่รับผิดชอบเท่านั้น
  await openUser(a, ctlId);
  ok(await shown('#coField') && !(await shown('#deptField')), 'controller: responsible companies only (company affiliation optional), no department');
  await a.uncheck('#userForm [name=companies][value=PBI]');
  await a.click('#userForm button[type=submit]'); await a.waitForTimeout(400);
  ok(/เลือกบริษัทที่มีสิทธิ์|เลือกบริษัทที่รับผิดชอบ/.test(await a.evaluate(() => document.getElementById('userFormError').innerText)), 'controller requires companies');
  await a.click('[data-user-cancel]');

  // ---- ข้อมูลสังกัดค้างจากบทบาทเดิม: ไม่แสดงเป็นสังกัด · ขึ้นป้ายเตือน · ปุ่มล้างทั้งหมด (ข้อมูลที่บทบาทใช้ไม่ถูกแตะ)
  await sql("update public.v2_profiles set company = 'PCC', departments = '{PBI101}', department = 'PBI101' where id = $1", [ctlId]);
  await a.reload(); await a.waitForTimeout(1200); await go(a, '#/admin');
  const ctlCell = await a.$eval('tr[data-uid="' + ctlId + '"] td:nth-child(4)', e => e.innerText);
  ok(/สังกัด PCC/.test(ctlCell) && !/PBI101/.test(ctlCell) && /รับผิดชอบ PBI/.test(ctlCell) && /มีข้อมูลเก่าที่บทบาทไม่ใช้/.test(ctlCell), 'controller cell: own company shown, stale department hidden: ' + ctlCell);
  ok(/1 บัญชี/.test(await a.textContent('#staleScopeAlert')), 'stale alert counts 1 account');
  await a.click('[data-stale-clean]'); await a.waitForTimeout(1500);
  const c2 = (await sql('select company, departments, companies from public.v2_profiles where id=$1', [ctlId]))[0];
  ok(!(await a.$('#staleScopeAlert')), 'alert gone after cleanup');

  // ---- Business: ฟอร์มงบ เลือกบริษัท / หน่วยงานได้เฉพาะที่ได้รับสิทธิ์
  const biz = await open('biz@example.com');
  await go(biz, '#/budget/new');
  const dopts = await biz.$$eval('[name=department] option', e => e.map(x => x.value).filter(Boolean));
  ok(JSON.stringify(dopts) === '["PBI101","PBI103"]', 'business budget form: only the granted departments: ' + dopts.join());
  const copts = await biz.$$eval('[name=company] option', e => e.map(x => x.value));
  ok(JSON.stringify(copts) === '["PBI","PCC"]', 'business budget form: only the granted companies: ' + copts.join());
  ok(!!(await biz.$('select[name=listGroup]')), 'budget form has a list-group select (no longer a hidden-only value)');
  ok(!(await biz.$('[name=meetingNo]')), 'meeting-no field only on controller setup form');
  // ---- ธุรการ: ไม่มีปุ่มสร้างงบ
  const ast = await open('ast@example.com');
  await go(ast, '#/my-budgets');
  ok(!(await ast.$('a[href="#/budget/new"]')), 'assistant has no create-budget button');
  await go(ast, '#/budget/new');
  ok(/ไม่มีสิทธิ์สร้างงบ/.test(await ast.textContent('#app')), 'assistant cannot open budget form: ' + (await ast.textContent('#app')).slice(0, 80));
  console.log('pass', pass, 'fail', fail);
  await b.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
