-- schema_v2_all.sql = schema_v2.sql + schema_v2b.sql รวมเป็นไฟล์เดียว (สร้างด้วย build_schema_all.sh — อย่าแก้ไฟล์นี้ตรงๆ)
-- วางทั้งไฟล์ใน Supabase → SQL Editor → New query → Run · รันซ้ำได้ ไม่ลบข้อมูล

-- ระบบขอเบิกใช้งบประมาณ (ต้นแบบรอบใหม่) — 1 ผู้ใช้หลายบทบาท (v2_profiles.roles) · เฟส 1: ล็อกอินและบัญชีผู้ใช้ · เฟส 2: ข้อมูลหลัก
-- ตารางทั้งหมดขึ้นต้นด้วย v2_ ไม่แตะตารางของระบบรอบแรก (profiles / app_*)
-- รันซ้ำได้ ไม่ลบข้อมูล · วางทั้งไฟล์ใน Supabase → SQL Editor → Run
--
-- หลักความปลอดภัย
--   * ตารางเปิด RLS และ "ไม่มี policy" = เบราว์เซอร์อ่าน/เขียนตารางตรงๆ ไม่ได้เลย ทุกอย่างผ่านฟังก์ชัน v2_* ที่ตรวจสิทธิ์ที่ฝั่งฐานข้อมูล
--   * การสร้างบัญชี / ลิงก์ตั้งรหัสผ่าน / ปิดบัญชี ทำผ่าน Edge Function (supabase/functions/v2-admin-users) ซึ่งถือ service_role ฝั่งเซิร์ฟเวอร์เท่านั้น

-- ---------------------------------------------------------------- ตาราง

create table if not exists public.v2_roles (
  key          text primary key,
  name         text not null,
  description  text not null default '',
  permissions  text[] not null default '{}',
  is_system    boolean not null default false,
  created_at   timestamptz not null default now()
);

create table if not exists public.v2_profiles (
  id                   uuid primary key references auth.users (id) on delete cascade,
  email                text not null,
  name                 text not null default '',
  title                text not null default '',
  department           text not null default '',
  company              text not null default '',
  companies            text[] not null default '{}',   -- บริษัทที่ดูงบ/งานได้ (ผู้คุมงบ / จัดซื้อ) · Admin เห็นทุกบริษัทเสมอ
  role                 text not null references public.v2_roles (key) on update cascade,
  active               boolean not null default true,
  created_at           timestamptz not null default now(),
  created_by           uuid,
  last_login_at        timestamptz,
  reset_requested_at   timestamptz,                    -- ผู้ใช้กด "ลืมรหัสผ่าน"
  reset_at             timestamptz                     -- Admin รีเซ็ตรหัสผ่านล่าสุด
);
create unique index if not exists v2_profiles_email_key on public.v2_profiles (lower(email));

-- เพิ่มทีหลัง (รอบ "เปิดใช้ครั้งแรก"): เวลาที่ผู้ใช้ตั้งรหัสผ่านของตัวเอง · null = ยังไม่เคยตั้ง / ถูก Admin รีเซ็ตแล้ว รอตั้งใหม่
alter table public.v2_profiles add column if not exists password_set_at timestamptz;
update public.v2_profiles set password_set_at = last_login_at where password_set_at is null and last_login_at is not null;

-- หลายบทบาทต่อผู้ใช้: roles = บทบาททั้งหมด (สิทธิ์ = รวมทุกบทบาท) · role = บทบาทหลัก (roles[1]) เก็บไว้ให้โค้ดเดิม/Edge Function เก่าใช้ต่อได้
alter table public.v2_profiles add column if not exists roles text[] not null default '{}';
-- ธุรการ (สิทธิ์ business.proxy): รายการ id ของ Business ที่ช่วยงานให้ — เห็น/ทำแทนได้เฉพาะงบของคนในรายการ (Admin ตั้งให้ · ธุรการแก้เองไม่ได้) · ว่าง = เห็นและทำแทนได้ทั้งบริษัทไปก่อน
alter table public.v2_profiles add column if not exists proxy_for text[] not null default '{}';
update public.v2_profiles set roles = array[role] where cardinality(roles) = 0 and role is not null;
-- หน่วยงานของผู้ใช้: Business มี 1 หน่วยงาน (งบขึ้นเป็นหน่วยงานของเจ้าของงบ) · ธุรการที่ Admin ตั้งให้มีได้หลายหน่วยงาน · department = หน่วยงานแรก (เก็บไว้ให้โค้ด/Edge Function เก่าใช้ต่อได้)
alter table public.v2_profiles add column if not exists departments text[] not null default '{}';
-- กระดิ่งแจ้งเตือน (v39): เวลาที่ผู้ใช้กด "อ่านแล้ว" ล่าสุด — เหตุการณ์ของงบ / ใบเบิกตัวเองที่เกิดหลังเวลานี้ = ยังไม่อ่าน (บัญชีเดิมเริ่มนับจากตอนรันสคีมา ไม่มีของเก่าค้าง)
alter table public.v2_profiles add column if not exists notice_seen_at timestamptz not null default now();
update public.v2_profiles set departments = array[department] where cardinality(departments) = 0 and btrim(department) <> '';

create or replace function public._v2_sync_roles() returns trigger
language plpgsql set search_path = public as $$
begin
  if cardinality(coalesce(new.roles, '{}')) = 0 then
    new.roles := case when new.role is null then '{}'::text[] else array[new.role] end;   -- ผู้เรียกแบบเก่าส่งแต่ role
  elsif tg_op = 'INSERT' or new.roles is distinct from old.roles then
    new.role := new.roles[1];
  elsif new.role is distinct from old.role then
    new.roles := array[new.role];                                                         -- แก้คอลัมน์ role ตรงๆ ใน SQL Editor = บทบาทเดียว
  end if;
  return new;
end $$;
create or replace function public._v2_sync_departments() returns trigger
language plpgsql set search_path = public as $$
begin
  if cardinality(coalesce(new.departments, '{}')) = 0 then
    new.departments := case when btrim(coalesce(new.department, '')) = '' then '{}'::text[] else array[btrim(new.department)] end;   -- ผู้เรียกแบบเก่าส่งแต่ department
  elsif tg_op = 'INSERT' or new.departments is distinct from old.departments then
    new.department := new.departments[1];
  elsif new.department is distinct from old.department then
    new.departments := case when btrim(coalesce(new.department, '')) = '' then '{}'::text[] else array[btrim(new.department)] end;
  end if;
  return new;
end $$;
drop trigger if exists v2_profiles_sync_departments on public.v2_profiles;
create trigger v2_profiles_sync_departments before insert or update on public.v2_profiles
  for each row execute function public._v2_sync_departments();

drop trigger if exists v2_profiles_sync_roles on public.v2_profiles;
create trigger v2_profiles_sync_roles before insert or update on public.v2_profiles
  for each row execute function public._v2_sync_roles();

alter table public.v2_roles    enable row level security;
alter table public.v2_profiles enable row level security;
revoke all on public.v2_roles, public.v2_profiles from anon, authenticated;

-- ---------------------------------------------------------------- ตัวช่วยภายใน (เบราว์เซอร์เรียกไม่ได้)

/** สิทธิ์ทั้งหมดของระบบ — ต้องตรงกับ PERMISSIONS ใน js/app.js */
create or replace function public._v2_perm_catalog() returns text[]
language sql immutable set search_path = public as $$
  select array['budget.view_all', 'budget.create', 'request.create', 'budget.verify', 'budget.adjust', 'budget.manage',
               'request.decide', 'cut.record', 'po.record', 'master.manage', 'data.export', 'log.view', 'user.manage',
               'business.proxy', 'gl.manage', 'budget.view_detail', 'scope.all_companies', 'report.view', 'history.view']
$$;

-- บทบาทตั้งต้น (ไม่เขียนทับถ้า Admin แก้สิทธิ์ไว้แล้ว)
insert into public.v2_roles (key, name, description, permissions, is_system) values
  ('business',   'Business (ผู้ขอใช้งบ)',     '', array['budget.create', 'request.create', 'report.view', 'history.view'], true),
  ('controller', 'ผู้คุมงบ',                   '', array['budget.view_all', 'budget.manage', 'budget.verify', 'budget.adjust', 'request.decide', 'cut.record', 'data.export', 'report.view', 'history.view'], true),
  ('accountant', 'บัญชี',                       '', array['budget.view_all', 'gl.manage', 'data.export', 'report.view', 'history.view'], true),
  ('assistant',  'Admin ผู้ช่วย Business (ธุรการ)', '', array['request.create', 'business.proxy', 'report.view', 'history.view'], true),
  ('purchasing', 'จัดซื้อ',                    '', array['budget.view_all', 'po.record', 'report.view', 'history.view'], true),
  ('admin',      'ผู้ดูแลระบบ (Admin)',        '', array['budget.view_all', 'master.manage', 'log.view', 'user.manage', 'data.export', 'scope.all_companies', 'report.view'], true)
on conflict (key) do nothing;
-- ธุรการสร้างงบไม่ได้ (เห็น/ทำได้เฉพาะงบที่เปิดใช้งานแล้ว) — เอาสิทธิ์สร้างงบออกจากบทบาทธุรการเฉพาะที่ยังเป็นค่าตั้งต้นเดิม (ไม่ทับที่ Admin ปรับเอง)
update public.v2_roles set permissions = array['request.create', 'business.proxy']
 where key = 'assistant' and permissions = array['budget.create', 'request.create', 'business.proxy'];
-- เปลี่ยนชื่อบทบาทผู้คุมงบ (ตัดวงเล็บ) — เฉพาะที่ยังเป็นชื่อตั้งต้นเดิม ไม่ทับชื่อที่ Admin ตั้งเอง
update public.v2_roles set name = 'ผู้คุมงบ' where key = 'controller' and name = 'ผู้คุมงบ (บัญชีการเงิน)';

/** ผู้ใช้ที่ล็อกอินอยู่ (ต้อง active) */
create or replace function public._v2_user() returns public.v2_profiles
language sql stable security definer set search_path = public as $$
  select p.* from public.v2_profiles p where p.id = auth.uid() and p.active
$$;

create or replace function public._v2_perms(p_role text) returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce((select r.permissions from public.v2_roles r where r.key = p_role), '{}'::text[])
$$;

/** สิทธิ์รวมของหลายบทบาท (ไม่ซ้ำ) */
create or replace function public._v2_perms(p_roles text[]) returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce((select array_agg(distinct k) from public.v2_roles r, unnest(r.permissions) k where r.key = any (coalesce(p_roles, '{}'))), '{}'::text[])
$$;

/** ต้องเป็นผู้ใช้ที่ active และบทบาทมีสิทธิ์ p_perm */
create or replace function public._v2_need(p_perm text) returns public.v2_profiles
language plpgsql stable security definer set search_path = public as $$
declare u public.v2_profiles;
begin
  u := public._v2_user();
  if u.id is null then
    raise exception 'ไม่มีสิทธิ์ใช้งาน (ไม่พบบัญชีในระบบ หรือบัญชีถูกปิดการใช้งาน)' using errcode = '42501';
  end if;
  if not (p_perm = any (public._v2_perms(u.roles))) then
    raise exception 'ไม่มีสิทธิ์ทำรายการนี้' using errcode = '42501';
  end if;
  return u;
end $$;

/** จำนวนผู้ใช้ active ที่จัดการผู้ใช้/สิทธิ์ได้ ไม่นับผู้ใช้ p_ignore */
create or replace function public._v2_managers(p_ignore uuid) returns integer
language sql stable security definer set search_path = public as $$
  select count(*)::integer from public.v2_profiles p
  where p.active and (p_ignore is null or p.id <> p_ignore) and 'user.manage' = any (public._v2_perms(p.roles))
$$;

create or replace function public._v2_user_json(p public.v2_profiles, p_full boolean) returns jsonb
language sql immutable set search_path = public as $$
  select jsonb_build_object(
    'id', p.id, 'name', p.name, 'title', p.title, 'department', p.departments[1], 'departments', to_jsonb(p.departments), 'company', p.company,
    'companies', to_jsonb(p.companies), 'role', p.roles[1], 'roles', to_jsonb(p.roles), 'active', p.active)
    || case when p_full then jsonb_build_object(
      'email', p.email, 'createdAt', p.created_at, 'lastLoginAt', p.last_login_at,
      'resetRequestedAt', p.reset_requested_at, 'resetAt', p.reset_at, 'passwordSetAt', p.password_set_at, 'proxyFor', to_jsonb(p.proxy_for)) else '{}'::jsonb end
$$;

-- ---------------------------------------------------------------- ฟังก์ชันที่เบราว์เซอร์เรียก

/** ข้อมูลของตัวเอง + สิทธิ์ (p_login = true ตอนเพิ่งเข้าสู่ระบบ → บันทึกเวลาเข้าใช้ และล้างคำขอรีเซ็ตรหัสผ่าน) */
create or replace function public.v2_me(p_login boolean default false) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare u public.v2_profiles;
begin
  u := public._v2_user();
  if u.id is null then return null; end if;
  if p_login then
    update public.v2_profiles set last_login_at = now(), reset_requested_at = null, password_set_at = coalesce(password_set_at, now()) where id = u.id returning * into u;
  end if;
  return public._v2_user_json(u, true) || jsonb_build_object('permissions', to_jsonb(public._v2_perms(u.roles)), 'noticeSeenAt', u.notice_seen_at);
end $$;

/** กดอ่านแจ้งเตือนแล้ว: เลื่อนเวลา "อ่านล่าสุด" ของตัวเอง (เลื่อนไปข้างหน้าอย่างเดียว · ไม่เกินเวลาปัจจุบัน + 1 วัน เผื่อนาฬิกาเครื่องคลาดเคลื่อน) — คืนค่าที่เก็บจริง */
create or replace function public.v2_mark_notices_seen(p_at timestamptz default null) returns timestamptz
language plpgsql volatile security definer set search_path = public as $$
declare u public.v2_profiles; v timestamptz;
begin
  u := public._v2_user();
  if u.id is null then raise exception 'ไม่มีสิทธิ์ใช้งาน' using errcode = '42501'; end if;
  update public.v2_profiles set notice_seen_at = greatest(notice_seen_at, least(coalesce(p_at, now()), now() + interval '1 day')) where id = u.id returning notice_seen_at into v;
  return v;
end $$;

/** รายชื่อผู้ใช้ที่เปิดใช้งาน (ไม่มีอีเมล) — ไว้เลือก/แท็กงานถึงคน ใช้ได้ทุกคนที่ล็อกอิน */
create or replace function public.v2_directory() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me_id uuid;
begin
  me_id := (select id from public._v2_user());
  if me_id is null then
    raise exception 'ไม่มีสิทธิ์ใช้งาน' using errcode = '42501';
  end if;
  -- แถวของตัวเองมี proxyFor (ธุรการช่วยงานให้ใคร) · แถวคนอื่นไม่มี
  return coalesce((select jsonb_agg(public._v2_user_json(p, false) || case when p.id = me_id then jsonb_build_object('proxyFor', to_jsonb(p.proxy_for)) else '{}'::jsonb end order by p.name)
    from public.v2_profiles p where p.active), '[]'::jsonb);
end $$;

/** รายชื่อผู้ใช้ทั้งหมดสำหรับหน้า Admin */
create or replace function public.v2_list_users() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._v2_need('user.manage');
  return coalesce((select jsonb_agg(public._v2_user_json(p, true) order by p.created_at, p.name) from public.v2_profiles p), '[]'::jsonb);
end $$;

-- เวอร์ชันเก่าที่มีพารามิเตอร์น้อยกว่า ใช้ฟังก์ชันเดียวด้านล่างแทน (ค่าเริ่มต้นของ p_proxy_for / p_departments) — ลบทิ้งกันเรียกซ้ำซ้อน
drop function if exists public.v2_update_user(uuid, text, text, text, text, text[], text[], text[]);
drop function if exists public.v2_update_user(uuid, text, text, text, text, text[], text[]);

/** แก้ข้อมูลบัญชี (ไม่รวมเปิด/ปิดใช้งานและอีเมล — ทำผ่าน Edge Function) · p_roles = บทบาททั้งหมดของผู้ใช้ (อย่างน้อย 1) · p_departments = หน่วยงานของผู้ใช้ (Business 1 หน่วยงาน · ธุรการได้หลายหน่วยงาน) */
create or replace function public.v2_update_user(p_id uuid, p_name text, p_title text, p_department text, p_company text, p_companies text[], p_roles text[], p_proxy_for text[] default null, p_departments text[] default null)
returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare target public.v2_profiles; new_roles text[]; new_proxy text[]; new_depts text[];
begin
  perform public._v2_need('user.manage');
  select * into target from public.v2_profiles where id = p_id;
  if target.id is null then raise exception 'ไม่พบบัญชี'; end if;
  if btrim(coalesce(p_name, '')) = '' then raise exception 'กรุณาระบุชื่อ'; end if;
  new_roles := array(select distinct k from unnest(coalesce(p_roles, '{}')) k);
  if cardinality(new_roles) = 0 then raise exception 'กรุณาเลือกบทบาทอย่างน้อย 1 บทบาท'; end if;
  if exists (select 1 from unnest(new_roles) k where not exists (select 1 from public.v2_roles r where r.key = k)) then
    raise exception 'ไม่พบบทบาท';
  end if;
  -- คงลำดับตามที่ส่งมา (บทบาทแรก = บทบาทหลัก)
  new_roles := array(select k from unnest(coalesce(p_roles, '{}')) with ordinality t(k, i) group by k order by min(i));
  if target.active and 'user.manage' = any (public._v2_perms(target.roles)) and not ('user.manage' = any (public._v2_perms(new_roles)))
     and public._v2_managers(target.id) = 0 then
    raise exception 'ต้องมีผู้ดูแลระบบที่เปิดใช้งานอย่างน้อย 1 คน' using errcode = '42501';
  end if;
  -- ธุรการช่วยงานให้ใคร: เก็บเฉพาะ id ที่มีบัญชีอยู่จริง (ไม่รวมตัวเอง) ไม่ซ้ำ
  -- p_proxy_for ไม่ส่งมา (null) = คงรายชื่อเดิม
  new_proxy := array(select distinct x from unnest(coalesce(p_proxy_for, target.proxy_for)) x where exists (select 1 from public.v2_profiles q where q.id::text = x and q.id <> p_id));
  -- หน่วยงาน: ไม่ซ้ำ คงลำดับ (หน่วยงานแรก = หน่วยงานหลัก) · ไม่ส่งมา (null) = ใช้ p_department เดิมแบบหน่วยงานเดียว
  new_depts := array(select btrim(k) from unnest(coalesce(p_departments, case when btrim(coalesce(p_department, '')) = '' then '{}'::text[] else array[p_department] end)) with ordinality t(k, i)
                     where btrim(k) <> '' group by btrim(k) order by min(i));
  update public.v2_profiles set
    name = btrim(p_name), title = btrim(coalesce(p_title, '')), departments = new_depts, department = coalesce(new_depts[1], ''),
    company = btrim(coalesce(p_company, '')), companies = coalesce(p_companies, '{}'), roles = new_roles, proxy_for = new_proxy
  where id = p_id returning * into target;
  return public._v2_user_json(target, true);
end $$;

