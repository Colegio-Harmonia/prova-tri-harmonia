import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth/auth'
import { currentUserByEmail, getEssayPrompt } from '@/lib/essays/essayPromptStore'
import { essayErrorResponse } from '@/lib/essays/essayRouteErrors'
import { importEssayScan } from '@/lib/essays/essayScanImport'
import { MAX_SCAN_UPLOAD_BYTES } from '@/lib/scan-ingest/scanFile'

export const runtime = 'nodejs'
export const maxDuration = 300

// Importa o lote escaneado: cada página vai para o aluno pelo QR assinado.
export async function POST(req: NextRequest, props: { params: Promise<{ promptId: string }> }) {
  const session = await auth()
  if (!session?.user?.email) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })
  const promptId = Number((await props.params).promptId)
  if (!Number.isInteger(promptId)) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })
  const form = await req.formData().catch(() => null)
  const file = form?.get('file')
  if (!(file instanceof File)) return NextResponse.json({ error: 'Envie o arquivo do scan.' }, { status: 400 })
  if (file.size > MAX_SCAN_UPLOAD_BYTES) return NextResponse.json({ error: 'O scan ultrapassa o limite de 50 MB.' }, { status: 413 })
  try {
    const user = await currentUserByEmail(session.user.email)
    await getEssayPrompt(user, promptId)
    const results = await importEssayScan({ promptId, bytes: Buffer.from(await file.arrayBuffer()), userId: user.id })
    return NextResponse.json({ results })
  } catch (error) {
    return essayErrorResponse(error)
  }
}
