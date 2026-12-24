-- ฐานข้อมูลของเว็บจับสลากปีใหม่ (Supabase)
-- ตารางอยู่ใน schema "private" ซึ่งหน้าเว็บเข้าถึงตรงไม่ได้ ทุกอย่างต้องผ่านฟังก์ชัน draw_* ด้านล่าง

create extension if not exists pgcrypto with schema extensions;
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table private.settings (
  id boolean primary key default true check (id),
  title text not null default 'จับสลากปีใหม่ 2570 Kinnie Food',
  is_open boolean not null default true,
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
  ('รัฐสภา'), ('ธรรมศาสตร์'), ('One Bangkok'), ('เสริมมิตร'), ('สำนักงานใหญ่');

-- เบอร์ทั้งหมดที่มีให้เลือก ไม่จำเป็นต้องเรียงต่อกัน
create table private.numbers (
  number integer primary key check (number between 1 and 9999)
);
insert into private.numbers select generate_series(1, 200);

-- primary key กันเบอร์ซ้ำ และ unique กันชื่อเดิมในสาขาเดิมเลือกสองเบอร์ แม้กดพร้อมกัน
create table private.picks (
  number integer constraint picks_number_key primary key constraint picks_number_exists references private.numbers,
  name text not null,
  person_key text not null constraint picks_person_key unique,
  branch text not null,
  token text not null,
  picked_at timestamptz not null default now()
);

create table private.cancelled_picks (
  id bigint generated always as identity primary key,
  number integer not null,
  name text not null,
  branch text not null,
  picked_at timestamptz not null,
  cancelled_at timestamptz not null default now()
);

alter table private.settings enable row level security;
alter table private.branches enable row level security;
alter table private.numbers enable row level security;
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

-- ชื่อเดียวกันในสาขาเดียวกันนับเป็นคนเดียวกัน แม้เว้นวรรคหรือพิมพ์เล็กใหญ่ต่างกัน
create function private.person_key(branch text, name text) returns text
language sql immutable set search_path = '' as $$
  select branch || '|' || lower(regexp_replace(name, '\s', '', 'g'));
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
    'ok', true, 'title', s.title, 'open', s.is_open,
    'total', (select count(*) from private.numbers),
    'numbers', coalesce((select jsonb_agg(n.number order by n.number) from private.numbers n), '[]'),
    'branches', coalesce((select jsonb_agg(b.name order by b.position) from private.branches b), '[]'),
    'taken', coalesce((select jsonb_agg(p.number order by p.number) from private.picks p), '[]'))
  from private.settings s;
$$;

create function public.draw_pick(p_number integer, p_name text, p_branch text, p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_settings private.settings;
  v_pick private.picks;
  v_name text := private.clean(p_name, 100);
  v_person_key text := private.person_key(p_branch, private.clean(p_name, 100));
  v_token text := private.clean(p_token, 64);
begin
  select * into v_settings from private.settings;
  if v_name = '' or v_token = '' then
    return private.fail('invalid', 'กรุณากรอกข้อมูลให้ครบทุกช่อง');
  end if;
  perform 1 from private.branches b where b.name = p_branch for share; -- กันสาขาถูกแก้ชื่อระหว่างบันทึก
  if not found then
    return private.fail('invalid', 'กรุณาเลือกสาขา');
  end if;
  if not exists (select 1 from private.numbers n where n.number = p_number) then
    return private.fail('gone', 'เบอร์นี้ไม่มีให้เลือกแล้ว กรุณาเลือกเบอร์อื่น');
  end if;

  if v_settings.is_open then
    begin
      insert into private.picks (number, name, person_key, branch, token)
      values (p_number, v_name, v_person_key, p_branch, v_token) returning * into v_pick;
      return jsonb_build_object('ok', true, 'pick', private.public_pick(v_pick));
    exception
      when unique_violation then
        null; -- หาสาเหตุด้านล่าง
      when foreign_key_violation then
        return private.fail('gone', 'เบอร์นี้ไม่มีให้เลือกแล้ว กรุณาเลือกเบอร์อื่น');
    end;
  end if;

  select * into v_pick from private.picks p where p.person_key = v_person_key;
  if found then
    -- เครื่องเดิมส่งซ้ำเพราะเน็ตหลุด ให้ตอบผลเดิมกลับไป
    if v_pick.token = v_token then
      return jsonb_build_object('ok', true, 'pick', private.public_pick(v_pick));
    end if;
    return private.fail('already_picked', format('ชื่อนี้ในสาขา %s เลือกเบอร์ %s ไปแล้ว ถ้าไม่ใช่คุณ กรุณาใส่ชื่อและนามสกุลเต็ม', v_pick.branch, v_pick.number));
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
    select coalesce(jsonb_agg(private.public_pick(p)), '[]') from private.picks p));
