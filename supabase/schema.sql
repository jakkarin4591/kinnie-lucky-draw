-- ฐานข้อมูลของเว็บจับสลากปีใหม่ (Supabase)
-- ตารางอยู่ใน schema "private" ซึ่งหน้าเว็บเข้าถึงตรงไม่ได้ ทุกอย่างต้องผ่านฟังก์ชัน draw_* ด้านล่าง

create extension if not exists pgcrypto with schema extensions;
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table private.settings (
  id boolean primary key default true check (id),
  title text not null default 'จับสลากปีใหม่ Kinnie Food',
  total integer not null default 195 check (total > 0),
  is_open boolean not null default true,
  code_label text not null default 'รหัสพนักงาน',
  password_hash text
);
insert into private.settings default values;

create table private.branches (
  position integer generated always as identity primary key,
  name text not null unique
);
insert into private.branches (name) values
  ('ออลซีซั่น'), ('พหลโยธิน'), ('ศุภาลัย'), ('สรรพากร'), ('วังน้อย'),
  ('วชิระ'), ('จามจุรี'), ('OCC'), ('เดอะสตรีท'), ('ราชวิถี'),
  ('YWCA'), ('ทศมินทร์'), ('กรุงศรีพระราม3'), ('กรุงศรีเพลินจิต'), ('O-nes'),
  ('รัฐสภา'), ('ธรรมศาสตร์'), ('One Bangkok'), ('เสริมมิตร');

-- primary key กันเบอร์ซ้ำ และ unique กันคนเดียวเลือกสองเบอร์ แม้กดพร้อมกัน
create table private.picks (
  number integer constraint picks_number_key primary key,
  name text not null,
  code text not null constraint picks_code_key unique,
  branch text not null,
  token text not null,
  picked_at timestamptz not null default now()
);

create table private.cancelled_picks (
  id bigint generated always as identity primary key,
  number integer not null,
  name text not null,
  code text not null,
  branch text not null,
  picked_at timestamptz not null,
  cancelled_at timestamptz not null default now()
);

alter table private.settings enable row level security;
alter table private.branches enable row level security;
alter table private.picks enable row level security;
alter table private.cancelled_picks enable row level security;

create function private.fail(code text, message text) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('ok', false, 'code', code, 'message', message);
$$;

create function private.clean(value text, max_length integer) returns text
language sql immutable set search_path = '' as $$
  select left(btrim(regexp_replace(coalesce(value, ''), '\s+', ' ', 'g')), max_length);
$$;

-- ทำให้ " ab-01 " "AB01" และ "AB๐๑" นับเป็นรหัสเดียวกัน
create function private.normalize_code(value text) returns text
language sql immutable set search_path = '' as $$
  select left(upper(regexp_replace(translate(coalesce(value, ''), '๐๑๒๓๔๕๖๗๘๙', '0123456789'), '[\s-]', '', 'g')), 40);
$$;

create function private.public_pick(p private.picks) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('number', p.number, 'name', p.name, 'branch', p.branch, 'time', p.picked_at);
$$;

create function private.is_admin(password text) returns boolean
language sql stable set search_path = '' as $$
  select coalesce((select s.password_hash = extensions.crypt(password, s.password_hash) from private.settings s), false);
$$;

-- ข้อมูลที่ทุกคนเห็นได้ มีแค่เบอร์ที่ถูกเลือก ไม่มีชื่อพนักงาน
create function public.draw_state() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'ok', true, 'title', s.title, 'total', s.total, 'open', s.is_open, 'codeLabel', s.code_label,
    'branches', coalesce((select jsonb_agg(b.name order by b.position) from private.branches b), '[]'),
    'taken', coalesce((select jsonb_agg(p.number order by p.number) from private.picks p), '[]'))
  from private.settings s;
$$;

