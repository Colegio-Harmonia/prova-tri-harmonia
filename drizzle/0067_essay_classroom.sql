-- Redação (23/11/2026): lançamento das notas no Google Classroom. A proposta
-- guarda a atividade criada (reaproveitada nos próximos lançamentos) e cada
-- redação guarda quando a nota foi lançada. Aditiva.
--
-- Aplicar:
--   cat drizzle/0067_essay_classroom.sql | docker exec -i prova-tri-postgres psql -U prova_tri -d prova_tri
-- Reverter:
--   ALTER TABLE "essay_prompts" DROP COLUMN IF EXISTS "classroom_course_work_id";
--   ALTER TABLE "essay_submissions" DROP COLUMN IF EXISTS "grade_returned_at";

ALTER TABLE "essay_prompts" ADD COLUMN IF NOT EXISTS "classroom_course_work_id" text;
ALTER TABLE "essay_submissions" ADD COLUMN IF NOT EXISTS "grade_returned_at" timestamp;
