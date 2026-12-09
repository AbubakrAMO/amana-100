-- =====================================================================
-- غرفة عمليات المئوية: قاعدة البيانات على Supabase (PostgreSQL)
-- شغّل الملف ده مرة واحدة في: Supabase › SQL Editor › New query › Run
-- آمن لو اتشغّل تاني (مش بيمسح بيانات).
--
-- التصميم: الجداول كلها مقفولة (RLS بدون سياسات)، والموقع ما يقدرش يقرأ
-- أو يكتب فيها مباشرة. كل حاجة بتعدّي من دالة واحدة api(action, body)
-- بتتحقق من الجلسة والصلاحيات قبل أي قراءة أو كتابة.
-- =====================================================================

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create table if not exists members (
  name        text primary key,
  title       text not null default '',
  role        text not null default 'member' check (role in ('member', 'supervisor', 'client')),
  pw_hash     text not null default '',
  must_change boolean not null default true,
  active      boolean not null default true,
  last_login  timestamptz,
  sort        int not null default 0
);
create table if not exists sessions (
  token   text primary key,
  name    text not null references members(name) on update cascade on delete cascade,
  expires timestamptz not null
);
create table if not exists tasks (
  id         text primary key,
  phase      text not null,
  assignee   text not null references members(name) on update cascade,
  role       text not null default '',
  title      text not null,
  priority   text not null default '2 - مهمة',
  due        date,
  publish    date,
  needs      text not null default '',
  status     text not null default 'لم تبدأ',
  notes      text not null default '',
  sup_note   text not null default '',
  co         text[] not null default '{}',
  sort       int not null default 0,
  updated_at timestamptz not null default now()
);
create table if not exists approvals (
  id     serial primary key,
  item   text not null,
  before date,
  blocks text not null default '',
  owner  text not null default '',
  status text not null default 'معلّق',
  notes  text not null default '',
  sort   int not null default 0
);
create table if not exists activity (
  id     bigserial primary key,
  at     timestamptz not null default now(),
  by     text not null,
  action text not null,
  ref    text not null default '',
  field  text not null default '',
  from_v text not null default '',
  to_v   text not null default ''
);
create table if not exists messages (
  id      bigserial primary key,
  at      timestamptz not null default now(),
  task_id text not null references tasks(id) on update cascade on delete cascade,
  by      text not null,
  text    text not null
);
create table if not exists meta (k text primary key, v text not null);
create table if not exists login_fails (name text not null, at timestamptz not null default now());
insert into meta (k, v) values ('ver', '1') on conflict (k) do nothing;

create index if not exists messages_task_idx on messages (task_id, at);
create index if not exists activity_at_idx on activity (at desc);

alter table members     enable row level security;
alter table sessions    enable row level security;
alter table tasks       enable row level security;
alter table approvals   enable row level security;
alter table activity    enable row level security;
alter table messages    enable row level security;
alter table meta        enable row level security;
alter table login_fails enable row level security;

-- ------------------------------------------------------------------ helpers

create or replace function a100_lists() returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'status',   jsonb_build_array('لم تبدأ', 'قيد التنفيذ', 'مراجعة واعتماد', 'منجزة'),
    'priority', jsonb_build_array('1 - حرجة', '2 - مهمة', '3 - مقترحة'),
    'phase',    jsonb_build_array('تجهيز', '1. التشويق', '2. الإعلان', '3. الحكاية', '4. يوم الحفل', '5. الإرث', 'أفكار مقترحة'),
    'approval', jsonb_build_array('معلّق', 'تم الاعتماد', 'مرفوض/يحتاج تعديل'))
$$;

create or replace function a100_ver() returns text language sql stable as $$ select v from meta where k = 'ver' $$;

create or replace function a100_bump() returns text language sql as $$
  update meta set v = ((extract(epoch from clock_timestamp()) * 1000)::bigint)::text where k = 'ver' returning v
$$;

create or replace function a100_d(d date) returns text language sql immutable as $$ select coalesce(to_char(d, 'YYYY-MM-DD'), '') $$;

