# Redação manuscrita — proposta, scan, correção e devolutiva

Ferramenta em `/redacao` (branch `feat/redacao-matriz`, testada em novembro de
2026 num ambiente separado com cópia da produção e uma turma de teste do
Classroom). Público: 6º ao 9º ano (Matriz Harmonia, baseada nas habilidades
do Planejamento) e 1ª a 3ª série do EM (competências C1–C5 do INEP, 0 a 200).

## Fluxo

1. **Proposta** — a IA gera tema, gênero, textos motivadores e linhas
   (`essayPromptGenerator.ts`); a professora edita, escreve do zero ou anexa até
   4 textos (notícia recente, por exemplo). Um agente revisa antes de salvar
   (`essayPromptReview.ts`: regras primeiro, IA depois, com a data de hoje no
   prompt). O servidor só salva o draft idêntico ao revisado (`draftHash`).
2. **Folhas** — a turma vem do Classroom (ou, sem login Google, das provas do
   próprio professor). Um PDF por turma, em ordem alfabética: proposta,
   rascunho (sem QR) e folha de escrita sozinha num A4, com QR `PTR1R`
   assinado (`essaySheetPdf.ts`).
3. **Scan** — o PDF do scanner é dividido em páginas e lido pelo mesmo leitor
   do cartão-resposta (`services/omr/read_ptr1.py`). Cada página vai para o
   aluno pelo QR, nunca pela posição. A imagem fica em `ESSAY_SCAN_DIR`.
4. **Processar turma** — job `processar_redacao` no worker próprio
   (`scripts/essay-worker.ts`): transcrição por visão, alinhada à tinta da
   imagem para as marcas caírem na palavra certa (`essayTranscription.ts`), e
   análise com marcas e níveis sugeridos (`essayAnalysis.ts`). Um novo scan no
   meio do processamento descarta o resultado antigo.
5. **Correção** — a professora aceita/remove marcas, marca à mão, ajusta níveis
   e aprova. Nenhuma nota vale sem aprovação. Reabrir zera a nota e o
   "lançada no Classroom".
6. **Devolutiva** — ao aprovar, o job `preparar_devolutiva` gera o PDF (resumo
   + folha com as marcas) e deixa no Drive compartilhado, pasta
   **"Redação - devolutivas"**, com **acesso limitado**: o Drive da escola dá
   leitura ao domínio inteiro e, sem a trava, qualquer aluno abriria a
   devolutiva de outro. O código aplica a trava sozinho.
7. **Classroom** — a tela lança em lotes de 5: cria a atividade (uma vez),
   grava a nota de 0 a 100 e publica a devolutiva como **material no mural
   visível só para aquele aluno**.

## Decisões que não são óbvias

- **Devolutiva não vai na entrega da tarefa.** O Classroom não tem API de
  comentário particular, e `studentSubmissions:modifyAttachments` devolveu
  `500 INTERNAL` em toda tentativa (prova em papel, entrega nunca feita). Por
  isso, material individual (`courseWorkMaterials`, `INDIVIDUAL_STUDENTS`).
- **O worker não fala com o Classroom.** O token do Google da professora fica
  só na sessão, nunca no banco. A fila faz a parte pesada (PDF + Drive); o
  lançamento, rápido, sai da tela em lotes.
- **Escopos novos do Google**: `classroom.profile.emails` (o e-mail do aluno,
  para compartilhar o PDF) e `classroom.courseworkmaterials`. Depois do deploy,
  cada professor precisa sair e entrar com o Google uma vez.
- Com login Google, a lista de alunos vem só do Classroom; uma falha vira erro
  na tela, nunca uma lista antiga do banco.

## Para publicar

- Migrations `0064_essay_prompts.sql` a `0070_essay_feedback_prep.sql`
  (aditivas), na ordem.
- `.env.local`: `ESSAY_SCAN_DIR` (diretório persistente no host; o compose
  monta no mesmo caminho). `SHEET_QR_SIGNING_KEYS` já existe em produção.
- Serviço `essay-worker` do `docker-compose.yml` (`npm run worker:essays`).
- Avisar professores para sair e entrar com o Google.
