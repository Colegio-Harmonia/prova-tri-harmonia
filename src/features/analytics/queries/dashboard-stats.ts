import { queryOptions } from '@tanstack/react-query'
import { apiRequest } from '@/lib/api/client'
import type { DashboardStats } from '@/features/analytics/types/dashboard'

export type { DashboardStats } from '@/features/analytics/types/dashboard'

export const dashboardStatsQueryKey = ['stats', 'dashboard'] as const

export const dashboardStatsQueryOptions = queryOptions({
  queryKey: dashboardStatsQueryKey,
  queryFn: () => apiRequest<DashboardStats>('/api/stats/dashboard'),
})

/**
 * Ano escolhido no painel (um ano ou `todos`). Vazio é o padrão acima: o
 * servidor responde com o ano letivo vigente.
 */
export function dashboardStatsForYearQueryOptions(academicYear: string) {
  const queryKey: readonly string[] = academicYear ? [...dashboardStatsQueryKey, academicYear] : dashboardStatsQueryKey
  return queryOptions({
    queryKey,
    queryFn: () => apiRequest<DashboardStats>(academicYear
      ? `/api/stats/dashboard?academicYear=${encodeURIComponent(academicYear)}`
      : '/api/stats/dashboard'),
  })
}
