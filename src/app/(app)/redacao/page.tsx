import Link from 'next/link'
import { redirect } from 'next/navigation'
import { auth } from '@/auth/auth'
import { ESSAY_GENRES } from '@/lib/essays/essayPromptGenerator'
import EssayPromptStudio from './essay-prompt-studio'
import EssayStepper from './essay-stepper'
import { currentUserByEmail, listEssayPrompts } from '@/lib/essays/essayPromptStore'
import { buildEssayRubric, ENEM_ESSAY_LEVELS, type EssaySegment } from '@/lib/essays/essayRubric'
import type { ClassifiedEssaySkill } from '@/lib/essays/essaySkillClassifier'
import { loadPlannedEssayUnits } from '@/lib/essays/plannedEssayUnits'

export const dynamic = 'force-dynamic'

// Redação (protótipo): mostra a régua que o prova-tri usaria para corrigir uma
// redação, montada a partir do planejamento aprovado. Só leitura.
const GRADES: Array<{ value: string; label: string; segment: EssaySegment; gradeYear: number }> = [
  { value: 'ef6', label: '6º ano', segment: 'anos-finais', gradeYear: 6 },
  { value: 'ef7', label: '7º ano', segment: 'anos-finais', gradeYear: 7 },
  { value: 'ef8', label: '8º ano', segment: 'anos-finais', gradeYear: 8 },
  { value: 'ef9', label: '9º ano', segment: 'anos-finais', gradeYear: 9 },
  { value: 'em1', label: '1ª série EM', segment: 'ensino-medio', gradeYear: 1 },
  { value: 'em2', label: '2ª série EM', segment: 'ensino-medio', gradeYear: 2 },
  { value: 'em3', label: '3ª série EM', segment: 'ensino-medio', gradeYear: 3 },
]

const CLASS_HELP = {
  scored: 'Conta na nota',
  observed: 'Só marca formativa',
}

function SkillChips({ skills, tone }: { skills: ClassifiedEssaySkill[]; tone: 'scored' | 'observed' | 'neutral' }) {
  if (!skills.length) return <span className="text-sm text-content-secondary">—</span>
  const toneClass = tone === 'scored' ? 'border-harmonia-green/40 bg-harmonia-green/10' : tone === 'observed' ? 'border-dashed border-border' : 'border-border'
  return <ul className="flex flex-wrap gap-1.5">
    {skills.map((skill) => <li key={skill.code}>
      <span title={skill.text ?? skill.reason} className={`inline-flex rounded border px-2 py-0.5 font-mono text-xs ${toneClass}`}>{skill.code}</span>
    </li>)}
  </ul>
}

function EssayTabs({ active }: { active: 'gerar' | 'propostas' | 'matriz' }) {
  const tabClass = (on: boolean) => `min-h-10 border-b-2 px-4 py-2 text-sm font-medium ${on ? 'border-harmonia-green text-content-primary' : 'border-transparent text-content-secondary hover:text-content-primary'}`
  return <nav aria-label="Seções da redação" className="flex gap-1 overflow-x-auto border-b border-border">
    <Link href="/redacao" aria-current={active === 'gerar' ? 'page' : undefined} className={tabClass(active === 'gerar')}>Gerar proposta</Link>
    <Link href="/redacao?aba=propostas" aria-current={active === 'propostas' ? 'page' : undefined} className={tabClass(active === 'propostas')}>Propostas salvas</Link>
    <Link href="/redacao?aba=matriz" aria-current={active === 'matriz' ? 'page' : undefined} className={tabClass(active === 'matriz')}>Matriz de correção</Link>
  </nav>
}