end;
$$;

create function public.draw_cancel(p_password text, p_number integer, p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_admin(p_password) then
    return private.fail('unauthorized', 'รหัสผ่านไม่ถูกต้อง');
  end if;
  with removed as (
    delete from private.picks p where p.number = p_number and p.name = p_name returning *
  )
  insert into private.cancelled_picks (number, name, branch, picked_at)
  select r.number, r.name, r.branch, r.picked_at from removed r;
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

-- แปลงข้อความ เช่น "222, 333, 201-250" เป็นชุดเบอร์ ถ้าพิมพ์ผิดจะแจ้งส่วนที่ผิดผ่าน error
create function private.parse_numbers(value text) returns integer[]
language plpgsql immutable set search_path = '' as $$
declare
  v_text text := translate(coalesce(value, ''), '๐๑๒๓๔๕๖๗๘๙–—', '0123456789--');
  v_part text;
  v_from integer;
  v_to integer;
  v_result integer[] := '{}';
begin
  v_text := btrim(regexp_replace(v_text, '\s*-\s*', '-', 'g'), E' ,;\n\t\r');
  if v_text = '' then
    raise exception using errcode = 'P0001', message = 'กรุณาพิมพ์เบอร์';
  end if;
  foreach v_part in array regexp_split_to_array(v_text, '[\s,;]+') loop
    if v_part !~ '^[0-9]{1,4}(-[0-9]{1,4})?$' then
      raise exception using errcode = 'P0001', message = format('อ่าน "%s" ไม่ได้ ใช้ตัวเลข 1 ถึง 9999 เช่น 222, 333 หรือ 201-250', left(v_part, 30));
    end if;
    v_from := split_part(v_part, '-', 1)::integer;
    v_to := coalesce(nullif(split_part(v_part, '-', 2), ''), v_from::text)::integer;
    if v_from < 1 or v_to < v_from then
      raise exception using errcode = 'P0001', message = format('ช่วงเบอร์ "%s" ไม่ถูกต้อง', v_part);
    end if;
    v_result := v_result || array(select generate_series(v_from, v_to));
  end loop;
  return array(select distinct n from unnest(v_result) n order by n);
end;
$$;

create function public.draw_add_numbers(p_password text, p_numbers text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_numbers integer[];
  v_added integer;
begin
  if not private.is_admin(p_password) then
    return private.fail('unauthorized', 'รหัสผ่านไม่ถูกต้อง');
  end if;
  v_numbers := private.parse_numbers(p_numbers);
  if (select count(*) from (select n.number from private.numbers n union select unnest(v_numbers)) x) > 2000 then
    return private.fail('invalid', 'มีเบอร์รวมได้ไม่เกิน 2000 เบอร์');
  end if;
  insert into private.numbers (number) select unnest(v_numbers) on conflict do nothing;
  get diagnostics v_added = row_count;
  return jsonb_build_object('ok', true, 'added', v_added, 'skipped', cardinality(v_numbers) - v_added);
exception when raise_exception then
  return private.fail('invalid', sqlerrm);
end;
$$;

create function public.draw_remove_numbers(p_password text, p_numbers text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_numbers integer[];
  v_picked text;
  v_removed integer;
begin
  if not private.is_admin(p_password) then
    return private.fail('unauthorized', 'รหัสผ่านไม่ถูกต้อง');
  end if;
  v_numbers := private.parse_numbers(p_numbers);
  select string_agg(p.number::text, ', ' order by p.number) into v_picked from private.picks p where p.number = any (v_numbers);
  if v_picked is not null then
    return private.fail('picked', format('ยังไม่ได้ลบ เพราะมีคนเลือกเบอร์ %s ไปแล้ว ต้องยกเลิกรายการนั้นในแท็บรายชื่อก่อน', v_picked));
  end if;
  delete from private.numbers n where n.number = any (v_numbers);
  get diagnostics v_removed = row_count;
  return jsonb_build_object('ok', true, 'removed', v_removed);
exception
  when raise_exception then
    return private.fail('invalid', sqlerrm);
  when foreign_key_violation then
    return private.fail('picked', 'ยังไม่ได้ลบ เพราะมีคนเพิ่งเลือกเบอร์ในชุดนี้ กรุณาลองใหม่');
end;
$$;

create function public.draw_add_branch(p_password text, p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_name text := private.clean(p_name, 100);
begin
  if not private.is_admin(p_password) then
    return private.fail('unauthorized', 'รหัสผ่านไม่ถูกต้อง');
  end if;
  if v_name = '' then
    return private.fail('invalid', 'กรุณาพิมพ์ชื่อสาขา');
  end if;
  insert into private.branches (name) values (v_name);
  return '{"ok": true}';
exception when unique_violation then
  return private.fail('duplicate', format('มีสาขา %s อยู่แล้ว', v_name));
end;
$$;

-- เปลี่ยนชื่อสาขาในรายการที่พนักงานเลือกไปแล้วด้วย
create function public.draw_rename_branch(p_password text, p_name text, p_new_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_name text := private.clean(p_new_name, 100);
begin
  if not private.is_admin(p_password) then
    return private.fail('unauthorized', 'รหัสผ่านไม่ถูกต้อง');
  end if;
  if v_name = '' then
    return private.fail('invalid', 'กรุณาพิมพ์ชื่อสาขา');
  end if;
  update private.branches b set name = v_name where b.name = p_name;
  if not found then
    return private.fail('not_found', 'ไม่พบสาขานี้ อาจถูกแก้หรือลบไปแล้ว');
  end if;
  update private.picks p set branch = v_name, person_key = private.person_key(v_name, p.name) where p.branch = p_name;
  return '{"ok": true}';
exception when unique_violation then
  return private.fail('duplicate', format('มีสาขา %s หรือรายชื่อในสาขานั้นอยู่แล้ว', v_name));
end;
$$;

-- ลบเฉพาะตัวเลือกสาขา รายการที่พนักงานเลือกไปแล้วยังอยู่
create function public.draw_remove_branch(p_password text, p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_admin(p_password) then
    return private.fail('unauthorized', 'รหัสผ่านไม่ถูกต้อง');
  end if;
  if not exists (select 1 from private.branches b where b.name <> p_name) then
    return private.fail('invalid', 'ต้องมีอย่างน้อยหนึ่งสาขา');
  end if;
  delete from private.branches b where b.name = p_name;
  return '{"ok": true}';
end;
$$;

revoke execute on all functions in schema private from public, anon, authenticated;
revoke execute on function
  public.draw_state(), public.draw_pick(integer, text, text, text), public.draw_check(integer, text),
  public.draw_list(text), public.draw_cancel(text, integer, text), public.draw_set_open(text, boolean),
  public.draw_add_numbers(text, text), public.draw_remove_numbers(text, text),
  public.draw_add_branch(text, text), public.draw_rename_branch(text, text, text), public.draw_remove_branch(text, text)
  from public, authenticated;
grant execute on function
  public.draw_state(), public.draw_pick(integer, text, text, text), public.draw_check(integer, text),
  public.draw_list(text), public.draw_cancel(text, integer, text), public.draw_set_open(text, boolean),
  public.draw_add_numbers(text, text), public.draw_remove_numbers(text, text),
  public.draw_add_branch(text, text), public.draw_rename_branch(text, text, text), public.draw_remove_branch(text, text)
  to anon;

-- ตั้งรหัสผ่าน admin แยกต่างหาก อย่าบันทึกรหัสจริงลงไฟล์นี้ เพราะ repository เป็นแบบ public
-- update private.settings set password_hash = extensions.crypt('รหัสผ่าน', extensions.gen_salt('bf', 10)) where id;