/** เวอร์ชันเดิม (บทบาทเดียว) — เก็บไว้ให้เว็บรุ่นเก่าที่ยังเปิดค้างอยู่ */
create or replace function public.v2_update_user(p_id uuid, p_name text, p_title text, p_department text, p_company text, p_companies text[], p_role text)
returns jsonb
language sql volatile security definer set search_path = public as $$
  select public.v2_update_user(p_id, p_name, p_title, p_department, p_company, p_companies, array[p_role])
$$;

/** ผู้ใช้กด "ลืมรหัสผ่าน" (ยังไม่ล็อกอิน) — ทำเครื่องหมายให้ Admin เห็น ตอบเหมือนกันไม่ว่ามีอีเมลนี้หรือไม่ */
create or replace function public.v2_request_reset(p_email text) returns boolean
language plpgsql volatile security definer set search_path = public as $$
begin
  update public.v2_profiles set reset_requested_at = now() where lower(email) = lower(btrim(coalesce(p_email, ''))) and active;
  return true;
end $$;

/**
 * "เปิดใช้ครั้งแรก": ผู้ใช้กรอกอีเมลตัวเองที่หน้าล็อกอิน (ยังไม่ล็อกอิน) → ระบบตอบว่า Admin เพิ่มอีเมลนี้แล้วหรือยัง และตั้งรหัสผ่านแล้วหรือยัง
 *   not_found = ไม่มีอีเมลนี้ · inactive = ถูกปิดการใช้งาน · ready = เพิ่มแล้ว ยังไม่เคยตั้งรหัสผ่าน (ตั้งได้) · has_password = ตั้งแล้ว
 * (การตั้งรหัสผ่านจริงทำใน Edge Function ที่ตรวจสถานะนี้ซ้ำอีกครั้ง)
 */
create or replace function public.v2_activation_status(p_email text) returns text
language plpgsql stable security definer set search_path = public as $$
declare p public.v2_profiles;
begin
  select * into p from public.v2_profiles where lower(email) = lower(btrim(coalesce(p_email, '')));
  if p.id is null then return 'not_found'; end if;
  if not p.active then return 'inactive'; end if;
  if p.password_set_at is null then return 'ready'; end if;
  return 'has_password';
end $$;

create or replace function public.v2_list_roles() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if (select id from public._v2_user()) is null then
    raise exception 'ไม่มีสิทธิ์ใช้งาน' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'catalog', to_jsonb(public._v2_perm_catalog()),
    'roles', coalesce((select jsonb_agg(jsonb_build_object('key', r.key, 'name', r.name, 'description', r.description,
        'permissions', to_jsonb(r.permissions), 'isSystem', r.is_system) order by r.is_system desc, r.created_at, r.key) from public.v2_roles r), '[]'::jsonb));
end $$;

create or replace function public.v2_save_role(p_key text, p_name text, p_description text, p_permissions text[]) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare perms text[]; r public.v2_roles;
begin
  perform public._v2_need('user.manage');
  if p_key !~ '^[a-z][a-z0-9_]{1,30}$' then raise exception 'รหัสบทบาทต้องเป็นตัวอักษรอังกฤษพิมพ์เล็ก/ตัวเลข/_ ยาว 2-31 ตัว'; end if;
  if btrim(coalesce(p_name, '')) = '' then raise exception 'กรุณาระบุชื่อบทบาท'; end if;
  perms := array(select k from unnest(public._v2_perm_catalog()) k where k = any (coalesce(p_permissions, '{}')));
  if p_key = 'admin' and not ('user.manage' = any (perms)) then
    raise exception 'บทบาท Admin ต้องมีสิทธิ์จัดการผู้ใช้เสมอ';
  end if;
  if exists (select 1 from public.v2_roles where key = p_key) and not ('user.manage' = any (perms))
     and 'user.manage' = any (public._v2_perms(p_key))
     and not exists (select 1 from public.v2_profiles p where p.active and 'user.manage' = any (public._v2_perms(array_remove(p.roles, p_key)))) then
    raise exception 'ต้องมีผู้ดูแลระบบที่เปิดใช้งานอย่างน้อย 1 คน' using errcode = '42501';
  end if;
  insert into public.v2_roles (key, name, description, permissions) values (p_key, btrim(p_name), coalesce(p_description, ''), perms)
  on conflict (key) do update set name = excluded.name, description = excluded.description, permissions = excluded.permissions
  returning * into r;
  return jsonb_build_object('key', r.key, 'name', r.name, 'description', r.description, 'permissions', to_jsonb(r.permissions), 'isSystem', r.is_system);
end $$;

create or replace function public.v2_delete_role(p_key text) returns void
language plpgsql volatile security definer set search_path = public as $$
declare r public.v2_roles;
begin
  perform public._v2_need('user.manage');
  select * into r from public.v2_roles where key = p_key;
  if r.key is null then raise exception 'ไม่พบบทบาท'; end if;
  if r.is_system then raise exception 'ลบบทบาทตั้งต้นไม่ได้'; end if;
  if exists (select 1 from public.v2_profiles where p_key = any (roles)) then raise exception 'ยังมีผู้ใช้ใช้บทบาทนี้อยู่ ย้ายผู้ใช้ไปบทบาทอื่นก่อน'; end if;
  delete from public.v2_roles where key = p_key;
end $$;

-- ---------------------------------------------------------------- เฟส 2: ข้อมูลหลัก (บริษัท หน่วยงาน กลุ่ม Supplier ฯลฯ) เก็บกลางบนเซิร์ฟเวอร์

/**
 * ข้อมูลหลัก 1 แถวต่อ 1 รายการ (key) — items เป็นอาร์เรย์ JSON ตามโครงเดียวกับที่หน้าเว็บใช้
 *   companies [{code,name,logo?}] · departments [{code,name}] (รหัส + ชื่อเต็ม · ไม่ผูกกับบริษัท) · listGroups [{name}]
 *   suppliers [{name}] · priorityGroups [{name}] · investGroups [{name}]
 * ยังไม่มีแถวของ key ไหน = หน้าเว็บใช้ค่าตั้งต้นของระบบ · ผู้จัดการข้อมูลหลักคนแรกที่เข้าระบบจะบันทึกค่าปัจจุบันขึ้นมาเป็นต้นฉบับ
 */
create table if not exists public.v2_master (
  key         text primary key,
  items       jsonb not null default '[]'::jsonb,
  updated_at  timestamptz not null default now(),
  updated_by  uuid
);
-- ประวัติทุกครั้งที่บันทึก (ไว้ตรวจย้อนหลัง / กู้ค่าเดิม — เบราว์เซอร์อ่านไม่ได้)
create table if not exists public.v2_master_history (
  id        bigserial primary key,
  key       text not null,
  items     jsonb not null,
  saved_at  timestamptz not null default now(),
  saved_by  uuid
);
alter table public.v2_master         enable row level security;
alter table public.v2_master_history enable row level security;
revoke all on public.v2_master, public.v2_master_history from anon, authenticated;
revoke all on sequence public.v2_master_history_id_seq from anon, authenticated;

-- หน่วยงานรุ่นเก่า { name (= รหัส), company } → { code, name (ชื่อเต็ม ว่างไว้ให้ Admin กรอก) } — ไม่ผูกกับบริษัทแล้ว (รันซ้ำได้ แปลงเฉพาะรายการที่ยังเป็นรุ่นเก่า)
update public.v2_master m set items = coalesce((
  select jsonb_agg(case when e ? 'code' then e - 'company' else jsonb_build_object('code', coalesce(e ->> 'name', ''), 'name', '') end order by ord)
  from jsonb_array_elements(m.items) with ordinality as t(e, ord)
  where coalesce(e ->> 'code', e ->> 'name', '') <> ''), '[]'::jsonb)
where m.key = 'departments' and exists (select 1 from jsonb_array_elements(m.items) e where not (e ? 'code'));

create or replace function public._v2_master_keys() returns text[]
language sql immutable set search_path = public as $$
  select array['companies', 'departments', 'listGroups', 'suppliers', 'priorityGroups', 'investGroups']
$$;

