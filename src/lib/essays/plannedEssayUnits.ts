import { and, eq, inArray, lte } from 'drizzle-orm'
import { db } from '@/db/client'
import { curriculumPlanSkills, curriculumPlanUnits, curriculumPlanVersions, curriculumPlans } from '@/db/schema'
import { canonicalSubject } from '@/lib/curriculum/masteryData'
import type { EssaySegment, PlannedEssayUnit } from './essayRubric'

/** Assim como a geração de prova, a redação só usa planejamento aprovado ou encerrado. */
const OFFICIAL_STATUSES = ['aprovado', 'encerrado'] as const

type VersionRow = { planId: number; versionId: number; versionNumber: number }

/** Versão oficial mais recente de cada planejamento. */
export function pickOfficialVersions(rows: VersionRow[]): Set<number> {
  const best = new Map<number, VersionRow>()
  for (const row of rows) {
    const current = best.get(row.planId)
    if (!current || row.versionNumber > current.versionNumber) best.set(row.planId, row)
  }
  return new Set([...best.values()].map((row) => row.versionId))
}

/**
 * Unidades de Língua Portuguesa planejadas até o bimestre da proposta, no
 * ano letivo informado. "Português" e "Língua Portuguesa" são a mesma disciplina.
 */
export async function loadPlannedEssayUnits(scope: { academicYear: number; segment: EssaySegment; gradeYear: number; bimester: number }): Promise<PlannedEssayUnit[]> {
  const plans = await db.select({ id: curriculumPlans.id, subject: curriculumPlans.subject, bimester: curriculumPlans.bimester })
    .from(curriculumPlans)
    .where(and(
      eq(curriculumPlans.academicYear, scope.academicYear),
      eq(curriculumPlans.segment, scope.segment),
      eq(curriculumPlans.gradeYear, scope.gradeYear),
      lte(curriculumPlans.bimester, scope.bimester),
    ))
  const lpPlans = plans.filter((plan) => canonicalSubject(plan.subject) === 'portugues')
  if (!lpPlans.length) return []

  const versions = await db.select({ planId: curriculumPlanVersions.planId, versionId: curriculumPlanVersions.id, versionNumber: curriculumPlanVersions.versionNumber })
    .from(curriculumPlanVersions)
    .where(and(inArray(curriculumPlanVersions.planId, lpPlans.map((plan) => plan.id)), inArray(curriculumPlanVersions.status, [...OFFICIAL_STATUSES])))
  const officialVersionIds = [...pickOfficialVersions(versions)]
  if (!officialVersionIds.length) return []
  const bimesterByVersion = new Map(versions.map((version) => [version.versionId, lpPlans.find((plan) => plan.id === version.planId)!.bimester]))

  const rows = await db.select({
    unitId: curriculumPlanUnits.id,
    versionId: curriculumPlanUnits.versionId,
    position: curriculumPlanUnits.position,
    title: curriculumPlanUnits.title,
    enemSkills: curriculumPlanUnits.enemSkills,
    code: curriculumPlanSkills.code,
  }).from(curriculumPlanUnits)
    .leftJoin(curriculumPlanSkills, eq(curriculumPlanSkills.unitId, curriculumPlanUnits.id))
    .where(inArray(curriculumPlanUnits.versionId, officialVersionIds))

  const units = new Map<number, PlannedEssayUnit & { position: number }>()
  for (const row of rows) {
    let unit = units.get(row.unitId)
    if (!unit) {
      unit = { bimester: bimesterByVersion.get(row.versionId)!, unitTitle: row.title, skillCodes: [], enemSkills: row.enemSkills, position: row.position }
      units.set(row.unitId, unit)
    }
    if (row.code) unit.skillCodes.push(row.code)
  }
  return [...units.values()]
    .sort((a, b) => a.bimester - b.bimester || a.position - b.position)
    .map(({ position: _position, ...unit }) => unit)
}
