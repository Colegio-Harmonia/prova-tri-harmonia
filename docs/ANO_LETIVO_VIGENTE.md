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

1. Em Configurações, trocar o ano vigente para o próximo (ex.: 2027). A tela
   mostra o atalho para arquivar o ano encerrado; nada é arquivado sozinho.
2. Em Arquivadas › Arquivar um ano letivo, arquivar 2026 (ver
   `ARQUIVAMENTO_INDIVIDUAL_DE_PROVAS.md`). Os resultados dos alunos nunca são
   arquivados.
