import { NextRequest, NextResponse } from 'next/server'
import { and, eq, inArray } from 'drizzle-orm'
import { PDFDocument } from 'pdf-lib'
import { z } from 'zod'
import { auth } from '@/auth/auth'
import { db } from '@/db/client'
import { essayPrompts, essaySheets } from '@/db/schema'
import { essayPromptDraftSchema } from '@/lib/essays/essayPromptDraft'
import { currentUserByEmail, EssayStoreError, getEssayPrompt, listEssaySheets } from '@/lib/essays/essayPromptStore'
import { ESSAY_SHEET_LAYOUT, generateEssaySheetPdf } from '@/lib/essays/essaySheetPdf'
import { createPageQrPayload, createSheetTokenDigest, issuedSheetTokens, readSheetQrSigningKeys, SheetQrSigningConfigurationError } from '@/lib/scan-sheets/sheetQr'

export const runtime = 'nodejs'

const bodySchema = z.object({
  kind: z.enum(['turma', 'proposta']),
  includePrompt: z.boolean().default(true),
}).strict()

function gradeLabel(segment: string, gradeYear: number) {
  return segment === 'ensino-medio' ? `${gradeYear}ª série do Ensino Médio` : `${gradeYear}º ano`
}

function pdfResponse(bytes: Uint8Array, filename: string) {
  return new NextResponse(new Uint8Array(bytes).buffer, {
    status: 200,
    headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'private, no-store' },
  })
}

/**
 * Gera um PDF único da turma, pronto para imprimir: cada aluno com a proposta
 * (opcional) e a folha de escrita sozinha numa folha A4, com QR assinado.
 * Na primeira vez, marca as folhas como emitidas; depois, reemite os mesmos QR.
 */
export async function POST(req: NextRequest, props: { params: Promise<{ promptId: string }> }) {
  const session = await auth()
  if (!session?.user?.email) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })
  const promptId = Number((await props.params).promptId)
  if (!Number.isInteger(promptId)) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })
  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})))
  if (!parsed.success) return NextResponse.json({ error: 'Parâmetros inválidos' }, { status: 400 })

  let user, prompt
  try {
    user = await currentUserByEmail(session.user.email)
    prompt = await getEssayPrompt(user, promptId)
  } catch (error) {
    if (error instanceof EssayStoreError) return NextResponse.json({ error: error.message }, { status: error.status })
    throw error
  }
  const draft = essayPromptDraftSchema.parse(prompt.draft)
  const base = { draft, gradeLabel: gradeLabel(prompt.segment, prompt.gradeYear), bimester: prompt.bimester, academicYear: prompt.academicYear }

  if (parsed.data.kind === 'proposta') {
    return pdfResponse(await generateEssaySheetPdf({ ...base, includePrompt: true }), `proposta-redacao-${promptId}.pdf`)
  }

  let signingKeys
  try {
    signingKeys = readSheetQrSigningKeys()
  } catch (err) {
    if (err instanceof SheetQrSigningConfigurationError) return NextResponse.json({ error: 'A chave de assinatura dos QR não está configurada neste ambiente.' }, { status: 503 })
    throw err
  }

  const sheets = (await listEssaySheets(promptId)).filter((sheet) => sheet.status === 'pronta' || sheet.status === 'emitida')
  if (!sheets.length) return NextResponse.json({ error: 'Vincule uma turma e carregue os alunos antes de gerar as folhas.' }, { status: 409 })

  const merged = await PDFDocument.create()
  merged.setTitle(`Redação - ${base.gradeLabel}`)
  merged.setAuthor('Colégio Harmonia')
  const firstEmission: Array<{ id: number; tokenDigest: string }> = []
  for (const sheet of sheets) {
    let tokens = sheet.status === 'emitida'
      ? issuedSheetTokens({ publicId: sheet.publicId, pageCount: 1, layoutVersion: sheet.layoutVersion, tokenDigest: sheet.tokenDigest, signingKeys })
      : null
    if (!tokens) {
      if (sheet.status === 'emitida') return NextResponse.json({ error: 'Uma folha já emitida foi assinada com chave que não está mais configurada.' }, { status: 409 })
      tokens = [createPageQrPayload({ publicId: sheet.publicId, pageNumber: 1, layoutVersion: ESSAY_SHEET_LAYOUT }, signingKeys[0]!)]
      firstEmission.push({ id: sheet.id, tokenDigest: createSheetTokenDigest(tokens) })
    }
    const bytes = await generateEssaySheetPdf({ ...base, includePrompt: parsed.data.includePrompt, student: { name: sheet.studentNameSnapshot, publicId: sheet.publicId, qrToken: tokens[0]! } })
    const studentPdf = await PDFDocument.load(bytes)
    const pages = await merged.copyPages(studentPdf, studentPdf.getPageIndices())
    pages.forEach((page) => merged.addPage(page))
    // Próximo aluno começa numa folha física nova na impressão frente e verso.
    if (pages.length % 2 === 1) merged.addPage([pages[0]!.getWidth(), pages[0]!.getHeight()])
  }
  const bytes = await merged.save()

  if (firstEmission.length) {
    const emittedAt = new Date()
    await db.transaction(async (tx) => {
      for (const emission of firstEmission) {
        await tx.update(essaySheets).set({ status: 'emitida', tokenDigest: emission.tokenDigest, emittedAt, emittedBy: user.id })
          .where(and(eq(essaySheets.id, emission.id), eq(essaySheets.status, 'pronta')))
      }
      await tx.update(essayPrompts).set({ status: 'emitida', updatedAt: emittedAt }).where(and(eq(essayPrompts.id, promptId), inArray(essayPrompts.status, ['pronta'])))
    })
  }
  return pdfResponse(bytes, `redacao-turma-${promptId}.pdf`)
}
