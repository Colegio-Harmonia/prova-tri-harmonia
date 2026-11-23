/**
 * Relatório da Matriz Harmonia de Redação a partir de um retrato do
 * planejamento (JSON no formato de src/lib/essays/__fixtures__/lpPlanning2026.json).
 *
 *   npx tsx scripts/report-essay-rubric.ts [caminho.json]
 *
 * Não acessa banco: o retrato é extraído antes, só com leitura.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { buildEssayRubric, type EssaySegment, type PlannedEssayUnit } from '../src/lib/essays/essayRubric'

type SnapshotUnit = PlannedEssayUnit & { segment: EssaySegment; gradeYear: number }

const file = process.argv[2] ?? path.join(__dirname, '../src/lib/essays/__fixtures__/lpPlanning2026.json')
const { units } = JSON.parse(readFileSync(file, 'utf8')) as { units: SnapshotUnit[] }
const list = (codes: string[]) => codes.length ? codes.join(', ') : '—'

const scopes = [...new Set(units.map((unit) => `${unit.segment}|${unit.gradeYear}`))].sort()
for (const key of scopes) {
  const [segment, gradeText] = key.split('|') as [EssaySegment, string]
  const gradeYear = Number(gradeText)
  const scoped = units.filter((unit) => unit.segment === segment && unit.gradeYear === gradeYear)
  const bimesters = [...new Set(scoped.map((unit) => unit.bimester))].sort()
  for (const bimester of bimesters) {
    const rubric = buildEssayRubric({ segment, gradeYear, bimester, units: scoped })
    const title = segment === 'ensino-medio' ? `${gradeYear}ª série EM` : `${gradeYear}º ano`
    console.log(`\n## ${title} · até o ${bimester}º bimestre\n`)
    if (rubric.kind === 'enem') {
      console.log(`Régua: competências C1–C5 do INEP. Habilidades ENEM planejadas (contexto, não pontuam): ${list(rubric.plannedEnemSkills)}`)
      continue
    }
    console.log('| Critério | Pontua? | Habilidades pontuadas | Observadas |')
    console.log('| --- | --- | --- | --- |')
    for (const criterion of rubric.criteria) {
      console.log(`| ${criterion.label} | ${criterion.scored ? 'sim' : 'formativo'} | ${list(criterion.scoredSkills.map((skill) => skill.code))} | ${list(criterion.observedSkills.map((skill) => skill.code))} |`)
    }
    console.log(`\nProcesso (reescrita): ${list(rubric.processSkills.map((skill) => skill.code))}`)
  }
}
