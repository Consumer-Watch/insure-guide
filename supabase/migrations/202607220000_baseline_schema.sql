


SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;


CREATE SCHEMA IF NOT EXISTS "public";


ALTER SCHEMA "public" OWNER TO "pg_database_owner";


COMMENT ON SCHEMA "public" IS 'standard public schema';


CREATE EXTENSION IF NOT EXISTS "vector" WITH SCHEMA "public";


CREATE OR REPLACE FUNCTION "public"."match_chunks"("query_embedding" "public"."vector", "match_count" integer DEFAULT 8, "filter_programs" "text"[] DEFAULT NULL::"text"[], "filter_statuses" "text"[] DEFAULT NULL::"text"[], "min_urgency" integer DEFAULT 1) RETURNS TABLE("id" "uuid", "content" "text", "source_id" "uuid", "state" "text"[], "program" "text"[], "status_tags" "text"[], "urgency" integer, "similarity" double precision)
    LANGUAGE "sql" STABLE
    AS $$
  select
    c.id,
    c.content,
    c.source_id,
    c.state,
    c.program,
    c.status_tags,
    c.urgency,
    1 - (c.embedding <=> query_embedding) as similarity
  from corpus_chunks c
  where
    (c.valid_until is null or c.valid_until > now())
    and (c.valid_from is null or c.valid_from < now())
    and c.urgency >= min_urgency
    and (filter_programs is null or c.program && filter_programs)
    and (filter_statuses is null or c.status_tags && filter_statuses or 'all' = any(c.status_tags))
  order by c.embedding <=> query_embedding
  limit match_count;
$$;


ALTER FUNCTION "public"."match_chunks"("query_embedding" "public"."vector", "match_count" integer, "filter_programs" "text"[], "filter_statuses" "text"[], "min_urgency" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."match_chunks"("query_embedding" "public"."vector", "match_count" integer DEFAULT 8, "filter_programs" "text"[] DEFAULT NULL::"text"[], "filter_statuses" "text"[] DEFAULT NULL::"text"[], "filter_states" "text"[] DEFAULT NULL::"text"[], "min_urgency" integer DEFAULT 1) RETURNS TABLE("id" "uuid", "content" "text", "source_id" "uuid", "state" "text"[], "program" "text"[], "status_tags" "text"[], "urgency" integer, "similarity" double precision)
    LANGUAGE "sql" STABLE
    AS $$
  select
    c.id,
    c.content,
    c.source_id,
    c.state,
    c.program,
    c.status_tags,
    c.urgency,
    1 - (c.embedding <=> query_embedding) as similarity
  from corpus_chunks c
  where
    (c.valid_until is null or c.valid_until > now())
    and (c.valid_from is null or c.valid_from < now())
    and c.urgency >= min_urgency
    and (filter_programs is null or c.program && filter_programs)
    and (filter_statuses is null or c.status_tags && filter_statuses or 'all' = any(c.status_tags))
    and (filter_states is null or c.state && filter_states or 'all' = any(c.state))
  order by c.embedding <=> query_embedding
  limit match_count;
$$;


ALTER FUNCTION "public"."match_chunks"("query_embedding" "public"."vector", "match_count" integer, "filter_programs" "text"[], "filter_statuses" "text"[], "filter_states" "text"[], "min_urgency" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."rls_auto_enable"() RETURNS "event_trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'pg_catalog'
    AS $$
DECLARE
  cmd record;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        EXECUTE format('alter table if exists %s enable row level security', cmd.object_identity);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$$;


ALTER FUNCTION "public"."rls_auto_enable"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."search_chunks_fts"("search_query" "text", "match_count" integer DEFAULT 5, "filter_states" "text"[] DEFAULT NULL::"text"[]) RETURNS TABLE("id" "uuid", "content" "text", "source_id" "uuid", "program" "text"[], "status_tags" "text"[], "content_type" "text", "urgency" integer, "rank" real, "source_url" "text", "source_title" "text")
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    SET "statement_timeout" TO '1500ms'
    AS $$
  with query as (
    select websearch_to_tsquery('english', search_query) as value
  )
  select
    chunk.id,
    chunk.content,
    chunk.source_id,
    coalesce(chunk.program, '{}'::text[]),
    coalesce(chunk.status_tags, '{}'::text[]),
    coalesce(chunk.content_type, 'general')::text,
    coalesce(chunk.urgency, 0)::integer,
    ts_rank_cd(
      to_tsvector('english', coalesce(chunk.content, '')),
      query.value
    )::real as rank,
    source.source_url,
    source.title
  from public.corpus_chunks as chunk
  cross join query
  left join public.corpus_sources as source on source.id = chunk.source_id
  where to_tsvector('english', coalesce(chunk.content, '')) @@ query.value
    and (filter_states is null or chunk.state && filter_states)
  order by rank desc, urgency desc
  limit least(greatest(match_count, 1), 10);
$$;


ALTER FUNCTION "public"."search_chunks_fts"("search_query" "text", "match_count" integer, "filter_states" "text"[]) OWNER TO "postgres";

SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "public"."conversation_history" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid",
    "session_id" "text" NOT NULL,
    "source" "text",
    "transcript" "jsonb",
    "summary" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "phone_number" "text",
    "running_summary" "text",
    "compacted_up_to" integer DEFAULT 0,
    CONSTRAINT "conversation_history_source_check" CHECK (("source" = 'vapi'::"text"))
);


ALTER TABLE "public"."conversation_history" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."corpus_chunks" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "source_id" "uuid",
    "content" "text" NOT NULL,
    "embedding" "public"."vector"(1024),
    "chunk_index" integer,
    "state" "text"[],
    "program" "text"[],
    "status_tags" "text"[],
    "urgency" integer,
    "jurisdiction" "text",
    "version" integer DEFAULT 1,
    "valid_from" "date",
    "valid_until" "date",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "content_type" "text",
    "token_count" integer,
    CONSTRAINT "corpus_chunks_jurisdiction_check" CHECK (("jurisdiction" = ANY (ARRAY['state'::"text", 'federal'::"text", 'both'::"text"]))),
    CONSTRAINT "corpus_chunks_urgency_check" CHECK ((("urgency" >= 1) AND ("urgency" <= 3)))
);


