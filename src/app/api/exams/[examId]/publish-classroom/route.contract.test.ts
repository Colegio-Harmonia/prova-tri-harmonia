import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  authorizeExamAccess: vi.fn(),
  findSync: vi.fn(),
  listMyCourses: vi.fn(),
  exportDocAsPdf: vi.fn(),
  createCourseWorkWithMaterial: vi.fn(),
}))

vi.mock('@/auth/auth', () => ({ auth: mocks.auth }))
vi.mock('@/lib/exams/authorizeExamAccess', () => ({ authorizeExamAccess: mocks.authorizeExamAccess }))
vi.mock('@/db/client', () => ({
  db: { query: { activityClassroomSyncs: { findFirst: mocks.findSync } }, execute: vi.fn().mockResolvedValue([]), update: vi.fn() },
}))
vi.mock('@/lib/docs/exportPdf', () => ({ exportDocAsPdf: mocks.exportDocAsPdf }))
vi.mock('@/lib/classroom/classroomClient', () => ({
  createCourseWorkWithLinkMaterial: vi.fn(),
  createCourseWorkWithMaterial: mocks.createCourseWorkWithMaterial,
  deleteCourseWork: vi.fn(),
  isInsufficientScopeError: vi.fn(),
  listMyCourses: mocks.listMyCourses,
  summarizeClassroomApiError: vi.fn(),
}))

import { POST } from './route'

const activity = {
  id: 75,
  examKind: 'atividade',
  status: 'aprovado',
  provaDocId: 'doc-1',
  classroomCourseId: 'course-1',
  classroomCourseWorkId: null,
  assignedTo: 9,
  subject: 'Ciências',
  gradeYear: 9,
  generationPayload: { metadata: { activity: { bnccCodes: ['EF08CI08'] } }, questions: [] },
}

function request() {
  return new NextRequest('http://test.local/api/exams/75/publish-classroom', { method: 'POST', body: JSON.stringify({}) })
}

// Desde 14/12/2026 a atividade FI/FII é impressa com cartão-resposta: o
// Classroom recebe só a nota, lançada na tela de correção.
describe('publicação de atividade no Classroom', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.auth.mockResolvedValue({ user: { email: 'coordenacao@colegioharmonia.com.br' }, googleAccessToken: 'token' })
    mocks.authorizeExamAccess.mockResolvedValue({ currentUser: { id: 1 }, exam: activity })
  })

  it('não cria Google Forms para atividade nova', async () => {
    mocks.findSync.mockResolvedValue(undefined)
    const response = (await POST(request(), { params: Promise.resolve({ examId: '75' }) }))!

    expect(response.status).toBe(422)
    await expect(response.json()).resolves.toMatchObject({ error: expect.stringContaining('cartão-resposta') })
    expect(mocks.listMyCourses).not.toHaveBeenCalled()
    expect(mocks.exportDocAsPdf).not.toHaveBeenCalled()
    expect(mocks.createCourseWorkWithMaterial).not.toHaveBeenCalled()
  })

  it('atividade já publicada no Forms continua abrindo o próprio Form', async () => {
    mocks.findSync.mockResolvedValue({ formId: 'form-9', courseWorkId: 'cw-9' })
    const response = (await POST(request(), { params: Promise.resolve({ examId: '75' }) }))!

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ courseWorkId: 'cw-9', formEditUrl: 'https://docs.google.com/forms/d/form-9/edit', alreadyPublished: true })
    expect(mocks.listMyCourses).not.toHaveBeenCalled()
  })
})
