-- Redação (23/11/2026): redação escaneada de cada aluno, transcrição, análise
-- sugerida pela IA e a correção aprovada pelo professor. Uma linha por folha
-- emitida (essay_sheets). A imagem endireitada fica em diretório privado do
-- servidor (ESSAY_SCAN_DIR); o banco guarda só o caminho relativo e o hash.
-- Aditiva.
--
-- Aplicar:
--   cat drizzle/0065_essay_submissions.sql | docker exec -i prova-tri-postgres psql -U prova_tri -d prova_tri
-- Reverter:
--   DROP TABLE IF EXISTS "essay_submissions";

CREATE TABLE IF NOT EXISTS "essay_submissions" (
  "id" serial PRIMARY KEY,
  "essay_sheet_id" integer NOT NULL REFERENCES "essay_sheets"("id") ON DELETE CASCADE,
  "essay_prompt_id" integer NOT NULL REFERENCES "essay_prompts"("id") ON DELETE CASCADE,
  "image_key" text NOT NULL,
  "image_sha256" text NOT NULL,
  "quality_score" real,
  "markers_found" boolean NOT NULL DEFAULT false,
  "status" text NOT NULL DEFAULT 'importada' CHECK ("status" IN ('importada', 'transcrita', 'analisada', 'aprovada')),
  "transcription" jsonb,
  "analysis" jsonb,
  "teacher_review" jsonb,
  "final_grade" real,
  "imported_by" integer NOT NULL REFERENCES "users"("id"),
  "approved_by" integer REFERENCES "users"("id"),
  "approved_at" timestamp,
  "created_at" timestamp NOT NULL DEFAULT now(),
  "updated_at" timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "essay_submissions_sheet_unique" ON "essay_submissions" ("essay_sheet_id");
CREATE INDEX IF NOT EXISTS "essay_submissions_prompt_idx" ON "essay_submissions" ("essay_prompt_id", "status");