ALTER TABLE "public"."corpus_chunks" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."corpus_sources" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "title" "text" NOT NULL,
    "source_url" "text",
    "source_type" "text",
    "raw_content" "text",
    "md_content" "text",
    "content_hash" "text",
    "version" integer DEFAULT 1,
    "last_scraped_at" timestamp with time zone,
    "last_verified_at" timestamp with time zone,
    "needs_review" boolean DEFAULT false,
    "change_detected_at" timestamp with time zone,
    "is_active" boolean DEFAULT true,
    "metadata" "jsonb",
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."corpus_sources" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."form_sessions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid",
    "form_id" "text" NOT NULL,
    "form_data" "jsonb" DEFAULT '{}'::"jsonb",
    "completed" boolean DEFAULT false,
    "voice_session_id" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "phone_number" "text",
    "pdf_url" "text",
    "pdf_generated_at" timestamp with time zone,
    "form_title" "text",
    "completed_form_url" "text"
);


ALTER TABLE "public"."form_sessions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."form_submissions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "form_id" "uuid" NOT NULL,
    "user_id" "uuid",
    "phone_number" "text",
    "field_values" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "filled_pdf_path" "text",
    "status" "text" DEFAULT 'draft'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "form_submissions_identity_check" CHECK ((("user_id" IS NOT NULL) OR ("phone_number" IS NOT NULL))),
    CONSTRAINT "form_submissions_status_check" CHECK (("status" = ANY (ARRAY['draft'::"text", 'complete'::"text"])))
);


