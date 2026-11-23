-- Redação (23/11/2026): fila "processar_redacao" (transcrição + análise de
-- uma redação por tarefa) na tabela de jobs que o prova-tri já usa. Este
-- índice impede duas tarefas ativas para a mesma redação. Aditiva:
-- generation_jobs.job_type é texto, o tipo novo não precisa de ALTER.
--
-- Aplicar:
--   cat drizzle/0062_essay_processing_jobs.sql | docker exec -i prova-tri-postgres psql -U prova_tri -d prova_tri
-- Reverter:
--   DROP INDEX IF EXISTS "generation_jobs_essay_active_submission_unique";

CREATE UNIQUE INDEX IF NOT EXISTS "generation_jobs_essay_active_submission_unique"
  ON "generation_jobs" (((payload ->> 'submissionId')))
  WHERE job_type = 'processar_redacao' AND status IN ('pendente', 'gerando');
