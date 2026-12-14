import { NextRequest, NextResponse } from 'next/server'
import { and, asc, eq, inArray, isNotNull, ne } from 'drizzle-orm'
import { db } from '@/db/client'
import { examCorrections, recoveryRounds, recoveryStudents } from '@/db/schema'
import { isStaffSuperuser } from '@/lib/auth/roles'
import {
  assembleHarmohubNotas,
  postRecoveryNotesToHarmohub,
  type CorrectionForHarmohub,
  type RoundForHarmohub,
  type StudentForHarmohub,
} from '@/lib/recovery/harmohubRecovery'
import { RecoveryError } from '@/lib/recovery/recoveryService'
import { recoveryErrorResponse, recoveryViewer } from '@/lib/recovery/routeHelpers'

const HARMOHUB_BASE_URL = (process.env.HARMOHUB_BASE_URL ?? 'https://hub.colegioharmonia.com.br').replace(/\/+$/, '')

// Envia as notas de recuperação (correções revisadas) de um ano letivo inteiro
// para o Harmohub. Só coordenação/direção. `?anoLetivo=2026`.
//
// O receptor substitui o ano inteiro a cada envio, então mandamos tudo de uma
// vez (nunca lote a lote). O token sai só da variável de ambiente e não aparece
// em log nem na resposta.
export async function POST(request: NextRequest) {
  const access = await recoveryViewer()
  if ('error' in access) return access.error
  if (!isStaffSuperuser(access.viewer.role)) {
    return recoveryErrorResponse(new RecoveryError('Só a coordenação ou a direção envia as notas de recuperação para o Harmohub.', 403), 'sincronizar recuperação')
  }

  const anoLetivo = Number(request.nextUrl.searchParams.get('anoLetivo'))
  if (!Number.isInteger(anoLetivo) || anoLetivo < 2000 || anoLetivo > 2100) {
    return recoveryErrorResponse(new RecoveryError('Informe um ano letivo válido em ?anoLetivo=', 400), 'sincronizar recuperação')
  }

  const token = process.env.HARMOHUB_RECOVERY_AEE_TOKEN
  if (!token) {
    return recoveryErrorResponse(new RecoveryError('HARMOHUB_RECOVERY_AEE_TOKEN não configurado no ambiente da Prova TRI.', 500), 'sincronizar recuperação')
  }

  try {
    const rounds = await db
      .select({
        id: recoveryRounds.id,
        classroomCourseId: recoveryRounds.classroomCourseId,
        classLabel: recoveryRounds.classLabel,
        subject: recoveryRounds.subject,
        bimester: recoveryRounds.bimester,
        semester: recoveryRounds.semester,
      })
      .from(recoveryRounds)
      .where(eq(recoveryRounds.academicYear, anoLetivo))
      .orderBy(asc(recoveryRounds.id))

    const roundIds = rounds.map((round) => round.id)

    const students = roundIds.length
      ? await db
          .select({
            roundId: recoveryStudents.roundId,
            classroomStudentId: recoveryStudents.classroomStudentId,
            studentName: recoveryStudents.studentName,
            examId: recoveryStudents.examId,
          })
          .from(recoveryStudents)
          .where(
            and(
              inArray(recoveryStudents.roundId, roundIds),
              ne(recoveryStudents.status, 'removido'),
              isNotNull(recoveryStudents.examId),
            ),
          )
      : []

    const examIds = students.map((student) => student.examId).filter((id): id is number => id != null)

    const corrections = examIds.length
      ? await db
          .select({
            examId: examCorrections.examId,
            classroomStudentId: examCorrections.classroomStudentId,
            status: examCorrections.status,
            attendanceStatus: examCorrections.attendanceStatus,
            scoreResult: examCorrections.scoreResult,
            updatedAt: examCorrections.updatedAt,
          })
          .from(examCorrections)
          .where(inArray(examCorrections.examId, examIds))
      : []

    const { notas, resumo } = assembleHarmohubNotas({
      rounds: rounds as RoundForHarmohub[],
      students: students as StudentForHarmohub[],
      corrections: corrections as CorrectionForHarmohub[],
    })

    // Lista vazia seria recusada pelo Harmohub; aqui respondemos sem enviar e o
    // resumo deixa visível o que ainda falta revisar (por lote).
    if (notas.length === 0) {
      return NextResponse.json({ enviado: false, anoLetivo, motivo: 'Nenhuma correção em status revisado no ano.', resumo })
    }

    const result = await postRecoveryNotesToHarmohub({ anoLetivo, notas }, { baseUrl: HARMOHUB_BASE_URL, token })

    if (!result.ok) {
      return NextResponse.json(
        { enviado: false, anoLetivo, motivo: 'O Harmohub recusou o envio.', statusHarmohub: result.status, detalhe: result.body },
        { status: 502 },
      )
    }

    return NextResponse.json({ enviado: true, anoLetivo, totalNotas: notas.length, resumo })
  } catch (error) {
    return recoveryErrorResponse(error, 'sincronizar recuperação')
  }
}
