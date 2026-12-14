# Arquivamento individual de provas

## Decisão

Uma prova pode ser arquivada **somente para o usuário que a arquivou**. Esse
ato é de organização pessoal e não representa uma etapa do fluxo pedagógico.

Por isso, a implementação não adiciona um novo `status` a `generated_exams`.
O status continua representando o ciclo real (`rascunho`, `aplicado`,
`corrigido` etc.), enquanto a tabela `exam_user_archives` registra a
preferência individual.

## Comportamento

- Na tela **Provas**, a listagem normal exclui as provas arquivadas pelo
  usuário logado.
- **Mostrar somente as arquivadas por mim** troca a visão para as provas que
  aquele mesmo usuário ocultou.
- O botão alterna entre **Arquivar** e **Restaurar**.
- Arquivar não apaga prova, correções, documentos, scans, arquivos do Drive,
  notas nem auditoria.
- Outro professor e a coordenação continuam vendo a prova normalmente, a menos
  que a arquivem nas próprias contas.
- A mesma autorização da prova é exigida na API: professor só pode arquivar
  prova que criou ou que lhe foi atribuída; coordenação e direção podem usar a
  ação nas provas a que já têm acesso.

## Banco e API

Migration: `drizzle/0026_exam_user_archives.sql`.

`exam_user_archives` tem unicidade em `(user_id, exam_id)`, portanto arquivar
repetidamente é idempotente.

- `POST /api/exams/:examId/archive`: arquiva para o usuário autenticado.
- `DELETE /api/exams/:examId/archive`: restaura para o usuário autenticado.
- `GET /api/exams?...&archived=true`: retorna somente as provas arquivadas
  pelo usuário autenticado. Sem esse parâmetro, retorna somente as não
  arquivadas por ele.

Nenhuma dessas ações muda `generated_exams.status`.

## Correção de listagem (31/07/2026)

A consulta da tela de provas usa uma subconsulta correlacionada para aplicar a
preferência individual de arquivamento. Ela deve usar `generated_exams` sem
alias na consulta externa; caso contrário, o PostgreSQL rejeita a referência
ao identificador da prova e a interface pode parecer vazia. A rota foi
implementada com `db.select().from(generatedExams)` justamente para preservar
essa correlação.

## Rollback

O rollback de código remove a interface e as consultas. A migration é
aditiva; para remover dados de preferência apenas se houver decisão explícita,
excluir a tabela em uma migration reversa planejada. Nunca apagar provas para
“desarquivar”.

## Resultados nunca são arquivados (14/12/2026)

Regra do usuário: arquivar tira a **prova** da visão ativa; **resultados,
notas TRI e histórico de desempenho do aluno nunca são arquivados nem
ocultados** e acompanham o aluno durante toda a vida escolar.

Na prática:

- Arquivar não escreve em `exam_corrections` (nem em `score_result`, onde fica
  a nota TRI). Desempenho, domínio, trajetória, Teia, página do aluno na turma
  e diagnóstico da recuperação **não filtram por arquivamento**. Não adicionar
  `archived_at IS NULL` em consulta de resultado.
- Prova arquivada fica só para leitura: corrigir, marcar falta, **excluir
  correção** e **Limpar scans** recusam (409, `archivedResultsLockedResponse`
  em `src/lib/corrections/authorize.ts`; `purgeExamScanData` também recusa).
- Prova regular arquivada continua valendo para saber quem dá aula da
  disciplina na turma (`teachesRecoverySubject`): arquivar o ano não tira do
  professor a correção da recuperação.

## Autoria e motivo (migration 0071)

`generated_exams.archived_by` e `archive_reason`:

| `archive_reason` | Quem grava |
|---|---|
| `manual` | botão Arquivar da prova (`POST /api/exams/:id/archive`) |
| `encerramento_ano_letivo` | arquivamento em lote do ano letivo |
| `recuperacao_substituida` | prova de recuperação trocada ou de aluno removido |
| nulo | arquivada antes da 0071 (motivo desconhecido) |

Restaurar uma prova (`DELETE /api/exams/:id/archive`) limpa os três campos.

## Arquivamento em lote do ano letivo

Tela **Arquivadas › Arquivar um ano letivo**, só Coordenação/Direção.
Código em `src/lib/exams/academicYearArchive.ts`; API em
`/api/admin/academic-year-archive`:

- `GET` — situação por ano; com `?academicYear=2026`, a prévia.
- `POST {academicYear, confirmation: "ARQUIVAR 2026"}` — arquiva numa
  transação, recalculando a lista no momento do clique, e grava
  `academic_year_archived` em `administrative_audit` com os IDs.
- `DELETE {academicYear}` — desfaz só o lote (`archive_reason =
  'encerramento_ano_letivo'`); provas arquivadas à mão continuam arquivadas.
  Grava `academic_year_restored`.

Ficam ativas (prova arquivada não pode mais ser corrigida):

- status `aplicado`/`parcialmente_corrigida` ou com correção pendente de aluno
  presente;
- prova de recuperação cujo lote (`recovery_rounds`) não está arquivado.

Rodar de novo depois que essas terminarem arquiva só o que faltou. A tela
Arquivadas lista só `exam_kind = 'prova'`; atividades, reforços e
recuperações arquivadas pelo lote voltam pelo "Desfazer".
