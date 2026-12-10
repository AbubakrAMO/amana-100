-- =====================================================================
-- غرفة عمليات المئوية: قاعدة البيانات على Supabase (PostgreSQL) · الإصدار 2
-- شغّل الملف ده في: Supabase › SQL Editor › New query › Run
-- آمن لو اتشغّل أكتر من مرة: بيضيف الجديد ويحدّث الدوال، ومش بيمسح بيانات.
--
-- التصميم: الجداول كلها مقفولة (RLS بدون سياسات)، والموقع ما يقدرش يقرأ
-- أو يكتب فيها مباشرة. كل حاجة بتعدّي من دالة واحدة api(action, body)
-- بتتحقق من الجلسة والصلاحيات قبل أي قراءة أو كتابة.
--
-- الإصدار 2 يضيف: إشعارات داخل الموقع وعلى الجوال (Web Push مجاني)،
-- ملخص صباحي وتذكير بتسليمات اليوم (pg_cron)، تحديث لحظي (Realtime)،
-- قائمة تحقق ورابط تسليم وعلامة تعثّر لكل مهمة، تعميمات للفريق،
-- ملاحظات خاصة لكل موظف بتذكيرات، أرقام واتساب، ومزامنة الجوال بلا إنترنت.
-- =====================================================================

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
-- مجانيتان على Supabase: الإشعارات على الجوال والجدولة. لو مش متاحين، الباقي يشتغل عادي.
do $$ begin create extension if not exists pg_net with schema extensions; exception when others then raise notice 'pg_net: %', sqlerrm; end $$;
do $$ begin create extension if not exists pg_cron; exception when others then raise notice 'pg_cron: %', sqlerrm; end $$;

-- ------------------------------------------------------------------ tables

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
alter table members add column if not exists phone text not null default '';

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
alter table tasks add column if not exists checklist  jsonb not null default '[]'::jsonb;
alter table tasks add column if not exists link       text not null default '';
alter table tasks add column if not exists flag       text not null default '';
alter table tasks add column if not exists done_at    timestamptz;
alter table tasks add column if not exists created_at timestamptz not null default now();
alter table tasks add column if not exists cid        text;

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
alter table messages add column if not exists cid text;

create table if not exists notifications (
  id      bigserial primary key,
  at      timestamptz not null default now(),
  to_name text not null references members(name) on update cascade on delete cascade,
  kind    text not null,
  task_id text,
  by      text not null default '',
  text    text not null,
  read    boolean not null default false,
  pushed  boolean not null default false
);
create table if not exists announcements (
  id     serial primary key,
  at     timestamptz not null default now(),
  by     text not null,
  text   text not null,
  active boolean not null default true
);
-- ملاحظات خاصة: لا يقرأها إلا صاحبها (حتى المشرفون لا يرونها في الموقع)
create table if not exists notes (
  id         text primary key,
  owner      text not null references members(name) on update cascade on delete cascade,
  text       text not null default '',
  task_id    text,
  pinned     boolean not null default false,
  done       boolean not null default false,
  color      text not null default '',
  remind_at  timestamptz,
  reminded   boolean not null default false,
  deleted    boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists push_subs (
  endpoint text primary key,
  name     text not null references members(name) on update cascade on delete cascade,
  p256dh   text not null,
  auth     text not null,
  ua       text not null default '',
  at       timestamptz not null default now()
);
create table if not exists push_reqs (id bigint primary key, at timestamptz not null default now());
create table if not exists meta (k text primary key, v text not null);
create table if not exists login_fails (name text not null, at timestamptz not null default now());

-- ---------- الإصدار 3: مشاريع ومهام فرعية، خريطة ذهنية، اقتراحات، مكتبة، شريط أخبار، سجل كامل
alter table members add column if not exists last_seen timestamptz;
alter table activity add column if not exists src text not null default '';
alter table activity alter column src set default coalesce(current_setting('a100.src', true), '');

create table if not exists projects (
  id         text primary key,
  name       text not null,
  descr      text not null default '',
  color      text not null default '',
  owner      text not null default '',
  status     text not null default 'نشط',
  sort       int not null default 0,
  created_by text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table tasks add column if not exists project text references projects(id) on update cascade on delete set null;
alter table tasks add column if not exists parent  text references tasks(id) on update cascade on delete set null;

create table if not exists ideas (
  id         text primary key,
  title      text not null,
  body       text not null default '',
  color      text not null default '',
  x          real not null default 0,
  y          real not null default 0,
  by         text not null,
  project    text references projects(id) on update cascade on delete set null,
  task       text,
  deleted    boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists links (
  id    bigserial primary key,
  a     text not null,
  b     text not null,
  label text not null default '',
  by    text not null,
  at    timestamptz not null default now()
);
create table if not exists mind_pos (ref text primary key, x real not null, y real not null, by text not null default '', at timestamptz not null default now());

create table if not exists suggestions (
  id       bigserial primary key,
  at       timestamptz not null default now(),
  by       text not null references members(name) on update cascade on delete cascade,
  anon     boolean not null default false,
  kind     text not null default '',
  text     text not null,
  status   text not null default 'جديد',
  reply    text not null default '',
  reply_by text not null default '',
  reply_at timestamptz,
  task     text,
  cid      text
);
create table if not exists resources (
  id         bigserial primary key,
  title      text not null,
  url        text not null default '',
  category   text not null default 'أخرى',
  body       text not null default '',
  pinned     boolean not null default false,
  by         text not null default '',
  deleted    boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table announcements add column if not exists level     text not null default 'info';
alter table announcements add column if not exists starts_at timestamptz not null default now();
alter table announcements add column if not exists ends_at   timestamptz;
alter table announcements add column if not exists public    boolean not null default false;
alter table announcements add column if not exists link      text not null default '';
insert into meta (k, v) values ('ver', '1') on conflict (k) do nothing;

create index if not exists messages_task_idx on messages (task_id, at);
create unique index if not exists messages_cid_idx on messages (cid) where cid is not null;
create unique index if not exists tasks_cid_idx on tasks (cid) where cid is not null;
create index if not exists activity_at_idx on activity (at desc);
create index if not exists notifications_to_idx on notifications (to_name, at desc);
create index if not exists notifications_push_idx on notifications (id) where not pushed;
create index if not exists notes_owner_idx on notes (owner, updated_at desc);
create index if not exists notes_remind_idx on notes (remind_at) where not reminded and not deleted;
create index if not exists tasks_parent_idx on tasks (parent);
create index if not exists activity_by_idx on activity (by, at desc);
create unique index if not exists links_pair_idx on links (least(a, b), greatest(a, b));
create unique index if not exists suggestions_cid_idx on suggestions (cid) where cid is not null;

-- tasks finished before this version: when they were last marked done (from the log), else their due date
update tasks t set done_at = coalesce(
    (select max(ac.at) from activity ac where ac.ref = t.id and ac.field = 'الحالة' and ac.to_v = 'منجزة'),
    case when t.due is not null and t.due <= current_date then t.due + time '12:00' end,
    now())
  where t.status = 'منجزة' and t.done_at is null;

alter table members       enable row level security;
alter table sessions      enable row level security;
alter table tasks         enable row level security;
alter table approvals     enable row level security;
alter table activity      enable row level security;
alter table messages      enable row level security;
alter table notifications enable row level security;
alter table announcements enable row level security;
alter table notes         enable row level security;
alter table push_subs     enable row level security;
alter table push_reqs     enable row level security;
alter table meta          enable row level security;
alter table login_fails   enable row level security;
alter table projects      enable row level security;
alter table ideas         enable row level security;
alter table links         enable row level security;
alter table mind_pos      enable row level security;
alter table suggestions   enable row level security;
alter table resources     enable row level security;

-- ------------------------------------------------------------------ helpers

create or replace function a100_lists() returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'status',   jsonb_build_array('لم تبدأ', 'قيد التنفيذ', 'مراجعة واعتماد', 'منجزة'),
    'priority', jsonb_build_array('1 - حرجة', '2 - مهمة', '3 - مقترحة'),
    'phase',    jsonb_build_array('تجهيز', '1. التشويق', '2. الإعلان', '3. الحكاية', '4. يوم الحفل', '5. الإرث', 'أفكار مقترحة'),
    'approval', jsonb_build_array('معلّق', 'تم الاعتماد', 'مرفوض/يحتاج تعديل'))
$$;

create or replace function a100_ver() returns text language sql stable as $$ select v from meta where k = 'ver' $$;

-- every write moves the version; open screens learn about it instantly over Realtime (content-free ping)
create or replace function a100_bump() returns text language plpgsql as $$
declare nv text;
begin
  update meta set v = ((extract(epoch from clock_timestamp()) * 1000)::bigint)::text where k = 'ver' returning meta.v into nv;
  begin
    perform realtime.send(jsonb_build_object('v', nv), 'bump', 'a100', false);
  exception when others then null;
  end;
  return nv;
end $$;

create or replace function a100_d(d date) returns text language sql immutable as $$ select coalesce(to_char(d, 'YYYY-MM-DD'), '') $$;
create or replace function a100_ts(t timestamptz) returns text language sql immutable as $$ select coalesce(to_jsonb(t) #>> '{}', '') $$;

create or replace function a100_task(t tasks) returns jsonb language sql stable as $$
  select jsonb_build_object(
    'id', t.id, 'phase', t.phase, 'assignee', t.assignee, 'role', t.role, 'title', t.title, 'priority', t.priority,
    'due', a100_d(t.due), 'publish', a100_d(t.publish), 'needs', t.needs, 'status', t.status, 'notes', t.notes,
    'supNote', t.sup_note, 'with', array_to_string(t.co, '، '),
    'checklist', t.checklist, 'link', t.link, 'flag', t.flag, 'doneAt', a100_ts(t.done_at),
    'project', coalesce(t.project, ''), 'parent', coalesce(t.parent, ''),
    'parentTitle', coalesce((select p.title from tasks p where p.id = t.parent), ''),
    'subs', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title, 'assignee', c.assignee, 'status', c.status, 'due', a100_d(c.due)) order by c.sort, c.id), '[]')
               from tasks c where c.parent = t.id))