/** ตรวจรูปแบบรายการ: อาร์เรย์ของ object · ไม่เกิน 2000 รายการ · ข้อความไม่เกิน 300 ตัวอักษร (โลโก้ data URL ไม่เกิน 400,000) · ขนาดรวมไม่เกิน 3 MB */
create or replace function public._v2_master_check(p_key text, p_items jsonb) returns void
language plpgsql immutable set search_path = public as $$
declare e jsonb; kv record;
begin
  if p_key is null or not (p_key = any (public._v2_master_keys())) then raise exception 'ไม่รู้จักรายการข้อมูลหลัก'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then raise exception 'รูปแบบข้อมูลไม่ถูกต้อง'; end if;
  if jsonb_array_length(p_items) > 2000 then raise exception 'มีรายการมากเกินไป (สูงสุด 2,000)'; end if;
  if length(p_items::text) > 3000000 then raise exception 'ข้อมูลใหญ่เกินไป'; end if;
  for e in select * from jsonb_array_elements(p_items) loop
    if jsonb_typeof(e) <> 'object' then raise exception 'รูปแบบข้อมูลไม่ถูกต้อง'; end if;
    for kv in select * from jsonb_each(e) loop
      if jsonb_typeof(kv.value) <> 'string' then raise exception 'ค่าของ "%" ต้องเป็นข้อความ', kv.key; end if;
      if length(kv.value #>> '{}') > (case when kv.key = 'logo' then 400000 else 300 end) then raise exception 'ค่าของ "%" ยาวเกินไป', kv.key; end if;
    end loop;
  end loop;
end $$;

/** ข้อมูลหลักทั้งหมดที่มีบนเซิร์ฟเวอร์ — ใช้ได้ทุกคนที่ล็อกอิน · { "<key>": { "items": [...], "updatedAt": "..." }, ... } */
create or replace function public.v2_master_get() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if (select id from public._v2_user()) is null then
    raise exception 'ไม่มีสิทธิ์ใช้งาน' using errcode = '42501';
  end if;
  return coalesce((select jsonb_object_agg(m.key, jsonb_build_object('items', m.items, 'updatedAt', m.updated_at)) from public.v2_master m), '{}'::jsonb);
end $$;

/**
 * ชื่อ / รหัสข้อมูลหลักนี้ถูกใช้อยู่ในเอกสาร (ที่ยังไม่ถูกลบ) หรือไม่ — ตรวจจากเอกสารทั้งหมดในฐานข้อมูล ไม่ขึ้นกับว่าผู้บันทึกมองเห็นเอกสารไหน
 * (ผู้ดูแบบสรุป เช่น Admin ไม่เห็นงบร่าง และได้ใบเบิกแบบสรุปที่ไม่มีชื่อ Supplier — หน้าเว็บจึงตรวจเองได้ไม่ครบ)
 * plpgsql: อ้าง v2_docs (สร้างใน schema_v2b.sql) ตอนเรียกใช้เท่านั้น
 */
create or replace function public._v2_master_in_use(p_key text, p_name text) returns boolean
language plpgsql stable set search_path = public as $$
begin
  if coalesce(p_name, '') = '' or to_regclass('public.v2_docs') is null then return false; end if;
  return case p_key
    when 'companies' then exists (select 1 from public.v2_docs d where d.kind = 'budget' and not d.deleted and d.company = p_name)
    when 'departments' then exists (select 1 from public.v2_docs d where d.kind = 'budget' and not d.deleted and (d.department = p_name or d.data ->> 'department' = p_name))
      or exists (select 1 from public.v2_profiles pr where p_name = any (pr.departments))   -- ผู้ใช้ที่สังกัดหน่วยงานนี้อยู่
    when 'listGroups' then exists (select 1 from public.v2_docs d where d.kind = 'budget' and not d.deleted and d.data ->> 'listGroup' = p_name)
    when 'priorityGroups' then exists (select 1 from public.v2_docs d where d.kind = 'budget' and not d.deleted and d.data ->> 'priorityGroup' = p_name)
    when 'investGroups' then exists (select 1 from public.v2_docs d where d.kind = 'budget' and not d.deleted and d.data ->> 'investGroup' = p_name)
    when 'suppliers' then exists (select 1 from public.v2_docs d, jsonb_array_elements(case when jsonb_typeof(d.data -> 'lines') = 'array' then d.data -> 'lines' else '[]'::jsonb end) l
      where d.kind = 'request' and not d.deleted and l ->> 'supplier' = p_name)
    else false end;
end $$;

/**
 * บันทึกข้อมูลหลักทั้งรายการ (แทนที่ทั้งหมด) — ต้องมีสิทธิ์ master.manage
 * p_expected = updatedAt ที่หน้าเว็บโหลดมา: ถ้ามีคนอื่นบันทึกไปก่อนแล้ว (updated_at ไม่ตรง) จะปฏิเสธ ไม่ให้ทับของกัน · ส่ง null = ไม่ตรวจ (ใช้ตอนบันทึกค่าตั้งต้นครั้งแรก ซึ่งยังไม่มีแถว)
 * ชื่อ / รหัสเดิมที่หายไป (ลบหรือเปลี่ยนชื่อ) แต่ยังถูกใช้อยู่ในเอกสาร → ปฏิเสธ (_v2_master_in_use)
 */
create or replace function public.v2_master_save(p_key text, p_items jsonb, p_expected timestamptz default null) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare u public.v2_profiles; cur public.v2_master; r public.v2_master; col text; gone text;
begin
  u := public._v2_need('master.manage');
  perform public._v2_master_check(p_key, p_items);
  select * into cur from public.v2_master where key = p_key for update;
  if cur.key is not null and p_expected is not null and cur.updated_at <> p_expected then
    raise exception 'มีผู้อื่นแก้ข้อมูลหลักนี้ไปก่อนแล้ว กรุณาโหลดหน้าใหม่แล้วแก้อีกครั้ง' using errcode = '40001';
  end if;
  if cur.key is null and p_expected is not null then
    -- หน้าเว็บคิดว่ามีแถวอยู่แล้วแต่ไม่มี (ถูกลบ) — ถือว่าไม่ตรงกัน
    raise exception 'มีผู้อื่นแก้ข้อมูลหลักนี้ไปก่อนแล้ว กรุณาโหลดหน้าใหม่แล้วแก้อีกครั้ง' using errcode = '40001';
  end if;
  if cur.key is not null then
    col := case when p_key in ('companies', 'departments') then 'code' else 'name' end;   -- บริษัท / หน่วยงาน: อ้างอิงด้วยรหัส (code)
    for gone in
      select distinct o ->> col from jsonb_array_elements(cur.items) o
      where coalesce(o ->> col, '') <> '' and not exists (select 1 from jsonb_array_elements(p_items) n where n ->> col = o ->> col)
    loop
      if public._v2_master_in_use(p_key, gone) then
        raise exception 'ลบหรือเปลี่ยนชื่อ "%" ไม่ได้ — ถูกใช้อยู่ในงบหรือเอกสารแล้ว (เพิ่มชื่อใหม่แทน และคงชื่อเดิมไว้)', gone using errcode = '23503';
      end if;
    end loop;
  end if;
  insert into public.v2_master (key, items, updated_at, updated_by) values (p_key, p_items, clock_timestamp(), u.id)
  on conflict (key) do update set items = excluded.items, updated_at = excluded.updated_at, updated_by = excluded.updated_by
  returning * into r;
  insert into public.v2_master_history (key, items, saved_by) values (p_key, p_items, u.id);
  return jsonb_build_object('items', r.items, 'updatedAt', r.updated_at);
end $$;

/**
 * เพิ่มชื่อ Supplier ใหม่เข้าข้อมูลหลัก (ตอนผู้ขอพิมพ์ชื่อใหม่ในฟอร์มขอเบิก) — ผู้ใช้ที่ขอเบิกได้ (request.create) หรือจัดการข้อมูลหลักได้
 * เพิ่มได้อย่างเดียว ไม่แก้/ลบรายการเดิม · ชื่อซ้ำ (ไม่สนตัวพิมพ์/ช่องว่างหัวท้าย) ไม่เพิ่มซ้ำ · คืนรายการ Supplier ล่าสุด
 */
create or replace function public.v2_master_add_supplier(p_name text) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare u public.v2_profiles; n text; r public.v2_master;
begin
  u := public._v2_user();
  if u.id is null then raise exception 'ไม่มีสิทธิ์ใช้งาน' using errcode = '42501'; end if;
  if not ('request.create' = any (public._v2_perms(u.roles)) or 'master.manage' = any (public._v2_perms(u.roles))) then
    raise exception 'ไม่มีสิทธิ์ทำรายการนี้' using errcode = '42501';
  end if;
  n := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  if n = '' then raise exception 'กรุณาระบุชื่อ Supplier'; end if;
  if length(n) > 200 then raise exception 'ชื่อ Supplier ยาวเกินไป'; end if;
  insert into public.v2_master (key, items, updated_by) values ('suppliers', '[]'::jsonb, u.id) on conflict (key) do nothing;
  update public.v2_master m set
    items = m.items || jsonb_build_array(jsonb_build_object('name', n)), updated_at = clock_timestamp(), updated_by = u.id
  where m.key = 'suppliers'
    and jsonb_array_length(m.items) < 2000
    and not exists (select 1 from jsonb_array_elements(m.items) e where lower(btrim(e ->> 'name')) = lower(n))
  returning * into r;
  if r.key is not null then
    insert into public.v2_master_history (key, items, saved_by) values ('suppliers', r.items, u.id);
  else
    select * into r from public.v2_master where key = 'suppliers';
  end if;
  return jsonb_build_object('items', r.items, 'updatedAt', r.updated_at);
end $$;

-- ---------------------------------------------------------------- สิทธิ์เรียกฟังก์ชัน

revoke all on function public._v2_user(), public._v2_perms(text), public._v2_perms(text[]), public._v2_need(text), public._v2_managers(uuid),
  public._v2_user_json(public.v2_profiles, boolean), public._v2_perm_catalog(), public._v2_master_keys(), public._v2_master_check(text, jsonb), public._v2_master_in_use(text, text) from public, anon, authenticated;

revoke all on function public.v2_mark_notices_seen(timestamptz) from public, anon, authenticated;
grant execute on function public.v2_mark_notices_seen(timestamptz) to authenticated;
revoke all on function public.v2_me(boolean), public.v2_directory(), public.v2_list_users(),
  public.v2_update_user(uuid, text, text, text, text, text[], text), public.v2_update_user(uuid, text, text, text, text, text[], text[], text[], text[]), public.v2_request_reset(text),
  public.v2_list_roles(), public.v2_save_role(text, text, text, text[]), public.v2_delete_role(text) from public, anon, authenticated;

grant execute on function public.v2_me(boolean), public.v2_directory(), public.v2_list_users(),
  public.v2_update_user(uuid, text, text, text, text, text[], text), public.v2_update_user(uuid, text, text, text, text, text[], text[], text[], text[]),
  public.v2_list_roles(), public.v2_save_role(text, text, text, text[]), public.v2_delete_role(text) to authenticated;
grant execute on function public.v2_request_reset(text) to anon, authenticated;
revoke all on function public.v2_activation_status(text) from public, anon, authenticated;
grant execute on function public.v2_activation_status(text) to anon, authenticated;

-- เฟส 2: ข้อมูลหลัก
revoke all on function public.v2_master_get(), public.v2_master_save(text, jsonb, timestamptz), public.v2_master_add_supplier(text) from public, anon, authenticated;
grant execute on function public.v2_master_get(), public.v2_master_save(text, jsonb, timestamptz), public.v2_master_add_supplier(text) to authenticated;

-- ระบบขอเบิกใช้งบประมาณ (ต้นแบบรอบใหม่) — เฟส 2a: งบ คำขอเบิก คำขอเพิ่มงบ และ Log บนฐานข้อมูล
-- (ข้อมูลหลักเก็บแยกใน schema_v2.sql: v2_master / v2_master_history)
-- ต้องรัน schema_v2.sql (เฟส 1) ก่อน · รันซ้ำได้ ไม่ลบข้อมูล · วางทั้งไฟล์ใน Supabase → SQL Editor → Run
--
-- โมเดล
--   * เก็บเป็น "เอกสาร" รายตัว (งบ 1 ใบ = 1 แถว ฯลฯ) เนื้อหาเป็น jsonb พร้อมเลขเวอร์ชัน — หลายคนบันทึกพร้อมกันแล้วไม่เขียนทับกัน (เวอร์ชันไม่ตรง = CONFLICT)
--   * เลขที่เอกสารออกโดยเซิร์ฟเวอร์ (ตัวนับ ไม่ซ้ำ ไม่มีช่องว่าง): เบราว์เซอร์ใส่ token @@NO:REQ-2026:xxxx@@ ในข้อมูล เซิร์ฟเวอร์แทนที่เป็นเลขจริงตอนบันทึก (Memo มีตัวบอกประเภท: @@NO:MEMO-CA-2026:xxxx@@ → MEMO-CA-2026-0001 · CA = CAPEX · OP = OPEX · ตัวนับแยกกัน · รับ C / O แบบเดิมด้วย)
--   * การมองเห็น (RLS แบบฟังก์ชัน) — ตารางเปิด RLS และไม่มี policy จึงเข้าได้ผ่านฟังก์ชัน v2_load / v2_save_docs เท่านั้น
--       - ผู้ใช้ที่ "เห็นงานของคนอื่น" (มีสิทธิ์ดูทั้งหมด/ตรวจ/อนุมัติ/ตัดงบ/PO) เห็นเฉพาะบริษัทใน companies ของบัญชี · Admin เห็นทุกบริษัท
--       - ผู้ใช้อื่น (Business) เห็นเฉพาะงบที่ตนเป็นเจ้าของ และคำขอที่ตนเป็นผู้ขอ
--   * การเขียน — ตรวจสิทธิ์ตามชนิดเอกสาร + ต้องเป็นเอกสารที่ผู้เขียนมองเห็น (ทั้งก่อนและหลังแก้) · คอลัมน์บริษัท/เจ้าของที่ใช้คุมการมองเห็นคำนวณที่เซิร์ฟเวอร์จากเนื้อหาและงบที่อ้างอิง
--   * ยังไม่ตรวจกฎขั้นตอน (เช่น ใครกดอนุมัติได้ ยอดไม่เกินวงเงิน) — เฟส 2c จะย้ายขั้นตอนสำคัญมาตรวจที่นี่

-- ---------------------------------------------------------------- ตาราง

create table if not exists public.v2_docs (
  kind          text not null check (kind in ('budget', 'request', 'change')),
  id            text not null,
  company       text not null default '',     -- บริษัทของงบ (request/change ใช้ของงบที่อ้างอิง)
  owner_id      text not null default '',     -- เจ้าของงบ (id ผู้ใช้)
  requester_id  text not null default '',     -- ผู้ขอของคำขอเบิก
  budget_id     text not null default '',
  data          jsonb not null,
  version       integer not null default 1,
  deleted       boolean not null default false,
  updated_at    timestamptz not null default clock_timestamp(),
  updated_by    uuid,
  primary key (kind, id)
);
-- หน่วยงานของงบ (request/change ใช้ของงบที่อ้างอิง) — ธุรการเห็น/ทำแทนตามหน่วยงาน
alter table public.v2_docs add column if not exists department text not null default '';
update public.v2_docs set department = coalesce(data ->> 'department', '') where kind = 'budget' and department = '';
update public.v2_docs d set department = b.department from public.v2_docs b
  where d.kind in ('request', 'change') and d.department = '' and b.kind = 'budget' and b.id = d.budget_id and b.department <> '';
create index if not exists v2_docs_updated_idx on public.v2_docs (updated_at);
create index if not exists v2_docs_budget_idx on public.v2_docs (budget_id);

create table if not exists public.v2_counters (
  key  text primary key,                       -- เช่น REQ-PCC-26 · MEMO-PCC-CA-26 (ชนิด-บริษัท-[ประเภท]-ปี 2 หลัก · v37) · แบบเดิม REQ-2026
  n    integer not null default 0
);

create table if not exists public.v2_log (
  id        bigserial primary key,
  at        timestamptz not null default clock_timestamp(),
  by_id     uuid not null,
  action    text not null default '',
  ref       text not null default '',
  detail    text not null default '',
  company   text not null default '',
  owner_id  text not null default ''
);
create index if not exists v2_log_at_idx on public.v2_log (at);

alter table public.v2_docs     enable row level security;
alter table public.v2_counters enable row level security;
alter table public.v2_log      enable row level security;
revoke all on public.v2_docs, public.v2_counters, public.v2_log from anon, authenticated;

-- ---------------------------------------------------------------- ตัวช่วยภายใน (เบราว์เซอร์เรียกไม่ได้)

-- ลบเวอร์ชันเก่าที่รับบทบาทเดียว (ตอนนี้รับรายการบทบาทของผู้ใช้)
drop function if exists public._v2_sees_all(text);
drop function if exists public._v2_can_write(text, text);

/** บทบาทที่ต้องเห็นงานของคนอื่นทั้งบริษัท — ต้องตรงกับ canViewAll() ใน js/app.js (ธุรการ business.proxy ไม่อยู่ในนี้ — เห็นเฉพาะงบของ Business ที่ถูกแท็กใน v2_profiles.proxy_for · ยังไม่แท็กใครเลย = ทั้งบริษัทไปก่อน) */
create or replace function public._v2_sees_all(p_roles text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select public._v2_perms(p_roles) && array['budget.view_all', 'budget.manage', 'budget.verify', 'request.decide', 'cut.record', 'po.record', 'gl.manage']
$$;

/** ขอบเขตบริษัท — ต้องตรงกับ companyScope() ใน js/app.js · v34: สิทธิ์ scope.all_companies = เห็นทุกบริษัท (เดิมผูกกับบทบาทชื่อ admin) · ไม่มี = ตามบริษัทที่มีสิทธิ์ของผู้ใช้ */
create or replace function public._v2_company_ok(u public.v2_profiles, p_company text) returns boolean
language sql stable security definer set search_path = public as $$
  select 'scope.all_companies' = any (public._v2_perms(u.roles)) or p_company = any (u.companies)
$$;

-- ลบเวอร์ชันเก่า (ไม่มีหน่วยงาน)
drop function if exists public._v2_doc_visible(public.v2_profiles, text, text, text, text);

/**
 * เอกสารที่ผู้ใช้เห็น (และแก้ได้):
 *   1) ผู้ที่เห็นงานของคนอื่น (ผู้คุมงบ/บัญชี/จัดซื้อ ฯลฯ): ทุกเอกสารของบริษัทในขอบเขต (Admin ทุกบริษัท)
 *   2) ธุรการ (business.proxy): เอกสารของ "หน่วยงาน" ที่ Admin กำหนดให้ — ไม่ว่าบริษัทของงบจะเป็นบริษัทไหน (หน่วยงานเดียวกันใช้งบข้ามบริษัทได้)
 *      (กฎ "เฉพาะงบที่เปิดใช้งานแล้ว" ตรวจตอนบันทึก)
 *   3) เจ้าของงบ / ผู้ขอของคำขอเบิก เห็นของตัวเองเสมอ
 */
create or replace function public._v2_doc_visible(u public.v2_profiles, p_kind text, p_company text, p_owner text, p_requester text, p_department text) returns boolean
language sql stable security definer set search_path = public as $$
  select (public._v2_sees_all(u.roles) and public._v2_company_ok(u, p_company))
      or ('business.proxy' = any (public._v2_perms(u.roles)) and p_department <> '' and p_department = any (u.departments))
      or (case when p_kind = 'request' then p_requester else p_owner end) = u.id::text
      or p_owner = u.id::text   -- เจ้าของงบปัจจุบัน (รวมหลังผู้คุมงบโอนงบ) เห็นใบเบิก / คำขอเพิ่มงบของงบตัวเอง
$$;

/**
 * เอกสารที่ผู้ใช้ "อ่านได้" (ใช้ใน v2_load) = ขอบเขตการมองเห็น + สถานะของงบ
 *   เจ้าของ / ผู้ขอ                      → เห็นของตัวเองทุกสถานะ
 *   ผู้คุมงบ และบทบาทอื่นที่ดูทั้งหมด (จัดซื้อ / Admin / บัญชี ฯลฯ) → เห็นเฉพาะงบที่ส่งตรวจแล้วในบริษัทที่มีสิทธิ์ (ร่างที่ยังไม่ส่ง = เจ้าของงบเห็นคนเดียว) (ไม่เห็นงบร่าง และงบที่ยกเลิกทั้งที่ไม่เคยส่ง)
 *   ธุรการ (business.proxy)               → เห็นเฉพาะงบที่เปิดใช้งานแล้วของหน่วยงานที่ดูแล
 *   Business (request.create / budget.create) → เห็นงบ / ใบเบิก / คำขอเพิ่มงบของหน่วยงานเดียวกับตัวเอง (อ่านอย่างเดียว · v38)
 */
create or replace function public._v2_doc_readable(u public.v2_profiles, p_kind text, p_company text, p_owner text, p_requester text, p_department text, p_data jsonb) returns boolean
language sql stable security definer set search_path = public as $$
  with x as (
    select public._v2_perms(u.roles) as perms,
           coalesce(p_data ->> 'state', 'active') as st,
           coalesce(p_data ->> 'submittedAt', '') <> '' as submitted,
           coalesce(p_data ->> 'setup', '') = 'true' as setup
  )
  select ((case when p_kind = 'request' then p_requester else p_owner end) = u.id::text)
      or (p_kind <> 'budget' and p_owner = u.id::text)
      or (public._v2_sees_all(u.roles) and public._v2_company_ok(u, p_company)
          and (p_kind <> 'budget'
               or not (x.st = 'draft' or (x.st = 'cancelled' and not x.submitted and not x.setup)))
          -- งบที่ผู้คุมงบส่งกลับให้แก้ เป็นเรื่องระหว่างผู้คุมงบกับ Business เจ้าของงบ — ผู้ดูแบบสรุป (จัดซื้อ / บัญชี / Admin) ไม่เห็น
          -- (เงื่อนไขเดียวกับ _v2_summary_viewer — ใส่ตรงนี้เพราะฟังก์ชันนั้นประกาศทีหลัง)
          and not (p_kind = 'budget' and x.st in ('returned', 'open_returned')
                   and not (x.perms && array['budget.manage', 'budget.verify', 'budget.adjust', 'request.decide', 'cut.record'])))
      or (x.perms @> array['business.proxy'] and p_department <> '' and p_department = any (u.departments)
          and (p_kind <> 'budget' or x.st in ('active', 'closed')))
      -- v38: Business (ผู้ขอใช้งบ) เห็นงบ / ใบเบิก / คำขอเพิ่มงบของ "หน่วยงานเดียวกับตัวเอง" (อ่านอย่างเดียว — การแก้ยังตาม _v2_doc_visible = เจ้าของ / ธุรการ)
      --   งบ: ไม่เห็นร่างที่ยังไม่ส่ง · งบที่ถูกยกเลิกทั้งที่ไม่เคยส่ง · งบที่ส่งกลับให้เจ้าของแก้ (เรื่องระหว่างผู้คุมงบกับเจ้าของงบ)
      --   ใบเบิก: ไม่เห็นใบที่ยังอยู่ขั้น Memo · คำขอเพิ่มงบ: ไม่เห็นร่าง
      or (x.perms && array['request.create', 'budget.create'] and not (x.perms @> array['business.proxy']) and p_department <> '' and p_department = any (u.departments)
          and case p_kind
                when 'budget' then not (x.st in ('draft', 'returned', 'open_returned') or (x.st = 'cancelled' and not x.submitted and not x.setup))
                when 'request' then coalesce(p_data ->> 'status', '') <> 'memo'
                when 'change' then coalesce(p_data ->> 'state', '') <> 'draft'
                else false end)
  from x
$$;

/**
 * ผู้ดูแบบสรุป: ดูทั้งหมดได้ (budget.view_all ฯลฯ) แต่ไม่ได้จัดการงบ / ใบเบิก — จัดซื้อ · บัญชี · Admin
 * เห็นแค่งบ วงเงิน ใช้ไป จองไว้ คงเหลือ ไม่เห็นรายการดำเนินการที่ไม่ใช่งานตัวเอง (ใบเบิกส่งแบบสรุปตัวเลข · ไม่เห็นคำขอเพิ่มงบ)
 */
create or replace function public._v2_summary_viewer(u public.v2_profiles) returns boolean
language sql stable security definer set search_path = public as $$
  select public._v2_sees_all(u.roles)
     and not (public._v2_perms(u.roles) && array['budget.view_detail', 'budget.manage', 'budget.verify', 'budget.adjust', 'request.decide', 'cut.record'])
$$;

/** ใบเบิกแบบสรุปตัวเลข — เหลือเฉพาะที่ใช้คำนวณยอดใช้ไป / จองไว้ / ตัดงบรายเดือน (ไม่มีผู้ขอ รายละเอียด Supplier ไฟล์แนบ ประวัติ) */
create or replace function public._v2_redact_request(p jsonb) returns jsonb
language sql immutable set search_path = public as $$
  select jsonb_build_object(
    '_redacted', true, 'id', p -> 'id', 'budgetId', p -> 'budgetId', 'type', p -> 'type', 'status', p -> 'status',
    'useType', p -> 'useType', 'cutRule', p -> 'cutRule', 'amount', p -> 'amount', 'createdAt', p -> 'createdAt', 'approvedAt', p -> 'approvedAt',
    'lines', coalesce((select jsonb_agg(jsonb_build_object('itemId', l -> 'itemId', 'amount', l -> 'amount', 'investor', l -> 'investor', 'category', l -> 'category'))
                       from jsonb_array_elements(case when jsonb_typeof(p -> 'lines') = 'array' then p -> 'lines' else '[]'::jsonb end) l), '[]'::jsonb),
    'cuts', coalesce((select jsonb_agg(jsonb_build_object('amount', c -> 'amount', 'date', c -> 'date', 'at', c -> 'at', 'kind', c -> 'kind'))
                      from jsonb_array_elements(case when jsonb_typeof(p -> 'cuts') = 'array' then p -> 'cuts' else '[]'::jsonb end) c), '[]'::jsonb))
$$;

create or replace function public._v2_can_write(p_roles text[], p_kind text) returns boolean
language sql stable security definer set search_path = public as $$
  select case p_kind
    when 'budget'  then public._v2_perms(p_roles) && array['budget.create', 'budget.manage', 'budget.verify', 'budget.adjust', 'request.create', 'business.proxy', 'gl.manage']
    when 'request' then public._v2_perms(p_roles) && array['request.create', 'request.decide', 'cut.record', 'po.record', 'budget.manage', 'budget.verify', 'business.proxy']
    when 'change'  then public._v2_perms(p_roles) && array['budget.create', 'request.create', 'budget.verify', 'budget.manage', 'budget.adjust', 'business.proxy']
    else false
  end
$$;

create or replace function public._v2_log_visible(u public.v2_profiles, p_by uuid, p_owner text) returns boolean
language sql stable security definer set search_path = public as $$
  select 'log.view' = any (public._v2_perms(u.roles)) or p_by = u.id or p_owner = u.id::text
$$;

-- ---------------------------------------------------------------- กฎธุรกิจที่ฐานข้อมูลบังคับ (ไม่ใช่แค่หน้าเว็บ)
--   ตรวจทุกครั้งตอน v2_save_docs: ใครเปลี่ยนสถานะเอกสารไปขั้นไหนได้ · ใครแก้ GL · เงินทดรอง / การตัดงบ · เอกสารที่อนุมัติแล้วแก้ยอดไม่ได้
--   สวิตช์ปิดฉุกเฉิน (ถ้ากฎเข้มเกินจนบล็อกงานจริง): update public.v2_settings set value = 'off' where key = 'enforce_rules';  (เปิดกลับ: 'on')

create table if not exists public.v2_settings (
  key   text primary key,
  value text not null default ''
);
alter table public.v2_settings enable row level security;
revoke all on public.v2_settings from anon, authenticated;
insert into public.v2_settings (key, value) values ('enforce_rules', 'on') on conflict (key) do nothing;

/**
 * v34: สิทธิ์ใหม่ — ย้ายให้บทบาทเดิมครั้งเดียว (ทำซ้ำไม่ได้ เพื่อไม่ทับที่ Admin ปรับไว้ภายหลัง · ตัวกัน = v2_settings.perm_migr_v34)
 *   report.view  : ทุกบทบาทเดิมเข้าหน้ารายงานได้อยู่แล้ว → ให้ทุกบทบาท
 *   history.view : บทบาทที่เดิมเห็นหน้าประวัติ (มีสิทธิ์ทำงานข้อใดข้อหนึ่ง) → ให้บทบาทนั้น
 *   scope.all_companies : เดิมคือบทบาทชื่อ admin → ให้บทบาท admin
 */
do $$
begin
  if not exists (select 1 from public.v2_settings where key = 'perm_migr_v34') then
    update public.v2_roles set permissions = array(select distinct unnest(permissions || array['report.view']));
    update public.v2_roles set permissions = array(select distinct unnest(permissions || array['history.view']))
     where permissions && array['budget.create', 'request.create', 'budget.verify', 'budget.adjust', 'budget.manage', 'request.decide', 'cut.record', 'po.record', 'business.proxy', 'gl.manage'];
    update public.v2_roles set permissions = array(select distinct unnest(permissions || array['scope.all_companies'])) where key = 'admin';
    insert into public.v2_settings (key, value) values ('perm_migr_v34', 'done');
  end if;
end $$;

create or replace function public._v2_enforce() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select value from public.v2_settings where key = 'enforce_rules'), 'on') <> 'off'
$$;

/** ตัวเลขจากข้อความ JSON (ไม่ใช่ตัวเลข = 0) */
create or replace function public._v2_num(p text) returns numeric
language sql immutable set search_path = public as $$
  select case when p ~ '^-?[0-9]+(\.[0-9]+)?$' then p::numeric else 0 end
$$;

/** วงเงินรวมของงบ — ต้องตรงกับ budgetTotal() ใน js/app.js: OPEX = Item หลัก (รหัสไม่มีจุด) · CAPEX = รายการย่อยล่างสุด (รวม VAT) */
create or replace function public._v2_ledger_total(p_data jsonb) returns numeric
language sql immutable set search_path = public as $$
  select coalesce(sum(public._v2_num(i ->> 'amount') + public._v2_num(i ->> 'vat')), 0)
  from jsonb_array_elements(case when jsonb_typeof(p_data -> 'items') = 'array' then p_data -> 'items' else '[]'::jsonb end) i
  where case when p_data ->> 'type' = 'CBS' then coalesce(i ->> 'code', '') !~ '\.'
        else not exists (
          select 1 from jsonb_array_elements(case when jsonb_typeof(p_data -> 'items') = 'array' then p_data -> 'items' else '[]'::jsonb end) j
          where left(coalesce(j ->> 'code', ''), length(coalesce(i ->> 'code', '')) + 1) = coalesce(i ->> 'code', '') || '.') end
$$;