create function public.draw_pick(p_number integer, p_name text, p_code text, p_branch text, p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_settings private.settings;
  v_pick private.picks;
  v_name text := private.clean(p_name, 100);
  v_code text := private.normalize_code(p_code);
  v_token text := private.clean(p_token, 64);
begin
  select * into v_settings from private.settings;
  if v_name = '' or v_code = '' or v_token = '' then
    return private.fail('invalid', 'กรุณากรอกข้อมูลให้ครบทุกช่อง');
  end if;
  if not exists (select 1 from private.branches b where b.name = p_branch) then
    return private.fail('invalid', 'กรุณาเลือกสาขา');
  end if;
  if p_number is null or p_number < 1 or p_number > v_settings.total then
    return private.fail('invalid', 'เบอร์ไม่ถูกต้อง');
  end if;

  if v_settings.is_open then
    begin
      insert into private.picks (number, name, code, branch, token)
      values (p_number, v_name, v_code, p_branch, v_token) returning * into v_pick;
      return jsonb_build_object('ok', true, 'pick', private.public_pick(v_pick));
    exception when unique_violation then
      null; -- หาสาเหตุด้านล่าง
    end;
  end if;

  select * into v_pick from private.picks p where p.code = v_code;
  if found then
    -- เครื่องเดิมส่งซ้ำเพราะเน็ตหลุด ให้ตอบผลเดิมกลับไป
    if v_pick.token = v_token then
      return jsonb_build_object('ok', true, 'pick', private.public_pick(v_pick));
    end if;
    return private.fail('already_picked', format('%sนี้เลือกเบอร์ %s ไปแล้ว หากไม่ใช่คุณ กรุณาแจ้ง admin', v_settings.code_label, v_pick.number));
  end if;
  if not v_settings.is_open then
    return private.fail('closed', 'ปิดรับการเลือกเบอร์แล้ว');
  end if;
  return private.fail('taken', format('เบอร์ %s เพิ่งถูกเลือกไป กรุณาเลือกเบอร์อื่น', p_number))
    || jsonb_build_object('taken', (select coalesce(jsonb_agg(p.number), '[]') from private.picks p));
end;
$$;

-- เครื่องที่เคยเลือกแล้วใช้ตรวจว่าเบอร์ยังอยู่ หรือถูก admin ยกเลิกไปแล้ว
create function public.draw_check(p_number integer, p_token text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('ok', true, 'pick',
    (select private.public_pick(p) from private.picks p where p.number = p_number and p.token = p_token));
$$;

create function public.draw_list(p_password text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_admin(p_password) then
    return private.fail('unauthorized', 'รหัสผ่านไม่ถูกต้อง');
  end if;
  return public.draw_state() || jsonb_build_object('picks', (
    select coalesce(jsonb_agg(private.public_pick(p) || jsonb_build_object('code', p.code)), '[]') from private.picks p));
end;
$$;

create function public.draw_cancel(p_password text, p_number integer, p_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_admin(p_password) then
    return private.fail('unauthorized', 'รหัสผ่านไม่ถูกต้อง');
  end if;
  with removed as (
    delete from private.picks p where p.number = p_number and p.code = p_code returning *
  )
  insert into private.cancelled_picks (number, name, code, branch, picked_at)
  select r.number, r.name, r.code, r.branch, r.picked_at from removed r;
  if not found then
    return private.fail('not_found', 'ไม่พบรายการนี้ อาจถูกยกเลิกไปแล้ว');
  end if;
  return '{"ok": true}';
end;
$$;

create function public.draw_set_open(p_password text, p_open boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_admin(p_password) then
    return private.fail('unauthorized', 'รหัสผ่านไม่ถูกต้อง');
  end if;
  update private.settings set is_open = p_open where id;
  return '{"ok": true}';
end;
$$;

revoke execute on all functions in schema private from public, anon, authenticated;
revoke execute on function
  public.draw_state(), public.draw_pick(integer, text, text, text, text), public.draw_check(integer, text),
  public.draw_list(text), public.draw_cancel(text, integer, text), public.draw_set_open(text, boolean)
  from public, authenticated;
grant execute on function
  public.draw_state(), public.draw_pick(integer, text, text, text, text), public.draw_check(integer, text),
  public.draw_list(text), public.draw_cancel(text, integer, text), public.draw_set_open(text, boolean)
  to anon;

-- ตั้งรหัสผ่าน admin แยกต่างหาก อย่าบันทึกรหัสจริงลงไฟล์นี้ เพราะ repository เป็นแบบ public
-- update private.settings set password_hash = extensions.crypt('รหัสผ่าน', extensions.gen_salt('bf', 10)) where id;