$$;
-- every task without names or titles: totals and progress for everyone
create or replace function a100_pub() returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(jsonb_build_object('phase', x.phase, 'status', x.status, 'priority', x.priority, 'due', a100_d(x.due),
           'publish', a100_d(x.publish), 'doneAt', a100_ts(x.done_at), 'project', coalesce(x.project, '')) order by x.sort, x.id), '[]') from tasks x
$$;
-- news bar items that are live now
create or replace function a100_ann(p_public boolean) returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', z.id, 'at', z.at, 'by', z.by, 'text', z.text, 'level', z.level,
           'startsAt', a100_ts(z.starts_at), 'endsAt', a100_ts(z.ends_at), 'public', z.public, 'link', z.link)
           order by case z.level when 'urgent' then 0 when 'important' then 1 else 2 end, z.at desc), '[]')
    from (select * from announcements where active and starts_at <= now() and (ends_at is null or ends_at > now())
            and (not p_public or public) order by at desc limit 10) z
$$;
create or replace function a100_ann_row(z announcements) returns jsonb language sql stable as $$
  select jsonb_build_object('id', z.id, 'at', z.at, 'by', z.by, 'text', z.text, 'level', z.level, 'active', z.active,
    'startsAt', a100_ts(z.starts_at), 'endsAt', a100_ts(z.ends_at), 'public', z.public, 'link', z.link)
$$;
create or replace function a100_sug(s suggestions, p_sup boolean, p_me text) returns jsonb language sql stable as $$
  select jsonb_build_object('id', s.id, 'at', s.at, 'by', case when s.anon and s.by <> p_me then '' else s.by end, 'anon', s.anon,
    'kind', s.kind, 'text', s.text, 'status', s.status, 'reply', s.reply, 'replyBy', s.reply_by, 'replyAt', a100_ts(s.reply_at),
    'task', coalesce(s.task, ''), 'mine', s.by = p_me)
$$;
create or replace function a100_res(r resources) returns jsonb language sql stable as $$
  select jsonb_build_object('id', r.id, 'title', r.title, 'url', r.url, 'category', r.category, 'body', r.body, 'pinned', r.pinned,
    'by', r.by, 'at', a100_ts(r.created_at), 'updatedAt', a100_ts(r.updated_at))
$$;
create or replace function a100_idea(i ideas) returns jsonb language sql stable as $$
  select jsonb_build_object('id', i.id, 'title', i.title, 'body', i.body, 'color', i.color, 'x', i.x, 'y', i.y, 'by', i.by,
    'project', coalesce(i.project, ''), 'task', coalesce(i.task, ''), 'at', a100_ts(i.created_at), 'updatedAt', a100_ts(i.updated_at))
$$;
create or replace function a100_proj(p projects) returns jsonb language sql stable as $$
  select jsonb_build_object('id', p.id, 'name', p.name, 'descr', p.descr, 'color', p.color, 'owner', p.owner, 'status', p.status, 'sort', p.sort)
$$;

create or replace function a100_note(n notes) returns jsonb language sql stable as $$
  select jsonb_build_object('id', n.id, 'text', n.text, 'taskId', coalesce(n.task_id, ''), 'pinned', n.pinned, 'done', n.done,
    'color', n.color, 'remindAt', a100_ts(n.remind_at), 'reminded', n.reminded, 'at', a100_ts(n.created_at), 'updatedAt', a100_ts(n.updated_at))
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
  select jsonb_build_object('name', m.name, 'title', m.title, 'role', m.role, 'mustChange', m.must_change, 'phone', m.phone)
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
  if p_key = 'link' and p_val <> '' and p_val !~* '^https?://' then perform a100_fail('bad_value', 'الرابط يجب أن يبدأ بـ https://'); end if;
  if p_key = 'assignee' and not exists (select 1 from members where name = p_val and active and role <> 'client') then
    perform a100_fail('bad_value', 'هذا العضو ليس ضمن الفريق: ' || p_val);
  end if;
end $$;

