'use client'

import Link from 'next/link'
import { useState } from 'react'
import { useRouter } from 'next/navigation'

type Submission = { id: number; studentName: string; status: string; finalGrade: number | null; qualityScore: number | null }
type PageResult = { page: number; outcome: string; studentName?: string }
type Props = { promptId: number; enabled: boolean; submissions: Submission[]; expectedStudents: number }

const OUTCOME = {
  atribuida: 'atribuída',
  substituida: 'substituiu a anterior',
  ignorada_aprovada: 'ignorada: correção já aprovada',
  sem_qr: 'sem QR (página da proposta ou em branco?)',
  qr_invalido: 'QR inválido ou de outro tipo de folha',
  folha_de_outra_proposta: 'folha de outra proposta',
  folha_nao_emitida: 'folha não emitida por esta proposta',
} as Record<string, string>
const STATUS = { importada: 'a transcrever', transcrita: 'a analisar', analisada: 'a revisar', aprovada: 'aprovada' } as Record<string, string>

export default function ScanPanel({ promptId, enabled, submissions, expectedStudents }: Props) {
  const router = useRouter()
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [results, setResults] = useState<PageResult[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function upload() {
    if (!file) return
    setBusy(true); setError(null); setResults(null)
    try {
      const form = new FormData()
      form.append('file', file)
      const response = await fetch(`/api/essays/prompts/${promptId}/scans`, { method: 'POST', body: form })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error ?? 'Não foi possível importar o scan.')
      setResults(data.results); setFile(null); router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível importar o scan.')
    } finally { setBusy(false) }
  }

  const assigned = results?.filter((result) => result.outcome === 'atribuida' || result.outcome === 'substituida').length ?? 0

  return <section className="space-y-4 rounded-lg border border-border p-4">
    <div>
      <h2 className="text-sm font-semibold">4. Redações recebidas ({submissions.length} de {expectedStudents})</h2>
      {submissions.length > 0 && <p className="mt-1 text-sm">Clique no nome do aluno para abrir a correção.</p>}
      <p className="mt-1 text-xs text-content-secondary">Envie o PDF do scanner (ou imagens PNG/JPEG, 300 dpi). Cada folha vai para o aluno pelo QR, em qualquer ordem. Pode mandar o pacote inteiro: páginas da proposta e em branco são ignoradas.</p>
    </div>
    {enabled
      ? <div className="flex flex-wrap items-center gap-2">
          <input id="essay-scan-file" type="file" accept="application/pdf,image/png,image/jpeg" onChange={(event) => setFile(event.target.files?.[0] ?? null)} className="text-sm" />
          <button type="button" onClick={() => void upload()} disabled={!file || busy} className="min-h-10 rounded-md bg-harmonia-green px-4 text-sm font-medium text-action-primary-foreground disabled:opacity-60">{busy ? 'Lendo as folhas…' : 'Importar scan'}</button>
        </div>
      : <p className="text-sm text-content-secondary">Gere e imprima as folhas da turma antes de importar o scan.</p>}
    {busy && <p role="status" className="text-sm text-content-secondary">Cada página é endireitada pelos marcadores e o QR é conferido. Leva alguns segundos por página.</p>}
    {error && <p role="alert" className="rounded-md border border-border bg-surface-subtle px-3 py-2 text-sm">{error}</p>}
    {results && <div className="rounded-md border border-border p-3 text-sm">
      <p className="font-medium">{results.length} página(s) lida(s): {assigned} redação(ões) atribuída(s).</p>
      <ul className="mt-2 max-h-48 space-y-0.5 overflow-y-auto text-xs">
        {results.map((result) => <li key={result.page}>Página {result.page}: {OUTCOME[result.outcome] ?? result.outcome}{result.studentName ? ` · ${result.studentName}` : ''}</li>)}
      </ul>
    </div>}
    {submissions.length > 0 && <ul className="divide-y divide-border rounded-md border border-border">
      {submissions.map((submission) => <li key={submission.id}>
        <Link href={`/redacao/propostas/${promptId}/corrigir/${submission.id}`} className="flex items-center justify-between gap-3 px-3 py-2 text-sm hover:bg-surface-subtle">
          <span className="truncate font-medium text-harmonia-green underline">{submission.studentName}</span>
          <span className="whitespace-nowrap text-xs text-content-secondary">
            {submission.qualityScore !== null && submission.qualityScore < 0.6 ? 'scan fraco · ' : ''}
            {STATUS[submission.status] ?? submission.status}{submission.finalGrade !== null ? ` · nota ${submission.finalGrade.toLocaleString('pt-BR')}` : ''}
          </span>
        </Link>
      </li>)}
    </ul>}
  </section>
}
