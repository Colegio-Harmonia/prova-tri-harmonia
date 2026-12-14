import { pendingRecoveryProposals, type RecoveryAeeItem } from '@/lib/recovery/aeeState'
import { presentAcervoQuestion } from '@/lib/exams/acervoPresentation'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getRound } from '@/lib/recovery/recoveryService'
import { changeRecoveryAee, loadRecoveryAee, RecoveryAeeError } from '@/lib/recovery/aeeService'
import { parseId, recoveryErrorResponse, recoveryViewer } from '@/lib/recovery/routeHelpers'

type Params = { params: Promise<{ roundId: string; studentId: string }> }
export const maxDuration = 300

const revision = z.number().int().positive()
const action = z.discriminatedUnion('action', [
  z.object({ action: z.literal('adaptar'), orientacao: z.string().trim().max(1000).optional() }),
  z.object({ action: z.literal('readaptar'), version: revision, number: revision, foco: z.enum(['alternativas', 'enunciado']).optional(), incluirImagem: z.boolean().optional(), comentario: z.string().trim().min(1).max(1000) }),
  z.object({ action: z.literal('propor_substituta'), version: revision, number: revision, source: z.enum(['ia', 'acervo']) }),
  z.object({ action: z.literal('aceitar'), version: revision, number: revision.optional() }),
  z.object({ action: z.literal('descartar'), version: revision, number: revision.optional() }),
  z.object({ action: z.literal('aprovar'), version: revision }),
])

async function execute(params: Params['params'], req: Request) {
  const access = await recoveryViewer()
  if ('error' in access) return access.error
  try {
    const { roundId, studentId } = await params
    const round = await getRound(parseId(roundId), access.viewer)
    const id = parseId(studentId)
    const examId = new URL(req.url).searchParams.get('examId')
    if (examId && (await loadRecoveryAee(round, id)).student.examId !== parseId(examId)) {
      throw new RecoveryAeeError('A prova foi substituída. Volte ao lote para abrir a versão atual.')
    }
    if (req.method === 'POST') {
      const input = action.safeParse(await req.json().catch(() => null))
      if (!input.success) return NextResponse.json({ error: 'Pedido de adaptação inválido.' }, { status: 400 })
      await changeRecoveryAee(round, id, input.data, access.viewer)
    }
    const { base, state } = await loadRecoveryAee(round, id)
    const presentItem = (item: RecoveryAeeItem) => ({
      question: presentAcervoQuestion(item.question), notes: item.notes,
    })
    return NextResponse.json({
      original: base.questions.map(presentAcervoQuestion),
      state: state && {
        ...state,
        items: state.items.map(presentItem),
        proposal: state.proposal && presentItem(state.proposal),
        proposals: pendingRecoveryProposals(state).map(presentItem),
      },
    }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    if (error instanceof RecoveryAeeError) return NextResponse.json({ error: error.message }, { status: error.status })
    return recoveryErrorResponse(error, 'revisão da adaptação AEE')
  }
}

export function GET(req: Request, { params }: Params) { return execute(params, req) }
export function POST(req: Request, { params }: Params) { return execute(params, req) }