/**
 * v26: ยอดที่ใบเบิกผูกกับงบ ("จอง + ตัดงบ") — ใช้ตรวจว่าทุกใบรวมกันไม่เกินวงเงินงบ
 *   รอตรวจ / memo = ยอดที่ขอทั้งใบ · ออกเอกสารแล้ว = ยอดที่ขอ หรือยอดตัดงบจริงถ้ามากกว่า · ปิดยอดแล้ว = ยอดตัดงบจริง · ส่งกลับ / ยกเลิก = 0
 */
create or replace function public._v2_req_committed(p jsonb) returns numeric
language sql immutable set search_path = public as $$
  select case coalesce(p ->> 'status', '')
    when 'pending' then public._v2_num(p ->> 'amount')
    when 'memo' then public._v2_num(p ->> 'amount')
    when 'approved' then greatest(public._v2_num(p ->> 'amount'), c.cut)
    when 'closed' then c.cut
    else 0 end
  from (select coalesce(sum(public._v2_num(x ->> 'amount')), 0) as cut
        from jsonb_array_elements(case when jsonb_typeof(p -> 'cuts') = 'array' then p -> 'cuts' else '[]'::jsonb end) x) c
$$;

/**
 * v26: ใบเบิกที่ทำให้ยอดผูกกับงบ "เพิ่มขึ้น" (ขอใหม่ · ส่งใหม่หลังส่งกลับ · ตัดงบ / เคลียร์เกินที่ขอ) รวมทุกใบของงบนั้นต้องไม่เกินวงเงินงบ
 * (ใบเก่าที่เกินอยู่แล้วไม่ถูกย้อนตรวจ — ตรวจเฉพาะเมื่อยอดของใบนี้เพิ่ม) — ฐานข้อมูลตรวจซ้ำกับหน้าเว็บ กันกรณีหน้าเว็บเก่า / หลายคนขอพร้อมกัน / เรียก API ตรง
 */
create or replace function public._v2_budget_cap_check(p_budget jsonb, p_old jsonb, p_new jsonb) returns void
language plpgsql stable security definer set search_path = public as $$
declare new_c numeric; old_c numeric; others numeric; cap numeric;
begin
  new_c := public._v2_req_committed(p_new);
  old_c := case when p_old is null then 0 else public._v2_req_committed(p_old) end;
  if new_c <= old_c + 0.005 or p_budget is null then return; end if;
  cap := public._v2_ledger_total(p_budget);
  -- ยอดที่ใบอื่นของงบเดียวกันผูกอยู่ = ผลรวมทุกใบที่บันทึกไว้ − ค่าเดิมของใบนี้ (ใบใหม่ยังไม่ถูกบันทึก = 0)
  select coalesce(sum(public._v2_req_committed(x.data)), 0) - old_c into others
    from public.v2_docs x
   where x.kind = 'request' and not x.deleted and x.budget_id = coalesce(p_new ->> 'budgetId', '');
  if others + new_c > cap + 0.005 then
    raise exception 'เกินงบคงเหลือของงบนี้ — วงเงินงบ % บาท · ใบอื่นจอง / ตัดงบแล้ว % บาท · ใบนี้ % บาท (เกิน % บาท) · ต้องเคลียร์ / ปิดยอดใบที่จองไว้ หรือขอเพิ่มงบ / โยกงบก่อน',
      to_char(cap, 'FM999,999,999,990.00'), to_char(others, 'FM999,999,999,990.00'), to_char(new_c, 'FM999,999,999,990.00'),
      to_char(others + new_c - cap, 'FM999,999,999,990.00') using errcode = '42501';
  end if;
end $$;

/**
 * v27: ลดวงเงิน / โยกงบออกของงบที่เปิดใช้แล้ว — ฐานข้อมูลตรวจเอง (เดิมตรวจที่หน้าเว็บอย่างเดียว)
 *   1) วงเงิน Item (OPEX = Item หลัก · CAPEX = รายการย่อย) ที่ลดลง ต้องไม่ต่ำกว่ายอดที่ใบเบิกใต้ Item นั้นจอง + ตัดงบไปแล้ว (ใบรอตรวจ = ยอดที่ขอ ·
 *      ออกเอกสารแล้ว = ยอดที่ขอหรือยอดตัดงบจริงถ้ามากกว่า · ปิดยอดแล้ว = ยอดตัดงบจริง) — เท่ากับ "โยก / ลดได้ไม่เกินคงเหลือ"
 *   2) วงเงินรวมของงบที่ลดลง ต้องไม่ต่ำกว่ายอดจอง + ตัดงบของทุกใบ
 *   3) OPEX: วงเงิน Item ที่ลดลง ต้องไม่ต่ำกว่าวงเงินที่จัดสรรให้ Item ย่อยแล้ว
 * ตรวจเฉพาะ "ส่วนที่ลดลง" ของงบที่เปิดใช้แล้วเป็นเปิดใช้ → ข้อมูลเก่าที่เกินอยู่แล้วไม่ถูกย้อนตรวจ แต่ลดเพิ่มไม่ได้
 */
create or replace function public._v2_budget_shrink_check(p_id text, p_old jsonb, p_new jsonb) returns void
language plpgsql stable security definer set search_path = public as $$
declare
  typ text := coalesce(p_new ->> 'type', p_old ->> 'type', '');
  it_old jsonb := case when jsonb_typeof(p_old -> 'items') = 'array' then p_old -> 'items' else '[]'::jsonb end;
  it_new jsonb := case when jsonb_typeof(p_new -> 'items') = 'array' then p_new -> 'items' else '[]'::jsonb end;
  r record; committed numeric; alloc numeric; cap_old numeric; cap_new numeric; ids text[];
begin
  if p_old is null or p_new is null then return; end if;
  if coalesce(p_old ->> 'state', 'active') <> 'active' or coalesce(p_new ->> 'state', 'active') <> 'active' then return; end if;

  -- (1) วงเงิน Item (ledger) ที่ลดลง ต้องไม่ต่ำกว่ายอดจอง + ตัดงบใต้ Item นั้น
  for r in
    with oi as (select i ->> 'id' as id, coalesce(i ->> 'code', '') as code, public._v2_num(i ->> 'amount') + public._v2_num(i ->> 'vat') as tot
                  from jsonb_array_elements(it_old) i),
         ni as (select i ->> 'id' as id, public._v2_num(i ->> 'amount') + public._v2_num(i ->> 'vat') as tot from jsonb_array_elements(it_new) i),
         led as (select a.* from oi a where case when typ = 'CBS' then a.code !~ '\.'
                  else not exists (select 1 from oi j where left(j.code, length(a.code) + 1) = a.code || '.') end)
    select l.id, l.code, l.tot as old_tot, coalesce(n.tot, 0) as new_tot,
           array(select x.id from oi x where x.code = l.code or left(x.code, length(l.code) + 1) = l.code || '.') as under
      from led l left join ni n on n.id = l.id
     where coalesce(n.tot, 0) < l.tot - 0.005
  loop
    ids := r.under;
    select coalesce(sum(case q.st
             when 'pending' then q.amt when 'memo' then q.amt
             when 'approved' then greatest(q.amt, q.cut_share)
             when 'closed' then q.cut_share else 0 end), 0) into committed
      from (
        select coalesce(x.data ->> 'status', '') as st,
               coalesce((select sum(public._v2_num(l2 ->> 'amount')) from jsonb_array_elements(case when jsonb_typeof(x.data -> 'lines') = 'array' then x.data -> 'lines' else '[]'::jsonb end) l2
                          where (l2 ->> 'itemId') = any (ids)), 0) as amt,
               case when public._v2_num(x.data ->> 'amount') > 0
                    then coalesce((select sum(public._v2_num(c2 ->> 'amount')) from jsonb_array_elements(case when jsonb_typeof(x.data -> 'cuts') = 'array' then x.data -> 'cuts' else '[]'::jsonb end) c2), 0)
                         * coalesce((select sum(public._v2_num(l3 ->> 'amount')) from jsonb_array_elements(case when jsonb_typeof(x.data -> 'lines') = 'array' then x.data -> 'lines' else '[]'::jsonb end) l3
                                      where (l3 ->> 'itemId') = any (ids)), 0) / public._v2_num(x.data ->> 'amount')
                    else 0 end as cut_share
          from public.v2_docs x
         where x.kind = 'request' and not x.deleted and x.budget_id = p_id
      ) q;
    if r.new_tot < committed - 0.005 then
      raise exception 'ลด / โยกงบออกจาก Item % ไม่ได้ — วงเงินใหม่ % บาท ต่ำกว่ายอดที่ใบเบิกจอง + ตัดงบไว้แล้ว % บาท (ลดได้ไม่เกินคงเหลือ)',
        r.code, to_char(r.new_tot, 'FM999,999,999,990.00'), to_char(committed, 'FM999,999,999,990.00') using errcode = '42501';
    end if;
  end loop;

  -- (2) วงเงินรวมที่ลดลง ต้องไม่ต่ำกว่ายอดจอง + ตัดงบของทุกใบในงบนี้
  cap_old := public._v2_ledger_total(p_old);
  cap_new := public._v2_ledger_total(p_new);
  if cap_new < cap_old - 0.005 then
    select coalesce(sum(public._v2_req_committed(x.data)), 0) into committed
      from public.v2_docs x where x.kind = 'request' and not x.deleted and x.budget_id = p_id;
    if cap_new < committed - 0.005 then
      raise exception 'ลดวงเงินงบไม่ได้ — วงเงินใหม่ % บาท ต่ำกว่ายอดที่ใบเบิกทั้งหมดจอง + ตัดงบไว้แล้ว % บาท',
        to_char(cap_new, 'FM999,999,999,990.00'), to_char(committed, 'FM999,999,999,990.00') using errcode = '42501';
    end if;
  end if;

  -- (3) OPEX: Item ที่ลดลง ต้องไม่ต่ำกว่าวงเงินที่จัดสรรให้ Item ย่อย (Item ย่อยที่ไม่กำหนดวงเงินโปร่งใส — นับของรายการลูกแทน)
  if typ = 'CBS' then
    for r in
      with oi as (select i ->> 'id' as id, coalesce(i ->> 'code', '') as code, public._v2_num(i ->> 'amount') + public._v2_num(i ->> 'vat') as tot from jsonb_array_elements(it_old) i),
           ni as (select i ->> 'id' as id, coalesce(i ->> 'code', '') as code, public._v2_num(i ->> 'amount') + public._v2_num(i ->> 'vat') as tot from jsonb_array_elements(it_new) i),
           own as (select * from ni where code !~ '\.' or tot > 0)
      select x.code, x.tot,
             coalesce((select sum(d.tot) from own d
                        where left(d.code, length(x.code) + 1) = x.code || '.'
                          and not exists (select 1 from own y where left(d.code, length(y.code) + 1) = y.code || '.' and left(y.code, length(x.code) + 1) = x.code || '.')), 0) as alloc
        from own x join oi o on o.id = x.id
       where x.tot < o.tot - 0.005
    loop
      if r.alloc > r.tot + 0.005 then
        raise exception 'ลด / โยกงบออกจาก Item % ไม่ได้ — วงเงินใหม่ % บาท ต่ำกว่าวงเงินที่จัดสรรให้ Item ย่อยแล้ว % บาท',
          r.code, to_char(r.tot, 'FM999,999,999,990.00'), to_char(r.alloc, 'FM999,999,999,990.00') using errcode = '42501';
      end if;
    end loop;
  end if;
end $$;

/**
 * v28: วงเงินรวมของงบที่เปิดใช้แล้ว "เพิ่ม" ได้เฉพาะ 2 ทาง (ตรวจรวมทั้งชุดที่บันทึกพร้อมกัน แยกตามบริษัท):
 *   (ก) คำขอเพิ่มงบที่ผู้คุมงบยืนยันในชุดเดียวกัน (รอตรวจ → เพิ่มงบแล้ว) ตามยอดของคำขอ
 *       v32: หรือผู้คุมงบ (budget.adjust) เพิ่มงบโดยตรงที่หน้าปรับปรุงงบ = คำขอเพิ่มงบใหม่ direct = true สถานะเพิ่มงบแล้วในชุดเดียวกัน
 *   (ข) โยกมาจากงบอื่น "ของบริษัทเดียวกัน + ประเภทเดียวกัน (CAPEX / OPEX)" ในชุดเดียวกัน (วงเงินของงบต้นทางลดลงเท่ากัน)
 * → โยกงบข้ามบริษัท / ข้ามประเภทไม่ได้ · เพิ่มวงเงินลอยๆ โดยไม่มีคำขอรองรับไม่ได้ (ลดงบทำได้ตามปกติ — ยอดไม่ต่ำกว่าที่จอง/ตัดงบตรวจแยกใน _v2_budget_shrink_check)
 */
create or replace function public._v2_budget_flow_check(p_docs jsonb) returns void
language plpgsql stable security definer set search_path = public as $$
declare r record; perms text[] := public._v2_perms((public._v2_user()).roles);
begin
  -- คนที่ไม่มีสิทธิ์ปรับ / ยืนยันงบ เปลี่ยนวงเงินไม่ได้อยู่แล้ว (ถูกปฏิเสธที่ _v2_check_doc พร้อมข้อความของมันเอง)
  if not (perms && array['budget.adjust', 'budget.verify']) then return; end if;
  for r in
    with d as (select x ->> 'kind' as kind, x ->> 'id' as id, x -> 'data' as data, coalesce((x ->> 'deleted')::boolean, false) as del
                 from jsonb_array_elements(p_docs) x),
         bd as (select e.company, coalesce(e.data ->> 'type', '') as typ, public._v2_ledger_total(d.data) - public._v2_ledger_total(e.data) as delta
                  from d join public.v2_docs e on e.kind = 'budget' and e.id = d.id and not e.deleted
                 where d.kind = 'budget' and not d.del
                   and coalesce(e.data ->> 'state', 'active') = 'active' and coalesce(d.data ->> 'state', 'active') = 'active'),
         inc as (select b.company, coalesce(b.data ->> 'type', '') as typ,
                        coalesce((select sum(public._v2_num(l ->> 'amount')) from jsonb_array_elements(case when jsonb_typeof(d.data -> 'lines') = 'array' then d.data -> 'lines' else '[]'::jsonb end) l), 0) as amt
                   from d left join public.v2_docs e on e.kind = 'change' and e.id = d.id and not e.deleted
                   join public.v2_docs b on b.kind = 'budget' and b.id = coalesce(d.data ->> 'budgetId', e.budget_id) and not b.deleted
                  -- v32: รวมการเพิ่มงบโดยตรงของผู้คุมงบ (คำขอใหม่ที่สร้างเป็น "เพิ่มงบแล้ว" ทันที direct = true — ตรวจสิทธิ์ที่ _v2_check_doc)
                  where d.kind = 'change' and not d.del and coalesce(e.data ->> 'state', '') <> 'approved' and coalesce(d.data ->> 'state', '') = 'approved'
                    and (e.id is not null or coalesce(d.data ->> 'direct', '') = 'true')),
         co as (select company, typ from bd union select company, typ from inc)
    select co.company, co.typ,
           coalesce((select sum(delta) from bd where bd.company = co.company and bd.typ = co.typ and delta > 0.005), 0) as pos,
           coalesce((select -sum(delta) from bd where bd.company = co.company and bd.typ = co.typ and delta < -0.005), 0) as neg,
           coalesce((select sum(amt) from inc where inc.company = co.company and inc.typ = co.typ), 0) as inc
      from co
  loop
    if r.pos > r.neg + r.inc + 0.005 then
      raise exception 'เพิ่มวงเงินงบ % ของบริษัท % ไม่ได้ — ต้องมาจากคำขอเพิ่มงบที่ผู้คุมงบยืนยัน หรือโยกจากงบอื่นของบริษัทเดียวกัน + ประเภทเดียวกันเท่านั้น (โยกงบข้ามบริษัท / ข้ามประเภท CAPEX ↔ OPEX ไม่ได้) · เพิ่ม % บาท · มีที่มา % บาท',
        case r.typ when 'CBS' then 'OPEX' else r.typ end, r.company, to_char(r.pos, 'FM999,999,999,990.00'), to_char(r.neg + r.inc, 'FM999,999,999,990.00') using errcode = '42501';
    end if;
  end loop;
end $$;

/**
 * v31: รหัสโครงการ (code) ของงบต้องไม่ซ้ำกันทั้งระบบ — ไม่ว่าบริษัทเดียวกันหรือคนละบริษัท (ไม่สนตัวพิมพ์ / ช่องว่างหัวท้าย)
 *   ตรวจเมื่อ: สร้างงบใหม่ · เปลี่ยนรหัส · ฟื้นงบที่ยกเลิก (ข้อมูลเก่าที่ซ้ำอยู่แล้วไม่ถูกย้อนตรวจ) · งบที่ยกเลิกแล้วไม่นับ
 *   p_id = id ของงบ (คอลัมน์ id) · ล็อกตามรหัสกันสองคนสร้างรหัสเดียวกันพร้อมกัน
 */
create or replace function public._v2_budget_code_check(p_id text, p_old jsonb, p_new jsonb) returns void
language plpgsql volatile security definer set search_path = public as $$
declare c text := lower(btrim(coalesce(p_new ->> 'code', ''))); hit text;
begin
  if c = '' or coalesce(p_new ->> 'state', 'active') = 'cancelled' then return; end if;
  if p_old is not null and coalesce(p_old ->> 'state', 'active') <> 'cancelled'
     and lower(btrim(coalesce(p_old ->> 'code', ''))) = c then return; end if;
  perform pg_advisory_xact_lock(hashtext('v2budgetcode:' || c));
  select x.data ->> 'code' into hit from public.v2_docs x
   where x.kind = 'budget' and not x.deleted and x.id <> p_id
     and coalesce(x.data ->> 'state', 'active') <> 'cancelled'
     and lower(btrim(coalesce(x.data ->> 'code', ''))) = c
   limit 1;
  if hit is not null then
    raise exception 'รหัสโครงการ "%" มีอยู่แล้วในระบบ — รหัสต้องไม่ซ้ำกันทั้งระบบ (ทุกบริษัท) ใช้รหัสอื่น', btrim(p_new ->> 'code') using errcode = '42501';
  end if;
end $$;

/** รายการ Item โดยไม่รวม GL (GL ตรวจแยกต่างหาก — ใส่ได้หลังงบเปิดใช้เท่านั้น) */
create or replace function public._v2_items_nogl(p_items jsonb) returns jsonb
language sql immutable set search_path = public as $$
  select coalesce(jsonb_agg(i - 'glCode' - 'glName' order by ord), '[]'::jsonb)
  from jsonb_array_elements(case when jsonb_typeof(p_items) = 'array' then p_items else '[]'::jsonb end) with ordinality t(i, ord)
$$;

/**
 * Plan Cashflow: ผลรวมแผนทุกเดือน — รูปแบบใหม่ { 'YYYY-MM': จำนวน } · รุ่นเก่าแยกตาม Item { itemId: { 'YYYY-MM': จำนวน } } รวมทุกเดือนของทุก Item
 */
