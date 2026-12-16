# Onde paramos — leia isto primeiro

> Documento vivo. **Toda sessão (humana, Claude, Codex/GPT) que terminar um
> bloco de trabalho atualiza este arquivo no mesmo PR do código.**
> Última atualização: 16/12/2026 — **botão "Arquivar a recuperação de 2026"** (só Direção, em Configurações; PR #87, merge `ae06f8b`, **publicado em 16/12/2026 ~08h35**, só o `web`). Quem aperta o botão é a Direção. Anterior: 16/12/2026 — **2026 encerrado pela Direção em 16/12/2026, 10h18**: 2027 é o ano letivo vigente, 434 itens de 2026 em Arquivadas, 422 provas de recuperação de lotes abertos seguem ativas. Anterior: 15/12/2026 — botão "Encerrar o ano letivo" só da Direção e `/arquivadas` exige login (PR #85, merge `a982ad3`, **publicado em 15/12/2026**, só o `web`). Anterior: 15/12/2026 — arquivamento do ano letivo com resultados permanentes, atividade impressa na teia, histórico do aluno, Revisar/Desempenho dentro do orçamento de tamanho, verificação do GitHub verde de novo, teste local com dados fictícios e limpeza de sobras (PR #84, **publicado em 15/12/2026**). Anterior: 14/12/2026 — redação manuscrita (proposta, scan, correção, devolutiva e Classroom), PR para o main. Anterior: 18/11/2026 — prova de recuperação individualizada. Anterior: 13/11/2026 — negrito Markdown na Prova Adaptada; antes, produção regularizada com o main e publicada pelo script oficial. Anterior: 10/11/2026 — recuperação do versionamento; detalhes em
> [`RECUPERACAO_VERSIONAMENTO.md`](RECUPERACAO_VERSIONAMENTO.md).

## Encerrar o ano letivo (Direção) — 15/12/2026

Pedido do usuário depois da publicação: um botão só para a Direção encerrar o
ano de uma vez. Regras em [`ANO_LETIVO_VIGENTE.md`](ANO_LETIVO_VIGENTE.md).
**Publicado em 15/12/2026 por volta das 14h05** (PR #85, merge `a982ad3`,
imagem `prova-tri:encerrar-ano-03c0377` só no `web`); detalhes e rollback em
[`deployment.md`](deployment.md).

**Encerrado em 16/12/2026 às 10h18** (Brasília) por Eduardo (Direção),
auditoria `administrative_audit` #108: 2027 gravado como vigente; 434 itens
de 2026 em Arquivadas pelo lote (332 provas, 72 atividades, 30 reforços
ENEM), 39 deles com correção em andamento; 422 provas de recuperação de 185
lotes não arquivados seguem ativas. Correções iguais antes e depois (6.346).
Sobra ativo 1 reforço ENEM de 2025, fora do encerramento. "Reabrir 2026" em
Configurações desfaz.

⚠️ **Achado depois do encerramento (16/12):** não existia tela para arquivar um
lote de recuperação (`recovery_rounds.archived_at` só foi preenchido à mão, no
lote #30 em 01/12), e o texto do cartão mandava "arquivar os lotes na
Recuperação". Estado da recuperação de 2026 em 16/12: 185 lotes não
arquivados (63 abertos, quase todos sem prova), 422 provas ativas, cerca de
125 correções pendentes. O usuário confirmou que a recuperação de 2026
terminou.

**Resposta (16/12, publicada ~08h35, PR #87; detalhes em [`deployment.md`](deployment.md)):** Configurações ganhou o bloco
"Recuperação de 2026" no cartão da Direção: arquiva de uma vez os lotes e as
provas de recuperação do ano encerrado, com prévia das correções pendentes,
confirmação `ARQUIVAR RECUPERAÇÃO 2026` e "Desarquivar" para desfazer. As
notas continuam no histórico e no boletim do Hub. Regras em
[`ANO_LETIVO_VIGENTE.md`](ANO_LETIVO_VIGENTE.md). Texto errado do cartão e da
documentação corrigido. Sem migration; só o `web` foi trocado. Gerar provas e
pedir aprovação agora recusam lote arquivado (revisão automática do PR).

- **Configurações › Encerrar o ano letivo** (só Direção; a Coordenação não vê o
  cartão e a API responde 403). Numa transação: arquiva provas, atividades e
  reforços do ano vigente, inclusive os com correção em andamento, e grava o
  ano seguinte como vigente. Recuperação de lote não arquivado fica ativa.
  Prévia com os números, confirmação `ENCERRAR 2026`, auditoria
  `academic_year_closed`. "Reabrir 2026" desfaz (`academic_year_reopened`).
  Sem migration.
- **`/arquivadas` exige login** (estava fora do middleware; abria a casca da
  página sem dados). Entrou nas duas listas e o teste de rotas cobre.
- **Workers da recuperação continuam na imagem antiga, de propósito**: eles
  não usam o diagnóstico nem as listas de provas, então o encerramento não
  depende deles. Trocar hoje tiraria de produção código que nunca entrou no
  `main` (ex.: redução para A–D no `recovery-aee`). Reconciliar esse código
  com o `main` é trabalho à parte.
- Testes: 8 de integração com Postgres real (prévia, permissões, falha no meio
  sem efeito, encerrar com resultados idênticos, bloqueio de 2027, reabrir) e
  4 da tela; checado que cada um falha sem a regra que protege (17 mutações).
  Conferido também no navegador, com o app compilado sobre um banco com a
  estrutura de produção (bootstrap + 0056 a 0072) e dados fictícios: prévia,
  botão travado com confirmação errada, encerrar, lote em Arquivadas,
  Desempenho de 2026 igual, reabrir, auditoria em Usuários e, como
  Coordenação, sem cartão e 403 na API.
  O teste de tela usa o ambiente `jsdom` do vitest: montado à mão, o React
  carrega sem janela e ignora a digitação. O teste de Arquivadas
  (`ArchivedPageContent.test.tsx`) monta à mão e por isso não confere a
  confirmação digitada; a API confere.
- Revisão automática do PR apontou dois casos, corrigidos antes do merge: o
  cartão não recarregava a prévia quando o ano vigente era salvo no formulário
  da mesma página, e o formulário não acompanhava encerrar/reabrir quando o
  ano voltava ao valor com que a página abriu. Os dois agora se avisam por um
  evento com o ano (`src/lib/settings/academicYearEvents.ts`), e cada um
  ignora o próprio aviso.
- **Publicação do arquivamento (PR #84) registrada** em
  [`deployment.md`](deployment.md): backup, migrations 0071/0072, imagem
  `prova-tri:arquivamento-023186c` em `web`, `worker`, `scan-worker` e
  `ocr-worker`, rollback no servidor.

## Arquivamento do ano letivo; resultados nunca arquivam — 14/12/2026

Pedido do usuário: poder arquivar as provas de 2026 para limpar a visão ativa,
com a regra de que **resultados, notas TRI e histórico do aluno nunca são
arquivados nem ocultados** junto com a prova. Regras em
[`ARQUIVAMENTO_INDIVIDUAL_DE_PROVAS.md`](ARQUIVAMENTO_INDIVIDUAL_DE_PROVAS.md).

- **Migration `0071_exam_archive_metadata.sql`** (aditiva: `archived_by`,
  `archive_reason` em `generated_exams`). Aplicada em produção em 15/12/2026.
- **Arquivadas › Arquivar um ano letivo** (só Coordenação/Direção): prévia,
  confirmação digitada (`ARQUIVAR 2026`), auditoria em `administrative_audit`
  e "Desfazer" que devolve só o lote do ano. Fica de fora quem ainda tem
  trabalho: correção em andamento e prova de recuperação de lote não arquivado.
- **Resultados blindados:** em prova arquivada, excluir correção e "Limpar
  scans" passam a recusar (409). A recuperação passou a considerar provas
  regulares arquivadas no diagnóstico (capítulo e faltas) e para saber quem dá
  aula da disciplina — antes, arquivar 2026 tiraria do professor a correção da
  recuperação de 2026 e apagaria evidência do diagnóstico.
- Testes: 8 de integração com Postgres real (PGlite) comparando correções,
  nota TRI, domínio, Desempenho (coordenação e professor) e diagnóstico da
  recuperação antes e depois de arquivar 2026; checado que o teste falha sem
  cada uma das correções. Contrato de "Limpar scans" ganhou o caso arquivado.
- No `main`, antes desta mudança, 4 testes de
  `regenerate-question/route.test.ts` já falhavam (não relacionados).
- **Ciclo 2 (mesmo branch):** a prova arquivada virou só leitura em todo
  lugar que grava resultado: 8 rotas, leitor de scan, OCR, roster, folha de
  recuperação, pontuação e os dois scripts (tabela em
  `ARQUIVAMENTO_INDIVIDUAL_DE_PROVAS.md`). Nota gravada de prova arquivada não
  é recalculada; lançar nota no Classroom continua permitido.
- **Painel inicial** (`/api/stats/dashboard`): contagens feitas no PostgreSQL;
  só sobem os totais e, das questões com imagem, os campos da regra de imagem
  aprovada. Teste compara com o cálculo anterior nos mesmos dados.
- **Diagnóstico da recuperação**: conteúdo da prova carregado uma vez por
  prova, não por correção. Saída conferida idêntica à do código anterior.
- **Ciclo 3 (mesmo branch): ano letivo vigente** definido pela coordenação
  em Configurações (`docs/ANO_LETIVO_VIGENTE.md`). Nenhum código usa mais o
  ano do relógio (26 pontos trocados, com teste que impede a volta). O catálogo
  de pré-requisitos não usa planejamento de ano futuro. Desempenho e painel
  abrem no vigente, com "Todos os anos letivos". Arquivar só ano encerrado.
  **Ao publicar: gravar 2026 em Configurações.**
- **Ciclo 4 (mesmo branch): atividade impressa** (`docs/ATIVIDADES_REFORCO_
  ENEM_AUTOGERIDAS.md`). A atividade FI/FII segue o caminho da prova:
  finalizada → impressa (cartão com QR por aluno) → aplicada → scan → correção
  → lançar notas no Classroom. O criador faz cada passo. Novas atividades não
  criam mais Google Forms; as já publicadas no Forms seguem como estavam.
  Máximo de 22 questões (15 objetivas no cartão). Teia, domínio e trajetória
  passam a contar as questões de atividade com o mesmo peso da prova e mostram
  a origem dos itens; recuperação, painel e médias seguem só com provas.
  Sem migration. 10 testes de integração (PGlite), 12 mutações conferidas.
- **Ciclo 5 (mesmo branch): histórico do aluno** (`docs/HISTORICO_DO_ALUNO.md`).
  Aba "Histórico" no relatório individual: provas, atividades impressas e
  recuperações de todos os anos, inclusive arquivadas, com faltas e média das
  provas por ano. Nota oficial (TRI ou percentual, como gravada) no Histórico
  e na aba Avaliações. Arquivadas ganhou abas por tipo; recuperação arquivada
  fica só para consulta (a API recusa restaurar). **Migration
  `0072_exam_corrections_student_idx.sql`** (aditiva, só índice), aplicada em
  produção em 15/12/2026.
- **Orçamento de tamanho:** `test:performance-budget` parava na primeira rota
  acima do limite e escondia as demais; agora mede todas antes de falhar.
  No `main` (99b2072) já estavam acima `/desempenho` (133,5 KiB), o relatório
  do aluno (125,7), `/gerar` (120,1) e Revisar (146,0 contra 140). Com esta
  branch o relatório caiu para 108,3 (limite baixado para 108,5) e `/gerar`
  ficou abaixo; seguem acima `/desempenho` (133,3) e Revisar (146,2).
- **Ciclo 6 (mesmo branch, 15/12/2026): Revisar e Desempenho dentro do
  limite**, sem mudar o que as telas mostram. Revisar carregava o `zod`
  inteiro só para ler os avisos de qualidade: a leitura foi para
  `src/lib/exams/qualityDiagnosticsReview.ts` (sem `zod`;
  `qualityDiagnostics.ts` reexporta para o servidor) e a tela caiu de 146,2
  para 132,8 KiB. As tabelas de Turma, Coordenação e Escola do `/desempenho`
  viraram chunk sob demanda (`PerformanceTable.tsx`, com "Carregando
  tabela…"): 133,3 → 115,9 KiB. Limites baixados ao medido (Revisar 133,5,
  `/desempenho` 116,5) e Arquivadas entrou no orçamento (127,5). Agora todas
  as rotas medidas passam; TD-018 atualizado (falta só Revisar chegar à meta
  de 130).
- **Ciclo 7 (mesmo branch, 15/12/2026): verificação do GitHub verde de novo.**
  A `Quality` estava vermelha desde 08/12 (último verde em 07/12, PR #80): o
  commit `a3c07ae` fez a troca de questão recusar usuário desativado e prova
  arquivada, mas o usuário falso de `regenerate-question/route.test.ts` não
  tinha `active`. Teste corrigido, mais 2 testes da recusa (403, nada gerado
  nem gravado). O mesmo commit trouxe cores fixas em 4 telas (etiqueta de
  status da Revisar; etiqueta, número da questão e fundo das janelas da
  Recuperação): agora usam as cores do tema. Nenhuma mudança de regra.
- **Teste local com dados fictícios e correção em Arquivadas (15/12/2026).**
  Banco de teste montado pelo `db:bootstrap` oficial (estrutura de produção)
  mais as migrations `0056` a `0072`, todas aplicadas sem erro; percurso como
  coordenação e professora (arquivar e desfazer 2025, histórico, Desempenho,
  Revisar, Recuperação). Resultados intactos depois de arquivar e de desfazer.
  Achado: depois de arquivar ou desfazer o ano, a lista de Arquivadas só
  mostrava a mudança ao recarregar a página, e restaurar uma prova na lista
  não atualizava os números do painel do ano. Corrigido com
  `ArchivedPageContent.tsx`, que liga os dois (filtros e página da lista são
  mantidos; o aviso da última ação do painel some quando a lista muda), e 4
  testes em `ArchivedPageContent.test.tsx`.
- **Ciclo 8 (15/12/2026): limpeza de sobras na pasta principal.** Foram para a
  Lixeira do Mac (recuperáveis até esvaziar) a pasta `.prod-reporting-candidate/`
  inteira (3 GB, quase tudo `node_modules` e `.next`),
  `src/app/(app)/dashboard/EnemDashboard.tsx.bak` (versão anterior ao primeiro
  commit) e `tsconfig.json.bak` (cópia idêntica no git). Nada rastreado mudou;
  as mudanças da outra sessão na pasta principal ficaram intactas. A pasta
  candidata tinha 13 arquivos sem cópia em branch, tag ou GitHub — versões de
  24/11 de `performance/route.ts` e `DesempenhoPanel.tsx` (a mudança delas
  entrou no `main` em `a3c07ae`, com outro texto) e 11 scripts temporários
  (`scripts/_tmp-*`, `test_ocr_run.ts`); o usuário decidiu mandá-los à Lixeira
  junto (`~/.Trash/prova-tri-prod-reporting-candidate-ciclo8`).

## Redação manuscrita — 14/12/2026

Pedido do usuário: propor, escanear e corrigir redações manuscritas com
camadas coloridas sobre a letra do aluno; EF 6º–9º pela Matriz Harmonia
(habilidades do Planejamento), EM pela metodologia do ENEM (C1–C5). Detalhes,
decisões e passos de publicação em [`REDACAO.md`](REDACAO.md).

- **Migrations `0064` a `0070` (`essay_*`)**, aditivas. Aplicadas só no banco
  de teste; aplicar em produção antes de publicar.
- Worker novo `essay-worker` no compose (`npm run worker:essays`) e variável
  `ESSAY_SCAN_DIR` obrigatória no `.env.local`.
- Dois escopos novos do Google: professores precisam sair e entrar uma vez.
- Testado ponta a ponta em 23/11 com uma turma de teste do Classroom: scan
  real, fila, correção, nota e devolutiva como material individual. Pasta das
  devolutivas no Drive com acesso limitado (o Drive da escola dá leitura ao
  domínio).
- Ambiente de teste a apagar depois do merge: porta 3013, banco
  `prova_tri_redacao`, scans de teste, bloco do Caddy, registro
  `teste-prova` no Route53 e as URIs no cliente OAuth.

## Prova de recuperação individualizada — 18/11/2026

Pedido do usuário: o professor marca quem ficou de recuperação; cada aluno
ganha uma prova com as habilidades abaixo de 60% (só "em desenvolvimento";
amostra < 3 questões vira aviso); revisão em lote (professor envia,
coordenação aprova e gera os Docs); fila de impressão por sala com um PDF único
de provas e outro de gabaritos. Período escolhido pelo professor (bimestre ou
ano todo). Detalhes em [`PROVA_RECUPERACAO.md`](PROVA_RECUPERACAO.md).

- **Migration `0057_recovery_exams.sql`** (aditiva, 2 tabelas novas). **Não
  aplicada em nenhum banco.** Aplicar antes de publicar este código.
- Geração reaproveita o job `gerar_atividade` (matriz `bnccPlan`) com
  `recoveryStudentId`; a prova é gravada com `exam_kind = 'recuperacao'`.
- Testes: 5 da regra pura, 2 do PDF da sala, 5 de integração com Postgres real
  (PGlite). Suíte 1094, TypeScript, lint, regressão, build e orçamento OK.
- Testado em 18/11 num ambiente separado com cópia da produção (:3012): lote,
  geração real, aprovação e PDF. O teste achou e corrigiu o `exam_kind`
  gravado como `atividade` e trouxe o pedido do **cartão-resposta com QR**
  intercalado no PDF da sala (feito).
- **Publicado em produção em 18/11/2026 a pedido do usuário**, apesar do
  congelamento. Rollback (imagem anterior preservada, backup do banco, SQL da
  0057) em [`PROVA_RECUPERACAO.md`](PROVA_RECUPERACAO.md#publicação-e-rollback).
- Pendente: escolher objetivas × descritivas no lote.

## Pré-requisitos curriculares com sugestão da IA — 16/11/2026

Continuação da Sinapse, mesmo PR. Nova aba **Planejamento › Pré-requisitos**:
a IA sugere "A é base para B" escolhendo só entre habilidades da mesma
disciplina planejadas antes (até duas séries atrás ou bimestre anterior);
coordenação/direção aprova, rejeita, ajusta a força ou cadastra direto. Só os
aprovados viram ligação na Teia. Regras em
[`SINAPSE_TEIA_ALUNO.md`](SINAPSE_TEIA_ALUNO.md).

- **Migration `0056_curriculum_skill_prerequisites.sql`** (aditiva, tabela
  nova; a 0055 está reservada para a criptografia, PR #65). **Não aplicada em
  nenhum banco.** Aplicar antes de publicar este código.
- Código: `prerequisiteSuggestions.ts` (puro), `prerequisiteService.ts`, rotas
  `/api/curriculum/prerequisites` (+ `/[id]`, `/suggest`),
  `planejamento/prerequisites-panel.tsx`; a Teia lê os aprovados
  (`skillNetwork.ts`, tipo `prerequisito`).
- Testes: 7 da sugestão, 6 de integração com Postgres real (PGlite, aplicando
  a 0056) e 3 novos na Teia. Suíte 1082, TypeScript, lint, regressão e build
  OK; orçamento das rotas medidas sem mudança.
- Conferido no navegador com respostas simuladas: aprovar, rejeitar, mudar
  força sem aprovar, sugerir, erro do cadastro manual e a Teia com
  pré-requisito vindo do ano anterior. Nessa conferência apareceu e foi
  corrigido um ciclo de recarga infinito no painel. **Sem chamada real à IA e
  sem dado real.**

## Sinapse: aba "Teia" no relatório individual — 16/11/2026

Pedido do usuário: ver o que o aluno domina, onde está a raiz da dificuldade e
o que corre risco adiante, num grafo no estilo do exemplo `graph-label-overlap`
do ECharts. Detalhes e regras em [`SINAPSE_TEIA_ALUNO.md`](SINAPSE_TEIA_ALUNO.md).

- **Onde:** `/desempenho/relatorio`, aba **Teia** (entre Habilidades e Evolução).
- **Nós:** habilidades BNCC por bimestre, do domínio individual que já existia
  (`calculateStudentMastery`), agora com **todos os bimestres planejados** do ano
  nas disciplinas avaliadas. Assim aparece o que ainda vem.
- **Ligações (só dado real):** *retomada* do mesmo código num bimestre seguinte e
  *correlação observada* entre colegas do mesmo recorte (resíduo além do nível
  geral do aluno, ≥ 6 alunos em comum, r ≥ 0,4). Pré-requisito curricular
  declarado **não existe** no sistema e não foi inventado.
- **Risco:** OU-ruidoso das fontes fracas que chegam a uma habilidade ainda não
  avaliada. Evidência insuficiente não propaga.
- Motor puro em `src/lib/curriculum/skillNetwork.ts` (7 testes), API
  `GET /api/curriculum/skill-network` (mesmo escopo de acesso de
  `masteryData.ts`), tela `SkillNetworkSection.tsx`. Dependência nova
  `echarts@5.5.1`, carregada sob demanda num chunk só (`src/lib/charts/echartsGraph.ts`).

Validação: suíte (1066 testes), TypeScript, lint, regressão e build. Orçamento de
bundle: `/desempenho` e `/desempenho/relatorio` passam do limite **também no
`main` sem esta mudança** neste build local (132,95 e 125,37 KiB); com a mudança
ficam menores (132,71 e 125,27). Limites não alterados. Conferido no navegador
com dados de exemplo pelo motor real (desktop, celular, tema escuro); **não
conferido com dados reais nem em produção** (congelamento de provas até ~28/11).
Sem migration.

## Assistente: bimestre e criação de unidade; aba "Bloom e verbos" — 14/11/2026

Pedidos do usuário, a partir de um caso real (Matemática do 3º ano EM, cuja
planilha é organizada por frente, sem bimestre).

- **Bimestre escolhido no cartão:** capítulo que vem sem bimestre ganha um
  seletor (1º a 4º); antes a seleção ficava desabilitada.
- **Unidade criada no rascunho:** ao adicionar, se a unidade não existe no
  planejamento do bimestre, ela nasce ao fim do rascunho com título, conteúdos e
  o que foi escolhido (`createIfMissing`). Título ambíguo no planejamento nunca
  cria nem escolhe. `patchDraftUnitFields` passou a aceitar `inserts`.
- **Planejamento do bimestre inexistente:** a coordenação cria dali mesmo
  (`createPlanIfMissing`, pela regra de `createPlan`); o professor é orientado a
  pedir à coordenação.
- **Aba "Bloom e verbos"** em `/planejamento` (todos os perfis): guia para a
  equipe pedagógica com as regras de leitura, definição e exemplos de cada nível
  (`src/config/bloomGuide.ts`) e a tabela de verbos com o uso real nos
  planejamentos, contado ao abrir a página (`bloomVerbUsage.ts`). Só contagens;
  nenhum texto de planejamento é exibido. `BLOOM_BASE_VERBS` marca os 25 verbos
  do manual.

Validação: suíte, TypeScript, lint e regressão. Sem migration.
**Não conferido no navegador.**

## Tabela de verbos de Bloom ampliada — 13/11/2026

Trazido para o `main` o trabalho do PR #46 (05/10, nunca mesclado): tabela de
25 para 193 verbos (contagem conferida em produção em 13/11; o #46 falava em ~230) e `inferBloomLevels()`, que lê o nível pelo verbo que ABRE
a frase, casa por palavra inteira e trata verbos coordenados ("Resolver e
elaborar" → o mais alto). Decisões da coordenação já registradas lá:
elaborar = Criar, resolver = Aplicar, discutir = Analisar.

Impacto medido nos dados de produção (só leitura, 13/11):
- 626 descrições de habilidades BNCC: sem nível de 204 para 9 (as 9 são
  atitudinais ou verbos raros); 97 mudaram de nível (ex.: lembrar → analisar em
  23, por deixar de casar trecho de palavra).
- 1.528 frases de objetivos dos planejamentos: 273 ganharam nível, 40 mudaram,
  3 perderam. Seguem sem nível 773, quase todas não são objetivo (marcadores,
  numeração e "título — conteúdo" gravado por importações antigas).

No Assistente: `bloomFromLeadingVerb` delega a `inferBloomLevels`; o prompt de
objetivos oferece só os 8 primeiros verbos de cada nível, mas a validação
aceita qualquer verbo da tabela. Afeta todo lugar que infere Bloom por verbo
(leitura de objetivos na geração de provas e no planejamento). Sem migration;
nada salvo é recalculado.

Publicado em 13/11/2026 (PR #62, commit a1cc19d) pelo script oficial; conferido
no container: "Calcular…" → aplicar, "Resolver e elaborar…" → criar,
"Reproduzir…" → lembrar, "Valorizar…" → atitudinal (sem nível). O #46 ficou
aberto: fechar manualmente como substituído.

## Assistente sugere objetivos — 13/11/2026

Pedido do usuário (caso real: Língua Portuguesa 4º ano, capítulos sem
objetivo): quando o professor não preencheu objetivos, o Assistente sugere de 3
a 4 por capítulo e ele marca os que quer levar ao rascunho do planejamento.

- `objectiveSuggestions.ts`: a IA redige a partir de título, conteúdos e texto
  das habilidades BNCC do capítulo. **O nível de Bloom não vem da IA**: é lido
  do verbo que abre a frase (`bloomVerbs.ts`). Frase sem verbo da tabela,
  atitudinal, repetida ou longa é descartada.
- Vale para todos os segmentos (antes a IA só rodava no Ensino Médio).
- Gravação: `applyAdvisorSuggestions` aceita `objectives` além de `codes`;
  `planningService.patchDraftUnitFields` (antes `patchDraftEnemSkills`) altera
  só os campos escolhidos, em rascunho, com trava. Objetivos já escritos pelo
  professor são preservados.
- Contexto de IA novo: `planning-advisor/objectives`.

Validação: suíte, TypeScript, lint e regressão. Sem migration.
**Não conferido no navegador.**

## Assistente lê do Planejamento — 13/11/2026

Decisão do usuário: o Planejamento da Prova TRI é a fonte; a planilha é
provisória. O Assistente passou a ler **cada bimestre do Planejamento quando ele
existe** e a planilha só nos bimestres ainda não trazidos (`combineSources` em
`internalPlanSource.ts`). Com os quatro bimestres no Planejamento, a planilha
nem é consultada.

- Lê a versão **em trabalho** (rascunho/revisão) quando há, senão a oficial:
  reanalisar depois de "Adicionar ao planejamento" já mostra a habilidade.
- Planejamento criado mas sem unidades não substitui a planilha do bimestre.
- Cada capítulo mostra a origem (Planejamento ou Planilha); o campo "Ano letivo"
  da tela define de qual ano ler.
- Em 13/11/2026, o EM só tinha planejamento interno do 4º bimestre: 1º–3º
  seguem vindo da planilha até serem importados.

Validação: suíte (1006), TypeScript, lint e regressão. Sem migration.
**Não conferido no navegador.**
## Negrito em Markdown na Prova Adaptada — 13/11/2026

A biblioteca de TDAH pede à IA `**negrito**` nas palavras-chave do comando, mas
o gerador do Docs inseria o texto cru e os asteriscos saíam impressos (caso
real: prova 649). `src/lib/text/markdownBold.ts` (`splitBoldSegments`) agora
converte o trecho em negrito real no Docs (`textToOps` em `provaDocBuilder.ts`,
somado aos verbos de comando) e na comparação da tela `/gerar/[id]/adaptar`.

- Não vira ênfase: potência (`2**3`, `2 **3** 2`), `**` sem par, código entre
  crases ou em bloco de três crases.
- Limitações: `**` em célula de tabela Markdown (vira imagem por outro
  caminho) e fórmula LaTeX dentro do trecho saem sem negrito; potência com
  variável e espaçamento misto (`a **b** c`) vira negrito.
- Adaptações já geradas não mudam: gerar o documento de novo.
- Uma primeira versão foi aberta por engano no repositório arquivado
  `prova-tri` (PR 307): worktrees do checkout local têm `origin` apontando
  para lá — usar o remote do `prova-tri-harmonia`.

## Assistente grava no Planejamento, não na planilha — 13/11/2026

Pedido do usuário: a planilha é provisória; a fonte sólida é o Planejamento da
Prova TRI. O Assistente deixou de mandar "copiar para a planilha": cada sugestão
tem **Adicionar ao planejamento** (e "Adicionar todas" por capítulo).

- `POST /api/curriculum/planning-advisor/apply` → `applySuggestions.ts`. Toda
  escrita passa por `planningService` (mesmas permissões: responsável pelo
  planejamento ou coordenação/direção). Grava **sempre em rascunho**: usa o
  rascunho aberto ou abre nova versão a partir da oficial; versão em revisão
  bloqueia; a oficial nunca é tocada.
- Só acrescenta códigos válidos na área e que a unidade ainda não tem; pesos e
  origens já escritos em "Habilidades ENEM" são preservados.
- Capítulo é localizado por bimestre + título da unidade (mesma regra da
  importação, `composePlanUnitTitle`). Sem planejamento no bimestre, a
  coordenação pode importar a planilha dali mesmo e adicionar em seguida.
- "Copiar códigos" continua como ação secundária.

Validação: testes unitários e de integração (PGlite) do fluxo completo; suíte
(999), TypeScript, lint e regressão passaram. **Não conferido no navegador.**
Sem migration.

## Produção de volta ao fluxo oficial — 13/11/2026

`/home/eduardo/prova-tri` está em `main` (c3a866e), árvore limpa e igual ao
GitHub. Publicado com `npm run deploy:production`: web, worker, scan-worker e
ocr-worker na imagem `prova-tri:c3a866e7b7fffa59275864fd655a597c77a83ca7`.
PRs #51 (Assistente), #52 (regularização) e #53 (bimestres encerrados no
fallback do Assistente + tempo limite do teste de PDF) mesclados.

- Estado anterior da árvore: commit `47280fe` no branch local
  `codex/jev-generation-completion`, tag `pre-regularizacao-20261113`, e
  `/home/eduardo/backups/prova-tri-pre-regularizacao-20261113.tar.gz`.
- Rollback de imagem: `prova-tri:web-before-regularizacao-20261113`,
  `prova-tri:worker-before-regularizacao-20261113`,
  `prova-tri:scan-ocr-before-regularizacao-20261113`.
- O aviso abaixo ("a árvore NÃO tem os arquivos do Assistente") deixou de valer.
- Esta publicação também levou a produção os ajustes do PR #48 que só existiam
  no `main` (LazyMathText, cores semânticas, deploy script).
- O #52 foi mesclado antes de o CI terminar (o repositório não exige checks e
  `gh pr merge --auto` mescla na hora). O CI do `main` passou em seguida.
  **Sugestão: exigir o check `Quality` na proteção do `main`.**

Conferido: todos os serviços saudáveis, login 200 (local e público), correção
do Jev presente na imagem, job de geração em andamento concluído, worker sem
erro, Assistente rodado no container (Inglês 1º/2º, Sociologia e Física 1º EM).
**Não conferido:** telas autenticadas no navegador (Assistente e as telas
tocadas pelo #48).

## Regularização servidor × main — 13/11/2026

Depois do snapshot `abd6093` (10/11), a árvore de produção recebeu correções
que nunca chegaram ao `main`: lote 477 (retry e teto de concorrência do Jev,
`JEV_MAX_CONCURRENCY`; `createPlanningAcceptance` descarta candidato em vez de
abortar; worker adia job com Jev fora) e o filtro por disciplina/teto de
conferências em `acervoQuestions.ts` (11/11), além de `manual/route.ts`.
Eram 11 arquivos; todo o resto da diferença era ajuste feito só no `main`
depois do snapshot (deploy script, baseline, LazyMathText, cores semânticas).

Conciliação: estado do servidor commitado sobre `abd6093` e mesclado por
3-way no `main` + Assistente, sem conflito. Suíte completa (987), TypeScript,
lint e regressão passaram. Com isso o `main` volta a ser a fonte da produção e
`npm run deploy:production` pode ser usado.

## Assistente de Planejamento (Matriz do ENEM) — 12/11/2026

Nova aba **Assistente** em `/planejamento` (professor, coordenação e direção):
lê o plano de curso do ano inteiro na planilha e recomenda ajustes. Só leitura —
nunca escreve na planilha nem no planejamento interno.

- Ensino Médio: capítulos sem habilidade ENEM, códigos C:H inexistentes,
  cobertura das 30 habilidades no recorte da disciplina (Física/Química/Biologia
  = C1–C5 + a competência própria; Linguagens pelo recorte de `enemAreaMap`) e
  sugestões de habilidade por capítulo via IA.
- Demais segmentos: BNCC × Bloom; SAEB só como nota (exato/aproximado/sem matriz).
- A IA escolhe numa lista fechada; `sanitizeSuggestions` descarta o que não
  existir na matriz e o texto exibido vem sempre de `enemMatrixOfficial.ts`.
- `src/config/enemMatrixOfficial.ts`: texto oficial das 4 áreas, transcrito do
  PDF do INEP. **O seed de `enem_skills` (`scripts/setup-enem-schema.ts`) diverge
  do INEP em várias habilidades de Natureza e Humanas** — pendência separada,
  não corrigida aqui (afeta rótulos do banco ENEM).
- Código: `src/lib/planningAdvisor/`, rota `POST /api/curriculum/planning-advisor`,
  `scripts/planning-advisor-csv.ts` (análise de um CSV de aba, sem banco/IA).

Validação: 20 testes novos; suíte completa (970), TypeScript, lint e regressão
passaram. Análise determinística rodada sobre a aba real de Sociologia do 1º EM
(12 capítulos, 0/30 habilidades ENEM — nenhuma aba do 1º EM tem a coluna
"Habilidades ENEM" hoje). **Sugestões por IA testadas só com dublê**: falta
rodar com o provedor real em DEV. Sem migration, sem deploy.

**Publicação em produção — 13/11/2026 (fora do fluxo oficial, a pedido).**
A árvore do servidor está em `codex/jev-generation-completion`, 10 commits atrás
do `main` e com 243 arquivos sem commit; o `main` não tem a correção do lote 477
(`JEV_MAX_CONCURRENCY`) nem ~26 arquivos que só existem lá, então
`npm run deploy:production` recusa e um build do `main` regrediria a produção.
Publicado assim: cópia da árvore do servidor em
`/home/eduardo/releases/prova-tri-assistente-20261113` + os arquivos deste PR,
imagem `prova-tri:assistente-20261113` (554decef6cec), também etiquetada
`prova-tri:local`; só o `web` foi recriado. Rollback:
`prova-tri:before-assistente-20261113` (0971a8a795eb). Workers intocados.

⚠️ **A árvore `/home/eduardo/prova-tri` NÃO tem os arquivos do Assistente.**
Um `docker compose up -d --build` a partir dela remove a aba de produção. Antes
do próximo build ali, trazer este PR (ou os arquivos de `src/lib/planningAdvisor`,
`src/config/enemMatrixOfficial.ts`, `planejamento/planning-advisor.tsx`,
`planejamento/page.tsx` e `api/curriculum/planning-advisor`).

**Atualização no mesmo dia:** nova imagem `prova-tri:assistente-20261113b`
(61c3473af6a3) com as correções da 2ª rodada de revisão (lote de sugestões e
fallback para o planejamento interno). Mesmo procedimento; a anterior
(`prova-tri:assistente-20261113`) fica como rollback imediato. Conferido no
container: Inglês 1º e 2º EM passam a ser analisados pelo planejamento interno
aprovado (só o 4º bimestre tem versão aprovada hoje).

Conferido após a troca: `web` saudável, login 200 (local e público) e o serviço
rodado dentro do container sobre Sociologia 1º EM com o provedor real — sugestões
por capítulo devolvidas e validadas contra a matriz. Tela autenticada ainda não
conferida no navegador.

## Recuperação do versionamento — 10/11/2026

Snapshot integral do código do servidor em `abd6093`, enviado no branch
`codex/snapshot-producao-20261110`, sem `output/`, segredos ou dados. Backup
completo separado inclui pasta, banco, arquivos externos e imagens Docker;
restauração do banco validada em Postgres isolado (46 tabelas / 684 provas
no momento do backup). Não houve restauração ou migração no banco do site.

Os ajustes posteriores mantêm as regras atuais: fixtures de testes atualizadas,
cores semânticas nas telas novas, renderizador de fórmulas e fila carregados
sob demanda para atender ao orçamento existente, sem elevar limites.
Baseline estrutural para bancos vazios e publicação com verificação de branch,
árvore limpa, sincronização e imagem identificada pelo commit.

O trabalho do PR #47 será conciliado na ancestralidade da consolidação;
não reaplicar o branch antigo sobre o snapshot. A publicação dos serviços
é separada da regularização do Git e não foi executada nesta recuperação.



## Tag Bloom sem identificação do provedor — 23/10/2026

A revisão mostra apenas `Bloom: aplicar` (ou o nível classificado), conforme
solicitação. Origem JEV, modelo, scores e demais dados de auditoria permanecem
no payload. Alteração exclusivamente de apresentação; nenhuma classificação
foi recalculada. Publicação concluída a partir da imagem em execução, com fonte isolada em
/tmp/prova-bloom-label-release (commit 2e923e6). Lint e build Docker passaram.
Chrome autenticado na prova 494 confirmou 12 tags Bloom sem o sufixo Jev.
Web saudável; somente web recriado. Rollback: prova-tri:before-bloom-label.

## Prova 494: scores decimais JEV e tags INEP — 23/10/2026

Diagnóstico em produção: 142 dos 144 scores Bloom retornados pelo JEV eram
decimais. O filtro Number.isInteger descartava essas respostas válidas,
causando 11 pendências e fazendo um inteiro menor vencer na Q5 (criar).
Três questões INEP ficaram sem habilidade porque era oferecida no_match.

Correção: aceitar scores finitos 0–9; escolher a opção oficial mais aderente
sem abstenção; restringir o contexto a disciplina/ano/etapa e tarefa; repetir
classificações incompletas até três vezes e deixar a fila repetir o erro em
vez de concluir a geração incompleta. ENEM do banco mantém suas classificações.
Tags mostram só ENEM: H21 ou SAEB: código; hierarquia completa segue no payload.

As 12 questões da prova 494 foram reclassificadas pelo JEV real, com atualização
transacional somente das classificações, auditoria administrativa e comparação
do payload anterior. Texto, respostas e status preservados. Q5 agora: aplicar.

Publicação isolada a partir do container anterior em /tmp/prova494-release,
com commits locais 91ef3e9 (snapshot) e 83c0de7 (correção), evitando alterações
não relacionadas da árvore compartilhada. Imagem prova-tri:fix-494 também
etiquetada prova-tri:local; web/worker recriados, web saudável. Rollback:
prova-tri:before-494-fix. Sem migrations.

62 testes passaram; TypeScript, lint e build Docker concluídos. Chrome
autenticado na URL pública confirmou 12 tags INEP curtas, 12 Bloom classificados,
zero pendências e zero Sem correspondência. API autenticada: 12/12 completas.

## Banca nas tags e crédito Techy/SAE nos Docs — 23/10/2026

A revisão mostra a tag `Banca: nome — ano` quando a origem da API traz banca,
aceitando texto ou objeto com `label`. O Google Docs mantém banca/ano como
prioridade; questões do acervo sem banca e com origem Techy ou SAE recebem
`Importado do Techy` ou `Importado do SAE` antes do enunciado. A regra atende
à nova solicitação, complementando a preferência anterior de omitir rótulos
operacionais no impresso. ARCO não é identificado como SAE apenas por ter
sido recebido pela plataforma SAE. ENEM mantém sua identificação atual.

Validação local: 37 testes passaram (origem, prova e gabarito); TypeScript,
lint focado e `git diff --check` sem erros. Não houve build novo, publicação,
regeneração de documentos existentes nem alteração de questões no banco.

## Bloom e classificação INEP pelo JEV — 23/10/2026

Solicitação: classificar a demanda real das questões por Bloom e pela matriz
INEP, em área → competência → habilidade, para questões geradas por IA e
trazidas do acervo. Conforme esclarecimento do usuário, questões do banco ENEM
preservam as classificações existentes, sem nova classificação Bloom/INEP pelo
JEV. Os classificadores excluem ENEM também nas entradas diretas e em lotes
mistos; não carregam catálogo nem chamam o provedor quando o lote é só ENEM.
A classificação final roda antes da persistência nos dois motores de geração
e na substituição/adição de questões. No Ensino Médio, o JEV escolhe em três
etapas no catálogo ENEM do banco, restringindo as opções aos filhos de cada
escolha. No Fundamental, usa o catálogo SAEB existente, por disciplina e ano,
com tópico/eixo → descritor e aproximação explícita fora do ano de referência.
A política segue a distinção já existente: ENEM no Médio e SAEB no Fundamental.
Não foram acrescentados descritores ausentes do catálogo atual.

`bloomAssessment` distingue confirmação de indisponibilidade. O novo
`inepAssessment`, opcional no JSONB existente, salva códigos, descrições,
origem, modelo, confiança e data; `saeb` continua alimentando o mapa da prova.
Sem correspondência, catálogo indisponível ou falha do JEV, a revisão informa
a pendência. A classificação não adiciona veto de aprovação. Corrigida também
a substituição de prova inteira que restaurava o Bloom antigo da questão.
Decisões têm cache de 24 horas dependente do conteúdo e catálogo. Questões
anteriores não foram reclassificadas, e nenhum dado de produção foi alterado.

Validação local: 79 testes passaram; TypeScript, lint dos arquivos envolvidos
e `git diff --check` sem erros. Build concluído, com avisos preexistentes de Edge Runtime e
imagens em telas de turmas. Publicação e validação com provedor real pendentes. Checkout contém outras mudanças anteriores;
essa entrega não publica nem inclui essas mudanças em um commit abrangente.
Após o esclarecimento sobre acervo/ENEM: 45 testes focados passaram, incluindo
preservação do ENEM em lote misto e ausência de chamadas em lote só ENEM;
TypeScript e lint focados sem erros. Não houve alteração na exportação Docs.

## Quantidade do ENEM dentro do total da prova — 21/10/2026

O campo numérico de seleção automática do ENEM tinha uma função no cliente,
mas não era renderizado. Agora a composição mostra o total da prova e o
campo `Quantas do total serão do ENEM?`, com confirmação da quantidade. Ao
selecionar 4 em uma prova de 12, são enviados os 4 IDs do banco e
`questionCount: 8` para acervo/IA. O total permanece 12; capítulos são
redistribuídos apenas entre as oito questões restantes. A seleção manual
segue disponível e preservada ao completar a quantidade, inclusive para
itens de páginas/filtros anteriores. Zero e prova integralmente ENEM são
suportados. Ao reduzir o total, a seleção é limitada ao novo total.

A busca automática usa os filtros atuais. Candidatas insuficientes geram
erro explícito e preservam a seleção anterior; falhas de rede preservam seu
diagnóstico. Rascunhos ainda não aplicados e buscas em andamento bloqueiam
avanço/envio. Respostas de seleções anteriores são descartadas se filtros,
contexto ou total mudarem. O contrato existente do servidor foi preservado.

Validação: 17 testes passaram; TypeScript e lint dos arquivos envolvidos
sem erros. Fluxo real dos componentes exercitado no Chrome com API simulada:
0, 4 e 12 questões ENEM mantendo total 12; envio final capturado com quatro
IDs e oito questões restantes, com matriz dos capítulos somando oito.
Nenhum job real foi criado. Build e publicação ainda não executados.

## Fórmulas na revisão da prova 484 — 21/10/2026

Diagnóstico do payload real: fórmulas inline usavam caixas com overflow,
criando pequenas barras de rolagem. Respostas discursivas e critérios eram
importados do texto sem delimitadores, embora o HTML original preservasse as
anotações LaTeX completas. A apresentação agora recupera essas anotações para
resposta, resolução e critérios originais, inclusive nas provas já salvas,
mantendo edições docentes. Novas importações usam a mesma formatação. O
gabarito também prepara esses campos antes de criar seu texto e cache.

As fórmulas inline deixam de ser caixas de rolagem e a revisão preserva as
quebras de parágrafo. Corrigido ainda o estado físico anexado como segundo
subscrito na questão 5: um átomo vazio permite manter `(aq)` na mesma posição
sem subscrito duplo inválido, inclusive após reunir fragmentos químicos.

Validação: 79 testes passaram; TypeScript e lint dos arquivos envolvidos sem
erros. No payload real da prova 484, conferidas 235 ocorrências de fórmulas
nos enunciados, alternativas, respostas, critérios e resoluções: nenhum erro
de renderização. Prévia das questões 1 e 3 conferida no Chrome: 28 fórmulas,
nenhum contêiner de rolagem inline, nenhum erro nem overflow horizontal da
página. Nenhum conteúdo ou status foi alterado no banco. Correção local;
build e publicação ainda não executados.

## API do acervo por lista de IDs — 21/10/2026

`findAcervoQuestion` passou a consultar `GET /api/v1/questoes?bncc=...` e
depois `GET /api/v1/questoes/{id}`. A lista é validada contra a BNCC e o total
informado, deduplicada e embaralhada sem reposição. O limite antigo de 20
sorteios foi removido: a busca pode alcançar qualquer ID da lista até achar
uma questão compatível. IDs da prova e do histórico são excluídos antes do
download; identidade editorial e conteúdo continuam sendo conferidos.

O histórico JSON passa a guardar também `questionId`, inclusive ao adicionar
e trocar questões. Históricos antigos continuam aceitos. Tentativas com erro
de detalhe ou mídia não são registradas como uso e não provam esgotamento.
Mídias preservam o aceite de original e passam a apontar para a URL pelo ID.
Não requer migração nova.

Verificação ao vivo da API configurada: EF01CI01 retornou 127 IDs únicos,
com total consistente; detalhe por ID respondeu HTTP 200, ID e BNCC corretos.
Nos testes, 68 passaram e um teste anterior de `questionConcurrency` falhou:
ele espera concorrência 1, enquanto o código existente usa 3. Esses arquivos
não foram alterados nesta tarefa. Lint dos arquivos envolvidos passou.
Publicação e build não executados.

## Recusa de quebras de linha no Forms — 20/10/2026

Nova tentativa da atividade 465, após publicação dos ajustes anteriores,
registrou a causa precisa: `Displayed text cannot contain newlines` na etapa
`add_form_questions`. Os enunciados das questões 5 e 10 contêm LF; nenhuma
alternativa dessa atividade contém CR/LF. A exportação usava o enunciado inteiro
como título do item. Agora, enunciados com quebras vão integralmente para a
descrição, após o texto de apoio, com título curto `Questão N`. Para outros
itens, a apresentação anterior é mantida. Alternativas multilinha, quando
existirem, são normalizadas somente na exportação usando a mesma regra para
as opções e o gabarito. O conteúdo salvo das questões permanece preservado.

Validação: 18 testes focados passaram e lint sem erros. No payload real da
atividade 465, os 10 itens e as duas imagens são preservados; os enunciados
multilinha de 5 e 10 aparecem íntegros nas descrições, sem quebras nos títulos,
opções ou gabaritos. Correção local; nova publicação e criação autenticada do
Formulário ainda pendentes.

## Imagens originais e Google Forms — 20/10/2026

Mídias originais importadas do acervo e do banco ENEM passam a ter aceite
automático. A regra reconhece também os originais legados e é compartilhada
pela revisão, aprovação, documentos e exportação para Forms. Novas importações
registram `originalBankMedia`; substituições por outras imagens continuam com
sua revisão própria. A restauração preserva a procedência. Nenhuma alteração
de conteúdo ou de status foi feita no banco durante esta correção.

Na atividade 465, os logs confirmam `HTTP 400 / INVALID_ARGUMENT` dentro de
`create_form`, mas não registraram o detalhe do Google nem qual chamada falhou.
Ajustes: configuração do Quiz confirmada antes de enviar itens com pontuação;
discursivas com pontuação manual, sem `correctAnswers` vazio; inclusão das
imagens aceitas nos itens; limpeza de Forms incompletos quando a configuração
falha; diagnóstico distingue criação, configuração e inclusão de questões e
registra somente a mensagem de erro do Google, sem o objeto HTTP com token.
O motivo específico do erro anterior ainda depende de reprodução autenticada.

Validação: 56 testes focados passaram; TypeScript e lint dos arquivos focados
sem erros. Com os dados reais, a prova 467 tem cinco
mídias originais aceitas automaticamente e nenhuma imagem pendente; o payload
do Forms da atividade 465 contém 10 itens, duas imagens e 100 pontos. Criação
real no Google e publicação da aplicação ainda não executadas. A árvore tem
alterações anteriores extensas; este ajuste não foi publicado isoladamente.

## Configurações do acervo — 19/10/2026

Implementada a página `/configuracoes`, acessível pelo menu da Coordenação e
Direção, para editar o IP ou URL base da API do acervo (incluindo porta).
A configuração é persistida em `application_settings`, com alteração e
auditoria na mesma transação; aplicação e workers consultam o endereço salvo
em cada busca. Sem valor salvo, mantém `ACERVO_API_URL` e o endereço padrão.
A API `/api/admin/settings/acervo` exige usuário ativo da gestão.

Validação: 47 testes passaram (normalização, permissões, persistência,
auditoria transacional e consultas ao acervo). Migração nova:
`drizzle/0053_application_settings.sql`, ainda não aplicada ao banco deste
ambiente. Publicação e build não executados nesta alteração.

## 1. Fonte da verdade

| O quê | Onde |
| --- | --- |
| Repositório oficial | `https://github.com/Colegio-Harmonia/prova-tri-harmonia` |
| Branch de produção | `main` (único branch ativo) |
| Árvore que roda em produção | servidor `192.168.1.218`, `/home/eduardo/prova-tri`, em `main` sincronizado com `origin/main` |
| Deploy | Docker Compose. Para mudança só de app: `docker compose up -d --build web` (recria só o web; workers de geração/OCR não reiniciam). A imagem é construída da árvore de trabalho do servidor |
| Banco | container `prova-tri-postgres`; migrations em `drizzle/`, aplicadas à mão (`psql -f`), ver CLAUDE.md |
| CI | GitHub Actions `Quality`, em PR e push para `main`: lint, typecheck, vitest com cobertura, regressão (contratos por regex em `scripts/test-*`), build e orçamento de bundle |

**Repositório antigo `Colegio-Harmonia/prova-tri`: somente arquivo histórico.**
Não tem histórico em comum com o oficial e parou por volta de agosto/2026
(migration 0029). Não abrir PR nem fazer deploy a partir dele. O trabalho não
commitado que existia no Mac foi preservado no branch
`arquivo/wip-mac-2026-09-30` desse repositório antigo.

## 2. Regras para não perder trabalho de novo

1. **Nada fica rodando em produção sem commit.** Até 30/09/2026 havia 186
   arquivos (inclusive migrations já aplicadas) só na árvore do servidor.
2. Toda mudança vai em branch `feature/*`, `fix/*` ou `docs/*`, com PR para
   `main`, CI verde antes do merge, e este arquivo atualizado no mesmo PR.
3. Antes de mexer no servidor, rode `git status --short` e
   `git log --oneline -5`: mais de um agente de IA trabalha nessa árvore.
4. Cópias locais da árvore de produção **não são fonte de verdade**. Para
   trabalhar localmente, clone o repositório oficial.
5. Migration nova entra no mesmo PR que o código que depende dela.
6. Contratos de regressão (`scripts/test-*`) verificam trechos de código por
   regex: ao redesenhar uma tela, atualize o contrato para o arquivo novo em
   vez de apagar a verificação.
7. Orçamento de bundle (`scripts/test-performance-budget.ts`) é catraca: não
   subir limite sem registrar dívida em `docs/tech-debt.md`.
8. `.env.local` nunca vai para o git nem viaja entre máquinas. Chave nova em
   produção exige recriar o container.

## 2.1 Em andamento (02/10/2026): qualidade das questões geradas

Prova #391 saiu inviável (texto da planilha vazando para alternativas,
gabaritos e textos de apoio). Causa e correção em
`docs/GESTAO_QUALIDADE_QUESTOES_JEV.md`: contrato de ancoragem corrigido,
gate anti-vazamento determinístico e juiz de qualidade Jev no lugar do auditor
LLM. Branch `fix/qualidade-geracao-jev-juiz` — **ainda não promovido**; depois do
merge, rebuild de `web` e `worker` e reexecutar o teste de qualidade nas
provas/atividades pendentes de revisão.

## 2.2 Correção (02/10/2026): descritivas de Matemática barradas pelo Jev

Lote #268 (Matemática, 8º ano, 4º bim.) falhou na Questão 4 ("A resposta
esperada não responde ao enunciado…") e, depois do PR #27, ainda falhou
(Questão 2 em formato das alternativas; Questão 4 em `correcao_objetiva`).
Causas, em duas camadas (detalhe em `docs/GESTAO_QUALIDADE_QUESTOES_JEV.md`):

1. PR #27 (`finalize.ts`): o gabarito da descritiva `calculavel` era só o número
   e o critério era o texto padrão. Passou a ter resolução recalculada + rubrica.
2. Este PR (branch `fix/gabarito-descritivas-calculaveis-2`): o enunciado tem
   vários itens e o código descartava a resposta-modelo da IA, deixando só o
   número do domínio (cobria um item, às vezes outra coisa). Agora a resposta-modelo
   da IA é mantida, o validador exige que ela contenha o resultado recalculado
   (`answerProseContainsResult`), o prompt exige que o enunciado peça a grandeza
   calculada, e o gate `alternative_shape` tenta o reparo local dos distratores
   antes de reprovar a questão inteira.

Validação com IA e Jev reais (container descartável, 02/10/2026): descritivas de
Matemática 8º ano **5/5 aprovadas** (antes 0/4); `correcao_objetiva` 0,82–0,92.
**Ainda aberto:** objetivas `calculavel` com domínio `point_distance` (resultado
irracional exibido com 6 casas, enunciado pedindo expressão algébrica, gabarito
com duas respostas) reprovaram 0/3 na amostra, por defeitos de geração que não
são deste PR; o reparo local de formato não foi exercitado com IA real (só em teste
unitário).

## 2.3 Correção (03/10/2026): domínio calculável fora do assunto do capítulo

Lote #269 (Matemática, 8º ano, 4º bim.) travou na Questão 5. As 6 unidades eram
de geometria conceitual (coordenadas, sistemas, triângulos, quadriláteros,
circunferências, ângulos) e o plano de geração (`blueprint.ts`) mandou todas para
`calculavel` com um domínio do catálogo (distância entre pontos, proporção…) só
porque o capítulo "tem números". O código recalculava uma grandeza que não era a
da questão: divergência 3 vezes seguidas, enunciado com valores fora do
objeto-fonte ou gabarito errado (teorema da bissetriz saiu 10; o certo é 9, e só o
Jev barrou, `fatos_corretos` 0,19).

Correção: `domainFit.ts` + checagem em `validateAndEnrichBlueprint`. Se o capítulo
não trata do assunto do domínio escolhido (palavras-chave tolerantes, sem acento),
o slot é rebaixado para `fonte_ancorada` e passa pelo juiz Jev; o prompt do plano
também foi reforçado. Só os domínios de Matemática têm regra; Física e Química
seguem sem verificação.

Limite conhecido: as palavras-chave são heurística. Capítulo que trate do assunto
sem usar as palavras previstas perde a conferência por código e cai em
`fonte_ancorada` (ainda conferida pelo Jev). Se isso aparecer, ampliar
`DOMAIN_TOPICS`.

## 2.4 Correção (03/10/2026): gates que tratavam resposta matemática como prosa

Depois do PR #29 o lote #269 ainda travava na Questão 3 (capítulo "Gráfico e
interpretação geométrica"). Amostras reais (IA e Jev) mostraram quatro falsos
positivos de gates pensados para texto corrido, todos corrigidos sem afrouxar o
que importa (testes em `numberParsing.test.ts` e `mathGates.test.ts`):

1. `parseSingleNumber`/`comparableNumber` apagavam todo ponto: `0.5` virava 5 e
   `2.5` virava 25. Um distrator "0.5" colidia com a resposta "5"
   (`alternative_ambiguity`) e `2,5` ≡ `2.5` não era detectado. O ponto agora é
   milhar só quando forma grupos de 3 dígitos (`1.200`), senão é decimal.
2. `evidence_not_found`: a IA cita duas frases do apoio saltando a do meio. O gate
   passa a aceitar evidência em que **cada frase** é literal no apoio; frase fora
   do apoio (invenção) continua reprovando.
3. `alternative_ambiguity` por vocabulário: "y = -x + 2…coef. -1" vs "y = x +
   2…coef. 1" davam 82% de palavras em comum. Alternativas com dígitos cujo
   "esqueleto" matemático difere deixam de ser tratadas como a mesma resposta;
   prosa quase idêntica sem números continua barrada.
4. `tautological_answer`: resposta com número ou equação ("y = 2x - 1") não é
   "só repete os termos da pergunta".

Limite conhecido: `comparableNumber` ainda lê só o primeiro número de um texto
com vários; o juiz Jev segue sendo a barreira final de correção.

## 2.5 Correção (03/10/2026): barras da Análise SOLO mostravam nota, não participação

Em `/desempenho` (Análise SOLO), o percentual e a barra de cada nível usavam
`accuracyPercent` (nota média × 10) ao lado da contagem de itens. "Relacional
53% · 26" era lido como "53% das respostas", mas queria dizer "essas 26
respostas tiraram em média 53% da nota". Como o nível mais frequente
(Multiestrutural, 89 de 147) tinha nota média menor que o menos frequente, a
barra parecia contradizer a contagem.

Correção só de apresentação (`SoloLevelBars`, `DesempenhoPanel.tsx`): barra e
percentual passam a ser a participação do nível no total de itens do painel; a
nota média (com % da nota máxima) vai para a linha de apoio, com legenda
explicando a diferença. A API `/api/analytics/performance` não mudou. Bundle de
`/desempenho`: 133,6 → 133,9 KiB (limite 134), sem folga para novos acréscimos
nessa rota antes de resolver TD-018.

## 2.6 Registro (03/10/2026): prova #200 bloqueada na aprovação; o PR #32 não a resolve

A prova #200 (Inglês, 2º ano) não aprovava: "Questão N: ausente do relatório
final de qualidade". Duas causas, apuradas em produção em 24/09, quando a
auditoria por questão ainda era feita por um LLM (`gpt-5-mini`):

1. **Relatório parcial** (segue válido no `main`). A prova nasceu sem relatório
   porque `EXAM_AUTO_QUALITY_GATE_ENABLED=false` estava no `.env.local`. As
   trocas manuais das questões 5 e 11 criaram um relatório só com essas duas, e
   `qualityReportNeedsRecompute` só considera relatório *vazio*: a aprovação
   nunca reauditava as outras dez.
2. **Resposta vazia do auditor LLM.** 91 falhas contra 71 sucessos em
   `exams/question-quality-test-*` em 3 dias, todas `empty_response`. O teto era
   de 2.400 tokens e, no `gpt-5-mini`, os tokens de raciocínio contam contra
   `max_completion_tokens` (~2,7 mil só raciocinando, ~3,5 a 4,5 mil no total).
   A mesma chamada com 8.000 funcionou.

**O que o PR #32 fez e por que não resolve hoje.** Subiu o teto de
`question-quality-test`/`exam-quality-audit` para 16.000 e limitou o `max_tokens`
do DeepSeek a 8.000 (`llmClient.ts`). Mas, no `main` atual, `runQuestionQualityTest`
é decidido pelo juiz Jev (`judgeQuestionQuality`) e nada em `src` emite esses
contextos: o teto de 16.000 está **inerte**. O limite de 8.000 no DeepSeek segue
valendo como proteção. A conclusão do PR de que o auditor LLM ainda estava em
uso foi um erro de verificação (o arquivo existia, mas não foi lido no `main`).

**Estado da #200 em 03/10 (verificado só leitura).** A questão 3 está gravada com
uma versão regenerada defeituosa (a alternativa C, o gabarito, é texto copiado do
currículo) e o Jev a reprova. A questão 6 também é reprovada pelo Jev
(`resposta_unica` e `gabarito`: declarado C, calculado A, confiança 73%). As
outras dez constam no relatório gravado (do auditor antigo). Próximo passo:
regenerar as questões 3 e 6 pela tela de revisão ("Recusar e gerar nova"), que já
passa pelo Jev.

**Pendente.**
- Reauditar na aprovação quando o relatório existe mas não cobre todas as
  questões (item 1 acima).
- Remover a entrada inerte de `completionOptionsFor`, ou mantê-la caso um auditor
  LLM volte. Se voltar num modelo de raciocínio, o teto precisa incluir os tokens
  de raciocínio.

## 2.7 Correção (03/10/2026): "questões" da Análise SOLO eram respostas de alunos

Continuação da 2.5. No painel "Complexidade planejada nas questões", o
"372 questões" de História do 7º ano eram **24 questões distintas** (2 provas)
contadas uma vez por aluno que as respondeu. Verificado no banco (somente
leitura): a classificação de `SOLO_EXPECTED` em si não está presa num nível
(4.212 classificações correntes: Relacional 43%, Uniestrutural 37%,
Multiestrutural 19%, Abstrato ampliado 1%); o 100% Relacional daquele recorte
era amostra pequena e uniforme.

Correção: `/api/analytics/performance` passa a devolver `questionCount` por nível
e `classifiedQuestionCount`/`unclassifiedQuestionCount` no resumo do SOLO
esperado (chaves `prova:número` distintas). `itemCount` continua sendo respostas
e sustenta a nota média. O painel esquerdo agora conta questões distintas; o
direito segue contando respostas discursivas. Bundle de `/desempenho` em 134,0
KiB, **no limite** de 134: nova mudança nessa rota exige code-splitting antes
(TD-018).

Pendente (não alterado aqui): os painéis de Bloom e DOK também somam respostas
de alunos sob rótulos de "itens"; vale conferir se o rótulo é claro.

## 2.8 Correção (03/10/2026): geração devolvia resposta vazia no gpt-5-mini (teto de 5.000 tokens)

Sintoma: no lote #269 (Matemática, 8º ano, 4º bim.), a questão 6 falhou
repetidamente com `empty_response` (~39 s cada): 5 falhas e nenhum sucesso na
primeira consulta, e mais depois, enquanto as demais questões do mesmo job
passavam.

Dados (produção, `ai_operations`, `gpt-5-mini`, `generation/unified-*`, 14 dias):
110 de 878 chamadas (12,5%) falharam com `empty_response`, em média 39,6 s contra
31,5 s das que deram certo. Nas chamadas que retornaram conteúdo, os tokens de
saída (raciocínio incluído) têm mediana 3.438, p90 4.362, p99 4.900 e máximo
4.978: uma parede exata no teto de 5.000 (60 chamadas acima de 4.500).

Causa provável: no `gpt-5-mini` os tokens de raciocínio contam contra
`max_completion_tokens`; quando o raciocínio de uma questão passa do teto, o JSON
nunca é emitido. É inferência: as chamadas que falham não registram tokens.
Mesmo mecanismo da seção 2.6, em outro contexto.

Correção: teto de `generation/unified-*` sobe de 5.000 para 16.000
(`completionOptionsFor`, `structuredRepair.ts`). É só um limite, não um gasto
fixo: chamadas que já cabiam em 5.000 não mudam, e as que estouravam o teto
presumivelmente já consumiam ~5.000 tokens sem entregar resultado (o custo das
chamadas que falham não é registrado). No DeepSeek o `max_tokens` continua
limitado a 8.000 (`llmClient.ts`, PR #32).

Como confirmar depois do deploy: a taxa de `empty_response` em
`generation/unified-*` deve cair de ~12% para perto de zero, e `completion_tokens`
das chamadas bem-sucedidas deve passar de 5.000 em alguns casos. Se continuar
vazio, a causa é outra.

Deploy: só depois de o lote em andamento terminar; reiniciar o `worker` derruba
o job que estiver rodando.

Fica de fora: os outros tetos baixos de `completionOptionsFor` (`generation/stage*`
e o padrão de 4.000) não foram tocados; não há evidência de falha neles.

## 2.9 Novo (03/10/2026): filtro de tipo de questão em /desempenho

Na matriz Bloom × DOK de História do 7º ano, o 69% misturava 217 respostas
objetivas (média 9,3 de 10; valem 0 ou 10) com 155 discursivas (média por volta
de 3,5; nota parcial). A média única escondia que a turma foi bem nas objetivas
e mal nas discursivas, e mudaria só pela proporção de cada tipo na prova.

Novo parâmetro `answerType` (`objetiva` | `descritiva`; outro valor dá 400) em
`/api/analytics/performance` e seletor "Tipo de questão" na tela. O filtro é
aplicado no laço por resposta, então vale para todos os painéis por questão:
Bloom, DOK, matriz Bloom × DOK, BNCC, eixos INEP, SOLO, perfis cognitivos e
questões mais erradas. **Não** vale para notas por prova (desempenho geral, por
disciplina, série, professor, turma, coordenação e escola), que seguem sendo da
prova inteira; a tela avisa isso quando o filtro está ativo. Padrão continua
"objetivas e discursivas".

Não alterado: os rótulos "itens" de Bloom/DOK/BNCC/matriz ainda contam respostas
de alunos, não questões distintas (só o SOLO esperado foi corrigido, 2.7).

Bundle: o painel SOLO virou chunk sob demanda (`SoloDashboard.tsx`), levando
`/desempenho` de 134,0 para 133,1 KiB (limite baixado para 133,2). O chunk novo
soma 16 bytes ao runtime do webpack de toda rota; `/desempenho/relatorio`, que
estava sem folga em 125,0, teve o limite elevado para 125,1 (registrado em
TD-018).

## 2.10 Mudança (03/10/2026): matriz Bloom × DOK com objetivas e discursivas lado a lado

O filtro de tipo (2.9) exige que a pessoa escolha; o padrão continuava mostrando a
média única misturada (69% · 372 itens em História 7º ano, onde objetivas fecham em
93% e discursivas em ~35%). Agora a matriz abre **sempre separada**: cada DOK tem duas
colunas (Objetivas | Discursivas) e cada metade mostra seu próprio percentual, número
de **questões distintas**, número de **respostas** e confiança; metade sem resposta
mostra "sem respostas". O cabeçalho passa a dizer "N questões · M respostas".

API: cada célula de `bloomDokMatrix` ganha `byType.{objetiva,descritiva}` (itemCount =
respostas, questionCount = questões distintas, accuracyPercent, averageScore,
confidence, insufficientSample) e o resumo ganha `questionCount`. Os campos combinados
antigos foram mantidos por compatibilidade, mas a tela não os exibe mais. O filtro de
tipo continua valendo: com ele ativo, a metade do outro tipo fica vazia.

Código: `BloomDokMatrix.tsx` (novo) vai no mesmo chunk sob demanda do SOLO
(`BloomLowerPanels.tsx`), sem chunk adicional; constantes e `StatTile` compartilhados em
`reportPrimitives.tsx`. `/desempenho` 133,1 → 132,6 KiB (limite 132,7). Teste de
renderização: `npm run test:bloom-dok-matrix` (entra no `test:regression`).

Não alterado: Bloom, DOK, BNCC e perfis ainda mostram a média única e contam "itens"
como respostas; só a matriz Bloom × DOK foi separada por tipo.

## 2.11 Novo (03/10/2026): gerar prova a partir do planejamento interno (teste)

Motivação: o lote #269 (Matemática, 8º ano, 4º bim.) falhou duas vezes na questão
9, do capítulo de circunferências. A planilha só traz uma lista de tópicos para
ele (225 caracteres); o planejamento #9, criado em `/planejamento`, traz
conteúdo maior e objetivos calculáveis ("calcular o comprimento da circunferência
e a área do círculo em situações-problema") e habilidades BNCC com descrição.

O que mudou: `curriculumPlanId` opcional no payload do job `gerar_prova`. Quando
presente, o currículo vem da versão **aprovada** mais recente do planejamento
(`src/lib/curriculum/planCurriculum.ts`) e não da planilha; o resto da geração
recebe o mesmo `CurriculumSelection` e não sabe a diferença.

- `rowIndex` de cada unidade = posição dela no planejamento (0, 1, 2...), então o
  `contentPlan` do job usa essas posições, não as linhas da planilha.
- Os objetivos do planejamento entram em `objetivos` (como na planilha, usados
  nas metas de habilidade) e também em `enrichedContent`: o texto-base do
  pipeline unificado (`unifiedQuestionGeneration.ts`) é só título + conteúdo +
  `enrichedContent`, então sem isso os objetivos calculáveis não chegariam ao
  prompt de cada questão.
- O id fica em `generation_payload.metadata.curriculumPlanId`. Trocar só uma
  questão, regenerar, reauditar e aprovar leem esse campo e usam o mesmo
  planejamento (antes, todos releriam a planilha).
- Falha com mensagem clara se o planejamento não existe, não tem versão
  aprovada, não tem unidades ou é de outro recorte (série, disciplina, bimestre).

Ainda **não** tem: seleção na tela de geração (hoje o job é enfileirado à mão), a
rota síncrona `/api/exams/generate`, atividades (`gerar_atividade`) nem
`scripts/repair-exam-text.ts`; todos continuam na planilha. Sem migration: o
campo vive no JSON do payload.

Como avaliar o teste: gerar com `curriculumPlanId` e comparar com os lotes
anteriores do mesmo recorte (#268 e #269, ambos em erro), principalmente a taxa
de reprovação do Jev e dos gates nas questões do capítulo de circunferências.

## 2.12 Correção (03/10/2026): fórmulas em ASCII no pipeline unificado

Sintoma: na prova #393 (Matemática, 8º ano), o texto de apoio da questão 10
apareceu como `(c/2)^2 + d^2 = r^2`, texto puro com circunflexo, em vez de
fórmula tipografada. Em 3 das 12 questões (2, 9 e 10) havia expoente em ASCII;
só a questão 4 veio em LaTeX.

Causa: o sistema já renderiza LaTeX (`src/lib/math/latexRender.ts`, KaTeX), mas
só trechos delimitados por `$...$`. A instrução que manda a IA delimitar as
fórmulas (`buildMathNotationInstruction`) existia só nos prompts antigos
(`promptBuilder.ts`). O prompt do pipeline unificado (`buildUnifiedPrompt`, em
`unifiedRunner.ts`), que gera as provas hoje, não tinha nenhuma menção a LaTeX,
e `mathTextIntegrity.ts` só corrige LaTeX já delimitado: não converte ASCII.

Correção: a instrução foi para `src/lib/math/notationInstruction.ts`
(texto idêntico) e passou a ser usada pelos dois prompts. `buildUnifiedPrompt`
agora é exportada para ter teste.

Fica de fora: provas já geradas não mudam (a #393 continua com ASCII nas
questões 2, 9 e 10 até serem editadas ou regeneradas), e não há conversão
automática de ASCII para LaTeX: a correção depende de o modelo obedecer à
instrução. Se ainda escapar ASCII, o próximo passo é um normalizador
determinístico, com cuidado para não alterar texto que não é fórmula.

## 2.13 Importação em lote do 4º bimestre/2026 e correção do validador de código BNCC

Importação (03/10/2026, feita por script no servidor, porque a rota
`/api/curriculum/plans/import` exige sessão de gestor; o script reproduz a rota e
não está no repositório). Todos os planejamentos de 2026, 4º bimestre, de todas
as séries com planilha configurada, **exceto o 3º ano do Ensino Médio** (decisão
do coordenador). Resultado: **87 rascunhos** (10 de Matemática, planejamentos #13
a #22, e 77 das demais disciplinas) e 2 aprovados que já existiam (#4, Ciências
do 6º ano, e #9, Matemática do 8º ano). Rascunho não gera prova: só versão
aprovada é usada (seção 2.11); a aprovação continua sendo passo humano. Nos anos
iniciais a Língua Portuguesa usa o nome "Língua Portuguesa" (não "Português"),
como já era nos planejamentos existentes, para não duplicar o recorte.

Não importados (8), com causa:
- **Código BNCC rejeitado indevidamente (4):** Língua Portuguesa e Literatura do 1º e do
  2º ano do EM. Os códigos `EM13LP01` a `EM13LP54` têm "LP" + 2 dígitos, mas o
  validador (`BNCC_CODE_PATTERN` e uma cópia na rota de importação) só aceitava
  3 letras + 3 dígitos, enquanto o leitor da planilha (`habilidadesParser.ts`) já
  os aceitava. Corrigido neste PR, com a cópia da rota removida: depois do
  deploy, reimportar esses 4 recortes. Antes disso o editor do planejamento
  também recusaria salvar qualquer unidade com esses códigos.
- **Código duplicado na mesma unidade (2):** Língua Portuguesa do 3º ano
  (`EF15LP11`) e do 4º ano (`EF35LP08`), nos anos iniciais. A regra existe de
  propósito; é correção na planilha.
- **Aba ambígua (2):** Inglês do 1º e do 2º ano do EM. O resolvedor de abas
  encontra duas abas ("1° Ing" ou "Inglês" e também "Língua Portuguesa") e
  recusa. A saída prevista é uma linha em `curriculum_tab_overrides` por série;
  ainda não criada. Efeito colateral: a geração por planilha dessas séries
  também falha com o mesmo erro.

Ainda sem revisão: o 3º ano do EM está fora da importação; vários planejamentos
têm conteúdo curto na planilha (2º, 5º ano e Ensino Médio), o que dá pouco
material para a IA. O #9 foi o único enriquecido à mão.
## 2.14 Correção (05/10/2026): importação do planejamento perdia o nome da "Unidade" (Inglês)

Auditoria da importação em lote do 4º bimestre/2026 (80 abas, 340 unidades):
conteúdo e objetivos importados batem exatamente com a planilha; planejamento
curto é planilha curta. Perda real encontrada: abas como a de Inglês trazem a
**Unidade** ("7. Necessity is the mother of invention") separada do **capítulo**
("1. A great inventor"), mas o leitor tratava "Unidade" como divisão do período e a
descartava quando havia coluna de bimestre. Resultado: capítulos "1" e "2" de
unidades diferentes ficavam sem rótulo (8 planejamentos de Inglês).

Correção: `CurricularUnit` ganha `unidade` (só preenchida quando a aba tem coluna de
bimestre ou trimestre; sem elas, "Unidade" continua sendo o próprio período) e a
importação grava o título como `<unidade> — <capítulo>`
(`composePlanUnitTitle`, também na prévia da tela). O título do capítulo usado na
geração por planilha não muda, porque o conteúdo enriquecido é cruzado por ele.

Quando a planilha numera a unidade só com o dígito ("4"), o título sai "Unidade 4 — 1. Capítulo".

Fica de fora: planejamentos já importados não mudam sozinhos. Rascunho existente
bloqueia nova importação; os 8 de Inglês precisam ter os títulos atualizados em
separado. Colunas sem campo no modelo (Aulas bimestrais, datas, Status, Professor,
Livro) continuam não importadas.

## 2.15 Velocidade e reparo de qualidade da geração (05/10/2026)

Ao gerar uma prova, as questões passam a ser produzidas simultaneamente e a
auditoria Jev final também avalia todos os itens em paralelo. A auditoria foi
centralizada depois da montagem da questão para evitar o julgamento duplicado
no gerador e no relatório final. Erros estruturais de resposta continuam com
uma tentativa de reparo do JSON; erros locais não repetem automaticamente a
mesma geração três vezes.

Quando o Jev bloqueia `alinhamento_bncc`, o diagnóstico agora roteia para um
reparo dirigido da questão: o prompt inclui o código, a descrição oficial e o
contexto da habilidade via `@bncc/dados`, além do tema e conteúdo da unidade
escolhida no planejamento aprovado da turma na aba Planejamentos. A fonte
ativa da geração é esse planejamento persistido; a geração não consulta a
planilha. O dataset BNCC complementa o código com descrição e contexto da
habilidade. Depois do reparo, o Jev avalia novamente o item.

O fluxo permite até três ciclos de reparo dirigidos, sempre em paralelo, e não
salva provas com itens reprovados. Se o job precisar ser retomado, os itens
aprovados são preservados e somente os rejeitados pelo Jev são gerados
novamente. A fila mostra separadamente espera e tempo de geração. Ações na fila
permitem repetir uma prova concluída usando a mesma configuração em um clique.

O lote #290 levou cerca de seis minutos no total (aproximadamente 3min15s na
fila e 2min15s de geração). A geração inicial já roda em paralelo. Jobs novos
resolvem e validam o planejamento aprovado por ano letivo, segmento, série,
disciplina e bimestre; sem ele, não entram na fila nem usam a planilha como
fallback. O worker agora processa dois jobs em paralelo por padrão; a variável
`GENERATION_WORKER_CONCURRENCY` permite configurar de 1 a 4 workers. Reparos de
questões reprovadas também rodam em paralelo. Não há migration.

Dependência adicionada: `@bncc/dados@0.6.0` (código MIT; dataset CC BY 4.0,
embutido sem consulta de rede). A fonte e a versão do registro oficial entram
no prompt e nos avisos do reparo. Não há migration. Typecheck executado; testes
automatizados não foram executados nesta alteração.

### Atualização de concorrência e auditoria (06/10/2026)

A geração percorre uma questão por vez. Para cada item, completa o enunciado,
validação local do Jev, respostas, recurso visual e auditoria final individual
antes de iniciar o próximo. O Jev recebe uma questão completa por chamada, e o
parecer aprovado é salvo como checkpoint para retomadas. Quando o planejador
identifica que o enunciado depende de um visual ausente, a questão é recriada
uma vez para ser autossuficiente. Uma reprovação na auditoria final recebe um
reparo direcionado e uma nova validação; se continuar bloqueada, fica marcada
com erro e conserva conteúdo e diagnóstico. Itens concluídos não voltam a
aguardar validação. A recriação do enunciado inclui a versão completa reprovada,
as notas BNCC/turma e instruções alternativas específicas para corrigir cada
dimensão abaixo de 70%. Não há migration.

## 2.16 Resposta completa nas alternativas e parecer do Jev por letra (05/10/2026)

No pipeline unificado, `claim` permanece como a resposta redigida da questão,
enquanto `derivedAnswer` guarda o resultado canônico recalculado. Para
objetivas calculáveis, o prompt exige que gabarito e distratores cubram todos
os componentes do enunciado, na mesma ordem, com unidades e notação
equivalentes. Isso evita montar a alternativa correta apenas com o número do
recálculo quando a pergunta também pede comparação ou interpretação.

O Jev agora responde, para cada alternativa, se ela é completa e se destoa
visualmente do conjunto. A resposta independente do gabarito continua sendo
uma decisão separada. Diagnóstico de incompletude ou formato registra a letra
e direciona um prompt que altera somente essa opção; as demais alternativas,
enunciado, apoio e gabarito são protegidos. O Jev avalia de novo após o reparo.
Se a opção continuar reprovada, o sistema mantém a pendência para revisão em
vez de trocar a questão por uma geração completa adicional.

A versão do contrato Jev foi incrementada para invalidar cache dos pareceres
anteriores. Sem migration. Typecheck executado; testes automatizados e
calibração com chamadas reais do Jev ainda precisam ocorrer antes do merge e
deploy. O código local não foi publicado.

## 2.17 Respostas finais em objetivas de cálculo (05/10/2026)

O prompt do gerador agora orienta que questões objetivas matemáticas peçam
somente o resultado ou os produtos finais: não pedir ao aluno que mostre
fórmula usada, contas, etapas ou justificativa. Fórmulas que sejam a própria
resposta algébrica e interpretações conceituais solicitadas continuam válidas.

O Jev passou a classificar o comando do enunciado e cada alternativa
matemática. Quando encontrar desenvolvimento exposto, emite diagnóstico
tipado com o campo/ letra afetado. Um único reparo dirigido recebe todos os
alvos do parecer, altera somente o enunciado e/ou as alternativas marcadas e
preserva os demais campos. A questão passa por nova decisão exclusiva do Jev;
se continuar bloqueada, fica pendente para revisão sem regeneração integral
automática. A versão do contrato foi incrementada para invalidar cache antigo.

Sem migration. Typecheck executado com sucesso; testes automatizados e
calibração com chamadas reais do Jev não foram executados.

## 2.11 Correção (05/10/2026): aprovação não gerava documentos (substituição automática sempre vazia)

Sintoma: prova #405 (Matemática, 4º ano) revisada, mas "Aprovar" não gerava
Prova/Gabarito/Mapa: `Não foi possível criar uma substituta aprovada para a
questão 3`. A auditoria da aprovação recusa um item e
`replaceRejectedQuestionsAutomatically` (`status/route.ts`) precisa substituí-lo.

Causa: essa função gerava a substituta com `buildSingleQuestionPrompt` + schema
de 1 questão, num contexto `exams/automatic-quality-replacement-*` que cai no
teto padrão de 4.000 tokens de `completionOptionsFor` (a seção 2.8 já apontava
que esse teto não foi tocado). Com o modelo atual o raciocínio consome o teto e
a resposta volta `empty_response`. `ai_operations`: **0 sucessos e 83 falhas
`empty_response`** (+15 `validation_rejected`) desde 30/09/2026: qualquer prova
com um item recusado na auditoria ficava impossível de aprovar. Não tem relação
com o PR #43 (a questão 3 da #405 é objetiva).

Correção (PR #45): a substituição passa a usar `generateQuestionWithUnifiedFlow`,
o mesmo caminho da troca manual e da geração principal, com até 3 candidatas,
cada uma auditada por `runQuestionQualityTest`. Erro de contrato/validação numa
candidata tenta a próxima; só `AiBudgetExceededError` interrompe a aprovação.

Como confirmar: aprovar a #405 (ou outra prova com item recusado) e ver os 3
documentos gerados; em `ai_operations`, as chamadas
`generation/unified-*` com `exams/automatic...` não devem mais aparecer como
`empty_response`.

Também entrou em produção (PR #43, 05/10/2026): descritiva sem `expectedAnswer`
é rejeitada na geração e bloqueia concluir revisão/aprovar/sugerir nota por IA
(`src/lib/exams/referenceAnswer.ts`); verbos de comando do enunciado em negrito
no Google Docs da Prova do Fundamental 1 e 2 (`src/lib/docs/commandVerbs.ts`).
Detalhes em `docs/RESPOSTA_ESPERADA_E_VERBOS_DE_COMANDO.md`.

Ainda aberto: a prova #405 foi recusada na questão 3 pela auditoria Jev
(`calculo_ou_dados` e `correcao_objetiva`, ambos como alerta); o cálculo da
questão está correto (divisão proporcional da taxa), então vale revisar se o
juiz está sendo rígido demais com divisão proporcional de valores monetários.

## 2.10 Em andamento (05/10/2026): Jev final, reparo dirigido e contexto BNCC oficial

Implementação local na branch `codex/jev-generation-completion` (não implantada):

- Removida a auditoria Jev completa duplicada antes da preparação visual. A
  auditoria ocorre depois da geração/visuais e inclui as questões do banco.
- Reparo que devolve conteúdo idêntico é detectado. O diagnóstico tipado do Jev
  é enviado à substituição; cada questão recebe no máximo um fallback de
  regeneração nessa fase e o resultado passa por nova auditoria.
- Se restarem reprovações, o core lança erro com questões e diagnósticos; não
  persiste uma prova como concluída/disponível para revisão do professor.
- Geração e auditoria continuam paralelas por questão. Cada chamada recebe
  contexto da turma; a descrição, o componente, o ano, a unidade e o objeto da
  BNCC vêm de `@bncc/dados`. Código de habilidade sem registro oficial é
  rejeitado no pipeline unificado e na seleção explícita de atividades.
- Removida da geração a consulta remota de descrição BNCC quando a planilha não
  a trazia; os metadados oficiais locais já fornecem essa informação e evitam
  latência/falha de rede por código.
- O contrato de geração não exige cinco alternativas nem respostas descritivas
  artificiosamente longas.

Verificação executada: `npm run typecheck` após as alterações de geração e
reparo. Testes e deploy não foram executados.

## 3. Estado verificado em 30/09/2026 (fim do dia)

- `main` = `45c0b12` (PR #14), sincronizado com produção. O PR #13 atualizou
  este documento para os Blocos 7 e 8; o PR #14 tornou explícito o rótulo
  "Domínio no bimestre" sem alterar a regra pedagógica.
- Produção: `prova-tri-web` saudável; `TYPESAFE_API_KEY` carregada; migrations
  **até 0046** aplicadas (0046 aplicada à mão via `psql` antes do deploy do
  Bloco 8); 50 habilidades salvas em `curriculum_plan_skills`, todas com
  descrição (backfill do texto oficial BNCC aplicado).
- Checkout local oficial: `prova-tri-harmonia`, com remoto
  `Colegio-Harmonia/prova-tri-harmonia`. O checkout antigo e a antiga cópia
  `.prod-reporting-candidate` não são usados para desenvolvimento ou deploy.
- Infraestrutura central do Jev: cliente tipado comum para Noul, Choice e
  Score; timeout, parsing estrito, fallback explícito, cache em memória e
  persistente, telemetria e auditoria sem armazenar o estado textual. A
  conferência BNCC do planejamento já usa essa infraestrutura. Migration
  `0047_jev_decision_infrastructure.sql`.
- Etapa 3 do Jev: antes do blueprint de uma prova, o Jev escolhe ênfase
  cognitiva, contextualização, perfil de dificuldade e intensidade de apoio
  visual a partir do recorte curricular e da matriz definida pelo professor.
  Quantidades, capítulos, tipos de questão, exigências visuais, permissões e
  validações continuam determinísticos. Falha ou baixa segurança não interrompe
  a fila: aplica estratégia equilibrada ou sinaliza conferência na revisão.
- Suíte: 81 arquivos / 391 testes, incluindo 3 de integração com Postgres
  real em memória (PGlite).
- Dívida aberta relevante: **TD-018** (bundle de `/desempenho` 133,6 KiB,
  meta 125; `/desempenho/relatorio` 124,9, meta 120; `/gerar/[id]/revisar`
  139,1, meta 130), ver `docs/tech-debt.md`. As duas últimas estão a menos
  de 1 KiB do limite: qualquer acréscimo nelas exige code-splitting antes.

## 4. Relato dos branches de 30/09/2026 (todos mergeados em `main` e apagados)

### PR #1 — `feature/consolidacao-producao-2026-09-30`
Versionou os 186 arquivos que rodavam em produção sem commit (migrations
0033–0045, pipeline de geração, fila de scans/OCR, auth, relatórios e
planejamento). Para o CI passar: 2 contratos de regressão desatualizados
foram apontados para as telas atuais (TD-015 resolvida), cores fixas
viraram tokens em 5 telas e o orçamento de bundle de 3 rotas foi registrado
como TD-018.

### PR #2 — `feature/jev-verificacao-habilidades-planejamento`
Na prévia de `/planejamento` ("Conferir planilha"), cada habilidade com
descrição digitada na planilha é comparada ao texto oficial do código pelo
**Jev** (TypeSafe, pergunta Noul): ≥ 0,8 "Confere com a BNCC"; ≤ 0,2 "Não
confere com o código" (mostra o texto oficial); entre elas "Conferir". Não
bloqueia a importação e falha aberta (sem chave ou com erro vira "não
verificado"). Código: `src/lib/curriculum/skillDescriptionCheck.ts`; rota
`POST /api/curriculum/plans/preview`, separada de `/api/curriculum/preview`
para não pesar em `/gerar` e `/atividades`. Texto oficial vem de
`api.bncc.dev` (`src/lib/curriculum/bnccDescriptions.ts`). Teste de
calibração: 74/74 casos sintéticos certos.

### PR #3 — `feature/bloco-4-dominio-individual`
`GET /api/curriculum/student-mastery`. Aproveitamento por habilidade =
pontos obtidos ÷ possíveis, com peso da questão e nota parcial das
discursivas; `itemCount` (questões distintas) e `assessmentCount` (provas
distintas). Níveis: `sem_evidencia`, `evidencia_insuficiente`,
`em_desenvolvimento`, `proximo_do_dominio`, `dominio`. Regras em
`MASTERY_RULES` (`src/lib/curriculum/studentMastery.ts`): menos de 3 itens =
evidência insuficiente; domínio exige ≥ 80%, ≥ 4 itens e ≥ 2 avaliações,
senão `proximo_do_dominio` com `limitedBySample: true`. Consolidação por
disciplina/bimestre e por disciplina no ano.

### PR #4 — `feature/bloco-5-graficos-relatorio`
Gráficos no relatório individual (`/desempenho/relatorio`), em SVG próprio
sem biblioteca, carregados sob demanda: teia por disciplina com meta de
100%, teia por habilidade, marcadores por formato (círculo cheio = dominada,
triângulo = em desenvolvimento, círculo vazado = não avaliada, tracejado =
preliminar), tabela de evidências ao lado, filtro ano/bimestre, mapa de
calor para teias com mais de 12 eixos ou visão anual, interpretação textual
e impressão com todas as disciplinas. Arquivos:
`src/lib/curriculum/masteryCharts.ts` e `MasterySection`, `MasteryCharts`,
`MasteryRadar` em `src/app/(app)/desempenho/relatorio/`. Corrigiu a
impressão do relatório individual, que saía em branco (classe
`.print-report` em `globals.css`).

### PR #5 — `feature/bloco-6-evolucao`
`GET /api/curriculum/trajectory` (aluno: `studentId`/`student`; turma:
`classroomCourseId`). Motor puro em `src/lib/curriculum/trajectory.ts`
(`TRAJECTORY_RULES`): comparação entre bimestres; habilidades que
avançaram/estáveis/regrediram (≥ 10 p.p. e ≥ 2 itens por lado, por aluno na
turma), senão "sem base"; decomposição "variação total = mesmas habilidades
+ efeito da troca de conteúdo"; cobertura acumulada do planejamento;
intervenções com resultado antes/depois da data de registro (descritivo,
não causal). Carregamento de evidências compartilhado em
`src/lib/curriculum/masteryData.ts` (a rota do Bloco 4 também usa). UI:
seção "Evolução ao longo do ano" no relatório do aluno e página
`/desempenho/trajetoria`, com botão "Trajetória da turma" em `/turmas/[id]`.

### PR #7 — `feature/relatorio-individual-abas`
Relatório individual (`/desempenho/relatorio`) dividido em abas: **Resumo**
(indicadores, pontos fortes/para acompanhar, próximos passos, limitações),
**Habilidades** (gráficos do Bloco 5, domínio e destaques BNCC), **Evolução**
(trajetória do Bloco 6) e **Avaliações** (contexto, evidência, tabela por
avaliação). Aba ativa na URL (`?aba=`), navegação por setas/Home/End, barra
fixa no topo ao rolar. Na impressão/PDF saem todas as abas, cada uma com seu
título. Componente: `src/app/(app)/desempenho/relatorio/ReportTabs.tsx`.
Bundle da página: 124,9/125 KiB (sem folga — próximo acréscimo precisa de
code-splitting, ver TD-018).

### PR #8 — `fix/reforco-variacao-bloom`
O CI do `main` falhou após o PR #7 por um teste instável (~17%) do reforço
ENEM, sem relação com as abas. Defeito real em `distributeAcrossSkills`
(`src/lib/reinforcement/selectQuestions.ts`): a variação de Bloom só
procurava alternativa na fila de um ano por vez e repetia o nível quando
aquele ano não tinha outro. Agora a ordem sorteada por ano é mantida e uma
passada garante nível diferente enquanto houver no banco. 0 falhas em 100
execuções.

### PR #9 — `fix/versionar-rota-cobertura`
A regra `coverage/` do `.gitignore` ignorava `src/app/api/curriculum/coverage/`:
a rota do painel de cobertura existia só no servidor. Regra passou a
`/coverage/` e a rota entrou no repositório.

### PR #10 — `feature/bloco-7-planejamento-interno` (Bloco 7)
Planejamento pedagógico interno (Prova TRI como fonte oficial).
- `/planejamento`: lista com filtros (professor vê só os atribuídos),
  "Novo planejamento" (do zero), "Copiar ano anterior" (versões aprovadas →
  rascunhos do ano seguinte, com responsáveis, sem sobrescrever), "Encerrar
  bimestre" e aba "Importar planilha" (a importação agora recusa criar versão
  se já houver rascunho/revisão aberto).
- `/planejamento/[id]`: editor de unidades, conteúdos, objetivos e
  habilidades (código, descrição — em branco usa o texto oficial — e meta),
  responsáveis, histórico, exportação CSV (`;` + BOM) e PDF
  (`/planejamento/[id]/imprimir`).
- Fluxo: rascunho → em revisão (professor/gestão) → aprovado ou devolvido com
  justificativa (gestão) → encerrado (gestão). Aprovado/encerrado não se edita:
  alteração = nova versão com o conteúdo oficial, que passa por revisão. Após
  encerrar o bimestre, só a gestão abre nova versão, com justificativa.
- Versão oficial = aprovada/encerrada mais recente; cobertura e relatórios
  usam a oficial, ou a mais recente quando ainda não há aprovada (2026).
- Código: `planningPolicy.ts` (regras puras), `planningService.ts` (todas as
  escritas), `planningRoute.ts`, rotas em `src/app/api/curriculum/plans/**`
  e `plan-versions/**`. Teste de integração com Postgres real em memória
  (`planningService.integration.test.ts`, PGlite como devDependency).
- Entrega operacional (criar e aprovar 2027) fica com a coordenação — ver
  Pendências.

### PR #12 — `feature/bloco-8-operacao-institucional` (Bloco 8)
Reaberto do #11, que o GitHub fechou ao apagar o branch base (Bloco 7).
Liga planejamento, avaliação e intervenção. Migration
`drizzle/0046_planning_operations.sql` (intervenções ganham
`skill_codes`/`bimester`; nova tabela `pedagogical_decision_log`) **já
aplicada em produção** em 30/09, antes do deploy. Em outro ambiente, aplicar
antes de subir o código: sem ela, intervenções e trajetória quebram.
1. Aviso na revisão da prova (`/gerar/[id]/revisar`) quando ela não cobre
   habilidades planejadas do bimestre (server component, sem JS extra).
   API: `GET /api/exams/[id]/plan-coverage`.
2. Habilidades ainda não avaliadas no bimestre: seção "Operação do bimestre"
   em `/planejamento/[id]` (cobertura + aproveitamento da turma por habilidade).
3. Sugestões: "avaliar" (planejadas sem evidência) e "retomar" (turma < 60%
   com ≥ 2 itens por aluno, sem intervenção aberta), com atalho para
   registrar intervenção já preenchida. Pré-preencher `/gerar`/`/atividades`
   com as habilidades ainda não existe (as telas escolhem por capítulo).
4. Intervenções ligadas a habilidades (`skillCodes`); na trajetória (Bloco
   6) o antes/depois passa a olhar só essas habilidades.
5. Indicadores: aba "Indicadores" em `/planejamento` (professor: seus
   planejamentos; gestão: escola, por segmento e disciplina) — aprovação,
   cobertura do planejado, intervenções abertas/atrasadas.
   API: `GET /api/curriculum/indicators`.
6. Histórico de decisões (`pedagogical_decision_log`): criação, edição (com
   habilidades +/−), transições, responsáveis, cópia de ano, intervenções.
- Código: `operations.ts` (puro), `operationsData.ts`, `decisionLog.ts`.
  Testes de integração com PGlite usando `src/test/pgliteDb.ts`, que aplica
  as migrations e completa as colunas que `schema.ts` declara e a cadeia de
  migrations não cria.

### Etapa 3 — Jev na estratégia de geração de provas
`src/lib/ai/examGenerationDecision.ts` usa Choice para decidir ênfase
cognitiva, contextualização, dificuldade e apoio visual, e Noul para medir se
o recorte sustenta a decisão. A orientação entra no blueprint sem alterar a
matriz do professor. A decisão usa `evaluateWithJev`, cache de 7 dias,
telemetria, auditoria e fallback equilibrado.

### Etapa 4 — Jev nas atividades formativas e de recuperação
`src/lib/ai/activityGenerationDecision.ts` usa Choice para decidir abordagem,
progressão, apoio e evidência de aprendizagem, e Noul para medir se o recorte
sustenta a decisão. Atividades abertas pelo relatório individual carregam a
intenção `recuperacao`; criações livres usam `formativa`. O Jev recebe somente
o recorte pedagógico, nunca nome ou resposta do aluno. Habilidades, quantidade
e matriz BNCC continuam determinísticas. A decisão entra no blueprint, fica
registrada nos metadados da atividade e usa cache, telemetria, auditoria e
fallback de retomada guiada.

### Etapa 5 — Jev na seleção do Reforço ENEM
`src/lib/ai/reinforcementSelectionDecision.ts` usa Choice para decidir a
alocação entre habilidades, o perfil de Bloom e a mistura de anos, e Noul para
medir se a oferta do banco sustenta a estratégia. O relatório continua
pré-selecionando habilidades localmente; nome, ID, respostas, tentativas e taxas
de erro não são enviados ao Jev. A decisão usa somente série, disciplina,
habilidades escolhidas e metadados anônimos dos itens oficiais elegíveis. A
execução permanece determinística, nunca inventa item e respeita ano, quantidade
e competências da disciplina. A estratégia fica nos metadados, com cache,
auditoria, telemetria e fallback equilibrado.

### Etapa 6 — Jev na organização semântica dos resultados
`src/lib/ai/resultOrganizationDecision.ts` usa Choice para escolher a lente
principal, a política de prioridade e o próximo passo pedagógico, e Noul para
medir se os sinais sustentam a organização. A integração é sob demanda nas
visões Turma, Coordenação, Escola e no relatório individual. O Jev recebe
somente faixas categóricas anônimas, códigos e descrições BNCC e sinais
agregados; nomes, IDs, respostas, notas e percentuais individuais exatos não
são enviados. O sistema mantém todos os cálculos e permissões, produz os textos
em português por regras fixas e usa cache, auditoria, telemetria e fallback
centrado em cobertura.
Em 01/10, a orientação passou a separar explicitamente amostra pequena,
participações incompletas e indisponibilidade do Jev, mostrando os denominadores
reais do recorte. O fallback agora usa lacunas BNCC ou exigência cognitiva
quando a evidência é suficiente, em vez de sempre recomendar ampliar amostra.
Pendências de até 5% são informadas sem bloquear a leitura geral; acima desse
limiar, a cobertura volta a ser a prioridade antes de comparar resultados.

### Etapa 7 — observabilidade e calibração do Jev
O painel administrativo `/ia` agrega as decisões por operação e período:
volume, chamadas ao provedor, cache, contingência e decisões que pedem revisão.
A API não retorna estado, hash, contexto nem respostas estruturadas; expõe
somente contagens agregadas e mantém o acesso restrito à gestão. A tabela pode
ser filtrada e ordenada. A leitura é limitada às 500 decisões mais recentes e
avisa quando o período foi truncado.

### Decisão 30/09/2026 — regra de domínio individual
Mantida a regra rigorosa (≥ 80% em ≥ 4 questões de ≥ 2 avaliações), com o
nome explícito **"Domínio no bimestre"** (e **"Domínio no ano"** na visão
anual dos gráficos, onde os bimestres se somam). Lembrete fixo da regra
(`src/components/pedagogy/MasteryRuleReminder.tsx`, texto gerado de
`MASTERY_RULES`) no topo da aba Habilidades do relatório individual, para
todos os perfis e também na impressão. Não mudar a regra sem nova decisão
pedagógica.

### Validação com dados reais (só leitura, agregados, 30/09/2026)
- 1.786 correções revisadas, 322 alunos, 83 turmas, 14.563 respostas com
  BNCC, 0 linhas inválidas.
- **Nenhum aluno ou turma tem correção em mais de um bimestre ainda**: a
  comparação do Bloco 6 só aparece com dados reais a partir do próximo
  bimestre corrigido; até lá a tela explica isso.

## 5. Pendências (em ordem)

1. Painel `/desempenho` (visão BNCC) usa **outra regra** também chamada
   "Domínio": ≥ 80% com ≥ 3 respostas somando todos os alunos
   (`bnccDevelopmentStatus` em `api/analytics/performance/route.ts`). É leitura
   coletiva, diferente do domínio individual. Decidir se renomeia (ex.:
   "Domínio da turma") para não confundir com "Domínio no bimestre" — a rota
   está no limite do orçamento de bundle (TD-018).
2. **Entrega do Bloco 7 (ação da coordenação na tela):** criar e aprovar o
   planejamento de 2027 em `/planejamento`. Os planejamentos de 2026 foram
   importados e nunca aprovados, então "Copiar ano anterior" vai pular todos;
   para 2027, criar do zero ou importar a planilha de 2027, revisar e aprovar.
3. Auditoria de relatórios (`docs/AUDITORIA_RELATORIOS_2026-09-29.md`):
   - Etapa 1: conferir os aceites com dados reais (2/2 = 100%, homônimos
     separados, PDF reproduz o recorte, motivo correto para ausência de ENEM).
   - Etapa 2: filtros para professor, chave segmento+série, manter filtros
     com recorte vazio, contagens honestas (alunos/questões/respostas).
   - Etapas 3 e 4 (coordenação/escola, ENEM ampliado): não iniciadas.
4. TD-018: code-splitting para voltar as 3 rotas às metas de bundle.
5. Conferir no navegador, logado: relatório individual (abas, gráficos,
   evolução, PDF), trajetória de uma turma, `/planejamento` (lista, editor,
   fluxo de revisão, exportação, operação do bimestre, indicadores) e o aviso
   de cobertura na revisão da prova. A validação de 30/09 foi por testes
   (inclusive integração com PGlite), prévias renderizadas e dados
   agregados, não pela tela logada.
6. Sugestões de avaliação/retomada do Bloco 8 levam a `/gerar` e
   `/atividades`, que ainda escolhem conteúdo por capítulo da planilha: falta
   aceitar habilidades BNCC pré-preenchidas.

## 6. Já entregue antes de 30/09 (frente de relatórios, Codex/GPT 29–30/09)

- Intervenções pedagógicas (ação, responsável, prazo, status) por
  série/disciplina: `drizzle/0044_*`, `src/app/api/analytics/interventions/`,
  bloco em `src/app/(app)/desempenho/DesempenhoPanel.tsx`.
- Planejamento curricular versionado (rascunho → em_revisao → aprovado →
  encerrado): `drizzle/0045_*`, `src/lib/curriculum/planningPolicy.ts`.
- Página `/planejamento` (só coordenação/direção): importação da planilha e
  painel de cobertura BNCC (`src/app/(app)/planejamento/`,
  `src/app/api/curriculum/{plans/import,coverage}`).
- P0 da auditoria tratados no código: perfil identificado por
  `classroomStudentId` (fallback: nome), link do relatório individual levando
  o recorte do painel, validação de correção incompleta
  (`src/lib/corrections/{examCompletion,gradeValidation}.ts`).

## 7. Branches do repositório antigo com trabalho não mergeado

Consultar antes de reimplementar qualquer coisa. Pode ser que o código já
exista no oficial, que foi copiado da árvore do servidor.

| Branch (repo `prova-tri`) | Assunto |
| --- | --- |
| `codex/ai-governance` | governança de IA |
| `codex/enem-text-integrity` | integridade de texto ENEM |
| `codex/security-first5` | correções de segurança |
| `codex/fase-8-transparencia` | transparência de IA |
| `codex/batch-all-scan-transcriptions` | transcrição de scans em lote |
| `claude/prova-tri-enem-filters-1b1c86`, `claude/peaceful-austin-3a95f4` | filtros/rótulos ENEM no reforço |
| `hotfix/question-image-proxy` | proxy de imagem de questão |
| `arquivo/wip-mac-2026-09-30` | snapshot do WIP do Mac (21/09 + auditoria) |

## 8. Como atualizar este documento

Ao terminar uma sessão: registre o que foi feito em "Relato dos branches",
atualize "Estado verificado" e "Pendências", ajuste a data no topo e faça
commit no mesmo PR do código.


## 09/11/2026 — Seleção ENEM pelo planejamento no fluxo de prova completa

- A composição por capítulo agora inclui os itens ENEM no total: 12 = 4 ENEM + 8 acervo/IA. O worker posiciona os originais em vagas compatíveis, preservando capítulo, alvo e quantidade.
- A seleção automática chama `/api/enem-bank/recommend`: usa a versão aprovada visualizada, conteúdos, alvos ENEM/BNCC, idioma e contexto da turma. Classificação do item e aderência ao planejamento são decisões separadas.
- `plannedEnemSkill` percorre o fluxo `whole-exam-v1`; `planningAlignment` registra o parecer independente e é exibido na revisão. Um alvo não preenche `saeb` como classificação comprovada. Pareceres continuam diagnósticos para a revisão docente.
- Buscas automáticas excluem itens ENEM já usados em provas aprovadas/aplicadas no mesmo ano e recorte de turma/planejamento. Reutilização explicitamente selecionada recebe aviso.
- Quando falta BNCC, o acervo é consultado por disciplina/conteúdo antes da IA, preservando as classificações e mídias originais. Busca sem BNCC é limitada a 48 detalhes e 24 conferências por posição; o log e o motivo de complemento registram o limite.
- Seleção ENEM confere até 12 candidatos por posição na recomendação; na conferência dos IDs explicitamente selecionados, até 30. Falta de cobertura não redistribui habilidades nem completa a cota ENEM com IA.
- A versão do planejamento acompanha fila, prova e substituições. A unidade original e seu alvo são preservados; alvo forçado fora da unidade gera erro explícito.
- Catálogo: H7 de Linguagens corrigida conforme matriz oficial; reparo idempotente em `scripts/repair-enem-h7.ts`. Editor valida C:H na área; exportações CSV/impressão incluem ENEM. Inglês e Espanhol são consultados por idioma, sem presumir que idioma vazio significa Inglês.
- Validação: testes de seleção e integração do núcleo, TypeScript, lint e build de produção; consulta real ao planejamento 105 v3 selecionou um item ENEM compatível. Uma asserção textual antiga de `unifiedPromptNotation.test.ts` falha igualmente nos arquivos anteriores a esta correção; não foi alterada.
