# Ano letivo vigente (14/12/2026)

Regra do usuário: **o ano letivo vigente é o que a coordenação define.**
2026 vale até a coordenação encerrar 2026, mesmo depois de 1º de janeiro.
Nenhum código usa o ano do relógio como ano letivo.

## Onde fica

- **Configurações › Ano letivo vigente** (só Coordenação/Direção).
  Grava `application_settings.current_academic_year` e registra
  `current_academic_year_updated` em `administrative_audit`. Não precisa de
  migration.
- Aceita só o ano do calendário, o anterior e o próximo, para um ano digitado
  errado não virar padrão do sistema inteiro.
- Enquanto ninguém salvar, vale o ano do calendário **no horário de
  Brasília**. O servidor roda em UTC e viraria o ano às 21h de 31/12.
  **Ao publicar, gravar 2026 na tela.**

Código: `src/lib/settings/academicYear.ts` (regras puras) e
`src/lib/settings/academicYearSettings.ts` (`getCurrentAcademicYear`).
O teste `src/lib/settings/noClockAcademicYear.test.ts` falha se alguém voltar
a usar `new Date().getFullYear()` em `src/`.

## O que usa o ano vigente

| Onde | Comportamento |
|---|---|
| Gerar prova (automática e lote), atividade, reforço | ano padrão do formulário e do servidor quando a tela não manda ano |
| Seleção de questões ENEM pelo planejamento | histórico da turma no ano vigente |
| Planejamento | indicadores e assistente abrem no vigente; encerrar bimestre sugere o vigente; criar e copiar sugerem o próximo |
| Catálogo de pré-requisitos | por série, o planejamento mais recente **até** o vigente; o do próximo ano não entra |
| Simulado ENEM (SAE) | abre no vigente |
| Desempenho | abre no vigente, com "Todos os anos letivos" (`?academicYear=todos`) |
| Painel inicial | abre no vigente, com seletor de ano e "Todos os anos letivos" |
| Arquivar um ano letivo | sugere o último ano encerrado; o vigente e anos futuros não podem ser arquivados |

## O que não muda

- **Histórico do aluno:** domínio, trajetória e o relatório individual usam o
  ano da própria prova e mostram todos os anos. O link do Desempenho para o
  relatório do aluno só restringe o ano quando ele foi escolhido de propósito
  (diferente do vigente).
- A recuperação usa o ano das provas da turma.
- `/status` continua com "todos os anos" por padrão.
- A API `/api/analytics/performance` sem `academicYear` continua somando todos
  os anos; só a tela passou a abrir no vigente.

## Encerrar o ano

**Direção (15/12/2026): Configurações › Encerrar o ano letivo.** Um passo só,
numa transação: as provas, atividades e reforços do ano vigente vão para
Arquivadas (inclusive os que ainda têm correção em andamento, que ficam só
para leitura) e o ano seguinte vira o vigente. Ficam de fora as provas de
recuperação de lotes ainda não arquivados. A prévia mostra os números antes;
a confirmação é digitada (`ENCERRAR 2026`). Registra `academic_year_closed`
em `administrative_audit`. "Reabrir 2026" volta o ano vigente e devolve só as
provas do lote (`academic_year_reopened`); as arquivadas uma a uma continuam
arquivadas. Só a Direção vê o cartão; a API recusa os demais (403). Os
resultados dos alunos não mudam. Código em
`src/lib/exams/academicYearClosing.ts` e
`src/app/api/admin/academic-year-closing/route.ts`.

Só dá para encerrar o ano vigente e, pela regra dos anos aceitos acima, só a
partir de 1º de janeiro do próprio ano (2026 pode ser encerrado desde
01/01/2026; 2027, só a partir de 01/01/2027).

O caminho em dois passos continua disponível para Coordenação e Direção:

1. Em Configurações, trocar o ano vigente para o próximo (ex.: 2027). A tela
   mostra o atalho para arquivar o ano encerrado; nada é arquivado sozinho.
2. Em Arquivadas › Arquivar um ano letivo, arquivar 2026 (ver
   `ARQUIVAMENTO_INDIVIDUAL_DE_PROVAS.md`). Esse caminho deixa de fora também
   as provas com correção em andamento. Os resultados dos alunos nunca são
   arquivados.

## Arquivar a recuperação do ano encerrado

**Direção (16/12/2026): Configurações, no mesmo cartão, bloco "Recuperação de
2026".** A recuperação costuma terminar depois do encerramento, por isso o
encerramento a deixa ativa. Quando ela acaba, a Direção arquiva de uma vez,
numa transação, todos os lotes do ano anterior ao vigente
(`recovery_rounds.archived_at`) e as provas ativas deles (`archive_reason =
'encerramento_recuperacao'`). Os lotes somem da tela Recuperação, as provas
vão para Arquivadas (só leitura) e saem da lista de correção do professor.

- A prévia mostra lotes por situação, provas e correções pendentes de alunos
  presentes (ficam como estão, sem nota). Confirmação digitada
  `ARQUIVAR RECUPERAÇÃO 2026` (aceita sem acento).
- Só ano já encerrado (ano < vigente). Lote com prova sendo gerada (trabalho
  `pendente`/`gerando`) ou aprovação pendente (`approval_job.state =
  'pendente'`) bloqueia; trabalho com erro não bloqueia.
- Nenhum resultado muda. As notas continuam no histórico do aluno, nos
  relatórios e no boletim do Hub: o envio (`/api/recovery/sync-harmohub`) e a
  leitura do Hub (`/api/integrations/recovery/...`) não filtram arquivamento.
- "Desarquivar a recuperação de 2026" devolve exatamente os lotes e provas que
  o botão arquivou (lidos da auditoria). Lotes arquivados antes por outro
  caminho e provas trocadas (`recuperacao_substituida`) continuam arquivados.
- Auditoria `recovery_year_archived` / `recovery_year_restored`. Usa a mesma
  trava do encerramento, então as duas operações nunca correm juntas.
- Reabrir o ano não desarquiva a recuperação (motivo próprio), e desarquivar a
  recuperação não mexe no lote do ano.

Código em `src/lib/exams/recoveryYearArchive.ts` (mesma rota
`/api/admin/academic-year-closing`, ações `arquivar_recuperacao` e
`desarquivar_recuperacao`). Sem migration: `archive_reason` é texto sem CHECK.
