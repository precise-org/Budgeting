-- ทดสอบสิทธิ์ทุกบทบาทที่ระดับฐานข้อมูล (v2_save_docs / RPC ยิงตรงในนามผู้ใช้แต่ละบทบาท · เปิดบังคับ enforce_rules = on)
--   psql -v ON_ERROR_STOP=1 -d sp -f shim.sql -f ../schema_v2.sql -f ../schema_v2b.sql -f v2d_roles_test.sql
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

create or replace function pg_temp.chk(role_ text, label text, exp text, r text) returns void language plpgsql as $$
begin
  if exp = 'ok' and r <> 'OK' then raise exception 'FAIL: [%] % — ควรทำได้ แต่ถูกปฏิเสธ: %', role_, label, left(r, 120); end if;
  if exp = 'no' and r = 'OK' then raise exception 'FAIL: [%] % — ควรทำไม่ได้ แต่ทำได้', role_, label; end if;
  raise notice 'PASS: [%] %', role_, label;
end $$;
grant execute on function pg_temp.chk(text, text, text, text) to public;
create or replace function pg_temp.try_sql(q text) returns text language plpgsql as $$
begin execute q; return 'OK'; exception when others then return sqlerrm; end $$;
grant execute on function pg_temp.try_sql(text) to public;
reset role;
-- งบ / ใบเบิกที่ใช้ร่วมกัน
insert into public.v2_docs (kind, id, company, owner_id, requester_id, budget_id, department, data, version, deleted) values
  ('budget', 'rb',  'PBI', '00000000-0000-0000-0000-000000000005', '', '', 'ฝ่ายวิศวกรรม', pg_temp.bud('CAPEX', 'active', 5, '{"revisions":[{"no":0,"total":100000}]}'), 1, false),
  ('budget', 'rbo', 'PBI', '00000000-0000-0000-0000-000000000005', '', '', 'ฝ่ายวิศวกรรม', pg_temp.bud('CBS', 'active', 5, '{"revisions":[{"no":0,"total":100000}]}'), 1, false),
  ('budget', 'rbp', 'PBI', '00000000-0000-0000-0000-000000000005', '', '', 'ฝ่ายวิศวกรรม', pg_temp.bud('CAPEX', 'pending_open', 5, '{"setup":true}'), 1, false),
  ('budget', 'rb6', 'PBI', '00000000-0000-0000-0000-000000000006', '', '', 'ฝ่ายขาย', pg_temp.bud('CAPEX', 'active', 6, '{"department":"ฝ่ายขาย","revisions":[{"no":0,"total":100000}]}'), 1, false);
