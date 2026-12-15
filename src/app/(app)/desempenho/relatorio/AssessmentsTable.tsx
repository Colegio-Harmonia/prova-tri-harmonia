'use client'

import { createColumnHelper } from '@tanstack/react-table'
import { DataTable, type DataTableFeatures } from '@/components/ui/data-table'
import { formatOfficialScore, type OfficialScore } from '@/lib/scoring/officialScore'

// Tabela da aba Avaliações. Fica num chunk sob demanda: a tabela (TanStack)
// sai do carregamento inicial do relatório.
export type AssessmentRow = { examId: number; subject: string; period: string; grade: number; evaluatedItems: number; pendingItems: number; officialScore?: OfficialScore | null }

function formatPercent(score: number | null) {
  return score === null ? '—' : `${Math.round(score * 10)}%`
}

const assessmentColumnHelper = createColumnHelper<DataTableFeatures, AssessmentRow>()
const assessmentColumns = [
  assessmentColumnHelper.accessor('period', { header: 'Período' }),
  assessmentColumnHelper.accessor('subject', { header: 'Disciplina' }),
  assessmentColumnHelper.accessor('grade', { header: 'Desempenho', cell: ({ getValue }) => formatPercent(getValue()) }),
  assessmentColumnHelper.display({ id: 'officialScore', header: 'Nota oficial', enableSorting: false, cell: ({ row }) => formatOfficialScore(row.original.officialScore) }),
  assessmentColumnHelper.accessor('evaluatedItems', { header: 'Itens avaliados' }),
  assessmentColumnHelper.accessor('pendingItems', { header: 'Itens pendentes' }),
]

export default function AssessmentsTable({ data }: { data: AssessmentRow[] }) {
  return <DataTable className="mt-3" columns={assessmentColumns} data={data} searchableColumnId="subject" searchPlaceholder="Filtrar por disciplina..." />
}
