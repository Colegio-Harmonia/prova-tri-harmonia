'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import RecoveryPdfDownload from '../RecoveryPdfDownload'
import { signIn } from 'next-auth/react'
import type { RecoveryContentPlanItem, RecoveryRoundStatus, RecoverySkill } from '@/db/schema'
import { buildRecoveryContentPlan, periodLabel } from '@/lib/recovery/recoveryPlan'
import { ROUND_STATUS_LABELS, ROUND_STATUS_TONES } from '@/lib/recovery/labels'
import RecoveryComposition, { type Composition } from './RecoveryComposition'
import type { AeeStatus } from '@/lib/recovery/harmohubAee'
import ChapterMatrix, { type Chapter } from './ChapterMatrix'

type Round = Composition & { approvalJob?: { state: 'pendente' | 'erro'; attempts: number; error?: string } | null; id: number; classroomCourseId: string; classLabel: string; subject: string; gradeYear: number; bimester: number | null; semester: number | null; status: RecoveryRoundStatus; printedAt: string | null; approvedAt: string | null; createdAt: string; updatedAt: string | null }
type Student = {
  aee?: AeeStatus; aeeReady?: boolean; normalReviewApproved?: boolean; pendingAeeProposals?: number; printed?: boolean; published?: boolean; aeeApproved?: boolean
  id: number; classroomStudentId: string; studentName: string; status: 'planejado' | 'gerando' | 'gerada' | 'sem_habilidades' | 'removido'
  weakSkills: RecoverySkill[]; insufficientSkills: RecoverySkill[]; contentPlan: RecoveryContentPlanItem[]
  examId: number | null; generation: 'na_fila' | 'erro' | null; jobError: string | null; examQuestionCount: number | null
}
type RosterEntry = { aee?: AeeStatus; classroomStudentId: string; name: string; email: string | null; weakSkills: RecoverySkill[]; insufficientSkills: RecoverySkill[] }
type Detail = { round: Round; students: Student[]; chapters: Chapter[] | null; chaptersError: string | null; roster: RosterEntry[] | null; rosterError: string | null }

const JSON_HEADERS = { 'Content-Type': 'application/json' }

function AeeTag({ status }: { status?: AeeStatus }) {
  if (status === 'aee') return <span className="ml-2 rounded bg-status-info-surface px-2 py-0.5 text-xs font-semibold text-status-info-content">AEE</span>
  if (status === 'verificar') return <span className="ml-2 rounded bg-status-warning-surface px-2 py-0.5 text-xs text-status-warning-content">Verificar AEE</span>
  return null
}

function SkillChips({ skills }: { skills: RecoverySkill[] }) {
  if (!skills.length) return <span className="text-xs text-content-muted">Nenhuma habilidade abaixo de 60%</span>
  return <><div className="flex flex-wrap gap-1.5">{skills.map((skill) => skill.missedBimester
    ? <span key={skill.code} title={skill.description ?? undefined} className="rounded bg-status-danger-surface px-2 py-0.5 text-xs font-medium text-status-danger-content">Faltou à prova do {skill.missedBimester}º bim.</span>
    : skill.chapterRowIndex !== undefined
      ? <span key={skill.code} title={skill.smallSample ? `Amostra pequena: ${skill.itemCount} questão(ões) do capítulo` : `${skill.itemCount} questões do capítulo`} className="rounded bg-status-warning-surface px-2 py-0.5 text-xs font-medium text-status-warning-content">Cap. {skill.description ?? '—'} · {skill.masteryPercent?.toFixed(0) ?? '—'}%{skill.smallSample && <span className="font-normal"> · {skill.itemCount}q*</span>}</span>
    : <span key={skill.code} title={[skill.description, skill.smallSample ? `Amostra pequena: ${skill.itemCount} questão(ões) avaliada(s)` : null].filter(Boolean).join(' · ') || undefined} className="rounded bg-status-warning-surface px-2 py-0.5 text-xs font-medium text-status-warning-content">{skill.code} · {skill.masteryPercent?.toFixed(0) ?? '—'}%{skill.smallSample && <span className="font-normal"> · {skill.itemCount}q*</span>}</span>)}</div>
    {skills.some((skill) => skill.smallSample) && <p className="mt-1 text-xs text-content-muted">* Amostra pequena (menos de 3 questões avaliadas). Entrou porque o aluno não tem habilidade fraca com amostra suficiente; confira a matriz.</p>}
    {skills.some((skill) => skill.chapterRowIndex !== undefined) && <p className="mt-1 text-xs text-content-muted">“Cap.”: leitura pelo conteúdo do capítulo, porque as questões não têm habilidade BNCC no planejamento do período.</p>}
    {skills.some((skill) => skill.missedBimester) && <p className="mt-1 text-xs text-content-muted">Sem correção do bimestre em que faltou: todos os capítulos planejados desse bimestre entram na prova.</p>}</>
}