set role authenticated;
reset role;
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.chk('Business','สร้างงบร่างของตัวเอง','ok',pg_temp.try_save('budget','new_1',0,pg_temp.bud('CBS','draft',5,'{}')));
reset role;
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.chk('Business','สร้างงบร่างในนามคนอื่น (เจ้าของ = Business คนอื่น)','no',pg_temp.try_save('budget','new_2',0,pg_temp.bud('CBS','draft',6,'{}')));
reset role;
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.chk('Business','สร้างงบเป็น "เปิดใช้แล้ว" เอง','no',pg_temp.try_save('budget','new_3',0,pg_temp.bud('CBS','active',5,'{}')));
reset role;
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.chk('Business','สร้างงบรอเปิดใช้ (setup) เอง','no',pg_temp.try_save('budget','new_4',0,pg_temp.bud('CAPEX','pending_open',5,'{"setup":true}')));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f1','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CBS','draft',5,'{"department": "ฝ่ายวิศวกรรม"}'),1,false);
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.chk('Business','ส่งงบร่างเข้ารออนุมัติ','ok',pg_temp.try_save('budget','f1',1,pg_temp.bud('CBS','review',5,'{}')));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f2','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CBS','review',5,'{"department": "ฝ่ายวิศวกรรม"}'),1,false);
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.chk('Business','อนุมัติ/เปิดใช้งบ OPEX ของตัวเองที่รออนุมัติ','no',pg_temp.try_save('budget','f2',1,pg_temp.bud('CBS','active',5,'{}')));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f3','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CAPEX','review',5,'{"department": "ฝ่ายวิศวกรรม"}'),1,false);
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.chk('Business','อนุมัติงบ CAPEX ของตัวเองที่รออนุมัติ (→ รอเปิดใช้)','no',pg_temp.try_save('budget','f3',1,pg_temp.bud('CAPEX','pending_open',5,'{}')));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f4','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CBS','active',5,'{"department": "ฝ่ายวิศวกรรม", "revisions": [{"no": 0, "total": 100000}]}'),1,false);
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.chk('Business','แก้ชื่อโครงการของงบที่เปิดใช้แล้ว','no',pg_temp.try_save('budget','f4',1,pg_temp.bud('CBS','active',5,'{"revisions": [{"no": 0, "total": 100000}], "name": "ชื่อใหม่"}')));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f5','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CBS','active',5,'{"department": "ฝ่ายวิศวกรรม", "revisions": [{"no": 0, "total": 100000}]}'),1,false);
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.chk('Business','แก้วงเงิน Item ของงบที่เปิดใช้แล้ว','no',pg_temp.try_save('budget','f5',1,pg_temp.bud('CBS','active',5,'{"revisions": [{"no": 0, "total": 100000}], "items": [{"id": "i1", "code": "1", "amount": 999999, "vat": 0, "glCode": "", "glName": ""}]}')));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f6','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CBS','active',5,'{"department": "ฝ่ายวิศวกรรม", "revisions": [{"no": 0, "total": 100000}]}'),1,false);
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.chk('Business','ใส่ GL ในงบที่เปิดใช้แล้ว','no',pg_temp.try_save('budget','f6',1,pg_temp.bud('CBS','active',5,'{"revisions": [{"no": 0, "total": 100000}], "items": [{"id": "i1", "code": "1", "amount": 100000, "vat": 0, "glCode": "510101", "glName": "x"}]}')));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f7','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CBS','active',5,'{"department": "ฝ่ายวิศวกรรม", "revisions": [{"no": 0, "total": 100000}]}'),1,false);
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.chk('Business','เพิ่ม Item ย่อย OPEX ที่เปิดใช้แล้ว (ตามดีไซน์)','ok',pg_temp.try_save('budget','f7',1,pg_temp.bud('CBS','active',5,'{"revisions": [{"no": 0, "total": 100000}], "items": [{"id": "i1", "code": "1", "amount": 100000, "vat": 0, "glCode": "", "glName": ""}, {"id": "i2", "code": "1.1", "amount": 0, "vat": 0, "glCode": "", "glName": ""}]}')));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f8','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CAPEX','active',5,'{"department": "ฝ่ายวิศวกรรม", "revisions": [{"no": 0, "total": 100000}]}'),1,false);
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.chk('Business','ยกเลิกงบที่เปิดใช้แล้ว','no',pg_temp.try_save('budget','f8',1,pg_temp.bud('CAPEX','cancelled',5,'{"revisions": [{"no": 0, "total": 100000}]}')));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f9','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CBS','draft',5,'{"department": "ฝ่ายวิศวกรรม"}'),1,false);
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.chk('Business','ลบงบร่างของตัวเอง','ok',pg_temp.try_save('budget','f9',1,pg_temp.bud('CBS','draft',5,'{}'), true));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f10','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CAPEX','active',5,'{"department": "ฝ่ายวิศวกรรม", "revisions": [{"no": 0, "total": 100000}]}'),1,false);
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.chk('Business','ลบงบที่เปิดใช้แล้ว','no',pg_temp.try_save('budget','f10',1,pg_temp.bud('CAPEX','active',5,'{"revisions": [{"no": 0, "total": 100000}]}'), true));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f11','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CAPEX','active',5,'{"department": "ฝ่ายวิศวกรรม", "revisions": [{"no": 0, "total": 100000}]}'),1,false);
set role authenticated;
select pg_temp.as_user(6);
select pg_temp.chk('Business','Business คนอื่นแก้งบของ Business 5 (ชื่อ)','no',pg_temp.try_save('budget','f11',1,pg_temp.bud('CAPEX','active',5,'{"revisions": [{"no": 0, "total": 100000}], "name": "ชื่อใหม่"}')));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f12','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CBS','draft',5,'{"department": "ฝ่ายวิศวกรรม"}'),1,false);
set role authenticated;
select pg_temp.as_user(6);
select pg_temp.chk('Business','Business คนอื่นลบงบร่างของ Business 5','no',pg_temp.try_save('budget','f12',1,pg_temp.bud('CBS','draft',5,'{}'), true));
reset role;
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.chk('Business','ขอเบิกใช้งบ (งบของตัวเองที่เปิดใช้)','ok',pg_temp.try_save('request','newr_5',0,pg_temp.req('rb',5,'direct','pending','{}'::jsonb)));
reset role;
set role authenticated;
select pg_temp.as_user(6);
select pg_temp.chk('Business','ขอเบิกใช้งบของ Business คนอื่น','no',pg_temp.try_save('request','newr_6',0,pg_temp.req('rb',6,'direct','pending','{}'::jsonb)));
reset role;
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.chk('Business','ขอเบิกโดยตั้งผู้ขอเป็นคนอื่น','no',pg_temp.try_save('request','newr_7',0,pg_temp.req('rb',6,'direct','pending','{}'::jsonb)));
reset role;
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.chk('Business','ขอเบิกใช้งบที่ยังไม่เปิดใช้','no',pg_temp.try_save('request','newr_8',0,pg_temp.req('rbp',5,'direct','pending','{}'::jsonb)));
reset role;
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.chk('Business','ขอเบิกโดยตั้งสถานะ "อนุมัติ" เอง','no',pg_temp.try_save('request','newr_9',0,pg_temp.req('rb',5,'direct','approved','{}'::jsonb)));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('request','g13','PBI','00000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000005','rb','ฝ่ายวิศวกรรม',pg_temp.req('rb',5,'direct','pending','{}'),1,false);
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.chk('Business','อนุมัติใบเบิกของตัวเอง (รอตรวจ → อนุมัติ)','no',pg_temp.try_save('request','g13',1,pg_temp.req('rb',5,'direct','approved','{"cutRule":2,"docNo":"CAPEX-9-1"}'::jsonb)));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('request','g14','PBI','00000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000005','rb','ฝ่ายวิศวกรรม',pg_temp.req('rb',5,'direct','pending','{}'),1,false);
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.chk('Business','ยกเลิกใบเบิกของตัวเองที่รอตรวจ','ok',pg_temp.try_save('request','g14',1,pg_temp.req('rb',5,'direct','cancelled','{}'::jsonb)));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('request','g15','PBI','00000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000005','rb','ฝ่ายวิศวกรรม',pg_temp.req('rb',5,'direct','pending','{}'),1,false);
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.chk('Business','แก้ยอดใบเบิกของตัวเองที่ยังรอตรวจ','ok',pg_temp.try_save('request','g15',1,pg_temp.req('rb',5,'direct','pending','{"amount":7777}'::jsonb)));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('request','g16','PBI','00000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000005','rb','ฝ่ายวิศวกรรม',pg_temp.req('rb',5,'prpo','approved','{"docNo": "CAPEX-9-16", "cutRule": 2}'),1,false);
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.chk('Business','แก้ยอดใบเบิกที่ออกเอกสารแล้ว','no',pg_temp.try_save('request','g16',1,pg_temp.req('rb',5,'prpo','approved','{"cutRule":2,"docNo":"CAPEX-9-X","amount":1}'::jsonb)));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('request','g17','PBI','00000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000005','rb','ฝ่ายวิศวกรรม',pg_temp.req('rb',5,'prpo','approved','{"docNo": "CAPEX-9-17", "cutRule": 2}'),1,false);
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.chk('Business','บันทึก PO / ตัดงบ PR/PO','no',pg_temp.try_save('request','g17',1,pg_temp.req('rb',5,'prpo','closed','{"cutRule":2,"cuts":[{"id":"c1","kind":"po","amount":4000,"poNo":"P1"}]}'::jsonb)));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('request','g18','PBI','00000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000005','rb','ฝ่ายวิศวกรรม',pg_temp.req('rb',5,'advance','approved','{"docNo": "CAPEX-9-18", "cutRule": 2, "advance": {"amount": 5000, "auto": true}}'),1,false);
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.chk('Business','ส่งหลักฐานเคลียร์เงินทดรองของตัวเอง (ตามกฎใหม่)','ok',pg_temp.try_save('request','g18',1,pg_temp.req('rb',5,'advance','approved','{"cutRule":2,"advance":{"amount":5000,"auto":true},"clearing":{"status":"pending","amount":4500,"attachments":[{"id":"f1","name":"receipt.pdf"}]}}'::jsonb)));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('request','g19','PBI','00000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000005','rb','ฝ่ายวิศวกรรม',pg_temp.req('rb',5,'advance','approved','{"docNo": "CAPEX-9-19", "cutRule": 2, "advance": {"amount": 5000, "auto": true}}'),1,false);
set role authenticated;
select pg_temp.as_user(6);
select pg_temp.chk('Business','ส่งหลักฐานเคลียร์เงินทดรองของ Business คนอื่น','no',pg_temp.try_save('request','g19',1,pg_temp.req('rb',5,'advance','approved','{"cutRule":2,"advance":{"amount":5000,"auto":true},"clearing":{"status":"pending","amount":4500,"attachments":[{"id":"f1","name":"receipt.pdf"}]}}'::jsonb)));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('request','g20','PBI','00000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000005','rb','ฝ่ายวิศวกรรม',pg_temp.req('rb',5,'direct','approved','{"docNo": "CAPEX-9-20", "cutRule": 2}'),1,false);
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.chk('Business','ตัดงบ "จ่ายตรง" เองทั้งที่ออกเอกสารแล้ว','no',pg_temp.try_save('request','g20',1,pg_temp.req('rb',5,'direct','closed','{"cutRule":2,"cuts":[{"id":"c3","kind":"payment","amount":5000,"auto":true}]}'::jsonb)));
reset role;
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.chk('Business','ขอเพิ่มงบ (งบของตัวเอง)','ok',pg_temp.try_save('change','newc_10',0,jsonb_build_object('budgetId','rb','state','draft','createdBy','00000000-0000-0000-0000-000000000005','lines','[]'::jsonb)));
reset role;
set role authenticated;
select pg_temp.as_user(6);
select pg_temp.chk('Business','ขอเพิ่มงบของ Business คนอื่น','no',pg_temp.try_save('change','newc_11',0,jsonb_build_object('budgetId','rb','state','draft','createdBy','00000000-0000-0000-0000-000000000006','lines','[]'::jsonb)));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('change','h21','PBI','00000000-0000-0000-0000-000000000005','','rb','ฝ่ายวิศวกรรม','{"budgetId": "rb", "state": "review", "createdBy": "00000000-0000-0000-0000-000000000005", "lines": []}'::jsonb,1,false);
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.chk('Business','ยืนยันคำขอเพิ่มงบของตัวเอง (review → approved)','no',pg_temp.try_save('change','h21',1,jsonb_build_object('budgetId','rb','state','approved','createdBy','00000000-0000-0000-0000-000000000005','lines','[]'::jsonb)));
reset role;
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.chk('Business','เรียก v2_update_user (จัดการผู้ใช้)','no',pg_temp.try_sql('select public.v2_update_user(''00000000-0000-0000-0000-000000000005''::uuid, ''x'', '''', '''', ''PBI'', array[''PBI''], array[''admin''])'));
reset role;
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.chk('Business','เรียก v2_save_role (สร้าง/แก้บทบาท)','no',pg_temp.try_sql('select public.v2_save_role(''x'', ''x'', '''', array[''user.manage''])'));
reset role;
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.chk('Business','เรียก v2_master_save (ข้อมูลหลัก)','no',pg_temp.try_sql('select public.v2_master_save(''companies'', ''[]''::jsonb, null)'));
reset role;
set role authenticated;
select pg_temp.as_user(9);
select pg_temp.chk('ธุรการ','สร้างงบร่าง','no',pg_temp.try_save('budget','new_12',0,pg_temp.bud('CBS','draft',5,'{}')));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f22','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CBS','draft',5,'{"department": "ฝ่ายวิศวกรรม"}'),1,false);
set role authenticated;
select pg_temp.as_user(9);
select pg_temp.chk('ธุรการ','แก้งบร่างของ Business ในหน่วยงาน (ชื่อ)','no',pg_temp.try_save('budget','f22',1,pg_temp.bud('CBS','draft',5,'{"name": "ชื่อใหม่"}')));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f23','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CBS','active',5,'{"department": "ฝ่ายวิศวกรรม", "revisions": [{"no": 0, "total": 100000}]}'),1,false);
set role authenticated;
select pg_temp.as_user(9);
select pg_temp.chk('ธุรการ','แก้ชื่อโครงการของงบที่เปิดใช้แล้ว','no',pg_temp.try_save('budget','f23',1,pg_temp.bud('CBS','active',5,'{"revisions": [{"no": 0, "total": 100000}], "name": "ชื่อใหม่"}')));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f24','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CBS','active',5,'{"department": "ฝ่ายวิศวกรรม", "revisions": [{"no": 0, "total": 100000}]}'),1,false);
set role authenticated;
select pg_temp.as_user(9);
select pg_temp.chk('ธุรการ','แก้วงเงินของงบที่เปิดใช้แล้ว','no',pg_temp.try_save('budget','f24',1,pg_temp.bud('CBS','active',5,'{"revisions": [{"no": 0, "total": 100000}], "items": [{"id": "i1", "code": "1", "amount": 999999, "vat": 0, "glCode": "", "glName": ""}]}')));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f25','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CBS','active',5,'{"department": "ฝ่ายวิศวกรรม", "revisions": [{"no": 0, "total": 100000}]}'),1,false);
set role authenticated;
select pg_temp.as_user(9);
select pg_temp.chk('ธุรการ','ใส่ GL ในงบที่เปิดใช้แล้ว','no',pg_temp.try_save('budget','f25',1,pg_temp.bud('CBS','active',5,'{"revisions": [{"no": 0, "total": 100000}], "items": [{"id": "i1", "code": "1", "amount": 100000, "vat": 0, "glCode": "510101", "glName": "x"}]}')));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f26','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CBS','active',5,'{"department": "ฝ่ายวิศวกรรม", "revisions": [{"no": 0, "total": 100000}]}'),1,false);
set role authenticated;
select pg_temp.as_user(9);
select pg_temp.chk('ธุรการ','เพิ่ม Item ย่อย OPEX ในหน่วยงาน (ทำแทน)','ok',pg_temp.try_save('budget','f26',1,pg_temp.bud('CBS','active',5,'{"revisions": [{"no": 0, "total": 100000}], "items": [{"id": "i1", "code": "1", "amount": 100000, "vat": 0, "glCode": "", "glName": ""}, {"id": "i2", "code": "1.1", "amount": 0, "vat": 0, "glCode": "", "glName": ""}]}')));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f27','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CAPEX','pending_open',5,'{"department": "ฝ่ายวิศวกรรม", "setup": true}'),1,false);
set role authenticated;
select pg_temp.as_user(9);
select pg_temp.chk('ธุรการ','เปิดใช้งบครั้งแรกแทน Business (รอเปิดใช้ → รอตรวจ)','no',pg_temp.try_save('budget','f27',1,pg_temp.bud('CAPEX','open_review',5,'{"setup": true}')));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f28','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CBS','pending_open',5,'{"department": "ฝ่ายวิศวกรรม", "setup": true}'),1,false);
set role authenticated;
select pg_temp.as_user(9);
select pg_temp.chk('ธุรการ','เปิดใช้ OPEX แทน Business (รอเปิดใช้ → เปิดใช้)','no',pg_temp.try_save('budget','f28',1,pg_temp.bud('CBS','active',5,'{"setup": true}')));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f29','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CBS','draft',5,'{"department": "ฝ่ายวิศวกรรม"}'),1,false);
set role authenticated;
select pg_temp.as_user(9);
select pg_temp.chk('ธุรการ','ส่งงบร่างของ Business เข้ารออนุมัติ','no',pg_temp.try_save('budget','f29',1,pg_temp.bud('CBS','review',5,'{}')));
reset role;
set role authenticated;
select pg_temp.as_user(9);
select pg_temp.chk('ธุรการ','ขอเบิกใช้งบในหน่วยงานแทน Business','ok',pg_temp.try_save('request','newr_13',0,pg_temp.req('rb',5,'direct','pending','{}'::jsonb)));
reset role;
set role authenticated;
select pg_temp.as_user(9);
select pg_temp.chk('ธุรการ','ขอเบิกใช้งบของหน่วยงานอื่น (ฝ่ายขาย)','no',pg_temp.try_save('request','newr_14',0,pg_temp.req('rb6',6,'direct','pending','{}'::jsonb)));
reset role;
set role authenticated;
select pg_temp.as_user(9);
select pg_temp.chk('ธุรการ','ขอเบิกใช้งบที่ยังไม่เปิดใช้','no',pg_temp.try_save('request','newr_15',0,pg_temp.req('rbp',5,'direct','pending','{}'::jsonb)));
reset role;
set role authenticated;
select pg_temp.as_user(9);
select pg_temp.chk('ธุรการ','ตั้งผู้ขอเป็นตัวเอง (ไม่ใช่เจ้าของงบ)','no',pg_temp.try_save('request','newr_16',0,pg_temp.req('rb',9,'direct','pending','{}'::jsonb)));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('request','g30','PBI','00000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000005','rb','ฝ่ายวิศวกรรม',pg_temp.req('rb',5,'direct','pending','{}'),1,false);
set role authenticated;
select pg_temp.as_user(9);
select pg_temp.chk('ธุรการ','อนุมัติใบเบิก','no',pg_temp.try_save('request','g30',1,pg_temp.req('rb',5,'direct','approved','{"cutRule":2,"docNo":"CAPEX-9-1"}'::jsonb)));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('request','g31','PBI','00000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000005','rb','ฝ่ายวิศวกรรม',pg_temp.req('rb',5,'direct','pending','{}'),1,false);
set role authenticated;
select pg_temp.as_user(9);
select pg_temp.chk('ธุรการ','ยกเลิกใบเบิกแทน Business','ok',pg_temp.try_save('request','g31',1,pg_temp.req('rb',5,'direct','cancelled','{}'::jsonb)));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('request','g32','PBI','00000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000005','rb','ฝ่ายวิศวกรรม',pg_temp.req('rb',5,'advance','approved','{"docNo": "CAPEX-9-32", "cutRule": 2, "advance": {"amount": 5000, "auto": true}}'),1,false);
set role authenticated;
select pg_temp.as_user(9);
select pg_temp.chk('ธุรการ','ส่งหลักฐานเคลียร์เงินทดรองแทน Business','ok',pg_temp.try_save('request','g32',1,pg_temp.req('rb',5,'advance','approved','{"cutRule":2,"advance":{"amount":5000,"auto":true},"clearing":{"status":"pending","amount":4500,"attachments":[{"id":"f1","name":"receipt.pdf"}]}}'::jsonb)));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('request','g33','PBI','00000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000005','rb','ฝ่ายวิศวกรรม',pg_temp.req('rb',5,'prpo','approved','{"docNo": "CAPEX-9-33", "cutRule": 2}'),1,false);
set role authenticated;
select pg_temp.as_user(9);
select pg_temp.chk('ธุรการ','บันทึก PO','no',pg_temp.try_save('request','g33',1,pg_temp.req('rb',5,'prpo','closed','{"cutRule":2,"cuts":[{"id":"c1","kind":"po","amount":4000,"poNo":"P1"}]}'::jsonb)));
reset role;
set role authenticated;
select pg_temp.as_user(9);
select pg_temp.chk('ธุรการ','ขอเพิ่มงบแทน Business','ok',pg_temp.try_save('change','newc_17',0,jsonb_build_object('budgetId','rb','state','draft','createdBy','00000000-0000-0000-0000-000000000005','lines','[]'::jsonb)));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('change','h34','PBI','00000000-0000-0000-0000-000000000005','','rb','ฝ่ายวิศวกรรม','{"budgetId": "rb", "state": "review", "createdBy": "00000000-0000-0000-0000-000000000005", "lines": []}'::jsonb,1,false);
set role authenticated;
select pg_temp.as_user(9);
select pg_temp.chk('ธุรการ','ยืนยันคำขอเพิ่มงบ','no',pg_temp.try_save('change','h34',1,jsonb_build_object('budgetId','rb','state','approved','createdBy','00000000-0000-0000-0000-000000000005','lines','[]'::jsonb)));
reset role;
set role authenticated;
select pg_temp.as_user(2);
select pg_temp.chk('ผู้คุมงบ','ลงงบให้ Business (setup รอเปิดใช้)','ok',pg_temp.try_save('budget','new_18',0,pg_temp.bud('CAPEX','pending_open',5,'{"setup":true}')));
reset role;
set role authenticated;
select pg_temp.as_user(2);
select pg_temp.chk('ผู้คุมงบ','สร้างงบเป็น "เปิดใช้แล้ว" เอง','no',pg_temp.try_save('budget','new_19',0,pg_temp.bud('CAPEX','active',5,'{}')));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f35','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CBS','review',5,'{"department": "ฝ่ายวิศวกรรม"}'),1,false);
set role authenticated;
select pg_temp.as_user(2);
select pg_temp.chk('ผู้คุมงบ','ตรวจผ่านงบ OPEX (รออนุมัติ → เปิดใช้)','ok',pg_temp.try_save('budget','f35',1,pg_temp.bud('CBS','active',5,'{}')));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f36','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CAPEX','review',5,'{"department": "ฝ่ายวิศวกรรม"}'),1,false);
set role authenticated;
select pg_temp.as_user(2);
select pg_temp.chk('ผู้คุมงบ','ตรวจผ่านงบ CAPEX (รออนุมัติ → รอเปิดใช้)','ok',pg_temp.try_save('budget','f36',1,pg_temp.bud('CAPEX','pending_open',5,'{}')));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f37','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CBS','review',5,'{"department": "ฝ่ายวิศวกรรม"}'),1,false);
set role authenticated;
select pg_temp.as_user(2);
select pg_temp.chk('ผู้คุมงบ','ส่งงบกลับให้แก้','ok',pg_temp.try_save('budget','f37',1,pg_temp.bud('CBS','returned',5,'{}')));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f38','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CBS','open_review',5,'{"setup": true, "department": "ฝ่ายวิศวกรรม"}'),1,false);
set role authenticated;
select pg_temp.as_user(2);
select pg_temp.chk('ผู้คุมงบ','ยืนยัน Memo / Item (รอตรวจ → เปิดใช้)','ok',pg_temp.try_save('budget','f38',1,pg_temp.bud('CBS','active',5,'{"setup": true}')));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f39','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CBS','pending_open',5,'{"department": "ฝ่ายวิศวกรรม", "setup": true}'),1,false);
set role authenticated;
select pg_temp.as_user(2);
select pg_temp.chk('ผู้คุมงบ','เปิดใช้งบครั้งแรกแทน Business (รอเปิดใช้ → เปิดใช้)','no',pg_temp.try_save('budget','f39',1,pg_temp.bud('CBS','active',5,'{"setup": true}')));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f40','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CAPEX','active',5,'{"department": "ฝ่ายวิศวกรรม", "revisions": [{"no": 0, "total": 100000}]}'),1,false);
set role authenticated;
select pg_temp.as_user(2);
select pg_temp.chk('ผู้คุมงบ','ปรับวงเงินงบที่เปิดใช้แล้ว (ปรับงบ)','ok',pg_temp.try_save('budget','f40',1,pg_temp.bud('CAPEX','active',5,'{"revisions": [{"no": 0, "total": 100000}], "items": [{"id": "i1", "code": "C-01", "amount": 1, "vat": 0}]}')));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f41','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CAPEX','active',5,'{"department": "ฝ่ายวิศวกรรม", "revisions": [{"no": 0, "total": 100000}]}'),1,false);
set role authenticated;
select pg_temp.as_user(2);
select pg_temp.chk('ผู้คุมงบ','เปลี่ยนเจ้าของงบ','ok',pg_temp.try_save('budget','f41',1,pg_temp.bud('CAPEX','active',6,'{"revisions": [{"no": 0, "total": 100000}], "department": "ฝ่ายขาย"}')));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f42','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CBS','active',5,'{"department": "ฝ่ายวิศวกรรม", "revisions": [{"no": 0, "total": 100000}]}'),1,false);
set role authenticated;
select pg_temp.as_user(2);
select pg_temp.chk('ผู้คุมงบ','ใส่ / แก้ GL','no',pg_temp.try_save('budget','f42',1,pg_temp.bud('CBS','active',5,'{"revisions": [{"no": 0, "total": 100000}], "items": [{"id": "i1", "code": "1", "amount": 100000, "vat": 0, "glCode": "510101", "glName": "x"}]}')));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f43','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CBS','active',5,'{"department": "ฝ่ายวิศวกรรม", "revisions": [{"no": 0, "total": 100000}]}'),1,false);
set role authenticated;
select pg_temp.as_user(2);
select pg_temp.chk('ผู้คุมงบ','แก้ชื่อโครงการของงบที่เปิดใช้แล้ว (ผู้คุมงบทำได้ตามสิทธิ์เดิม)','ok',pg_temp.try_save('budget','f43',1,pg_temp.bud('CBS','active',5,'{"revisions": [{"no": 0, "total": 100000}], "name": "ชื่อใหม่"}')));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f44','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CAPEX','active',5,'{"department": "ฝ่ายวิศวกรรม", "revisions": [{"no": 0, "total": 100000}]}'),1,false);
set role authenticated;
select pg_temp.as_user(2);
select pg_temp.chk('ผู้คุมงบ','ยกเลิกงบที่เปิดใช้แล้ว','no',pg_temp.try_save('budget','f44',1,pg_temp.bud('CAPEX','cancelled',5,'{"revisions": [{"no": 0, "total": 100000}]}')));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f45','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CAPEX','active',5,'{"department": "ฝ่ายวิศวกรรม", "revisions": [{"no": 0, "total": 100000}]}'),1,false);
set role authenticated;
select pg_temp.as_user(2);
select pg_temp.chk('ผู้คุมงบ','ลบงบที่เปิดใช้แล้ว','no',pg_temp.try_save('budget','f45',1,pg_temp.bud('CAPEX','active',5,'{"revisions": [{"no": 0, "total": 100000}]}'), true));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('request','g46','PBI','00000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000005','rb','ฝ่ายวิศวกรรม',pg_temp.req('rb',5,'direct','pending','{}'),1,false);
set role authenticated;
select pg_temp.as_user(2);
select pg_temp.chk('ผู้คุมงบ','อนุมัติใบเบิก สำรองจ่าย/จ่ายตรง (ตัดงบ + ปิดยอดอัตโนมัติ)','ok',pg_temp.try_save('request','g46',1,pg_temp.req('rb',5,'direct','closed','{"cutRule":2,"docNo":"CAPEX-9-1","cuts":[{"id":"c1","kind":"payment","amount":5000,"auto":true}]}'::jsonb)));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('request','g47','PBI','00000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000005','rb','ฝ่ายวิศวกรรม',pg_temp.req('rb',5,'prpo','pending','{}'),1,false);
set role authenticated;
select pg_temp.as_user(2);
select pg_temp.chk('ผู้คุมงบ','อนุมัติใบเบิก PR/PO (รอจัดซื้อ)','ok',pg_temp.try_save('request','g47',1,pg_temp.req('rb',5,'prpo','approved','{"cutRule":2,"docNo":"CAPEX-9-2"}'::jsonb)));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('request','g48','PBI','00000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000005','rb','ฝ่ายวิศวกรรม',pg_temp.req('rb',5,'advance','pending','{}'),1,false);
set role authenticated;
select pg_temp.as_user(2);
select pg_temp.chk('ผู้คุมงบ','อนุมัติใบเบิกเงินทดรอง (จ่ายทดรองพร้อมกัน)','ok',pg_temp.try_save('request','g48',1,pg_temp.req('rb',5,'advance','approved','{"cutRule":2,"docNo":"CAPEX-9-3","advance":{"amount":5000,"auto":true}}'::jsonb)));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('request','g49','PBI','00000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000005','rb','ฝ่ายวิศวกรรม',pg_temp.req('rb',5,'direct','pending','{}'),1,false);
set role authenticated;
select pg_temp.as_user(2);
select pg_temp.chk('ผู้คุมงบ','ส่งกลับใบเบิก','ok',pg_temp.try_save('request','g49',1,pg_temp.req('rb',5,'direct','rejected','{}'::jsonb)));
reset role;
set role authenticated;
select pg_temp.as_user(2);
select pg_temp.chk('ผู้คุมงบ','ขอเบิกใช้งบเอง','no',pg_temp.try_save('request','newr_20',0,pg_temp.req('rb',5,'direct','pending','{}'::jsonb)));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('request','g50','PBI','00000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000005','rb','ฝ่ายวิศวกรรม',pg_temp.req('rb',5,'prpo','approved','{"docNo": "CAPEX-9-50", "cutRule": 2}'),1,false);
set role authenticated;
select pg_temp.as_user(2);
select pg_temp.chk('ผู้คุมงบ','บันทึก PO (ไม่มีสิทธิ์จัดซื้อ)','no',pg_temp.try_save('request','g50',1,pg_temp.req('rb',5,'prpo','closed','{"cutRule":2,"cuts":[{"id":"c1","kind":"po","amount":4000,"poNo":"P1"}]}'::jsonb)));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('request','g51','PBI','00000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000005','rb','ฝ่ายวิศวกรรม',pg_temp.req('rb',5,'advance','approved','{"docNo": "CAPEX-9-51", "cutRule": 2, "advance": {"amount": 5000, "auto": true}}'),1,false);
set role authenticated;
select pg_temp.as_user(2);
select pg_temp.chk('ผู้คุมงบ','ส่งหลักฐานเคลียร์เงินทดรองแทน Business','no',pg_temp.try_save('request','g51',1,pg_temp.req('rb',5,'advance','approved','{"cutRule":2,"advance":{"amount":5000,"auto":true},"clearing":{"status":"pending","amount":4500,"attachments":[{"id":"f1","name":"receipt.pdf"}]}}'::jsonb)));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('request','g52','PBI','00000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000005','rb','ฝ่ายวิศวกรรม',pg_temp.req('rb',5,'prpo','approved','{"docNo": "CAPEX-9-52", "cutRule": 2}'),1,false);
set role authenticated;
select pg_temp.as_user(2);
select pg_temp.chk('ผู้คุมงบ','แก้ยอดใบเบิกที่ออกเอกสารแล้ว','no',pg_temp.try_save('request','g52',1,pg_temp.req('rb',5,'prpo','approved','{"cutRule":2,"docNo":"CAPEX-9-X","amount":1}'::jsonb)));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('change','h53','PBI','00000000-0000-0000-0000-000000000005','','rb','ฝ่ายวิศวกรรม','{"budgetId": "rb", "state": "review", "createdBy": "00000000-0000-0000-0000-000000000005", "lines": []}'::jsonb,1,false);
set role authenticated;
select pg_temp.as_user(2);
select pg_temp.chk('ผู้คุมงบ','ยืนยันคำขอเพิ่มงบ (review → approved)','ok',pg_temp.try_save('change','h53',1,jsonb_build_object('budgetId','rb','state','approved','createdBy','00000000-0000-0000-0000-000000000005','lines','[]'::jsonb)));
reset role;
set role authenticated;
select pg_temp.as_user(2);
select pg_temp.chk('ผู้คุมงบ','สร้างคำขอเพิ่มงบแทนหน่วยงาน (หน่วยงานแจ้งผลที่อนุมัติแล้ว)','ok',pg_temp.try_save('change','newc_21',0,jsonb_build_object('budgetId','rb','state','draft','createdBy','00000000-0000-0000-0000-000000000002','lines','[]'::jsonb)));
reset role;
set role authenticated;
select pg_temp.as_user(2);
select pg_temp.chk('ผู้คุมงบ','เรียก v2_save_role (สิทธิ์บทบาท)','no',pg_temp.try_sql('select public.v2_save_role(''x'', ''x'', '''', array[''user.manage''])'));
reset role;
set role authenticated;
select pg_temp.as_user(2);
select pg_temp.chk('ผู้คุมงบ','เรียก v2_master_save (ข้อมูลหลัก)','no',pg_temp.try_sql('select public.v2_master_save(''companies'', ''[]''::jsonb, null)'));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('request','g54','PBI','00000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000005','rb','ฝ่ายวิศวกรรม',pg_temp.req('rb',5,'prpo','approved','{"docNo": "CAPEX-9-54", "cutRule": 2}'),1,false);
set role authenticated;
select pg_temp.as_user(4);
select pg_temp.chk('จัดซื้อ','บันทึก PO ใบเบิก PR/PO ที่ออกเอกสารแล้ว (ปิดยอดทันที)','ok',pg_temp.try_save('request','g54',1,pg_temp.req('rb',5,'prpo','closed','{"cutRule":2,"cuts":[{"id":"c1","kind":"po","amount":4000,"poNo":"P1"}]}'::jsonb)));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('request','g55','PBI','00000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000005','rb','ฝ่ายวิศวกรรม',pg_temp.req('rb',5,'direct','approved','{"docNo": "CAPEX-9-55", "cutRule": 2}'),1,false);
set role authenticated;
select pg_temp.as_user(4);
select pg_temp.chk('จัดซื้อ','บันทึก PO กับใบเบิกประเภทจ่ายตรง','no',pg_temp.try_save('request','g55',1,pg_temp.req('rb',5,'direct','closed','{"cutRule":2,"cuts":[{"id":"c1","kind":"po","amount":4000,"poNo":"P1"}]}'::jsonb)));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('request','g56','PBI','00000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000005','rb','ฝ่ายวิศวกรรม',pg_temp.req('rb',5,'prpo','pending','{}'),1,false);
set role authenticated;
select pg_temp.as_user(4);
select pg_temp.chk('จัดซื้อ','บันทึก PO ก่อนผู้คุมงบอนุมัติ (ยังรอตรวจ)','no',pg_temp.try_save('request','g56',1,pg_temp.req('rb',5,'prpo','closed','{"cutRule":2,"cuts":[{"id":"c1","kind":"po","amount":4000,"poNo":"P1"}]}'::jsonb)));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('request','g57','PBI','00000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000005','rb','ฝ่ายวิศวกรรม',pg_temp.req('rb',5,'prpo','approved','{"docNo": "CAPEX-9-57", "cutRule": 2}'),1,false);
set role authenticated;
select pg_temp.as_user(4);
select pg_temp.chk('จัดซื้อ','ปิดใบ PR/PO โดยไม่มี PO','no',pg_temp.try_save('request','g57',1,pg_temp.req('rb',5,'prpo','closed','{"cutRule":2}'::jsonb)));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('request','g58','PBI','00000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000005','rb','ฝ่ายวิศวกรรม',pg_temp.req('rb',5,'direct','pending','{}'),1,false);
set role authenticated;
select pg_temp.as_user(4);
select pg_temp.chk('จัดซื้อ','อนุมัติใบเบิก','no',pg_temp.try_save('request','g58',1,pg_temp.req('rb',5,'direct','approved','{"cutRule":2,"docNo":"CAPEX-9-1"}'::jsonb)));
reset role;
set role authenticated;
select pg_temp.as_user(4);
select pg_temp.chk('จัดซื้อ','ขอเบิกใช้งบ','no',pg_temp.try_save('request','newr_22',0,pg_temp.req('rb',5,'direct','pending','{}'::jsonb)));
reset role;
set role authenticated;
select pg_temp.as_user(4);
select pg_temp.chk('จัดซื้อ','สร้างงบ','no',pg_temp.try_save('budget','new_23',0,pg_temp.bud('CBS','draft',4,'{}')));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f59','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CBS','active',5,'{"department": "ฝ่ายวิศวกรรม", "revisions": [{"no": 0, "total": 100000}]}'),1,false);
set role authenticated;
select pg_temp.as_user(4);
select pg_temp.chk('จัดซื้อ','แก้งบ (ชื่อ)','no',pg_temp.try_save('budget','f59',1,pg_temp.bud('CBS','active',5,'{"revisions": [{"no": 0, "total": 100000}], "name": "ชื่อใหม่"}')));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f60','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CBS','active',5,'{"department": "ฝ่ายวิศวกรรม", "revisions": [{"no": 0, "total": 100000}]}'),1,false);
set role authenticated;
select pg_temp.as_user(4);
select pg_temp.chk('จัดซื้อ','ใส่ GL','no',pg_temp.try_save('budget','f60',1,pg_temp.bud('CBS','active',5,'{"revisions": [{"no": 0, "total": 100000}], "items": [{"id": "i1", "code": "1", "amount": 100000, "vat": 0, "glCode": "510101", "glName": "x"}]}')));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('request','g61','PBI','00000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000005','rb','ฝ่ายวิศวกรรม',pg_temp.req('rb',5,'prpo','approved','{"docNo": "CAPEX-9-61", "cutRule": 2}'),1,false);
set role authenticated;
select pg_temp.as_user(4);
select pg_temp.chk('จัดซื้อ','แก้ยอดใบเบิก','no',pg_temp.try_save('request','g61',1,pg_temp.req('rb',5,'prpo','approved','{"cutRule":2,"docNo":"CAPEX-9-X","amount":1}'::jsonb)));
reset role;
set role authenticated;
select pg_temp.as_user(4);
select pg_temp.chk('จัดซื้อ','ขอเพิ่มงบ','no',pg_temp.try_save('change','newc_24',0,jsonb_build_object('budgetId','rb','state','draft','createdBy','00000000-0000-0000-0000-000000000004','lines','[]'::jsonb)));
reset role;
set role authenticated;
select pg_temp.as_user(1);
select pg_temp.chk('Admin','สร้างงบ','no',pg_temp.try_save('budget','new_25',0,pg_temp.bud('CBS','draft',1,'{}')));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f62','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CBS','active',5,'{"department": "ฝ่ายวิศวกรรม", "revisions": [{"no": 0, "total": 100000}]}'),1,false);
set role authenticated;
select pg_temp.as_user(1);
select pg_temp.chk('Admin','แก้งบ (ชื่อ)','no',pg_temp.try_save('budget','f62',1,pg_temp.bud('CBS','active',5,'{"revisions": [{"no": 0, "total": 100000}], "name": "ชื่อใหม่"}')));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f63','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CBS','active',5,'{"department": "ฝ่ายวิศวกรรม", "revisions": [{"no": 0, "total": 100000}]}'),1,false);
set role authenticated;
select pg_temp.as_user(1);
select pg_temp.chk('Admin','ใส่ GL','no',pg_temp.try_save('budget','f63',1,pg_temp.bud('CBS','active',5,'{"revisions": [{"no": 0, "total": 100000}], "items": [{"id": "i1", "code": "1", "amount": 100000, "vat": 0, "glCode": "510101", "glName": "x"}]}')));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('budget','f64','PBI','00000000-0000-0000-0000-000000000005','','','ฝ่ายวิศวกรรม',pg_temp.bud('CBS','review',5,'{"department": "ฝ่ายวิศวกรรม"}'),1,false);
set role authenticated;
select pg_temp.as_user(1);
select pg_temp.chk('Admin','ตรวจผ่านงบ','no',pg_temp.try_save('budget','f64',1,pg_temp.bud('CBS','active',5,'{}')));
reset role;
set role authenticated;
select pg_temp.as_user(1);
select pg_temp.chk('Admin','ขอเบิกใช้งบ','no',pg_temp.try_save('request','newr_26',0,pg_temp.req('rb',5,'direct','pending','{}'::jsonb)));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('request','g65','PBI','00000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000005','rb','ฝ่ายวิศวกรรม',pg_temp.req('rb',5,'direct','pending','{}'),1,false);
set role authenticated;
select pg_temp.as_user(1);
select pg_temp.chk('Admin','อนุมัติใบเบิก','no',pg_temp.try_save('request','g65',1,pg_temp.req('rb',5,'direct','approved','{"cutRule":2,"docNo":"CAPEX-9-1"}'::jsonb)));
reset role;
insert into public.v2_docs (kind,id,company,owner_id,requester_id,budget_id,department,data,version,deleted) values ('request','g66','PBI','00000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000005','rb','ฝ่ายวิศวกรรม',pg_temp.req('rb',5,'prpo','approved','{"docNo": "CAPEX-9-66", "cutRule": 2}'),1,false);
set role authenticated;
select pg_temp.as_user(1);
select pg_temp.chk('Admin','บันทึก PO','no',pg_temp.try_save('request','g66',1,pg_temp.req('rb',5,'prpo','closed','{"cutRule":2,"cuts":[{"id":"c1","kind":"po","amount":4000,"poNo":"P1"}]}'::jsonb)));
reset role;
set role authenticated;
select pg_temp.as_user(1);
select pg_temp.chk('Admin','ขอเพิ่มงบ','no',pg_temp.try_save('change','newc_27',0,jsonb_build_object('budgetId','rb','state','draft','createdBy','00000000-0000-0000-0000-000000000001','lines','[]'::jsonb)));
reset role;
set role authenticated;
select pg_temp.as_user(1);
select pg_temp.chk('Admin','จัดการผู้ใช้ (v2_update_user)','ok',pg_temp.try_sql('select public.v2_update_user(''00000000-0000-0000-0000-000000000005''::uuid, ''Biz1'', '''', '''', ''PBI'', array[''PBI''], array[''business''])'));
reset role;
set role authenticated;
select pg_temp.as_user(1);
select pg_temp.chk('Admin','สร้าง/แก้บทบาท (v2_save_role)','ok',pg_temp.try_sql('select public.v2_save_role(''tester'', ''tester'', '''', array[''budget.view_all''])'));
reset role;

-- ---------------------------------------------------------------- v35: ปิดงบ — สถานะ "ปิดงบ" เฉพาะผู้คุมงบกดปิด (งบหมดไม่ปิดเอง)
reset role;
insert into public.v2_docs (kind, id, company, owner_id, requester_id, budget_id, department, data, version, deleted) values
  ('budget', 'cl1', 'PBI', '00000000-0000-0000-0000-000000000005', '', '', 'ฝ่ายวิศวกรรม', pg_temp.bud('CAPEX', 'active', 5, '{"revisions":[{"no":0,"total":100000}]}'), 1, false);
set role authenticated;
select pg_temp.as_user(5);
select pg_temp.chk('Business','ปิดงบของตัวเอง','no',pg_temp.try_save('budget','cl1',1,pg_temp.bud('CAPEX','closed',5,'{"revisions":[{"no":0,"total":100000}],"closedAt":"2026-12-09T01:00:00Z","closedBy":"00000000-0000-0000-0000-000000000005"}')));
select pg_temp.as_user(9);
select pg_temp.chk('ธุรการ','ปิดงบแทน Business','no',pg_temp.try_save('budget','cl1',1,pg_temp.bud('CAPEX','closed',5,'{"revisions":[{"no":0,"total":100000}],"closedAt":"2026-12-09T01:00:00Z","closedBy":"00000000-0000-0000-0000-000000000009"}')));
select pg_temp.as_user(1);
select pg_temp.chk('Admin','ปิดงบ','no',pg_temp.try_save('budget','cl1',1,pg_temp.bud('CAPEX','closed',5,'{"revisions":[{"no":0,"total":100000}],"closedAt":"2026-12-09T01:00:00Z","closedBy":"00000000-0000-0000-0000-000000000001"}')));
select pg_temp.as_user(2);
select pg_temp.chk('ผู้คุมงบ','ปิดงบที่ยังรอเปิดใช้ไม่ได้','no',pg_temp.try_save('budget','rbp',1,pg_temp.bud('CAPEX','closed',5,'{"setup":true,"closedAt":"2026-12-09T01:00:00Z"}')));
select pg_temp.chk('ผู้คุมงบ','สร้างงบใหม่เป็นสถานะปิดงบไม่ได้','no',pg_temp.try_save('budget','cl_new',0,pg_temp.bud('CAPEX','closed',5,'{"setup":true}')));
select pg_temp.chk('ผู้คุมงบ','ปิดงบพร้อมแก้วงเงินไม่ได้','no',pg_temp.try_save('budget','cl1',1,pg_temp.bud('CAPEX','closed',5,'{"revisions":[{"no":0,"total":120000}],"items":[{"id":"i1","code":"C-01","amount":120000,"vat":0}],"closedAt":"2026-12-09T01:00:00Z"}')));
select pg_temp.chk('ผู้คุมงบ','กดปิดงบที่เปิดใช้แล้ว (สถานะ → ปิดงบ)','ok',pg_temp.try_save('budget','cl1',1,pg_temp.bud('CAPEX','closed',5,'{"revisions":[{"no":0,"total":100000}],"closedAt":"2026-12-09T01:00:00Z","closedBy":"00000000-0000-0000-0000-000000000002","closeNote":"จบโครงการ"}')));
select pg_temp.as_user(5);
select pg_temp.chk('Business','ขอเบิกใช้งบที่ปิดงบแล้ว','no',pg_temp.try_save('request','newr_cl1',0,pg_temp.req('cl1',5,'direct','pending','{}'::jsonb)));
select pg_temp.chk('Business','ขอเพิ่มงบที่ปิดงบแล้ว','no',pg_temp.try_save('change','newc_cl1',0,jsonb_build_object('budgetId','cl1','state','draft','createdBy','00000000-0000-0000-0000-000000000005','requesterId','00000000-0000-0000-0000-000000000005')));
select pg_temp.chk('Business','เปิดงบอีกครั้งเอง (ปิดงบ → เปิดใช้งบ)','no',pg_temp.try_save('budget','cl1',2,pg_temp.bud('CAPEX','active',5,'{"revisions":[{"no":0,"total":100000}]}')));
select pg_temp.chk('Business','แก้ชื่องบที่ปิดงบแล้ว','no',pg_temp.try_save('budget','cl1',2,pg_temp.bud('CAPEX','closed',5,'{"revisions":[{"no":0,"total":100000}],"closedAt":"2026-12-09T01:00:00Z","closedBy":"00000000-0000-0000-0000-000000000002","name":"ชื่อใหม่"}')));
select pg_temp.as_user(2);
select pg_temp.chk('ผู้คุมงบ','ปรับวงเงินงบที่ปิดงบแล้ว','no',pg_temp.try_save('budget','cl1',2,pg_temp.bud('CAPEX','closed',5,'{"revisions":[{"no":0,"total":120000}],"items":[{"id":"i1","code":"C-01","amount":120000,"vat":0}],"closedAt":"2026-12-09T01:00:00Z"}')));
select pg_temp.chk('ผู้คุมงบ','บันทึก Asset ตอนปิดงบ / แก้ Asset ของงบที่ปิดแล้ว','ok',pg_temp.try_save('budget','cl1',2,pg_temp.bud('CAPEX','closed',5,'{"revisions":[{"no":0,"total":100000}],"closedAt":"2026-12-09T01:00:00Z","closedBy":"00000000-0000-0000-0000-000000000002","closeAssets":[{"code":"FA-1","name":"เครื่องจักร","amount":60000},{"code":"FA-2","name":"ติดตั้ง","amount":15000.5}]}')));
select pg_temp.chk('ผู้คุมงบ','Asset รหัสซ้ำ','no',pg_temp.try_save('budget','cl1',3,pg_temp.bud('CAPEX','closed',5,'{"revisions":[{"no":0,"total":100000}],"closedAt":"2026-12-09T01:00:00Z","closedBy":"00000000-0000-0000-0000-000000000002","closeAssets":[{"code":"FA-1","name":"A","amount":1},{"code":"FA-1","name":"B","amount":2}]}')));
select pg_temp.chk('ผู้คุมงบ','Asset ไม่มีชื่อ','no',pg_temp.try_save('budget','cl1',3,pg_temp.bud('CAPEX','closed',5,'{"revisions":[{"no":0,"total":100000}],"closedAt":"2026-12-09T01:00:00Z","closedBy":"00000000-0000-0000-0000-000000000002","closeAssets":[{"code":"FA-1","name":"","amount":1}]}')));
select pg_temp.chk('ผู้คุมงบ','Asset จำนวนเงิน 0','no',pg_temp.try_save('budget','cl1',3,pg_temp.bud('CAPEX','closed',5,'{"revisions":[{"no":0,"total":100000}],"closedAt":"2026-12-09T01:00:00Z","closedBy":"00000000-0000-0000-0000-000000000002","closeAssets":[{"code":"FA-1","name":"A","amount":0}]}')));
select pg_temp.chk('ผู้คุมงบ','Asset จำนวนเงินไม่ใช่ตัวเลข','no',pg_temp.try_save('budget','cl1',3,pg_temp.bud('CAPEX','closed',5,'{"revisions":[{"no":0,"total":100000}],"closedAt":"2026-12-09T01:00:00Z","closedBy":"00000000-0000-0000-0000-000000000002","closeAssets":[{"code":"FA-1","name":"A","amount":"abc"}]}')));
select pg_temp.chk('ผู้คุมงบ','Asset ไม่ใช่อาร์เรย์','no',pg_temp.try_save('budget','cl1',3,pg_temp.bud('CAPEX','closed',5,'{"revisions":[{"no":0,"total":100000}],"closedAt":"2026-12-09T01:00:00Z","closedBy":"00000000-0000-0000-0000-000000000002","closeAssets":"x"}')));
select pg_temp.as_user(5);
select pg_temp.chk('Business','แก้ Asset ของงบที่ปิดแล้ว','no',pg_temp.try_save('budget','cl1',3,pg_temp.bud('CAPEX','closed',5,'{"revisions":[{"no":0,"total":100000}],"closedAt":"2026-12-09T01:00:00Z","closedBy":"00000000-0000-0000-0000-000000000002","closeAssets":[{"code":"FA-9","name":"แอบแก้","amount":5}]}')));
select pg_temp.as_user(2);
select pg_temp.chk('ผู้คุมงบ','เปิดงบอีกครั้ง (ปิดงบ → เปิดใช้งบ)','ok',pg_temp.try_save('budget','cl1',3,pg_temp.bud('CAPEX','active',5,'{"revisions":[{"no":0,"total":100000}]}')));
select pg_temp.as_user(5);
select pg_temp.chk('Business','ขอเบิกใช้งบหลังเปิดงบอีกครั้ง','ok',pg_temp.try_save('request','newr_cl2',0,pg_temp.req('cl1',5,'direct','pending','{}'::jsonb)));
reset role;

-- ---------------------------------------------------------------- v36: หน้าสรุปการใช้งบ (v2_summary_load) — Business เห็นทุกงบของหน่วยงานตัวเอง (ดูอย่างเดียว)
reset role;
-- ชุดก่อนหน้า Admin แก้ผู้ใช้ 05 (ล้างหน่วยงาน) — ตั้งหน่วยงานกลับ
update public.v2_profiles set departments = array['ฝ่ายวิศวกรรม'] where id = '00000000-0000-0000-0000-000000000005';
update public.v2_profiles set departments = array['ฝ่ายขาย'] where id = '00000000-0000-0000-0000-000000000006';
insert into public.v2_docs (kind, id, company, owner_id, requester_id, budget_id, department, data, version, deleted) values
  ('budget', 'sm7', 'PBI', '00000000-0000-0000-0000-000000000006', '', '', 'ฝ่ายวิศวกรรม', pg_temp.bud('CAPEX', 'active', 6, '{"revisions":[{"no":0,"total":100000}]}'), 1, false),
  ('request', 'smr7', 'PBI', '00000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-000000000006', 'sm7', 'ฝ่ายวิศวกรรม',
   pg_temp.req('sm7', 6, 'direct', 'pending', '{"no":"REQ-SM7","purpose":"ซื้อของทดสอบ","payee":"ผู้รับเงินลับ"}'), 1, false);
set role authenticated;
create or replace function pg_temp.sm(kind_ text, id_ text) returns jsonb language sql as $$
  select (select d -> 'data' from jsonb_array_elements(public.v2_summary_load() -> 'docs') d where d ->> 'kind' = kind_ and d ->> 'id' = id_)
$$;
grant execute on function pg_temp.sm(text, text) to public;
select pg_temp.as_user(5);
select pg_temp.ok(pg_temp.sm('budget', 'sm7') is not null, 'Biz1: หน้าสรุปเห็นงบของคนอื่นในหน่วยงานเดียวกัน');
select pg_temp.ok(pg_temp.sm('budget', 'rb6') is null, 'Biz1: หน้าสรุปไม่เห็นงบของหน่วยงานอื่น');
select pg_temp.ok(pg_temp.sm('budget', 'rbp') is null, 'Biz1: หน้าสรุปไม่รวมงบที่ยังไม่เปิดใช้');
select pg_temp.ok(pg_temp.sm('request', 'smr7') ->> 'no' = 'REQ-SM7' and (pg_temp.sm('request', 'smr7') ->> '_redacted')::boolean
  and pg_temp.sm('request', 'smr7') -> 'payee' is null and pg_temp.sm('request', 'smr7') -> 'attachments' is null and (pg_temp.sm('request', 'smr7') ->> 'amount')::numeric = 10000,
  'Biz1: ใบเบิกของคนอื่นได้แค่เลขที่ / วัตถุประสงค์ / ยอด (ไม่มีผู้รับเงิน / ไฟล์แนบ)');
select pg_temp.ok((select count(*) from jsonb_array_elements(public.v2_load(null) -> 'docs') d where d ->> 'id' in ('sm7', 'smr7') and not coalesce((d -> 'data' ->> '_redacted')::boolean, false)) = 2, 'Biz1: v38 หน้าอื่น (v2_load) เห็นงบ / ใบเบิกของคนอื่นในหน่วยงานเดียวกันแบบเต็ม (อ่านอย่างเดียว)');
select pg_temp.chk('Business', 'แก้งบของคนอื่นในหน่วยงานเดียวกัน', 'no', pg_temp.try_save('budget', 'sm7', 1, pg_temp.bud('CAPEX', 'active', 6, '{"name":"แก้","revisions":[{"no":0,"total":100000}]}')));
select pg_temp.as_user(6);
select pg_temp.ok(pg_temp.sm('budget', 'rb6') is not null and pg_temp.sm('budget', 'sm7') is not null and pg_temp.sm('budget', 'rb') is null, 'Biz2: เห็นงบหน่วยงานตัวเอง + งบของตัวเอง ไม่เห็นงบหน่วยงานอื่น');
select pg_temp.ok(pg_temp.sm('request', 'smr7') -> 'attachments' is not null, 'Biz2: ใบเบิกของตัวเองได้ใบเต็ม');
select pg_temp.as_user(4);
select pg_temp.ok(pg_temp.sm('budget', 'sm7') is not null and pg_temp.sm('request', 'smr7') -> 'no' is null and (pg_temp.sm('request', 'smr7') ->> '_redacted')::boolean,
  'จัดซื้อ (ผู้ดูแบบสรุป): เห็นงบในบริษัท · ใบเบิกเป็นตัวเลขอย่างเดียว');
select pg_temp.as_user(2);
select pg_temp.ok(pg_temp.sm('budget', 'rb6') is not null and pg_temp.sm('budget', 'sm7') is not null and pg_temp.sm('budget', 'rbp') is null, 'ผู้คุมงบ: เห็นงบที่เปิดใช้ทุกหน่วยงานในบริษัท');
reset role;
\echo ALL V2D TESTS PASSED
