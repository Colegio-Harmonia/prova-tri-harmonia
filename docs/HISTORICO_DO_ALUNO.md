# Histórico do aluno e nota oficial no relatório (14/12/2026)

Regra de origem: **resultados, notas TRI e histórico do aluno nunca são
arquivados nem ocultados** e acompanham o aluno durante toda a vida escolar
(ver `ARQUIVAMENTO_INDIVIDUAL_DE_PROVAS.md`). O relatório individual
(`/desempenho/relatorio`) ganhou a aba **Histórico** e a coluna **Nota
oficial**.

## Aba Histórico

- **O que entra:** toda correção do aluno em prova, atividade impressa e
  recuperação, de todos os anos letivos, inclusive de avaliação arquivada
  (marcada "arquivada"). Reforço ENEM fica de fora: é formativo, como no
  Desempenho. Atividade publicada no Google Forms não entra (a nota dela vem
  do Classroom e não tem correção por aluno aqui).
- **Situação de cada linha:** corrigida (com nota), ausente, em correção, ou
  não corrigida (avaliação arquivada antes de a correção ser revisada; não
  muda mais).
- **Por ano letivo:** número de avaliações por tipo, faltas e **média das
  provas**. A média usa só as provas, a mesma regra do Desempenho; atividade e
  recuperação aparecem com a própria nota.
- **Filtros:** os do Desempenho (ano, turma, bimestre) não se aplicam: é a
  vida escolar inteira.
- **Quem vê o quê:** Coordenação e Direção veem tudo. Professor vê a prova
  atribuída a ele, a atividade que criou e a recuperação da disciplina que dá
  na turma (a mesma regra que o deixa corrigir a recuperação), também de anos
  e lotes arquivados.
- **Identificação do aluno:** pelo ID do Classroom, que é o mesmo em todas as
  turmas e anos. Sem ID (aluno lançado à mão), pelo nome exato, como o resto
  do relatório.
- **Correção duplicada** do mesmo aluno na mesma avaliação (roster importado
  duas vezes) aparece uma vez: a revisada; sem revisada, a mais recente.

Código: `src/lib/students/studentHistory.ts`, rota
`GET /api/analytics/student-history?studentId=…` (ou `student=` com o nome),
tela `src/app/(app)/desempenho/relatorio/StudentHistorySection.tsx`. A aba é
carregada à parte (não pesa no carregamento inicial do relatório) e sai na
impressão junto com as outras.

**Migration `0072_exam_corrections_student_idx.sql`** (aditiva, só índice em
`exam_corrections.classroom_student_id`): a consulta por aluno não percorre
mais a tabela inteira. Aplicar junto com a 0071.

## Nota oficial

Lida de `exam_corrections.score_result`, como foi gravada pela pontuação;
nunca recalculada na leitura (`src/lib/scoring/officialScore.ts`). Mesma
leitura da tela Corrigir:

| Pontuação gravada | Mostra |
|---|---|
| TRI com itens calibrados | `612 TRI` (com "aproximada" quando a cobertura de itens calibrados é menor que 70%) |
| TRI sem item calibrado | o percentual |
| percentual | `72,5%` |
| sem pontuação gravada | `—` |

Aparece no Histórico e na tabela da aba Avaliações (`/api/analytics/performance`
devolve `officialScore` em cada avaliação do perfil do aluno). A tabela da aba
Avaliações também passou a carregar à parte.

## Testes

`src/lib/students/studentHistory.integration.test.ts` (Postgres real em
memória): vida escolar inteira sem Reforço ENEM, falta, correção aberta,
arquivada não corrigida, duplicada, média só das provas; histórico idêntico
antes e depois de arquivar 2025 e 2026; escopo de cada professor; busca por
nome; nota oficial na aba Avaliações; Arquivadas por tipo e recuperação sem
"Restaurar". `src/lib/scoring/officialScore.test.ts` cobre a leitura da nota.
