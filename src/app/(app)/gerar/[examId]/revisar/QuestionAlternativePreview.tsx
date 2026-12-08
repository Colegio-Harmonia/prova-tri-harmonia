'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { AcervoText } from '@/components/ui/AcervoText'
import { readJsonResponse } from '@/lib/http/readJsonResponse'
import type { ExamQuestion } from '@/lib/gemini/examSchema'

type Source = 'ia' | 'acervo'

export default function QuestionAlternativePreview({ examId, question }: { examId: number; question: ExamQuestion }) {
  const [busy, setBusy] = useState<Source | null>(null)
  const [preview, setPreview] = useState<ExamQuestion | null>(null)
  const [error, setError] = useState('')
  const hasBncc = question.bnccCodes?.some(code => code.trim())

  async function request(source: Source) {
    setBusy(source)
    setError('')
    setPreview(null)
    try {
      const response = await fetch(`/api/exams/${examId}/regenerate-question`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ questionNumber: question.number, sourcePreference: source, previewOnly: true }),
      })
      const result = await readJsonResponse<{ question?: ExamQuestion; error?: string; message?: string }>(response)
      if (!response.ok || !result.question) throw new Error(result.message ?? result.error ?? 'Não foi possível obter outra questão.')
      setPreview(result.question)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Não foi possível obter outra questão.')
    } finally {
      setBusy(null)
    }
  }

  return <div className="mt-4 space-y-3">
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="secondary" disabled={Boolean(busy)} loading={busy === 'ia'} loadingLabel="Gerando questão…" onClick={() => void request('ia')}>Gerar outra com IA</Button>
      {hasBncc && <Button size="sm" variant="secondary" disabled={Boolean(busy)} loading={busy === 'acervo'} loadingLabel="Buscando no banco…" onClick={() => void request('acervo')}>Buscar outra no banco</Button>}
    </div>
    {error && <p role="alert" className="text-status-danger-content">{error}</p>}
    {preview && <section className="space-y-3 rounded-lg border border-harmonia-green/40 bg-surface-subtle p-4" aria-label="Questão alternativa">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h4 className="font-semibold">Questão alternativa</h4><p className="text-xs text-content-secondary">Prévia para consulta. A prova continua com a questão atual.</p></div>
        <Button size="sm" variant="secondary" onClick={() => setPreview(null)}>Fechar prévia</Button>
      </div>
      {!!preview.bnccCodes.length && <p className="text-xs font-medium text-content-secondary">BNCC · {preview.bnccCodes.join(', ')}</p>}
      {preview.supportText && <p className="whitespace-pre-wrap"><AcervoText examId={examId} text={preview.supportText} /></p>}
      <p className="whitespace-pre-wrap font-semibold"><AcervoText examId={examId} text={preview.statement} /></p>
      {preview.alternatives?.map(choice => <p key={choice.letter} className="whitespace-pre-wrap"><strong>{choice.letter})</strong> <AcervoText examId={examId} text={choice.text} /></p>)}
      {preview.correctLetter && <p><strong>Gabarito</strong> · {preview.correctLetter}</p>}
      {preview.expectedAnswer && <p className="whitespace-pre-wrap"><strong>Resposta esperada</strong> · <AcervoText examId={examId} text={preview.expectedAnswer} /></p>}
    </section>}
  </div>
}