ALTER TABLE "public"."form_submissions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."forms" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "form_name" "text" NOT NULL,
    "form_fields" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "last_updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "template_pdf_path" "text",
    "annotation_status" "text" DEFAULT 'pending'::"text" NOT NULL,
    CONSTRAINT "forms_annotation_status_check" CHECK (("annotation_status" = ANY (ARRAY['pending'::"text", 'ready'::"text", 'failed'::"text"])))
);


ALTER TABLE "public"."forms" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."service_locations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "type" "text",
    "address" "text",
    "ward" integer,
    "lat" double precision,
    "lng" double precision,
    "phone" "text",
    "website" "text",
    "hours" "jsonb",
    "languages" "text"[],
    "services" "text"[],
    "accepts_uninsured" boolean DEFAULT true,
    "notes" "text",
    "updated_at" timestamp with time zone DEFAULT "now"(),
    CONSTRAINT "service_locations_type_check" CHECK (("type" = ANY (ARRAY['ima_service_center'::"text", 'fqhc'::"text", 'navigator_org'::"text", 'legal_aid'::"text"])))
);


ALTER TABLE "public"."service_locations" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."user_profiles" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "language" "text" DEFAULT 'en'::"text",
    "phone_number" "text",
    "immigration_status" "text",
    "first_name" "text",
    "last_name" "text",
    "age" integer,
    "household_size" integer,
    "income_pct_fpl" integer,
    "state" "text",
    "matched_programs" "text"[],
    "eligibility_profile" "jsonb",
    "onboarding_complete" boolean DEFAULT false,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "eligibility_embedding" "public"."vector"(768),
    "eligibility_embedding_updated_at" timestamp with time zone,
    "date_of_birth" "date",
    "street_address" "text",
    "zip_code" "text",
    "primary_income_source" "text"
);


ALTER TABLE "public"."user_profiles" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."user_progress" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid",
    "program" "text" NOT NULL,
    "steps" "jsonb" NOT NULL,
    "current_step" integer DEFAULT 0,
    "completed" boolean DEFAULT false,
    "deadline" "date",
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "phone_number" "text"
);


ALTER TABLE "public"."user_progress" OWNER TO "postgres";


ALTER TABLE ONLY "public"."conversation_history"
    ADD CONSTRAINT "conversation_history_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."corpus_chunks"
    ADD CONSTRAINT "corpus_chunks_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."corpus_sources"
    ADD CONSTRAINT "corpus_sources_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."corpus_sources"
    ADD CONSTRAINT "corpus_sources_source_url_key" UNIQUE ("source_url");



ALTER TABLE ONLY "public"."form_sessions"
    ADD CONSTRAINT "form_sessions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."form_submissions"
    ADD CONSTRAINT "form_submissions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."forms"
    ADD CONSTRAINT "forms_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."service_locations"
    ADD CONSTRAINT "service_locations_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."user_profiles"
    ADD CONSTRAINT "user_profiles_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."user_progress"
    ADD CONSTRAINT "user_progress_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."user_progress"
    ADD CONSTRAINT "user_progress_user_id_program_key" UNIQUE ("user_id", "program");



CREATE INDEX "conversation_history_session_id_idx" ON "public"."conversation_history" USING "btree" ("session_id");



CREATE UNIQUE INDEX "conversation_history_session_id_unique" ON "public"."conversation_history" USING "btree" ("session_id");



CREATE INDEX "conversation_history_user_id_idx" ON "public"."conversation_history" USING "btree" ("user_id");



CREATE INDEX "corpus_chunks_content_fts_idx" ON "public"."corpus_chunks" USING "gin" ("to_tsvector"('"english"'::"regconfig", COALESCE("content", ''::"text")));



CREATE INDEX "corpus_chunks_content_type_idx" ON "public"."corpus_chunks" USING "btree" ("content_type");



CREATE INDEX "corpus_chunks_embedding_idx" ON "public"."corpus_chunks" USING "ivfflat" ("embedding" "public"."vector_cosine_ops") WITH ("lists"='100');



CREATE INDEX "corpus_chunks_program_idx" ON "public"."corpus_chunks" USING "gin" ("program");



