/*
 * ทดสอบคู่มือการใช้งาน (manual.html — หน้าเว็บแยก เปิดจากเมนูผู้ใช้มุมขวาบน):
 *   - เมนูผู้ใช้มีรายการ "คู่มือการใช้งาน" → กดแล้วเปิดแท็บใหม่ manual.html ที่หมวดของบทบาทตัวเอง
 *   - เมนูซ้ายของคู่มือแยกตามบทบาท (7 หมวด) · หมวดที่เลือกกางหัวข้อย่อย · กดหัวข้อแล้วเนื้อหาเปลี่ยน
 *   - ปุ่มก่อนหน้า / ถัดไป · เส้นทางผิดกลับหมวดเริ่มต้น · ไม่ล้นจอทั้งจอกว้างและมือถือ · ไม่มี JS error
 *   PGDATABASE=sp node web_manual.js
 */
const path = require('path');
const { chromium } = require('playwright');
const { startFake } = require('./fake-supabase');
const PAGE = 'file://' + path.resolve(__dirname, '../../index.html');
const MANUAL = 'file://' + path.resolve(__dirname, '../../manual.html');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };

(async () => {
  const fake = await startFake({ database: process.env.PGDATABASE || 'sp' });
  const sql = (q, p) => fake.admin('sql', { sql: q, params: p });
  await sql('truncate public.v2_master, public.v2_master_history, public.v2_docs, public.v2_log, public.v2_counters');
  await sql('delete from public.v2_profiles'); await sql('delete from auth.users');
  const mk = async (email, name, role) => {
    const u = await fake.admin('user', { email, password: 'Passw0rd1' });
    await sql("insert into public.v2_profiles (id, email, name, role, company, companies, password_set_at) values ($1,$2,$3,$4,'PBI','{PBI}',now())", [u.id, email, name, role]);
  };
  await mk('biz@example.com', 'บิส', 'business');
  await mk('ctrl@example.com', 'คุมงบ', 'controller');

  const b = await chromium.launch();
  const login = async (email) => {
    const ctx = await b.newContext({ viewport: { width: 1400, height: 900 } });
    await ctx.addInitScript((cfg) => { window.PROCUREMENT_CONFIG = cfg; }, { supabaseUrl: fake.url, supabaseAnonKey: fake.anonKey });
    const p = await ctx.newPage(); p.setDefaultTimeout(6000);
    await p.goto(PAGE);
    await p.fill('[name=email]', email); await p.fill('[name=password]', 'Passw0rd1');
    await p.click('#authForm button[type=submit]');
    await p.waitForSelector('#userBtn', { state: 'visible' }); await p.waitForTimeout(1000);
    return { ctx, p };
  };
  const openFromMenu = async (p) => {
    await p.click('#userBtn');
    const items = await p.$$eval('#userMenu [role=menuitem]', (a) => a.map((x) => x.textContent.trim()));
    const [pop] = await Promise.all([p.waitForEvent('popup'), p.click('#userMenu [data-manual]')]);
    await pop.waitForLoadState(); await pop.waitForTimeout(300);
    return { pop, items };
  };

  // ---- เปิดจากเมนูผู้ใช้
  const biz = await login('biz@example.com');
  const { pop, items } = await openFromMenu(biz.p);
  ok(items.includes('คู่มือการใช้งาน'), 'เมนูผู้ใช้มีรายการ "คู่มือการใช้งาน" — ได้ ' + items.join(' | '));
  ok(/manual\.html#\/business/.test(pop.url()), 'Business: เปิดแท็บใหม่ที่ manual.html หมวด business — ' + pop.url());
  ok(biz.p.url().includes('index.html'), 'หน้าระบบเดิมยังอยู่ (คู่มือเปิดแท็บใหม่)');

  // ---- หน้าคู่มือ
  const errs = []; pop.on('pageerror', (e) => errs.push(e.message));
  const groups = await pop.$$eval('#nav > a:not(.sub)', (a) => a.map((x) => x.textContent.trim()));
  ok(groups.length === 7, 'เมนูซ้ายมี 7 หมวดตามบทบาท — ได้ ' + groups.join(' | '));
  ok(['Business', 'ธุรการ', 'ผู้คุมงบ', 'จัดซื้อ', 'บัญชี', 'ผู้ดูแลระบบ'].every((k) => groups.some((g) => g.includes(k))), 'มีหมวดครบทุกบทบาท');
  ok(/Business/.test(await pop.$eval('#nav > a.active', (a) => a.textContent)), 'หมวดที่เลือก = Business');
  const subs = await pop.$$eval('#nav a.sub', (a) => a.map((x) => x.textContent.trim()));
  ok(subs.length >= 5 && subs.some((s) => /ขอเบิกใช้งบ/.test(s)) && subs.some((s) => /ขอเพิ่มงบ/.test(s)), 'หมวด Business กางหัวข้อย่อย (มีขอเบิกใช้งบ / ขอเพิ่มงบ) — ' + subs.length + ' หัวข้อ');
  ok((await pop.$$('#nav a.sub')).length === subs.length && (await pop.$$eval('#nav a.sub-active', (a) => a.length)) === 1, 'มีหัวข้อที่เลือกอยู่ 1 หัวข้อ');
  ok(/Business ทำอะไรได้/.test(await pop.textContent('h1')), 'หัวข้อแรกของ Business แสดงอยู่');

  // กดหัวข้อย่อย → เนื้อหาเปลี่ยน
  await pop.click('#nav a.sub:has-text("ขอเบิกใช้งบ")'); await pop.waitForTimeout(200);
  ok(/ขอเบิกใช้งบ/.test(await pop.textContent('h1')) && /Advance/.test(await pop.textContent('.manual')), 'กดหัวข้อ "ขอเบิกใช้งบ" → เนื้อหาเปลี่ยน (มีตารางประเภทการเบิก)');
  ok(pop.url().includes('#/business/'), 'URL เปลี่ยนตามหัวข้อ (แชร์ลิงก์ได้) — ' + pop.url());
  ok(/ขอเบิกใช้งบ/.test(await pop.title()), 'ชื่อแท็บเบราว์เซอร์ตามหัวข้อ — ' + await pop.title());

  // ก่อนหน้า / ถัดไป
  const before = await pop.textContent('h1');
  await pop.click('.manual-pager a.primary'); await pop.waitForTimeout(200);
  ok((await pop.textContent('h1')) !== before, 'ปุ่มถัดไป → หัวข้อต่อไป');
  await pop.click('.manual-pager a:not(.primary)'); await pop.waitForTimeout(200);
  ok((await pop.textContent('h1')) === before, 'ปุ่มก่อนหน้า → กลับหัวข้อเดิม');

  // สลับบทบาท
  await pop.click('#nav > a:not(.sub):has-text("ผู้คุมงบ")'); await pop.waitForTimeout(200);
  ok(/ผู้คุมงบ/.test(await pop.$eval('#nav > a.active', (a) => a.textContent)), 'กดหมวดผู้คุมงบ → เมนูกางหัวข้อของผู้คุมงบ');
  ok((await pop.$$eval('#nav a.sub', (a) => a.map((x) => x.textContent))).some((t) => /Import/.test(t)), 'หัวข้อผู้คุมงบมี Import งบ');

  // เส้นทางผิด → หมวดเริ่มต้น · ทุกหมวด / ทุกหัวข้อมีเนื้อหา ไม่ล้นจอ
  await pop.goto(MANUAL + '#/ไม่มี/99'); await pop.waitForTimeout(300);
  ok(/เริ่มต้นใช้งาน/.test(await pop.$eval('#nav > a.active', (a) => a.textContent)), 'เส้นทางผิด → หมวดเริ่มต้นใช้งาน');
  let sections = 0, overflow = 0;
  for (const role of ['start', 'business', 'assistant', 'controller', 'purchasing', 'accountant', 'admin']) {
    await pop.goto(MANUAL + '#/' + role + '/0'); await pop.waitForTimeout(150);
    const n = await pop.$$eval('#nav a.sub', (a) => a.length);
    for (let i = 0; i < n; i++) {
      await pop.evaluate((h) => { location.hash = h; }, '#/' + role + '/' + i); await pop.waitForTimeout(60);
      const len = (await pop.textContent('.manual')).trim().length;
      const over = await pop.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      sections++; if (len < 40) ok(false, role + '/' + i + ' เนื้อหาว่าง'); if (over) overflow++;
    }
  }
  ok(sections >= 25 && overflow === 0, 'ทุกหัวข้อ (' + sections + ') มีเนื้อหา · ไม่ล้นแนวนอน (ล้น ' + overflow + ')');
  // หมวดเริ่มต้นใช้งาน: เริ่มจากเข้าสู่ระบบ · ภาพประกอบโหลดได้ทุกภาพ · เขียนแบบ "กดปุ่ม (ชื่อปุ่ม)"
  await pop.goto(MANUAL + '#/start/0'); await pop.waitForTimeout(200);
  const startSubs = await pop.$$eval('#nav a.sub', (a) => a.map((x) => x.textContent.trim()));
  ok(startSubs.length === 9 && /เข้าสู่ระบบครั้งแรก/.test(startSubs[1]), 'หมวดเริ่มต้นใช้งานมี 9 หัวข้อ หัวข้อที่ 2 = เข้าสู่ระบบครั้งแรก — ' + startSubs.join(' | '));
  let imgs = 0, broken = [], clicks = 0;
  for (let i = 0; i < startSubs.length; i++) {
    await pop.evaluate((h) => { location.hash = h; }, '#/start/' + i); await pop.waitForTimeout(150);
    await pop.evaluate(() => Promise.all([...document.images].map((im) => (im.complete ? 0 : new Promise((r) => { im.onload = im.onerror = r; })))));
    const r = await pop.evaluate(() => ({ n: document.images.length, bad: [...document.images].filter((im) => !im.naturalWidth).map((im) => im.getAttribute('src')), alts: [...document.images].filter((im) => !im.alt).length, press: (document.querySelector('.manual').textContent.match(/กดปุ่ม/g) || []).length }));
    imgs += r.n; broken.push(...r.bad); clicks += r.press; if (r.alts) ok(false, 'หัวข้อ ' + i + ' มีภาพที่ไม่มีคำอธิบาย alt');
  }
  ok(imgs >= 14 && broken.length === 0, 'ภาพประกอบหมวดเริ่มต้น ' + imgs + ' ภาพ โหลดได้ทุกภาพ (เสีย: ' + broken.join(',') + ')');
  ok(clicks >= 10, 'คำสอนใช้รูปแบบ "กดปุ่ม ชื่อปุ่ม" อย่างน้อย 10 จุด — ได้ ' + clicks);
  await pop.evaluate(() => { location.hash = '#/start/1'; }); await pop.waitForTimeout(200);
  ok(/เปิดใช้ครั้งแรก/.test(await pop.textContent('.manual')) && /ตั้งรหัสผ่านและเข้าสู่ระบบ/.test(await pop.textContent('.manual')), 'หัวข้อเข้าสู่ระบบครั้งแรกบอกปุ่มครบ');
  const t2 = await pop.evaluate(() => ({ txt: document.querySelector('.manual').textContent, figs: [...document.querySelectorAll('.manual-fig')].map((f) => f.dataset.fig + '|' + (f.querySelector('figcaption') || {}).textContent) }));
  ok(/เปิดใช้ครั้งแรก \(ตั้งรหัสผ่าน\)/.test(t2.txt) && t2.figs.some((f) => f.startsWith('01a-login-first.png|ภาพที่ 1')), 'หัวข้อเข้าสู่ระบบครั้งแรกบอกว่ากดปุ่ม (เปิดใช้ครั้งแรก (ตั้งรหัสผ่าน)) พร้อมภาพที่ 1 = 01a');
  ok(!/\[\[/.test(t2.txt), 'ไม่มีตัวแทน [[ภาพ]] ค้างในข้อความ');
  // หมวด Business: 9 หัวข้อ · ทุกภาพโหลดได้ · มีคำสอนแบบ "กดปุ่ม" · ไม่มีตัวแทน [[ค้าง
  let bImgs = 0, bBad = [], bPress = 0, bTok = 0;
  await pop.evaluate(() => { location.hash = '#/business/0'; }); await pop.waitForTimeout(250);
  const bTopics = await pop.$$eval('#nav a.sub', (a) => a.length);
  ok(bTopics === 9, 'หมวด Business มี 9 หัวข้อ — ได้ ' + bTopics);
  for (let i = 0; i < bTopics; i++) {
    await pop.evaluate((n) => { location.hash = '#/business/' + n; }, i); await pop.waitForTimeout(250);
    const r = await pop.evaluate(() => ({ n: document.images.length, bad: [...document.images].filter((im) => !im.naturalWidth).map((im) => im.getAttribute('src')), alts: [...document.images].filter((im) => !im.alt).length, press: (document.querySelector('.manual').textContent.match(/กดปุ่ม/g) || []).length, tok: /\[\[/.test(document.querySelector('.manual').textContent) ? 1 : 0, caps: [...document.querySelectorAll('.manual-fig figcaption')].map((c) => c.textContent.slice(0, 12)) }));
    bImgs += r.n; bBad.push(...r.bad); bPress += r.press; bTok += r.tok;
    if (r.alts) ok(false, 'Business หัวข้อ ' + i + ' มีภาพไม่มี alt');
    r.caps.forEach((c, k) => { if (c.indexOf('ภาพที่ ' + (k + 1) + ' ') !== 0) ok(false, 'Business หัวข้อ ' + i + ' เลขภาพไม่เรียง: ' + c); });
  }
  ok(bImgs >= 26 && bBad.length === 0, 'ภาพหมวด Business ' + bImgs + ' ภาพ โหลดได้ทุกภาพ (เสีย: ' + bBad.join(',') + ')');
  ok(bPress >= 15, 'หมวด Business เขียนแบบ "กดปุ่ม ชื่อปุ่ม" — ได้ ' + bPress);
  ok(bTok === 0, 'หมวด Business ไม่มี [[ภาพ]] ค้างในข้อความ');
  await pop.evaluate(() => { location.hash = '#/business/1'; }); await pop.waitForTimeout(250);
  const bt = await pop.textContent('.manual');
  ok(/ขออนุมัติงบใหม่/.test(bt) && /สร้างงบ/.test(bt) && /ส่งให้ผู้คุมงบตรวจสอบ/.test(bt), 'หัวข้อ CAPEX บอกปุ่มขออนุมัติงบใหม่ / สร้างงบ / ส่งให้ผู้คุมงบตรวจสอบ');
  await pop.evaluate(() => { location.hash = '#/business/5'; }); await pop.waitForTimeout(250);
  const ct = await pop.textContent('.manual');
  ok(/ส่งหลักฐานเคลียร์เงินทดรอง/.test(await pop.textContent('h1')) && /รอเคลียร์เงินทดรอง/.test(ct) && /ยอดใช้จริงตามใบเสร็จ/.test(ct) && /ส่งหลักฐานให้ผู้คุมงบตรวจ/.test(ct) && /ส่งหลักฐานใหม่ให้ผู้คุมงบตรวจ/.test(ct), 'หัวข้อเคลียร์เงินทดรองของ Business: บอกแท็บ ฟอร์ม ปุ่มส่ง และส่งใหม่เมื่อถูกส่งกลับ');
  await pop.evaluate(() => { location.hash = '#/business/3'; }); await pop.waitForTimeout(250);
  const ot = await pop.textContent('.manual');
  ok(/ลงรายละเอียด Item/.test(ot) && /บันทึกรายการ/.test(ot) && /วาง Plan Cashflow/.test(ot) && /กระจายยอดที่เหลือเท่า ๆ กัน/.test(ot) && /บันทึก Plan Cashflow/.test(ot), 'หัวข้อเปิดใช้งบอธิบายหน้าลงรายละเอียด Item และขั้นวาง Plan Cashflow ครบ');
  // หมวดธุรการ: 6 หัวข้อ · ภาพโหลดได้ · เลขภาพเรียง · ไม่มี [[ ค้าง · พูดถึงสิ่งที่ทำแทนได้ / ไม่ได้ และเคลียร์เงินทดรอง
  await pop.evaluate(() => { location.hash = '#/assistant/0'; }); await pop.waitForTimeout(250);
  const aTopics = await pop.$$eval('#nav a.sub', (a) => a.length);
  ok(aTopics === 6, 'หมวดธุรการมี 6 หัวข้อ — ได้ ' + aTopics);
  let aImgs = 0; const aBad = []; let aText = '';
  for (let i = 0; i < aTopics; i++) {
    await pop.evaluate((n) => { location.hash = '#/assistant/' + n; }, i); await pop.waitForTimeout(250);
    await pop.evaluate(() => Promise.all([...document.images].map((im) => (im.complete ? 0 : new Promise((r) => { im.onload = im.onerror = r; })))));
    const r = await pop.evaluate(() => ({ n: document.images.length, bad: [...document.images].filter((im) => !im.naturalWidth).map((im) => im.getAttribute('src')), alts: [...document.images].filter((im) => !im.alt).length, tok: /\[\[/.test(document.querySelector('.manual').textContent), txt: document.querySelector('.manual').textContent, caps: [...document.querySelectorAll('.manual-fig figcaption')].map((c) => c.textContent.slice(0, 12)) }));
    aImgs += r.n; aBad.push(...r.bad); aText += r.txt;
    if (r.alts) ok(false, 'ธุรการหัวข้อ ' + i + ' มีภาพไม่มี alt');
    if (r.tok) ok(false, 'ธุรการหัวข้อ ' + i + ' มี [[ภาพ]] ค้าง');
    r.caps.forEach((c, k) => { if (c.indexOf('ภาพที่ ' + (k + 1) + ' ') !== 0) ok(false, 'ธุรการหัวข้อ ' + i + ' เลขภาพไม่เรียง: ' + c); });
  }
  ok(aImgs >= 8 && aBad.length === 0, 'ภาพหมวดธุรการ ' + aImgs + ' ภาพ โหลดได้ทุกภาพ (เสีย: ' + aBad.join(',') + ')');
  ok(/ทำแทนโดย/.test(aText) && /ส่งหลักฐานให้ผู้คุมงบตรวจ/.test(aText) && /วาง Plan Cashflow/.test(aText) && /ไม่ได้/.test(aText) && /จัดการ Item ย่อย/.test(aText) && !/ลง Item ของงบรวม/.test(aText), 'หมวดธุรการบอกทำแทนโดย · เคลียร์เงินทดรอง · Plan Cashflow · สิ่งที่ทำไม่ได้');
  // หมวดผู้คุมงบ / จัดซื้อ / บัญชี / Admin: จำนวนหัวข้อ · ภาพโหลดได้ · alt ครบ · เลขภาพเรียง · ไม่มี [[ ค้าง
  const ROLE_EXPECT = { controller: [13, 28, /ตรวจผ่าน/, /ปิดงบ/], purchasing: [5, 16, /PR \/ PO/, /บันทึก/], accountant: [4, 8, /GL Code/, /ส่งออก/], admin: [7, 15, /บทบาทและสิทธิ์/, /รีเซ็ตรหัสผ่าน/] };
  for (const [k, [nTopics, minImgs, re1, re2]] of Object.entries(ROLE_EXPECT)) {
    await pop.evaluate((x) => { location.hash = '#/' + x + '/0'; }, k); await pop.waitForTimeout(250);
    const n = await pop.$$eval('#nav a.sub', (a) => a.length);
    ok(n === nTopics, 'หมวด ' + k + ' มี ' + nTopics + ' หัวข้อ — ได้ ' + n);
    let imgs = 0; const bad = []; let txt = '';
    for (let i = 0; i < n; i++) {
      await pop.evaluate((h) => { location.hash = h; }, '#/' + k + '/' + i); await pop.waitForTimeout(250);
      await pop.evaluate(() => Promise.all([...document.images].map((im) => (im.complete ? 0 : new Promise((r) => { im.onload = im.onerror = r; })))));
      const r = await pop.evaluate(() => ({ n: document.images.length, bad: [...document.images].filter((im) => !im.naturalWidth).map((im) => im.getAttribute('src')), alts: [...document.images].filter((im) => !im.alt).length, tok: /\[\[/.test(document.querySelector('.manual').textContent), caps: [...document.querySelectorAll('figcaption')].map((c) => c.textContent.trim()), txt: document.querySelector('.manual').textContent }));
      imgs += r.n; bad.push(...r.bad); txt += r.txt;
      if (r.alts) ok(false, k + ' หัวข้อ ' + i + ' มีภาพไม่มี alt');
      if (r.tok) ok(false, k + ' หัวข้อ ' + i + ' มี [[ภาพ]] ค้าง');
      r.caps.forEach((c, j) => { if (c.indexOf('ภาพที่ ' + (j + 1) + ' ') !== 0) ok(false, k + ' หัวข้อ ' + i + ' เลขภาพไม่เรียง: ' + c); });
    }
    ok(imgs >= minImgs && bad.length === 0, 'ภาพหมวด ' + k + ' ' + imgs + ' ภาพ (ขั้นต่ำ ' + minImgs + ') โหลดได้ทุกภาพ (เสีย: ' + bad.join(',') + ')');
    ok(re1.test(txt) && re2.test(txt), 'หมวด ' + k + ' มีเนื้อหาหลัก ' + re1 + ' และ ' + re2);
  }
  // ทุกหมวด: ชื่อปุ่มเขียนตัวหนาไม่ใส่วงเล็บ (วงเล็บใช้อ้างหมายเลขภาพเท่านั้น)
  const parenBad = [];
  for (const k of ['start', 'business', 'assistant', 'controller', 'purchasing', 'accountant', 'admin']) {
    await pop.evaluate((x) => { location.hash = '#/' + x + '/0'; }, k); await pop.waitForTimeout(200);
    const n = await pop.$$eval('#nav a.sub', (a) => a.length);
    for (let i = 0; i < n; i++) {
      await pop.evaluate((h) => { location.hash = h; }, '#/' + k + '/' + i); await pop.waitForTimeout(120);
      const r = await pop.evaluate(() => { const m = document.querySelector('.manual'); return { t: /ปุ่ม\s*\(|<strong>\(/.test(m.innerHTML.replace(/<img[^>]*>/g, '')), x: /\(หมายเลข \d/.test(m.textContent) }; });
      if (r.t) parenBad.push(k + '/' + i);
    }
  }
  ok(parenBad.length === 0, 'ชื่อปุ่มในคู่มือไม่ใส่วงเล็บ — พบที่ ' + parenBad.join(','));
  // เมนูซ้าย: ชื่อหัวข้อยาวขึ้นบรรทัดใหม่ได้ ไม่ซ้อนกัน (ขอบล่างของหัวข้อหนึ่งไม่ล้ำขอบบนของหัวข้อถัดไป)
  const overlap = await pop.evaluate(() => { const a = [...document.querySelectorAll('#nav a.sub')].map((e) => e.getBoundingClientRect()); const o = []; for (let i = 1; i < a.length; i++) if (a[i - 1].bottom > a[i].top + 0.5) o.push(i); return o; });
  ok(overlap.length === 0, 'เมนูหัวข้อไม่ซ้อนกัน — ซ้อนที่ ' + overlap.join(','));
  ok(errs.length === 0, 'ไม่มี JS error — ' + errs.join(';'));
  await pop.close(); await biz.ctx.close();

  // ผู้คุมงบเปิดมาที่หมวดผู้คุมงบ
  const ctrl = await login('ctrl@example.com');
  const c = await openFromMenu(ctrl.p);
  ok(/manual\.html#\/controller/.test(c.pop.url()), 'ผู้คุมงบ: เปิดที่หมวด controller — ' + c.pop.url());
  await c.pop.close(); await ctrl.ctx.close();

  // มือถือ: เมนูซ้ายเปิดด้วยปุ่มแฮมเบอร์เกอร์ · หน้าไม่ล้น
  const mctx = await b.newContext({ viewport: { width: 390, height: 800 } });
  const m = await mctx.newPage(); m.setDefaultTimeout(6000);
  await m.goto(MANUAL + '#/business/2'); await m.waitForTimeout(300);
  ok(!(await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)), 'มือถือ 390px: ไม่ล้นแนวนอน');
  await m.click('#menuToggle'); await m.waitForTimeout(300);
  ok(await m.evaluate(() => document.body.classList.contains('nav-open')) && await m.isVisible('#nav a.sub'), 'มือถือ: กดแฮมเบอร์เกอร์เปิดเมนูซ้าย');
  await m.click('#nav a.sub >> nth=0'); await m.waitForTimeout(300);
  ok(!(await m.evaluate(() => document.body.classList.contains('nav-open'))), 'มือถือ: เลือกหัวข้อแล้วเมนูปิดเอง');
  if (process.env.SHOT_DIR) await m.screenshot({ path: process.env.SHOT_DIR + '/manual_mobile.png', fullPage: true });
  await mctx.close();

  await b.close(); await fake.close();
  console.log(`pass ${pass} fail ${fail}`); process.exit(fail ? 1 : 0);
})();
