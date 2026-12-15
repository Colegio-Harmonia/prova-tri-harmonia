'use client'

import Link from 'next/link'
import { type FormEvent, useEffect, useState } from 'react'
import { apiRequest } from '@/lib/api/client'
import { announceAcademicYearChange, onAcademicYearChange } from '@/lib/settings/academicYearEvents'

type Props = { initialYear: number; configured: boolean; allowedYears: number[] }

export default function CurrentAcademicYearForm({ initialYear, configured: initialConfigured, allowedYears }: Props) {
  const [year, setYear] = useState(initialYear)
  const [savedYear, setSavedYear] = useState(initialYear)
  const [configured, setConfigured] = useState(initialConfigured)
  const [closedYear, setClosedYear] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const options = [...new Set([...allowedYears, savedYear])].sort((a, b) => a - b)
  const unchanged = configured && year === savedYear

  // Encerrar ou reabrir o ano no cartão ao lado troca o ano vigente: acompanha.
  useEffect(() => onAcademicYearChange((change) => {
    if (change.source === 'formulario') return
    setSavedYear(change.year)
    setYear(change.year)
    setConfigured(true)
    setClosedYear(null)
    setError('')
  }), [])

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!window.confirm(`Definir ${year} como ano letivo vigente? Provas, atividades, reforço e planejamento novos passam a vir com ${year}, e o Desempenho e o painel abrem nesse ano. Nenhuma prova é arquivada.`)) return
    setSaving(true)
    setError('')
    try {
      const data = await apiRequest<{ year: number }>('/api/admin/settings/academic-year', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ year }),
      })
      setClosedYear(data.year > savedYear ? savedYear : null)
      setSavedYear(data.year)
      setYear(data.year)
      setConfigured(true)
      announceAcademicYearChange({ year: data.year, source: 'formulario' })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível salvar o ano letivo.')
    } finally { setSaving(false) }
  }

  return (
    <section className="max-w-2xl rounded-lg border border-border bg-surface p-5 sm:p-6" aria-labelledby="academic-year-title">
      <h2 id="academic-year-title" className="text-lg font-semibold text-content-primary">Ano letivo vigente</h2>
      <p className="mt-2 text-sm text-content-secondary">
        Ano usado como padrão em provas, atividades, reforço e planejamento novos, e no ano em que o Desempenho e o painel abrem.
        Não muda com o calendário: {savedYear} vale até ser trocado aqui.
      </p>
      {!configured && (
        <p className="mt-3 text-sm text-status-warning">Ainda não definido: o sistema está usando o ano do calendário ({savedYear}). Salve para fixar.</p>
      )}
      <form onSubmit={save} className="mt-6 flex flex-wrap items-end gap-3" aria-busy={saving}>
        <div>
          <label htmlFor="academic-year" className="block text-sm font-medium text-content-primary">Ano letivo</label>
          <select id="academic-year" value={year} disabled={saving}
            onChange={(event) => { setYear(Number(event.target.value)); setError(''); setClosedYear(null) }}
            className="mt-2 min-h-11 rounded-md border border-border bg-canvas px-3 text-sm text-content-primary disabled:opacity-60">
            {options.map((option) => <option key={option} value={option}>{option}</option>)}
          </select>
        </div>
        <button type="submit" disabled={saving || unchanged}
          className="min-h-11 rounded-md bg-action-primary px-4 py-2 text-sm font-semibold text-action-primary-foreground disabled:opacity-50">
          {saving ? 'Salvando…' : 'Salvar ano letivo'}
        </button>
      </form>
      {error && <p role="alert" className="mt-3 text-sm text-status-danger">{error}</p>}
      {closedYear !== null && (
        <p role="status" className="mt-3 text-sm text-content-primary">
          Ano letivo vigente: {savedYear}. As provas de {closedYear} continuam na visão ativa até serem arquivadas.{' '}
          <Link href="/arquivadas" className="font-semibold text-harmonia-green underline">Arquivar {closedYear} em Arquivadas</Link>
          {' '}(os resultados dos alunos nunca são arquivados).
        </p>
      )}
      {closedYear === null && configured && year === savedYear && !saving && (
        <p className="mt-3 text-xs text-content-muted">Para tirar da visão ativa as provas de um ano já encerrado, use Arquivadas › Arquivar um ano letivo.</p>
      )}
    </section>
  )
}
