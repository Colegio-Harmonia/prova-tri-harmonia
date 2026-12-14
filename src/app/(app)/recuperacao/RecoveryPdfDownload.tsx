'use client'

import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'

export default function RecoveryPdfDownload({ roundId, doc, examId, compact = false }: {
  roundId: number
  doc: 'prova' | 'gabarito'
  examId?: number
  compact?: boolean
}) {
  const pending = useRef(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const isExam = doc === 'prova'
  const label = examId ? 'Imprimir prova com gabarito' : isExam ? 'Baixar provas (PDF)' : 'Gabaritos (PDF)'

  async function download() {
    if (pending.current) return
    pending.current = true
    setLoading(true)
    setError('')
    try {
      const params = new URLSearchParams(examId ? { examId: String(examId) } : { doc })
      const response = await fetch(`/api/recovery/${roundId}/pdf?${params}`, { cache: 'no-store' })
      const type = response.headers.get('Content-Type')
      if (!response.ok || !type?.startsWith('application/pdf')) {
        const body = type?.includes('application/json') ? await response.json().catch(() => null) : null
        throw new Error(body?.error || 'Não foi possível baixar o PDF. Tente novamente.')
      }
      const pdf = await response.blob()
      const filename = response.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/i)?.[1]
      const url = URL.createObjectURL(pdf)
      const link = document.createElement('a')
      link.href = url
      link.download = filename || `recuperacao-${roundId}-${doc}.pdf`
      document.body.appendChild(link)
      try {
        link.click()
      } finally {
        link.remove()
        window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Não foi possível baixar o PDF. Tente novamente.')
    } finally {
      pending.current = false
      setLoading(false)
    }
  }

  return <div>
    <Button variant={isExam ? 'primary' : 'secondary'} size={compact ? 'sm' : 'md'}
      loading={loading} loadingLabel={examId ? 'Preparando PDF…' : isExam ? 'Preparando provas…' : 'Preparando gabaritos…'} onClick={() => void download()}>
      {label}
    </Button>
    {error && <p role="alert" className="mt-1 max-w-xs text-xs text-status-danger-content">{error}</p>}
  </div>
}
