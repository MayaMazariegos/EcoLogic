-- =====================================================================
-- EcoLogic Classroom: Supabase setup script
-- Paste this whole file into Supabase > SQL Editor > New query, then Run.
-- Safe to run once on a fresh project.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------- TABLES ----------
create table public.classes (
  id           uuid primary key default gen_random_uuid(),
  teacher_id   uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name         text not null check (char_length(name) between 1 and 60),
  join_code    text not null unique,
  city         text not null,
  zone         text not null,
  scenario_ids text[] not null check (array_length(scenario_ids, 1) between 1 and 30),
  created_at   timestamptz not null default now()
);

-- Students are anonymous: just a nickname and a secret token kept in their browser.
create table public.students (
  id         uuid primary key default gen_random_uuid(),
  class_id   uuid not null references public.classes(id) on delete cascade,
  nickname   text not null check (char_length(nickname) between 1 and 20),
  token      text not null default encode(gen_random_bytes(16), 'hex'),
  created_at timestamptz not null default now(),
  unique (class_id, nickname)
);

create table public.responses (
  id          uuid primary key default gen_random_uuid(),
  class_id    uuid not null references public.classes(id) on delete cascade,
  student_id  uuid not null references public.students(id) on delete cascade,
  scenario_id text not null check (scenario_id ~ '^[a-z0-9_]{1,40}$'),
  body        text not null check (char_length(body) between 1 and 600),
  status      text not null default 'pending' check (status in ('pending','approved','rejected')),
  rating      int  check (rating between 1 and 3),
  feedback    text check (char_length(feedback) <= 300),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (student_id, scenario_id)
);

create index on public.responses (class_id, status);

-- ---------- ROW LEVEL SECURITY ----------
alter table public.classes   enable row level security;
alter table public.students  enable row level security;
alter table public.responses enable row level security;

-- Teachers can do anything with their own classes.
create policy "teacher owns classes" on public.classes
  for all to authenticated
  using (teacher_id = auth.uid())
  with check (teacher_id = auth.uid());

-- Teachers can see and remove students in their own classes.
create policy "teacher reads students" on public.students
  for select to authenticated
  using (exists (select 1 from public.classes c where c.id = class_id and c.teacher_id = auth.uid()));

create policy "teacher deletes students" on public.students
  for delete to authenticated
  using (exists (select 1 from public.classes c where c.id = class_id and c.teacher_id = auth.uid()));

-- Teachers can read, review and delete responses in their own classes.
create policy "teacher reads responses" on public.responses
  for select to authenticated
  using (exists (select 1 from public.classes c where c.id = class_id and c.teacher_id = auth.uid()));

create policy "teacher reviews responses" on public.responses
  for update to authenticated
  using (exists (select 1 from public.classes c where c.id = class_id and c.teacher_id = auth.uid()))
  with check (exists (select 1 from public.classes c where c.id = class_id and c.teacher_id = auth.uid()));

create policy "teacher deletes responses" on public.responses
  for delete to authenticated
  using (exists (select 1 from public.classes c where c.id = class_id and c.teacher_id = auth.uid()));

-- Teachers must never be able to read student secret tokens.
revoke select on public.students from authenticated;
grant select (id, class_id, nickname, created_at) on public.students to authenticated;

-- Students (not logged in) get NO direct table access. They only use the
-- functions below, which check the class code / secret token.

-- ---------- STUDENT FUNCTIONS ----------
create or replace function public.join_class(p_code text, p_nick text)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  c public.classes;
  s public.students;
  nick text;
  n int := 1;
begin
  nick := left(btrim(coalesce(p_nick, '')), 20);
  if nick = '' then raise exception 'Please enter a nickname'; end if;

  select * into c from public.classes where join_code = upper(btrim(coalesce(p_code, '')));
  if not found then raise exception 'Class code not found'; end if;

  while exists (select 1 from public.students
                where class_id = c.id and lower(nickname) = lower(nick)) loop
    n := n + 1;
    nick := left(btrim(p_nick), 16) || n::text;
  end loop;

  insert into public.students (class_id, nickname) values (c.id, nick) returning * into s;

  return json_build_object(
    'student_id', s.id,
    'token', s.token,
    'nickname', s.nickname,
    'class', json_build_object(
      'name', c.name, 'city', c.city, 'zone', c.zone,
      'scenario_ids', c.scenario_ids, 'code', c.join_code));
end;
$$;

create or replace function public.submit_response(p_student uuid, p_token text, p_scenario text, p_body text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  s public.students;
  b text;
begin
  select * into s from public.students where id = p_student and token = p_token;
  if not found then raise exception 'Invalid student'; end if;

  b := left(btrim(coalesce(p_body, '')), 600);
  if char_length(b) < 3 then return; end if;

  -- only accept ideas for scenarios the teacher actually assigned
  if not exists (select 1 from public.classes c
                 where c.id = s.class_id and p_scenario = any (c.scenario_ids)) then
    return;
  end if;

  insert into public.responses (class_id, student_id, scenario_id, body)
  values (s.class_id, s.id, p_scenario, b)
  on conflict (student_id, scenario_id) do update
    set body       = excluded.body,
        status     = case when public.responses.body = excluded.body then public.responses.status else 'pending' end,
        updated_at = case when public.responses.body = excluded.body then public.responses.updated_at else now() end;
end;
$$;

create or replace function public.get_my_data(p_student uuid, p_token text)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  s public.students;
begin
  select * into s from public.students where id = p_student and token = p_token;
  if not found then raise exception 'Invalid student'; end if;

  return json_build_object(
    'mine', (select coalesce(json_agg(json_build_object(
                'scenario_id', r.scenario_id, 'body', r.body, 'status', r.status,
                'rating', r.rating, 'feedback', r.feedback) order by r.updated_at desc), '[]'::json)
             from public.responses r where r.student_id = s.id),
    -- the class wall only ever contains responses the teacher approved
    'wall', (select coalesce(json_agg(json_build_object(
                'scenario_id', r.scenario_id, 'body', r.body,
                'nickname', st.nickname, 'rating', r.rating)
                order by r.rating desc nulls last, r.updated_at desc), '[]'::json)
             from public.responses r join public.students st on st.id = r.student_id
             where r.class_id = s.class_id and r.status = 'approved'));
end;
$$;

revoke all on function public.join_class(text, text) from public;
revoke all on function public.submit_response(uuid, text, text, text) from public;
revoke all on function public.get_my_data(uuid, text) from public;
grant execute on function public.join_class(text, text) to anon, authenticated;
grant execute on function public.submit_response(uuid, text, text, text) to anon, authenticated;
grant execute on function public.get_my_data(uuid, text) to anon, authenticated;