create or replace function public._v2_cashflow_sum(p_cf jsonb) returns numeric
language plpgsql immutable set search_path = public as $$
declare k text; v jsonb; t numeric := 0; k2 text; v2 jsonb;
begin
  if jsonb_typeof(p_cf) <> 'object' then return 0; end if;
  for k, v in select key, value from jsonb_each(p_cf) loop
    if k ~ '^\d{4}-\d{2}$' then
      t := t + public._v2_num(v #>> '{}');
    elsif jsonb_typeof(v) = 'object' then
      for k2, v2 in select key, value from jsonb_each(v) loop
        if k2 ~ '^\d{4}-\d{2}$' then t := t + public._v2_num(v2 #>> '{}'); end if;
      end loop;
    end if;
  end loop;
  return t;
end $$;

/**
 * Plan Cashflow: เดือนที่ผ่านมาแล้ว (ก่อนเดือนปัจจุบัน เวลาไทย) แก้แผนไม่ได้ — เดือนนั้นเป็นยอดใช้จริง (Actual) แล้ว
 *   คืนเดือนแรกที่ถูกแก้ (รูปแบบ 'YYYY-MM') หรือ null ถ้าไม่มี · cashflow รุ่นเก่า (แยกตาม Item) ข้ามการตรวจ
 */
create or replace function public._v2_cashflow_past_changed(p_old jsonb, p_new jsonb) returns text
language plpgsql stable set search_path = public as $$
declare
  o jsonb := case when jsonb_typeof(p_old) = 'object' then p_old else '{}'::jsonb end;
  n jsonb := case when jsonb_typeof(p_new) = 'object' then p_new else '{}'::jsonb end;
  cur text := to_char(clock_timestamp() at time zone 'Asia/Bangkok', 'YYYY-MM');
  k text;
begin
  if exists (select 1 from jsonb_object_keys(o) x where x !~ '^\d{4}-\d{2}$')
     or exists (select 1 from jsonb_object_keys(n) x where x !~ '^\d{4}-\d{2}$') then
    return null;
  end if;
  for k in select x from (select jsonb_object_keys(o) union select jsonb_object_keys(n)) t(x) where x < cur order by x loop
    if (o -> k) is distinct from (n -> k) then return k; end if;
  end loop;
  return null;
end $$;

/**
 * ตรวจกฎของเอกสารหนึ่งฉบับก่อนบันทึก (ผิดกฎ = ปฏิเสธทั้งชุด · errcode 42501)
 *   p_old = เอกสารเดิม (null = สร้างใหม่) · p_new = เอกสารใหม่ (null = ลบ) · p_budget = ข้อมูลงบที่คำขอ/คำขอเพิ่มงบอ้างถึง
 */
create or replace function public._v2_check_doc(u public.v2_profiles, p_kind text, p_old jsonb, p_new jsonb, p_budget jsonb) returns void
language plpgsql stable security definer set search_path = public as $$
declare
  perms text[] := public._v2_perms(u.roles);
  me text := u.id::text;
  is_new boolean := p_old is null;
  st_o text; st_n text;
  owner_id text; is_owner boolean; is_proxy boolean;
  can_decide boolean := 'request.decide' = any (perms);
  can_verify boolean := 'budget.verify' = any (perms);
  can_manage boolean := 'budget.manage' = any (perms);
  can_adjust boolean := 'budget.adjust' = any (perms);
  -- v34: สร้างงบ / ขอเบิก-ขอเพิ่มงบ ตรวจสิทธิ์ที่ฐานข้อมูลด้วย (เดิมซ่อนปุ่มที่หน้าเว็บอย่างเดียว) · ธุรการ (business.proxy) ขอเบิก / ขอเพิ่มงบแทนได้
  can_create boolean := 'budget.create' = any (perms);
  can_req boolean := 'request.create' = any (perms) or 'business.proxy' = any (perms);
  can_gl boolean := 'gl.manage' = any (perms);
  can_cut boolean := 'cut.record' = any (perms);
  can_po boolean := 'po.record' = any (perms);
  -- บัญชีล้วน: มีสิทธิ์ใส่ GL แต่ไม่มีสิทธิ์เขียนงบด้านอื่นเลย → แก้งบได้เฉพาะ GL Code ของ Item
  gl_only boolean := 'gl.manage' = any (perms) and not (perms && array['budget.create', 'budget.manage', 'budget.verify', 'budget.adjust', 'request.create', 'business.proxy']);
  typ text; use_type text; rule2 boolean; cl_o text; cl_n text;
  old_cuts jsonb; new_cuts jsonb; c jsonb; kind_c text;
  req_ok boolean;
  cf_bad text;
begin
  -- ---------------- ลบเอกสาร
  if p_new is null then
    if p_kind = 'budget' and gl_only then
      raise exception 'บัญชีลบงบไม่ได้ — ทำได้เฉพาะใส่ / แก้ GL Code ของ Item' using errcode = '42501';
    end if;
    st_o := coalesce(p_old ->> 'state', p_old ->> 'status', '');
    if p_kind = 'budget' and st_o = 'draft' and coalesce(p_old ->> 'ownerId', '') <> me then
      raise exception 'ร่างงบที่ยังไม่ส่งลบได้เฉพาะเจ้าของงบ' using errcode = '42501';
    end if;
    if p_kind = 'budget' and st_o in ('active', 'closed', 'review', 'open_review') then
      raise exception 'ลบงบที่เปิดใช้งาน / อยู่ระหว่างตรวจไม่ได้' using errcode = '42501';
    end if;
    if p_kind = 'request' and st_o in ('approved', 'closed') then
      raise exception 'ลบใบเบิกที่ออกเอกสารแล้วไม่ได้ (ยกเลิกแทน)' using errcode = '42501';
    end if;
    if p_kind = 'change' and st_o = 'approved' then
      raise exception 'ลบคำขอเพิ่มงบที่ยืนยันแล้วไม่ได้' using errcode = '42501';
    end if;
    return;
  end if;

  -- ================= งบ =================
  if p_kind = 'budget' then
    typ := p_new ->> 'type';
    owner_id := coalesce(p_new ->> 'ownerId', '');
    is_owner := owner_id = me;
    st_n := coalesce(p_new ->> 'state', 'active');
    -- บัญชีล้วน: สร้างงบไม่ได้ · แก้ได้เฉพาะ GL Code / GL Name ของ Item ที่มีอยู่ (กับต่อท้ายประวัติ) — ข้อมูลอื่นของงบแก้ไม่ได้
    if gl_only then
      if is_new then
        raise exception 'บัญชีสร้างงบไม่ได้ — ทำได้เฉพาะใส่ / แก้ GL Code ของ OPEX ที่ผู้คุมงบยืนยัน Item และเปิดใช้งบแล้ว' using errcode = '42501';
      end if;
      if (p_new - 'items' - 'history' - 'updatedAt' - 'updatedBy') is distinct from (p_old - 'items' - 'history' - 'updatedAt' - 'updatedBy')
         or public._v2_items_nogl(p_new -> 'items') is distinct from public._v2_items_nogl(p_old -> 'items')
         or coalesce((select jsonb_agg(e order by o) from jsonb_array_elements(case when jsonb_typeof(p_new -> 'history') = 'array' then p_new -> 'history' else '[]'::jsonb end) with ordinality t(e, o)
                       where o <= coalesce(jsonb_array_length(case when jsonb_typeof(p_old -> 'history') = 'array' then p_old -> 'history' end), 0)), '[]'::jsonb)
            is distinct from (case when jsonb_typeof(p_old -> 'history') = 'array' then p_old -> 'history' else '[]'::jsonb end) then
        raise exception 'บัญชีแก้งบได้เฉพาะ GL Code ของ Item — แก้ชื่อ / วงเงิน / สถานะ / Item หรือข้อมูลอื่นของงบไม่ได้' using errcode = '42501';
      end if;
    end if;
    if is_new then
      if st_n = 'draft' and not is_owner then
        raise exception 'สร้างร่างงบได้เฉพาะเจ้าของงบ — ร่างที่ยังไม่ส่งเจ้าของงบเห็นคนเดียว' using errcode = '42501';
      end if;
      if st_n in ('draft', 'review') and not can_create then
        raise exception 'สร้างงบใหม่ไม่ได้ — ไม่มีสิทธิ์ "ขออนุมัติงบใหม่" (budget.create)' using errcode = '42501';
      end if;
      -- สร้างใหม่ได้เฉพาะ ร่าง / ส่งอนุมัติ (Business) หรือ รอเปิดใช้ที่ผู้คุมงบลงไว้ (setup)
      if not (st_n in ('draft', 'review') or (st_n = 'pending_open' and coalesce(p_new ->> 'setup', '') = 'true' and can_manage)) then
        raise exception 'สร้างงบด้วยสถานะ "%" ไม่ได้ — งบใหม่ต้องเป็นร่าง/ส่งอนุมัติ หรือผู้คุมงบลงไว้ (รอเปิดใช้)', st_n using errcode = '42501';
      end if;
      return;
    end if;

    st_o := coalesce(p_old ->> 'state', 'active');
    -- ร่างที่ยังไม่ส่ง: เจ้าของงบเท่านั้นที่เห็นและแก้ได้ (ผู้คุมงบก็ไม่เห็น)
    if st_o = 'draft' and coalesce(p_old ->> 'ownerId', '') <> me then
      raise exception 'ร่างงบที่ยังไม่ส่งแก้ได้เฉพาะเจ้าของงบ' using errcode = '42501';
    end if;
    -- เจ้าของงบแก้ / ส่งงบที่เป็นร่างหรือถูกส่งกลับ ต้องมีสิทธิ์ขออนุมัติงบใหม่ (ผู้คุมงบแก้แทนได้ตามสิทธิ์ของตน)
    if st_o in ('draft', 'returned') and is_owner and not can_manage and not can_create then
      raise exception 'แก้ / ส่งงบไม่ได้ — ไม่มีสิทธิ์ "ขออนุมัติงบใหม่" (budget.create)' using errcode = '42501';
    end if;
    -- เปลี่ยนเจ้าของงบ: ผู้คุมงบเท่านั้น
    if coalesce(p_old ->> 'ownerId', '') is distinct from owner_id and not can_manage then
      raise exception 'เปลี่ยนเจ้าของงบได้เฉพาะผู้คุมงบ' using errcode = '42501';
    end if;

    -- ขั้นตอนของสถานะ
    if st_o is distinct from st_n and st_o in ('draft', 'review', 'returned', 'pending_open', 'open_review', 'open_returned', 'active', 'closed', 'cancelled') then
      if not (
        -- ส่งอนุมัติ: ร่าง = เจ้าของงบเท่านั้น · ส่งกลับแล้วแก้ส่งใหม่ = เจ้าของงบ หรือผู้คุมงบแทน
        (st_o = 'draft' and st_n = 'review' and is_owner)
        or (st_o = 'returned' and st_n = 'review' and (is_owner or can_manage))
        -- ยกเลิก: ร่าง = เจ้าของงบเท่านั้น · ส่งกลับแล้ว / ผู้คุมงบลงไว้ยังไม่เปิดใช้ = เจ้าของงบ หรือผู้คุมงบ
        or (st_o = 'draft' and st_n = 'cancelled' and is_owner)
        or (st_o in ('returned', 'pending_open') and st_n = 'cancelled' and (is_owner or can_manage))
        -- ผู้คุมงบตรวจงบที่ Business ส่งมา: ผ่าน (CAPEX → รอเปิดใช้ · OPEX → เปิดใช้เลย) หรือส่งกลับ
        or (st_o = 'review' and st_n = 'pending_open' and can_verify and typ = 'CAPEX')
        or (st_o = 'review' and st_n = 'active' and can_verify and typ = 'CBS')
        or (st_o = 'review' and st_n = 'returned' and can_verify)
        -- เปิดใช้งบครั้งแรก: CAPEX ต้องส่ง Memo (เจ้าของงบ) แล้วผู้คุมงบยืนยัน
        --   OPEX ที่ Business ลง Item เอง (มี breakdown) ต้องส่งให้ผู้คุมงบยืนยันเหมือนกัน (ไม่มี Memo) · OPEX ที่ Item มากับงบ เจ้าของงบกดเปิดเอง
        or (st_o in ('pending_open', 'open_returned') and st_n = 'open_review' and is_owner)
        or (st_o in ('pending_open', 'open_returned') and st_n = 'active' and is_owner and typ = 'CBS'
            and coalesce(p_old -> 'breakdown', 'null'::jsonb) = 'null'::jsonb and coalesce(p_new -> 'breakdown', 'null'::jsonb) = 'null'::jsonb)
        or (st_o = 'open_review' and st_n in ('active', 'open_returned') and can_verify)
        -- ปิดงบ (v35): งบหมดไม่ปิดเอง — ผู้คุมงบเท่านั้นที่กดปิดงบ (active → closed) / เปิดงบอีกครั้ง (closed → active)
        or (st_o = 'active' and st_n = 'closed' and can_verify)
        or (st_o = 'closed' and st_n = 'active' and can_verify)
      ) then
        raise exception 'เปลี่ยนสถานะงบจาก "%" เป็น "%" ไม่ได้ — ไม่ถูกขั้นตอน หรือไม่มีสิทธิ์ (ข้ามขั้นอนุมัติ / Memo ไม่ได้)', st_o, st_n using errcode = '42501';
      end if;
    end if;

    -- CAPEX: ต้องวาง Plan Cashflow ให้ครบวงเงินงบก่อนส่ง Memo ขอเปิดใช้งบ และก่อนผู้คุมงบยืนยันเปิดใช้งบ (ผลรวมแผนทุกเดือน = วงเงินงบ)
    if typ = 'CAPEX' and st_o is distinct from st_n
       and ((st_o in ('pending_open', 'open_returned') and st_n = 'open_review') or (st_o = 'open_review' and st_n = 'active'))
       and abs(public._v2_cashflow_sum(p_new -> 'cashflow') - public._v2_ledger_total(p_new)) > 0.005 then
      raise exception 'วาง Plan Cashflow ให้ครบวงเงินงบก่อนขอเปิดใช้งบ — แผนรวม % จากวงเงิน % บาท (Business วางแผนการใช้เงินรายเดือนของงบทั้งก้อนให้เท่าวงเงิน)',
        to_char(public._v2_cashflow_sum(p_new -> 'cashflow'), 'FM999,999,999,990.00'), to_char(public._v2_ledger_total(p_new), 'FM999,999,999,990.00') using errcode = '42501';
    end if;

    -- ระหว่างรอผู้คุมงบตรวจ แก้รายการ/วงเงินไม่ได้
    if st_o in ('review', 'open_review') and public._v2_items_nogl(p_new -> 'items') is distinct from public._v2_items_nogl(p_old -> 'items') then
      raise exception 'งบที่ส่งตรวจแล้วแก้รายการ/วงเงินไม่ได้ — รอผู้คุมงบตรวจหรือส่งกลับก่อน' using errcode = '42501';
    end if;

    -- ปิดงบ (v35): ข้อมูลการปิดงบ (closedAt / closedBy / closeNote) แก้ได้เฉพาะผู้คุมงบ
    if (coalesce(p_old ->> 'closedAt', '') is distinct from coalesce(p_new ->> 'closedAt', '')
        or coalesce(p_old ->> 'closedBy', '') is distinct from coalesce(p_new ->> 'closedBy', '')
        or coalesce(p_old ->> 'closeNote', '') is distinct from coalesce(p_new ->> 'closeNote', '')
        or coalesce(p_old -> 'closeAssets', 'null'::jsonb) is distinct from coalesce(p_new -> 'closeAssets', 'null'::jsonb)) and not can_verify then
      raise exception 'ปิดงบ / เปิดงบอีกครั้ง / แก้รายละเอียด Asset ของการปิดงบได้เฉพาะผู้คุมงบ' using errcode = '42501';
    end if;
    -- รายละเอียด Asset ตอนปิดงบ: [{ code, name, amount }] — มีรหัส + ชื่อ + จำนวนเงินมากกว่า 0 · รหัสไม่ซ้ำ · ไม่เกิน 1,000 รายการ
    if coalesce(p_new -> 'closeAssets', 'null'::jsonb) <> 'null'::jsonb and (
         jsonb_typeof(p_new -> 'closeAssets') <> 'array'
         or jsonb_array_length(p_new -> 'closeAssets') > 1000
         or exists (select 1 from jsonb_array_elements(p_new -> 'closeAssets') a
                     where jsonb_typeof(a) <> 'object' or btrim(coalesce(a ->> 'code', '')) = '' or btrim(coalesce(a ->> 'name', '')) = ''
                        or case when coalesce(a ->> 'amount', '') ~ '^[0-9]+(\.[0-9]+)?$' then (a ->> 'amount')::numeric <= 0 else true end)
         or (select count(*) <> count(distinct btrim(a ->> 'code')) from jsonb_array_elements(p_new -> 'closeAssets') a)) then
      raise exception 'รายละเอียด Asset ไม่ถูกต้อง — แต่ละรายการต้องมีรหัส ชื่อ และจำนวนเงินมากกว่า 0 และรหัสห้ามซ้ำ' using errcode = '42501';
    end if;
    -- ปิดงบ / เปิดงบอีกครั้ง และงบที่ปิดแล้ว: แก้วงเงิน / รายการไม่ได้ (ปิด-เปิดงบต้องไม่แตะวงเงิน) — ใบเบิกที่ออกเอกสารแล้วยังตัดงบ / ปิดยอดต่อได้
    if (st_o = 'closed' or st_n = 'closed') and (
         abs(public._v2_ledger_total(p_new) - public._v2_ledger_total(p_old)) > 0.005
         or public._v2_items_nogl(p_new -> 'items') is distinct from public._v2_items_nogl(p_old -> 'items')) then
      raise exception 'งบนี้ปิดงบแล้ว แก้วงเงิน / รายการไม่ได้ — ให้ผู้คุมงบเปิดงบอีกครั้งก่อน' using errcode = '42501';
    end if;

    -- งบที่เปิดใช้แล้ว: เปลี่ยนวงเงินรวมได้เฉพาะ ปรับงบ (budget.adjust: โยก / เพิ่ม / ลด) หรือผู้คุมงบยืนยันเพิ่มงบ (budget.verify: เพิ่มเท่านั้น — ลด / โยกออกต้องมีสิทธิ์ปรับปรุงงบ)
    if st_o = 'active' and st_n = 'active'
       and abs(public._v2_ledger_total(p_new) - public._v2_ledger_total(p_old)) > 0.005
       and not (can_adjust or (can_verify and public._v2_ledger_total(p_new) > public._v2_ledger_total(p_old))) then
      raise exception 'เปลี่ยนวงเงินงบที่เปิดใช้แล้วต้องผ่านการปรับงบ / ขอเพิ่มงบที่ผู้คุมงบยืนยัน' using errcode = '42501';
    end if;

    -- งบที่เปิดใช้แล้ว: ผู้ที่ไม่ใช่ผู้คุมงบ (Business / ธุรการ / อื่นๆ) แก้ได้เฉพาะ Item (Item ย่อย · วงเงินรวมคุมด้านล่าง · GL คุมด้านล่าง) · Plan Cashflow · ประวัติ · ผู้ลงนามในใบสรุปขออนุมัติ (formSign)
    -- ชื่อ / รหัส / หน่วยงาน / บริษัท / ปี / ประเภท / วงเงินที่อนุมัติ (revisions) ฯลฯ ต้องผ่านผู้คุมงบ (ปรับงบ / ขอเพิ่มงบ)
    if st_o in ('active', 'closed') and st_n = st_o and not (can_manage or can_verify or can_adjust)
       and (p_new - 'items' - 'history' - 'cashflow' - 'cashflowSkip' - 'cashflowAt' - 'cashflowBy' - 'formSign' - 'updatedAt' - 'updatedBy')
           is distinct from (p_old - 'items' - 'history' - 'cashflow' - 'cashflowSkip' - 'cashflowAt' - 'cashflowBy' - 'formSign' - 'updatedAt' - 'updatedBy') then
      raise exception 'แก้ชื่อ / ข้อมูลทั่วไปของงบที่เปิดใช้แล้วไม่ได้ — ทำได้เฉพาะเพิ่ม Item ย่อย / Plan Cashflow / ผู้ลงนามในใบสรุป (เปลี่ยนวงเงินผ่านปรับงบ / ขอเพิ่มงบ)' using errcode = '42501';
    end if;

    -- Plan Cashflow: เดือนที่ผ่านมาแล้วแก้แผนไม่ได้ (เป็นยอดใช้จริงแล้ว) — ทุกบทบาท
    if p_new -> 'cashflow' is distinct from p_old -> 'cashflow' then
      cf_bad := public._v2_cashflow_past_changed(p_old -> 'cashflow', p_new -> 'cashflow');
      if cf_bad is not null then
        raise exception 'แก้ Plan Cashflow ของเดือนที่ผ่านมาแล้ว (%) ไม่ได้ — เดือนที่ผ่านไปแล้วเป็นยอดใช้จริง (Actual) แล้ว ปรับได้เฉพาะเดือนปัจจุบันและเดือนถัดไป', cf_bad using errcode = '42501';
      end if;
    end if;

    -- OPEX งบรวมที่ Business ลง Item เอง: บันทึก breakdown ไว้เสมอ (ลบไม่ได้) เพื่อบังคับให้ผู้คุมงบยืนยัน Item ก่อนเปิดใช้งบ
    if typ = 'CBS' and not can_manage then
      if coalesce(p_old -> 'breakdown', 'null'::jsonb) <> 'null'::jsonb and coalesce(p_new -> 'breakdown', 'null'::jsonb) = 'null'::jsonb then
        raise exception 'ลบบันทึกการลง Item ของ OPEX ไม่ได้ — Item ที่ Business ลงเองต้องให้ผู้คุมงบยืนยัน' using errcode = '42501';
      end if;
      if coalesce(p_old ->> 'structure', '') = 'project' and coalesce(p_new ->> 'structure', '') <> 'project'
         and st_o in ('pending_open', 'open_returned') and coalesce(p_new -> 'breakdown', 'null'::jsonb) = 'null'::jsonb then
        raise exception 'ลง Item ของ OPEX งบรวมต้องบันทึกว่า Business เป็นผู้ลง — เพื่อให้ผู้คุมงบยืนยัน Item ก่อนเปิดใช้งบ' using errcode = '42501';
      end if;
    end if;

    -- GL ของ OPEX: ใส่ / แก้ได้เมื่อ Item ถูกผู้คุมงบยืนยันแล้ว = งบเปิดใช้งบแล้วเท่านั้น
    if typ = 'CBS' and not (st_o in ('active', 'closed') and st_n = st_o) and exists (
      select 1 from jsonb_array_elements(case when jsonb_typeof(p_new -> 'items') = 'array' then p_new -> 'items' else '[]'::jsonb end) n
      join jsonb_array_elements(case when jsonb_typeof(p_old -> 'items') = 'array' then p_old -> 'items' else '[]'::jsonb end) o on o ->> 'id' = n ->> 'id'
      where coalesce(o ->> 'glCode', '') is distinct from coalesce(n ->> 'glCode', '')
         or coalesce(o ->> 'glName', '') is distinct from coalesce(n ->> 'glName', '')
    ) then
      raise exception 'ใส่ / แก้ GL Code ได้เมื่อผู้คุมงบยืนยัน Item และเปิดใช้งบแล้วเท่านั้น' using errcode = '42501';
    end if;

    -- GL ของ OPEX: เฉพาะบัญชี (gl.manage) แก้ได้
    if typ = 'CBS' and not can_gl and exists (
      select 1 from jsonb_array_elements(case when jsonb_typeof(p_new -> 'items') = 'array' then p_new -> 'items' else '[]'::jsonb end) n
      join jsonb_array_elements(case when jsonb_typeof(p_old -> 'items') = 'array' then p_old -> 'items' else '[]'::jsonb end) o on o ->> 'id' = n ->> 'id'
      where coalesce(o ->> 'glCode', '') is distinct from coalesce(n ->> 'glCode', '')
         or coalesce(o ->> 'glName', '') is distinct from coalesce(n ->> 'glName', '')
    ) then
      raise exception 'แก้ GL Code ได้เฉพาะบัญชี (สิทธิ์ใส่ GL)' using errcode = '42501';
    end if;
    return;
  end if;

  -- ================= คำขอเบิกใช้งบ / คำขอเพิ่มงบ: ต้องอ้างงบที่เปิดใช้แล้ว =================
  if p_kind in ('request', 'change') then
    owner_id := coalesce(p_budget ->> 'ownerId', '');
    is_owner := owner_id = me;
    is_proxy := 'business.proxy' = any (perms) and btrim(coalesce(p_budget ->> 'department', '')) <> '' and btrim(p_budget ->> 'department') = any (u.departments);
    req_ok := is_owner or is_proxy;   -- เจ้าของงบ หรือธุรการที่ดูแลหน่วยงานนั้น
  end if;

  -- ================= คำขอเบิกใช้งบ =================
  if p_kind = 'request' then
    use_type := coalesce(p_new ->> 'useType', '');
    st_n := coalesce(p_new ->> 'status', '');
    rule2 := coalesce(p_new ->> 'cutRule', '') = '2';
    new_cuts := case when jsonb_typeof(p_new -> 'cuts') = 'array' then p_new -> 'cuts' else '[]'::jsonb end;

    if is_new then
      if st_n not in ('pending', 'memo') then
        raise exception 'สร้างคำขอเบิกด้วยสถานะ "%" ไม่ได้ — ต้องเป็นรอตรวจ (อนุมัติโดยผู้คุมงบเท่านั้น)', st_n using errcode = '42501';
      end if;
      if coalesce(p_budget ->> 'state', 'active') <> 'active' then
        raise exception 'ขอเบิกใช้งบได้เฉพาะงบที่เปิดใช้แล้ว (งบที่ปิดงบแล้วต้องให้ผู้คุมงบเปิดงบอีกครั้งก่อน)' using errcode = '42501';
      end if;

      if not (req_ok and can_req) then
        raise exception 'ขอเบิกใช้งบได้เฉพาะเจ้าของงบ หรือธุรการที่ดูแลหน่วยงานของงบนั้น (และต้องมีสิทธิ์ "ขอเบิกใช้งบ" request.create)' using errcode = '42501';
      end if;
      if coalesce(p_new ->> 'requesterId', '') <> owner_id then
        raise exception 'ผู้ขอต้องเป็นเจ้าของงบ (ธุรการทำแทนในนามเจ้าของงบ)' using errcode = '42501';
      end if;
      if jsonb_array_length(new_cuts) > 0 or jsonb_typeof(p_new -> 'advance') = 'object' or jsonb_typeof(p_new -> 'closed') = 'object'
         or coalesce(p_new ->> 'docNo', '') <> '' or p_new ? 'cutRule' then
        raise exception 'คำขอใหม่ต้องไม่มีเลขเอกสาร การตัดงบ หรือเงินทดรอง' using errcode = '42501';
      end if;
      -- v26: ขอเบิกต้องแนบเอกสารประกอบอย่างน้อย 1 ไฟล์
      if jsonb_typeof(p_new -> 'attachments') is distinct from 'array' or jsonb_array_length(p_new -> 'attachments') = 0 then
        raise exception 'ขอเบิกใช้งบต้องแนบเอกสารประกอบอย่างน้อย 1 ไฟล์' using errcode = '42501';
      end if;
      perform public._v2_budget_cap_check(p_budget, null, p_new);
      return;
    end if;

    st_o := coalesce(p_old ->> 'status', '');
    old_cuts := case when jsonb_typeof(p_old -> 'cuts') = 'array' then p_old -> 'cuts' else '[]'::jsonb end;

    -- ใบที่ออกเอกสารแล้ว: ยอด / รายการ / งบ / ผู้ขอ / ประเภทการเบิก แก้ไม่ได้
    if st_o in ('approved', 'closed') and (
         (p_new ->> 'amount') is distinct from (p_old ->> 'amount') or (p_new -> 'lines') is distinct from (p_old -> 'lines')
         or (p_new ->> 'budgetId') is distinct from (p_old ->> 'budgetId') or (p_new ->> 'requesterId') is distinct from (p_old ->> 'requesterId')
         or (p_new ->> 'useType') is distinct from (p_old ->> 'useType')) then
      raise exception 'ใบเบิกที่ออกเอกสารแล้วแก้ยอด / รายการ / ประเภทการเบิกไม่ได้' using errcode = '42501';
    end if;
    if (p_new ->> 'requesterId') is distinct from (p_old ->> 'requesterId') or (p_new ->> 'budgetId') is distinct from (p_old ->> 'budgetId') then
      raise exception 'เปลี่ยนผู้ขอ / งบของคำขอเบิกไม่ได้' using errcode = '42501';
    end if;
    -- เลขกฎการตัดงบ: ตั้งได้ตอนออกเอกสารเท่านั้น
    if (p_new ->> 'cutRule') is distinct from (p_old ->> 'cutRule') and not (st_o = 'pending' and st_n in ('approved', 'closed') and can_decide) then
      raise exception 'กฎการตัดงบกำหนดได้ตอนผู้คุมงบอนุมัติเท่านั้น' using errcode = '42501';
    end if;

    -- การตัดงบเดิมแก้ / ลบไม่ได้ — ยกเว้น PR/PO ที่จัดซื้อคนนั้นบันทึกเอง ก่อนปิดยอด (ใบยังเป็น "ออกเอกสารแล้ว") · เพิ่มได้ตามชนิดและสิทธิ์
    for c in select o from jsonb_array_elements(old_cuts) o where not exists (select 1 from jsonb_array_elements(new_cuts) n where n = o) loop
      if not (coalesce(c ->> 'kind', '') = 'po' and coalesce(c ->> 'by', '') = me and can_po and st_o = 'approved' and st_n = 'approved') then
        raise exception 'รายการตัดงบที่บันทึกแล้วแก้ไข / ลบไม่ได้ (จัดซื้อแก้ / ลบได้เฉพาะ PR/PO ที่ตัวเองบันทึก ก่อนปิดยอด)' using errcode = '42501';
      end if;
    end loop;
    -- รายการที่แก้ (id เดิม): ยังต้องเป็น PO ของคนเดิม ยอดมากกว่า 0
    for c in select n from jsonb_array_elements(new_cuts) n
             where exists (select 1 from jsonb_array_elements(old_cuts) o where o ->> 'id' = n ->> 'id')
               and not exists (select 1 from jsonb_array_elements(old_cuts) o where o = n) loop
      if not (coalesce(c ->> 'kind', '') = 'po' and coalesce(c ->> 'by', '') = me and public._v2_num(c ->> 'amount') > 0) then
        raise exception 'แก้ PR/PO ต้องเป็นรายการ PO ของตัวเอง และยอดมากกว่า 0' using errcode = '42501';
      end if;
    end loop;
    for c in select n from jsonb_array_elements(new_cuts) n where not exists (select 1 from jsonb_array_elements(old_cuts) o where o ->> 'id' = n ->> 'id') loop
      kind_c := coalesce(c ->> 'kind', '');
      if public._v2_num(c ->> 'amount') <= 0 then raise exception 'ยอดตัดงบต้องมากกว่า 0' using errcode = '42501'; end if;
      if kind_c = 'po' then
        if not (use_type = 'prpo' and st_o = 'approved' and can_po) then
          raise exception 'บันทึก PO ได้เฉพาะจัดซื้อ กับใบเบิกแบบ PR/PO ที่ออกเอกสารแล้ว' using errcode = '42501';
        end if;
      elsif kind_c = 'clear' then
        if rule2 then
          -- v25: Business ส่งหลักฐานเคลียร์ (clearing) → ผู้คุมงบตรวจแล้วตัดงบตามยอดที่ Business แจ้ง + ปิดยอด
          if not (use_type = 'advance' and st_o = 'approved' and st_n = 'closed' and can_cut and jsonb_typeof(p_old -> 'advance') = 'object'
                  and coalesce(p_old -> 'clearing' ->> 'status', '') = 'pending') then
            raise exception 'ตัดงบเคลียร์เงินทดรองได้เฉพาะผู้คุมงบ หลัง Business ส่งหลักฐานเคลียร์แล้ว (ตัดงบ = ปิดยอดพร้อมกัน)' using errcode = '42501';
          end if;
          if jsonb_typeof(p_old -> 'clearing' -> 'attachments') is distinct from 'array' or jsonb_array_length(p_old -> 'clearing' -> 'attachments') = 0 then
            raise exception 'ตัดงบเคลียร์เงินทดรองไม่ได้ — Business ยังไม่แนบหลักฐานการเคลียร์' using errcode = '42501';
          end if;
          if abs(public._v2_num(c ->> 'amount') - public._v2_num(p_old -> 'clearing' ->> 'amount')) > 0.005 then
            raise exception 'ยอดตัดงบต้องเท่ากับยอดที่ Business แจ้งเคลียร์ (ไม่ตรง = ส่งกลับให้ Business แก้)' using errcode = '42501';
          end if;
        elsif not (can_cut and st_o = 'approved') then
          raise exception 'บันทึกการเคลียร์เงินทดรอง (ใบก่อนใช้กฎใหม่) ได้เฉพาะผู้คุมงบ' using errcode = '42501';
        end if;
      elsif kind_c in ('reimburse', 'payment') then
        if rule2 then
          if not (st_o = 'pending' and st_n = 'closed' and can_decide and coalesce(c ->> 'auto', '') = 'true' and use_type in ('reimburse', 'direct')) then
            raise exception 'สำรองจ่าย / จ่ายตรง Supplier ตัดงบอัตโนมัติตอนผู้คุมงบอนุมัติเท่านั้น' using errcode = '42501';
          end if;
        elsif not (can_cut and st_o = 'approved') then
          raise exception 'บันทึกการจ่าย (ใบก่อนใช้กฎใหม่) ได้เฉพาะผู้คุมงบ' using errcode = '42501';
        end if;
      else
        raise exception 'ชนิดการตัดงบไม่ถูกต้อง (%)', kind_c using errcode = '42501';
      end if;
    end loop;

    -- เงินทดรอง: ตั้งได้ตอนผู้คุมงบอนุมัติ (กฎใหม่) หรือผู้คุมงบจ่าย (ใบเก่า)
    if coalesce(p_new -> 'advance', 'null'::jsonb) is distinct from coalesce(p_old -> 'advance', 'null'::jsonb) and not (
         (st_o = 'pending' and st_n = 'approved' and can_decide and rule2 and use_type = 'advance')
         or (not rule2 and can_cut and st_o = 'approved')) then
      raise exception 'จ่ายเงินทดรองได้เฉพาะตอนผู้คุมงบอนุมัติ' using errcode = '42501';
    end if;

    -- v25: หลักฐานการเคลียร์เงินทดรอง (clearing) — Business / ธุรการส่ง · ผู้คุมงบตรวจ (อนุมัติ = ตัดงบ + ปิดยอด / ส่งกลับ)
    if coalesce(p_new -> 'clearing', 'null'::jsonb) is distinct from coalesce(p_old -> 'clearing', 'null'::jsonb) then
      cl_o := coalesce(p_old -> 'clearing' ->> 'status', '');
      cl_n := coalesce(p_new -> 'clearing' ->> 'status', '');
      if not (use_type = 'advance' and rule2 and st_o = 'approved' and jsonb_typeof(p_old -> 'advance') = 'object') then
        raise exception 'หลักฐานเคลียร์เงินทดรองบันทึกได้เฉพาะใบเงินทดรองที่ผู้คุมงบอนุมัติแล้ว (ยังไม่ปิดยอด)' using errcode = '42501';
      end if;
      if cl_n = 'pending' and cl_o in ('', 'returned') then
        -- Business / ธุรการ ส่ง (ครั้งแรก หรือส่งใหม่หลังถูกส่งกลับ) — ต้องมียอด + แนบหลักฐาน
        if not (st_n = 'approved' and can_req and (me = coalesce(p_old ->> 'requesterId', '') or is_owner or is_proxy)) then
          raise exception 'ส่งหลักฐานเคลียร์เงินทดรองได้เฉพาะผู้ขอ (Business) หรือธุรการ' using errcode = '42501';
        end if;
        if public._v2_num(p_new -> 'clearing' ->> 'amount') <= 0 then
          raise exception 'ระบุยอดที่ใช้จริงในการเคลียร์เงินทดรอง (ต้องมากกว่า 0)' using errcode = '42501';
        end if;
        if jsonb_typeof(p_new -> 'clearing' -> 'attachments') is distinct from 'array' or jsonb_array_length(p_new -> 'clearing' -> 'attachments') = 0 then
          raise exception 'ต้องแนบหลักฐานการเคลียร์เงินทดรองอย่างน้อย 1 ไฟล์ก่อนส่งให้ผู้คุมงบตรวจ' using errcode = '42501';
        end if;
      elsif cl_n = 'returned' and cl_o = 'pending' then
        -- ผู้คุมงบส่งกลับ — ต้องมีเหตุผล
        if not (st_n = 'approved' and can_cut) then
          raise exception 'ส่งกลับหลักฐานเคลียร์เงินทดรองได้เฉพาะผู้คุมงบ' using errcode = '42501';
        end if;
        if btrim(coalesce(p_new -> 'clearing' ->> 'returnReason', '')) = '' then
          raise exception 'ส่งกลับหลักฐานเคลียร์ต้องระบุเหตุผล' using errcode = '42501';
        end if;
      elsif cl_n = 'approved' and cl_o = 'pending' then
        -- ผู้คุมงบตรวจผ่าน — ต้องปิดยอดพร้อมตัดงบในครั้งเดียวกัน
        if not (st_n = 'closed' and can_cut) then
          raise exception 'ตรวจหลักฐานเคลียร์ผ่านได้เฉพาะผู้คุมงบ (ตัดงบ + ปิดยอดพร้อมกัน)' using errcode = '42501';
        end if;
      else
        raise exception 'เปลี่ยนสถานะหลักฐานเคลียร์เงินทดรองจาก "%" เป็น "%" ไม่ได้ — ไม่ถูกขั้นตอน', cl_o, cl_n using errcode = '42501';
      end if;
    end if;

    -- สถานะ
    if st_o is distinct from st_n and st_o in ('memo', 'pending', 'rejected', 'approved', 'closed', 'cancelled') then
      if st_o = 'pending' and st_n = 'approved' and rule2 and use_type = 'advance' and jsonb_typeof(p_new -> 'advance') is distinct from 'object' then
        raise exception 'อนุมัติเงินทดรองต้องบันทึกการจ่ายเงินทดรองพร้อมกัน (ผู้คุมงบอนุมัติ = จ่ายเงินทดรอง)' using errcode = '42501';
      end if;
      if st_o = 'pending' and st_n = 'closed' and not exists (select 1 from jsonb_array_elements(new_cuts) n where coalesce(n ->> 'auto', '') = 'true') then
        raise exception 'ปิดยอดทันทีตอนอนุมัติต้องมีรายการตัดงบอัตโนมัติ' using errcode = '42501';
      end if;
      if st_o = 'approved' and st_n = 'closed' and jsonb_array_length(new_cuts) = 0 then
        raise exception 'ปิดยอดไม่ได้ — ยังไม่มีรายการตัดงบ (PO / เคลียร์ / จ่ายเงิน)' using errcode = '42501';
      end if;
      if not (
        (st_o = 'pending' and st_n in ('approved', 'rejected') and can_decide)
        -- ผู้คุมงบอนุมัติ สำรองจ่าย / จ่ายตรง → ตัดงบ + ปิดยอดทันที (กฎตัดงบใหม่)
        or (st_o = 'pending' and st_n = 'closed' and can_decide and rule2 and use_type in ('reimburse', 'direct'))
        or (st_o in ('rejected', 'memo') and st_n = 'pending' and (can_req and (me = coalesce(p_old ->> 'requesterId', '') or is_owner or is_proxy)))
        or (st_o = 'pending' and st_n = 'memo' and (can_req and (me = coalesce(p_old ->> 'requesterId', '') or is_owner or is_proxy)))
        or (st_o in ('memo', 'pending', 'rejected') and st_n = 'cancelled' and ((can_req and (me = coalesce(p_old ->> 'requesterId', '') or is_owner or is_proxy)) or can_decide))   -- ใบที่ออกเอกสารแล้ว (approved) ยกเลิกไม่ได้
        -- ปิดยอด: PR/PO = ผู้คุมงบ (หรือจัดซื้อ) · เงินทดรอง (กฎใหม่) = ผู้คุมงบตรวจหลักฐานเคลียร์ที่ Business ส่งแล้วตัดงบ + ปิดพร้อมกัน · ใบเก่า = ผู้คุมงบ
        or (st_o = 'approved' and st_n = 'closed' and use_type = 'prpo' and (can_cut or can_po))
        or (st_o = 'approved' and st_n = 'closed' and use_type = 'advance' and rule2 and can_cut
            and coalesce(p_old -> 'clearing' ->> 'status', '') = 'pending' and coalesce(p_new -> 'clearing' ->> 'status', '') = 'approved'
            and exists (select 1 from jsonb_array_elements(new_cuts) n where n ->> 'kind' = 'clear'))
        or (st_o = 'approved' and st_n = 'closed' and not rule2 and (can_cut or can_po))
      ) then
        raise exception 'เปลี่ยนสถานะใบเบิกจาก "%" เป็น "%" ไม่ได้ — ไม่ถูกขั้นตอน หรือไม่มีสิทธิ์', st_o, st_n using errcode = '42501';
      end if;
    end if;
    -- v26: ส่งใหม่หลังถูกส่งกลับ ต้องมีเอกสารประกอบ
    if st_o = 'rejected' and st_n = 'pending'
       and (jsonb_typeof(p_new -> 'attachments') is distinct from 'array' or jsonb_array_length(p_new -> 'attachments') = 0) then
      raise exception 'ขอเบิกใช้งบต้องแนบเอกสารประกอบอย่างน้อย 1 ไฟล์' using errcode = '42501';
    end if;
    perform public._v2_budget_cap_check(p_budget, p_old, p_new);
    return;
  end if;

  -- ================= คำขอเพิ่มงบ =================
  if p_kind = 'change' then
    st_n := coalesce(p_new ->> 'state', '');
    if is_new then
      -- v32: ผู้คุมงบ (budget.adjust) เพิ่มงบโดยตรงที่หน้าปรับปรุงงบ — สร้างเป็น "เพิ่มงบแล้ว" ทันที (direct = true · ระบุเหตุผล)
      if st_n = 'approved' and coalesce(p_new ->> 'direct', '') = 'true' then
        if not can_adjust then
          raise exception 'เพิ่มงบโดยตรงได้เฉพาะผู้คุมงบ (สิทธิ์ปรับปรุงงบ)' using errcode = '42501';
        end if;
        if btrim(coalesce(p_new ->> 'reason', '')) = '' then
          raise exception 'เพิ่มงบต้องระบุเหตุผล' using errcode = '42501';
        end if;
        -- v40: เพิ่มงบโดยตรงต้องแนบเอกสารประกอบอย่างน้อย 1 ไฟล์ (ไม่ใช่แค่เหตุผล)
        if jsonb_typeof(p_new -> 'attachments') is distinct from 'array' or jsonb_array_length(p_new -> 'attachments') = 0 then
          raise exception 'เพิ่มงบต้องแนบเอกสารประกอบอย่างน้อย 1 ไฟล์' using errcode = '42501';
        end if;
      elsif st_n not in ('draft', 'review') then
        raise exception 'สร้างคำขอเพิ่มงบด้วยสถานะ "%" ไม่ได้', st_n using errcode = '42501';
      end if;
      -- v40: ส่งคำขอเพิ่มงบให้ผู้คุมงบตรวจ (สร้างเป็น review ตรงๆ) ต้องมีเอกสารแนบ
      if st_n = 'review' and (jsonb_typeof(p_new -> 'attachments') is distinct from 'array' or jsonb_array_length(p_new -> 'attachments') = 0) then
        raise exception 'ส่งคำขอเพิ่มงบต้องแนบเอกสารอย่างน้อย 1 ไฟล์' using errcode = '42501';
      end if;
      if coalesce(p_budget ->> 'state', 'active') <> 'active' then
        raise exception 'ขอเพิ่มงบได้เฉพาะงบที่เปิดใช้แล้ว (งบที่ปิดงบแล้วต้องให้ผู้คุมงบเปิดงบอีกครั้งก่อน)' using errcode = '42501';
      end if;

      if not ((req_ok and can_req) or can_verify or (st_n = 'approved' and can_adjust)) then   -- v29: ผู้คุมงบบันทึกแทนหน่วยงานได้ (หน่วยงานแจ้งผลที่อนุมัติแล้วมาทางผู้คุมงบ)
        raise exception 'ขอเพิ่มงบได้เฉพาะเจ้าของงบ ธุรการที่ดูแลหน่วยงานของงบนั้น หรือผู้คุมงบ' using errcode = '42501';
      end if;
      return;
    end if;
    st_o := coalesce(p_old ->> 'state', '');
    if st_o = 'approved' and ((p_new -> 'lines') is distinct from (p_old -> 'lines') or (p_new ->> 'budgetId') is distinct from (p_old ->> 'budgetId')) then
      raise exception 'คำขอเพิ่มงบที่ยืนยันแล้วแก้ไม่ได้' using errcode = '42501';
    end if;
    if st_o is distinct from st_n and st_o in ('draft', 'review', 'returned', 'approved', 'cancelled') then
      if not (
        (st_o in ('draft', 'returned') and st_n = 'review' and ((req_ok and can_req) or can_verify))
        or (st_o = 'review' and st_n in ('approved', 'returned') and can_verify)
        or (st_o in ('draft', 'returned') and st_n = 'cancelled' and ((req_ok and can_req) or can_verify))   -- ยกเลิกได้เฉพาะร่าง / ส่งกลับ (ตอนรอตรวจ ผู้คุมงบใช้ "ส่งกลับ")
      ) then
        raise exception 'เปลี่ยนสถานะคำขอเพิ่มงบจาก "%" เป็น "%" ไม่ได้ — ไม่ถูกขั้นตอน หรือไม่มีสิทธิ์', st_o, st_n using errcode = '42501';
      end if;
    end if;
    -- v40: ส่งคำขอเพิ่มงบให้ผู้คุมงบตรวจ (ร่าง / ส่งกลับ → รอตรวจ) ต้องมีเอกสารแนบอย่างน้อย 1 ไฟล์
    if st_o in ('draft', 'returned') and st_n = 'review'
       and (jsonb_typeof(p_new -> 'attachments') is distinct from 'array' or jsonb_array_length(p_new -> 'attachments') = 0) then
      raise exception 'ส่งคำขอเพิ่มงบต้องแนบเอกสารอย่างน้อย 1 ไฟล์' using errcode = '42501';
    end if;
    return;
  end if;
end $$;

-- ---------------------------------------------------------------- บันทึก

/**
 * บันทึกเอกสาร (และ Log) เป็นชุดเดียว — สำเร็จทั้งชุดหรือไม่เลย
 *   p_docs = [{ kind, id, version (ที่เบราว์เซอร์รู้ — 0 = เอกสารใหม่), data, deleted? }]
 *   p_log  = [{ action, ref, detail, company?, ownerId? }]
 * คืน { docs: [{kind,id,version}], tokens: {token: เลขที่จริง}, log: [{id,at,by,action,ref,detail}] }
 * ข้อผิดพลาด: 'CONFLICT: kind/id' = มีผู้อื่นแก้ไปก่อน · 42501 = ไม่มีสิทธิ์
 */
create or replace function public.v2_save_docs(p_docs jsonb, p_log jsonb default '[]'::jsonb) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  u public.v2_profiles;
  txt_docs text; txt_log text; tok text; tmap jsonb := '{}'::jsonb; v_key text; v_n integer;
  d jsonb; l jsonb; ex public.v2_docs; v_kind text; v_id text; expected integer; ver integer; is_del boolean;
  comp text; own text; req text; bud text; b public.v2_docs; v_proxy_only boolean; dept text; owner_p public.v2_profiles;
  out_docs jsonb := '[]'::jsonb; out_log jsonb := '[]'::jsonb; rec record; new_id bigint; new_at timestamptz;
begin
  u := public._v2_user();
  if u.id is null then raise exception 'ไม่มีสิทธิ์ใช้งาน (บัญชีถูกปิดหรือไม่พบ)' using errcode = '42501'; end if;
  if jsonb_typeof(coalesce(p_docs, '[]'::jsonb)) <> 'array' or jsonb_typeof(coalesce(p_log, '[]'::jsonb)) <> 'array' then raise exception 'รูปแบบข้อมูลไม่ถูกต้อง'; end if;
  if jsonb_array_length(coalesce(p_docs, '[]')) > 500 or jsonb_array_length(coalesce(p_log, '[]')) > 500 then raise exception 'ส่งข้อมูลครั้งละมากเกินไป'; end if;

  -- 1) ออกเลขที่แทน token (ตัวนับรายคำนำหน้า-ปี · ไม่ซ้ำ ไม่มีช่องว่าง เพราะอยู่ในธุรกรรมเดียวกับการบันทึก)
  txt_docs := coalesce(p_docs, '[]')::text;
  txt_log := coalesce(p_log, '[]')::text;
  for rec in select m[1] as t from regexp_matches(txt_docs || ' ' || txt_log, '(@@NO:[A-Z]{2,10}(?:-[A-Z0-9]{1,12})*-[0-9]{2,4}:[A-Za-z0-9]{4,24}@@)', 'g') as m loop
    tok := rec.t;
    if tmap ? tok then continue; end if;
    v_key := substring(tok from '@@NO:([A-Z]{2,10}(?:-[A-Z0-9]{1,12})*-[0-9]{2,4}):');
    insert into public.v2_counters as c (key, n) values (v_key, 1)
      on conflict (key) do update set n = c.n + 1 returning c.n into v_n;
    -- v37: ปี 2 หลัก (…-26) ลำดับ 3 หลัก (ขยายเป็น 4 หลักเองเมื่อเกิน 999) · token รูปแบบเดิมที่ลงท้ายปี 4 หลัก (…-2026) ยังออกลำดับ 4 หลัก
    tmap := tmap || jsonb_build_object(tok, v_key || '-' || case when length(v_n::text) >= (case when v_key ~ '-[0-9]{4}$' then 4 else 3 end) then v_n::text else lpad(v_n::text, case when v_key ~ '-[0-9]{4}$' then 4 else 3 end, '0') end);
  end loop;
  for rec in select k, v from jsonb_each_text(tmap) as e(k, v) loop
    txt_docs := replace(txt_docs, rec.k, rec.v);
    txt_log := replace(txt_log, rec.k, rec.v);
  end loop;
  p_docs := txt_docs::jsonb;
  p_log := txt_log::jsonb;

  -- ธุรการ (business.proxy) ที่ไม่ได้ดูงานทั้งบริษัทด้วยบทบาทอื่น: ทำแทนได้เฉพาะงบที่เปิดใช้แล้ว สร้างงบเองไม่ได้
  v_proxy_only := 'business.proxy' = any (public._v2_perms(u.roles)) and not public._v2_sees_all(u.roles);

  -- 2) เอกสาร
  -- v28: เพิ่มวงเงินงบที่เปิดใช้แล้วได้เฉพาะจากคำขอเพิ่มงบที่ยืนยัน / โยกจากงบอื่นของบริษัทเดียวกัน (ตรวจรวมทั้งชุด)
  if public._v2_enforce() then perform public._v2_budget_flow_check(p_docs); end if;
  for d in select * from jsonb_array_elements(p_docs) loop
    v_kind := d ->> 'kind';
    v_id := d ->> 'id';
    if v_kind is null or v_kind not in ('budget', 'request', 'change') or coalesce(v_id, '') = '' then raise exception 'ชนิดหรือรหัสเอกสารไม่ถูกต้อง'; end if;
    if not public._v2_can_write(u.roles, v_kind) then raise exception 'ไม่มีสิทธิ์บันทึกเอกสารชนิดนี้ (%)', v_kind using errcode = '42501'; end if;
    is_del := coalesce((d ->> 'deleted')::boolean, false);
    expected := coalesce((d ->> 'version')::integer, 0);
    if not is_del and (d -> 'data' is null or jsonb_typeof(d -> 'data') <> 'object') then raise exception 'ไม่มีข้อมูลเอกสาร'; end if;
    if not is_del and (d -> 'data') ? '_redacted' then raise exception 'เอกสารนี้แสดงแบบสรุปตัวเลข แก้ไข / บันทึกไม่ได้ (%/%)', v_kind, v_id using errcode = '42501'; end if;
    if not is_del and octet_length((d -> 'data')::text) > 8000000 then raise exception 'เอกสารใหญ่เกินไป (เกิน 8 MB) — ลดขนาดไฟล์แนบ'; end if;

    select * into ex from public.v2_docs t0 where t0.kind = v_kind and t0.id = v_id for update;
    if ex.id is not null then
      if ex.version <> expected then raise exception 'CONFLICT: %/%', v_kind, v_id using errcode = '40001'; end if;
      if not ex.deleted and not public._v2_doc_visible(u, v_kind, ex.company, ex.owner_id, ex.requester_id, ex.department) then
        raise exception 'ไม่มีสิทธิ์แก้ไขเอกสารนี้ (%/%)', v_kind, v_id using errcode = '42501';
      end if;
    elsif expected <> 0 then
      raise exception 'CONFLICT: %/%', v_kind, v_id using errcode = '40001';
    end if;

    comp := ''; own := ''; req := ''; bud := ''; dept := '';
    if not is_del then
      if v_kind = 'budget' then
        comp := coalesce(d -> 'data' ->> 'company', '');
        own := coalesce(d -> 'data' ->> 'ownerId', '');
        dept := btrim(coalesce(d -> 'data' ->> 'department', ''));
      elsif v_kind in ('request', 'change') then
        bud := coalesce(d -> 'data' ->> 'budgetId', '');
        select * into b from public.v2_docs t1 where t1.kind = 'budget' and t1.id = bud and not t1.deleted;
        if b.id is null then raise exception 'ไม่พบงบที่อ้างอิง (%)', bud; end if;
        comp := b.company; own := b.owner_id; dept := b.department;
        if v_proxy_only and own <> u.id::text and coalesce(b.data ->> 'state', 'active') not in ('active', 'closed') then
          raise exception 'ธุรการทำรายการได้เฉพาะงบที่เปิดใช้งานแล้ว (%)', bud using errcode = '42501';
        end if;
        if v_kind = 'request' then req := coalesce(d -> 'data' ->> 'requesterId', ''); end if;
      end if;
      if v_kind = 'budget' then
        -- ธุรการสร้างงบไม่ได้ · แก้/ทำรายการได้เฉพาะงบที่เปิดใช้งานแล้ว (ทั้งก่อนและหลังแก้)
        if v_proxy_only and own <> u.id::text then
          if ex.id is null or ex.deleted then raise exception 'ธุรการสร้างงบไม่ได้ — ให้ Business เจ้าของงบสร้างเอง' using errcode = '42501'; end if;
          if coalesce(ex.data ->> 'state', 'active') <> 'active' or coalesce(d -> 'data' ->> 'state', 'active') <> 'active' then
            raise exception 'ธุรการทำรายการได้เฉพาะงบที่เปิดใช้งานแล้ว' using errcode = '42501';
          end if;
        end if;
        -- บริษัท / หน่วยงานของงบ: เจ้าของงบ (Business) เลือกได้เฉพาะที่ Admin ให้สิทธิ์ในหน้าผู้ใช้ (companies / departments) — ว่าง = ข้อมูลเก่า ไม่จำกัด
        --   ตรวจเมื่อสร้างใหม่ หรือเมื่อเปลี่ยนบริษัท / หน่วยงาน / เจ้าของ (งบเดิมที่ไม่ได้แก้ส่วนนี้ไม่ถูกกระทบ) · เจ้าของที่ดูงานทั้งบริษัทได้ (ผู้คุมงบ ฯลฯ) ใช้ขอบเขตบริษัทเดิม
        if own <> '' and (ex.id is null or ex.deleted or ex.owner_id is distinct from own or ex.company is distinct from comp
                          or btrim(coalesce(ex.data ->> 'department', '')) is distinct from dept) then
          select * into owner_p from public.v2_profiles pp where pp.id::text = own;
          if owner_p.id is not null and not public._v2_sees_all(owner_p.roles) then
            if dept <> '' and cardinality(owner_p.departments) > 0 and not (dept = any (owner_p.departments)) then
              raise exception 'หน่วยงานของงบต้องเป็นหน่วยงานที่เจ้าของงบได้รับสิทธิ์ (เจ้าของงบมีสิทธิ์: %)', array_to_string(owner_p.departments, ', ') using errcode = '42501';
            end if;
            if comp <> '' and cardinality(owner_p.companies) > 0 and not (comp = any (owner_p.companies)) then
              raise exception 'บริษัทของงบต้องเป็นบริษัทที่เจ้าของงบได้รับสิทธิ์ (เจ้าของงบมีสิทธิ์: %)', array_to_string(owner_p.companies, ', ') using errcode = '42501';
            end if;
          end if;
        end if;
        -- ธุรการ (business.proxy) เป็นเจ้าของงบไม่ได้
        if own <> '' and exists (select 1 from public.v2_profiles pp where pp.id::text = own and 'business.proxy' = any (public._v2_perms(pp.roles))) then
          raise exception 'ธุรการเป็นเจ้าของงบไม่ได้ — เลือก Business เจ้าของงบ' using errcode = '42501';
        end if;
        -- ธุรการเปลี่ยนสถานะงบไปขั้นอนุมัติ / เปิดใช้ไม่ได้ (ทั้งสร้างใหม่และแก้ของเดิม) — สถานะเดิมที่ไม่เปลี่ยนแก้ข้อมูลอื่นได้
        if 'business.proxy' = any (public._v2_perms(u.roles))
           and coalesce(d -> 'data' ->> 'state', '') in ('pending_open', 'open_review', 'open_returned', 'active')
           and coalesce(d -> 'data' ->> 'state', '') is distinct from (case when ex.id is not null and not ex.deleted then coalesce(ex.data ->> 'state', '') end) then
          raise exception 'ธุรการอนุมัติหรือเปิดใช้งบไม่ได้ — เปิดใช้งบครั้งแรกต้องเป็น Business เจ้าของงบ' using errcode = '42501';
        end if;
      end if;
      if not public._v2_doc_visible(u, v_kind, comp, own, req, dept) then
        raise exception 'ไม่มีสิทธิ์บันทึกเอกสารนี้ (นอกขอบเขตบริษัท/เจ้าของ) (%/%)', v_kind, v_id using errcode = '42501';
      end if;
      -- ใบเบิกใหม่: เจ้าของงบสร้างในนามคนอื่นไม่ได้ (สิทธิ์ของเจ้าของงบปัจจุบันใช้กับใบเดิมของงบ — เช่นหลังโอนงบ)
      if v_kind = 'request' and (ex.id is null or ex.deleted) and req <> u.id::text
         and not (public._v2_sees_all(u.roles) and public._v2_company_ok(u, comp))
         and not ('business.proxy' = any (public._v2_perms(u.roles)) and dept <> '' and dept = any (u.departments)) then
        raise exception 'ไม่มีสิทธิ์บันทึกเอกสารนี้ (นอกขอบเขตบริษัท/เจ้าของ) (%/%)', v_kind, v_id using errcode = '42501';
      end if;
    elsif ex.id is null then
      raise exception 'ลบเอกสารที่ไม่มีอยู่';
    else
      comp := ex.company; own := ex.owner_id; req := ex.requester_id; bud := ex.budget_id; dept := ex.department;
    end if;

    -- v26: ใบเบิกของงบเดียวกันบันทึกทีละใบ (กันหลายคนขอพร้อมกันจนยอดรวมเกินวงเงินงบ)
    if v_kind = 'request' and not is_del and coalesce(bud, '') <> '' then
      perform pg_advisory_xact_lock(hashtext('v2budget:' || bud));
    elsif v_kind = 'budget' and not is_del and ex.id is not null then
      perform pg_advisory_xact_lock(hashtext('v2budget:' || v_id));   -- v27: ลด / โยกงบกับขอเบิกพร้อมกันไม่ได้
    end if;
    -- กฎธุรกิจ (สถานะ / GL / เงินทดรอง-การตัดงบ / เอกสารที่อนุมัติแล้ว) — ปิดฉุกเฉินได้ที่ v2_settings.enforce_rules
    if public._v2_enforce() then
      perform public._v2_check_doc(u, v_kind,
        case when ex.id is null or ex.deleted then null else ex.data end,
        case when is_del then null else d -> 'data' end,
        case when not is_del and v_kind in ('request', 'change') then b.data end);
      -- v27: ลด / โยกงบออกของงบที่เปิดใช้แล้ว ต้องไม่ต่ำกว่ายอดที่จอง + ตัดงบ / วงเงิน Item ย่อย
      if v_kind = 'budget' and not is_del and ex.id is not null and not ex.deleted then
        perform public._v2_budget_shrink_check(v_id, ex.data, d -> 'data');
      end if;
      -- v31: รหัสโครงการไม่ซ้ำกันทั้งระบบ
      if v_kind = 'budget' and not is_del then
        perform public._v2_budget_code_check(v_id, case when ex.id is null or ex.deleted then null else ex.data end, d -> 'data');
      end if;
    end if;

    ver := expected + 1;
    insert into public.v2_docs as t (kind, id, company, owner_id, requester_id, budget_id, department, data, version, deleted, updated_at, updated_by)
      values (v_kind, v_id, comp, own, req, bud, dept, case when is_del then '{}'::jsonb else d -> 'data' end, ver, is_del, clock_timestamp(), u.id)
    on conflict (kind, id) do update set company = excluded.company, owner_id = excluded.owner_id, requester_id = excluded.requester_id, department = excluded.department,
      budget_id = excluded.budget_id, data = excluded.data, version = excluded.version, deleted = excluded.deleted,
      updated_at = excluded.updated_at, updated_by = excluded.updated_by;
    if v_kind = 'budget' and not is_del and ex.id is not null and not ex.deleted
       and (ex.owner_id is distinct from own or ex.department is distinct from dept or ex.company is distinct from comp) then
      -- ใบเบิก / คำขอเพิ่มงบย้ายตามงบ (เจ้าของ / หน่วยงาน / บริษัท) — ใครเห็นใบเบิกเดิมก็เปลี่ยนตามงบ
      update public.v2_docs set owner_id = own, department = dept, company = comp, updated_at = clock_timestamp()
       where budget_id = v_id and kind in ('request', 'change');
    end if;
    out_docs := out_docs || jsonb_build_object('kind', v_kind, 'id', v_id, 'version', ver);
  end loop;

  -- 3) Log (ผู้ทำ = ผู้ล็อกอิน เสมอ — ไม่เชื่อค่าจากเบราว์เซอร์)
  for l in select * from jsonb_array_elements(p_log) loop
    insert into public.v2_log (by_id, action, ref, detail, company, owner_id)
      values (u.id, left(coalesce(l ->> 'action', ''), 300), left(coalesce(l ->> 'ref', ''), 300), left(coalesce(l ->> 'detail', ''), 2000),
              left(coalesce(l ->> 'company', ''), 50), left(coalesce(l ->> 'ownerId', ''), 100))
      returning id, at into new_id, new_at;
    out_log := out_log || jsonb_build_object('id', new_id, 'at', new_at, 'by', u.id, 'action', left(coalesce(l ->> 'action', ''), 300),
      'ref', left(coalesce(l ->> 'ref', ''), 300), 'detail', left(coalesce(l ->> 'detail', ''), 2000));
  end loop;

  return jsonb_build_object('docs', out_docs, 'tokens', tmap, 'log', out_log);
