-- ทดสอบกฎธุรกิจที่ฐานข้อมูลบังคับ (_v2_check_doc ใน schema_v2b.sql) — เปิดบังคับ (enforce_rules = on)
--   psql -v ON_ERROR_STOP=1 -d sp -f shim.sql -f ../schema_v2.sql -f ../schema_v2b.sql -f v2c_test.sql
\set ON_ERROR_STOP on

insert into auth.users (id, email)
select ('00000000-0000-0000-0000-0000000000' || lpad(g::text, 2, '0'))::uuid, 'u' || g || '@example.com' from generate_series(1, 10) g;
-- 01 admin · 02 ผู้คุมงบ PBI · 04 จัดซื้อ PBI · 05 Biz1 (ฝ่ายวิศวกรรม) · 06 Biz2 (ฝ่ายขาย) · 09 ธุรการ (ฝ่ายวิศวกรรม) · 10 บัญชี PBI
insert into public.v2_profiles (id, email, name, role, companies, active) values
  ('00000000-0000-0000-0000-000000000001', 'u1@example.com', 'Admin', 'admin', '{}', true),
  ('00000000-0000-0000-0000-000000000002', 'u2@example.com', 'CtrlPBI', 'controller', '{PBI}', true),
  ('00000000-0000-0000-0000-000000000004', 'u4@example.com', 'PurPBI', 'purchasing', '{PBI}', true),
  ('00000000-0000-0000-0000-000000000005', 'u5@example.com', 'Biz1', 'business', '{PBI}', true),
  ('00000000-0000-0000-0000-000000000006', 'u6@example.com', 'Biz2', 'business', '{PBI}', true),
  ('00000000-0000-0000-0000-000000000009', 'u9@example.com', 'AstPBI', 'assistant', '{PBI}', true),
  ('00000000-0000-0000-0000-000000000010', 'u10@example.com', 'AccPBI', 'accountant', '{PBI}', true);
update public.v2_profiles set departments = array['ฝ่ายวิศวกรรม'], company = 'PBI' where id in ('00000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000009');
update public.v2_profiles set departments = array['ฝ่ายขาย'], company = 'PBI' where id = '00000000-0000-0000-0000-000000000006';
grant usage on schema public to anon, authenticated;

create or replace function pg_temp.as_user(n int) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', ('00000000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0')), false);
end $$;
grant execute on function pg_temp.as_user(int) to public;
create or replace function pg_temp.ok(c boolean, label text) returns void language plpgsql as $$
begin if not c then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $$;
grant execute on function pg_temp.ok(boolean, text) to public;

/** v31: รหัสโครงการต้องไม่ซ้ำ — งบทดสอบที่ใช้รหัสเริ่มต้น 'X' ใช้รหัสเดิมของใบที่มีอยู่ ถ้าเป็นใบใหม่ใช้ 'K-<id>' */
create or replace function pg_temp.uc(p_kind text, p_id text, p_data jsonb) returns jsonb language sql security definer as $$
  select case when p_kind = 'budget' and p_data ->> 'code' = 'X'
    then p_data || jsonb_build_object('code', coalesce((select x.data ->> 'code' from public.v2_docs x where x.kind = 'budget' and x.id = p_id and not x.deleted), 'K-' || p_id))
    else p_data end
$$;
grant execute on function pg_temp.uc(text, text, jsonb) to public;

create or replace function pg_temp.try_err(q text) returns text language plpgsql as $$
begin execute q; return 'OK'; exception when others then return sqlerrm; end $$;
grant execute on function pg_temp.try_err(text) to public;

/** บันทึกเอกสารหนึ่งฉบับ — คืน 'OK' หรือข้อความ error */
create or replace function pg_temp.try_save(p_kind text, p_id text, p_ver int, p_data jsonb, p_deleted boolean default false) returns text language plpgsql as $$
begin
  perform public.v2_save_docs(jsonb_build_array(jsonb_build_object('kind', p_kind, 'id', p_id, 'version', p_ver, 'data', pg_temp.uc(p_kind, p_id, p_data), 'deleted', p_deleted)));
  return 'OK';
exception when others then return sqlerrm;
end $$;
grant execute on function pg_temp.try_save(text, text, int, jsonb, boolean) to public;

