-- Redação (23/11/2026): devolutiva em PDF entregue no Classroom. Guarda o
-- arquivo do Drive (atualizado a cada novo lançamento, nunca duplicado) e
-- quando o link foi anexado na tarefa do aluno. Aditiva.
--
-- Aplicar:
--   cat drizzle/0068_essay_feedback_delivery.sql | docker exec -i prova-tri-postgres psql -U prova_tri -d prova_tri
-- Reverter:
--   ALTER TABLE "essay_submissions" DROP COLUMN IF EXISTS "feedback_drive_file_id", DROP COLUMN IF EXISTS "feedback_attached_at";

ALTER TABLE "essay_submissions" ADD COLUMN IF NOT EXISTS "feedback_drive_file_id" text;
ALTER TABLE "essay_submissions" ADD COLUMN IF NOT EXISTS "feedback_attached_at" timestamp;
