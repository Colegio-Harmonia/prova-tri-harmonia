-- Redação (23/11/2026): a devolutiva em PDF é preparada na fila assim que a
-- correção é aprovada ("preparar_devolutiva"), e o lançamento no Classroom
-- só publica o que já está pronto. feedback_prepared_at diz quando o PDF foi
-- gerado: se for anterior à aprovação (correção reaberta e aprovada de novo),
-- o PDF é refeito. O índice impede duas tarefas ativas para a mesma redação.
-- Aditiva.
--
-- Aplicar:
--   cat drizzle/0066_essay_feedback_prep.sql | docker exec -i prova-tri-postgres psql -U prova_tri -d prova_tri
-- Reverter:
--   DROP INDEX IF EXISTS "generation_jobs_essay_feedback_active_unique";
--   ALTER TABLE "essay_submissions" DROP COLUMN IF EXISTS "feedback_prepared_at";

ALTER TABLE "essay_submissions" ADD COLUMN IF NOT EXISTS "feedback_prepared_at" timestamp;

CREATE UNIQUE INDEX IF NOT EXISTS "generation_jobs_essay_feedback_active_unique"
  ON "generation_jobs" (((payload ->> 'submissionId')))
  WHERE job_type = 'preparar_devolutiva' AND status IN ('pendente', 'gerando');
