-- Histórico do aluno (14/12/2026). A aba "Histórico" do relatório individual
-- busca todas as correções de um aluno em todos os anos letivos, pelo ID do
-- aluno no Classroom (o mesmo em todas as turmas e anos). Sem este índice a
-- consulta percorre a tabela inteira, que cresce a cada ano. Aditiva: só cria
-- índice, não altera dado.
--
-- Aplicar:
--   cat drizzle/0072_exam_corrections_student_idx.sql | docker exec -i prova-tri-postgres psql -U prova_tri -d prova_tri
-- Reverter:
--   DROP INDEX IF EXISTS "exam_corrections_classroom_student_idx";

CREATE INDEX IF NOT EXISTS "exam_corrections_classroom_student_idx"
  ON "exam_corrections" USING btree ("classroom_student_id")
  WHERE "classroom_student_id" IS NOT NULL;