function studentState(student: Student) {
  if (student.status === 'sem_habilidades') return { label: 'Sem habilidade abaixo de 60% nos capítulos do período. Clique em “Reler habilidades” (ou marque o aluno de novo) para refazer a leitura.', tone: 'text-content-muted' }
  if (student.status === 'planejado') return { label: 'Matriz pronta · confira antes de gerar', tone: 'text-status-warning-content' }
  if (student.status === 'gerada' && student.aee === 'aee') return student.aeeReady
    ? { label: 'Prova adaptada · ' + student.examQuestionCount + ' questões', tone: 'text-status-success-content' }
    : { label: 'Preparando adaptação automática…', tone: 'text-status-info-content' }
  if (student.status === 'gerada') return { label: `Prova pronta${student.examQuestionCount ? ` · ${student.examQuestionCount} questões` : ''}`, tone: 'text-status-success-content' }
  if (student.generation === 'erro') return { label: 'Erro na geração', tone: 'text-status-danger-content' }
  return { label: 'Na fila de geração…', tone: 'text-status-info-content' }
}

export default function RoundDetail({ roundId, isSuperuser }: { roundId: number; isSuperuser: boolean }) {
  const [detail, setDetail] = useState<Detail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [replacement, setReplacement] = useState<Student | null>(null)
  const replacementDialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (replacement && !replacementDialog.current?.open) replacementDialog.current?.showModal()
  }, [replacement])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [composition, setComposition] = useState<Composition | null>(null)
  const [plans, setPlans] = useState<Record<number, RecoveryContentPlanItem[]>>({})

  const [picking, setPicking] = useState(false)
  const [rosterLoading, setRosterLoading] = useState(false)
  const rosterRequested = useRef(false)
  const loadVersion = useRef(0)
  const actionPending = useRef(false)
  const load = useCallback(async () => {
    const version = ++loadVersion.current
    const response = await fetch(`/api/recovery/${roundId}${rosterRequested.current ? '?roster=1' : ''}`, { cache: 'no-store' })
    const body = await response.json().catch(() => ({}))
    if (version !== loadVersion.current) return
    if (!response.ok) { setError(body.message ?? body.error ?? 'Não foi possível carregar o lote.'); return }
    setDetail(body)
    setComposition({ questionSource: body.round.questionSource, questionCount: body.round.questionCount, objectivePercentage: body.round.objectivePercentage })
    setPlans(Object.fromEntries((body.students as Student[]).map((student) => [student.id, student.contentPlan])))
  }, [roundId])

  const [focusRoster, setFocusRoster] = useState(false)
  useEffect(() => {
    if (!focusRoster || (!picking && detail?.round.status !== 'aberto')) return
    const section = document.getElementById('alunos-da-recuperacao')
    section?.focus({ preventScroll: true })
    section?.scrollIntoView({ block: 'start' })
    setFocusRoster(false)
  }, [focusRoster, picking, detail?.round.status])

  useEffect(() => { void load() }, [load])
  const generating = detail?.students.some((student) => student.generation === 'na_fila' || (student.status === 'gerada' && student.aee === 'aee' && !student.aeeReady && detail.round.status === 'aberto')) ?? false
  const approvalPending = detail?.round.approvalJob?.state === 'pendente'
  useEffect(() => {
    if (!generating && !approvalPending) return
    const timer = setInterval(() => { void load() }, 8000)
    return () => clearInterval(timer)
  }, [generating, approvalPending, load])

  const flaggedIds = useMemo(() => new Set(detail?.students.filter((student) => student.status !== 'sem_habilidades').map((student) => student.classroomStudentId)), [detail])

  async function call(url: string, init: RequestInit, success: string | ((body: Record<string, number>) => string)) {
    if (actionPending.current) return false
    actionPending.current = true
    setBusy(true); setMessage(null)
    try {
      const response = await fetch(url, init)
      const body = await response.json().catch(() => ({}))
      if (!response.ok) {
        setMessage([body.message ?? body.error ?? 'Não foi possível concluir.', ...(body.failures ?? [])].join(' · '))
        return false
      }
      await load()
      setMessage(typeof success === 'function' ? success(body) : success)
      return true
    } finally { actionPending.current = false; setBusy(false) }
  }

  if (error) return <div className="rounded border border-status-danger-border bg-status-danger-surface p-4 text-sm text-status-danger-content"><p>{error}</p><Link href="/recuperacao" className="mt-2 inline-block underline">Voltar</Link></div>
  if (!detail || !composition) return <p className="text-sm text-content-secondary">Carregando lote…</p>

  const { round, students, chapters, chaptersError, roster, rosterError } = detail
  const editable = round.status === 'aberto'
  const compositionDirty = composition.questionSource !== round.questionSource || composition.questionCount !== round.questionCount || composition.objectivePercentage !== round.objectivePercentage
  const planned = students.filter((student) => student.status === 'planejado')
  const others = students.filter((student) => student.status !== 'planejado')
  const readyCount = students.filter((student) => student.status === 'gerada' && !student.published).length
  const aeePending = students.filter(student => !student.published && student.status === 'gerada' && student.aee === 'aee' && !student.aeeApproved)
  const inclusionOpen = Boolean(round.approvedAt || round.printedAt)
  const canCloseInclusion = inclusionOpen && students.some(student => student.published)
    && students.every(student => student.status === 'sem_habilidades' || (student.status === 'gerada' && student.published))
  const publishedLabel = round.printedAt ? 'Impresso' : 'Pronto para imprimir'
  const blocking = students.filter((student) => student.status === 'gerando' || student.status === 'planejado').length
  const sum = (plan: RecoveryContentPlanItem[]) => plan.reduce((total, item) => total + item.questionCount, 0)
  const unsavedPlans = planned.filter((student) => JSON.stringify(plans[student.id] ?? []) !== JSON.stringify(student.contentPlan))
  const invalidPlans = planned.filter((student) => sum(plans[student.id] ?? []) !== round.questionCount)

  async function savePlan(student: Student) {
    await call(`/api/recovery/${roundId}/students/${student.id}`, { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ contentPlan: plans[student.id] ?? [] }) }, `Matriz de ${student.studentName} salva.`)
  }

  return <div className="space-y-6 pb-10">
    <dialog ref={replacementDialog} onClose={() => setReplacement(null)}
      onCancel={event => { if (busy) event.preventDefault() }}
      aria-labelledby="recovery-replace-title" aria-describedby="recovery-replace-description"
      className="m-auto w-[min(92vw,28rem)] rounded-xl border border-border bg-surface p-5 text-content-primary backdrop:bg-content-primary/50">
      {replacement && <div className="space-y-4">
        <h2 id="recovery-replace-title" className="text-base font-semibold">Tem certeza?</h2>
        <p id="recovery-replace-description" className="text-sm text-content-secondary">
          A prova de <strong>{replacement.studentName}</strong> será arquivada e a matriz voltará para a Conferência para você gerar outra versão. Use o novo cartão-resposta quando a nova prova for emitida.
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" autoFocus disabled={busy} onClick={() => replacementDialog.current?.close()}>Cancelar</Button>
          <Button variant="danger" loading={busy} loadingLabel="Arquivando…" onClick={async () => {
            await call(`/api/recovery/${roundId}/students/${replacement.id}`, {
              method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ action: 'substituir_publicada', examId: replacement.examId }),
            }, 'Prova arquivada. A matriz voltou para a Conferência.')
            replacementDialog.current?.close()
          }}>Arquivar e refazer</Button>
        </div>
      </div>}
    </dialog>
    <div>
      <Link href="/recuperacao" className="text-sm text-content-secondary underline">← Recuperação</Link>
      <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-content-primary">Recuperação · {round.subject}</h1>
          <p className="mt-1 text-sm text-content-secondary">{round.classLabel} · {round.gradeYear}º ano · {periodLabel(round.bimester, round.semester)} · {round.questionCount} questões por aluno</p>
        </div>
        <span className={`rounded-full px-3 py-1 text-sm font-medium ${ROUND_STATUS_TONES[round.status]}`}>{inclusionOpen && round.status === 'aberto' ? `${publishedLabel} · inclusão aberta`
          : inclusionOpen && round.status === 'em_aprovacao' ? `${publishedLabel} · inclusão em aprovação`
            : ROUND_STATUS_LABELS[round.status]}</span>
      </div>
    </div>

    {message && <p role="status" className="rounded border border-border bg-surface-subtle p-3 text-sm text-content-primary">{message}</p>}
    {chaptersError && <p className="rounded border border-status-warning-border bg-status-warning-surface p-3 text-sm text-status-warning-content">{chaptersError}</p>}

    <button type="button" disabled={busy || approvalPending || rosterLoading}
      className="rounded-md bg-action-primary px-4 py-2 text-sm font-medium text-action-primary-foreground disabled:opacity-50"
      onClick={async () => {
        if (editable) { setFocusRoster(true); return }
        if (picking) {
          rosterRequested.current = false
          setSelected(new Set())
          setPicking(false)
          return
        }
        rosterRequested.current = true
        setPicking(true)
        setRosterLoading(true)
        setFocusRoster(true)
        try {
          await load()
        } catch {
          setMessage('Não foi possível carregar a lista de alunos.')
        } finally {
          setRosterLoading(false)
        }
      }}>{!editable && picking ? 'Cancelar seleção' : 'Adicionar aluno'}</button>

    <RecoveryComposition value={composition} onChange={setComposition} disabled={!editable || busy} dirty={compositionDirty} saving={busy}
      onSave={() => void call(`/api/recovery/${roundId}`, { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify(composition) }, (body) => `Composição salva.${body.replanned ? ` Matriz refeita para ${body.replanned} aluno(s).` : ''}`)} />

    {(editable || picking) && <section id="alunos-da-recuperacao" tabIndex={-1} className="scroll-mt-4 rounded-xl border border-border bg-surface">
      <div className="border-b border-border px-5 py-4">
        <h2 className="font-semibold text-content-primary">1. Marque quem ficou de recuperação</h2>
        <p className="mt-1 text-sm text-content-secondary">Ao lado de cada aluno, as habilidades abaixo de 60% em {periodLabel(round.bimester, round.semester).toLowerCase()}, lidas das correções revisadas. Habilidade com menos de 3 questões avaliadas aparece como “amostra pequena” e só entra na prova (marcada com *) quando o aluno não tem nenhuma habilidade fraca com amostra suficiente. Quem faltou à prova de um bimestre do período entra com todo o conteúdo planejado daquele bimestre. Questão sem habilidade BNCC no planejamento (ex.: Inglês dos anos iniciais) é lida pelo capítulo de onde saiu.</p>
      </div>
      {rosterLoading && <p className="px-5 py-4 text-sm text-content-secondary">Carregando alunos…</p>}
      {rosterError && <div className="px-5 py-4 text-sm text-status-warning-content"><p>{rosterError}</p><button type="button" onClick={() => signIn('google', { callbackUrl: `/recuperacao/${roundId}` })} className="mt-2 rounded-md bg-action-primary px-3 py-2 font-medium text-action-primary-foreground hover:bg-action-primary-hover">Entrar com Google</button></div>}
      {roster && <>
        <ul className="divide-y divide-border">{roster.map((entry) => {
          const already = flaggedIds.has(entry.classroomStudentId)
          return <li key={entry.classroomStudentId} className="flex items-start gap-3 px-5 py-3">
            <input type="checkbox" aria-label={`Marcar ${entry.name}`} className="mt-1 h-4 w-4" disabled={already || busy} checked={already || selected.has(entry.classroomStudentId)} onChange={(event) => setSelected((current) => { const next = new Set(current); if (event.target.checked) next.add(entry.classroomStudentId); else next.delete(entry.classroomStudentId); return next })} />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-content-primary">{entry.name}<AeeTag status={entry.aee} />{already && <span className="ml-2 text-xs font-normal text-content-muted">já no lote</span>}</p>
              <div className="mt-1"><SkillChips skills={entry.weakSkills} /></div>
              {entry.insufficientSkills.length > 0 && <p className="mt-1 text-xs text-content-muted">Amostra pequena: {entry.insufficientSkills.map((skill) => skill.code).join(', ')}</p>}
            </div>
          </li>
        })}</ul>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-4">
          <p className="text-xs text-content-muted">{selected.size} selecionado(s). Marcar monta a matriz de cada um; nada é gerado ainda.</p>
          <button type="button" disabled={!selected.size || busy || approvalPending || !chapters || rosterLoading} onClick={() => void call(`/api/recovery/${roundId}/students`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ classroomStudentIds: [...selected], ...(!editable ? { inclusionVersion: round.updatedAt ?? round.createdAt } : {}) }) }, (body) => {
            rosterRequested.current = false
            setPicking(false)
            setSelected(new Set())
            return `${body.planned} matriz(es) montada(s) para conferência${body.withoutSkills ? ` · ${body.withoutSkills} aluno(s) sem habilidade abaixo de 60% no período` : ''}${body.alreadyFlagged ? ` · ${body.alreadyFlagged} já estavam no lote` : ''}.` })} className="rounded-md bg-action-primary px-4 py-2 text-sm font-medium text-action-primary-foreground hover:bg-action-primary-hover disabled:opacity-50">Marcar e montar matriz</button>
        </div>
      </>}
    </section>}

    {editable && planned.length > 0 && chapters && <section className="rounded-xl border border-border bg-surface">
      <div className="border-b border-border px-5 py-4">
        <h2 className="font-semibold text-content-primary">2. Conferência: matriz da avaliação de cada aluno</h2>
        <p className="mt-1 text-sm text-content-secondary">Sugerida pelas habilidades fracas (mais questões nos capítulos mais distantes de 60%). Ajuste se quiser e salve; depois gere as provas.</p>
      </div>
      <ul className="divide-y divide-border">{planned.map((student) => {
        const plan = plans[student.id] ?? []
        const changed = JSON.stringify(plan) !== JSON.stringify(student.contentPlan)
        return <li key={student.id} className="space-y-3 px-5 py-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><p className="font-medium text-content-primary">{student.studentName}<AeeTag status={student.aee} /></p><div className="mt-1"><SkillChips skills={student.weakSkills} /></div></div>
            <div className="flex gap-2">
              {changed && <button type="button" disabled={busy || sum(plan) !== round.questionCount} onClick={() => void savePlan(student)} className="rounded-md bg-action-primary px-3 py-1.5 text-sm font-medium text-action-primary-foreground hover:bg-action-primary-hover disabled:opacity-50">Salvar matriz</button>}
              <button type="button" disabled={busy} onClick={() => { if (confirm(`Tirar ${student.studentName} do lote?`)) void call(`/api/recovery/${roundId}/students/${student.id}`, { method: 'DELETE' }, 'Aluno removido do lote.') }} className="rounded-md px-3 py-1.5 text-sm font-medium text-status-danger-content hover:bg-status-danger-surface disabled:opacity-50">Remover</button>
            </div>
          </div>
          <ChapterMatrix chapters={chapters} weakCodes={student.weakSkills.map((skill) => skill.code)} plan={plan} total={round.questionCount} disabled={busy}
            onChange={(next) => setPlans((current) => ({ ...current, [student.id]: next }))}
            onReset={() => setPlans((current) => ({ ...current, [student.id]: buildRecoveryContentPlan(chapters, student.weakSkills, round.questionCount).contentPlan }))} />
        </li>
      })}</ul>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-4">
        <p className="text-xs text-content-muted">{unsavedPlans.length ? `${unsavedPlans.length} matriz(es) com alteração não salva.` : invalidPlans.length ? `${invalidPlans.length} matriz(es) não somam ${round.questionCount}.` : `${planned.length} prova(s) prontas para gerar.`}</p>
        <button type="button" disabled={busy || compositionDirty || unsavedPlans.length > 0 || invalidPlans.length > 0} onClick={() => void call(`/api/recovery/${roundId}/actions`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ action: 'gerar' }) }, (body) => `${body.queued} prova(s) na fila de geração.`)} className="rounded-md bg-action-primary px-4 py-2 text-sm font-medium text-action-primary-foreground hover:bg-action-primary-hover disabled:opacity-50">Gerar {planned.length} prova(s)</button>
      </div>
    </section>}

    <section className="rounded-xl border border-border bg-surface">
      <div className="border-b border-border px-5 py-4">
        <h2 className="font-semibold text-content-primary">{editable ? '3. Revise as provas geradas' : 'Provas do lote'}</h2>
        <p className="mt-1 text-sm text-content-secondary">Uma prova por aluno, gerada pelo fluxo da prova formal a partir do Planejamento do período.{generating ? ' Atualizando a cada poucos segundos enquanto houver prova na fila.' : ''}</p>
      </div>
      {others.length === 0 ? <p className="px-5 py-6 text-sm text-content-secondary">Nenhuma prova gerada ainda.</p> : <ul className="divide-y divide-border">{others.map((student) => {
        const state = studentState(student)
        const reviewApproved = student.published || (student.aee === 'aee' ? student.aeeApproved : student.normalReviewApproved)
        return <li key={student.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-y-1">
              <p className="font-medium text-content-primary">{student.studentName}<AeeTag status={student.aee} /></p>
              {student.status === 'gerada' && <span className={`ml-2 rounded-full px-2 py-0.5 text-xs font-semibold ${reviewApproved
                ? 'bg-status-success-surface text-status-success-content' : 'bg-content-muted text-content-inverse'}`}>
                {reviewApproved ? 'Revisão aprovada' : 'Revisão pendente'}
              </span>}
            </div>
            <p className={`mt-0.5 text-xs font-medium ${state.tone}`}>{student.printed ? 'Prova já impressa' : student.published ? 'Prova já aprovada' : student.status === 'gerada' && student.aee === 'comum' && round.status === 'em_aprovacao' ? 'Aguarda aprovação do lote' : state.label}</p>
            {student.jobError && <p className="mt-1 text-xs text-status-danger-content">{student.jobError}</p>}
            <div className="mt-2"><SkillChips skills={student.weakSkills} /></div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {student.examId && student.aee === 'aee' && student.aeeReady && <Link href={`/gerar/${student.examId}/revisar`}
              className="rounded-md border border-harmonia-green px-3 py-1.5 text-sm font-medium text-harmonia-green">
              {reviewApproved ? 'Ver prova adaptada' : 'Revisar prova adaptada'}
            </Link>}
            {student.examId && student.aee === 'comum' && <Link href={`/gerar/${student.examId}/revisar`} className="rounded-md border border-harmonia-green px-3 py-1.5 text-sm font-medium text-harmonia-green">{reviewApproved ? 'Ver prova' : 'Revisar prova'}</Link>}
            {editable && student.status === 'sem_habilidades' && <button type="button" disabled={busy} onClick={() => void call(`/api/recovery/${roundId}/students/${student.id}`, { method: 'POST' }, 'Habilidades relidas.')} className="rounded-md border border-border px-3 py-1.5 text-sm font-medium text-content-primary hover:bg-surface-subtle disabled:opacity-50">Reler habilidades</button>}
            {editable && !student.published && student.status !== 'sem_habilidades' && student.weakSkills.length > 0 && student.generation !== 'na_fila' && <button type="button" disabled={busy} onClick={() => { if (confirm(`Refazer a prova de ${student.studentName}? A atual será arquivada e a matriz volta para a conferência.`)) void call(`/api/recovery/${roundId}/students/${student.id}`, { method: 'POST' }, 'Matriz de volta para a conferência.') }} className="rounded-md border border-border px-3 py-1.5 text-sm font-medium text-content-primary hover:bg-surface-subtle disabled:opacity-50">Gerar de novo</button>}
            {student.examId && student.printed && <Link
              href={`/gerar/${student.examId}/corrigir/scans`}
              className="rounded-md border border-border px-3 py-1.5 text-sm font-medium text-harmonia-green">Enviar scans</Link>}
            {isSuperuser && round.status !== 'em_aprovacao' && student.published && student.examId && <Button
              variant="quiet" size="sm" disabled={busy} onClick={() => setReplacement(student)}
              title="Arquivar e refazer" aria-label={`Arquivar e refazer a prova de ${student.studentName}`}
              className="text-status-danger-content"><Trash2 className="size-4" aria-hidden="true" /></Button>}
            {editable && !student.published && <button type="button" disabled={busy} onClick={() => { if (confirm(`Tirar ${student.studentName} do lote?`)) void call(`/api/recovery/${roundId}/students/${student.id}`, { method: 'DELETE' }, 'Aluno removido do lote.') }} className="rounded-md px-3 py-1.5 text-sm font-medium text-status-danger-content hover:bg-status-danger-surface disabled:opacity-50">Remover</button>}
          </div>

        </li>
      })}</ul>}
    </section>

    <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-5 py-4">
      {round.status === 'aberto' && (canCloseInclusion ? <>
        <p className="text-sm text-content-secondary">As provas deste lote já foram aprovadas. Encerre a inclusão para voltar à etapa anterior.</p>
        <button type="button" disabled={busy} onClick={() => void call(`/api/recovery/${roundId}/actions`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ action: 'encerrar_inclusao' }) }, 'Inclusão encerrada. As provas aprovadas estão disponíveis.') } className="rounded-md bg-action-primary px-4 py-2 text-sm font-medium text-action-primary-foreground disabled:opacity-50">Encerrar inclusão</button>
      </> : <>
        {aeePending.length > 0 && <div className="w-full rounded-lg border border-status-warning-border bg-status-warning-surface p-3 text-sm text-status-warning-content">
          <p className="font-semibold">Revisão AEE pendente</p>
          <ul className="mt-2 space-y-1">{aeePending.map(student => <li key={student.id}>
            {student.aeeReady && student.examId ? <Link className="font-medium underline" href={`/gerar/${student.examId}/revisar`}>{student.studentName}</Link> : student.studentName}
            {' · '}{student.pendingAeeProposals ? `${student.pendingAeeProposals} proposta(s) para aceitar ou descartar`
              : student.aeeReady ? 'Aprovar a versão adaptada' : 'Aguardando adaptação automática'}
          </li>)}</ul>
        </div>}
        <p className="text-sm text-content-secondary">{blocking ? `${blocking} aluno(s) ainda na conferência, na fila ou com erro: gere, refaça ou remova antes de enviar.` : aeePending.length ? 'Conclua a revisão das versões adaptadas antes de enviar o lote.' : `${readyCount} prova(s) pronta(s). As provas comuns seguem diretamente para aprovação da coordenação.`}</p>
        <button type="button" disabled={busy || blocking > 0 || aeePending.length > 0 || readyCount === 0} onClick={() => void call(`/api/recovery/${roundId}/actions`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ action: 'enviar' }) }, 'Lote enviado para a coordenação.')} className="rounded-md bg-action-primary px-4 py-2 text-sm font-medium text-action-primary-foreground hover:bg-action-primary-hover disabled:opacity-50">4. Enviar para a coordenação</button>
      </>)}
      {round.status === 'em_aprovacao' && (approvalPending
        ? <p role="status" className="text-sm text-content-secondary">{round.approvalJob?.attempts
          ? 'O Google Docs limitou os pedidos. O Prova TRI tentará novamente e aproveitará os documentos já prontos.'
          : 'Aprovação solicitada. O Prova TRI está preparando os documentos.'}</p>
        : isSuperuser ? <>
          <p className="text-sm text-content-secondary">Aprovar coloca os documentos na fila e libera a impressão quando estiverem prontos.</p>
          {round.approvalJob?.state === 'erro' && <p role="alert" className="w-full text-sm text-status-danger-content">{round.approvalJob.error}</p>}
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={() => void call(`/api/recovery/${roundId}/actions`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ action: 'devolver' }) }, 'Lote devolvido ao professor.')} className="rounded-md border border-border px-4 py-2 text-sm font-medium text-action-primary-foreground disabled:opacity-50">Devolver ao professor</button>
            <button type="button" disabled={busy} onClick={() => void call(`/api/recovery/${roundId}/actions`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ action: 'aprovar' }) }, 'Aprovação solicitada. Acompanhe a geração nesta tela.')} className="rounded-md bg-action-primary px-4 py-2 text-sm font-medium text-action-primary-foreground hover:bg-action-primary-hover disabled:opacity-50">{round.approvalJob?.state === 'erro' ? 'Tentar novamente' : 'Aprovar lote'}</button>
          </div>
        </> : <p className="text-sm text-content-secondary">Lote enviado. Aguardando a coordenação aprovar.</p>)}
      {(round.status === 'aprovado' || round.status === 'impresso' || inclusionOpen) && <>
        <p className="text-sm text-content-secondary">{inclusionOpen && (round.status === 'aberto' || round.status === 'em_aprovacao') ? 'O PDF disponível contém as provas já aprovadas. As novas entram após a aprovação.' : 'PDF da sala com as provas aprovadas e seus cartões-resposta.'}</p>
        <div className="flex gap-2">
          <RecoveryPdfDownload roundId={roundId} doc="prova" />
          <RecoveryPdfDownload roundId={roundId} doc="gabarito" />
        </div>
      </>}
    </section>
  </div>
}
