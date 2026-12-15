/**
 * Recalcula resultados de provas/atividades já revisadas cujo método é TRI.
 * Use depois de aplicar as migrations 0016/0019 e importar os parâmetros
 * oficiais INEP. É seguro repetir: scoreExamCorrections é idempotente.
 *
 * Prova arquivada mantém a nota já gravada (histórico do aluno): por padrão só
 * recebe nota quem ainda não tinha. INCLUDE_ARCHIVED=true recalcula também as
 * arquivadas — só com decisão explícita da coordenação.
 *
 * Uso:
 *   npm run recalculate-tri-scores           # lista as candidatas
 *   APPLY=true npm run recalculate-tri-scores # regrava score_result
 *   APPLY=true INCLUDE_ARCHIVED=true npm run recalculate-tri-scores
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { eq } from 'drizzle-orm'

function loadDatabaseUrlFromLocalEnv() {
  if (process.env.DATABASE_URL) return
  const envPath = path.resolve(process.cwd(), '.env.local')
  if (!existsSync(envPath)) return
  const line = readFileSync(envPath, 'utf8').split(/\r?\n/).find((entry) => entry.trim().startsWith('DATABASE_URL='))
  if (line) process.env.DATABASE_URL = line.slice(line.indexOf('=') + 1).trim().replace(/^['"]|['"]$/g, '')
}

async function main() {
  loadDatabaseUrlFromLocalEnv()
  const APPLY = process.env.APPLY === 'true'
  const INCLUDE_ARCHIVED = process.env.INCLUDE_ARCHIVED === 'true'
  const { db } = await import('../src/db/client')
  const { generatedExams } = await import('../src/db/schema')
  const { scoreExamCorrections } = await import('../src/lib/scoring/scoreCorrections')

  const exams = await db.query.generatedExams.findMany({
    where: eq(generatedExams.scoringMethod, 'tri'),
    columns: { id: true, subject: true, examKind: true, questionCount: true, archivedAt: true },
  })
  const archived = exams.filter((exam) => exam.archivedAt).length
  if (archived) console.log(`${archived} arquivada(s): ${INCLUDE_ARCHIVED ? 'serão recalculadas (INCLUDE_ARCHIVED=true).' : 'notas já gravadas ficam como estão; só quem não tem nota é pontuado.'}`)

  console.log(`${exams.length} prova(s)/atividade(s) com TRI INEP candidata(s) à recorreção.`)
  for (const exam of exams) {
    if (!APPLY) {
      console.log(`  #${exam.id} — ${exam.subject} (${exam.examKind}, ${exam.questionCount} questões)${exam.archivedAt ? ' [arquivada]' : ''}`)
      continue
    }
    const result = await scoreExamCorrections(exam.id, { includeArchived: INCLUDE_ARCHIVED })
    console.log(`  #${exam.id} — ${result.scored} correção(ões) atualizada(s); ${result.calibratedItems ?? 0}/${result.objectiveTotal ?? 0} itens calibrados.`)
  }
  if (!APPLY) console.log('Nada foi alterado. Rode com APPLY=true para recalcular os score_result.')
}

main().catch((error) => {
  console.error('Falha ao recalcular TRI INEP:', error)
  process.exit(1)
})