CREATE INDEX "corpus_chunks_state_idx" ON "public"."corpus_chunks" USING "gin" ("state");



CREATE INDEX "corpus_chunks_state_status_tags_program_idx" ON "public"."corpus_chunks" USING "btree" ("state", "status_tags", "program");



CREATE INDEX "corpus_chunks_status_tags_idx" ON "public"."corpus_chunks" USING "gin" ("status_tags");



CREATE UNIQUE INDEX "form_sessions_user_form_unique" ON "public"."form_sessions" USING "btree" ("user_id", "form_id");



CREATE INDEX "form_submissions_form_id_idx" ON "public"."form_submissions" USING "btree" ("form_id");



CREATE UNIQUE INDEX "form_submissions_form_phone_unique" ON "public"."form_submissions" USING "btree" ("form_id", "phone_number") WHERE ("phone_number" IS NOT NULL);



CREATE UNIQUE INDEX "form_submissions_form_user_unique" ON "public"."form_submissions" USING "btree" ("form_id", "user_id") WHERE ("user_id" IS NOT NULL);



CREATE INDEX "forms_form_name_idx" ON "public"."forms" USING "btree" ("form_name");



CREATE INDEX "forms_last_updated_at_idx" ON "public"."forms" USING "btree" ("last_updated_at" DESC);



CREATE INDEX "idx_conversation_history_phone_number" ON "public"."conversation_history" USING "btree" ("phone_number");



CREATE INDEX "idx_form_sessions_phone_number" ON "public"."form_sessions" USING "btree" ("phone_number");



CREATE INDEX "idx_user_profiles_phone_number" ON "public"."user_profiles" USING "btree" ("phone_number");



CREATE INDEX "idx_user_progress_phone_number" ON "public"."user_progress" USING "btree" ("phone_number");



CREATE INDEX "service_locations_services_idx" ON "public"."service_locations" USING "gin" ("services");



CREATE INDEX "service_locations_type_idx" ON "public"."service_locations" USING "btree" ("type");



CREATE INDEX "user_profiles_phone_number_idx" ON "public"."user_profiles" USING "btree" ("phone_number");



ALTER TABLE ONLY "public"."form_submissions"
    ADD CONSTRAINT "form_submissions_form_id_fkey" FOREIGN KEY ("form_id") REFERENCES "public"."forms"("id") ON DELETE CASCADE;



ALTER TABLE "public"."conversation_history" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "corpus public read" ON "public"."corpus_chunks" FOR SELECT USING (true);



ALTER TABLE "public"."corpus_chunks" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."corpus_sources" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."form_sessions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."form_submissions" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "form_submissions service role full access" ON "public"."form_submissions" USING (true) WITH CHECK (true);



ALTER TABLE "public"."forms" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "forms service role full access" ON "public"."forms" USING (true) WITH CHECK (true);



CREATE POLICY "locations public read" ON "public"."service_locations" FOR SELECT USING (true);



CREATE POLICY "service role full access" ON "public"."conversation_history" USING (true) WITH CHECK (true);



ALTER TABLE "public"."service_locations" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."user_profiles" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."user_progress" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "users insert own conversations" ON "public"."conversation_history" FOR INSERT WITH CHECK (("auth"."uid"() = "user_id"));



CREATE POLICY "users insert own profile" ON "public"."user_profiles" FOR INSERT WITH CHECK (("auth"."uid"() = "id"));



CREATE POLICY "users read own conversations" ON "public"."conversation_history" FOR SELECT USING (("auth"."uid"() = "user_id"));



CREATE POLICY "users read own forms" ON "public"."form_sessions" USING (("auth"."uid"() = "user_id"));



CREATE POLICY "users read own profile" ON "public"."user_profiles" FOR SELECT USING (("auth"."uid"() = "id"));



CREATE POLICY "users read own progress" ON "public"."user_progress" USING (("auth"."uid"() = "user_id"));



