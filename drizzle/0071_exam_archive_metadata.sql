-- Arquivamento com autoria e motivo (14/12/2026). Permite arquivar um ano
-- letivo inteiro de uma vez e desfazer só esse lote, sem tocar nas provas
-- arquivadas à mão. Arquivar nunca altera exam_corrections: notas, notas TRI
-- e histórico do aluno continuam nos relatórios. Aditiva.
--
-- archive_reason: 'manual' | 'encerramento_ano_letivo' | 'recuperacao_substituida'.
-- Provas já arquivadas antes desta migration ficam com archive_reason nulo
-- (motivo desconhecido) e não entram no "desfazer" do lote de ano letivo.
--
-- Aplicar:
--   cat drizzle/0071_exam_archive_metadata.sql | docker exec -i prova-tri-postgres psql -U prova_tri -d prova_tri
-- Reverter:
--   DROP INDEX IF EXISTS "generated_exams_year_archive_reason_idx";
--   ALTER TABLE "generated_exams" DROP COLUMN IF EXISTS "archive_reason";
--   ALTER TABLE "generated_exams" DROP COLUMN IF EXISTS "archived_by";

ALTER TABLE "generated_exams" ADD COLUMN IF NOT EXISTS "archived_by" integer REFERENCES "users"("id") ON DELETE SET NULL;
ALTER TABLE "generated_exams" ADD COLUMN IF NOT EXISTS "archive_reason" text;

CREATE INDEX IF NOT EXISTS "generated_exams_year_archive_reason_idx"
  ON "generated_exams" USING btree ("academic_year", "archive_reason");
