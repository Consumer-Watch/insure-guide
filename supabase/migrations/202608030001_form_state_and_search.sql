alter table public.forms
  add column if not exists state text;

alter table public.forms
  add constraint forms_state_format_check
  check (state is null or state ~ '^[A-Z]{2}$');

create or replace function public.require_form_state_on_insert()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.state is null then
    raise exception 'state is required for newly created forms';
  end if;
  return new;
end;
$$;

drop trigger if exists forms_require_state_on_insert on public.forms;
create trigger forms_require_state_on_insert
  before insert on public.forms
  for each row execute function public.require_form_state_on_insert();

create index if not exists forms_ready_form_name_fts_idx
  on public.forms
  using gin (to_tsvector('english', coalesce(form_name, '')))
  where annotation_status = 'ready';

create index if not exists forms_ready_state_last_updated_idx
  on public.forms (state, last_updated_at desc)
  where annotation_status = 'ready';

create or replace function public.search_forms(
  search_query text,
  filter_state text default null
)
returns table (
  id uuid,
  form_name text,
  form_fields jsonb,
  annotation_status text,
  last_updated_at timestamptz,
  state text,
  rank real
)
language sql
stable
set search_path = public
set statement_timeout = '1500ms'
as $$
  with query as (
    select to_tsquery(
      'english',
      array_to_string(
        tsvector_to_array(to_tsvector('english', coalesce(search_query, ''))),
        ' | '
      )
    ) as value
  )
  select
    form.id,
    form.form_name,
    form.form_fields,
    form.annotation_status,
    form.last_updated_at,
    form.state,
    ts_rank_cd(
      to_tsvector('english', coalesce(form.form_name, '')),
      query.value
    )::real as rank
  from public.forms as form
  cross join query
  where form.annotation_status = 'ready'
    and query.value <> ''::tsquery
    and (filter_state is null or form.state = filter_state or form.state is null)
    and to_tsvector('english', coalesce(form.form_name, '')) @@ query.value
  order by rank desc, form.last_updated_at desc;
$$;

comment on column public.forms.state is
  'Canonical two-letter uppercase postal code for newly ingested state-specific forms. NULL is retained for legacy forms.';

comment on function public.search_forms(text, text) is
  'Ranks ready forms by order-independent English word overlap, optionally filtering by state while retaining legacy state-less forms.';