-- checklist: [{t: text, d: done}] · up to 40 items
create or replace function a100_checklist(p jsonb) returns jsonb language plpgsql as $$
declare out_ jsonb := '[]'::jsonb; x jsonb; tx text; dn boolean;
begin
  if p is null or jsonb_typeof(p) <> 'array' then perform a100_fail('bad_value', 'قائمة التحقق غير صالحة'); end if;
  if jsonb_array_length(p) > 40 then perform a100_fail('bad_value', 'قائمة التحقق تتسع لـ40 بندًا فقط'); end if;
  for x in select * from jsonb_array_elements(p) loop
    tx := left(trim(coalesce(case when jsonb_typeof(x) = 'object' then x->>'t' else x #>> '{}' end, '')), 200);
    continue when tx = '';
    dn := jsonb_typeof(x) = 'object' and coalesce(x->>'d', 'false') = 'true';
    out_ := out_ || jsonb_build_array(jsonb_build_object('t', tx, 'd', dn));
  end loop;
  return out_;
end $$;
create or replace function a100_ck(p jsonb) returns text language sql immutable as $$
  select case when jsonb_array_length(coalesce(p, '[]'::jsonb)) = 0 then ''
    else (select count(*) filter (where x->>'d' = 'true') || '/' || count(*) from jsonb_array_elements(p) x) end
$$;

-- Saudi mobile numbers → 9665XXXXXXXX (accepts 05…, 5…, +966…, 00966…, Arabic digits)
create or replace function a100_phone(p text) returns text language plpgsql immutable as $$
declare d text := regexp_replace(translate(coalesce(p, ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'), '\D', '', 'g');
begin
  if d = '' then return ''; end if;
  if left(d, 2) = '00' then d := substr(d, 3); end if;
  if d ~ '^05\d{8}$' then d := '966' || substr(d, 2);
  elsif d ~ '^5\d{8}$' then d := '966' || d;
  end if;
  if length(d) < 9 or length(d) > 15 then perform a100_fail('bad_value', 'رقم الجوال غير صحيح. مثال: 0551234567'); end if;
  return d;
end $$;

create or replace function a100_label(k text) returns text language sql immutable as $$
  select case k when 'phase' then 'المرحلة' when 'assignee' then 'المسؤول' when 'title' then 'المهمة' when 'priority' then 'الأولوية'
    when 'due' then 'موعد التسليم' when 'publish' then 'موعد النشر' when 'needs' then 'يحتاج إلى' when 'status' then 'الحالة'
    when 'notes' then 'الملاحظات' when 'supNote' then 'ملاحظات المشرف' when 'with' then 'المشاركون' when 'before' then 'مطلوب قبل'
    when 'owner' then 'المسؤول' when 'checklist' then 'قائمة التحقق' when 'link' then 'رابط التسليم' when 'flag' then 'التعثّر' when 'project' then 'المشروع' when 'parent' then 'المهمة الرئيسية' else k end
$$;

create or replace function a100_messages(p_id text) returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(jsonb_build_object('at', m.at, 'id', m.task_id, 'by', m.by, 'text', m.text) order by m.at, m.id), '[]')
    from messages m where m.task_id = p_id
$$;

create or replace function a100_sups() returns text[] language sql stable as $$
  select coalesce(array_agg(name order by sort), '{}') from members where role = 'supervisor' and active
$$;

-- ------------------------------------------------------------------ notifications + phone push

create or replace function a100_net_ok() returns boolean language sql stable as $$
  select exists (select 1 from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'net' and p.proname = 'http_post')
$$;
create or replace function a100_push_on() returns boolean language sql stable as $$
  select a100_net_ok()
     and coalesce((select v from meta where k = 'push_url'), '') <> ''
     and coalesce((select v from meta where k = 'push_vapid'), '') like '{%'
$$;

create or replace function a100_push_title(p_kind text, p_by text) returns text language sql immutable as $$
  select case p_kind
    when 'assign'   then 'مهمة جديدة لك'
    when 'note'     then 'ملاحظة من المشرف'
    when 'review'   then 'بانتظار اعتمادك'
    when 'status'   then 'تحديث على مهمتك'
    when 'chat'     then 'رسالة من ' || coalesce(nullif(p_by, ''), 'الفريق')
    when 'mention'  then coalesce(nullif(p_by, ''), 'زميلك') || ' ذكرك'
    when 'flag'     then 'تنبيه تعثّر'
    when 'announce' then 'تعميم للفريق'
    when 'due'      then 'تذكير بالتسليم'
    when 'digest'   then 'ملخص اليوم'
    when 'remind'   then 'تذكيرك'
    when 'suggest'  then 'صندوق الاقتراحات'
    when 'library'  then 'جديد في المكتبة'
    else 'غرفة عمليات المئوية' end
$$;

-- one row per recipient (never the actor, never clients); chat notices for the same task collapse into one
create or replace function a100_notify(p_to text[], p_kind text, p_task text, p_by text, p_text text) returns int language plpgsql as $$
declare n int := 0; c int := 0;
begin
  if p_to is null or cardinality(p_to) = 0 then return 0; end if;
  if p_kind = 'chat' then
    update notifications x set at = now(), by = coalesce(p_by, ''), text = left(p_text, 400), pushed = false
     where x.kind = 'chat' and x.task_id = p_task and not x.read and x.to_name = any(p_to) and x.to_name <> coalesce(p_by, '');
    get diagnostics n = row_count;
  end if;
  insert into notifications (to_name, kind, task_id, by, text)
  select m.name, p_kind, p_task, coalesce(p_by, ''), left(p_text, 400)
    from members m
   where m.name = any(p_to) and m.active and (m.role <> 'client' or p_kind in ('remind', 'test')) and m.name <> coalesce(p_by, '')
     and not (p_kind = 'chat' and exists (select 1 from notifications x where x.kind = 'chat' and x.task_id = p_task and not x.read and x.to_name = m.name));
  get diagnostics c = row_count;
  return n + c;
end $$;

-- hands new notifications to the a100-push Edge Function (pg_net is async: runs after commit, never slows the site)
create or replace function a100_push_flush() returns int language plpgsql security definer set search_path = public, extensions as $$
declare items jsonb; n int := 0; rid bigint; r record;
begin
  if not a100_push_on() then
    update notifications set pushed = true where not pushed;
    return 0;
  end if;
  -- forget devices that the push services reported as gone (from earlier replies)
  begin
    for r in select q.id, h.status_code, h.content from push_reqs q join net._http_response h on h.id = q.id loop
      if r.status_code = 200 and r.content is not null then
        delete from push_subs where endpoint in (select jsonb_array_elements_text(coalesce((r.content::jsonb)->'gone', '[]'::jsonb)));
      end if;
      delete from push_reqs where id = r.id;
    end loop;
    delete from push_reqs where at < now() - interval '1 day';
  exception when others then null;
  end;
  with q as (
    select x.id, x.to_name, x.kind, x.task_id, x.by, x.text
      from notifications x
     where not x.pushed and x.at > now() - interval '3 hours'
     order by x.id limit 300
  ), marked as (
    update notifications y set pushed = true from q where y.id = q.id returning y.id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'sub', jsonb_build_object('endpoint', s.endpoint, 'keys', jsonb_build_object('p256dh', s.p256dh, 'auth', s.auth)),
           'payload', jsonb_build_object(
             'title', a100_push_title(q.kind, q.by), 'body', q.text, 'kind', q.kind,
             'tag', coalesce(q.task_id, q.kind || q.id::text),
             'badge', (select count(*) from notifications u where u.to_name = q.to_name and not u.read),
             'url', case when s.ua like 'app%' then 'app.html' else '' end
                    || case when q.task_id is not null then '#/t/' || q.task_id when q.kind = 'remind' then '#/notes' when q.kind = 'suggest' then '#/suggest' when q.kind = 'library' then '#/library' when q.kind = 'announce' then '#/' else '#/me' end))), '[]'::jsonb)
    into items
    from q join push_subs s on s.name = q.to_name;
  update notifications set pushed = true where not pushed and at <= now() - interval '3 hours';
  if jsonb_array_length(items) > 0 then
    execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 15000)'
      into rid
      using (select v from meta where k = 'push_url'),
            jsonb_build_object('vapid', (select v from meta where k = 'push_vapid')::jsonb, 'items', items),
            jsonb_build_object('Content-Type', 'application/json');
    insert into push_reqs (id) values (rid) on conflict do nothing;
    n := jsonb_array_length(items);
  end if;
  return n;
exception when others then
  return -1;
end $$;

-- 8:00 صباحاً بتوقيت جدة: ملخص لكل عضو بمهام اليوم وغداً والمتأخرة (وللمشرف: ما ينتظر اعتماده)
create or replace function a100_daily_digest() returns int language plpgsql security definer set search_path = public, extensions as $$
declare m members; t0 date := (now() at time zone 'Asia/Riyadh')::date; late int; tdy int; tom int; rev int; txt text; n int := 0;
begin
  delete from notifications where at < now() - interval '45 days';
  for m in select * from members where active and role <> 'client' order by sort loop
    select count(*) filter (where due < t0), count(*) filter (where due = t0), count(*) filter (where due = t0 + 1)
      into late, tdy, tom
      from tasks where status <> 'منجزة' and (assignee = m.name or m.name = any(co));
    rev := 0;
    if m.role = 'supervisor' then select count(*) into rev from tasks where status = 'مراجعة واعتماد'; end if;
    continue when late + tdy + tom + rev = 0;
    txt := concat_ws(' · ',
      case when tdy > 0 then tdy || ' للتسليم اليوم' end,
      case when tom > 0 then tom || ' غداً' end,
      case when late > 0 then late || ' متأخرة' end,
      case when rev > 0 then rev || ' بانتظار اعتمادك' end);
    perform a100_notify(array[m.name], 'digest', null, '', 'صباح الخير ' || split_part(m.name, ' ', 1) || ' ☀️ ' || txt);
    n := n + 1;
  end loop;
  if n > 0 then perform a100_push_flush(); perform a100_bump(); end if;
  return n;
end $$;

-- 2:00 ظهراً: تذكير بما يجب تسليمه اليوم ولم يُسلَّم بعد
create or replace function a100_due_today() returns int language plpgsql security definer set search_path = public, extensions as $$
declare m members; t0 date := (now() at time zone 'Asia/Riyadh')::date; ids text; n int := 0;
begin
  for m in select * from members where active and role <> 'client' order by sort loop
    select string_agg(id, '، ' order by id) into ids
      from tasks where due = t0 and status in ('لم تبدأ', 'قيد التنفيذ') and (assignee = m.name or m.name = any(co));
    continue when ids is null;
    perform a100_notify(array[m.name], 'due', null, '', 'متبقٍ على تسليم اليوم: ' || ids || '. سلّمها للمراجعة قبل نهاية اليوم.');
    n := n + 1;
  end loop;
  if n > 0 then perform a100_push_flush(); perform a100_bump(); end if;
  return n;
end $$;

-- تذكيرات الملاحظات الخاصة (تُفحص كل 5 دقائق)
create or replace function a100_note_reminders() returns int language plpgsql security definer set search_path = public, extensions as $$
declare r notes; n int := 0;
begin
  for r in select * from notes where not deleted and not reminded and remind_at is not null and remind_at <= now() order by remind_at limit 200 loop
    perform a100_notify(array[r.owner], 'remind', r.task_id, '', '⏰ ' || left(r.text, 160));
    update notes set reminded = true where id = r.id;
    n := n + 1;
  end loop;
  if n > 0 then perform a100_push_flush(); perform a100_bump(); end if;
  return n;
end $$;

-- ------------------------------------------------------------------ the API

create or replace function api(action text, body jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  b jsonb := coalesce(body, '{}'::jsonb);
  me members;
  sup boolean;
  t tasks;
  o tasks;
  a approvals;
  m members;
  nt notes;
  k text;
  v text;
  cur text;
  patch jsonb;
  base jsonb;
  res jsonb;
  conflicts text[] := '{}';
  allowed text[];
  names text[];
  owners_ text[];
  tmp text;
  tok text;
  letter text;
  n int;
  err_code text;
  err_msg text;
  vis text[];
  ide ideas;
  sg suggestions;
  rs resources;
  pj projects;
  an announcements;
  jx jsonb;
  depth int;
begin
  -- where the request came from (web / app / offline replay): stamped on every activity row of this call
  perform set_config('a100.src', left(coalesce(b->>'src', ''), 10), true);
  -- ---------- public routes
  if action = 'ping' then
    return jsonb_build_object('ok', true, 'version', a100_ver());
  end if;

  if action = 'public' then
    return jsonb_build_object('ok', true, 'version', a100_ver(), 'scope', 'public',
      'team', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'title', title) order by sort, name), '[]') from members where active and role <> 'client'),
      -- no names or titles in public: who does what is for supervisors only
      'tasks', a100_pub(), 'pub', a100_pub(),
      'approvals', (select coalesce(jsonb_agg(jsonb_build_object('status', status, 'before', a100_d(before)) order by sort, id), '[]') from approvals),
      'announcements', a100_ann(true),
      'lists', a100_lists(),
      'lastActivity', coalesce((select a100_ts(max(at)) from activity), ''));
  end if;

  if action = 'login' then
    -- failures are recorded outside the error path, so they persist
    if (select count(*) from login_fails where name = b->>'name' and at > now() - interval '10 minutes') >= 8 then
      return jsonb_build_object('ok', false, 'error', 'locked', 'message', 'محاولات خاطئة كثيرة. يرجى الانتظار 10 دقائق ثم المحاولة مجددًا');
    end if;
    select * into m from members where name = trim(coalesce(b->>'name', '')) and active;
    if m.name is null or m.pw_hash = '' or extensions.crypt(coalesce(b->>'password', ''), m.pw_hash) <> m.pw_hash then
      insert into login_fails (name) values (coalesce(b->>'name', ''));
      if m.name is not null then perform a100_log(m.name, 'دخول مرفوض', '', case when b->>'src' = 'app' then 'التطبيق' else 'الموقع' end, '', ''); end if;
      delete from login_fails where at < now() - interval '1 day';
      return jsonb_build_object('ok', false, 'error', 'bad_login', 'message', 'الاسم أو كلمة المرور غير صحيحة');
    end if;
    delete from login_fails where name = m.name;
    delete from sessions where expires < now();
    tok := encode(extensions.gen_random_bytes(24), 'hex');
    insert into sessions (token, name, expires) values (tok, m.name, now() + interval '60 days');
    update members set last_login = now(), last_seen = now() where name = m.name;
    perform a100_log(m.name, 'دخول', '', case when b->>'src' = 'app' then 'التطبيق' else 'الموقع' end, '', '');
    return jsonb_build_object('ok', true, 'token', tok, 'user', a100_user(m));
  end if;

  -- ---------- signed-in routes (errors are turned into {ok:false})
  begin
    me := a100_auth(b->>'token', false);
    sup := me.role = 'supervisor';
    if me.last_seen is null or me.last_seen < now() - interval '2 minutes' then
      update members set last_seen = now() where name = me.name;
    end if;
    -- members see their own work only (tasks they own or share); supervisors see everything
    vis := case when sup then '{}'::text[] else array(select id from tasks where assignee = me.name or me.name = any(co)) end;

    case action

    when 'data' then
      return jsonb_build_object('ok', true, 'version', a100_ver(), 'scope', 'full', 'me', a100_user(me),
        'tasks', (select coalesce(jsonb_agg(a100_task(x) order by x.sort, x.id), '[]') from tasks x where sup or x.id = any(vis)),
        'pub', a100_pub(),
        'projects', (select coalesce(jsonb_agg(a100_proj(p) order by p.sort, p.id), '[]') from projects p),
        'suggestNew', case when sup then (select count(*) from suggestions where status = 'جديد') else 0 end,
        'approvals', (select coalesce(jsonb_agg(jsonb_build_object('row', id, 'item', item, 'before', a100_d(before), 'blocks', blocks,
                       'owner', owner, 'status', status, 'notes', notes) order by sort, id), '[]') from approvals),
        'team', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'title', title, 'role', role, 'seen', case when sup then a100_ts(last_seen) else '' end)
                   order by sort, name), '[]') from members where active and role <> 'client'),
        'lists', a100_lists(),
        'activity', (select coalesce(jsonb_agg(jsonb_build_object('at', z.at, 'by', z.by, 'action', z.action, 'id', z.ref, 'field', z.field,
                       'from', z.from_v, 'to', z.to_v) order by z.at desc, z.id desc), '[]')
                       from (select * from activity ac0 where ac0.action not in ('دخول', 'خروج', 'دخول مرفوض', 'فتح', 'تصدير', 'عرض')
                               and (sup or by = me.name or ref = any(vis)) order by at desc, id desc limit 80) z),
        'threads', (select coalesce(jsonb_object_agg(task_id, jsonb_build_object('n', c, 'last', last, 'by', lb)), '{}')
                      from (select task_id, count(*) c, max(at) last,
                                   (array_agg(by order by at desc, id desc))[1] lb from messages where sup or task_id = any(vis) group by task_id) q),
        'unread', (select count(*) from notifications where to_name = me.name and not read),
        'announcements', a100_ann(false),
        'pushOn', a100_push_on(),
        'pushKey', case when a100_push_on() then coalesce((select mt.v::jsonb->>'publicKey' from meta mt where mt.k = 'push_vapid'), '') else '' end);

    when 'setPassword' then
      if extensions.crypt(coalesce(b->>'old', ''), me.pw_hash) <> me.pw_hash then perform a100_fail('bad_login', 'كلمة المرور الحالية غير صحيحة'); end if;
      if length(coalesce(b->>'password', '')) < 6 then perform a100_fail('weak', 'يجب ألا تقل كلمة المرور عن 6 أحرف'); end if;
      update members set pw_hash = a100_hash(b->>'password'), must_change = false where name = me.name returning * into me;
      delete from sessions where name = me.name and token <> b->>'token';
      perform a100_log(me.name, 'كلمة مرور', me.name, 'تغيير', '', '');
      return jsonb_build_object('ok', true, 'token', b->>'token', 'user', a100_user(me));

    when 'updateTask' then
      if me.role = 'client' then perform a100_fail('forbidden', 'حساب العميل للاطلاع فقط'); end if;
      select * into t from tasks where id = b->>'id' for update;
      if t.id is null then perform a100_fail('not_found', 'حُذفت هذه المهمة أو تغيّر رقمها. يرجى تحديث الصفحة'); end if;
      if not sup and t.assignee <> me.name and not me.name = any(t.co) then
        perform a100_fail('forbidden', 'يمكنك تعديل مهامك فقط. تواصل مع المشرف لبقية المهام');
      end if;
      o := t;
      allowed := array['phase', 'title', 'priority', 'due', 'publish', 'needs', 'status', 'notes', 'checklist', 'link', 'flag'];
      if sup then allowed := allowed || array['assignee', 'with', 'supNote', 'project', 'parent']; end if;
      patch := coalesce(b->'patch', '{}'::jsonb);
      base := coalesce(b->'base', '{}'::jsonb);
      -- normalise + validate
      for k in select jsonb_object_keys(patch) loop
        if not k = any(allowed) then perform a100_fail('forbidden', 'لا تملك صلاحية تعديل «' || a100_label(k) || '»'); end if;
        if k = 'with' then
          patch := jsonb_set(patch, '{with}', to_jsonb(array_to_string(a100_names(patch->'with'), '، ')));
        elsif k = 'checklist' then
          patch := jsonb_set(patch, '{checklist}', a100_checklist(patch->'checklist'));
        elsif k = 'project' then
          v := trim(coalesce(patch->>k, ''));
          if v <> '' and not exists (select 1 from projects where id = v) then perform a100_fail('bad_value', 'مشروع غير معروف'); end if;
        elsif k = 'parent' then
          v := trim(coalesce(patch->>k, ''));
          if v <> '' then
            if v = t.id then perform a100_fail('bad_value', 'لا يمكن أن تكون المهمة فرعية من نفسها'); end if;
            -- no loops, at most 3 levels
            depth := 0; tmp := v;
            while tmp is not null loop
              if tmp = t.id then perform a100_fail('bad_value', 'هذا الربط يصنع حلقة بين المهام'); end if;
              depth := depth + 1;
              if depth > 2 then perform a100_fail('bad_value', 'المهام الفرعية حتى 3 مستويات فقط'); end if;
              select parent into tmp from tasks where id = tmp;
            end loop;
            if not exists (select 1 from tasks where id = v) then perform a100_fail('bad_value', 'المهمة الرئيسية غير موجودة'); end if;
          end if;
        else
          v := trim(coalesce(patch->>k, ''));
          if k in ('due', 'publish') then perform a100_date(v); end if;
          perform a100_check(k, v);
          patch := jsonb_set(patch, array[k], to_jsonb(left(v, case when k = 'flag' then 300 else 3000 end)));
        end if;
      end loop;
      -- the main assignee is never also a participant
      if patch ? 'with' or patch ? 'assignee' then
        names := array_remove(a100_names(coalesce(patch->'with', to_jsonb(array_to_string(t.co, '، ')))), coalesce(patch->>'assignee', t.assignee));
        if patch ? 'with' or names <> t.co then patch := jsonb_set(patch, '{with}', to_jsonb(array_to_string(names, '، '))); end if;
      end if;
      -- conflict: someone changed a field since this user opened it (checklist ticks are last-write-wins)
      res := a100_task(t);
      for k in select jsonb_object_keys(patch) loop
        continue when k = 'checklist';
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
          when 'phase'     then update tasks set phase = v where id = t.id;
          when 'title'     then update tasks set title = v where id = t.id;
          when 'priority'  then update tasks set priority = v where id = t.id;
          when 'due'       then update tasks set due = a100_date(v) where id = t.id;
          when 'publish'   then update tasks set publish = a100_date(v) where id = t.id;
          when 'needs'     then update tasks set needs = v where id = t.id;
          when 'status'    then update tasks set status = v, done_at = case when v = 'منجزة' then now() end where id = t.id;
          when 'notes'     then update tasks set notes = v where id = t.id;
          when 'supNote'   then update tasks set sup_note = v where id = t.id;
          when 'link'      then update tasks set link = v where id = t.id;
          when 'flag'      then update tasks set flag = v where id = t.id;
          when 'checklist' then update tasks set checklist = patch->'checklist' where id = t.id;
          when 'with'      then update tasks set co = case when v = '' then '{}' else string_to_array(v, '، ') end where id = t.id;
          when 'assignee'  then update tasks set assignee = v, role = coalesce((select title from members where name = v), role) where id = t.id;
          when 'project'   then update tasks set project = nullif(v, '') where id = t.id;
          when 'parent'    then update tasks set parent = nullif(v, ''),
                                 project = coalesce(project, (select p.project from tasks p where p.id = nullif(v, ''))) where id = t.id;
        end case;
        if k = 'checklist' then
          perform a100_log(me.name, 'تعديل', t.id, a100_label(k), a100_ck(o.checklist), a100_ck(patch->'checklist'));
        else
          perform a100_log(me.name, 'تعديل', t.id, a100_label(k), cur, v);
        end if;
      end loop;
      update tasks set updated_at = now() where id = t.id returning * into t;
      -- tell the right people
      owners_ := array[t.assignee] || t.co;
      if t.assignee <> o.assignee then
        perform a100_notify(array[t.assignee], 'assign', t.id, me.name, me.name || ' أسند إليك المهمة ' || t.id || ': ' || left(t.title, 90));
      end if;
      if t.co is distinct from o.co then
        perform a100_notify(array(select x from unnest(t.co) x where not x = any(o.co || o.assignee)), 'assign', t.id, me.name,
                            me.name || ' أضافك مشاركًا في ' || t.id || ': ' || left(t.title, 90));
      end if;
      if t.sup_note <> o.sup_note and t.sup_note <> '' then
        perform a100_notify(owners_, 'note', t.id, me.name, me.name || ' على ' || t.id || ': ' || left(t.sup_note, 140));
      end if;
      if t.status <> o.status then
        if t.status = 'مراجعة واعتماد' and not sup then
          perform a100_notify(a100_sups(), 'review', t.id, me.name, me.name || ' سلّم ' || t.id || ' للمراجعة: ' || left(t.title, 90));
        elsif sup and not me.name = any(owners_) then
          perform a100_notify(owners_, 'status', t.id, me.name,
            case when t.status = 'منجزة' and o.status = 'مراجعة واعتماد' then me.name || ' اعتمد ' || t.id || ' ✅ ' || left(t.title, 80)
                 when t.status = 'قيد التنفيذ' and o.status = 'مراجعة واعتماد' then me.name || ' أعاد ' || t.id || ' للتعديل: ' || left(t.title, 80)
                 else me.name || ' نقل ' || t.id || ' إلى «' || t.status || '»' end);
        end if;
      end if;
      if t.flag <> o.flag then
        if t.flag <> '' then
          perform a100_notify(a100_sups() || owners_, 'flag', t.id, me.name, me.name || ' أبلغ عن تعثّر في ' || t.id || ': ' || left(t.flag, 140));
        else
          perform a100_notify(owners_, 'flag', t.id, me.name, me.name || ' رفع علامة التعثّر عن ' || t.id);
        end if;
      end if;
      if t.due is distinct from o.due and sup and not me.name = any(owners_) then
        perform a100_notify(owners_, 'due', t.id, me.name, me.name || ' غيّر موعد ' || t.id || ' إلى ' || coalesce(nullif(a100_d(t.due), ''), 'بلا موعد'));
      end if;
      perform a100_push_flush();
      return jsonb_build_object('ok', true, 'task', a100_task(t), 'version', a100_bump());

    when 'addTask' then
      if me.role = 'client' then perform a100_fail('forbidden', 'حساب العميل للاطلاع فقط'); end if;
      patch := coalesce(b->'task', '{}'::jsonb);
      -- offline replays carry a client id: never create the same task twice
      if coalesce(patch->>'cid', '') <> '' then
        select * into t from tasks where cid = patch->>'cid';
        if t.id is not null then return jsonb_build_object('ok', true, 'task', a100_task(t), 'version', a100_ver(), 'dup', true); end if;
      end if;
      perform a100_check('phase', coalesce(patch->>'phase', ''));
      perform a100_check('title', trim(coalesce(patch->>'title', '')));
      perform a100_check('priority', coalesce(patch->>'priority', ''));
      perform a100_check('status', coalesce(nullif(patch->>'status', ''), 'لم تبدأ'));
      v := case when sup then coalesce(nullif(patch->>'assignee', ''), me.name) else me.name end;
      perform a100_check('assignee', v);
      tmp := nullif(trim(coalesce(patch->>'parent', '')), '');
      if tmp is not null then
        select * into o from tasks where id = tmp;
        if o.id is null then perform a100_fail('bad_value', 'المهمة الرئيسية غير موجودة'); end if;
        if not sup and not o.id = any(vis) then perform a100_fail('forbidden', 'تضيف مهاماً فرعية لمهامك فقط'); end if;
        depth := 1; cur := o.parent;
        while cur is not null loop depth := depth + 1; select parent into cur from tasks where id = cur; end loop;
        if depth > 2 then perform a100_fail('bad_value', 'المهام الفرعية حتى 3 مستويات فقط'); end if;
      end if;
      cur := coalesce(nullif(trim(coalesce(patch->>'project', '')), ''), o.project);
      if cur is not null and not exists (select 1 from projects where id = cur) then cur := null; end if;
      letter := coalesce(jsonb_build_object('تجهيز', 'A', '1. التشويق', 'B', '2. الإعلان', 'C', '3. الحكاية', 'D',
                  '4. يوم الحفل', 'E', '5. الإرث', 'F', 'أفكار مقترحة', 'G')->>(patch->>'phase'), 'N');
      select coalesce(max((substring(id from '^[A-Z]+(\d+)$'))::int), 0) + 1 into n from tasks where id ~ ('^' || letter || '\d+$');
      insert into tasks (id, phase, assignee, role, title, priority, due, publish, needs, status, notes, sup_note, co, sort, cid, checklist, project, parent)
      values (letter || n, patch->>'phase', v, coalesce((select title from members where name = v), ''), left(trim(patch->>'title'), 3000),
              coalesce(nullif(patch->>'priority', ''), '2 - مهمة'), a100_date(patch->>'due'), a100_date(patch->>'publish'),
              left(coalesce(patch->>'needs', ''), 3000), coalesce(nullif(patch->>'status', ''), 'لم تبدأ'), left(coalesce(patch->>'notes', ''), 3000),
              case when sup then left(coalesce(patch->>'supNote', ''), 3000) else '' end,
              case when sup then array_remove(a100_names(patch->'with'), v) else '{}' end,
              (select coalesce(max(sort), 0) + 1 from tasks), nullif(patch->>'cid', ''),
              case when patch ? 'checklist' then a100_checklist(patch->'checklist') else '[]'::jsonb end, cur, tmp)
      returning * into t;
      perform a100_log(me.name, 'إضافة', t.id, case when t.parent is not null then 'مهمة فرعية من ' || t.parent else 'المهمة' end, '', t.title);
      perform a100_notify(array[t.assignee] || t.co, 'assign', t.id, me.name, me.name || ' أضاف لك مهمة جديدة ' || t.id || ': ' || left(t.title, 90));
      perform a100_push_flush();
      return jsonb_build_object('ok', true, 'task', a100_task(t), 'version', a100_bump());

    when 'deleteTask' then
      if not sup then perform a100_fail('forbidden', 'هذا الإجراء متاح للمشرفين فقط'); end if;
      delete from tasks where id = b->>'id' returning * into t;
      if t.id is null then perform a100_fail('not_found', 'المهمة غير موجودة'); end if;
      delete from notifications where task_id = t.id;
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
      return jsonb_build_object('ok', true, 'users', (select coalesce(jsonb_agg(jsonb_build_object('name', u.name, 'title', u.title, 'role', u.role,
        'active', u.active, 'mustChange', u.must_change, 'lastLogin', a100_ts(u.last_login), 'phone', u.phone,
        'lastAction', coalesce((select a100_ts(max(x.at)) from activity x where x.by = u.name), ''),
        'devices', (select count(*) from push_subs s where s.name = u.name)) order by u.sort, u.name), '[]') from members u));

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
      if not sup and not coalesce(b->>'id', '') = any(vis) then perform a100_fail('forbidden', 'المحادثة لأصحاب المهمة والمشرفين'); end if;
      return jsonb_build_object('ok', true, 'id', b->>'id', 'messages', a100_messages(b->>'id'), 'version', a100_ver());

    when 'postMessage' then
      if me.role = 'client' then perform a100_fail('forbidden', 'حساب العميل للاطلاع فقط'); end if;
      select * into t from tasks where id = b->>'id';
      if t.id is null then perform a100_fail('not_found', 'المهمة غير موجودة'); end if;
      if not sup and t.assignee <> me.name and not me.name = any(t.co) then
        perform a100_fail('forbidden', 'المحادثة لأصحاب المهمة والمشرفين');
      end if;
      if coalesce(b->>'cid', '') <> '' and exists (select 1 from messages where cid = b->>'cid') then
        return jsonb_build_object('ok', true, 'id', t.id, 'messages', a100_messages(t.id), 'version', a100_ver(), 'dup', true);
      end if;
      v := left(trim(coalesce(b->>'text', '')), 1500);
      if v = '' then perform a100_fail('bad_value', 'اكتب الرسالة أولًا'); end if;
      insert into messages (task_id, by, text, cid) values (t.id, me.name, v, nullif(b->>'cid', ''));
      perform a100_log(me.name, 'رسالة', t.id, 'المحادثة', '', left(v, 120));
      -- @mentions get their own notice; everyone else on the thread gets one collapsed chat notice
      names := array(select x.name from members x where x.active and x.role <> 'client' and x.name <> me.name and strpos(v, '@' || x.name) > 0);
      perform a100_notify(names, 'mention', t.id, me.name, me.name || ' في ' || t.id || ': ' || left(v, 140));
      perform a100_notify(array(select distinct y from unnest(array[t.assignee] || t.co || array(select distinct z.by from messages z where z.task_id = t.id)) y
                                 where not y = any(names)), 'chat', t.id, me.name, me.name || ' في ' || t.id || ': ' || left(v, 140));
      perform a100_push_flush();
      return jsonb_build_object('ok', true, 'id', t.id, 'messages', a100_messages(t.id), 'version', a100_bump());

    when 'notifications' then
      return jsonb_build_object('ok', true, 'unread', (select count(*) from notifications where to_name = me.name and not read),
        'items', (select coalesce(jsonb_agg(jsonb_build_object('id', z.id, 'at', z.at, 'kind', z.kind, 'task', coalesce(z.task_id, ''), 'by', z.by,
                    'text', z.text, 'read', z.read) order by z.at desc, z.id desc), '[]')
                    from (select * from notifications where to_name = me.name order by at desc, id desc limit 60) z));

    when 'readNotifications' then
      if coalesce((b->>'all')::boolean, false) then
        update notifications set read = true where to_name = me.name and not read;
      elsif coalesce(b->>'task', '') <> '' then
        update notifications set read = true where to_name = me.name and not read and task_id = b->>'task';
      else
        update notifications set read = true where to_name = me.name and not read
           and id in (select (x)::bigint from jsonb_array_elements_text(coalesce(b->'ids', '[]'::jsonb)) x);
      end if;
      return jsonb_build_object('ok', true, 'unread', (select count(*) from notifications where to_name = me.name and not read));

    when 'postAnnouncement' then
      if not sup then perform a100_fail('forbidden', 'التعميمات للمشرفين فقط'); end if;
      v := left(trim(coalesce(b->>'text', '')), 1000);
      if v = '' then perform a100_fail('bad_value', 'اكتب نص التعميم أولًا'); end if;
      k := case when b->>'level' in ('urgent', 'important', 'info') then b->>'level' else 'info' end;
      if coalesce(b->>'link', '') <> '' and b->>'link' !~* '^https?://' then perform a100_fail('bad_value', 'الرابط يجب أن يبدأ بـ https://'); end if;
      insert into announcements (by, text, level, starts_at, ends_at, public, link)
      values (me.name, v, k, coalesce(nullif(b->>'startsAt', '')::timestamptz, now()), nullif(b->>'endsAt', '')::timestamptz,
              coalesce((b->>'public')::boolean, false), coalesce(b->>'link', '')) returning id into n;
      perform a100_log(me.name, 'تعميم', n::text, case k when 'urgent' then 'عاجل' when 'important' then 'مهم' else 'عام' end, '', left(v, 160));
      if coalesce((b->>'notify')::boolean, true) then
        perform a100_notify(array(select name from members where active and role <> 'client'), 'announce', null, me.name,
          case when k = 'urgent' then '🔴 ' else '' end || me.name || ': ' || left(v, 160));
      end if;
      perform a100_push_flush();
      return jsonb_build_object('ok', true, 'id', n, 'version', a100_bump());

    when 'deleteAnnouncement' then
      if not sup then perform a100_fail('forbidden', 'التعميمات للمشرفين فقط'); end if;
      update announcements set active = false where id = (b->>'id')::int returning * into an;
      if an.id is not null then perform a100_log(me.name, 'تعميم', an.id::text, 'إيقاف', left(an.text, 160), ''); end if;
      return jsonb_build_object('ok', true, 'version', a100_bump());

    when 'setPhone' then
      v := coalesce(nullif(trim(b->>'name'), ''), me.name);
      if v <> me.name and not sup then perform a100_fail('forbidden', 'تعدّل رقمك فقط'); end if;
      update members set phone = a100_phone(b->>'phone') where name = v returning * into m;
      if m.name is null then perform a100_fail('not_found', 'العضو غير موجود'); end if;
      perform a100_log(me.name, 'جوال', m.name, 'رقم الجوال', '', '');
      return jsonb_build_object('ok', true, 'name', m.name, 'phone', m.phone);

    when 'logReminder' then
      if not sup then perform a100_fail('forbidden', 'هذا الإجراء متاح للمشرفين فقط'); end if;
      perform a100_log(me.name, 'تذكير', coalesce(b->>'name', ''), coalesce(nullif(b->>'via', ''), 'واتساب'), '', left(coalesce(b->>'text', ''), 200));
      return jsonb_build_object('ok', true, 'version', a100_bump());

    when 'subscribePush' then
      if coalesce(b#>>'{sub,endpoint}', '') !~ '^https://' or coalesce(b#>>'{sub,keys,p256dh}', '') = '' or coalesce(b#>>'{sub,keys,auth}', '') = '' then
        perform a100_fail('bad_value', 'اشتراك الإشعارات غير صالح');
      end if;
      insert into push_subs (endpoint, name, p256dh, auth, ua)
      values (b#>>'{sub,endpoint}', me.name, b#>>'{sub,keys,p256dh}', b#>>'{sub,keys,auth}', left(coalesce(b->>'ua', ''), 200))
      on conflict (endpoint) do update set name = excluded.name, p256dh = excluded.p256dh, auth = excluded.auth, ua = excluded.ua, at = now();
      delete from push_subs where name = me.name and endpoint not in (select endpoint from push_subs where name = me.name order by at desc limit 6);
      perform a100_log(me.name, 'إشعارات', '', 'تفعيل على جهاز', '', left(coalesce(b->>'ua', ''), 60));
      return jsonb_build_object('ok', true, 'pushOn', a100_push_on(), 'devices', (select count(*) from push_subs where name = me.name));

    when 'unsubscribePush' then
      delete from push_subs where endpoint = b->>'endpoint' and name = me.name;
      return jsonb_build_object('ok', true);

    when 'testPush' then
      perform a100_notify(array[me.name], 'test', null, '', 'وصلت الإشعارات إلى هذا الجهاز ✅ ستصلك هنا المهام الجديدة والرسائل والتذكيرات.');
      n := a100_push_flush();
      return jsonb_build_object('ok', true, 'sent', n, 'pushOn', a100_push_on(), 'devices', (select count(*) from push_subs where name = me.name), 'version', a100_bump());

    when 'notes' then
      return jsonb_build_object('ok', true, 'notes', (select coalesce(jsonb_agg(a100_note(x) order by x.pinned desc, x.updated_at desc), '[]')
                                                        from notes x where x.owner = me.name and not x.deleted));

    when 'saveNote' then
      patch := coalesce(b->'note', '{}'::jsonb);
      v := coalesce(nullif(trim(patch->>'id'), ''), gen_random_uuid()::text);
      if length(v) > 64 then perform a100_fail('bad_value', 'معرّف غير صالح'); end if;
      select * into nt from notes where id = v;
      if nt.id is not null and nt.owner <> me.name then perform a100_fail('forbidden', 'هذه الملاحظة ليست لك'); end if;
      tmp := left(coalesce(patch->>'text', ''), 4000);
      if nt.id is null and trim(tmp) = '' then perform a100_fail('bad_value', 'اكتب الملاحظة أولًا'); end if;
      if nt.id is null and (select count(*) from notes where owner = me.name and not deleted) >= 2000 then
        perform a100_fail('bad_value', 'وصلت إلى الحد الأقصى للملاحظات (2000). احذف القديم أولًا');
      end if;
      if coalesce(patch->>'taskId', '') <> '' and not exists (select 1 from tasks where id = patch->>'taskId') then patch := jsonb_set(patch, '{taskId}', '""'); end if;
      insert into notes (id, owner, text, task_id, pinned, done, color, remind_at)
      values (v, me.name, tmp, nullif(patch->>'taskId', ''), coalesce((patch->>'pinned')::boolean, false), coalesce((patch->>'done')::boolean, false),
              left(coalesce(patch->>'color', ''), 20), nullif(patch->>'remindAt', '')::timestamptz)
      on conflict (id) do update set
        text      = case when patch ? 'text' then excluded.text else notes.text end,
        task_id   = case when patch ? 'taskId' then excluded.task_id else notes.task_id end,
        pinned    = case when patch ? 'pinned' then excluded.pinned else notes.pinned end,
        done      = case when patch ? 'done' then excluded.done else notes.done end,
        color     = case when patch ? 'color' then excluded.color else notes.color end,
        remind_at = case when patch ? 'remindAt' then excluded.remind_at else notes.remind_at end,
        reminded  = case when patch ? 'remindAt' then false else notes.reminded end,
        deleted   = case when patch ? 'deleted' then coalesce((patch->>'deleted')::boolean, false) else notes.deleted end,
        updated_at = now()
      returning * into nt;
      return jsonb_build_object('ok', true, 'note', a100_note(nt));

    when 'deleteNote' then
      update notes set deleted = true, updated_at = now() where id = b->>'id' and owner = me.name;
      return jsonb_build_object('ok', true);

    when 'report' then
      if not sup then perform a100_fail('forbidden', 'التقارير للمشرفين فقط'); end if;
      return jsonb_build_object('ok', true,
        'days', (select coalesce(jsonb_agg(jsonb_build_object('d', d, 'n', c) order by d), '[]')
                   from (select to_char((at at time zone 'Asia/Riyadh')::date, 'YYYY-MM-DD') d, count(*) c
                           from activity where at > now() - interval '60 days' group by 1) q),
        'people', (select coalesce(jsonb_object_agg(by, c), '{}') from (select by, count(*) c from activity where at > now() - interval '7 days' group by by) q),
        'doneDays', (select coalesce(jsonb_agg(jsonb_build_object('d', d, 'n', c) order by d), '[]')
                       from (select to_char((first_done at time zone 'Asia/Riyadh')::date, 'YYYY-MM-DD') d, count(*) c
                               from (select ref, min(at) first_done from activity where field = 'الحالة' and to_v = 'منجزة' group by ref) f
                              group by 1) q),
        'messages', (select count(*) from messages),
        'reminders', (select count(*) from activity ac where ac.action = 'تذكير' and ac.at > now() - interval '7 days'));


    -- ---------- v3: sign out, page/app opens, exports
    when 'logout' then
      delete from sessions where token = b->>'token';
      perform a100_log(me.name, 'خروج', '', case when b->>'src' = 'app' then 'التطبيق' else 'الموقع' end, '', '');
      return jsonb_build_object('ok', true);

    when 'track' then
      k := coalesce(b->>'kind', '');
      if k = 'open' then
        v := case when b->>'src' = 'app' then 'التطبيق' else 'الموقع' end;
        if not exists (select 1 from activity ac0 where ac0.by = me.name and ac0.action = 'فتح' and ac0.field = v and ac0.at > now() - interval '30 minutes') then
          perform a100_log(me.name, 'فتح', '', v, '', '');
        end if;
      elsif k in ('export', 'print', 'present') then
        perform a100_log(me.name, case k when 'present' then 'عرض' else 'تصدير' end, left(coalesce(b->>'ref', ''), 60), left(coalesce(b->>'detail', ''), 60), '', '');
      end if;
      return jsonb_build_object('ok', true);

    -- ---------- v3: activity log (supervisors)
    when 'log' then
      if not sup then perform a100_fail('forbidden', 'السجل للمشرفين فقط'); end if;
      n := least(greatest(coalesce((b->>'limit')::int, 100), 1), 300);
      select coalesce(jsonb_agg(jsonb_build_object('id', z.id, 'at', z.at, 'by', z.by, 'action', z.action, 'ref', z.ref, 'field', z.field,
               'from', z.from_v, 'to', z.to_v, 'src', z.src) order by z.id desc), '[]')
        into res
        from (select * from activity ac
               where (coalesce(b->>'by', '') = '' or ac.by = b->>'by')
                 and (coalesce(b->>'action', '') = '' or ac.action = b->>'action')
                 and (coalesce(b->>'ref', '') = '' or ac.ref = b->>'ref')
                 and (coalesce(b->>'q', '') = '' or concat_ws(' ', ac.by, ac.action, ac.ref, ac.field, ac.from_v, ac.to_v) ilike '%' || (b->>'q') || '%')
                 and (coalesce(b->>'from', '') = '' or (ac.at at time zone 'Asia/Riyadh')::date >= a100_date(b->>'from'))
                 and (coalesce(b->>'to', '') = '' or (ac.at at time zone 'Asia/Riyadh')::date <= a100_date(b->>'to'))
                 and (coalesce((b->>'before')::bigint, 0) = 0 or ac.id < (b->>'before')::bigint)
                 and (not coalesce((b->>'hideOpen')::boolean, false) or ac.action <> 'فتح')
               order by ac.id desc limit n + 1) z;
      return jsonb_build_object('ok', true, 'more', jsonb_array_length(res) > n,
        'items', case when jsonb_array_length(res) > n then res - n else res end);

    when 'logStats' then
      if not sup then perform a100_fail('forbidden', 'السجل للمشرفين فقط'); end if;
      n := least(greatest(coalesce((b->>'days')::int, 30), 1), 120);
      return jsonb_build_object('ok', true,
        'perDay', (select coalesce(jsonb_agg(jsonb_build_object('d', d, 'n', c) order by d), '[]')
                     from (select to_char((at at time zone 'Asia/Riyadh')::date, 'YYYY-MM-DD') d, count(*) c from activity ac0
                            where at > now() - make_interval(days => n) and ac0.action <> 'فتح' group by 1) q),
        'perPerson', (select coalesce(jsonb_agg(jsonb_build_object('by', by, 'n', c) order by c desc), '[]')
                        from (select by, count(*) c from activity ac0 where ac0.at > now() - make_interval(days => n) and ac0.action <> 'فتح' group by by) q),
        'perAction', (select coalesce(jsonb_agg(jsonb_build_object('action', q.act, 'n', q.c) order by c desc), '[]')
                        from (select ac0.action act, count(*) c from activity ac0 where ac0.at > now() - make_interval(days => n) group by ac0.action) q),
        'people', (select coalesce(jsonb_agg(jsonb_build_object('name', u.name, 'title', u.title, 'role', u.role, 'seen', a100_ts(u.last_seen),
                     'lastLogin', a100_ts(u.last_login), 'lastAction', coalesce((select a100_ts(max(x.at)) from activity x where x.by = u.name and x.action not in ('فتح', 'دخول', 'خروج')), ''))
                     order by u.last_seen desc nulls last), '[]') from members u where u.active));

    -- ---------- v3: projects
    when 'saveProject' then
      if not sup then perform a100_fail('forbidden', 'المشاريع يديرها المشرفون'); end if;
      jx := coalesce(b->'project', '{}'::jsonb);
      v := left(trim(coalesce(jx->>'name', '')), 120);
      if v = '' then perform a100_fail('bad_value', 'اكتب اسم المشروع'); end if;
      if coalesce(jx->>'color', '') !~ '^(#[0-9a-fA-F]{6})?$' then perform a100_fail('bad_value', 'لون غير صالح'); end if;
      k := coalesce(nullif(jx->>'status', ''), 'نشط');
      if k not in ('نشط', 'مكتمل', 'مؤرشف') then perform a100_fail('bad_value', 'حالة غير معروفة'); end if;
      if coalesce(jx->>'owner', '') <> '' then perform a100_check('assignee', jx->>'owner'); end if;
      select * into pj from projects where id = coalesce(jx->>'id', '');
      if pj.id is null then
        select 'P' || (coalesce(max((substring(id from '^P(\d+)$'))::int), 0) + 1) into tmp from projects;
        insert into projects (id, name, descr, color, owner, status, sort, created_by)
        values (tmp, v, left(coalesce(jx->>'descr', ''), 2000), coalesce(jx->>'color', ''), coalesce(jx->>'owner', ''), k,
                (select coalesce(max(sort), 0) + 1 from projects), me.name) returning * into pj;
        perform a100_log(me.name, 'مشروع', pj.id, 'إنشاء', '', v);
      else
        update projects set name = v, descr = left(coalesce(jx->>'descr', descr), 2000), color = coalesce(jx->>'color', color),
               owner = coalesce(jx->>'owner', owner), status = k, updated_at = now() where id = pj.id returning * into pj;
        perform a100_log(me.name, 'مشروع', pj.id, 'تعديل', '', v);
      end if;
      return jsonb_build_object('ok', true, 'project', a100_proj(pj), 'version', a100_bump());

    when 'deleteProject' then
      if not sup then perform a100_fail('forbidden', 'المشاريع يديرها المشرفون'); end if;
      delete from projects where id = b->>'id' returning * into pj;
      if pj.id is null then perform a100_fail('not_found', 'المشروع غير موجود'); end if;
      perform a100_log(me.name, 'مشروع', pj.id, 'حذف', pj.name, '');
      return jsonb_build_object('ok', true, 'version', a100_bump());

    -- ---------- v3: mind map (ideas are shared by the team; task nodes follow the same privacy as tasks)
    when 'mind' then
      return jsonb_build_object('ok', true,
        'ideas', (select coalesce(jsonb_agg(a100_idea(i) order by i.created_at), '[]') from ideas i where not i.deleted),
        'links', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'a', l.a, 'b', l.b, 'label', l.label, 'by', l.by) order by l.id), '[]')
                    from links l where sup or ((l.a not like 't:%' or substr(l.a, 3) = any(vis)) and (l.b not like 't:%' or substr(l.b, 3) = any(vis)))),
        'pos', (select coalesce(jsonb_object_agg(mp.ref, jsonb_build_object('x', mp.x, 'y', mp.y)), '{}') from mind_pos mp
                 where sup or mp.ref not like 't:%' or substr(mp.ref, 3) = any(vis)));

    when 'saveIdea' then
      if me.role = 'client' then perform a100_fail('forbidden', 'حساب العميل للاطلاع فقط'); end if;
      jx := coalesce(b->'idea', '{}'::jsonb);
      v := coalesce(nullif(trim(jx->>'id'), ''), gen_random_uuid()::text);
      if length(v) > 64 then perform a100_fail('bad_value', 'معرّف غير صالح'); end if;
      select * into ide from ideas where id = v;
      if ide.id is not null and ide."by" <> me.name and not sup then perform a100_fail('forbidden', 'تعدّل أفكارك فقط'); end if;
      tmp := left(trim(coalesce(jx->>'title', ide.title, '')), 200);
      if tmp = '' then perform a100_fail('bad_value', 'اكتب الفكرة أولاً'); end if;
      if coalesce(jx->>'project', '') <> '' and not exists (select 1 from projects where id = jx->>'project') then jx := jx - 'project'; end if;
      insert into ideas (id, title, body, color, x, y, by, project)
      values (v, tmp, left(coalesce(jx->>'body', ''), 4000), left(coalesce(jx->>'color', ''), 20),
              coalesce((jx->>'x')::real, 0), coalesce((jx->>'y')::real, 0), me.name, nullif(jx->>'project', ''))
      on conflict (id) do update set
        title = excluded.title,
        body = case when jx ? 'body' then excluded.body else ideas.body end,
        color = case when jx ? 'color' then excluded.color else ideas.color end,
        x = case when jx ? 'x' then excluded.x else ideas.x end,
        y = case when jx ? 'y' then excluded.y else ideas.y end,
        project = case when jx ? 'project' then excluded.project else ideas.project end,
        deleted = false, updated_at = now()
      returning * into ide;
      if ide.created_at = ide.updated_at then perform a100_log(me.name, 'فكرة', ide.id, 'إضافة', '', tmp); end if;
      return jsonb_build_object('ok', true, 'idea', a100_idea(ide), 'version', a100_bump());

    when 'deleteIdea' then
      select * into ide from ideas where id = b->>'id';
      if ide.id is null then perform a100_fail('not_found', 'الفكرة غير موجودة'); end if;
      if ide."by" <> me.name and not sup then perform a100_fail('forbidden', 'تحذف أفكارك فقط'); end if;
      update ideas set deleted = true, updated_at = now() where id = ide.id;
      delete from links l where l.a = 'i:' || ide.id or l.b = 'i:' || ide.id;
      perform a100_log(me.name, 'فكرة', ide.id, 'حذف', ide.title, '');
      return jsonb_build_object('ok', true, 'version', a100_bump());

    when 'ideaToTask' then
      if not sup then perform a100_fail('forbidden', 'تحويل الأفكار لمهام للمشرفين'); end if;
      select * into ide from ideas where id = b->>'id' and not deleted;
      if ide.id is null then perform a100_fail('not_found', 'الفكرة غير موجودة'); end if;
      res := api('addTask', jsonb_build_object('token', b->>'token', 'src', b->>'src', 'task', jsonb_build_object(
        'title', ide.title, 'notes', ide.body, 'phase', coalesce(nullif(b->>'phase', ''), 'أفكار مقترحة'),
        'assignee', coalesce(b->>'assignee', ''), 'due', coalesce(b->>'due', ''), 'priority', coalesce(nullif(b->>'priority', ''), '3 - مقترحة'),
        'project', coalesce(ide.project, ''))));
      if coalesce((res->>'ok')::boolean, false) then
        update ideas set task = res#>>'{task,id}', updated_at = now() where id = ide.id;
        if not exists (select 1 from links l where least(l.a, l.b) = least('i:' || ide.id, 't:' || (res#>>'{task,id}'))
                                                and greatest(l.a, l.b) = greatest('i:' || ide.id, 't:' || (res#>>'{task,id}'))) then
          insert into links (a, b, label, by) values ('i:' || ide.id, 't:' || (res#>>'{task,id}'), 'صارت مهمة', me.name);
        end if;
        perform a100_log(me.name, 'فكرة', ide.id, 'تحويل لمهمة', ide.title, res#>>'{task,id}');
      end if;
      return res;

    when 'saveLink' then
      if me.role = 'client' then perform a100_fail('forbidden', 'حساب العميل للاطلاع فقط'); end if;
      v := coalesce(b->>'a', ''); tmp := coalesce(b->>'b', '');
      if v = tmp or v !~ '^(root|[tpi]:.+)$' or tmp !~ '^(root|[tpi]:.+)$' then perform a100_fail('bad_value', 'ربط غير صالح'); end if;
      foreach k in array array[v, tmp] loop
        if k like 't:%' and not (sup or substr(k, 3) = any(vis)) then perform a100_fail('forbidden', 'تربط مهامك فقط'); end if;
        if k like 't:%' and not exists (select 1 from tasks where id = substr(k, 3)) then perform a100_fail('not_found', 'المهمة غير موجودة'); end if;
        if k like 'p:%' and not exists (select 1 from projects where id = substr(k, 3)) then perform a100_fail('not_found', 'المشروع غير موجود'); end if;
        if k like 'i:%' and not exists (select 1 from ideas where id = substr(k, 3) and not deleted) then perform a100_fail('not_found', 'الفكرة غير موجودة'); end if;
      end loop;
      select l.id into n from links l where least(l.a, l.b) = least(v, tmp) and greatest(l.a, l.b) = greatest(v, tmp);
      if n is null then
        insert into links (a, b, label, by) values (v, tmp, left(coalesce(b->>'label', ''), 80), me.name) returning links.id into n;
      else
        update links set label = left(coalesce(b->>'label', ''), 80) where links.id = n;
      end if;
      perform a100_log(me.name, 'ربط', v, tmp, '', coalesce(b->>'label', ''));
      return jsonb_build_object('ok', true, 'id', n, 'version', a100_bump());

    when 'deleteLink' then
      delete from links l where l.id = (b->>'id')::bigint and (sup or l.by = me.name) returning l.a, l.b into v, tmp;
      if v is null then perform a100_fail('forbidden', 'تحذف روابطك فقط'); end if;
      return jsonb_build_object('ok', true, 'version', a100_bump());

    when 'savePos' then
      for jx in select * from jsonb_array_elements(coalesce(b->'pos', '[]'::jsonb)) limit 500 loop
        k := jx->>'ref';
        continue when k is null or (jx->>'x') is null or (jx->>'y') is null;
        if k like 'i:%' then
          update ideas set x = (jx->>'x')::real, y = (jx->>'y')::real where id = substr(k, 3) and (sup or by = me.name);
        elsif sup then
          insert into mind_pos (ref, x, y, by) values (k, (jx->>'x')::real, (jx->>'y')::real, me.name)
          on conflict (ref) do update set x = excluded.x, y = excluded.y, by = excluded.by, at = now();
        end if;
      end loop;
      return jsonb_build_object('ok', true);

    -- ---------- v3: suggestion box
    when 'suggestions' then
      return jsonb_build_object('ok', true, 'items', (select coalesce(jsonb_agg(a100_sug(s, sup, me.name) order by s.at desc), '[]')
                                                         from suggestions s where sup or s.by = me.name));

    when 'suggest' then
      if me.role = 'client' then perform a100_fail('forbidden', 'حساب العميل للاطلاع فقط'); end if;
      if coalesce(b->>'cid', '') <> '' then
        select * into sg from suggestions where cid = b->>'cid';
        if sg.id is not null then return jsonb_build_object('ok', true, 'item', a100_sug(sg, sup, me.name), 'dup', true); end if;
      end if;
      v := left(trim(coalesce(b->>'text', '')), 2000);
      if v = '' then perform a100_fail('bad_value', 'اكتب اقتراحك أولاً'); end if;
      insert into suggestions (by, anon, kind, text, cid)
      values (me.name, coalesce((b->>'anon')::boolean, false), left(coalesce(b->>'kind', ''), 40), v, nullif(b->>'cid', ''))
      returning * into sg;
      perform a100_log(case when sg.anon then 'عضو في الفريق' else me.name end, 'اقتراح', sg.id::text, 'جديد', '', left(v, 160));
      perform a100_notify(array(select x2 from unnest(a100_sups()) x2 where x2 <> me.name), 'suggest', null, case when sg.anon then '' else me.name end,
        case when sg.anon then 'اقتراح جديد بدون اسم: ' else me.name || ' اقترح: ' end || left(v, 140));
      perform a100_push_flush();
      return jsonb_build_object('ok', true, 'item', a100_sug(sg, sup, me.name), 'version', a100_bump());

    when 'replySuggestion' then
      if not sup then perform a100_fail('forbidden', 'الرد على الاقتراحات للمشرفين'); end if;
      select * into sg from suggestions where id = (b->>'id')::bigint;
      if sg.id is null then perform a100_fail('not_found', 'الاقتراح غير موجود'); end if;
      k := coalesce(nullif(b->>'status', ''), sg.status);
      if k not in ('جديد', 'قيد الدراسة', 'تم اعتمادها', 'مؤجلة') then perform a100_fail('bad_value', 'حالة غير معروفة'); end if;
      v := case when b ? 'reply' then left(trim(coalesce(b->>'reply', '')), 2000) else sg.reply end;
      update suggestions set status = k, reply = v,
             reply_by = case when v <> sg.reply then me.name else reply_by end,
             reply_at = case when v <> sg.reply then now() else reply_at end,
             task = coalesce(nullif(b->>'task', ''), task)
       where id = sg.id returning * into sg;
      perform a100_log(me.name, 'اقتراح', sg.id::text, case when b ? 'reply' then 'رد' else 'الحالة' end, '', coalesce(nullif(v, ''), k));
      perform a100_notify(array[sg."by"], 'suggest', null, me.name,
        me.name || case when b ? 'reply' and v <> '' then ' ردّ على اقتراحك: ' || left(v, 120) else ' غيّر حالة اقتراحك إلى «' || k || '»' end);
      perform a100_push_flush();
      return jsonb_build_object('ok', true, 'item', a100_sug(sg, sup, me.name), 'version', a100_bump());

    -- ---------- v3: library of important links (supervisors add, everyone reads)
    when 'resources' then
      return jsonb_build_object('ok', true, 'items', (select coalesce(jsonb_agg(a100_res(r) order by r.pinned desc, r.created_at desc), '[]')
                                                         from resources r where not r.deleted));

    when 'saveResource' then
      if not sup then perform a100_fail('forbidden', 'المكتبة يديرها المشرفون'); end if;
      jx := coalesce(b->'item', '{}'::jsonb);
      v := left(trim(coalesce(jx->>'title', '')), 200);
      if v = '' then perform a100_fail('bad_value', 'اكتب العنوان'); end if;
      tmp := trim(coalesce(jx->>'url', ''));
      if tmp <> '' and tmp !~* '^https?://' then perform a100_fail('bad_value', 'الرابط يجب أن يبدأ بـ https://'); end if;
      if tmp = '' and trim(coalesce(jx->>'body', '')) = '' then perform a100_fail('bad_value', 'أضف رابطاً أو نصاً'); end if;
      select * into rs from resources where id = coalesce((jx->>'id')::bigint, 0) and not deleted;
      if rs.id is null then
        insert into resources (title, url, category, body, pinned, by)
        values (v, tmp, coalesce(nullif(left(trim(jx->>'category'), 60), ''), 'أخرى'), left(coalesce(jx->>'body', ''), 20000),
                coalesce((jx->>'pinned')::boolean, false), me.name) returning * into rs;
        perform a100_log(me.name, 'مكتبة', rs.id::text, 'إضافة', '', v);
        if coalesce((b->>'notify')::boolean, false) then
          perform a100_notify(array(select name from members where active and role <> 'client'), 'library', null, me.name, me.name || ' أضاف إلى المكتبة: ' || v);
          perform a100_push_flush();
        end if;
      else
        update resources set title = v, url = tmp, category = coalesce(nullif(left(trim(jx->>'category'), 60), ''), category),
               body = left(coalesce(jx->>'body', body), 20000), pinned = coalesce((jx->>'pinned')::boolean, pinned), updated_at = now()
         where id = rs.id returning * into rs;
        perform a100_log(me.name, 'مكتبة', rs.id::text, 'تعديل', '', v);
      end if;
      return jsonb_build_object('ok', true, 'item', a100_res(rs), 'version', a100_bump());

    when 'deleteResource' then
      if not sup then perform a100_fail('forbidden', 'المكتبة يديرها المشرفون'); end if;
      update resources set deleted = true, updated_at = now() where id = (b->>'id')::bigint returning * into rs;
      if rs.id is null then perform a100_fail('not_found', 'العنصر غير موجود'); end if;
      perform a100_log(me.name, 'مكتبة', rs.id::text, 'حذف', rs.title, '');
      return jsonb_build_object('ok', true, 'version', a100_bump());

    -- ---------- v3: news bar management
    when 'announcements' then
      if not sup then perform a100_fail('forbidden', 'التعميمات للمشرفين فقط'); end if;
      return jsonb_build_object('ok', true, 'items', (select coalesce(jsonb_agg(a100_ann_row(z) order by z.at desc), '[]')
                                                         from (select * from announcements order by at desc limit 60) z));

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

-- ------------------------------------------------------------------ schedules (pg_cron, free)
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('a100-daily', '0 5 * * *', 'select public.a100_daily_digest()');      -- 8:00 جدة
    perform cron.schedule('a100-due', '0 11 * * *', 'select public.a100_due_today()');          -- 2:00 ظهراً جدة
    perform cron.schedule('a100-notes', '*/5 * * * *', 'select public.a100_note_reminders()');  -- تذكيرات الملاحظات
  end if;
exception when others then raise notice 'cron: %', sqlerrm;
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
