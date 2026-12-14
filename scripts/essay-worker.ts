/**
 * Worker da redação: transcreve e analisa as redações enfileiradas por
 * "Processar turma" e prepara a devolutiva em PDF de cada correção aprovada.
 * Pega só tarefas "processar_redacao" e "preparar_devolutiva" (FOR UPDATE SKIP
 * LOCKED permite várias instâncias). Cota de IA estourada ou provedor fora:
 * a tarefa volta para a fila e é retomada sozinha, sem gastar tentativa.
 */
import fs from 'node:fs'
import path from 'node:path'
import { sql } from 'drizzle-orm'
import { db } from '../src/db/client'
import { claimNextJob, completeJob, deferJobForAiBudget, deferJobForProvider, failJob, heartbeatJob, type ClaimedJob } from '../src/lib/queue/claim'
import { executeJob } from '../src/lib/queue/handlers'
import { AiBudgetExceededError, nextAiBudgetWindowStart } from '../src/lib/ai/operationBudget'
import { EssayTranscriptionError } from '../src/lib/essays/essayTranscription'
import { StructuredGenerationError } from '../src/lib/gemini/structuredRepair'

const POLL_MS = 2_000
const STALE_CHECK_MS = 5 * 60_000
const STALE_JOB_MINUTES = 10
const PROVIDER_RETRY_DELAY_MS = 5 * 60_000
const TEMPORARY = new Set(['rate_limited', 'provider_unavailable', 'provider_request_failed', 'timeout'])
let shuttingDown = false

function loadLocalEnvFile() {
  const envPath = path.resolve(process.cwd(), '.env.local')
  if (!fs.existsSync(envPath)) return
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const equalAt = trimmed.indexOf('=')
    if (equalAt <= 0) continue
    const key = trimmed.slice(0, equalAt).trim()
    if (process.env[key] === undefined) process.env[key] = trimmed.slice(equalAt + 1).trim().replace(/^['"]|['"]$/g, '')
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Só tarefas de redação travadas voltam para a fila: as de outros tipos são de outros workers. */
async function requeueStaleEssayJobs() {
  await db.execute(sql`
    UPDATE generation_jobs SET status = 'pendente', started_at = NULL
    WHERE job_type IN ('processar_redacao', 'preparar_devolutiva') AND status = 'gerando'
      AND coalesce(last_heartbeat_at, started_at) < now() - make_interval(mins => ${STALE_JOB_MINUTES})
  `)
}

function temporaryFailure(error: unknown) {
  if (error instanceof EssayTranscriptionError) return TEMPORARY.has(error.failureCode)
  if (error instanceof StructuredGenerationError) return TEMPORARY.has(error.failureCode)
  return false
}

async function runOnce(job: ClaimedJob) {
  const heartbeat = setInterval(() => { void heartbeatJob(job.id).catch(() => {}) }, 20_000)
  try {
    const result = await executeJob(job)
    await completeJob(job.id, { resultRef: result.resultRef })
    console.log(`[essay-worker] tarefa #${job.id} concluída: ${result.label}`)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (error instanceof AiBudgetExceededError) {
      const availableAt = nextAiBudgetWindowStart()
      await deferJobForAiBudget(job, availableAt, `Cota diária de IA atingida. Retoma sozinha após ${availableAt.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}.`)
      return
    }
    if (temporaryFailure(error)) {
      const availableAt = new Date(Date.now() + PROVIDER_RETRY_DELAY_MS)
      await deferJobForProvider(job, availableAt, `Provedor de IA indisponível. Nova tentativa após ${availableAt.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}.`)
      return
    }
    const status = await failJob(job, message)
    console.error(`[essay-worker] tarefa #${job.id} falhou (${status}): ${message.slice(0, 300)}`)
  } finally {
    clearInterval(heartbeat)
  }
}

async function main() {
  loadLocalEnvFile()
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL não configurado para o worker de redação.')
  console.log('[essay-worker] iniciado; aguardando redações')
  await requeueStaleEssayJobs()
  let lastStaleCheck = Date.now()
  while (!shuttingDown) {
    if (Date.now() - lastStaleCheck >= STALE_CHECK_MS) { lastStaleCheck = Date.now(); await requeueStaleEssayJobs() }
    const job = await claimNextJob(['processar_redacao', 'preparar_devolutiva'])
    if (!job) { await sleep(POLL_MS); continue }
    await runOnce(job)
  }
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { shuttingDown = true })
main().catch((error) => { console.error('[essay-worker] erro fatal:', error); process.exit(1) })