create or replace function a100_task(t tasks) returns jsonb language sql stable as $$
  select jsonb_build_object(
    'id', t.id, 'phase', t.phase, 'assignee', t.assignee, 'role', t.role, 'title', t.title, 'priority', t.priority,
    'due', a100_d(t.due), 'publish', a100_d(t.publish), 'needs', t.needs, 'status', t.status, 'notes', t.notes,
    'supNote', t.sup_note, 'with', array_to_string(t.co, '، '))
$$;

create or replace function a100_log(p_by text, p_action text, p_ref text, p_field text, p_from text, p_to text) returns void language sql as $$
  insert into activity (by, action, ref, field, from_v, to_v)
  values (p_by, p_action, coalesce(p_ref, ''), coalesce(p_field, ''), left(coalesce(p_from, ''), 500), left(coalesce(p_to, ''), 500))
$$;

create or replace function a100_fail(p_code text, p_msg text) returns void language plpgsql as $$
begin
  raise exception '%', p_msg using detail = p_code;
end $$;

create or replace function a100_temp() returns text language sql volatile as $$
  select string_agg(substr('abcdefghjkmnpqrstuvwxyz23456789', 1 + floor(random() * 31)::int, 1), '')
         filter (where i <> 5) || '' from generate_series(1, 9) i
$$;
-- format: abcd-efgh
create or replace function a100_temp_pw() returns text language sql volatile as $$
  select left(x, 4) || '-' || right(x, 4) from (select a100_temp() x) s
$$;

create or replace function a100_hash(p text) returns text language sql volatile as $$
  select extensions.crypt(p, extensions.gen_salt('bf', 10))
$$;

create or replace function a100_user(m members) returns jsonb language sql stable as $$
  select jsonb_build_object('name', m.name, 'title', m.title, 'role', m.role, 'mustChange', m.must_change)
$$;

create or replace function a100_auth(p_token text, p_sup boolean default false) returns members language plpgsql as $$
declare m members;
begin
  select mb.* into m from sessions s join members mb on mb.name = s.name
   where s.token = coalesce(p_token, '') and s.expires > now() and mb.active;
  if m.name is null then perform a100_fail('auth', 'يرجى تسجيل الدخول أولًا'); end if;
  if p_sup and m.role <> 'supervisor' then perform a100_fail('forbidden', 'هذا الإجراء متاح للمشرفين فقط'); end if;
  return m;
end $$;

-- names from a JSON array or a «،»-separated string → clean, unique, active team members
create or replace function a100_names(p jsonb) returns text[] language plpgsql as $$
declare arr text[] := '{}'; n text; out_ text[] := '{}';
begin
  if p is null or p = 'null'::jsonb then return out_; end if;
  if jsonb_typeof(p) = 'array' then
    select coalesce(array_agg(trim(x)), '{}') into arr from jsonb_array_elements_text(p) x;
  else
    arr := regexp_split_to_array(p #>> '{}', '\s*[،,]\s*');
  end if;
  foreach n in array arr loop
    n := trim(n);
    continue when n = '' or n = any(out_);
    if not exists (select 1 from members where name = n and active and role <> 'client') then
      perform a100_fail('bad_value', 'هذا العضو ليس ضمن الفريق: ' || n);
    end if;
    out_ := out_ || n;
  end loop;
  return out_;
end $$;

create or replace function a100_date(p text) returns date language plpgsql immutable as $$
begin
  if coalesce(trim(p), '') = '' then return null; end if;
  if trim(p) !~ '^\d{4}-\d{2}-\d{2}$' then perform a100_fail('bad_date', 'يجب أن يكون التاريخ بالصيغة 2027-01-08'); end if;
  return trim(p)::date;
end $$;

create or replace function a100_check(p_key text, p_val text) returns void language plpgsql as $$
declare l jsonb := a100_lists();
begin
  if p_key = 'status' and not (l->'status') ? p_val then perform a100_fail('bad_value', 'حالة غير معروفة: ' || p_val); end if;
  if p_key = 'priority' and p_val <> '' and not (l->'priority') ? p_val then perform a100_fail('bad_value', 'أولوية غير معروفة: ' || p_val); end if;
  if p_key = 'phase' and not (l->'phase') ? p_val then perform a100_fail('bad_value', 'مرحلة غير معروفة: ' || p_val); end if;
  if p_key = 'title' and p_val = '' then perform a100_fail('bad_value', 'يرجى كتابة اسم المهمة'); end if;
  if p_key = 'assignee' and not exists (select 1 from members where name = p_val and active and role <> 'client') then
    perform a100_fail('bad_value', 'هذا العضو ليس ضمن الفريق: ' || p_val);
  end if;
end $$;

create or replace function a100_label(k text) returns text language sql immutable as $$
  select case k when 'phase' then 'المرحلة' when 'assignee' then 'المسؤول' when 'title' then 'المهمة' when 'priority' then 'الأولوية'
    when 'due' then 'موعد التسليم' when 'publish' then 'موعد النشر' when 'needs' then 'يحتاج إلى' when 'status' then 'الحالة'
    when 'notes' then 'الملاحظات' when 'supNote' then 'ملاحظات المشرف' when 'with' then 'المشاركون' when 'before' then 'مطلوب قبل'
    when 'owner' then 'المسؤول' else k end
$$;

create or replace function a100_messages(p_id text) returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(jsonb_build_object('at', m.at, 'id', m.task_id, 'by', m.by, 'text', m.text) order by m.at, m.id), '[]')
    from messages m where m.task_id = p_id
