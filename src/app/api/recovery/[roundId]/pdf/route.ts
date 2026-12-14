import { renderIndividualRecoveryPdf, renderRecoveryPdf } from '@/lib/recovery/renderRecoveryPdf'
import { NextRequest, NextResponse } from 'next/server'
import { getRound } from '@/lib/recovery/recoveryService'
import { parseId, recoveryErrorResponse, recoveryViewer } from '@/lib/recovery/routeHelpers'

export const maxDuration = 300

// PDF único da sala: provas (ou gabaritos) de todos os alunos do lote, em
// ordem alfabética, com o nome carimbado em cada página. No PDF das provas,
// cada prova vem seguida do cartão-resposta com QR do aluno. Baixar as provas
// marca o lote como impresso.
export async function GET(req: NextRequest, { params }: { params: Promise<{ roundId: string }> }) {
  const access = await recoveryViewer()
  if ('error' in access) return access.error
  const doc = req.nextUrl.searchParams.get('doc') === 'gabarito' ? 'gabarito' : 'prova'
  try {
    const round = await getRound(parseId((await params).roundId), access.viewer)
    const individual = req.nextUrl.searchParams.get('examId')
    const examId = individual === null ? null : parseId(individual)
    const pdf = examId === null
      ? await renderRecoveryPdf(round, access.viewer, doc)
      : await renderIndividualRecoveryPdf(round, access.viewer, examId)
    const fileName = (examId === null
      ? `recuperacao-${doc}-${round.classLabel}-${round.subject}`
      : `recuperacao-${examId}-prova-e-gabarito`).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()
    return new NextResponse(Buffer.from(pdf), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${fileName}.pdf"`, 'Cache-Control': 'no-store' } })
  } catch (error) {
    return recoveryErrorResponse(error, 'PDF da sala')
  }
}
