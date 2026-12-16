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
- Prova arquivada fica só para leitura. A trava é uma só,
  `src/lib/exams/archivedExamLock.ts`; nas rotas, `archivedResultsLockedResponse`
  (`src/lib/corrections/authorize.ts`) responde 409. **Todo código novo que
  grava em `exam_corrections` precisa passar por ela.** Ver a tabela abaixo.
- Prova regular arquivada continua valendo para saber quem dá aula da
  disciplina na turma (`teachesRecoverySubject`): arquivar o ano não tira do
  professor a correção da recuperação.

### O que a prova arquivada recusa

| Onde | O que acontece |
|---|---|
| Corrigir, marcar falta | recusa (`canCorrectExam`) |
| Excluir correção, Limpar scans | 409 |
| Sugestão de nota por IA, importar alunos, pedir transcrição | 409 |
| Associar scan, substituir duplicado, revisar leitura | 409 |
| Descartar scan ligado a aluno | 409 (scan solto, sem aluno, pode sair) |
| Mudar status da prova | 409: restaurar antes |
| Scan que chega depois | página fica em revisão com `SCAN_EXAM_ARCHIVED`, sem leitura e sem gravar |
| Arquivada durante a leitura do scan | a leitura fica para revisão com `SCAN_EXAM_ARCHIVED`; a correção não muda |
| OCR de discursiva (fila e job) | não entra na fila; job pendente não chama o OCR e marca `SCAN_EXAM_ARCHIVED` |
| Congelar roster / folha de recuperação | recusa (não cria correção) |
| Pontuação (`pontuar_prova`) | nota já gravada não muda; só pontua quem ainda não tinha nota |
| `scripts/recalculate-tri-scores.ts` | pula notas gravadas de arquivadas; `INCLUDE_ARCHIVED=true` recalcula, só com decisão da coordenação |
| `scripts/purge_exam_scan_data.py` | recusa |
| Lançar nota no Classroom | **permitido**: só lê o resultado |

## Autoria e motivo (migration 0071)

`generated_exams.archived_by` e `archive_reason`:

| `archive_reason` | Quem grava |
|---|---|
| `manual` | botão Arquivar da prova (`POST /api/exams/:id/archive`) |
| `encerramento_ano_letivo` | arquivamento em lote do ano letivo |
| `recuperacao_substituida` | prova de recuperação trocada ou de aluno removido |
| `encerramento_recuperacao` | recuperação do ano encerrado, arquivada pela Direção (ver `ANO_LETIVO_VIGENTE.md`) |
| nulo | arquivada antes da 0071 (motivo desconhecido) |

Restaurar uma prova (`DELETE /api/exams/:id/archive`) limpa os três campos.
Prova de recuperação arquivada não é restaurada por aí (409, desde 14/12/2026):
quando a prova de um aluno é trocada, a anterior é arquivada pela própria
recuperação, e restaurá-la deixaria duas versões ativas. A troca é feita na
tela da recuperação; o "Desfazer" do lote do ano continua devolvendo as
recuperações que ele arquivou, e "Desarquivar a recuperação" (Configurações,
só Direção) devolve as que a Direção arquivou com os lotes.

## Arquivamento em lote do ano letivo

Tela **Arquivadas › Arquivar um ano letivo**, só Coordenação/Direção.
Código em `src/lib/exams/academicYearArchive.ts`; API em
`/api/admin/academic-year-archive`.

Só se arquiva ano **já encerrado**: o ano letivo vigente e anos futuros são
recusados (409, `yearArchiveBlockedReason`), e a prévia explica o motivo. Para
arquivar 2026, a coordenação primeiro define 2027 como vigente em
Configurações (ver `ANO_LETIVO_VIGENTE.md`). Restaurar continua livre, menos
prova de recuperação (ver acima).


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

Rodar de novo depois que essas terminarem arquiva só o que faltou. A
recuperação de um ano encerrado se arquiva de uma vez em Configurações (só
Direção), que arquiva os lotes junto com as provas.

## Tela Arquivadas por tipo (14/12/2026)

`/arquivadas` tem uma aba por tipo: **Provas, Atividades, Reforço ENEM e
Recuperação** (`ArchivedCollections.tsx`). Cada aba usa a mesma lista e as
mesmas permissões do tipo (`/api/exams?archived=true&examKind=...`): professor
vê a prova atribuída a ele e a atividade ou reforço que criou; Coordenação e
Direção veem tudo. Na aba Recuperação a lista é só para consulta (sem
"Restaurar"), pelo motivo descrito em "Autoria e motivo". Antes, a tela
mostrava só provas, e atividade, reforço ou recuperação arquivada não aparecia
em lugar nenhum.
