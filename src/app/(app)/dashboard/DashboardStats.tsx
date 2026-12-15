'use client'

import { useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { dashboardStatsForYearQueryOptions, type DashboardStats as Stats } from '@/features/analytics/queries/dashboard-stats'
import { ManagementOverview } from '@/features/analytics/components/management/ManagementOverview'
import { ProductionComposition } from '@/features/analytics/components/management/ProductionComposition'
import { PedagogicalQuality } from '@/features/analytics/components/management/PedagogicalQuality'
import { ApiError } from '@/lib/api/client'
import { ApexBarChart } from './charts/ApexBarChart'

// Light→dark green ramp, ordinal (cognitive complexity low→high), anchored on
// the brand green (#008649) as the terminal/highest step.
function toChartData(data: Record<string, number>, order?: string[]): { categories: string[]; values: number[] } {
  const entries = order
    ? order.filter((k) => k in data).map((k) => [k, data[k]] as const)
    : Object.entries(data).sort((a, b) => b[1] - a[1])
  return { categories: entries.map(([k]) => k), values: entries.map(([, v]) => v) }
}


const ALL_YEARS = 'todos'

// Abre no ano letivo vigente (o servidor decide); dá para ver outro ano ou todos.
function YearSelect({ stats, value, onChange }: { stats: Stats; value: string; onChange: (value: string) => void }) {
  const selected = value || (stats.academicYear === null ? ALL_YEARS : String(stats.academicYear ?? ''))
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <label htmlFor="dashboard-academic-year" className="text-sm text-content-secondary">Ano letivo</label>
      <select id="dashboard-academic-year" value={selected} onChange={(event) => onChange(event.target.value)}
        className="min-h-9 rounded border border-border bg-canvas px-2 text-sm text-content-primary">
        {(stats.academicYears ?? []).map((year) => (
          <option key={year} value={String(year)}>{year}{year === stats.currentAcademicYear ? ' (vigente)' : ''}</option>
        ))}
        <option value={ALL_YEARS}>Todos os anos letivos</option>
      </select>
    </div>
  )
}

export default function DashboardStats() {
  const [year, setYear] = useState('')
  const { data: stats, error, isPending } = useQuery({ ...dashboardStatsForYearQueryOptions(year), placeholderData: keepPreviousData })

  if (error) {
    return (
      <p className="text-sm text-status-danger-content">
        {error instanceof ApiError ? error.message : 'Falha ao carregar estatísticas.'}
      </p>
    )
  }
  if (isPending || !stats) return <p className="text-sm text-content-muted">Carregando…</p>

  if (stats.total === 0) {
    return (
      <div className="space-y-4">
        <YearSelect stats={stats} value={year} onChange={setYear} />
        <div className="rounded border border-border bg-surface p-8 text-center text-sm text-content-muted">
          {typeof stats.academicYear === 'number'
            ? `Nenhuma prova de ${stats.academicYear} ainda. As de outros anos aparecem em "Todos os anos letivos".`
            : 'Nenhuma prova gerada ainda. Assim que você gerar a primeira, as estatísticas aparecem aqui.'}
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <YearSelect stats={stats} value={year} onChange={setYear} />
      <ManagementOverview stats={stats} />

      <ProductionComposition stats={stats} />
      <PedagogicalQuality stats={stats} />
    </div>
  )
}
