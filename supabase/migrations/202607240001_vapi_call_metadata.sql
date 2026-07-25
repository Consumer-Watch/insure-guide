alter table public.conversation_history
  add column if not exists metadata jsonb not null default '{}'::jsonb;

comment on column public.conversation_history.metadata is
  'Non-secret call metadata supplied by the authenticated voice provider webhook.';