-- ตัวสร้างข้อมูลทดสอบ
create or replace function pg_temp.bud(p_type text, p_state text, p_owner int, p_extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('type', p_type, 'company', 'PBI', 'department', 'ฝ่ายวิศวกรรม', 'state', p_state,
    'ownerId', '00000000-0000-0000-0000-0000000000' || lpad(p_owner::text, 2, '0'), 'code', 'X',
    'items', case when p_type = 'CBS'
        then jsonb_build_array(jsonb_build_object('id', 'i1', 'code', '1', 'amount', 100000, 'vat', 0, 'glCode', '', 'glName', ''))
        else jsonb_build_array(jsonb_build_object('id', 'i1', 'code', 'C-01', 'amount', 100000, 'vat', 0)) end) || p_extra
$$;
grant execute on function pg_temp.bud(text, text, int, jsonb) to public;
create or replace function pg_temp.req(p_budget text, p_owner int, p_use text, p_status text, p_extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('budgetId', p_budget, 'requesterId', '00000000-0000-0000-0000-0000000000' || lpad(p_owner::text, 2, '0'),
    'useType', p_use, 'status', p_status, 'amount', 10000, 'lines', jsonb_build_array(jsonb_build_object('itemId', 'i1', 'amount', 10000)), 'cuts', '[]'::jsonb, 'attachments', jsonb_build_array(jsonb_build_object('id', 'f0', 'name', 'doc.pdf'))) || p_extra
$$;
grant execute on function pg_temp.req(text, int, text, text, jsonb) to public;

set role authenticated;

-- ================================================================ งบ: สร้างใหม่
select pg_temp.as_user(5);
select pg_temp.ok(pg_temp.try_save('budget', 'bad', 0, pg_temp.bud('CAPEX', 'active', 5)) like '%สร้างงบด้วยสถานะ%', 'Business สร้างงบเป็นเปิดใช้เองไม่ได้');
select pg_temp.ok(pg_temp.try_save('budget', 'bps', 0, pg_temp.bud('CAPEX', 'pending_open', 5, '{"setup":true}')) like '%สร้างงบด้วยสถานะ%', 'Business สร้างงบรอเปิดใช้ (setup) เองไม่ได้');
select pg_temp.ok(pg_temp.try_save('budget', 'cx', 0, pg_temp.bud('CAPEX', 'draft', 5)) = 'OK', 'Business สร้างร่างได้');
select pg_temp.ok(pg_temp.try_save('budget', 'ox', 0, pg_temp.bud('CBS', 'draft', 5)) = 'OK', 'Business สร้างร่าง OPEX ได้');

-- ================================================================ งบ: ขั้นตอนสถานะ (CAPEX)
select pg_temp.ok(pg_temp.try_save('budget', 'cx', 1, pg_temp.bud('CAPEX', 'active', 5)) like '%ไม่ถูกขั้นตอน%', 'Business ข้ามไปเปิดใช้งบจากร่างไม่ได้');
select pg_temp.ok(pg_temp.try_save('budget', 'cx', 1, pg_temp.bud('CAPEX', 'review', 5)) = 'OK', 'Business ส่งอนุมัติได้ (ร่าง → รออนุมัติ)');
select pg_temp.ok(pg_temp.try_save('budget', 'cx', 2, pg_temp.bud('CAPEX', 'active', 5)) like '%ไม่ถูกขั้นตอน%', 'Business อนุมัติงบตัวเองไม่ได้ (รออนุมัติ → เปิดใช้)');
select pg_temp.ok(pg_temp.try_save('budget', 'cx', 2, pg_temp.bud('CAPEX', 'pending_open', 5)) like '%ไม่ถูกขั้นตอน%', 'Business อนุมัติงบตัวเองไม่ได้ (รออนุมัติ → รอเปิดใช้)');
select pg_temp.ok(pg_temp.try_save('budget', 'cx', 2, pg_temp.bud('CAPEX', 'review', 5, '{"items":[{"id":"i1","code":"C-01","amount":999999,"vat":0}]}')) like '%แก้รายการ%', 'งบที่ส่งตรวจแล้วแก้วงเงินไม่ได้');
select pg_temp.as_user(2);
select pg_temp.ok(pg_temp.try_save('budget', 'cx', 2, pg_temp.bud('CAPEX', 'active', 5)) like '%ไม่ถูกขั้นตอน%', 'ผู้คุมงบเปิดใช้ CAPEX จากรออนุมัติตรงๆ ไม่ได้ (ต้องผ่าน Memo)');
select pg_temp.ok(pg_temp.try_save('budget', 'cx', 2, pg_temp.bud('CAPEX', 'pending_open', 5)) = 'OK', 'ผู้คุมงบตรวจผ่าน CAPEX → รอเปิดใช้');
select pg_temp.as_user(5);
select pg_temp.ok(pg_temp.try_save('budget', 'cx', 3, pg_temp.bud('CAPEX', 'active', 5)) like '%ไม่ถูกขั้นตอน%', 'Business เปิดใช้ CAPEX เองโดยไม่ส่ง Memo ไม่ได้');
select pg_temp.ok(coalesce(pg_temp.try_save('budget', 'cx', 3, pg_temp.bud('CAPEX', 'open_review', 5, '{"openMemo":{"no":"M1"}}')) like '%Plan Cashflow ให้ครบวงเงิน%', false), 'Business ส่ง Memo ขอเปิดใช้โดยไม่ได้วาง Plan Cashflow ไม่ได้ (บังคับวางแผนก่อน)');
select pg_temp.ok(coalesce(pg_temp.try_save('budget', 'cx', 3, pg_temp.bud('CAPEX', 'open_review', 5, '{"openMemo":{"no":"M1"},"cashflow":{"2030-01":60000}}')) like '%Plan Cashflow ให้ครบวงเงิน%', false), 'วางแผนไม่ครบวงเงิน (60,000 จาก 100,000) ส่ง Memo ไม่ได้');
select pg_temp.ok(coalesce(pg_temp.try_save('budget', 'cx', 3, pg_temp.bud('CAPEX', 'open_review', 5, '{"openMemo":{"no":"M1"},"cashflow":{"2030-01":60000,"2030-02":60000}}')) like '%Plan Cashflow ให้ครบวงเงิน%', false), 'วางแผนเกินวงเงินก็ส่ง Memo ไม่ได้');
select pg_temp.ok(pg_temp.try_save('budget', 'cx', 3, pg_temp.bud('CAPEX', 'open_review', 5, '{"openMemo":{"no":"M1"},"cashflow":{"2030-01":60000,"2030-02":40000}}')) = 'OK', 'Business วาง Plan Cashflow ครบวงเงินแล้วส่ง Memo ขอเปิดใช้ได้');
select pg_temp.ok(pg_temp.try_save('budget', 'cx', 4, pg_temp.bud('CAPEX', 'active', 5)) like '%ไม่ถูกขั้นตอน%', 'Business ยืนยัน Memo ตัวเองไม่ได้');
select pg_temp.as_user(9);
select pg_temp.ok(pg_temp.try_save('budget', 'cx', 4, pg_temp.bud('CAPEX', 'active', 5)) like '%ธุรการ%', 'ธุรการยืนยัน Memo / เปิดใช้ไม่ได้');
select pg_temp.as_user(2);
select pg_temp.ok(coalesce(pg_temp.try_save('budget', 'cx', 4, pg_temp.bud('CAPEX', 'active', 5, '{"openMemo":{"no":"M1"},"cashflow":{"2030-01":10000}}')) like '%Plan Cashflow ให้ครบวงเงิน%', false), 'ผู้คุมงบยืนยันเปิดใช้งบที่แผนไม่ครบวงเงินไม่ได้ (แก้แผนหลังส่ง Memo)');
select pg_temp.ok(pg_temp.try_save('budget', 'cx', 4, pg_temp.bud('CAPEX', 'active', 5, '{"openMemo":{"no":"M1"},"cashflow":{"2030-01":60000,"2030-02":40000}}')) = 'OK', 'ผู้คุมงบยืนยัน Memo → เปิดใช้งบ');

-- ================================================================ งบที่เปิดใช้แล้ว: วงเงิน / ปรับงบ
select pg_temp.as_user(5);
select pg_temp.ok(pg_temp.try_save('budget', 'cx', 5, pg_temp.bud('CAPEX', 'active', 5, '{"items":[{"id":"i1","code":"C-01","amount":500000,"vat":0}]}')) like '%เปลี่ยนวงเงิน%', 'Business แก้วงเงินงบที่เปิดใช้แล้วเองไม่ได้');
select pg_temp.ok(pg_temp.try_save('budget', 'cx', 5, pg_temp.bud('CAPEX', 'active', 5, '{"openMemo":{"no":"M1"},"cashflow":{"i1":{"2026-11":1000}}}')) = 'OK', 'Business วาง Plan Cashflow ได้ (ไม่เปลี่ยนวงเงิน)');
select pg_temp.as_user(9);
select pg_temp.ok(pg_temp.try_save('budget', 'cx', 6, pg_temp.bud('CAPEX', 'active', 5, '{"openMemo":{"no":"M1"},"cashflow":{"i1":{"2026-11":2000}}}')) = 'OK', 'ธุรการวาง Plan Cashflow แทนได้');
select pg_temp.as_user(2);
select pg_temp.ok(pg_temp.try_save('budget', 'cx', 7, pg_temp.bud('CAPEX', 'active', 5, '{"items":[{"id":"i1","code":"C-01","amount":90000,"vat":0}]}')) = 'OK', 'ผู้คุมงบปรับงบ (ลดวงเงิน) ได้');

-- ================================================================ OPEX: ขั้นตอน + GL
select pg_temp.as_user(5);
select pg_temp.ok(pg_temp.try_save('budget', 'ox', 1, pg_temp.bud('CBS', 'review', 5)) = 'OK', 'Business ส่งอนุมัติ OPEX ได้');
select pg_temp.ok(pg_temp.try_save('budget', 'ox', 2, pg_temp.bud('CBS', 'active', 5)) like '%ไม่ถูกขั้นตอน%', 'Business เปิดใช้ OPEX เองจากรออนุมัติไม่ได้');
select pg_temp.as_user(10);
select pg_temp.ok(pg_temp.try_save('budget', 'ox', 2, pg_temp.bud('CBS', 'review', 5, '{"items":[{"id":"i1","code":"1","amount":100000,"vat":0,"glCode":"510101","glName":"วัตถุดิบ"}]}')) like '%เมื่อผู้คุมงบยืนยัน Item%', 'บัญชีใส่ GL ระหว่างรออนุมัติไม่ได้ (Item ยังไม่ถูกยืนยัน)');
select pg_temp.ok(pg_temp.try_save('budget', 'ox', 2, pg_temp.bud('CBS', 'review', 5, '{"items":[{"id":"i1","code":"1","amount":777,"vat":0,"glCode":"","glName":""}]}')) like '%เฉพาะ GL Code%', 'บัญชีแก้วงเงินระหว่างรออนุมัติไม่ได้ (บัญชีแก้ได้เฉพาะ GL)');
select pg_temp.as_user(2);
select pg_temp.ok(pg_temp.try_save('budget', 'ox', 2, pg_temp.bud('CBS', 'active', 5, '{"items":[{"id":"i1","code":"1","amount":100000,"vat":0,"glCode":"510101","glName":"วัตถุดิบ"}]}')) like '%GL%', 'ผู้คุมงบเปิดใช้พร้อมแอบใส่ GL ไม่ได้');
select pg_temp.ok(pg_temp.try_save('budget', 'ox', 2, pg_temp.bud('CBS', 'active', 5)) = 'OK', 'ผู้คุมงบตรวจผ่านและเปิดใช้ OPEX ขั้นเดียว');
select pg_temp.ok(pg_temp.try_save('budget', 'ox', 3, pg_temp.bud('CBS', 'active', 5, '{"items":[{"id":"i1","code":"1","amount":100000,"vat":0,"glCode":"999999","glName":"x"}]}')) like '%GL%', 'ผู้คุมงบแก้ GL ไม่ได้');
select pg_temp.as_user(10);
select pg_temp.ok(pg_temp.try_save('budget', 'ox', 3, pg_temp.bud('CBS', 'active', 5, '{"items":[{"id":"i1","code":"1","amount":100000,"vat":0,"glCode":"520202","glName":"บัญชี"}]}')) = 'OK', 'บัญชีใส่ GL ได้หลังงบเปิดใช้');
select pg_temp.as_user(5);
select pg_temp.ok(pg_temp.try_save('budget', 'ox', 4, pg_temp.bud('CBS', 'active', 5, '{"items":[{"id":"i1","code":"1","amount":100000,"vat":0,"glCode":"999999","glName":"x"}]}')) like '%GL%', 'Business แก้ GL ไม่ได้');
select pg_temp.ok(pg_temp.try_save('budget', 'ox', 4, pg_temp.bud('CBS', 'active', 5, '{"items":[{"id":"i1","code":"1","amount":100000,"vat":0,"glCode":"520202","glName":"บัญชี"},{"id":"i2","code":"1.1","amount":0,"vat":0,"glCode":"","glName":""}]}')) = 'OK', 'Business เพิ่ม Item ย่อย OPEX ได้ (วงเงินรวมไม่เปลี่ยน)');

-- OPEX ที่ผู้คุมงบลงไว้ (setup): เจ้าของงบกดเปิดเอง · ผู้อื่นเปิดแทนไม่ได้
select pg_temp.as_user(2);
select pg_temp.ok(pg_temp.try_save('budget', 'os', 0, pg_temp.bud('CBS', 'pending_open', 5, '{"setup":true}')) = 'OK', 'ผู้คุมงบลงงบ OPEX ให้ Business (รอเปิดใช้)');
select pg_temp.ok(pg_temp.try_save('budget', 'os', 1, pg_temp.bud('CBS', 'active', 5, '{"setup":true}')) like '%ไม่ถูกขั้นตอน%', 'ผู้คุมงบเปิดใช้ OPEX แทน Business ไม่ได้');
select pg_temp.as_user(5);
select pg_temp.ok(pg_temp.try_save('budget', 'os', 1, pg_temp.bud('CBS', 'active', 5, '{"setup":true}')) = 'OK', 'Business เจ้าของงบกดขอดำเนินการใช้งบ OPEX ได้');
select pg_temp.ok(pg_temp.try_save('budget', 'cx', 8, pg_temp.bud('CAPEX', 'active', 5), true) like '%ลบงบ%', 'ลบงบที่เปิดใช้งานไม่ได้');

-- OPEX งบรวมที่ผู้คุมงบลงไว้ → Business ลง Item เอง → ผู้คุมงบยืนยัน Item (ไม่มี Memo) → GL เมื่อเปิดใช้แล้ว
select pg_temp.as_user(2);
select pg_temp.ok(pg_temp.try_save('budget', 'ob', 0, pg_temp.bud('CBS', 'pending_open', 5, '{"setup":true,"structure":"project","items":[]}')) = 'OK', 'ผู้คุมงบลงงบ OPEX แบบงบรวมทั้งโครงการ');
select pg_temp.as_user(5);
select pg_temp.ok(pg_temp.try_save('budget', 'ob', 1, pg_temp.bud('CBS', 'pending_open', 5, '{"setup":true,"structure":"items","items":[{"id":"a1","code":"1","amount":60000,"vat":0,"glCode":"","glName":""},{"id":"a2","code":"2","amount":40000,"vat":0,"glCode":"","glName":""}]}')) like '%ต้องบันทึกว่า Business เป็นผู้ลง%', 'Business ลง Item งบรวมโดยไม่บันทึก breakdown ไม่ได้ (ข้ามการยืนยันไม่ได้)');
select pg_temp.ok(pg_temp.try_save('budget', 'ob', 1, pg_temp.bud('CBS', 'pending_open', 5, '{"setup":true,"structure":"items","breakdown":{"by":"x","at":"2026-01-01"},"items":[{"id":"a1","code":"1","amount":60000,"vat":0,"glCode":"","glName":""},{"id":"a2","code":"2","amount":40000,"vat":0,"glCode":"","glName":""}]}')) = 'OK', 'Business ลง Item งบรวม (บันทึก breakdown) ได้');
select pg_temp.ok(pg_temp.try_save('budget', 'ob', 2, pg_temp.bud('CBS', 'active', 5, '{"setup":true,"structure":"items","breakdown":{"by":"x","at":"2026-01-01"},"items":[{"id":"a1","code":"1","amount":60000,"vat":0,"glCode":"","glName":""},{"id":"a2","code":"2","amount":40000,"vat":0,"glCode":"","glName":""}]}')) like '%ไม่ถูกขั้นตอน%', 'Business เปิดใช้ OPEX ที่ลง Item เองโดยไม่ผ่านผู้คุมงบไม่ได้');
select pg_temp.ok(pg_temp.try_save('budget', 'ob', 2, pg_temp.bud('CBS', 'active', 5, '{"setup":true,"structure":"items","items":[{"id":"a1","code":"1","amount":60000,"vat":0,"glCode":"","glName":""},{"id":"a2","code":"2","amount":40000,"vat":0,"glCode":"","glName":""}]}')) like '%ไม่ถูกขั้นตอน%', 'Business ลบ breakdown แล้วเปิดใช้ในรอบเดียวไม่ได้');
select pg_temp.ok(pg_temp.try_save('budget', 'ob', 2, pg_temp.bud('CBS', 'open_review', 5, '{"setup":true,"structure":"items","breakdown":{"by":"x","at":"2026-01-01"},"items":[{"id":"a1","code":"1","amount":60000,"vat":0,"glCode":"","glName":""},{"id":"a2","code":"2","amount":40000,"vat":0,"glCode":"","glName":""}]}')) = 'OK', 'Business ส่ง Item ให้ผู้คุมงบยืนยัน (รอผู้คุมงบตรวจ) ได้');
select pg_temp.ok(pg_temp.try_save('budget', 'ob', 3, pg_temp.bud('CBS', 'open_review', 5, '{"setup":true,"structure":"items","breakdown":{"by":"x","at":"2026-01-01"},"items":[{"id":"a1","code":"1","amount":70000,"vat":0,"glCode":"","glName":""},{"id":"a2","code":"2","amount":30000,"vat":0,"glCode":"","glName":""}]}')) like '%แก้รายการ%', 'ระหว่างรอผู้คุมงบยืนยัน แก้ Item ไม่ได้');
select pg_temp.ok(pg_temp.try_save('budget', 'ob', 3, pg_temp.bud('CBS', 'active', 5, '{"setup":true,"structure":"items","breakdown":{"by":"x","at":"2026-01-01"},"items":[{"id":"a1","code":"1","amount":60000,"vat":0,"glCode":"","glName":""},{"id":"a2","code":"2","amount":40000,"vat":0,"glCode":"","glName":""}]}')) like '%ไม่ถูกขั้นตอน%', 'Business ยืนยัน Item ของตัวเองไม่ได้');
select pg_temp.as_user(10);
select pg_temp.ok(pg_temp.try_save('budget', 'ob', 3, pg_temp.bud('CBS', 'open_review', 5, '{"setup":true,"structure":"items","breakdown":{"by":"x","at":"2026-01-01"},"items":[{"id":"a1","code":"1","amount":60000,"vat":0,"glCode":"510101","glName":"วัตถุดิบ"},{"id":"a2","code":"2","amount":40000,"vat":0,"glCode":"","glName":""}]}')) like '%เมื่อผู้คุมงบยืนยัน Item%', 'บัญชีใส่ GL ก่อนผู้คุมงบยืนยัน Item ไม่ได้');
select pg_temp.as_user(2);
select pg_temp.ok(pg_temp.try_save('budget', 'ob', 3, pg_temp.bud('CBS', 'open_returned', 5, '{"setup":true,"structure":"items","breakdown":{"by":"x","at":"2026-01-01"},"returnReason":"แก้วงเงิน","items":[{"id":"a1","code":"1","amount":60000,"vat":0,"glCode":"","glName":""},{"id":"a2","code":"2","amount":40000,"vat":0,"glCode":"","glName":""}]}')) = 'OK', 'ผู้คุมงบส่ง Item กลับให้แก้ได้');
select pg_temp.as_user(5);
select pg_temp.ok(pg_temp.try_save('budget', 'ob', 4, pg_temp.bud('CBS', 'open_review', 5, '{"setup":true,"structure":"items","items":[{"id":"a1","code":"1","amount":70000,"vat":0,"glCode":"","glName":""},{"id":"a2","code":"2","amount":30000,"vat":0,"glCode":"","glName":""}]}')) like '%ลบบันทึกการลง Item%', 'Business ลบ breakdown ตอนส่งกลับไม่ได้');
select pg_temp.ok(pg_temp.try_save('budget', 'ob', 4, pg_temp.bud('CBS', 'open_review', 5, '{"setup":true,"structure":"items","breakdown":{"by":"x","at":"2026-02-01"},"items":[{"id":"a1","code":"1","amount":70000,"vat":0,"glCode":"","glName":""},{"id":"a2","code":"2","amount":30000,"vat":0,"glCode":"","glName":""}]}')) = 'OK', 'Business แก้ Item แล้วส่งให้ผู้คุมงบยืนยันใหม่ได้');
select pg_temp.as_user(2);
select pg_temp.ok(pg_temp.try_save('budget', 'ob', 5, pg_temp.bud('CBS', 'active', 5, '{"setup":true,"structure":"items","breakdown":{"by":"x","at":"2026-02-01","confirmedBy":"y"},"items":[{"id":"a1","code":"1","amount":70000,"vat":0,"glCode":"","glName":""},{"id":"a2","code":"2","amount":30000,"vat":0,"glCode":"","glName":""}]}')) = 'OK', 'ผู้คุมงบยืนยัน Item และเปิดใช้งบ OPEX ได้');
select pg_temp.as_user(10);
select pg_temp.ok(pg_temp.try_save('budget', 'ob', 6, pg_temp.bud('CBS', 'active', 5, '{"setup":true,"structure":"items","breakdown":{"by":"x","at":"2026-02-01","confirmedBy":"y"},"items":[{"id":"a1","code":"1","amount":70000,"vat":0,"glCode":"510101","glName":"วัตถุดิบ"},{"id":"a2","code":"2","amount":30000,"vat":0,"glCode":"","glName":""}]}')) = 'OK', 'บัญชีใส่ GL ได้หลังผู้คุมงบยืนยัน Item (งบเปิดใช้แล้ว)');
select pg_temp.as_user(5);

-- ================================================================ คำขอเบิกใช้งบ
-- ขอเบิก: ต้องงบเปิดใช้ + เจ้าของงบ/ธุรการ + สถานะเริ่มต้นรอตรวจ
select pg_temp.as_user(5);
select pg_temp.ok(pg_temp.try_save('request', 'r0', 0, pg_temp.req('cx', 5, 'advance', 'approved')) like '%สร้างคำขอเบิกด้วยสถานะ%', 'Business สร้างคำขอเบิกเป็นอนุมัติแล้วเองไม่ได้');
select pg_temp.ok(pg_temp.try_save('request', 'r0', 0, pg_temp.req('cx', 5, 'advance', 'pending', '{"cuts":[{"id":"x1","kind":"clear","amount":10}]}')) like '%ต้องไม่มีเลขเอกสาร%', 'คำขอใหม่แนบการตัดงบมาเองไม่ได้');
select pg_temp.as_user(6);
select pg_temp.ok(pg_temp.try_save('request', 'r0', 0, pg_temp.req('cx', 6, 'advance', 'pending')) like '%เจ้าของงบ%', 'Biz2 ขอเบิกจากงบของ Biz1 ไม่ได้');
select pg_temp.as_user(5);
-- เงินทดรอง
select pg_temp.ok(pg_temp.try_save('request', 'ra', 0, pg_temp.req('cx', 5, 'advance', 'pending')) = 'OK', 'Business ขอเบิกเงินทดรองได้');
select pg_temp.ok(pg_temp.try_save('request', 'ra', 1, pg_temp.req('cx', 5, 'advance', 'approved', '{"cutRule":2}')) <> 'OK', 'Business อนุมัติใบเบิกตัวเองไม่ได้');
select pg_temp.as_user(9);
select pg_temp.ok(pg_temp.try_save('request', 'rx', 0, pg_temp.req('cx', 5, 'advance', 'pending')) = 'OK', 'ธุรการขอเบิกแทน Business ได้ (ในนามเจ้าของงบ)');
select pg_temp.ok(pg_temp.try_save('request', 'rx', 1, pg_temp.req('cx', 5, 'advance', 'approved', '{"cutRule":2}')) <> 'OK', 'ธุรการอนุมัติใบเบิกไม่ได้');
select pg_temp.as_user(2);
select pg_temp.ok(pg_temp.try_save('request', 'ra', 1, pg_temp.req('cx', 5, 'advance', 'approved', '{"cutRule":2}')) like '%จ่ายเงินทดรอง%', 'อนุมัติเงินทดรองโดยไม่บันทึกจ่ายเงินทดรองไม่ได้');
select pg_temp.ok(pg_temp.try_save('request', 'ra', 1, pg_temp.req('cx', 5, 'advance', 'approved', '{"cutRule":2,"docNo":"CAPEX-1","advance":{"amount":10000,"auto":true}}')) = 'OK', 'ผู้คุมงบอนุมัติ = จ่ายเงินทดรอง');
select pg_temp.ok(pg_temp.try_save('request', 'ra', 2, pg_temp.req('cx', 5, 'advance', 'approved', '{"cutRule":2,"docNo":"CAPEX-1","advance":{"amount":10000,"auto":true},"amount":1}')) like '%แก้ยอด%', 'ใบที่อนุมัติแล้วแก้ยอดไม่ได้');
-- v25: เงินทดรอง (กฎใหม่) — Business ส่งหลักฐานเคลียร์ → ผู้คุมงบตรวจ → ตัดงบ + ปิดยอด
select pg_temp.as_user(2);
select pg_temp.ok(pg_temp.try_save('request', 'ra', 2, pg_temp.req('cx', 5, 'advance', 'approved', '{"cutRule":2,"docNo":"CAPEX-1","advance":{"amount":10000,"auto":true},"cuts":[{"id":"c1","kind":"clear","amount":9000}]}')) like '%ตัดงบเคลียร์เงินทดรอง%', 'ผู้คุมงบตัดงบเคลียร์เองโดยที่ Business ยังไม่ส่งหลักฐานไม่ได้');
select pg_temp.ok(pg_temp.try_save('request', 'ra', 2, pg_temp.req('cx', 5, 'advance', 'approved', '{"cutRule":2,"docNo":"CAPEX-1","advance":{"amount":10000,"auto":true},"clearing":{"status":"approved","amount":9000}}')) like '%ไม่ถูกขั้นตอน%', 'ผู้คุมงบเขียนหลักฐานเคลียร์แทน Business ไม่ได้');
select pg_temp.as_user(5);
select pg_temp.ok(pg_temp.try_save('request', 'ra', 2, pg_temp.req('cx', 5, 'advance', 'approved', '{"cutRule":2,"docNo":"CAPEX-1","advance":{"amount":10000,"auto":true},"cuts":[{"id":"c1","kind":"clear","amount":9000}]}')) like '%ตัดงบเคลียร์เงินทดรอง%', 'Business ตัดงบเคลียร์เองไม่ได้ (ต้องให้ผู้คุมงบตรวจ)');
select pg_temp.ok(pg_temp.try_save('request', 'ra', 2, pg_temp.req('cx', 5, 'advance', 'closed', '{"cutRule":2,"docNo":"CAPEX-1","advance":{"amount":10000,"auto":true},"cuts":[{"id":"c1","kind":"clear","amount":9000}],"closed":{"actual":9000}}')) like '%ตัดงบเคลียร์เงินทดรอง%', 'Business ปิดยอดเงินทดรองเองไม่ได้');
select pg_temp.ok(pg_temp.try_save('request', 'ra', 2, pg_temp.req('cx', 5, 'advance', 'closed', '{"cutRule":2,"docNo":"CAPEX-1","advance":{"amount":10000,"auto":true}}')) like '%ยังไม่มีรายการตัดงบ%', 'ปิดยอดเงินทดรองโดยไม่เคลียร์ไม่ได้');
select pg_temp.ok(pg_temp.try_save('request', 'ra', 2, pg_temp.req('cx', 5, 'advance', 'approved', '{"cutRule":2,"docNo":"CAPEX-1","advance":{"amount":10000,"auto":true},"clearing":{"status":"pending","amount":9000,"attachments":[]}}')) like '%แนบหลักฐาน%', 'ส่งหลักฐานเคลียร์โดยไม่แนบไฟล์ไม่ได้');
select pg_temp.ok(pg_temp.try_save('request', 'ra', 2, pg_temp.req('cx', 5, 'advance', 'approved', '{"cutRule":2,"docNo":"CAPEX-1","advance":{"amount":10000,"auto":true},"clearing":{"status":"pending","amount":0,"attachments":[{"id":"f1","name":"receipt.pdf"}]}}')) like '%มากกว่า 0%', 'ส่งหลักฐานเคลียร์ยอด 0 ไม่ได้');
select pg_temp.ok(pg_temp.try_save('request', 'ra', 2, pg_temp.req('cx', 5, 'advance', 'approved', '{"cutRule":2,"docNo":"CAPEX-1","advance":{"amount":10000,"auto":true},"clearing":{"status":"pending","amount":9000,"attachments":[{"id":"f1","name":"receipt.pdf"}]}}')) = 'OK', 'Business ส่งหลักฐานเคลียร์ให้ผู้คุมงบตรวจ');
select pg_temp.ok(pg_temp.try_save('request', 'ra', 3, pg_temp.req('cx', 5, 'advance', 'approved', '{"cutRule":2,"docNo":"CAPEX-1","advance":{"amount":10000,"auto":true},"clearing":{"status":"approved","amount":9000,"attachments":[{"id":"f1","name":"receipt.pdf"}]}}')) like '%เฉพาะผู้คุมงบ%', 'Business ตรวจผ่านหลักฐานของตัวเองไม่ได้');
select pg_temp.ok(pg_temp.try_save('request', 'ra', 3, pg_temp.req('cx', 5, 'advance', 'approved', '{"cutRule":2,"docNo":"CAPEX-1","advance":{"amount":10000,"auto":true},"clearing":{"status":"pending","amount":1,"attachments":[{"id":"f1","name":"receipt.pdf"}]}}')) like '%ไม่ถูกขั้นตอน%', 'แก้หลักฐานเคลียร์ระหว่างรอผู้คุมงบตรวจไม่ได้');
select pg_temp.as_user(2);
select pg_temp.ok(pg_temp.try_save('request', 'ra', 3, pg_temp.req('cx', 5, 'advance', 'approved', '{"cutRule":2,"docNo":"CAPEX-1","advance":{"amount":10000,"auto":true},"clearing":{"status":"pending","amount":1,"attachments":[{"id":"f1","name":"receipt.pdf"}]}}')) like '%ไม่ถูกขั้นตอน%', 'ผู้คุมงบแก้ยอดหลักฐานเคลียร์เองไม่ได้');
select pg_temp.ok(pg_temp.try_save('request', 'ra', 3, pg_temp.req('cx', 5, 'advance', 'closed', '{"cutRule":2,"docNo":"CAPEX-1","advance":{"amount":10000,"auto":true},"clearing":{"status":"approved","amount":9000,"attachments":[{"id":"f1","name":"receipt.pdf"}]},"cuts":[{"id":"c1","kind":"clear","amount":8000}],"closed":{"actual":8000}}')) like '%เท่ากับยอดที่ Business แจ้ง%', 'ตัดงบเคลียร์ไม่เท่ายอดที่ Business แจ้งไม่ได้ (ต้องส่งกลับ)');
select pg_temp.ok(pg_temp.try_save('request', 'ra', 3, pg_temp.req('cx', 5, 'advance', 'approved', '{"cutRule":2,"docNo":"CAPEX-1","advance":{"amount":10000,"auto":true},"clearing":{"status":"returned","amount":9000,"attachments":[{"id":"f1","name":"receipt.pdf"}]}}')) like '%ต้องระบุเหตุผล%', 'ส่งกลับหลักฐานเคลียร์โดยไม่ระบุเหตุผลไม่ได้');
select pg_temp.ok(pg_temp.try_save('request', 'ra', 3, pg_temp.req('cx', 5, 'advance', 'approved', '{"cutRule":2,"docNo":"CAPEX-1","advance":{"amount":10000,"auto":true},"clearing":{"status":"returned","amount":9000,"returnReason":"ใบเสร็จไม่ครบ","attachments":[{"id":"f1","name":"receipt.pdf"}]}}')) = 'OK', 'ผู้คุมงบส่งหลักฐานเคลียร์กลับพร้อมเหตุผล');
select pg_temp.as_user(5);
select pg_temp.ok(pg_temp.try_save('request', 'ra', 4, pg_temp.req('cx', 5, 'advance', 'approved', '{"cutRule":2,"docNo":"CAPEX-1","advance":{"amount":10000,"auto":true},"clearing":{"status":"pending","amount":9500,"attachments":[{"id":"f1","name":"receipt.pdf"}]}}')) = 'OK', 'Business แก้แล้วส่งหลักฐานเคลียร์ใหม่');
select pg_temp.as_user(2);
select pg_temp.ok(pg_temp.try_save('request', 'ra', 5, pg_temp.req('cx', 5, 'advance', 'closed', '{"cutRule":2,"docNo":"CAPEX-1","advance":{"amount":10000,"auto":true},"clearing":{"status":"approved","amount":9500,"attachments":[{"id":"f1","name":"receipt.pdf"}]},"cuts":[{"id":"c1","kind":"clear","amount":9500}],"closed":{"actual":9500}}')) = 'OK', 'ผู้คุมงบตรวจผ่าน → ตัดงบตามยอดที่ Business แจ้ง + ปิดยอด');
select pg_temp.ok(pg_temp.try_save('request', 'ra', 6, pg_temp.req('cx', 5, 'advance', 'closed', '{"cutRule":2,"docNo":"CAPEX-1","advance":{"amount":10000,"auto":true},"clearing":{"status":"approved","amount":9500,"attachments":[{"id":"f1","name":"receipt.pdf"}]},"cuts":[{"id":"c1","kind":"clear","amount":1}],"closed":{"actual":9500}}')) like '%แก้ไข%', 'แก้ยอดการตัดงบที่บันทึกแล้วไม่ได้');
-- ธุรการส่งหลักฐานเคลียร์แทน Business
select pg_temp.as_user(2);
select pg_temp.ok(pg_temp.try_save('request', 'rx', 1, pg_temp.req('cx', 5, 'advance', 'approved', '{"cutRule":2,"docNo":"CAPEX-2","advance":{"amount":10000,"auto":true}}')) = 'OK', 'ผู้คุมงบอนุมัติใบที่ธุรการขอ');
select pg_temp.as_user(9);
select pg_temp.ok(pg_temp.try_save('request', 'rx', 2, pg_temp.req('cx', 5, 'advance', 'approved', '{"cutRule":2,"docNo":"CAPEX-2","advance":{"amount":10000,"auto":true},"clearing":{"status":"pending","amount":10000,"attachments":[{"id":"f1","name":"receipt.pdf"}]}}')) = 'OK', 'ธุรการส่งหลักฐานเคลียร์เงินทดรองแทน Business ได้');
select pg_temp.as_user(2);
select pg_temp.ok(pg_temp.try_save('request', 'rx', 3, pg_temp.req('cx', 5, 'advance', 'closed', '{"cutRule":2,"docNo":"CAPEX-2","advance":{"amount":10000,"auto":true},"clearing":{"status":"approved","amount":10000,"attachments":[{"id":"f1","name":"receipt.pdf"}]},"cuts":[{"id":"c2","kind":"clear","amount":10000}],"closed":{"actual":10000}}')) = 'OK', 'ผู้คุมงบตรวจผ่านหลักฐานที่ธุรการส่ง → ตัดงบ + ปิดยอด');

-- สำรองจ่าย / จ่ายตรง: ตัดงบอัตโนมัติตอนอนุมัติ
select pg_temp.as_user(5);
select pg_temp.ok(pg_temp.try_save('request', 'rr', 0, pg_temp.req('cx', 5, 'reimburse', 'pending')) = 'OK', 'Business ขอเบิกสำรองจ่ายได้');
select pg_temp.ok(pg_temp.try_save('request', 'rr', 1, pg_temp.req('cx', 5, 'reimburse', 'closed', '{"cutRule":2,"cuts":[{"id":"a1","kind":"reimburse","amount":10000,"auto":true}]}')) <> 'OK', 'Business ปิดยอดสำรองจ่ายเองไม่ได้');
select pg_temp.as_user(2);
select pg_temp.ok(pg_temp.try_save('request', 'rr', 1, pg_temp.req('cx', 5, 'reimburse', 'closed', '{"cutRule":2,"cuts":[{"id":"a1","kind":"reimburse","amount":10000}]}')) like '%ตัดงบอัตโนมัติ%', 'ตัดงบสำรองจ่ายโดยไม่ใช่รายการอัตโนมัติไม่ได้');
select pg_temp.ok(pg_temp.try_save('request', 'rr', 1, pg_temp.req('cx', 5, 'reimburse', 'closed', '{"cutRule":2,"cuts":[{"id":"a1","kind":"reimburse","amount":10000,"auto":true}]}')) = 'OK', 'ผู้คุมงบอนุมัติสำรองจ่าย → ตัดงบและปิดยอดอัตโนมัติ');

-- PR/PO: จัดซื้อบันทึก PO · ผู้คุมงบปิดยอด
select pg_temp.as_user(5);
select pg_temp.ok(pg_temp.try_save('request', 'rp', 0, pg_temp.req('cx', 5, 'prpo', 'pending')) = 'OK', 'Business ขอเบิกแบบ PR/PO ได้');
select pg_temp.as_user(2);
select pg_temp.ok(pg_temp.try_save('request', 'rp', 1, pg_temp.req('cx', 5, 'prpo', 'approved', '{"cutRule":2,"docNo":"CAPEX-3"}')) = 'OK', 'ผู้คุมงบอนุมัติใบ PR/PO');
select pg_temp.ok(pg_temp.try_save('request', 'rp', 2, pg_temp.req('cx', 5, 'prpo', 'approved', '{"cutRule":2,"docNo":"CAPEX-3","cuts":[{"id":"p1","kind":"po","amount":9500}]}')) like '%PR/PO%', 'ผู้คุมงบบันทึก PO แทนจัดซื้อไม่ได้');
select pg_temp.as_user(5);
select pg_temp.ok(pg_temp.try_save('request', 'rp', 2, pg_temp.req('cx', 5, 'prpo', 'approved', '{"cutRule":2,"docNo":"CAPEX-3","cuts":[{"id":"p1","kind":"po","amount":9500}]}')) like '%PR/PO%', 'Business บันทึก PO เองไม่ได้');
select pg_temp.as_user(4);
select pg_temp.ok(pg_temp.try_save('request', 'rp', 2, pg_temp.req('cx', 5, 'prpo', 'approved', '{"cutRule":2,"docNo":"CAPEX-3","cuts":[{"id":"p1","kind":"po","amount":9500}]}')) = 'OK', 'จัดซื้อบันทึก PO (ตัดงบตามยอด PO)');
select pg_temp.as_user(2);
select pg_temp.ok(pg_temp.try_save('request', 'rp', 3, pg_temp.req('cx', 5, 'prpo', 'closed', '{"cutRule":2,"docNo":"CAPEX-3","cuts":[{"id":"p1","kind":"po","amount":9500}],"closed":{"actual":9500}}')) = 'OK', 'ผู้คุมงบยืนยันยอดและปิดยอด PR/PO');
select pg_temp.as_user(5);
select pg_temp.ok(pg_temp.try_save('request', 'rp', 4, pg_temp.req('cx', 5, 'prpo', 'approved', '{"cutRule":2,"docNo":"CAPEX-3"}')) <> 'OK', 'เปิดใบที่ปิดยอดแล้วกลับมาไม่ได้');
select pg_temp.ok(pg_temp.try_save('request', 'rp', 4, pg_temp.req('cx', 5, 'prpo', 'closed', '{"cutRule":2,"docNo":"CAPEX-3"}'), true) like '%ลบใบเบิก%', 'ลบใบเบิกที่ปิดยอดแล้วไม่ได้');

-- ใบเก่า (ก่อนกฎตัดงบใหม่ ไม่มี cutRule): ผู้คุมงบจ่ายทดรอง / เคลียร์ / ปิดยอด ตามเดิม · Business เคลียร์เองไม่ได้
reset role;
insert into public.v2_docs (kind, id, company, owner_id, requester_id, budget_id, department, data, version, deleted, updated_by)
  select 'request', 'rl', 'PBI', '00000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000005', 'cx', 'ฝ่ายวิศวกรรม',
         pg_temp.req('cx', 5, 'advance', 'approved', '{"docNo":"CAPEX-9"}'), 1, false, '00000000-0000-0000-0000-000000000002';
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.ok(pg_temp.try_save('request', 'rl', 1, pg_temp.req('cx', 5, 'advance', 'approved', '{"docNo":"CAPEX-9","cuts":[{"id":"l1","kind":"clear","amount":5000}]}')) like '%ผู้คุมงบ%', 'ใบเก่า: Business เคลียร์เงินทดรองเองไม่ได้ (ใช้ขั้นตอนเดิม)');
select pg_temp.as_user(2);
select pg_temp.ok(pg_temp.try_save('request', 'rl', 1, pg_temp.req('cx', 5, 'advance', 'approved', '{"docNo":"CAPEX-9","advance":{"amount":10000}}')) = 'OK', 'ใบเก่า: ผู้คุมงบจ่ายเงินทดรอง');
select pg_temp.ok(pg_temp.try_save('request', 'rl', 2, pg_temp.req('cx', 5, 'advance', 'closed', '{"docNo":"CAPEX-9","advance":{"amount":10000},"cuts":[{"id":"l1","kind":"clear","amount":5000}],"closed":{"actual":5000}}')) = 'OK', 'ใบเก่า: ผู้คุมงบเคลียร์และปิดยอดตามเดิม');

-- ================================================================ คำขอเพิ่มงบ
select pg_temp.as_user(5);
select pg_temp.ok(pg_temp.try_save('change', 'g1', 0, jsonb_build_object('budgetId', 'cx', 'state', 'approved', 'lines', '[]'::jsonb)) like '%สร้างคำขอเพิ่มงบด้วยสถานะ%', 'Business สร้างคำขอเพิ่มงบเป็นยืนยันแล้วเองไม่ได้');
select pg_temp.ok(pg_temp.try_save('change', 'g1', 0, jsonb_build_object('budgetId', 'cx', 'state', 'draft', 'lines', '[{"itemId":"i1","amount":5000}]'::jsonb)) = 'OK', 'Business สร้างคำขอเพิ่มงบ (ร่าง) ได้');
select pg_temp.ok(pg_temp.try_save('change', 'g1', 1, jsonb_build_object('budgetId', 'cx', 'state', 'approved', 'lines', '[{"itemId":"i1","amount":5000}]'::jsonb)) like '%ไม่ถูกขั้นตอน%', 'Business ยืนยันเพิ่มงบเองไม่ได้');
select pg_temp.ok(pg_temp.try_save('change', 'g1', 1, jsonb_build_object('budgetId', 'cx', 'state', 'review', 'lines', '[{"itemId":"i1","amount":5000}]'::jsonb)) like '%ต้องแนบเอกสาร%', 'v40: Business ส่งคำขอเพิ่มงบโดยไม่แนบไฟล์ไม่ได้');
select pg_temp.ok(pg_temp.try_save('change', 'g1', 1, jsonb_build_object('budgetId', 'cx', 'state', 'review', 'attachments', '[]'::jsonb, 'lines', '[{"itemId":"i1","amount":5000}]'::jsonb)) like '%ต้องแนบเอกสาร%', 'v40: แนบรายการว่างก็ส่งไม่ได้');
select pg_temp.ok(pg_temp.try_save('change', 'g1', 1, jsonb_build_object('budgetId', 'cx', 'state', 'review', 'attachments', '[{"id":"f1","name":"a.pdf"}]'::jsonb, 'lines', '[{"itemId":"i1","amount":5000}]'::jsonb)) = 'OK', 'Business ส่งคำขอเพิ่มงบ (แนบเอกสารแล้ว)');
select pg_temp.as_user(2);
select pg_temp.ok(pg_temp.try_save('change', 'g1', 2, jsonb_build_object('budgetId', 'cx', 'state', 'approved', 'lines', '[{"itemId":"i1","amount":5000}]'::jsonb)) = 'OK', 'ผู้คุมงบยืนยันเพิ่มงบ');
select pg_temp.ok(pg_temp.try_save('change', 'g1', 3, jsonb_build_object('budgetId', 'cx', 'state', 'approved', 'lines', '[{"itemId":"i1","amount":999999}]'::jsonb)) like '%ยืนยันแล้วแก้ไม่ได้%', 'คำขอเพิ่มงบที่ยืนยันแล้วแก้ไม่ได้');
select pg_temp.as_user(9);
select pg_temp.ok(pg_temp.try_save('change', 'g2', 0, jsonb_build_object('budgetId', 'cx', 'state', 'draft', 'lines', '[]'::jsonb)) = 'OK', 'ธุรการขอเพิ่มงบแทน Business ได้');
-- v29: ผู้คุมงบบันทึกเพิ่มงบแทนหน่วยงานได้ (หน่วยงานแจ้งผลที่อนุมัติแล้วมาทางผู้คุมงบ) · บัญชี / จัดซื้อยังทำไม่ได้
select pg_temp.as_user(2);
select pg_temp.ok(pg_temp.try_save('change', 'g3', 0, jsonb_build_object('budgetId', 'cx', 'state', 'draft', 'filedBy', '00000000-0000-0000-0000-000000000002', 'lines', '[{"itemId":"i1","amount":3000}]'::jsonb)) = 'OK', 'ผู้คุมงบบันทึกคำขอเพิ่มงบแทนหน่วยงานได้');
select pg_temp.ok(pg_temp.try_save('change', 'g3', 1, jsonb_build_object('budgetId', 'cx', 'state', 'review', 'filedBy', '00000000-0000-0000-0000-000000000002', 'attachments', '[{"id":"f2","name":"b.pdf"}]'::jsonb, 'lines', '[{"itemId":"i1","amount":3000}]'::jsonb)) = 'OK', 'ผู้คุมงบแนบหลักฐานแล้วส่งยืนยัน (draft → review) ได้');
select pg_temp.ok(pg_temp.try_save('change', 'g3', 2, jsonb_build_object('budgetId', 'cx', 'state', 'approved', 'filedBy', '00000000-0000-0000-0000-000000000002', 'lines', '[{"itemId":"i1","amount":3000}]'::jsonb)) = 'OK', 'ผู้คุมงบยืนยันเพิ่มงบที่บันทึกแทนหน่วยงานได้');
select pg_temp.as_user(10);
select pg_temp.ok(pg_temp.try_save('change', 'g4', 0, jsonb_build_object('budgetId', 'cx', 'state', 'draft', 'lines', '[{"itemId":"i1","amount":3000}]'::jsonb)) like '%ไม่มีสิทธิ์บันทึกเอกสารชนิดนี้%', 'บัญชีบันทึกคำขอเพิ่มงบไม่ได้');

-- ================================================================ สวิตช์ปิดฉุกเฉิน
reset role;
update public.v2_settings set value = 'off' where key = 'enforce_rules';
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.ok(pg_temp.try_save('budget', 'cz', 0, pg_temp.bud('CAPEX', 'active', 5)) = 'OK', 'ปิดกฎฉุกเฉิน (off): สร้างงบเปิดใช้เองได้ — ใช้เมื่อกฎเข้มเกินเท่านั้น');
reset role;
update public.v2_settings set value = 'on' where key = 'enforce_rules';
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.ok(pg_temp.try_save('budget', 'cz2', 0, pg_temp.bud('CAPEX', 'active', 5)) like '%สร้างงบด้วยสถานะ%', 'เปิดกฎกลับ (on): บังคับอีกครั้ง');

reset role;

-- ================================================================ บัญชีล้วน: แก้งบได้เฉพาะ GL Code (ข้อมูลอื่นของงบแก้ไม่ได้)
reset role;
set role authenticated;
select pg_temp.as_user(2);
select pg_temp.ok(pg_temp.try_save('budget', 'gl1', 0, pg_temp.bud('CBS', 'pending_open', 5, '{"setup":true}')) = 'OK', 'ผู้คุมงบลงงบ OPEX ให้ทดสอบบัญชี');
select pg_temp.as_user(5);
select pg_temp.ok(pg_temp.try_save('budget', 'gl1', 1, pg_temp.bud('CBS', 'active', 5, '{"setup":true,"history":[{"action":"เปิดใช้"}]}')) = 'OK', 'Business เปิดใช้งบ OPEX ทดสอบบัญชี');
select pg_temp.as_user(10);
select pg_temp.ok(pg_temp.try_save('budget', 'gln', 0, pg_temp.bud('CBS', 'draft', 10)) like '%บัญชีสร้างงบไม่ได้%', 'บัญชีสร้างงบร่างไม่ได้ (แม้ในนามตัวเอง)');
select pg_temp.ok(pg_temp.try_save('budget', 'gln', 0, pg_temp.bud('CBS', 'draft', 5)) like '%บัญชีสร้างงบไม่ได้%', 'บัญชีสร้างงบร่างในนาม Business ไม่ได้');
select pg_temp.ok(pg_temp.try_save('budget', 'gl1', 2, pg_temp.bud('CBS', 'active', 5, '{"setup":true,"name":"ชื่อใหม่","history":[{"action":"เปิดใช้"}]}')) like '%เฉพาะ GL Code%', 'บัญชีแก้ชื่อโครงการของงบที่เปิดใช้แล้วไม่ได้');
select pg_temp.ok(pg_temp.try_save('budget', 'gl1', 2, pg_temp.bud('CBS', 'active', 5, '{"setup":true,"history":[{"action":"เปิดใช้"}],"items":[{"id":"i1","code":"1","amount":100000,"vat":0,"glCode":"","glName":""},{"id":"i2","code":"1.1","amount":0,"vat":0,"glCode":"","glName":""}]}')) like '%เฉพาะ GL Code%', 'บัญชีเพิ่ม Item ย่อยไม่ได้');
select pg_temp.ok(pg_temp.try_save('budget', 'gl1', 2, pg_temp.bud('CBS', 'active', 5, '{"setup":true,"history":[{"action":"เปิดใช้"}],"items":[{"id":"i1","code":"1","name":"แก้ชื่อ Item","amount":100000,"vat":0,"glCode":"","glName":""}]}')) like '%เฉพาะ GL Code%', 'บัญชีแก้ชื่อ Item ไม่ได้');
select pg_temp.ok(pg_temp.try_save('budget', 'gl1', 2, pg_temp.bud('CBS', 'active', 5, '{"setup":true,"history":[],"items":[{"id":"i1","code":"1","amount":100000,"vat":0,"glCode":"510101","glName":"x"}]}')) like '%เฉพาะ GL Code%', 'บัญชีลบประวัติของงบไม่ได้ (ต่อท้ายได้อย่างเดียว)');
select pg_temp.ok(pg_temp.try_save('budget', 'gl1', 2, pg_temp.bud('CBS', 'active', 5, '{"setup":true,"history":[{"action":"เปิดใช้"}],"items":[{"id":"i1","code":"1","amount":100000,"vat":0,"glCode":"510101","glName":"ค่าบริการ"}]}')) = 'OK', 'บัญชีใส่ GL ได้ (ข้อมูลอื่นเหมือนเดิม)');
select pg_temp.ok(pg_temp.try_save('budget', 'gl1', 3, pg_temp.bud('CBS', 'active', 5, '{"setup":true,"history":[{"action":"เปิดใช้"},{"action":"บัญชีใส่ GL Code"}],"updatedAt":"2026-01-01","items":[{"id":"i1","code":"1","amount":100000,"vat":0,"glCode":"520202","glName":"แก้ GL"}]}')) = 'OK', 'บัญชีแก้ GL พร้อมต่อท้ายประวัติได้');
select pg_temp.ok(pg_temp.try_save('budget', 'gl1', 4, pg_temp.bud('CBS', 'active', 5), true) like '%บัญชีลบงบไม่ได้%', 'บัญชีลบงบไม่ได้');
select pg_temp.as_user(2);
select pg_temp.ok(pg_temp.try_save('budget', 'gl1', 4, pg_temp.bud('CBS', 'active', 5, '{"setup":true,"name":"ผู้คุมงบแก้ชื่อ","history":[{"action":"เปิดใช้"},{"action":"บัญชีใส่ GL Code"}],"updatedAt":"2026-01-01","items":[{"id":"i1","code":"1","amount":100000,"vat":0,"glCode":"520202","glName":"แก้ GL"}]}')) not like '%เฉพาะ GL Code%', 'ผู้คุมงบไม่ติดกฎ "บัญชีล้วน" (แก้ข้อมูลทั่วไปของงบได้ตามสิทธิ์เดิม)');

-- ================================================================ งบที่เปิดใช้แล้ว: ผู้ที่ไม่ใช่ผู้คุมงบแก้ได้เฉพาะ Item / Plan Cashflow
reset role;
insert into public.v2_docs (kind, id, company, owner_id, requester_id, budget_id, department, data, version, deleted) values
  ('budget', 'ga1', 'PBI', '00000000-0000-0000-0000-000000000005', '', '', 'ฝ่ายวิศวกรรม', pg_temp.bud('CBS', 'active', 5, '{"revisions":[{"no":0,"total":100000}]}'), 1, false),
  ('budget', 'ga2', 'PBI', '00000000-0000-0000-0000-000000000005', '', '', 'ฝ่ายวิศวกรรม', pg_temp.bud('CBS', 'active', 5, '{"revisions":[{"no":0,"total":100000}]}'), 1, false),
  ('budget', 'ga3', 'PBI', '00000000-0000-0000-0000-000000000005', '', '', 'ฝ่ายวิศวกรรม', pg_temp.bud('CAPEX', 'active', 5, '{"revisions":[{"no":0,"total":100000}]}'), 1, false),
  ('budget', 'ga4', 'PBI', '00000000-0000-0000-0000-000000000005', '', '', 'ฝ่ายวิศวกรรม', pg_temp.bud('CBS', 'active', 5, '{"revisions":[{"no":0,"total":100000}]}'), 1, false),
  ('budget', 'ga5', 'PBI', '00000000-0000-0000-0000-000000000005', '', '', 'ฝ่ายวิศวกรรม', pg_temp.bud('CBS', 'active', 5, '{"revisions":[{"no":0,"total":100000}]}'), 1, false);
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.ok(pg_temp.try_save('budget', 'ga1', 1, pg_temp.bud('CBS', 'active', 5, '{"revisions":[{"no":0,"total":100000}],"name":"ชื่อใหม่"}')) like '%แก้ชื่อ / ข้อมูลทั่วไป%', 'Business แก้ชื่อโครงการของงบที่เปิดใช้แล้วไม่ได้');
select pg_temp.ok(pg_temp.try_save('budget', 'ga1', 1, pg_temp.bud('CBS', 'active', 5, '{"revisions":[{"no":0,"total":100000}],"note":"x"}')) like '%แก้ชื่อ / ข้อมูลทั่วไป%', 'Business แก้หมายเหตุ/ข้อมูลทั่วไปของงบที่เปิดใช้แล้วไม่ได้');
select pg_temp.ok(pg_temp.try_save('budget', 'ga5', 1, pg_temp.bud('CBS', 'active', 5, '{"revisions":[{"no":0,"total":100000}],"formSign":{"signerName":"ผู้ขอ","reviewers":["หัวหน้า"],"approvers":["ประธาน"]}}')) = 'OK', 'Business แก้ผู้ลงนามในใบสรุปขออนุมัติ (formSign) ของงบที่เปิดใช้แล้วได้');
select pg_temp.ok(pg_temp.try_save('budget', 'ga1', 1, pg_temp.bud('CBS', 'active', 5, '{"revisions":[{"no":0,"total":100000}],"items":[{"id":"i1","code":"1","amount":100000,"vat":0,"glCode":"","glName":""},{"id":"i2","code":"1.1","amount":0,"vat":0,"glCode":"","glName":""}],"history":[{"action":"เพิ่ม Item ย่อย"}]}')) = 'OK', 'Business เพิ่ม Item ย่อย (+ประวัติ) ในงบที่เปิดใช้แล้วได้');
select pg_temp.ok(pg_temp.try_save('budget', 'ga3', 1, pg_temp.bud('CAPEX', 'active', 5, '{"revisions":[{"no":0,"total":100000}],"cashflow":{"i1":{"2026-11":1000}},"cashflowAt":"2026-11-01","cashflowBy":"x"}')) = 'OK', 'Business วาง Plan Cashflow (cashflow / cashflowAt / cashflowBy) ได้');
select pg_temp.ok(pg_temp.try_save('budget', 'ga3', 2, pg_temp.bud('CAPEX', 'active', 5, '{"revisions":[{"no":0,"total":100000}],"cashflow":{"i1":{"2026-11":1000}},"cashflowSkip":{"2026-12":{"by":"x"}},"cashflowAt":"2026-11-01","cashflowBy":"x"}')) = 'OK', 'Business กด "เดือนนี้ไม่มีแผน" (cashflowSkip) ได้');
select pg_temp.as_user(9);
select pg_temp.ok(pg_temp.try_save('budget', 'ga2', 1, pg_temp.bud('CBS', 'active', 5, '{"revisions":[{"no":0,"total":100000}],"name":"ธุรการแก้ชื่อ"}')) like '%แก้ชื่อ / ข้อมูลทั่วไป%', 'ธุรการแก้ชื่อโครงการของงบที่เปิดใช้แล้วไม่ได้');
select pg_temp.ok(pg_temp.try_save('budget', 'ga2', 1, pg_temp.bud('CBS', 'active', 5, '{"revisions":[{"no":0,"total":100000}],"items":[{"id":"i1","code":"1","amount":100000,"vat":0,"glCode":"","glName":""},{"id":"i2","code":"1.1","amount":0,"vat":0,"glCode":"","glName":""}]}')) = 'OK', 'ธุรการเพิ่ม Item ย่อยแทน Business ได้');
select pg_temp.as_user(2);
select pg_temp.ok(pg_temp.try_save('budget', 'ga4', 1, pg_temp.bud('CBS', 'active', 5, '{"revisions":[{"no":0,"total":100000}],"name":"ผู้คุมงบแก้ชื่อ"}')) = 'OK', 'ผู้คุมงบแก้ชื่อโครงการของงบที่เปิดใช้แล้วได้ (สิทธิ์เดิม)');

-- ================================================================ การมองเห็นงบตามสถานะ (v2_load)
reset role;
create or replace function pg_temp.bids() returns text language sql as $$
  select coalesce(string_agg(x ->> 'id', ',' order by x ->> 'id'), '') from jsonb_array_elements(public.v2_load() -> 'docs') x where x ->> 'kind' = 'budget' and (x ->> 'id') like 'vz%'
$$;
grant execute on function pg_temp.bids() to public;
insert into public.v2_docs (kind, id, company, owner_id, requester_id, budget_id, department, data, version, deleted) values
  ('budget', 'vz_draft',  'PBI', '00000000-0000-0000-0000-000000000005', '', '', 'ฝ่ายวิศวกรรม', pg_temp.bud('CBS', 'draft', 5), 1, false),
  ('budget', 'vz_review', 'PBI', '00000000-0000-0000-0000-000000000005', '', '', 'ฝ่ายวิศวกรรม', pg_temp.bud('CBS', 'review', 5, '{"submittedAt":"2026-01-01"}'), 1, false),
  ('budget', 'vz_return', 'PBI', '00000000-0000-0000-0000-000000000005', '', '', 'ฝ่ายวิศวกรรม', pg_temp.bud('CBS', 'returned', 5, '{"submittedAt":"2026-01-01"}'), 1, false),
  ('budget', 'vz_setup',  'PBI', '00000000-0000-0000-0000-000000000005', '', '', 'ฝ่ายวิศวกรรม', pg_temp.bud('CAPEX', 'pending_open', 5, '{"setup":true}'), 1, false),
  ('budget', 'vz_active', 'PBI', '00000000-0000-0000-0000-000000000005', '', '', 'ฝ่ายวิศวกรรม', pg_temp.bud('CBS', 'active', 5), 1, false),
  ('budget', 'vz_cxl_d',  'PBI', '00000000-0000-0000-0000-000000000005', '', '', 'ฝ่ายวิศวกรรม', pg_temp.bud('CBS', 'cancelled', 5), 1, false),
  ('budget', 'vz_cxl_s',  'PBI', '00000000-0000-0000-0000-000000000005', '', '', 'ฝ่ายวิศวกรรม', pg_temp.bud('CBS', 'cancelled', 5, '{"submittedAt":"2026-01-01"}'), 1, false),
  -- ส่งกลับให้แก้ (ขั้นอนุมัติ / ขั้นขอดำเนินการใช้งบ): เรื่องระหว่างผู้คุมงบกับเจ้าของงบ — ผู้ดูแบบสรุปไม่เห็น
  ('budget', 'vz_ret2',   'PBI', '00000000-0000-0000-0000-000000000005', '', '', 'ฝ่ายวิศวกรรม', pg_temp.bud('CBS', 'returned', 5, '{"submittedAt":"2026-01-01"}'), 1, false),
  ('budget', 'vz_oret',   'PBI', '00000000-0000-0000-0000-000000000005', '', '', 'ฝ่ายวิศวกรรม', pg_temp.bud('CAPEX', 'open_returned', 5, '{"setup":true}'), 1, false);
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.ok(pg_temp.bids() = 'vz_active,vz_cxl_d,vz_cxl_s,vz_draft,vz_oret,vz_ret2,vz_return,vz_review,vz_setup', 'เจ้าของงบเห็นงบของตัวเองทุกสถานะ (' || pg_temp.bids() || ')');
select pg_temp.as_user(2);
select pg_temp.ok(pg_temp.bids() = 'vz_active,vz_cxl_s,vz_oret,vz_ret2,vz_return,vz_review,vz_setup', 'ผู้คุมงบเห็นเฉพาะงบที่ส่งแล้ว — ไม่เห็นร่างที่ยังไม่ส่ง (เจ้าของงบเห็นคนเดียว) (' || pg_temp.bids() || ')');
-- ร่างที่ยังไม่ส่ง: ผู้คุมงบแก้ / ส่ง / ยกเลิก / ลบ / สร้างแทนไม่ได้
select pg_temp.ok(pg_temp.try_save('budget', 'vz_draft', 1, pg_temp.bud('CBS', 'draft', 5, '{"name":"ผู้คุมงบแก้ร่าง"}')) like '%ร่างงบที่ยังไม่ส่งแก้ได้เฉพาะเจ้าของงบ%', 'ผู้คุมงบแก้ร่างที่ยังไม่ส่งไม่ได้');
select pg_temp.ok(pg_temp.try_save('budget', 'vz_draft', 1, pg_temp.bud('CBS', 'review', 5)) like '%ร่างงบที่ยังไม่ส่งแก้ได้เฉพาะเจ้าของงบ%', 'ผู้คุมงบส่งร่างของ Business เข้ารออนุมัติแทนไม่ได้');
select pg_temp.ok(pg_temp.try_save('budget', 'vz_draft', 1, pg_temp.bud('CBS', 'cancelled', 5)) like '%ร่างงบที่ยังไม่ส่งแก้ได้เฉพาะเจ้าของงบ%', 'ผู้คุมงบยกเลิกร่างของ Business ไม่ได้');
select pg_temp.ok(pg_temp.try_save('budget', 'vz_draft', 1, pg_temp.bud('CBS', 'draft', 5), true) like '%ร่างงบที่ยังไม่ส่งลบได้เฉพาะเจ้าของงบ%', 'ผู้คุมงบลบร่างของ Business ไม่ได้');
select pg_temp.ok(pg_temp.try_save('budget', 'vz_new_draft', 0, pg_temp.bud('CBS', 'draft', 5)) like '%สร้างร่างงบได้เฉพาะเจ้าของงบ%', 'ผู้คุมงบสร้างร่างในนามเจ้าของงบไม่ได้');
-- ส่งกลับแล้ว: ผู้คุมงบยังส่งใหม่ / ยกเลิกแทนได้ (ผ่านการส่งมาแล้ว)
select pg_temp.ok(pg_temp.try_save('budget', 'vz_return', 1, pg_temp.bud('CBS', 'cancelled', 5, '{"submittedAt":"2026-01-01"}')) = 'OK', 'ผู้คุมงบยกเลิกงบที่ส่งกลับแล้วได้');
select pg_temp.ok(pg_temp.try_save('budget', 'vz_setup', 1, pg_temp.bud('CAPEX', 'cancelled', 5, '{"setup":true}')) = 'OK', 'ผู้คุมงบยกเลิกงบที่ลงไว้ยังไม่เปิดใช้ได้');
select pg_temp.as_user(4);
select pg_temp.ok(pg_temp.bids() = 'vz_active,vz_cxl_s,vz_return,vz_review,vz_setup', 'จัดซื้อไม่เห็นงบที่ถูกส่งกลับให้แก้ (vz_ret2 / vz_oret) · เห็นเฉพาะงบที่ส่งตรวจแล้ว ไม่เห็นงบร่าง / งบที่ยกเลิกทั้งที่ไม่เคยส่ง (' || pg_temp.bids() || ')');
select pg_temp.as_user(1);
select pg_temp.ok(pg_temp.bids() = 'vz_active,vz_cxl_s,vz_return,vz_review,vz_setup', 'Adminไม่เห็นงบที่ถูกส่งกลับให้แก้ (vz_ret2 / vz_oret) ·  เห็นเฉพาะงบที่ส่งตรวจแล้ว (' || pg_temp.bids() || ')');
select pg_temp.as_user(10);
select pg_temp.ok(pg_temp.bids() = 'vz_active,vz_cxl_s,vz_return,vz_review,vz_setup', 'บัญชีไม่เห็นงบที่ถูกส่งกลับให้แก้ (vz_ret2 / vz_oret) · เห็นเฉพาะงบที่ส่งตรวจแล้ว (' || pg_temp.bids() || ')');
select pg_temp.as_user(9);
select pg_temp.ok(pg_temp.bids() = 'vz_active', 'ธุรการเห็นเฉพาะงบที่เปิดใช้แล้วของหน่วยงาน (' || pg_temp.bids() || ')');
select pg_temp.as_user(6);
select pg_temp.ok(pg_temp.bids() = '', 'Business คนอื่นไม่เห็นงบของ Business 5');

-- ================================================================ ผู้ดูแบบสรุป (จัดซื้อ / บัญชี / Admin): ใบเบิกแบบสรุปตัวเลข · ไม่เห็นคำขอเพิ่มงบ
reset role;
create or replace function pg_temp.loaded(p_kind text, p_id text) returns jsonb language sql as $$
  select x -> 'data' from jsonb_array_elements(public.v2_load() -> 'docs') x where x ->> 'kind' = p_kind and x ->> 'id' = p_id limit 1
$$;
grant execute on function pg_temp.loaded(text, text) to public;
insert into public.v2_docs (kind, id, company, owner_id, requester_id, budget_id, department, data, version, deleted) values
  ('budget', 'sv_b', 'PBI', '00000000-0000-0000-0000-000000000005', '', '', 'ฝ่ายวิศวกรรม', pg_temp.bud('CAPEX', 'active', 5), 1, false),
  ('request', 'sv_r1', 'PBI', '00000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000005', 'sv_b', 'ฝ่ายวิศวกรรม',
     pg_temp.req('sv_b', 5, 'direct', 'pending', '{"purpose":"ลับ","payee":"ผู้รับเงิน","no":"REQ-SV-1","cuts":[],"lines":[{"itemId":"i1","amount":10000,"supplier":"บจก. ผู้ขาย เอ","description":"ค่าซ่อมเครื่อง","amountBeforeVat":9345.79,"vat":654.21}]}'), 1, false),
  ('request', 'sv_r2', 'PBI', '00000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000005', 'sv_b', 'ฝ่ายวิศวกรรม',
     pg_temp.req('sv_b', 5, 'prpo', 'approved', '{"cutRule":2,"docNo":"CAPEX-SV-2","purpose":"ซื้อของ"}'), 1, false),
  ('change', 'sv_c1', 'PBI', '00000000-0000-0000-0000-000000000005', '', 'sv_b', 'ฝ่ายวิศวกรรม', '{"budgetId":"sv_b","state":"review","lines":[]}', 1, false);
set role authenticated;
select pg_temp.as_user(4);
select pg_temp.ok(pg_temp.loaded('request', 'sv_r1') ? '_redacted' and not (pg_temp.loaded('request', 'sv_r1') ? 'requesterId') and not (pg_temp.loaded('request', 'sv_r1') ? 'purpose')
  and (pg_temp.loaded('request', 'sv_r1') -> 'lines' -> 0 ->> 'amount')::numeric = 10000, 'จัดซื้อ: ใบเบิกทั่วไปได้แบบสรุปตัวเลข (ไม่มีผู้ขอ / วัตถุประสงค์ · มียอดตาม Item)');
select pg_temp.ok(not (pg_temp.loaded('request', 'sv_r2') ? '_redacted') and pg_temp.loaded('request', 'sv_r2') ->> 'purpose' = 'ซื้อของ', 'จัดซื้อ: ใบ PR/PO ที่อนุมัติแล้วเห็นเต็มใบ (งานของตัวเอง)');
select pg_temp.ok(not (pg_temp.loaded('request', 'sv_r1') ? 'no') and not (pg_temp.loaded('request', 'sv_r1') ? 'docNo') and not (pg_temp.loaded('request', 'sv_r1') ? 'payee')
  and not (pg_temp.loaded('request', 'sv_r1') -> 'lines' -> 0 ? 'supplier') and not (pg_temp.loaded('request', 'sv_r1') -> 'lines' -> 0 ? 'description') and not (pg_temp.loaded('request', 'sv_r1') -> 'lines' -> 0 ? 'amountBeforeVat'),
  'จัดซื้อ: ใบเบิกแบบสรุปไม่มีเลขที่ใบเบิก / Supplier / รายละเอียดรายการ / ผู้รับเงิน / ยอดก่อน VAT (Supplier ดูได้เฉพาะผู้คุมงบกับ Business)');
select pg_temp.ok(pg_temp.loaded('change', 'sv_c1') is null, 'จัดซื้อ: ไม่เห็นคำขอเพิ่มงบ');
select pg_temp.ok(pg_temp.loaded('budget', 'sv_b') is not null, 'จัดซื้อ: เห็นงบ');
select pg_temp.ok(pg_temp.try_save('request', 'sv_r1', 1, pg_temp.loaded('request', 'sv_r1')) like '%แบบสรุปตัวเลข%', 'บันทึกใบเบิกแบบสรุปกลับไม่ได้');
select pg_temp.as_user(10);
select pg_temp.ok(pg_temp.loaded('request', 'sv_r1') ? '_redacted' and pg_temp.loaded('request', 'sv_r2') ? '_redacted', 'บัญชี: ใบเบิกทุกใบเป็นแบบสรุปตัวเลข');
select pg_temp.ok(pg_temp.loaded('change', 'sv_c1') is null, 'บัญชี: ไม่เห็นคำขอเพิ่มงบ');
select pg_temp.as_user(1);
select pg_temp.ok(pg_temp.loaded('request', 'sv_r1') ? '_redacted' and pg_temp.loaded('request', 'sv_r2') ? '_redacted' and pg_temp.loaded('change', 'sv_c1') is null, 'Admin: ใบเบิกแบบสรุปตัวเลข · ไม่เห็นคำขอเพิ่มงบ');
select pg_temp.as_user(2);
select pg_temp.ok(not (pg_temp.loaded('request', 'sv_r1') ? '_redacted') and pg_temp.loaded('change', 'sv_c1') is not null, 'ผู้คุมงบ: เห็นใบเบิกเต็มใบและคำขอเพิ่มงบ');
select pg_temp.as_user(5);
select pg_temp.ok(pg_temp.loaded('request', 'sv_r1') ->> 'purpose' = 'ลับ' and pg_temp.loaded('change', 'sv_c1') is not null, 'Business เจ้าของ: เห็นใบเบิกของตัวเองเต็มใบ');

-- ================================================================ ย้ายใบเบิกเก่า (ก่อนกฎตัดงบใหม่) เข้ากฎใหม่
reset role;
insert into public.v2_docs (kind, id, company, owner_id, requester_id, budget_id, data, version, deleted) values
  ('request', 'lg-direct', 'PBI', '', '', 'x', '{"status":"approved","useType":"direct","amount":600,"cuts":[],"events":[]}', 1, false),
  ('request', 'lg-part',   'PBI', '', '', 'x', '{"status":"approved","useType":"reimburse","amount":1000,"cuts":[{"id":"c1","kind":"reimburse","amount":700}]}', 1, false),
  ('request', 'lg-adv',    'PBI', '', '', 'x', '{"status":"approved","useType":"advance","amount":500,"cuts":[]}', 1, false),
  ('request', 'lg-advclr', 'PBI', '', '', 'x', '{"status":"approved","useType":"advance","amount":500,"cuts":[{"id":"c2","kind":"clear","amount":450}]}', 1, false),
  ('request', 'lg-po',     'PBI', '', '', 'x', '{"status":"approved","useType":"prpo","amount":900,"cuts":[{"id":"c3","kind":"po","amount":800}]}', 1, false),
  ('request', 'lg-nopo',   'PBI', '', '', 'x', '{"status":"approved","useType":"prpo","amount":900,"cuts":[]}', 1, false),
  ('request', 'lg-new',    'PBI', '', '', 'x', '{"status":"approved","cutRule":2,"useType":"direct","amount":100,"cuts":[]}', 1, false),
  ('request', 'lg-closed', 'PBI', '', '', 'x', '{"status":"closed","useType":"direct","amount":100,"cuts":[{"id":"c9","kind":"payment","amount":100}]}', 1, false);
select pg_temp.ok(public._v2_migrate_cut_rule() = 6, 'ย้ายใบเก่า 6 ใบ (ไม่แตะใบใหม่ / ใบที่ปิดแล้ว)');
select pg_temp.ok((select data ->> 'status' from public.v2_docs where id = 'lg-direct') = 'closed'
  and (select (data -> 'cuts' -> 0 ->> 'amount')::numeric from public.v2_docs where id = 'lg-direct') = 600
  and (select data ->> 'cutRule' from public.v2_docs where id = 'lg-direct') = '2', 'จ่ายตรง: ตัดงบเต็มยอดและปิดยอด');
select pg_temp.ok((select (data -> 'closed' ->> 'actual')::numeric from public.v2_docs where id = 'lg-part') = 700
  and (select (data -> 'closed' ->> 'returned')::numeric from public.v2_docs where id = 'lg-part') = 300, 'สำรองจ่ายที่ตัดบางส่วนแล้ว: ปิดด้วยยอดที่ตัด คืนส่วนต่าง');
select pg_temp.ok((select data ->> 'status' from public.v2_docs where id = 'lg-adv') = 'approved'
  and (select data -> 'advance' ->> 'auto' from public.v2_docs where id = 'lg-adv') = 'true', 'เงินทดรองที่ยังไม่เคลียร์: ถือว่าจ่ายแล้ว รอ Business เคลียร์');
select pg_temp.ok((select data ->> 'status' from public.v2_docs where id = 'lg-advclr') = 'closed'
  and (select (data -> 'closed' ->> 'returned')::numeric from public.v2_docs where id = 'lg-advclr') = 50, 'เงินทดรองที่เคลียร์แล้ว: ปิดยอด คืนส่วนต่าง');
select pg_temp.ok((select data ->> 'status' from public.v2_docs where id = 'lg-po') = 'closed'
  and (select (data -> 'closed' ->> 'returned')::numeric from public.v2_docs where id = 'lg-po') = 100, 'PR/PO ที่มี PO แล้ว: ปิดยอด');
select pg_temp.ok((select data ->> 'status' from public.v2_docs where id = 'lg-nopo') = 'approved'
  and (select data ->> 'cutRule' from public.v2_docs where id = 'lg-nopo') = '2', 'PR/PO ที่ยังไม่มี PO: รอจัดซื้อบันทึก PO (กฎใหม่)');
select pg_temp.ok((select version from public.v2_docs where id = 'lg-direct') = 2 and (select version from public.v2_docs where id = 'lg-new') = 1, 'เพิ่มเลขเวอร์ชันเฉพาะใบที่ย้าย');
select pg_temp.ok(public._v2_migrate_cut_rule() = 0, 'รันซ้ำไม่แตะซ้ำ');

-- ================================================================ ข้อมูลหลักที่ถูกใช้อยู่ ลบ / เปลี่ยนชื่อไม่ได้ (ฐานข้อมูลตรวจจากเอกสารทั้งหมด ไม่ใช่เฉพาะที่ Admin มองเห็น)
reset role;
insert into public.v2_master (key, items) values
  ('suppliers', '[{"name":"ผู้ขายใช้แล้ว"},{"name":"ผู้ขายว่าง"}]'),
  ('listGroups', '[{"name":"กลุ่มร่าง"},{"name":"กลุ่มว่าง"}]')
on conflict (key) do update set items = excluded.items;
insert into public.v2_docs (kind, id, company, owner_id, requester_id, budget_id, data, version, deleted) values
  ('request', 'mu-r1', 'PBI', '', '', 'x', '{"status":"pending","lines":[{"supplier":"ผู้ขายใช้แล้ว","amount":10}]}', 1, false),
  ('request', 'mu-r2', 'PBI', '', '', 'x', '{"status":"pending","lines":[{"supplier":"ผู้ขายว่าง","amount":10}]}', 1, true),
  ('budget', 'mu-b1', 'PBI', '', '', '', '{"state":"draft","listGroup":"กลุ่มร่าง"}', 1, false);
create or replace function pg_temp.try_master(p_key text, p_items jsonb) returns text language plpgsql as $$
begin perform public.v2_master_save(p_key, p_items); return 'OK';
exception when others then return sqlerrm; end $$;
grant execute on function pg_temp.try_master(text, jsonb) to public;
set role authenticated;
select pg_temp.as_user(1);
select pg_temp.ok(pg_temp.try_master('suppliers', '[{"name":"ผู้ขายเปลี่ยน"},{"name":"ผู้ขายว่าง"}]') like '%เปลี่ยนชื่อ "ผู้ขายใช้แล้ว" ไม่ได้%', 'Admin เปลี่ยนชื่อ Supplier ที่ใบเบิกใช้อยู่ไม่ได้ (แม้ได้ใบเบิกแบบสรุปที่ไม่มีชื่อ Supplier)');
select pg_temp.ok(pg_temp.try_master('suppliers', '[{"name":"ผู้ขายว่าง"}]') like '%ผู้ขายใช้แล้ว%', 'Admin ลบ Supplier ที่ใบเบิกใช้อยู่ไม่ได้');
select pg_temp.ok(pg_temp.try_master('listGroups', '[{"name":"กลุ่มว่าง"}]') like '%กลุ่มร่าง%', 'Admin ลบกลุ่มรายการที่งบร่างใช้อยู่ไม่ได้ (Admin มองไม่เห็นงบร่าง)');
select pg_temp.ok(pg_temp.try_master('suppliers', '[{"name":"ผู้ขายใช้แล้ว"},{"name":"ผู้ขายว่างใหม่"}]') = 'OK', 'เปลี่ยนชื่อ Supplier ที่ไม่มีใครใช้ (หรือใช้แค่ในใบที่ลบแล้ว) ได้');
select pg_temp.ok(pg_temp.try_master('listGroups', '[{"name":"กลุ่มร่าง"},{"name":"กลุ่มใหม่"}]') = 'OK', 'ลบกลุ่มรายการที่ไม่มีใครใช้ + เพิ่มใหม่ได้');
reset role;


-- ================================================================ การยกเลิก
reset role;
insert into public.v2_docs (kind, id, company, owner_id, requester_id, budget_id, department, data, version, deleted) values
  ('request', 'vz_req_ap', 'PBI', '00000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000005', 'vz_active', 'ฝ่ายวิศวกรรม', pg_temp.req('vz_active', 5, 'direct', 'approved', '{"docNo":"OPEX-2026-9001"}'), 1, false),
  ('request', 'vz_req_pd', 'PBI', '00000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000005', 'vz_active', 'ฝ่ายวิศวกรรม', pg_temp.req('vz_active', 5, 'direct', 'pending'), 1, false),
  ('change', 'vz_chg_rv', 'PBI', '00000000-0000-0000-0000-000000000005', '', 'vz_active', 'ฝ่ายวิศวกรรม', jsonb_build_object('budgetId', 'vz_active', 'state', 'review', 'createdBy', '00000000-0000-0000-0000-000000000005', 'lines', '[]'::jsonb), 1, false);
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.ok(pg_temp.try_save('request', 'vz_req_ap', 1, pg_temp.req('vz_active', 5, 'direct', 'cancelled', '{"docNo":"OPEX-2026-9001"}')) like '%ไม่ถูกขั้นตอน%', 'ผู้ขอยกเลิกใบเบิกที่ออกเอกสารแล้วไม่ได้');
select pg_temp.as_user(2);
select pg_temp.ok(pg_temp.try_save('request', 'vz_req_ap', 1, pg_temp.req('vz_active', 5, 'direct', 'cancelled', '{"docNo":"OPEX-2026-9001"}')) like '%ไม่ถูกขั้นตอน%', 'ผู้คุมงบยกเลิกใบเบิกที่ออกเอกสารแล้วไม่ได้');
select pg_temp.ok(pg_temp.try_save('request', 'vz_req_pd', 1, pg_temp.req('vz_active', 5, 'direct', 'cancelled')) = 'OK', 'ผู้คุมงบยกเลิกคำขอเบิกที่รอตรวจได้');
select pg_temp.ok(pg_temp.try_save('change', 'vz_chg_rv', 1, jsonb_build_object('budgetId', 'vz_active', 'state', 'cancelled', 'createdBy', '00000000-0000-0000-0000-000000000005', 'lines', '[]'::jsonb)) like '%ไม่ถูกขั้นตอน%', 'ผู้คุมงบยกเลิกคำขอเพิ่มงบที่รอตรวจไม่ได้ (ใช้ส่งกลับ)');
select pg_temp.as_user(5);
select pg_temp.ok(pg_temp.try_save('change', 'vz_chg_rv', 1, jsonb_build_object('budgetId', 'vz_active', 'state', 'cancelled', 'createdBy', '00000000-0000-0000-0000-000000000005', 'lines', '[]'::jsonb)) like '%ไม่ถูกขั้นตอน%', 'ผู้ขอยกเลิกคำขอเพิ่มงบที่ส่งตรวจแล้วไม่ได้');

-- ================================================================ จัดซื้อแก้ / ลบ PR/PO ที่ตัวเองบันทึก (ก่อนปิดยอด)
reset role;
insert into public.v2_docs (kind, id, company, owner_id, requester_id, budget_id, department, data, version, deleted) values
  ('request', 'pp1', 'PBI', '00000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000005', 'vz_active', 'ฝ่ายวิศวกรรม', pg_temp.req('vz_active', 5, 'prpo', 'approved', jsonb_build_object('cutRule', 2, 'docNo', 'X-1',
     'cuts', jsonb_build_array(jsonb_build_object('id', 'c1', 'kind', 'po', 'by', '00000000-0000-0000-0000-000000000004', 'amount', 5000, 'poNo', 'P1'),
                               jsonb_build_object('id', 'c2', 'kind', 'po', 'by', '00000000-0000-0000-0000-000000000002', 'amount', 1000, 'poNo', 'P2')))), 1, false),
  ('request', 'pp2', 'PBI', '00000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000005', 'vz_active', 'ฝ่ายวิศวกรรม', pg_temp.req('vz_active', 5, 'prpo', 'closed', jsonb_build_object('cutRule', 2, 'docNo', 'X-2',
     'cuts', jsonb_build_array(jsonb_build_object('id', 'c1', 'kind', 'po', 'by', '00000000-0000-0000-0000-000000000004', 'amount', 5000, 'poNo', 'P1')))), 1, false),
  ('request', 'pr_rej', 'PBI', '00000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000005', 'vz_active', 'ฝ่ายวิศวกรรม', pg_temp.req('vz_active', 5, 'direct', 'rejected'), 1, false);
set role authenticated;
select pg_temp.as_user(4);
select pg_temp.ok(pg_temp.try_save('request', 'pp1', 1, pg_temp.req('vz_active', 5, 'prpo', 'approved', jsonb_build_object('cutRule', 2, 'docNo', 'X-1',
  'cuts', jsonb_build_array(jsonb_build_object('id', 'c1', 'kind', 'po', 'by', '00000000-0000-0000-0000-000000000004', 'amount', 6000, 'poNo', 'P1-แก้'),
                            jsonb_build_object('id', 'c2', 'kind', 'po', 'by', '00000000-0000-0000-0000-000000000002', 'amount', 1000, 'poNo', 'P2'))))) = 'OK', 'จัดซื้อแก้ PO ที่ตัวเองบันทึกได้');
select pg_temp.ok(pg_temp.try_save('request', 'pp1', 2, pg_temp.req('vz_active', 5, 'prpo', 'approved', jsonb_build_object('cutRule', 2, 'docNo', 'X-1',
  'cuts', jsonb_build_array(jsonb_build_object('id', 'c1', 'kind', 'po', 'by', '00000000-0000-0000-0000-000000000004', 'amount', 6000, 'poNo', 'P1-แก้'))))) like '%แก้ไข / ลบไม่ได้%', 'จัดซื้อลบ PO ที่คนอื่นบันทึกไม่ได้');
select pg_temp.ok(pg_temp.try_save('request', 'pp1', 2, pg_temp.req('vz_active', 5, 'prpo', 'approved', jsonb_build_object('cutRule', 2, 'docNo', 'X-1',
  'cuts', jsonb_build_array(jsonb_build_object('id', 'c1', 'kind', 'po', 'by', '00000000-0000-0000-0000-000000000004', 'amount', 0, 'poNo', 'P1-แก้'),
                            jsonb_build_object('id', 'c2', 'kind', 'po', 'by', '00000000-0000-0000-0000-000000000002', 'amount', 1000, 'poNo', 'P2'))))) like '%ยอดมากกว่า 0%', 'แก้ PO เป็นยอด 0 ไม่ได้');
select pg_temp.ok(pg_temp.try_save('request', 'pp1', 2, pg_temp.req('vz_active', 5, 'prpo', 'approved', jsonb_build_object('cutRule', 2, 'docNo', 'X-1',
  'cuts', jsonb_build_array(jsonb_build_object('id', 'c2', 'kind', 'po', 'by', '00000000-0000-0000-0000-000000000002', 'amount', 1000, 'poNo', 'P2'))))) = 'OK', 'จัดซื้อลบ PO ที่ตัวเองบันทึกได้');
select pg_temp.ok(pg_temp.try_save('request', 'pp2', 1, pg_temp.req('vz_active', 5, 'prpo', 'closed', jsonb_build_object('cutRule', 2, 'docNo', 'X-2',
  'cuts', jsonb_build_array(jsonb_build_object('id', 'c1', 'kind', 'po', 'by', '00000000-0000-0000-0000-000000000004', 'amount', 4000, 'poNo', 'P1'))))) like '%แก้ไข / ลบไม่ได้%', 'ปิดยอดแล้วแก้ PO ไม่ได้');

-- ================================================================ ผู้คุมงบโอนงบ: ใบเบิกเดิมย้ายตามเจ้าของงบคนใหม่
reset role;
select version as bv, data::text as bd from public.v2_docs where kind = 'budget' and id = 'vz_active' \gset
set role authenticated;
select pg_temp.as_user(6);
select pg_temp.ok(pg_temp.try_save('budget', 'vz_active', :bv, (:'bd'::jsonb) || jsonb_build_object('ownerId', '00000000-0000-0000-0000-000000000006', 'department', 'ฝ่ายขาย')) like '%ไม่มีสิทธิ์%' , 'Business โอนงบของคนอื่นมาเป็นของตัวเองไม่ได้');
select pg_temp.as_user(2);
select pg_temp.ok(pg_temp.try_save('budget', 'vz_active', :bv, (:'bd'::jsonb) || jsonb_build_object('ownerId', '00000000-0000-0000-0000-000000000006', 'department', 'ฝ่ายขาย', 'name', 'ชื่อใหม่')) = 'OK', 'ผู้คุมงบโอนงบ + แก้ชื่องบที่เปิดใช้แล้วได้');
reset role;
select pg_temp.ok((select bool_and(owner_id = '00000000-0000-0000-0000-000000000006' and department = 'ฝ่ายขาย') from public.v2_docs where budget_id = 'vz_active' and kind in ('request', 'change')), 'ใบเบิก / คำขอเพิ่มงบเดิมย้ายตามเจ้าของงบและหน่วยงานใหม่');
set role authenticated;
select pg_temp.as_user(6);
select pg_temp.ok(pg_temp.try_save('request', 'pr_rej', 1, pg_temp.req('vz_active', 5, 'direct', 'pending')) = 'OK', 'เจ้าของงบคนใหม่ส่งใบเบิกเดิมที่ถูกส่งกลับใหม่ได้');
select pg_temp.ok((select count(*) from jsonb_array_elements(public.v2_load() -> 'docs') d where d ->> 'id' = 'pp1') = 1, 'เจ้าของงบคนใหม่เห็นใบเบิกเดิมของงบ');
-- ================================================================ หน่วยงาน = รหัส + ชื่อเต็ม (ไม่ผูกกับบริษัท): ลบ / เปลี่ยนรหัสที่ถูกใช้อยู่ไม่ได้ · แก้ชื่อเต็มได้
reset role;
insert into public.v2_master (key, items) values ('departments', '[{"code":"ฝ่ายวิศวกรรม","name":"ฝ่ายวิศวกรรมโรงงาน"},{"code":"ฝ่ายขาย","name":""},{"code":"DEP-FREE","name":"หน่วยงานว่าง"}]')
  on conflict (key) do update set items = excluded.items;
insert into public.v2_docs (kind, id, company, owner_id, requester_id, budget_id, department, data, version, deleted) values
  ('budget', 'dp_b1', 'PBI', '', '', '', 'ฝ่ายวิศวกรรม', '{"code":"DP-1","state":"draft","department":"ฝ่ายวิศวกรรม"}', 1, false);
set role authenticated;
select pg_temp.as_user(1);
select pg_temp.ok(pg_temp.try_master('departments', '[{"code":"ฝ่ายวิศวกรรม","name":"ชื่อเต็มใหม่"},{"code":"ฝ่ายขาย","name":"ฝ่ายขายในประเทศ"},{"code":"DEP-FREE","name":"หน่วยงานว่าง"}]') = 'OK', 'แก้ชื่อเต็มของหน่วยงานที่ถูกใช้อยู่ได้ (รหัสคงเดิม)');
select pg_temp.ok(pg_temp.try_master('departments', '[{"code":"ฝ่ายขาย","name":"x"},{"code":"DEP-FREE","name":"y"}]') like '%"ฝ่ายวิศวกรรม"%ไม่ได้%', 'ลบหน่วยงานที่งบใช้อยู่ไม่ได้ (ตรวจจากรหัส)');
select pg_temp.ok(pg_temp.try_master('departments', '[{"code":"ฝ่ายวิศวกรรม","name":"a"},{"code":"DEP-FREE","name":"y"}]') like '%"ฝ่ายขาย"%ไม่ได้%', 'ลบหน่วยงานที่ผู้ใช้สังกัดอยู่ไม่ได้');
select pg_temp.ok(pg_temp.try_master('departments', '[{"code":"ฝ่ายวิศวกรรม","name":"a"},{"code":"ฝ่ายขาย","name":"b"},{"code":"DEP-NEW","name":"ใหม่"}]') = 'OK', 'ลบหน่วยงานที่ไม่มีใครใช้ + เพิ่มใหม่ได้');
select pg_temp.ok(pg_temp.try_master('departments', '[{"code":"ฝ่ายวิศวกรรม2","name":"a"},{"code":"ฝ่ายขาย","name":"b"},{"code":"DEP-NEW","name":"ใหม่"}]') like '%"ฝ่ายวิศวกรรม"%ไม่ได้%', 'เปลี่ยนรหัสหน่วยงานที่ถูกใช้อยู่ไม่ได้');
reset role;

-- ================================================================ Plan Cashflow รูปแบบใหม่ (ทั้งก้อน รายเดือน): เดือนที่ผ่านแล้วแก้ไม่ได้ (เวลาไทย)
create or replace function pg_temp.mo(n int) returns text language sql as $$
  select to_char((clock_timestamp() at time zone 'Asia/Bangkok')::date + make_interval(months => n), 'YYYY-MM')
$$;
grant execute on function pg_temp.mo(int) to public;
create or replace function pg_temp.cfbud(p_state text, p_cf jsonb) returns jsonb language sql as $$
  select pg_temp.bud('CAPEX', p_state, 5, jsonb_build_object('revisions', jsonb_build_array(jsonb_build_object('no', 0, 'total', 100000)), 'cashflow', p_cf))
$$;
grant execute on function pg_temp.cfbud(text, jsonb) to public;
reset role;
insert into public.v2_docs (kind, id, company, owner_id, requester_id, budget_id, department, data, version, deleted) values
  ('budget', 'cf1', 'PBI', '00000000-0000-0000-0000-000000000005', '', '', 'ฝ่ายวิศวกรรม', pg_temp.cfbud('active', jsonb_build_object(pg_temp.mo(-1), 1000, pg_temp.mo(0), 2000)), 1, false),
  ('budget', 'cf2', 'PBI', '00000000-0000-0000-0000-000000000005', '', '', 'ฝ่ายวิศวกรรม', pg_temp.cfbud('pending_open', '{}'::jsonb), 1, false),
  ('budget', 'cf3', 'PBI', '00000000-0000-0000-0000-000000000005', '', '', 'ฝ่ายวิศวกรรม', pg_temp.bud('CAPEX', 'active', 5, jsonb_build_object('revisions', jsonb_build_array(jsonb_build_object('no', 0, 'total', 100000)), 'cashflow', jsonb_build_object('i1', jsonb_build_object(pg_temp.mo(-3), 500)))), 1, false);
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.ok(pg_temp.try_save('budget', 'cf1', 1, pg_temp.cfbud('active', jsonb_build_object(pg_temp.mo(-1), 1000, pg_temp.mo(0), 3000, pg_temp.mo(1), 4000))) = 'OK', 'Business ปรับแผนเดือนปัจจุบัน + เดือนถัดไปได้ (เดือนที่ผ่านแล้วไม่เปลี่ยน)');
select pg_temp.ok(coalesce(pg_temp.try_save('budget', 'cf1', 2, pg_temp.cfbud('active', jsonb_build_object(pg_temp.mo(-1), 1500, pg_temp.mo(0), 3000, pg_temp.mo(1), 4000))) like '%เดือนที่ผ่านมา%', false), 'แก้แผนเดือนที่ผ่านแล้ว → ปฏิเสธ');
select pg_temp.ok(coalesce(pg_temp.try_save('budget', 'cf1', 2, pg_temp.cfbud('active', jsonb_build_object(pg_temp.mo(-2), 700, pg_temp.mo(-1), 1000, pg_temp.mo(0), 3000, pg_temp.mo(1), 4000))) like '%เดือนที่ผ่านมา%', false), 'เพิ่มแผนย้อนหลังเดือนที่ผ่านแล้ว → ปฏิเสธ');
select pg_temp.ok(coalesce(pg_temp.try_save('budget', 'cf1', 2, pg_temp.cfbud('active', jsonb_build_object(pg_temp.mo(0), 3000, pg_temp.mo(1), 4000))) like '%เดือนที่ผ่านมา%', false), 'ลบแผนเดือนที่ผ่านแล้ว (ไม่ให้แผนหาย) → ปฏิเสธ');
select pg_temp.as_user(2);
select pg_temp.ok(coalesce(pg_temp.try_save('budget', 'cf1', 2, pg_temp.cfbud('active', jsonb_build_object(pg_temp.mo(-1), 9, pg_temp.mo(0), 3000, pg_temp.mo(1), 4000))) like '%เดือนที่ผ่านมา%', false), 'ผู้คุมงบก็แก้แผนเดือนที่ผ่านแล้วไม่ได้');
select pg_temp.ok(pg_temp.try_save('budget', 'cf1', 2, pg_temp.cfbud('active', jsonb_build_object(pg_temp.mo(-1), 1000, pg_temp.mo(0), 3500, pg_temp.mo(1), 4000, pg_temp.mo(2), 500))) = 'OK', 'ผู้คุมงบปรับแผนเดือนปัจจุบัน / ล่วงหน้าแทนได้');
-- ลงงบแล้ว (รอเปิดใช้) Business วางแผนได้เลย ไม่ต้องรอเปิดใช้
select pg_temp.as_user(5);
select pg_temp.ok(pg_temp.try_save('budget', 'cf2', 1, pg_temp.cfbud('pending_open', jsonb_build_object(pg_temp.mo(0), 10000, pg_temp.mo(1), 20000, pg_temp.mo(2), 30000))) = 'OK', 'Business วาง Plan Cashflow ได้ตั้งแต่ผู้คุมงบลงงบให้ (รอเปิดใช้) ทั้งก้อน');
select pg_temp.ok(coalesce(pg_temp.try_save('budget', 'cf2', 2, pg_temp.cfbud('pending_open', jsonb_build_object(pg_temp.mo(-1), 5000, pg_temp.mo(0), 10000, pg_temp.mo(1), 20000, pg_temp.mo(2), 30000))) like '%เดือนที่ผ่านมา%', false), 'งบรอเปิดใช้ก็ใส่แผนย้อนหลังเดือนที่ผ่านแล้วไม่ได้');
-- cashflow รุ่นเก่า (แยกตาม Item) ข้ามการตรวจ · แปลงเป็นรูปแบบใหม่ได้
select pg_temp.ok(pg_temp.try_save('budget', 'cf3', 1, pg_temp.cfbud('active', jsonb_build_object(pg_temp.mo(-3), 500, pg_temp.mo(0), 1000))) = 'OK', 'cashflow รุ่นเก่า (แยก Item) แปลงเป็นรูปแบบใหม่ได้ (ข้อมูลเดิมไม่ถูกกฎใหม่ล็อก)');
-- ================================================================ v26: ต้องแนบเอกสาร + ยอดจอง/ตัดงบรวมต้องไม่เกินวงเงินงบ
reset role;
insert into public.v2_docs (kind, id, company, owner_id, budget_id, department, data, version, deleted, updated_by)
  select 'budget', 'cap', 'PBI', '00000000-0000-0000-0000-000000000005', '', 'ฝ่ายวิศวกรรม',
         pg_temp.bud('CBS', 'active', 5, '{"setup":true,"items":[{"id":"i1","code":"1","amount":30000,"vat":0,"glCode":"","glName":""}]}'), 1, false, '00000000-0000-0000-0000-000000000002';
set role authenticated;
select pg_temp.as_user(5);
-- ขอเบิกต้องแนบเอกสาร
select pg_temp.ok(pg_temp.try_save('request', 'k0', 0, pg_temp.req('cap', 5, 'direct', 'pending', '{"amount":1000,"attachments":[]}')) like '%แนบเอกสารประกอบ%', 'ขอเบิกโดยไม่แนบไฟล์ (แถวว่าง) ไม่ได้');
select pg_temp.ok(pg_temp.try_save('request', 'k0', 0, pg_temp.req('cap', 5, 'direct', 'pending', '{"amount":1000,"attachments":null}')) like '%แนบเอกสารประกอบ%', 'ขอเบิกโดยไม่มีข้อมูลไฟล์เลยไม่ได้');
-- จองเต็มวงเงิน 30,000 ด้วยสองใบ (เงินทดรอง 20,000 + PR/PO 10,000)
select pg_temp.ok(pg_temp.try_save('request', 'k1', 0, pg_temp.req('cap', 5, 'advance', 'pending', '{"amount":20000}')) = 'OK', 'ขอเบิกเงินทดรอง 20,000 (จองไว้) ได้');
select pg_temp.ok(pg_temp.try_save('request', 'k2', 0, pg_temp.req('cap', 5, 'prpo', 'pending', '{"amount":10000}')) = 'OK', 'ขอเบิก PR/PO 10,000 (จองไว้ครบวงเงิน) ได้');
select pg_temp.ok(pg_temp.try_save('request', 'k3', 0, pg_temp.req('cap', 5, 'direct', 'pending', '{"amount":1}')) like '%เกินงบคงเหลือ%', 'ยอดจองครบวงเงินแล้ว ขอใหม่แม้ 1 บาทไม่ได้ (ต้องเคลียร์ใบที่จองก่อน)');
-- ผู้คุมงบอนุมัติ + จ่ายเงินทดรอง ยังเป็นยอดจองเท่าเดิม ไม่ทำให้เกินเอง
select pg_temp.as_user(2);
select pg_temp.ok(pg_temp.try_save('request', 'k1', 1, pg_temp.req('cap', 5, 'advance', 'approved', '{"amount":20000,"cutRule":2,"docNo":"CAPEX-K1","advance":{"amount":20000,"auto":true}}')) = 'OK', 'อนุมัติเงินทดรอง 20,000 ได้ (ยอดจองไม่เปลี่ยน)');
select pg_temp.as_user(5);
select pg_temp.ok(pg_temp.try_save('request', 'k3', 0, pg_temp.req('cap', 5, 'direct', 'pending', '{"amount":1}')) like '%เกินงบคงเหลือ%', 'อนุมัติแล้วแต่ยังไม่เคลียร์ ก็ยังจองวงเงินอยู่ ขอใหม่ไม่ได้');
-- ส่งหลักฐานเคลียร์ 15,000 + ผู้คุมงบตัดงบและปิดยอด → คืนวงเงิน 5,000
select pg_temp.ok(pg_temp.try_save('request', 'k1', 2, pg_temp.req('cap', 5, 'advance', 'approved', '{"amount":20000,"cutRule":2,"docNo":"CAPEX-K1","advance":{"amount":20000,"auto":true},"clearing":{"status":"pending","amount":15000,"attachments":[{"id":"f1","name":"receipt.pdf"}]}}')) = 'OK', 'Business ส่งหลักฐานเคลียร์ 15,000');
select pg_temp.as_user(2);
select pg_temp.ok(pg_temp.try_save('request', 'k1', 3, pg_temp.req('cap', 5, 'advance', 'closed', '{"amount":20000,"cutRule":2,"docNo":"CAPEX-K1","advance":{"amount":20000,"auto":true},"clearing":{"status":"approved","amount":15000,"attachments":[{"id":"f1","name":"receipt.pdf"}]},"cuts":[{"id":"c1","kind":"clear","amount":15000}],"closed":{"actual":15000}}')) = 'OK', 'ผู้คุมงบตรวจผ่าน ตัดงบ 15,000 + ปิดยอด');
select pg_temp.as_user(5);
select pg_temp.ok(pg_temp.try_save('request', 'k3', 0, pg_temp.req('cap', 5, 'direct', 'pending', '{"amount":5001}')) like '%เกินงบคงเหลือ%', 'หลังปิดยอด คืนวงเงิน 5,000 → ขอ 5,001 ยังไม่ได้');
select pg_temp.ok(pg_temp.try_save('request', 'k3', 0, pg_temp.req('cap', 5, 'direct', 'pending', '{"amount":5000}')) = 'OK', 'หลังปิดยอด ขอได้เท่าวงเงินที่คืน (5,000)');
-- ส่งกลับ → ส่งใหม่ ต้องแนบไฟล์ และต้องไม่ทำให้เกินวงเงินในช่วงที่ส่งกลับ
select pg_temp.as_user(2);
select pg_temp.ok(pg_temp.try_save('request', 'k3', 1, pg_temp.req('cap', 5, 'direct', 'rejected', '{"amount":5000,"rejectReason":"เอกสารไม่ครบ"}')) = 'OK', 'ผู้คุมงบส่งกลับใบ 5,000');
select pg_temp.as_user(5);
select pg_temp.ok(pg_temp.try_save('request', 'k3', 2, pg_temp.req('cap', 5, 'direct', 'pending', '{"amount":5000,"attachments":[]}')) like '%แนบเอกสารประกอบ%', 'ส่งใหม่หลังถูกส่งกลับโดยไม่แนบไฟล์ไม่ได้');
select pg_temp.ok(pg_temp.try_save('request', 'k3', 2, pg_temp.req('cap', 5, 'direct', 'pending', '{"amount":5000}')) = 'OK', 'ส่งใหม่หลังถูกส่งกลับพร้อมไฟล์ได้');
-- ตัดงบเกินวงเงิน: PR/PO k2 (10,000) ผู้คุมงบอนุมัติ → จัดซื้อบันทึก PO 12,000 เกินกว่าที่เหลือ
select pg_temp.as_user(2);
select pg_temp.ok(pg_temp.try_save('request', 'k2', 1, pg_temp.req('cap', 5, 'prpo', 'approved', '{"amount":10000,"cutRule":2,"docNo":"CAPEX-K2"}')) = 'OK', 'อนุมัติใบ PR/PO 10,000');
select pg_temp.as_user(4);
select pg_temp.ok(pg_temp.try_save('request', 'k2', 2, pg_temp.req('cap', 5, 'prpo', 'approved', '{"amount":10000,"cutRule":2,"docNo":"CAPEX-K2","cuts":[{"id":"p1","kind":"po","amount":20000}]}')) like '%เกินงบคงเหลือ%', 'บันทึก PO จนยอดตัดงบรวมเกินวงเงินงบไม่ได้');
select pg_temp.ok(pg_temp.try_save('request', 'k2', 2, pg_temp.req('cap', 5, 'prpo', 'approved', '{"amount":10000,"cutRule":2,"docNo":"CAPEX-K2","cuts":[{"id":"p1","kind":"po","amount":10000}]}')) = 'OK', 'บันทึก PO ในวงเงินที่จองไว้ได้');
-- ================================================================ v27: ลด / โยกงบออก ต้องไม่ต่ำกว่ายอดที่จอง + ตัดงบ / วงเงิน Item ย่อย (ฐานข้อมูลตรวจเอง)
reset role;
insert into public.v2_docs (kind, id, company, owner_id, budget_id, department, data, version, deleted, updated_by)
  select 'budget', 'shr', 'PBI', '00000000-0000-0000-0000-000000000005', '', 'ฝ่ายวิศวกรรม',
         pg_temp.bud('CBS', 'active', 5, '{"setup":true,"items":[{"id":"a","code":"1","amount":60000,"vat":0,"glCode":"","glName":""},{"id":"a1","code":"1.1","amount":20000,"vat":0,"glCode":"","glName":""},{"id":"b","code":"2","amount":40000,"vat":0,"glCode":"","glName":""},{"id":"b1","code":"2.1","amount":15000,"vat":0,"glCode":"","glName":""}]}'), 1, false, '00000000-0000-0000-0000-000000000002';
insert into public.v2_docs (kind, id, company, owner_id, requester_id, budget_id, department, data, version, deleted, updated_by)
  select 'request', 'sr1', 'PBI', '00000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000005', 'shr', 'ฝ่ายวิศวกรรม',
         pg_temp.req('shr', 5, 'prpo', 'pending', '{"amount":30000,"lines":[{"itemId":"a","amount":30000}]}'), 1, false, '00000000-0000-0000-0000-000000000002';
set role authenticated;
select pg_temp.as_user(2);
create or replace function pg_temp.shr(a int, a1 int, b int, b1 int) returns jsonb language sql as $$
  select pg_temp.bud('CBS', 'active', 5, jsonb_build_object('setup', true, 'items', jsonb_build_array(
    jsonb_build_object('id','a','code','1','amount',a,'vat',0,'glCode','','glName',''), jsonb_build_object('id','a1','code','1.1','amount',a1,'vat',0,'glCode','','glName',''),
    jsonb_build_object('id','b','code','2','amount',b,'vat',0,'glCode','','glName',''), jsonb_build_object('id','b1','code','2.1','amount',b1,'vat',0,'glCode','','glName',''))))
$$;
grant execute on function pg_temp.shr(int, int, int, int) to public;
-- Item 1 มีใบรอตรวจจองอยู่ 30,000: ลดต่ำกว่านั้นไม่ได้ · ลดแค่ส่วนที่เหลือได้
select pg_temp.ok(pg_temp.try_save('budget', 'shr', 1, pg_temp.shr(25000, 20000, 40000, 15000)) like '%ต่ำกว่ายอดที่ใบเบิกจอง%', 'ลดงบ Item ที่มีใบเบิกจองไว้จนต่ำกว่ายอดจองไม่ได้ (ลดได้ไม่เกินคงเหลือ)');
select pg_temp.ok(pg_temp.try_save('budget', 'shr', 1, pg_temp.shr(50000, 20000, 50000, 15000)) = 'OK', 'โยกงบ 10,000 จาก Item 1 (คงเหลือ 30,000) ไป Item 2 ได้');
-- OPEX: ลด Item ต่ำกว่าวงเงินที่จัดสรรให้ Item ย่อยไม่ได้
select pg_temp.ok(pg_temp.try_save('budget', 'shr', 2, pg_temp.shr(50000, 20000, 10000, 15000)) like '%ต่ำกว่าวงเงินที่จัดสรรให้ Item ย่อย%', 'ลด Item หลักต่ำกว่าวงเงินที่จัดสรรให้ Item ย่อยไม่ได้');
select pg_temp.ok(pg_temp.try_save('budget', 'shr', 2, pg_temp.shr(50000, 20000, 15000, 15000)) = 'OK', 'ลด Item หลักเท่ากับวงเงินที่จัดสรรให้ Item ย่อยพอดีได้');
-- โยกเข้า Item อื่นในงบเดียวกัน (ยอดรวมเท่าเดิม) ไม่ถูกขัด
select pg_temp.ok(pg_temp.try_save('budget', 'shr', 3, pg_temp.shr(60000, 20000, 5000, 5000)) = 'OK', 'โยกเพิ่มวงเงิน Item 1 จาก Item 2 ภายในงบเดียวกัน (ยอดรวมเท่าเดิม) ทำได้');
-- ใบที่ออกเอกสารแล้ว ตัดงบจริงไปบางส่วน: ยอดจองลดลงเหลือยอดที่ตัดจริงเมื่อปิดยอด → ลดได้มากขึ้น
reset role;
update public.v2_docs set data = pg_temp.req('shr', 5, 'prpo', 'closed', '{"amount":30000,"lines":[{"itemId":"a","amount":30000}],"cutRule":2,"docNo":"OPEX-S1","cuts":[{"id":"s1","kind":"po","amount":12000}],"closed":{"actual":12000}}'), version = version + 1 where kind = 'request' and id = 'sr1';
set role authenticated;
select pg_temp.as_user(2);
select pg_temp.ok(pg_temp.try_save('budget', 'shr', 4, pg_temp.shr(11999, 0, 15000, 15000)) like '%ต่ำกว่ายอดที่ใบเบิกจอง%', 'ปิดยอดแล้วเหลือยอดตัดงบจริง 12,000 → ลดต่ำกว่า 12,000 ไม่ได้');
select pg_temp.ok(pg_temp.try_save('budget', 'shr', 4, pg_temp.shr(20000, 20000, 15000, 15000)) = 'OK', 'ปิดยอดแล้วคืนวงเงินส่วนที่ไม่ได้ใช้ → ลด Item 1 เหลือ 20,000 ได้');
-- ลดงบรวมต่ำกว่ายอดจอง + ตัดงบรวมไม่ได้ (ลบ Item ที่มีใบเบิกอยู่ก็ไม่ได้)
select pg_temp.ok(pg_temp.try_save('budget', 'shr', 5, pg_temp.shr(0, 0, 15000, 15000)) like '%ต่ำกว่ายอดที่ใบเบิกจอง%', 'ลด Item ที่มีการตัดงบแล้วเป็น 0 ไม่ได้');
-- ลบ Item ที่มีใบเบิกอยู่ (ไม่อยู่ในรายการใหม่) ก็ไม่ได้
select pg_temp.ok(pg_temp.try_save('budget', 'shr', 5, pg_temp.bud('CBS', 'active', 5, '{"setup":true,"items":[{"id":"b","code":"2","amount":15000,"vat":0,"glCode":"","glName":""},{"id":"b1","code":"2.1","amount":15000,"vat":0,"glCode":"","glName":""}]}')) like '%ต่ำกว่ายอดที่ใบเบิกจอง%', 'ลบ Item ที่มีการตัดงบแล้วออกจากงบไม่ได้');
-- ================================================================ v28: โยกงบข้ามบริษัทไม่ได้ · เพิ่มวงเงินต้องมีคำขอเพิ่มงบที่ยืนยัน / โยกจากงบบริษัทเดียวกัน
reset role;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000011', 'u11@example.com');
insert into public.v2_profiles (id, email, name, role, companies, active) values ('00000000-0000-0000-0000-000000000011', 'u11@example.com', 'CtrlBoth', 'controller', '{PBI,OTH}', true);
insert into public.v2_docs (kind, id, company, owner_id, budget_id, department, data, version, deleted, updated_by)
  select 'budget', 'ta', 'PBI', '00000000-0000-0000-0000-000000000005', '', 'ฝ่ายวิศวกรรม',
         pg_temp.bud('CAPEX', 'active', 5, '{"setup":true,"items":[{"id":"i1","code":"C-01","amount":50000,"vat":0}]}'), 1, false, '00000000-0000-0000-0000-000000000011';
insert into public.v2_docs (kind, id, company, owner_id, budget_id, department, data, version, deleted, updated_by)
  select 'budget', 'tb', 'PBI', '00000000-0000-0000-0000-000000000005', '', 'ฝ่ายวิศวกรรม',
         pg_temp.bud('CAPEX', 'active', 5, '{"setup":true,"items":[{"id":"i1","code":"C-01","amount":50000,"vat":0}]}'), 1, false, '00000000-0000-0000-0000-000000000011';
insert into public.v2_docs (kind, id, company, owner_id, budget_id, department, data, version, deleted, updated_by)
  select 'budget', 'tc', 'OTH', '00000000-0000-0000-0000-000000000005', '', 'ฝ่ายวิศวกรรม',
         pg_temp.bud('CAPEX', 'active', 5, '{"setup":true,"company":"OTH","items":[{"id":"i1","code":"C-01","amount":50000,"vat":0}]}'), 1, false, '00000000-0000-0000-0000-000000000011';
insert into public.v2_docs (kind, id, company, owner_id, budget_id, department, data, version, deleted, updated_by)
  select 'budget', 'td', 'PBI', '00000000-0000-0000-0000-000000000005', '', 'ฝ่ายวิศวกรรม',
         pg_temp.bud('CBS', 'active', 5, '{"setup":true,"items":[{"id":"i1","code":"1","amount":50000,"vat":0,"glCode":"","glName":""}]}'), 1, false, '00000000-0000-0000-0000-000000000011';
set role authenticated;
select pg_temp.as_user(11);
create or replace function pg_temp.save2(p jsonb) returns text language plpgsql as $$
begin perform public.v2_save_docs((select jsonb_agg(case when e ->> 'kind' = 'budget' then e || jsonb_build_object('data', pg_temp.uc('budget', e ->> 'id', e -> 'data')) else e end) from jsonb_array_elements(p) e)); return 'OK'; exception when others then return sqlerrm; end $$;
grant execute on function pg_temp.save2(jsonb) to public;
create or replace function pg_temp.tb(p_id text, p_co text, p_amt int) returns jsonb language sql as $$
  select pg_temp.bud('CAPEX', 'active', 5, jsonb_build_object('setup', true, 'company', p_co, 'items', jsonb_build_array(jsonb_build_object('id','i1','code','C-01','amount',p_amt,'vat',0))))
$$;
grant execute on function pg_temp.tb(text, text, int) to public;
-- โยกข้ามบริษัท (PBI -10,000 → OTH +10,000) ไม่ได้
select pg_temp.ok(pg_temp.save2(jsonb_build_array(
  jsonb_build_object('kind','budget','id','ta','version',1,'data',pg_temp.tb('ta','PBI',40000)),
  jsonb_build_object('kind','budget','id','tc','version',1,'data',pg_temp.tb('tc','OTH',60000)))) like '%ข้ามบริษัท%', 'โยกงบข้ามบริษัทไม่ได้ (ฐานข้อมูลปฏิเสธ)');
-- เพิ่มวงเงินลอยๆ โดยไม่มีคำขอเพิ่มงบ / ไม่ได้โยกมาจากงบอื่น ไม่ได้
select pg_temp.ok(pg_temp.save2(jsonb_build_array(jsonb_build_object('kind','budget','id','tc','version',1,'data',pg_temp.tb('tc','OTH',60000)))) like '%ต้องมาจากคำขอเพิ่มงบ%', 'เพิ่มวงเงินงบที่เปิดใช้แล้วลอยๆ ไม่ได้ (ต้องมีคำขอเพิ่มงบ / โยกจากงบอื่น)');
-- โยกภายในบริษัทเดียวกัน (PBI) ได้
select pg_temp.ok(pg_temp.save2(jsonb_build_array(
  jsonb_build_object('kind','budget','id','ta','version',1,'data',pg_temp.tb('ta','PBI',40000)),
  jsonb_build_object('kind','budget','id','tb','version',1,'data',pg_temp.tb('tb','PBI',60000)))) = 'OK', 'โยกงบข้ามโครงการภายในบริษัทเดียวกันได้');
-- v30: โยกข้ามประเภท (CAPEX ta → OPEX td ในบริษัทเดียวกัน) ไม่ได้ · โยก OPEX ภายใน OPEX ได้ (ลด td แล้วเพิ่ม td เท่ากันในชุดเดียวกันไม่เป็นการเพิ่มลอย)
select pg_temp.ok(pg_temp.save2(jsonb_build_array(
  jsonb_build_object('kind','budget','id','ta','version',2,'data',pg_temp.tb('ta','PBI',30000)),
  jsonb_build_object('kind','budget','id','td','version',1,'data',pg_temp.bud('CBS', 'active', 5, '{"setup":true,"items":[{"id":"i1","code":"1","amount":60000,"vat":0,"glCode":"","glName":""}]}')))) like '%ข้ามประเภท%', 'โยกงบข้ามประเภท CAPEX → OPEX ในบริษัทเดียวกันไม่ได้ (ฐานข้อมูลปฏิเสธ)');
-- ลดงบได้ตามปกติ (ไม่ต้องมีที่มา)
select pg_temp.ok(pg_temp.save2(jsonb_build_array(jsonb_build_object('kind','budget','id','tc','version',1,'data',pg_temp.tb('tc','OTH',45000)))) = 'OK', 'ลดงบได้ (ไม่ต้องมีที่มา)');
-- เพิ่มงบผ่านคำขอเพิ่มงบที่ผู้คุมงบยืนยันในชุดเดียวกัน ได้ · ยอดไม่ตรงกับคำขอ ไม่ได้
reset role;
insert into public.v2_docs (kind, id, company, owner_id, requester_id, budget_id, department, data, version, deleted, updated_by)
  values ('change', 'tg1', 'OTH', '00000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000005', 'tc', 'ฝ่ายวิศวกรรม',
          '{"budgetId":"tc","state":"review","reason":"x","lines":[{"itemId":"i1","amount":5000}],"meeting":{"no":"1"},"attachments":[{"id":"f","name":"a.pdf"}],"history":[]}'::jsonb, 1, false, '00000000-0000-0000-0000-000000000005');
set role authenticated;
select pg_temp.as_user(11);
select pg_temp.ok(pg_temp.save2(jsonb_build_array(
  jsonb_build_object('kind','change','id','tg1','version',1,'data','{"budgetId":"tc","state":"approved","reason":"x","lines":[{"itemId":"i1","amount":5000}],"meeting":{"no":"1"},"attachments":[{"id":"f","name":"a.pdf"}],"history":[]}'::jsonb),
  jsonb_build_object('kind','budget','id','tc','version',2,'data',pg_temp.tb('tc','OTH',60000)))) like '%ต้องมาจากคำขอเพิ่มงบ%', 'ยืนยันคำขอเพิ่มงบ 5,000 แต่เพิ่มวงเงินงบ 15,000 ไม่ได้ (เกินยอดคำขอ)');
select pg_temp.ok(pg_temp.save2(jsonb_build_array(
  jsonb_build_object('kind','change','id','tg1','version',1,'data','{"budgetId":"tc","state":"approved","reason":"x","lines":[{"itemId":"i1","amount":5000}],"meeting":{"no":"1"},"attachments":[{"id":"f","name":"a.pdf"}],"history":[]}'::jsonb),
  jsonb_build_object('kind','budget','id','tc','version',2,'data',pg_temp.tb('tc','OTH',50000)))) = 'OK', 'ยืนยันคำขอเพิ่มงบ 5,000 พร้อมเพิ่มวงเงินงบ 5,000 ได้');
reset role;
-- v32: ผู้คุมงบเพิ่มงบโดยตรงที่หน้าปรับปรุงงบ (คำขอใหม่ direct = true สถานะเพิ่มงบแล้ว) — ต้องมีเหตุผล · ยอดต้องตรง · Business ทำไม่ได้
set role authenticated;
select pg_temp.as_user(11);
create or replace function pg_temp.dinc(p_id text, p_bud text, p_amt int, p_extra jsonb) returns jsonb language sql as $$
  select jsonb_build_object('kind','change','id',p_id,'version',0,'data',
    jsonb_build_object('budgetId',p_bud,'state','approved','direct',true,'reason','เพิ่มตามดุลพินิจ','attachments','[{"id":"f","name":"a.pdf"}]'::jsonb,'lines',jsonb_build_array(jsonb_build_object('itemId','i1','amount',p_amt)),'history','[]'::jsonb) || p_extra)
$$;
grant execute on function pg_temp.dinc(text, text, int, jsonb) to public;
select pg_temp.ok(pg_temp.save2(jsonb_build_array(pg_temp.dinc('tg2','tc',7000,'{}'),
  jsonb_build_object('kind','budget','id','tc','version',3,'data',pg_temp.tb('tc','OTH',57000)))) = 'OK', 'v32: ผู้คุมงบเพิ่มงบโดยตรง 7,000 พร้อมเพิ่มวงเงินงบ 7,000 ได้');
select pg_temp.ok(pg_temp.save2(jsonb_build_array(pg_temp.dinc('tg3','tc',1000,'{}'),
  jsonb_build_object('kind','budget','id','tc','version',4,'data',pg_temp.tb('tc','OTH',60000)))) like '%ต้องมาจากคำขอเพิ่มงบ%', 'v32: เพิ่มงบโดยตรง 1,000 แต่เพิ่มวงเงินงบ 3,000 ไม่ได้');
select pg_temp.ok(pg_temp.save2(jsonb_build_array(pg_temp.dinc('tg3','tc',1000,'{"reason":" "}'),
  jsonb_build_object('kind','budget','id','tc','version',4,'data',pg_temp.tb('tc','OTH',58000)))) like '%ต้องระบุเหตุผล%', 'v32: เพิ่มงบโดยตรงต้องระบุเหตุผล');
select pg_temp.ok(pg_temp.save2(jsonb_build_array(pg_temp.dinc('tg3','tc',1000,'{"attachments":[]}'),
  jsonb_build_object('kind','budget','id','tc','version',4,'data',pg_temp.tb('tc','OTH',58000)))) like '%ต้องแนบเอกสาร%', 'v40: เพิ่มงบโดยตรงโดยไม่แนบไฟล์ (รายการว่าง) ไม่ได้');
select pg_temp.ok(pg_temp.save2(jsonb_build_array(pg_temp.dinc('tg3','tc',1000,'{"attachments":null}'),
  jsonb_build_object('kind','budget','id','tc','version',4,'data',pg_temp.tb('tc','OTH',58000)))) like '%ต้องแนบเอกสาร%', 'v40: เพิ่มงบโดยตรงโดยไม่มีฟิลด์ไฟล์แนบเลย ไม่ได้');
select pg_temp.ok(pg_temp.save2(jsonb_build_array(pg_temp.dinc('tg3','tc',1000,'{"direct":false}'),
  jsonb_build_object('kind','budget','id','tc','version',4,'data',pg_temp.tb('tc','OTH',58000)))) <> 'OK', 'v32: สร้างคำขอเพิ่มงบเป็นเพิ่มงบแล้วทันทีโดยไม่ใช่การเพิ่มโดยตรง ไม่ได้');
reset role;
select pg_temp.ok((select (data ->> 'direct') = 'true' and data ->> 'state' = 'approved' from public.v2_docs where kind = 'change' and id = 'tg2'), 'v32: บันทึกการเพิ่มงบโดยตรงเป็นคำขอเพิ่มงบสถานะเพิ่มงบแล้ว');
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.ok(pg_temp.save2(jsonb_build_array(pg_temp.dinc('tg4','tb',1000,'{}'),
  jsonb_build_object('kind','budget','id','tb','version',2,'data',pg_temp.tb('tb','PBI',61000)))) like '%ผู้คุมงบ%', 'v32: Business เพิ่มงบโดยตรงไม่ได้');
reset role;

-- ================================================================ v31: รหัสโครงการต้องไม่ซ้ำกันทั้งระบบ (ทุกบริษัท)
reset role;
delete from public.v2_docs where id in ('dc1','dc2','dc3','dc4','dc5');
set role authenticated;
select pg_temp.as_user(11);
create or replace function pg_temp.dcb(p_co text, p_code text, p_state text default 'draft') returns jsonb language sql as $$
  select pg_temp.bud('CAPEX', p_state, 5, jsonb_build_object('company', p_co, 'code', p_code)) - 'items' || '{"items":[{"id":"i1","code":"C-01","amount":1000,"vat":0}]}'::jsonb
$$;
grant execute on function pg_temp.dcb(text, text, text) to public;
select pg_temp.as_user(5);
select pg_temp.ok(pg_temp.try_save('budget', 'dc1', 0, pg_temp.dcb('PBI', 'DUP-001')) = 'OK', 'สร้างงบรหัส DUP-001 ได้');
select pg_temp.ok(pg_temp.try_save('budget', 'dc2', 0, pg_temp.dcb('PBI', 'DUP-001')) like '%มีอยู่แล้วในระบบ%', 'สร้างงบรหัสซ้ำในบริษัทเดียวกันไม่ได้');
select pg_temp.ok(pg_temp.try_save('budget', 'dc2', 0, pg_temp.dcb('PBI', '  dup-001 ')) like '%มีอยู่แล้วในระบบ%', 'รหัสซ้ำแม้ตัวพิมพ์ / ช่องว่างหัวท้ายต่างกันก็ไม่ได้');
select pg_temp.as_user(11);
select pg_temp.ok(pg_temp.try_save('budget', 'dc3', 0, pg_temp.dcb('OTH', 'DUP-001', 'pending_open') || '{"setup":true,"ownerId":"00000000-0000-0000-0000-000000000011"}'::jsonb) like '%มีอยู่แล้วในระบบ%', 'รหัสซ้ำข้ามบริษัทไม่ได้ (รหัสไม่ซ้ำกันทั้งระบบ)');
select pg_temp.as_user(5);
select pg_temp.ok(pg_temp.try_save('budget', 'dc2', 0, pg_temp.dcb('PBI', 'DUP-002')) = 'OK', 'รหัสไม่ซ้ำสร้างได้');
select pg_temp.ok(pg_temp.try_save('budget', 'dc2', 1, pg_temp.dcb('PBI', 'DUP-001')) like '%มีอยู่แล้วในระบบ%', 'แก้รหัสงบเดิมไปซ้ำกับงบอื่นไม่ได้');
select pg_temp.ok(pg_temp.try_save('budget', 'dc1', 1, pg_temp.dcb('PBI', 'DUP-001') || '{"name":"แก้ชื่อ"}') = 'OK', 'แก้งบเดิมที่รหัสไม่เปลี่ยนได้ตามปกติ');
-- งบที่ยกเลิกไม่นับ: ยกเลิก dc2 แล้วรหัส DUP-002 ใช้ซ้ำกับงบอื่นได้ (ฟื้นงบที่ยกเลิกไม่ได้อยู่แล้ว)
select pg_temp.ok(pg_temp.try_save('budget', 'dc2', 1, pg_temp.dcb('PBI', 'DUP-002', 'cancelled')) = 'OK', 'ยกเลิกงบร่างได้');
select pg_temp.ok(pg_temp.try_save('budget', 'dc4', 0, pg_temp.dcb('PBI', 'DUP-002')) = 'OK', 'งบที่ยกเลิกแล้วไม่นับ — ใช้รหัสซ้ำกับงบอื่นได้');
-- ชุดเดียวกันมีสองงบรหัสเดียวกันไม่ได้
select pg_temp.ok(pg_temp.save2(jsonb_build_array(
  jsonb_build_object('kind','budget','id','dc5','version',0,'data',pg_temp.dcb('PBI', 'DUP-005')),
  jsonb_build_object('kind','budget','id','dc6','version',0,'data',pg_temp.dcb('PBI', 'DUP-005')))) like '%มีอยู่แล้วในระบบ%', 'สร้างสองงบรหัสเดียวกันในชุดเดียวไม่ได้');
reset role;


-- ================================================================ ส่งออก Excel: สิทธิ์ data.export = ข้อมูลเต็มเหมือนผู้คุมงบ
select pg_temp.as_user(10);   -- บัญชี: ดูในเว็บแบบสรุป (v2_load ย่อใบเบิก ไม่มีคำขอเพิ่มงบ) แต่ส่งออกได้เต็ม
select pg_temp.ok((select count(*) from jsonb_array_elements(public.v2_load() -> 'docs') d where d ->> 'id' = 'vz_req_pd' and (d -> 'data') ? '_redacted') = 1, 'บัญชีเปิดดูในเว็บ: ใบเบิกเป็นแบบสรุปตัวเลข');
select pg_temp.ok((select count(*) from jsonb_array_elements(public.v2_export_load() -> 'docs') d where d ->> 'id' = 'vz_req_pd' and not ((d -> 'data') ? '_redacted')) = 1, 'บัญชีส่งออก: ใบเบิกเต็ม ไม่ถูกย่อ');
select pg_temp.ok((select count(*) from jsonb_array_elements(public.v2_export_load() -> 'docs') d where d ->> 'kind' = 'change' and d ->> 'id' = 'vz_chg_rv') = 1, 'บัญชีส่งออก: มีคำขอเพิ่มงบ');
select pg_temp.ok((select count(*) from jsonb_array_elements(public.v2_export_load() -> 'docs') d where d ->> 'id' in ('vz_draft', 'vz_cxl_d')) = 0, 'ส่งออกไม่รวมงบร่างที่ยังไม่ส่ง (เหมือนผู้คุมงบ)');
select pg_temp.as_user(1);    -- Admin: ทุกบริษัท
select pg_temp.ok((select count(*) from jsonb_array_elements(public.v2_export_load() -> 'docs') d where d ->> 'kind' = 'request') >= 3, 'Admin ส่งออกได้ใบเบิกทั้งหมด');
select pg_temp.as_user(5);    -- Business ไม่มีสิทธิ์ส่งออก
select pg_temp.ok(pg_temp.try_err('select public.v2_export_load()') like '%ไม่มีสิทธิ์ส่งออก%', 'ผู้ที่ไม่มีสิทธิ์ data.export เรียกชุดข้อมูลส่งออกไม่ได้');

-- ================================================================ v34: สิทธิ์ใหม่ + ฐานข้อมูลตรวจสิทธิ์ให้ตรงกับหน้าเว็บ
reset role;
insert into public.v2_roles (key, name, description, permissions, is_system) values
  ('t_all',    'ดูทุกบริษัท',         '', array['budget.view_all', 'scope.all_companies'], false),
  ('t_scoped', 'ดูตามบริษัท',         '', array['budget.view_all'], false),
  ('t_detail', 'ดูรายละเอียด',        '', array['budget.view_all', 'budget.view_detail'], false),
  ('t_verify', 'ตรวจอนุมัติอย่างเดียว', '', array['budget.view_all', 'budget.verify'], false),
  ('t_adjust', 'ปรับงบอย่างเดียว',     '', array['budget.view_all', 'budget.adjust'], false),
  ('t_req',    'ขอเบิกอย่างเดียว',     '', array['request.create'], false),
  ('t_cre',    'สร้างงบอย่างเดียว',    '', array['budget.create'], false);
insert into auth.users (id, email) select ('00000000-0000-0000-0000-0000000000' || g)::uuid, 'u' || g || '@example.com' from generate_series(21, 27) g;
insert into public.v2_profiles (id, email, name, role, companies, active) values
  ('00000000-0000-0000-0000-000000000021', 'u21@example.com', 'AllCo',   't_all',    '{}', true),
  ('00000000-0000-0000-0000-000000000022', 'u22@example.com', 'Scoped',  't_scoped', '{}', true),
  ('00000000-0000-0000-0000-000000000023', 'u23@example.com', 'Detail',  't_detail', '{PBI}', true),
  ('00000000-0000-0000-0000-000000000024', 'u24@example.com', 'VerOnly', 't_verify', '{PBI}', true),
  ('00000000-0000-0000-0000-000000000025', 'u25@example.com', 'AdjOnly', 't_adjust', '{PBI}', true),
  ('00000000-0000-0000-0000-000000000026', 'u26@example.com', 'ReqOnly', 't_req',    '{}', true),
  ('00000000-0000-0000-0000-000000000027', 'u27@example.com', 'CreOnly', 't_cre',    '{}', true);
insert into public.v2_docs (kind, id, company, owner_id, requester_id, budget_id, department, data, version, deleted) values
  ('budget', 'pm_adj', 'PBI', '00000000-0000-0000-0000-000000000005', '', '', 'ฝ่ายวิศวกรรม', pg_temp.bud('CBS', 'active', 5, '{"code":"PMADJ"}'), 1, false),
  ('budget', 'pm_b26', 'PBI', '00000000-0000-0000-0000-000000000026', '', '', 'ฝ่ายวิศวกรรม', pg_temp.bud('CBS', 'active', 26, '{"code":"PM26"}'), 1, false),
  ('budget', 'pm_b27', 'PBI', '00000000-0000-0000-0000-000000000027', '', '', 'ฝ่ายวิศวกรรม', pg_temp.bud('CBS', 'active', 27, '{"code":"PM27"}'), 1, false);
set role authenticated;

-- (1) scope.all_companies แทนการผูกกับบทบาทชื่อ admin
select pg_temp.as_user(21);
select pg_temp.ok((select count(*) from jsonb_array_elements(public.v2_load() -> 'docs') d where d ->> 'id' = 'vz_active') = 1, 'บทบาทที่ติ๊ก scope.all_companies เห็นทุกบริษัทโดยไม่ต้องกำหนดบริษัท');
select pg_temp.as_user(22);
select pg_temp.ok((select count(*) from jsonb_array_elements(public.v2_load() -> 'docs') d where d ->> 'id' = 'vz_active') = 0, 'ไม่ติ๊ก scope.all_companies และไม่มีบริษัท = ไม่เห็นงบของบริษัทใด');
select pg_temp.as_user(1);
select pg_temp.ok((select count(*) from jsonb_array_elements(public.v2_load() -> 'docs') d where d ->> 'id' = 'vz_active') = 1, 'บทบาท admin (ได้ scope.all_companies มาตั้งต้น) ยังเห็นทุกบริษัท');
-- (2) budget.view_detail: ดูรายละเอียดอ่านอย่างเดียว (ไม่ต้องมีสิทธิ์ทำงาน)
select pg_temp.as_user(23);
select pg_temp.ok((select count(*) from jsonb_array_elements(public.v2_load() -> 'docs') d where d ->> 'id' = 'vz_req_pd' and not ((d -> 'data') ? '_redacted')) = 1, 'view_detail เห็นใบเบิกเต็ม (ไม่ใช่แบบสรุปตัวเลข)');
select pg_temp.ok((select count(*) from jsonb_array_elements(public.v2_load() -> 'docs') d where d ->> 'kind' = 'change' and d ->> 'id' = 'vz_chg_rv') = 1, 'view_detail เห็นคำขอเพิ่มงบ');
select pg_temp.ok(pg_temp.try_save('budget', 'pm_adj', 1, pg_temp.bud('CBS', 'active', 5, '{"code":"PMADJ","name":"แก้"}')) like '%ไม่มีสิทธิ์%', 'view_detail เป็นอ่านอย่างเดียว แก้งบไม่ได้');
-- (3) สร้างงบ / ขอเบิก ฐานข้อมูลตรวจสิทธิ์
select pg_temp.as_user(26);
select pg_temp.ok(pg_temp.try_save('budget', 'pm_n26', 0, pg_temp.bud('CAPEX', 'draft', 26, '{"code":"PMN26"}')) like '%budget.create%', 'ไม่มีสิทธิ์ขออนุมัติงบใหม่ สร้างร่างงบไม่ได้ (แม้เรียก API ตรง)');
select pg_temp.ok(pg_temp.try_save('request', 'pm_r26', 0, pg_temp.req('pm_b26', 26, 'advance', 'pending')) = 'OK', 'มีสิทธิ์ขอเบิกใช้งบ ขอเบิกของงบตัวเองได้');
select pg_temp.as_user(27);
select pg_temp.ok(pg_temp.try_save('budget', 'pm_n27', 0, pg_temp.bud('CAPEX', 'draft', 27, '{"code":"PMN27"}')) = 'OK', 'มีสิทธิ์ขออนุมัติงบใหม่ สร้างร่างงบได้');
select pg_temp.ok(pg_temp.try_save('request', 'pm_r27', 0, pg_temp.req('pm_b27', 27, 'advance', 'pending')) like '%ไม่มีสิทธิ์%', 'ไม่มีสิทธิ์ขอเบิกใช้งบ ขอเบิกไม่ได้ (แม้เป็นเจ้าของงบ)');
select pg_temp.ok(pg_temp.try_save('change', 'pm_c27', 0, jsonb_build_object('budgetId', 'pm_b27', 'state', 'draft', 'createdBy', '00000000-0000-0000-0000-000000000027', 'lines', '[]'::jsonb)) like '%ขอเพิ่มงบได้เฉพาะ%', 'ไม่มีสิทธิ์ขอเบิกใช้งบ ขอเพิ่มงบไม่ได้');
-- (4) budget.adjust กับ budget.verify แยกกัน
select pg_temp.as_user(24);
select pg_temp.ok(pg_temp.try_save('budget', 'pm_adj', 1, pg_temp.bud('CBS', 'active', 5, '{"code":"PMADJ","items":[{"id":"i1","code":"1","amount":40000,"vat":0,"glCode":"","glName":""}]}')) like '%ปรับงบ%', 'ตรวจอนุมัติอย่างเดียว ลดวงเงินงบไม่ได้');
select pg_temp.as_user(25);
select pg_temp.ok(pg_temp.try_save('budget', 'pm_adj', 1, pg_temp.bud('CBS', 'active', 5, '{"code":"PMADJ","items":[{"id":"i1","code":"1","amount":40000,"vat":0,"glCode":"","glName":""}]}')) = 'OK', 'มีสิทธิ์ปรับปรุงงบ ลดวงเงินงบได้');
\echo ALL V2C TESTS PASSED
