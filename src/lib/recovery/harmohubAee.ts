import { z } from 'zod'
import { orientacoesDaDinamicaFamiliar } from './orientacoesDaDinamicaFamiliar'
import type { AdaptationProfileId } from '@/db/schema'

const state = z.enum(['aee', 'comum', 'verificar'])
const aeeResponse = z.object({ alunos: z.array(z.object({
  id: z.string(), estado: state, cids: z.array(z.string()).optional(),
  orientacoes: z.array(z.string()).optional(),
  dinamica_familiar: z.string().nullish(),
})) })
export type AeeStatus = z.infer<typeof state>
export type AeeIdentity = { classroomStudentId: string; name: string }

async function consultar(alunos: AeeIdentity[], incluirOrientacoes: boolean) {
  const url = process.env.HARMOHUB_RECOVERY_AEE_URL
  const token = process.env.HARMOHUB_RECOVERY_AEE_TOKEN
  if (!url || !token) throw new Error('Integração AEE indisponível.')
  const response = await fetch(url, {
    method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12_000),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ incluirOrientacoes, alunos: alunos.map(({ classroomStudentId, name }) => ({ id: classroomStudentId, nome: name })) }),
  })
  if (!response.ok) throw new Error('Não foi possível verificar o AEE no Harmohub.')
  return aeeResponse.parse(await response.json()).alunos
}

export async function consultarSituacoesAee(alunos: AeeIdentity[]) {
  const resultados = new Map<string, AeeStatus>()
  for (let offset = 0; offset < alunos.length; offset += 100) {
    const grupo = alunos.slice(offset, offset + 100)
    const consulta = await consultar(grupo, false).catch(() => [])
    grupo.forEach(aluno => resultados.set(aluno.classroomStudentId,
      consulta.find(item => item.id === aluno.classroomStudentId)?.estado ?? 'verificar'))
  }
  return resultados
}

export async function consultarOrientacoesAee(aluno: AeeIdentity) {
  const [resultado] = await consultar([aluno], true)
  if (resultado?.id !== aluno.classroomStudentId || resultado.estado !== 'aee') return null
  const perfis = new Set<AdaptationProfileId>()
  let precisaOrientacao = false
  for (const cid of resultado.cids ?? []) {
    if (/^(F84|6A02)(?:\.|$)/.test(cid)) perfis.add('tea')
    else if (/^(F90|6A05)(?:\.|$)/.test(cid)) perfis.add('tdah')
    else if (/^(F81\.2|6A03\.2)(?:\.|$)/.test(cid)) perfis.add('discalculia')
    else if (/^(H54|9D90)(?:\.|$)/.test(cid)) perfis.add('baixa_visao')
    else precisaOrientacao = true
  }
  const orientacoes = resultado.orientacoes ?? []
  return { orientacoesFamiliares: orientacoesDaDinamicaFamiliar(resultado.dinamica_familiar), cids: resultado.cids ?? [], perfis: [...perfis], orientacoes, precisaOrientacao: precisaOrientacao || (!perfis.size && !orientacoes.length) }
}
