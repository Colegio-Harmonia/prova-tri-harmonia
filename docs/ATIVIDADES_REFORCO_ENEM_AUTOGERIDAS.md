# Atividades autogeridas: atividade FI/FII e Reforço ENEM

Atividades (`exam_kind = atividade`) e reforços (`exam_kind = reforco_enem`)
são geridas pelo professor que as criou. Elas compartilham a geração de
documentos com as provas, mas não entram na fila formal de atribuição e
aprovação.

## Atividade FI/FII: impressa com cartão-resposta (14/12/2026)

Decisão da coordenação: a atividade segue o mesmo caminho da prova (imprimir,
escanear, corrigir) para o aluno treinar no formato em que faz a prova. O
Google Forms deixou de ser criado para atividades novas.

1. A geração registra o professor criador como responsável, sem notificação
   de atribuição.
2. O criador (ou coordenação/direção) revisa o rascunho e usa **Finalizar
   atividade e gerar documentos**: `rascunho → aprovado`.
3. **Imprimir atividade e cartões** (`marcar_atividade_impressa`):
   `aprovado → impresso`. Com turma do Classroom vinculada, congela o roster e
   baixa um cartão com QR por aluno, como na prova. Sem turma, o painel
   "Folhas de resposta" pede o vínculo antes.
4. **Marcar atividade como aplicada** (`marcar_atividade_aplicada`):
   `impresso → aplicado`. A API recusa aplicar uma atividade impressa que
   ainda não foi impressa.
5. Scan e correção pela mesma tela da prova (**Corrigir atividades dos
   alunos**). O criador da atividade corrige, mesmo sem ser o responsável.
6. **Lançar notas no Classroom** cria uma atividade própria por avaliação
   ("Atividade Matemática — 2º Bimestre (nº 123)"). Nada vai para o boletim
   do Hub, e a coordenação não recebe aviso no Chat (só nas provas).

Limite: o cartão lê até 15 objetivas e a atividade sai com 70% de objetivas,
então a atividade tem no máximo **22 questões** (`src/lib/exams/
activityPrintLimits.ts`). A tela de criação e a fila de geração recusam mais.
Discursivas não têm limite próprio.

### Atividades publicadas no Forms antes da troca

Continuam como estavam: abrem o próprio Form, importam a nota total do
Classroom e vão de `aprovado` direto para `aplicado`. Não recebem cartão nem
correção aqui, e por isso não entram na teia. A marca é a linha em
`activity_classroom_syncs` (`activityUsesClassroomForm`).

## Reforço ENEM

Sem mudança: PDF publicado no Classroom, sem correção no sistema.
`aprovado → aplicado` direto, sem impressão pelo sistema.

## Teia, domínio e trajetória

A questão de atividade impressa corrigida conta na teia, no domínio por
habilidade e na trajetória, com o mesmo peso da questão de prova. Cada
habilidade mostra quantos itens vieram de prova e quantos de atividade.
Detalhes em `docs/SINAPSE_TEIA_ALUNO.md`. Recuperação, painel e médias do
Desempenho continuam só com provas.

## Regras na API

Atividades antigas sem `assigned_to` permanecem visíveis ao criador por
`created_by OR assigned_to`; ao finalizar, o responsável é preenchido. As
ações formais de atribuir, iniciar/concluir revisão, aprovar, `marcar_impresso`
e `marcar_aplicado` são recusadas pela API para atividades. Provas seguem
usando essas ações sem alteração.

## Verificação

- `npm exec vitest run src/lib/exams/activityWorkflow.test.ts src/lib/exams/printedActivity.integration.test.ts src/lib/exams/activityPrintLimits.test.ts`
- em DEV e produção: `/login` deve retornar `200` e `/atividades` deve
  redirecionar anônimos com `307`.

O deploy segue `develop → DEV (3011) → main → produção (3010)`, com build
concluído antes de reiniciar aplicação e worker.