CREATE POLICY "users update own profile" ON "public"."user_profiles" FOR UPDATE USING (("auth"."uid"() = "id"));



GRANT USAGE ON SCHEMA "public" TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";



GRANT ALL ON FUNCTION "public"."match_chunks"("query_embedding" "public"."vector", "match_count" integer, "filter_programs" "text"[], "filter_statuses" "text"[], "min_urgency" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."match_chunks"("query_embedding" "public"."vector", "match_count" integer, "filter_programs" "text"[], "filter_statuses" "text"[], "min_urgency" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."match_chunks"("query_embedding" "public"."vector", "match_count" integer, "filter_programs" "text"[], "filter_statuses" "text"[], "min_urgency" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."match_chunks"("query_embedding" "public"."vector", "match_count" integer, "filter_programs" "text"[], "filter_statuses" "text"[], "filter_states" "text"[], "min_urgency" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."match_chunks"("query_embedding" "public"."vector", "match_count" integer, "filter_programs" "text"[], "filter_statuses" "text"[], "filter_states" "text"[], "min_urgency" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."match_chunks"("query_embedding" "public"."vector", "match_count" integer, "filter_programs" "text"[], "filter_statuses" "text"[], "filter_states" "text"[], "min_urgency" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."rls_auto_enable"() TO "anon";
GRANT ALL ON FUNCTION "public"."rls_auto_enable"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."rls_auto_enable"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."search_chunks_fts"("search_query" "text", "match_count" integer, "filter_states" "text"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."search_chunks_fts"("search_query" "text", "match_count" integer, "filter_states" "text"[]) TO "anon";
GRANT ALL ON FUNCTION "public"."search_chunks_fts"("search_query" "text", "match_count" integer, "filter_states" "text"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."search_chunks_fts"("search_query" "text", "match_count" integer, "filter_states" "text"[]) TO "service_role";



GRANT ALL ON TABLE "public"."conversation_history" TO "anon";
GRANT ALL ON TABLE "public"."conversation_history" TO "authenticated";
GRANT ALL ON TABLE "public"."conversation_history" TO "service_role";



GRANT ALL ON TABLE "public"."corpus_chunks" TO "anon";
GRANT ALL ON TABLE "public"."corpus_chunks" TO "authenticated";
GRANT ALL ON TABLE "public"."corpus_chunks" TO "service_role";



GRANT ALL ON TABLE "public"."corpus_sources" TO "anon";
GRANT ALL ON TABLE "public"."corpus_sources" TO "authenticated";
GRANT ALL ON TABLE "public"."corpus_sources" TO "service_role";



GRANT ALL ON TABLE "public"."form_sessions" TO "anon";
GRANT ALL ON TABLE "public"."form_sessions" TO "authenticated";
GRANT ALL ON TABLE "public"."form_sessions" TO "service_role";



GRANT ALL ON TABLE "public"."form_submissions" TO "anon";
GRANT ALL ON TABLE "public"."form_submissions" TO "authenticated";
GRANT ALL ON TABLE "public"."form_submissions" TO "service_role";



GRANT ALL ON TABLE "public"."forms" TO "anon";
GRANT ALL ON TABLE "public"."forms" TO "authenticated";
GRANT ALL ON TABLE "public"."forms" TO "service_role";



GRANT ALL ON TABLE "public"."service_locations" TO "anon";
GRANT ALL ON TABLE "public"."service_locations" TO "authenticated";
GRANT ALL ON TABLE "public"."service_locations" TO "service_role";



GRANT ALL ON TABLE "public"."user_profiles" TO "anon";
GRANT ALL ON TABLE "public"."user_profiles" TO "authenticated";
GRANT ALL ON TABLE "public"."user_profiles" TO "service_role";



GRANT ALL ON TABLE "public"."user_progress" TO "anon";
GRANT ALL ON TABLE "public"."user_progress" TO "authenticated";
GRANT ALL ON TABLE "public"."user_progress" TO "service_role";



ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "service_role";






