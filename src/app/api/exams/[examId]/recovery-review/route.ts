import { NextResponse } from 'next/server'
import { z } from 'zod'
import { approveNormalRecoveryReview } from '@/lib/recovery/normalReview'
import { parseId, recoveryErrorResponse, recoveryViewer } from '@/lib/recovery/routeHelpers'

export async function POST(req: Request, { params }: { params: Promise<{ examId: string }> }) {
  const access = await recoveryViewer()
  if ('error' in access) return access.error
  const parsed = z.object({ revision: z.string().regex(/^[a-f0-9]{32}$/) }).safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Versão de revisão inválida.' }, { status: 400 })
  try {
    await approveNormalRecoveryReview(parseId((await params).examId), parsed.data.revision, access.viewer)
    return NextResponse.json({ ok: true })
  } catch (error) {
    return recoveryErrorResponse(error, 'aprovar revisão de prova comum')
  }
}