export default async function EssayRubricPage(props: { searchParams: Promise<{ serie?: string; bimestre?: string; ano?: string; aba?: string }> }) {
  const session = await auth()
  if (!session?.user) redirect('/login')
  const params = await props.searchParams
  const grade = GRADES.find((item) => item.value === params.serie) ?? GRADES[3]!
  const bimester = Math.min(4, Math.max(1, Number(params.bimestre) || 4))
  const academicYear = Number(params.ano) || 2026
  const header = <div>
    <h1 className="text-lg font-semibold">Redação</h1>
    <p className="mt-1 max-w-3xl text-sm text-content-secondary">Protótipo. A proposta e a régua de correção saem do planejamento aprovado de Língua Portuguesa até o bimestre escolhido. Do 6º ao 9º ano, as habilidades BNCC planejadas; no Ensino Médio, as competências do INEP.</p>
  </div>

  if (params.aba === 'propostas') {
    const viewer = await currentUserByEmail(session.user.email!)
    const prompts = await listEssayPrompts(viewer)
    return <div className="space-y-5">
      {header}
      <EssayTabs active="propostas" />
      {prompts.length
        ? <ul className="divide-y divide-border rounded-lg border border-border">
            {prompts.map((prompt) => {
              const theme = (prompt.draft as { theme?: string }).theme ?? ''
              const turma = prompt.segment === 'ensino-medio' ? `${prompt.gradeYear}ª série EM` : `${prompt.gradeYear}º ano`
              return <li key={prompt.id}>
                <Link href={`/redacao/propostas/${prompt.id}`} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-surface-subtle">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">{theme || 'Sem tema'}</div>
                    <div className="text-xs text-content-secondary">{turma} · {prompt.bimester}º bimestre de {prompt.academicYear} · {prompt.genre}{prompt.courseName ? ` · ${prompt.courseName}` : ''}</div>
                    <div className="mt-1 text-xs">{!prompt.sheets ? 'Próximo passo: escolher a turma e gerar as folhas.' : prompt.status !== 'emitida' ? `Próximo passo: gerar o PDF das folhas (${prompt.sheets} alunos).` : !prompt.received ? `Folhas impressas para ${prompt.sheets} alunos. Próximo passo: importar o scan.` : `${prompt.received} de ${prompt.sheets} redações recebidas · ${prompt.toReview} a corrigir · ${prompt.approved} aprovadas`}</div>
                  </div>
                  <span className="whitespace-nowrap rounded-md border border-border px-3 py-1.5 text-sm font-medium">Abrir ›</span>
                </Link>
              </li>
            })}
          </ul>
        : <div className="rounded-lg border border-dashed border-border p-6 text-sm text-content-secondary">Nenhuma proposta salva ainda. Gere ou escreva uma proposta, revise com o agente e clique em <strong>Salvar proposta</strong>.</div>}
    </div>
  }

  if (params.aba !== 'matriz') {
    return <div className="space-y-5">
      {header}
      <EssayStepper current="proposta" />
      <EssayTabs active="gerar" />
      <EssayPromptStudio grades={GRADES} genres={ESSAY_GENRES} />
    </div>
  }

  const units = await loadPlannedEssayUnits({ academicYear, segment: grade.segment, gradeYear: grade.gradeYear, bimester })
  const rubric = buildEssayRubric({ segment: grade.segment, gradeYear: grade.gradeYear, bimester, units })
  const selectClass = 'min-h-10 rounded-md border border-border bg-surface px-3 text-sm'

  return <div className="space-y-5">
    {header}
    <EssayTabs active="matriz" />

    <form method="get" className="flex flex-wrap items-end gap-3">
      <input type="hidden" name="aba" value="matriz" />
      <label className="flex flex-col gap-1 text-sm font-medium">Ano letivo
        <select name="ano" defaultValue={String(academicYear)} className={selectClass}>
          <option value="2026">2026</option>
          <option value="2027">2027</option>
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium">Série
        <select name="serie" defaultValue={grade.value} className={selectClass}>
          {GRADES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium">Até o bimestre
        <select name="bimestre" defaultValue={String(bimester)} className={selectClass}>
          {[1, 2, 3, 4].map((value) => <option key={value} value={value}>{value}º</option>)}
        </select>
      </label>
      <button type="submit" className="min-h-10 rounded-md bg-harmonia-green px-4 text-sm font-medium text-action-primary-foreground">Ver matriz</button>
    </form>

    <p className="text-sm text-content-secondary">
      {units.length
        ? `${units.length} unidade(s) de Língua Portuguesa aprovadas em ${academicYear} para ${grade.label}, até o ${bimester}º bimestre.`
        : `Nenhum planejamento aprovado de Língua Portuguesa em ${academicYear} para ${grade.label} até o ${bimester}º bimestre.`}
    </p>

    {rubric.kind === 'fundamental' ? <>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="bg-surface-muted text-left text-xs uppercase tracking-wide text-content-secondary">
            <tr><th className="px-3 py-2">Critério</th><th className="px-3 py-2">Espelha</th><th className="px-3 py-2">Situação</th><th className="px-3 py-2">{CLASS_HELP.scored}</th><th className="px-3 py-2">{CLASS_HELP.observed}</th></tr>
          </thead>
          <tbody>
            {rubric.criteria.map((criterion) => <tr key={criterion.criterion} className="border-t border-border align-top">
              <td className="px-3 py-2 font-medium">{criterion.label}</td>
              <td className="px-3 py-2 font-mono text-xs">{criterion.enemMirror}</td>
              <td className="px-3 py-2">{criterion.scored
                ? <span className="whitespace-nowrap rounded-full bg-harmonia-green/15 px-2 py-0.5 text-xs font-semibold">Pontua (0 a 4)</span>
                : <span className="whitespace-nowrap rounded-full border border-dashed border-border px-2 py-0.5 text-xs font-semibold">Só formativo</span>}</td>
              <td className="px-3 py-2"><SkillChips skills={criterion.scoredSkills} tone="scored" /></td>
              <td className="px-3 py-2"><SkillChips skills={criterion.observedSkills} tone="observed" /></td>
            </tr>)}
          </tbody>
        </table>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <section className="rounded-lg border border-border p-4">
          <h2 className="text-sm font-semibold">Avaliadas na reescrita</h2>
          <p className="mb-2 text-xs text-content-secondary">Planejar, revisar e reescrever: comparadas entre a 1ª e a 2ª versão.</p>
          <SkillChips skills={rubric.processSkills} tone="neutral" />
        </section>
        <section className="rounded-lg border border-border p-4">
          <h2 className="text-sm font-semibold">Fora da redação</h2>
          <p className="mb-2 text-xs text-content-secondary">Leitura, oralidade, planejamento prévio ou produção multissemiótica. Passe o mouse para ver o motivo.</p>
          <SkillChips skills={rubric.outOfScopeSkills} tone="neutral" />
        </section>
      </div>
      <p className="text-xs text-content-secondary">Nota do boletim: soma dos níveis dos critérios que pontuam, dividida pelo máximo possível (4 por critério), de 0 a 10.</p>
    </> : <>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full min-w-[600px] text-sm">
          <thead className="bg-surface-muted text-left text-xs uppercase tracking-wide text-content-secondary">
            <tr><th className="px-3 py-2">Competência INEP</th><th className="px-3 py-2">Descrição</th><th className="px-3 py-2">Níveis</th></tr>
          </thead>
          <tbody>
            {rubric.competencies.map((competency) => <tr key={competency.id} className="border-t border-border align-top">
              <td className="px-3 py-2 font-mono font-semibold">{competency.id}</td>
              <td className="px-3 py-2">{competency.label}</td>
              <td className="px-3 py-2 font-mono text-xs">{ENEM_ESSAY_LEVELS.join(' · ')}</td>
            </tr>)}
          </tbody>
        </table>
      </div>
      <section className="rounded-lg border border-border p-4">
        <h2 className="text-sm font-semibold">Habilidades ENEM no planejamento</h2>
        <p className="mb-2 text-xs text-content-secondary">Contexto pedagógico: são habilidades de leitura da área de Linguagens e não pontuam a redação.</p>
        {rubric.plannedEnemSkills.length
          ? <ul className="flex flex-wrap gap-1.5">{rubric.plannedEnemSkills.map((code) => <li key={code} className="rounded border border-border px-2 py-0.5 font-mono text-xs">{code}</li>)}</ul>
          : <span className="text-sm text-content-secondary">Nenhuma planejada até este bimestre.</span>}
      </section>
      <p className="text-xs text-content-secondary">Nota do boletim: total de 0 a 1000 dividido por 100.</p>
    </>}
  </div>
}