end $$;

-- ---------------------------------------------------------------- โหลด

/**
 * โหลดเอกสารที่ผู้ใช้มองเห็น · p_since = null → โหลดทั้งหมด · มีค่า → เฉพาะที่เปลี่ยนตั้งแต่เวลานั้น (ย้อนหลัง 2 นาทีกันพลาด) รวมเอกสารที่ถูกลบ
 * คืน { now, full, docs: [{kind,id,version,deleted,data}], log: [{id,at,by,action,ref,detail}] }
 */
create or replace function public.v2_load(p_since timestamptz default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare u public.v2_profiles; since timestamptz; docs jsonb; lg jsonb; lim boolean; can_po boolean;
begin
  u := public._v2_user();
  if u.id is null then raise exception 'ไม่มีสิทธิ์ใช้งาน (บัญชีถูกปิดหรือไม่พบ)' using errcode = '42501'; end if;
  since := case when p_since is null then null else p_since - interval '2 minutes' end;
  lim := public._v2_summary_viewer(u);
  can_po := 'po.record' = any (public._v2_perms(u.roles));
  select coalesce(jsonb_agg(jsonb_build_object('kind', x.kind, 'id', x.id, 'version', x.version, 'deleted', x.deleted,
           'data', case when lim and x.kind = 'request' and x.requester_id <> u.id::text and x.owner_id <> u.id::text
                         and not (can_po and coalesce(x.data ->> 'useType', '') = 'prpo' and coalesce(x.data ->> 'status', '') in ('approved', 'closed'))
                        then public._v2_redact_request(x.data) else x.data end) order by x.updated_at), '[]'::jsonb)
    into docs
    from public.v2_docs x
    where (case when since is null then not x.deleted else x.updated_at >= since end)
      and public._v2_doc_readable(u, x.kind, x.company, x.owner_id, x.requester_id, x.department, x.data)
      and not (lim and x.kind = 'change' and x.owner_id <> u.id::text);
  select coalesce(jsonb_agg(jsonb_build_object('id', y.id, 'at', y.at, 'by', y.by_id, 'action', y.action, 'ref', y.ref, 'detail', y.detail) order by y.id), '[]'::jsonb)
    into lg
    from (select * from public.v2_log z
          where (since is null or z.at >= since) and public._v2_log_visible(u, z.by_id, z.owner_id)
          order by z.id desc limit 1000) y;
  return jsonb_build_object('now', clock_timestamp(), 'full', p_since is null, 'docs', docs, 'log', lg);
end $$;

-- ---------------------------------------------------------------- ย้ายใบเบิกเก่าเข้ากฎตัดงบใหม่ (cutRule 2)
/**
 * ใบเบิกที่ออกเอกสารแล้วแต่ยังไม่ปิดยอด และออกก่อนกฎตัดงบใหม่ (ยังไม่มี cutRule) → ย้ายเข้ากฎใหม่:
 *   สำรองจ่าย / จ่ายตรง = ตัดงบเต็มยอดที่อนุมัติ (ถ้ายังไม่มีการตัดงบเลย) แล้วปิดยอด · ถ้ามีการตัดงบบางส่วนแล้ว ปิดยอดด้วยยอดที่ตัดไปแล้ว
 *   เงินทดรอง = ถือว่าจ่ายเงินทดรองแล้ว (ถ้ายังไม่มี) รอ Business / ธุรการเคลียร์ · ถ้าเคลียร์ไปแล้ว ปิดยอด
 *   PR/PO = ถ้ามี PO แล้ว ปิดยอด · ถ้ายังไม่มี รอจัดซื้อบันทึก PO
 * รันซ้ำได้ (แตะเฉพาะใบที่ยังไม่มี cutRule)
 */
create or replace function public._v2_migrate_cut_rule() returns integer
language plpgsql volatile security definer set search_path = public as $$
declare
  r record; d jsonb; cuts jsonb; ut text; amt numeric; actual numeric; by_t text; at_t text; n integer := 0; do_close boolean; note_t text;
begin
  at_t := to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  for r in select * from public.v2_docs where kind = 'request' and not deleted and data ->> 'status' = 'approved' and not (data ? 'cutRule') for update loop
    d := r.data;
    ut := coalesce(nullif(d ->> 'useType', ''), 'direct');
    cuts := case when jsonb_typeof(d -> 'cuts') = 'array' then d -> 'cuts' else '[]'::jsonb end;
    amt := public._v2_num(d ->> 'amount');
    by_t := coalesce(r.updated_by::text, '');
    do_close := false;
    note_t := 'ย้ายเข้ากฎตัดงบใหม่';
    d := d || jsonb_build_object('cutRule', 2);
    if ut in ('reimburse', 'direct') then
      if jsonb_array_length(cuts) = 0 then
        cuts := jsonb_build_array(jsonb_build_object('id', 'mig-' || r.id, 'kind', case when ut = 'direct' then 'payment' else 'reimburse' end,
          'date', left(at_t, 10), 'amount', amt, 'note', 'ย้ายเข้ากฎตัดงบใหม่: ตัดงบเต็มยอดที่อนุมัติ', 'by', by_t, 'at', at_t,
          'attachments', '[]'::jsonb, 'asset', 0, 'expense', 0, 'auto', true));
      end if;
      do_close := true;
    elsif ut = 'advance' then
      if jsonb_typeof(d -> 'advance') is distinct from 'object' then
        d := d || jsonb_build_object('advance', jsonb_build_object('date', left(at_t, 10), 'amount', amt, 'by', by_t, 'at', at_t, 'auto', true));
      end if;
      do_close := exists (select 1 from jsonb_array_elements(cuts) c where c ->> 'kind' = 'clear');
    elsif ut = 'prpo' then
      do_close := exists (select 1 from jsonb_array_elements(cuts) c where c ->> 'kind' = 'po');
    end if;
    d := d || jsonb_build_object('cuts', cuts);
    if do_close then
      select coalesce(sum(public._v2_num(c ->> 'amount')), 0) into actual from jsonb_array_elements(cuts) c;
      d := d || jsonb_build_object('status', 'closed', 'closed', jsonb_build_object('at', at_t, 'by', by_t, 'actual', actual,
        'returned', greatest(0, amt - actual), 'over', greatest(0, actual - amt), 'note', note_t));
    end if;
    d := jsonb_set(d, '{events}', coalesce(case when jsonb_typeof(d -> 'events') = 'array' then d -> 'events' end, '[]'::jsonb)
      || jsonb_build_array(jsonb_build_object('at', at_t, 'by', by_t, 'action', case when do_close then 'ย้ายเข้ากฎตัดงบใหม่ และปิดยอด (ระบบ)' else 'ย้ายเข้ากฎตัดงบใหม่ (ระบบ)' end, 'note', '')));
    update public.v2_docs set data = d, version = version + 1, updated_at = clock_timestamp() where kind = r.kind and id = r.id;
    n := n + 1;
  end loop;
  return n;
end $$;
select public._v2_migrate_cut_rule();

-- ---------------------------------------------------------------- สิทธิ์เรียกฟังก์ชัน

revoke all on function public._v2_sees_all(text[]), public._v2_company_ok(public.v2_profiles, text),
  public._v2_doc_visible(public.v2_profiles, text, text, text, text, text), public._v2_doc_readable(public.v2_profiles, text, text, text, text, text, jsonb), public._v2_summary_viewer(public.v2_profiles), public._v2_redact_request(jsonb), public._v2_can_write(text[], text),
  public._v2_log_visible(public.v2_profiles, uuid, text), public._v2_enforce(), public._v2_num(text), public._v2_ledger_total(jsonb), public._v2_items_nogl(jsonb), public._v2_cashflow_past_changed(jsonb, jsonb), public._v2_cashflow_sum(jsonb),
  public._v2_check_doc(public.v2_profiles, text, jsonb, jsonb, jsonb), public._v2_req_committed(jsonb), public._v2_budget_cap_check(jsonb, jsonb, jsonb), public._v2_budget_shrink_check(text, jsonb, jsonb), public._v2_budget_flow_check(jsonb), public._v2_budget_code_check(text, jsonb, jsonb), public._v2_migrate_cut_rule() from public, anon, authenticated;
/**
 * ข้อมูลสำหรับส่งออก Excel (สิทธิ์ data.export): ทุกบทบาทที่มีสิทธิ์นี้ได้ข้อมูลเต็มเหมือนผู้คุมงบ — ใบเบิกไม่ถูกย่อเป็นแบบสรุปตัวเลข + มีคำขอเพิ่มงบ
 * ขอบเขต = เอกสารที่อ่านได้ตามปกติ + เอกสารทุกใบของบริษัทที่มีสิทธิ์ (Admin ทุกบริษัท) · งบร่างที่ยังไม่ส่ง / งบที่ยกเลิกทั้งที่ไม่เคยส่ง เห็นเฉพาะเจ้าของ (เหมือนผู้คุมงบ)
 * ใช้เฉพาะตอนส่งออก — การเปิดดูในเว็บยังตามสิทธิ์เดิม (v2_load)
 */
create or replace function public.v2_export_load() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare u public.v2_profiles; docs jsonb;
begin
  u := public._v2_user();
  if u.id is null then raise exception 'ไม่มีสิทธิ์ใช้งาน (บัญชีถูกปิดหรือไม่พบ)' using errcode = '42501'; end if;
  if not ('data.export' = any (public._v2_perms(u.roles))) then raise exception 'ไม่มีสิทธิ์ส่งออกข้อมูล' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('kind', x.kind, 'id', x.id, 'version', x.version, 'data', x.data) order by x.updated_at), '[]'::jsonb)
    into docs
    from public.v2_docs x
    where not x.deleted
      and (public._v2_doc_readable(u, x.kind, x.company, x.owner_id, x.requester_id, x.department, x.data)
           or (public._v2_company_ok(u, x.company)
               and (x.kind <> 'budget'
                    or not (coalesce(x.data ->> 'state', 'active') = 'draft'
                            or (coalesce(x.data ->> 'state', 'active') = 'cancelled' and coalesce(x.data ->> 'submittedAt', '') = '' and coalesce(x.data ->> 'setup', '') <> 'true')))));
  return jsonb_build_object('docs', docs);