$$;

-- ------------------------------------------------------------------ the API

create or replace function api(action text, body jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  b jsonb := coalesce(body, '{}'::jsonb);
  me members;
  sup boolean;
  t tasks;
  a approvals;
  m members;
  k text;
  v text;
  cur text;
  patch jsonb;
  base jsonb;
  conflicts text[] := '{}';
  allowed text[];
  names text[];
  tmp text;
  tok text;
  letter text;
  n int;
  res jsonb;
  err_code text;
  err_msg text;
begin
  -- ---------- public routes
  if action = 'ping' then
    return jsonb_build_object('ok', true, 'version', a100_ver());
  end if;

  if action = 'public' then
    return jsonb_build_object('ok', true, 'version', a100_ver(), 'scope', 'public',
      'team', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'title', title) order by sort, name), '[]') from members where active and role <> 'client'),
      'tasks', (select coalesce(jsonb_agg(jsonb_build_object('assignee', x.assignee, 'role', x.role, 'phase', x.phase, 'status', x.status, 'priority', x.priority,
                 'due', a100_d(x.due), 'publish', a100_d(x.publish)) order by x.sort, x.id), '[]') from tasks x),
      'approvals', (select coalesce(jsonb_agg(jsonb_build_object('status', status, 'before', a100_d(before)) order by sort, id), '[]') from approvals),
      'lists', a100_lists(),
      'lastActivity', coalesce((select to_jsonb(max(at)) #>> '{}' from activity), ''));
  end if;

  if action = 'login' then
    -- failures are recorded outside the error path, so they persist
    if (select count(*) from login_fails where name = b->>'name' and at > now() - interval '10 minutes') >= 8 then
      return jsonb_build_object('ok', false, 'error', 'locked', 'message', 'محاولات خاطئة كثيرة. يرجى الانتظار 10 دقائق ثم المحاولة مجددًا');
    end if;
    select * into m from members where name = trim(coalesce(b->>'name', '')) and active;
    if m.name is null or m.pw_hash = '' or extensions.crypt(coalesce(b->>'password', ''), m.pw_hash) <> m.pw_hash then
      insert into login_fails (name) values (coalesce(b->>'name', ''));
      delete from login_fails where at < now() - interval '1 day';
      return jsonb_build_object('ok', false, 'error', 'bad_login', 'message', 'الاسم أو كلمة المرور غير صحيحة');
    end if;
    delete from login_fails where name = m.name;
    delete from sessions where expires < now();
    tok := encode(extensions.gen_random_bytes(24), 'hex');
    insert into sessions (token, name, expires) values (tok, m.name, now() + interval '30 days');
    update members set last_login = now() where name = m.name;
    return jsonb_build_object('ok', true, 'token', tok, 'user', a100_user(m));
  end if;

  -- ---------- signed-in routes (errors are turned into {ok:false})
  begin
    me := a100_auth(b->>'token', false);
    sup := me.role = 'supervisor';

    case action

    when 'data' then
      return jsonb_build_object('ok', true, 'version', a100_ver(), 'scope', 'full', 'me', a100_user(me),
        'tasks', (select coalesce(jsonb_agg(a100_task(x) order by x.sort, x.id), '[]') from tasks x),
        'approvals', (select coalesce(jsonb_agg(jsonb_build_object('row', id, 'item', item, 'before', a100_d(before), 'blocks', blocks,
                       'owner', owner, 'status', status, 'notes', notes) order by sort, id), '[]') from approvals),
        'team', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'title', title, 'role', role) order by sort, name), '[]')
                   from members where active and role <> 'client'),
        'lists', a100_lists(),
        'activity', (select coalesce(jsonb_agg(jsonb_build_object('at', z.at, 'by', z.by, 'action', z.action, 'id', z.ref, 'field', z.field,
                       'from', z.from_v, 'to', z.to_v) order by z.at desc, z.id desc), '[]')
                       from (select * from activity order by at desc, id desc limit 60) z),
        'threads', (select coalesce(jsonb_object_agg(task_id, jsonb_build_object('n', c, 'last', last, 'by', lb)), '{}')
                      from (select task_id, count(*) c, max(at) last,
                                   (array_agg(by order by at desc, id desc))[1] lb from messages group by task_id) q));

    when 'setPassword' then
      if extensions.crypt(coalesce(b->>'old', ''), me.pw_hash) <> me.pw_hash then perform a100_fail('bad_login', 'كلمة المرور الحالية غير صحيحة'); end if;
      if length(coalesce(b->>'password', '')) < 6 then perform a100_fail('weak', 'يجب ألا تقل كلمة المرور عن 6 أحرف'); end if;
      update members set pw_hash = a100_hash(b->>'password'), must_change = false where name = me.name returning * into me;
      delete from sessions where name = me.name and token <> b->>'token';
      return jsonb_build_object('ok', true, 'token', b->>'token', 'user', a100_user(me));

    when 'updateTask' then
      if me.role = 'client' then perform a100_fail('forbidden', 'حساب العميل للاطلاع فقط'); end if;
      select * into t from tasks where id = b->>'id' for update;
      if t.id is null then perform a100_fail('not_found', 'حُذفت هذه المهمة أو تغيّر رقمها. يرجى تحديث الصفحة'); end if;
      if not sup and t.assignee <> me.name and not me.name = any(t.co) then
        perform a100_fail('forbidden', 'يمكنك تعديل مهامك فقط. تواصل مع المشرف لبقية المهام');
      end if;
      allowed := array['phase', 'title', 'priority', 'due', 'publish', 'needs', 'status', 'notes'];
      if sup then allowed := allowed || array['assignee', 'with', 'supNote']; end if;
      patch := coalesce(b->'patch', '{}'::jsonb);
      base := coalesce(b->'base', '{}'::jsonb);
      -- normalise + validate
      for k in select jsonb_object_keys(patch) loop
        if not k = any(allowed) then perform a100_fail('forbidden', 'لا تملك صلاحية تعديل «' || a100_label(k) || '»'); end if;
        if k = 'with' then
          patch := jsonb_set(patch, '{with}', to_jsonb(array_to_string(a100_names(patch->'with'), '، ')));
        else
          v := trim(coalesce(patch->>k, ''));
          if k in ('due', 'publish') then perform a100_date(v); end if;
          perform a100_check(k, v);
          patch := jsonb_set(patch, array[k], to_jsonb(left(v, 3000)));
        end if;
      end loop;
      -- the main assignee is never also a participant
      if patch ? 'with' or patch ? 'assignee' then
        names := array_remove(a100_names(coalesce(patch->'with', to_jsonb(array_to_string(t.co, '، ')))), coalesce(patch->>'assignee', t.assignee));
        if patch ? 'with' or names <> t.co then patch := jsonb_set(patch, '{with}', to_jsonb(array_to_string(names, '، '))); end if;
      end if;
      -- conflict: someone changed a field since this user opened it
      res := a100_task(t);
      for k in select jsonb_object_keys(patch) loop
        if base ? k and coalesce(base->>k, '') <> coalesce(res->>k, '') and patch->>k <> coalesce(res->>k, '') then conflicts := conflicts || k; end if;
      end loop;
      if array_length(conflicts, 1) > 0 and not coalesce((b->>'force')::boolean, false) then
        return jsonb_build_object('ok', false, 'error', 'conflict', 'message', 'عدّل شخص آخر هذه المهمة في الوقت نفسه',
                                  'fields', to_jsonb(conflicts), 'task', res);
      end if;
      for k in select jsonb_object_keys(patch) loop
        v := patch->>k;
        cur := coalesce(res->>k, '');
        continue when v = cur;
        case k
          when 'phase'    then update tasks set phase = v where id = t.id;
          when 'title'    then update tasks set title = v where id = t.id;
          when 'priority' then update tasks set priority = v where id = t.id;
          when 'due'      then update tasks set due = a100_date(v) where id = t.id;
          when 'publish'  then update tasks set publish = a100_date(v) where id = t.id;
          when 'needs'    then update tasks set needs = v where id = t.id;
          when 'status'   then update tasks set status = v where id = t.id;
          when 'notes'    then update tasks set notes = v where id = t.id;
          when 'supNote'  then update tasks set sup_note = v where id = t.id;
          when 'with'     then update tasks set co = case when v = '' then '{}' else string_to_array(v, '، ') end where id = t.id;
          when 'assignee' then update tasks set assignee = v, role = coalesce((select title from members where name = v), role) where id = t.id;
        end case;
        perform a100_log(me.name, 'تعديل', t.id, a100_label(k), cur, v);
      end loop;
      update tasks set updated_at = now() where id = t.id returning * into t;
      return jsonb_build_object('ok', true, 'task', a100_task(t), 'version', a100_bump());

    when 'addTask' then
      if me.role = 'client' then perform a100_fail('forbidden', 'حساب العميل للاطلاع فقط'); end if;
      patch := coalesce(b->'task', '{}'::jsonb);
      perform a100_check('phase', coalesce(patch->>'phase', ''));
      perform a100_check('title', trim(coalesce(patch->>'title', '')));
      perform a100_check('priority', coalesce(patch->>'priority', ''));
      perform a100_check('status', coalesce(nullif(patch->>'status', ''), 'لم تبدأ'));
      v := case when sup then coalesce(nullif(patch->>'assignee', ''), me.name) else me.name end;
      perform a100_check('assignee', v);
      letter := coalesce(jsonb_build_object('تجهيز', 'A', '1. التشويق', 'B', '2. الإعلان', 'C', '3. الحكاية', 'D',
                  '4. يوم الحفل', 'E', '5. الإرث', 'F', 'أفكار مقترحة', 'G')->>(patch->>'phase'), 'N');
      select coalesce(max((substring(id from '^[A-Z]+(\d+)$'))::int), 0) + 1 into n from tasks where id ~ ('^' || letter || '\d+$');
      insert into tasks (id, phase, assignee, role, title, priority, due, publish, needs, status, notes, sup_note, co, sort)
      values (letter || n, patch->>'phase', v, coalesce((select title from members where name = v), ''), left(trim(patch->>'title'), 3000),
              coalesce(nullif(patch->>'priority', ''), '2 - مهمة'), a100_date(patch->>'due'), a100_date(patch->>'publish'),
              left(coalesce(patch->>'needs', ''), 3000), coalesce(nullif(patch->>'status', ''), 'لم تبدأ'), left(coalesce(patch->>'notes', ''), 3000),
              case when sup then left(coalesce(patch->>'supNote', ''), 3000) else '' end,
              case when sup then array_remove(a100_names(patch->'with'), v) else '{}' end,
              (select coalesce(max(sort), 0) + 1 from tasks))
      returning * into t;
      perform a100_log(me.name, 'إضافة', t.id, 'المهمة', '', t.title);
      return jsonb_build_object('ok', true, 'task', a100_task(t), 'version', a100_bump());

    when 'deleteTask' then
      if not sup then perform a100_fail('forbidden', 'هذا الإجراء متاح للمشرفين فقط'); end if;
      delete from tasks where id = b->>'id' returning * into t;
      if t.id is null then perform a100_fail('not_found', 'المهمة غير موجودة'); end if;
      perform a100_log(me.name, 'حذف', t.id, 'المهمة', t.title, '');
      return jsonb_build_object('ok', true, 'version', a100_bump());

    when 'updateApproval' then
      if not sup then perform a100_fail('forbidden', 'هذا الإجراء متاح للمشرفين فقط'); end if;
      select * into a from approvals where id = (b->>'row')::int;
      if a.id is null then select * into a from approvals where item = b->>'item' limit 1; end if;
      if a.id is null then perform a100_fail('not_found', 'تغيّر هذا البند. يرجى تحديث الصفحة'); end if;
      patch := coalesce(b->'patch', '{}'::jsonb);
      for k in select jsonb_object_keys(patch) loop
        v := trim(coalesce(patch->>k, ''));
        case k
          when 'status' then
            if not (a100_lists()->'approval') ? v then perform a100_fail('bad_value', 'حالة غير معروفة'); end if;
            continue when v = a.status;
            update approvals set status = v where id = a.id; perform a100_log(me.name, 'اعتماد', a.item, 'الحالة', a.status, v);
          when 'notes' then
            continue when v = a.notes;
            update approvals set notes = v where id = a.id; perform a100_log(me.name, 'اعتماد', a.item, 'ملاحظات', a.notes, v);
          when 'owner' then
            continue when v = a.owner;
            update approvals set owner = v where id = a.id; perform a100_log(me.name, 'اعتماد', a.item, 'المسؤول', a.owner, v);
          when 'before' then
            continue when v = a100_d(a.before);
            update approvals set before = a100_date(v) where id = a.id; perform a100_log(me.name, 'اعتماد', a.item, 'مطلوب قبل', a100_d(a.before), v);
          else perform a100_fail('forbidden', 'غير مسموح');
        end case;
      end loop;
      select * into a from approvals where id = a.id;
      return jsonb_build_object('ok', true, 'version', a100_bump(), 'approval', jsonb_build_object('row', a.id, 'item', a.item,
        'before', a100_d(a.before), 'blocks', a.blocks, 'owner', a.owner, 'status', a.status, 'notes', a.notes));

    when 'users' then
      if not sup then perform a100_fail('forbidden', 'هذا الإجراء متاح للمشرفين فقط'); end if;
      return jsonb_build_object('ok', true, 'users', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'title', title, 'role', role,
        'active', active, 'mustChange', must_change, 'lastLogin', coalesce(to_jsonb(last_login) #>> '{}', '')) order by sort, name), '[]') from members));

    when 'resetPassword' then
      if not sup then perform a100_fail('forbidden', 'هذا الإجراء متاح للمشرفين فقط'); end if;
      tmp := a100_temp_pw();
      update members set pw_hash = a100_hash(tmp), must_change = true where name = b->>'name' returning * into m;
      if m.name is null then perform a100_fail('not_found', 'العضو غير موجود'); end if;
      delete from sessions where name = m.name;
      perform a100_log(me.name, 'كلمة مرور', m.name, 'إعادة تعيين', '', '');
      return jsonb_build_object('ok', true, 'name', m.name, 'temp', tmp, 'version', a100_bump());

    when 'saveUser' then
      if not sup then perform a100_fail('forbidden', 'هذا الإجراء متاح للمشرفين فقط'); end if;
      v := trim(coalesce(b->>'name', ''));
      if v = '' then perform a100_fail('bad_value', 'يرجى كتابة الاسم'); end if;
      k := case when b->>'role' in ('member', 'supervisor', 'client') then b->>'role' else 'member' end;
      select * into m from members where name = v;
      if m.name is null then
        tmp := a100_temp_pw();
        insert into members (name, title, role, pw_hash, must_change, sort)
        values (v, trim(coalesce(b->>'title', '')), k, a100_hash(tmp), true, (select coalesce(max(sort), 0) + 1 from members));
        perform a100_log(me.name, 'عضو جديد', v, 'الفريق', '', trim(coalesce(b->>'title', '')));
      else
        update members set title = coalesce(nullif(trim(b->>'title'), ''), title), role = k,
               active = coalesce((b->>'active')::boolean, true) where name = v;
        if not exists (select 1 from members where role = 'supervisor' and active) then
          perform a100_fail('bad_value', 'يجب أن يبقى مشرف نشط واحد على الأقل');
        end if;
        perform a100_log(me.name, 'تعديل عضو', v, 'الصلاحية', m.role, k);
      end if;
      return jsonb_build_object('ok', true, 'temp', coalesce(tmp, ''), 'version', a100_bump());

    when 'thread' then
      return jsonb_build_object('ok', true, 'id', b->>'id', 'messages', a100_messages(b->>'id'), 'version', a100_ver());

    when 'postMessage' then
      if me.role = 'client' then perform a100_fail('forbidden', 'حساب العميل للاطلاع فقط'); end if;
      select * into t from tasks where id = b->>'id';
      if t.id is null then perform a100_fail('not_found', 'المهمة غير موجودة'); end if;
      if not sup and t.assignee <> me.name and not me.name = any(t.co) then
        perform a100_fail('forbidden', 'المحادثة لأصحاب المهمة والمشرفين');
      end if;
      v := left(trim(coalesce(b->>'text', '')), 1500);
      if v = '' then perform a100_fail('bad_value', 'اكتب الرسالة أولًا'); end if;
      insert into messages (task_id, by, text) values (t.id, me.name, v);
      perform a100_log(me.name, 'رسالة', t.id, 'المحادثة', '', left(v, 120));
      return jsonb_build_object('ok', true, 'id', t.id, 'messages', a100_messages(t.id), 'version', a100_bump());

    else
      perform a100_fail('bad_action', 'طلب غير معروف');
    end case;
    return jsonb_build_object('ok', false, 'error', 'bad_action', 'message', 'طلب غير معروف');
  exception when others then
    get stacked diagnostics err_msg = message_text, err_code = pg_exception_detail;
    return jsonb_build_object('ok', false, 'error', coalesce(nullif(err_code, ''), 'server'), 'message', err_msg);
  end;
end $$;

-- ------------------------------------------------------------------ for the SQL editor only

-- كلمات مرور مؤقتة جديدة + رسالة جاهزة لكل عضو.
--   للكل:        select * from a100_passwords('https://رابط-الموقع');
--   لعضو واحد:   select * from a100_passwords('https://رابط-الموقع', 'جود الغامدي');
create or replace function a100_passwords(p_site text default '', p_only text default null)
returns table (الاسم text, الرسالة text) language plpgsql security definer set search_path = public, extensions as $$
declare r members; tp text;
begin
  for r in select * from members where active and (p_only is null or name = p_only) order by sort, name loop
    tp := a100_temp_pw();
    update members set pw_hash = a100_hash(tp), must_change = true where name = r.name;
    delete from sessions where name = r.name;
    الاسم := r.name;
    الرسالة := 'أهلاً ' || r.name || '،' || chr(10) || 'هذه بيانات دخولك إلى «غرفة عمليات المئوية»' ||
              case when coalesce(p_site, '') <> '' then ':' || chr(10) || p_site else '.' end || chr(10) ||
              'الاسم: ' || r.name || chr(10) || 'كلمة المرور المؤقتة: ' || tp || chr(10) ||
              'سيُطلب منك اختيار كلمة مرور جديدة عند أول دخول.';
    return next;
  end loop;
  perform a100_bump();
end $$;

-- ------------------------------------------------------------------ permissions
-- الموقع (المفتاح العام anon) يقدر ينادي api() بس. لا جداول ولا دوال تانية.
do $$
declare f record; r text;
begin
  foreach r in array array['anon', 'authenticated', 'public'] loop
    if r = 'public' or exists (select 1 from pg_roles where rolname = r) then
      for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace s on s.oid = p.pronamespace
               where s.nspname = 'public' and (p.proname like 'a100\_%' or p.proname = 'api') loop
        execute format('revoke all on function %s from %s', f.sig, case when r = 'public' then 'public' else quote_ident(r) end);
      end loop;
      if r <> 'public' then
        execute format('revoke all on all tables in schema public from %I', r);
        execute format('revoke all on all sequences in schema public from %I', r);
      end if;
    end if;
  end loop;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'grant execute on function api(text, jsonb) to anon, authenticated';
  end if;
end $$;
