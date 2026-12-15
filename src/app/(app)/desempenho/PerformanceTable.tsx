'use client'

import Link from 'next/link'
import { createColumnHelper } from '@tanstack/react-table'
import { DataTable, type DataTableFeatures } from '@/components/ui/data-table'
import { formatPercent, segmentLabel } from './reportPrimitives'

// Tabelas das visões Turma, Coordenação e Escola. Ficam num chunk sob demanda:
// a biblioteca de tabelas (TanStack, ~15 KiB gzip) sai do carregamento inicial
// de /desempenho, que abre na visão geral, sem tabela.
export type ManagementRow = { key: string; segment: string; gradeYear: number | null; subject: string | null; average: number | null; uniqueStudents: number; uniqueExams: number; registeredExams: number; pendingExams: number; pendingCorrections: number; reviewedCorrections: number; evaluatedCorrections: number; incompleteCorrections: number }
export type ClassroomRow = { id: string; studentId: string | null; studentName: string; average: number | null; priority: string; assessments: number; evaluatedItems: number }

const classroomColumnHelper = createColumnHelper<DataTableFeatures, ClassroomRow>()
const classroomColumns = [
  classroomColumnHelper.accessor('studentName', { header: 'Aluno' }),
  classroomColumnHelper.accessor('average', { header: 'Desempenho', cell: ({ getValue }) => formatPercent(getValue()) }),
  classroomColumnHelper.accessor('priority', { header: 'Prioridade' }),
  classroomColumnHelper.accessor('assessments', { header: 'Avaliações' }),
  classroomColumnHelper.accessor('evaluatedItems', { header: 'Itens avaliados' }),
  classroomColumnHelper.display({ id: 'report', header: 'Relatório', enableSorting: false, cell: ({ row }) => <Link href={`/desempenho/relatorio?${row.original.studentId ? `studentId=${encodeURIComponent(row.original.studentId)}&` : ''}aluno=${encodeURIComponent(row.original.studentName)}`} className="inline-flex min-h-8 items-center rounded border border-border px-2 text-xs font-medium text-content-primary hover:bg-surface-subtle">Abrir</Link> }),
]

const managementColumnHelper = createColumnHelper<DataTableFeatures, ManagementRow>()
const coordinationColumns = [
  managementColumnHelper.accessor('segment', { header: 'Segmento', cell: ({ getValue }) => segmentLabel(getValue()) }),
  managementColumnHelper.accessor('gradeYear', { header: 'Série', cell: ({ getValue }) => getValue() ? `${getValue()}º ano` : '—' }),
  managementColumnHelper.accessor('subject', { header: 'Disciplina', cell: ({ getValue }) => getValue() ?? '—' }),
  managementColumnHelper.accessor('average', { header: 'Desempenho', cell: ({ getValue }) => formatPercent(getValue()) }),
  managementColumnHelper.accessor('uniqueStudents', { header: 'Alunos' }),
  managementColumnHelper.accessor('uniqueExams', { header: 'Avaliações revisadas' }),
  managementColumnHelper.accessor('pendingExams', { header: 'Avaliações aguardando revisão' }),
  managementColumnHelper.accessor('pendingCorrections', { header: 'Participações aguardando revisão' }),
  managementColumnHelper.accessor('evaluatedCorrections', { header: 'Participações avaliadas' }),
  managementColumnHelper.accessor('incompleteCorrections', { header: 'Incompletas' }),
]

const schoolColumns = [
  managementColumnHelper.accessor('segment', { header: 'Segmento', cell: ({ getValue }) => segmentLabel(getValue()) }),
  managementColumnHelper.accessor('average', { header: 'Desempenho', cell: ({ getValue }) => formatPercent(getValue()) }),
  managementColumnHelper.accessor('uniqueStudents', { header: 'Alunos com evidência' }),
  managementColumnHelper.accessor('uniqueExams', { header: 'Avaliações revisadas' }),
  managementColumnHelper.accessor('pendingExams', { header: 'Avaliações aguardando revisão' }),
  managementColumnHelper.accessor('pendingCorrections', { header: 'Participações aguardando revisão' }),
  managementColumnHelper.accessor('reviewedCorrections', { header: 'Participações revisadas' }),
  managementColumnHelper.accessor('evaluatedCorrections', { header: 'Participações avaliadas' }),
  managementColumnHelper.accessor('incompleteCorrections', { header: 'Incompletas' }),
]

type Props =
  | { kind: 'turma'; rows: ClassroomRow[] }
  | { kind: 'coordenacao' | 'escola'; rows: ManagementRow[] }

export default function PerformanceTable(props: Props) {
  if (props.kind === 'turma') return <DataTable className="mt-4" columns={classroomColumns} data={props.rows} searchableColumnId="studentName" searchPlaceholder="Filtrar alunos..." />
  if (props.kind === 'coordenacao') return <DataTable className="mt-4" columns={coordinationColumns} data={props.rows} searchableColumnId="subject" searchPlaceholder="Filtrar por disciplina..." />
  return <DataTable className="mt-4" columns={schoolColumns} data={props.rows} searchableColumnId="segment" searchPlaceholder="Filtrar por segmento..." />
}
