import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

type AppBuildManifest = { pages: Record<string, string[]> }

const ROUTE_BUDGETS_KIB: Record<string, number> = {
  '/(app)/dashboard/page': 300,
  // Dívida registrada em 30/09/2026 (docs/tech-debt.md): limites elevados ao
  // tamanho medido; meta é voltar a 125/120/130 com code-splitting. Não aumentar.
  // 03/10/2026: painel SOLO virou chunk sob demanda (/desempenho 134,0 -> 133,1 KiB, limite
  // baixado); o chunk novo entra no runtime do webpack (+16 bytes em toda rota), por isso
  // /desempenho/relatorio, que não tinha folga, sobe 0,1 KiB. Ver TD-018.
  // 03/10/2026 (2): matriz Bloom x DOK também virou chunk sob demanda, no mesmo chunk do SOLO.
  // 16/11/2026: Teia (ECharts) e painel de pré-requisitos viraram chunks sob demanda; o runtime
  // do webpack cresce alguns bytes em toda rota e /desempenho, já no limite exato no main,
  // passou por bytes. Mesmo caso do TD-018: +0,1 KiB em /desempenho. No relatório, +0,2 KiB
  // (medido na CI: 125,1 -> 125,3): runtime + registro da aba Teia e do seu import sob demanda.
  // 15/12/2026: as tabelas das visões Turma, Coordenação e Escola (TanStack) viraram chunk sob
  // demanda; /desempenho caiu de 133,3 para 115,9 KiB (abaixo da meta de 125). Limite baixado.
  '/(app)/desempenho/page': 116.5,
  // 14/12/2026: a tabela da aba Avaliações (TanStack) e a aba Histórico viraram chunks sob
  // demanda; o relatório caiu de 125,3 para 108,3 KiB. Limite baixado para não perder o ganho.
  '/(app)/desempenho/relatorio/page': 108.5,
  '/(app)/desempenho/simulado-enem/page': 240,
  '/(app)/desempenho/simulado-enem/sae/page': 240,
  '/(app)/gerar/page': 120,
  // 15/12/2026: a leitura dos diagnósticos de qualidade saiu do módulo com zod; a tela de
  // revisão não carrega mais a biblioteca de validação (146,2 -> 132,8 KiB). Meta: 130.
  '/(app)/gerar/[examId]/revisar/page': 133.5,
  '/(app)/status/page': 130,
  // 15/12/2026: Arquivadas (abas por tipo e arquivamento do ano letivo) entra no orçamento.
  '/(app)/arquivadas/page': 127.5,
}

const manifestPath = join(process.cwd(), '.next', 'app-build-manifest.json')
assert.ok(existsSync(manifestPath), 'Execute npm run build antes de testar o orçamento de performance.')

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as AppBuildManifest
// Mede todas as rotas antes de falhar: parar na primeira escondia as outras
// acima do limite (14/12/2026: quatro rotas já estavam acima no main).
const exceeded: string[] = []
for (const [route, budgetKib] of Object.entries(ROUTE_BUDGETS_KIB)) {
  const chunks = manifest.pages[route]
  assert.ok(chunks, `Rota crítica ausente do manifesto: ${route}`)

  const gzipBytes = chunks.reduce((total, chunk) => total + gzipSync(readFileSync(join(process.cwd(), '.next', chunk))).length, 0)
  const gzipKib = gzipBytes / 1024
  console.log(`${route}: ${gzipKib.toFixed(1)} KiB gzip (limite ${budgetKib} KiB)`)
  if (gzipKib > budgetKib) exceeded.push(`${route}: ${gzipKib.toFixed(1)} KiB > ${budgetKib} KiB`)
}
assert.deepEqual(exceeded, [], `Orçamento excedido:\n${exceeded.join('\n')}`)

console.log('Orçamento de bundle das rotas críticas: OK')
