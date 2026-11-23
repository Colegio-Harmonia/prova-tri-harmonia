-- Redação (23/11/2026): a devolutiva vira material individual no mural do
-- Classroom (visível só para o aluno), porque anexar na entrega da tarefa
-- devolveu erro interno do Google em prova de papel. Guarda o id do material
-- para não duplicar ao relançar. Aditiva.
--
-- Aplicar:
--   cat drizzle/0065_essay_feedback_material.sql | docker exec -i prova-tri-postgres psql -U prova_tri -d prova_tri
-- Reverter:
--   ALTER TABLE "essay_submissions" DROP COLUMN IF EXISTS "feedback_material_id";

ALTER TABLE "essay_submissions" ADD COLUMN IF NOT EXISTS "feedback_material_id" text;
