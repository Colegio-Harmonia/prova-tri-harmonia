-- Redação (23/11/2026): proposta de redação salva e folhas individuais.
-- essay_prompts guarda a proposta editada pela professora (draft) e a última
-- revisão do agente (review, com o hash do draft revisado). essay_sheets é a
-- folha de escrita de cada aluno, com QR assinado no layout PTR1R. Aditiva:
-- não toca em provas nem no cartão-resposta.
--
-- Aplicar:
--   cat drizzle/0060_essay_prompts.sql | docker exec -i prova-tri-postgres psql -U prova_tri -d prova_tri
-- Reverter:
--   DROP TABLE IF EXISTS "essay_sheets"; DROP TABLE IF EXISTS "essay_prompts";

CREATE TABLE IF NOT EXISTS "essay_prompts" (
  "id" serial PRIMARY KEY,
  "academic_year" integer NOT NULL,
  "segment" text NOT NULL CHECK ("segment" IN ('anos-finais', 'ensino-medio')),
  "grade_year" integer NOT NULL,
  "bimester" smallint NOT NULL CHECK ("bimester" BETWEEN 1 AND 4),
  "genre" text NOT NULL,
  "draft" jsonb NOT NULL,
  "review" jsonb,
  "status" text NOT NULL DEFAULT 'pronta' CHECK ("status" IN ('pronta', 'emitida')),
  "classroom_course_id" text,
  "course_name" text,
  "created_by" integer NOT NULL REFERENCES "users"("id"),
  "created_at" timestamp NOT NULL DEFAULT now(),
  "updated_at" timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "essay_prompts_created_by_idx" ON "essay_prompts" ("created_by", "created_at");

CREATE TABLE IF NOT EXISTS "essay_sheets" (
  "id" serial PRIMARY KEY,
  "essay_prompt_id" integer NOT NULL REFERENCES "essay_prompts"("id") ON DELETE CASCADE,
  "classroom_student_id" text NOT NULL,
  "student_name_snapshot" text NOT NULL,
  "student_email_snapshot" text,
  "public_id" text NOT NULL,
  "token_digest" text,
  "layout_version" text NOT NULL DEFAULT 'PTR1R',
  "status" text NOT NULL DEFAULT 'pronta' CHECK ("status" IN ('pronta', 'emitida', 'anulada')),
  "issued_by" integer NOT NULL REFERENCES "users"("id"),
  "emitted_at" timestamp,
  "emitted_by" integer REFERENCES "users"("id"),
  "created_at" timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "essay_sheets_public_id_unique" ON "essay_sheets" ("public_id");
CREATE UNIQUE INDEX IF NOT EXISTS "essay_sheets_token_digest_unique" ON "essay_sheets" ("token_digest");
CREATE UNIQUE INDEX IF NOT EXISTS "essay_sheets_active_student_unique" ON "essay_sheets" ("essay_prompt_id", "classroom_student_id") WHERE "status" IN ('pronta', 'emitida');
