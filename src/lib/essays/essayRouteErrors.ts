import { NextResponse } from 'next/server'
import { AiBudgetExceededError } from '@/lib/ai/operationBudget'
import { aiFailureResponse } from '@/lib/ai/routeFailure'
import { EssayStoreError } from './essayPromptStore'
import { EssayScanConfigurationError } from './essayScanImport'
import { EssayTranscriptionError } from './essayTranscription'
import { ScanFileValidationError } from '@/lib/scan-ingest/scanFile'
import { SheetQrSigningConfigurationError } from '@/lib/scan-sheets/sheetQr'

/** Converte os erros conhecidos do módulo de redação em resposta da API. */
export function essayErrorResponse(error: unknown, aiInvalidMessage = 'A IA devolveu uma resposta que não passou na validação. Tente de novo.') {
  if (error instanceof EssayStoreError) return NextResponse.json({ error: error.message }, { status: error.status })
  if (error instanceof ScanFileValidationError) return NextResponse.json({ error: error.message }, { status: 400 })
  if (error instanceof EssayScanConfigurationError || error instanceof SheetQrSigningConfigurationError) return NextResponse.json({ error: error.message }, { status: 503 })
  if (error instanceof EssayTranscriptionError) return NextResponse.json({ error: error.message }, { status: error.failureCode.startsWith('provider_') ? 503 : 502 })
  if (error instanceof AiBudgetExceededError) return aiFailureResponse(error, aiInvalidMessage)
  return aiFailureResponse(error, aiInvalidMessage)
}