end $$;

revoke all on function public.v2_export_load() from public, anon, authenticated;
grant execute on function public.v2_export_load() to authenticated;

/**
 * v36: ข้อมูลหน้า "สรุปการใช้งบประมาณ" — งบที่เปิดใช้แล้ว / ปิดงบ + ใบเบิกของงบเหล่านั้น (สำหรับยอดใช้แล้ว และรายการดำเนินการของงบ)
 *   ขอบเขต = งบที่อ่านได้ตามปกติ (v2_load) + Business (ขอเบิก / สร้างงบได้) เห็นทุกงบของ "หน่วยงาน" ที่ตัวเองมีสิทธิ์ (ไม่ผูกกับเจ้าของงบ)
 *   ใบเบิก: ของตัวเอง (ผู้ขอ / เจ้าของงบ) = ใบเต็ม · ผู้ดูแบบสรุป = ตัวเลขอย่างเดียว (เหมือน v2_load) · ที่เหลือ = ตัวเลข + เลขที่ / วัตถุประสงค์
 *   ใช้เฉพาะหน้าสรุป (ดูอย่างเดียว) — หน้าอื่นยังตามสิทธิ์เดิม · บันทึก / แก้ไขยังตาม _v2_doc_visible
 */
create or replace function public.v2_summary_load() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare u public.v2_profiles; docs jsonb; lim boolean; biz boolean;
begin
  u := public._v2_user();
  if u.id is null then raise exception 'ไม่มีสิทธิ์ใช้งาน (บัญชีถูกปิดหรือไม่พบ)' using errcode = '42501'; end if;
  lim := public._v2_summary_viewer(u);
  biz := public._v2_perms(u.roles) && array['request.create', 'budget.create'];
  with bud as (
    select x.id, x.version, x.data
      from public.v2_docs x
     where x.kind = 'budget' and not x.deleted
       and coalesce(x.data ->> 'state', 'active') in ('active', 'closed')
       and (public._v2_doc_readable(u, x.kind, x.company, x.owner_id, x.requester_id, x.department, x.data)
            or (biz and x.department <> '' and x.department = any (u.departments)))
  ), req as (
    select x.id, x.version, x.requester_id, x.owner_id, x.data
      from public.v2_docs x
     where x.kind = 'request' and not x.deleted
       and x.budget_id in (select bud.id from bud)
  )
  select coalesce(jsonb_agg(d), '[]'::jsonb) into docs from (
    select jsonb_build_object('kind', 'budget', 'id', bud.id, 'version', bud.version, 'data', bud.data) as d from bud
    union all
    select jsonb_build_object('kind', 'request', 'id', req.id, 'version', req.version,
             'data', case when req.requester_id = u.id::text or req.owner_id = u.id::text then req.data
                          when lim then public._v2_redact_request(req.data)
                          else public._v2_redact_request(req.data) || jsonb_build_object('no', req.data -> 'no', 'docNo', req.data -> 'docNo', 'purpose', req.data -> 'purpose') end)
      from req
  ) s;
  return jsonb_build_object('docs', docs);
end $$;

revoke all on function public.v2_summary_load() from public, anon, authenticated;
grant execute on function public.v2_summary_load() to authenticated;

revoke all on function public.v2_save_docs(jsonb, jsonb), public.v2_load(timestamptz) from public, anon, authenticated;
grant execute on function public.v2_save_docs(jsonb, jsonb), public.v2_load(timestamptz) to authenticated;

-- ---------------------------------------------------------------- เลขเวอร์ชันของสคีมา (หน้าเว็บตรวจว่าฐานข้อมูลอัปเดตตรงกับเว็บไหม)
-- เพิ่มเลขนี้ทุกครั้งที่แก้ schema ที่หน้าเว็บต้องพึ่งพา และแก้ SCHEMA_VERSION ใน js/app.js ให้เท่ากัน (ตรวจด้วย supabase/tests/check_schema.js)
create or replace function public.v2_schema_version() returns integer
language sql immutable set search_path = public as $$ select 40 $$;
revoke all on function public.v2_schema_version() from public, anon;
grant execute on function public.v2_schema_version() to authenticated;
