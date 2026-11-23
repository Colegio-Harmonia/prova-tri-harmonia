import { Readable } from 'node:stream'
import { findOrCreateFolder, getDriveClient } from '@/lib/docs/driveClient'

export class EssayFeedbackDriveError extends Error {}

export function feedbackFileName(studentName: string, promptId: number) {
  return `Devolutiva de redação · ${studentName} · proposta ${promptId}.pdf`
}

export function driveViewUrl(fileId: string) {
  return `https://drive.google.com/file/d/${fileId}/view`
}

/**
 * O Drive compartilhado da escola dá leitura a todo o domínio, e os arquivos
 * herdam isso: sem esta trava, qualquer aluno abriria a devolutiva de outro.
 * "Acesso limitado" corta a herança; ficam o aluno, a professora e os
 * gestores do Drive compartilhado.
 */
async function ensureLimitedAccess(drive: ReturnType<typeof getDriveClient>, folderId: string) {
  const { data } = await drive.files.get({ fileId: folderId, fields: 'inheritedPermissionsDisabled', supportsAllDrives: true })
  if (data.inheritedPermissionsDisabled) return
  await drive.files.update({ fileId: folderId, supportsAllDrives: true, requestBody: { inheritedPermissionsDisabled: true } as never })
}

/**
 * Envia (ou atualiza) a devolutiva no Drive da escola e compartilha só com o
 * aluno, sem e-mail de aviso do Drive. Um arquivo por redação: relançar
 * atualiza o conteúdo, sem duplicar.
 */
export async function upsertFeedbackFile(params: { promptId: number; studentName: string; studentEmail: string; teacherEmail?: string | null; pdf: Uint8Array; existingFileId: string | null }) {
  const root = process.env.DRIVE_ROOT_FOLDER_ID
  if (!root) throw new EssayFeedbackDriveError('DRIVE_ROOT_FOLDER_ID não configurado.')
  const drive = getDriveClient()
  const media = { mimeType: 'application/pdf', body: Readable.from(Buffer.from(params.pdf)) }
  let fileId = params.existingFileId
  if (fileId) {
    await drive.files.update({ fileId, media, supportsAllDrives: true })
  } else {
    const feedbackRoot = await findOrCreateFolder(drive, 'Redação - devolutivas', root)
    await ensureLimitedAccess(drive, feedbackRoot)
    const folder = await findOrCreateFolder(drive, `Proposta ${params.promptId}`, feedbackRoot)
    const { data } = await drive.files.create({
      requestBody: { name: feedbackFileName(params.studentName, params.promptId), mimeType: 'application/pdf', parents: [folder], appProperties: { provenance: 'prova-tri-redacao', promptId: String(params.promptId) } },
      media,
      fields: 'id',
      supportsAllDrives: true,
    })
    if (!data.id) throw new EssayFeedbackDriveError('O Drive não retornou o identificador da devolutiva.')
    fileId = data.id
  }
  // O Classroom converte o link do Drive em anexo de arquivo e exige que quem
  // anexa (a professora) também enxergue o arquivo; o aluno precisa ler.
  const readers = [params.studentEmail, params.teacherEmail].filter((email): email is string => Boolean(email))
  for (const emailAddress of readers) {
    await drive.permissions.create({
      fileId,
      requestBody: { role: 'reader', type: 'user', emailAddress },
      sendNotificationEmail: false,
      supportsAllDrives: true,
    })
  }
  return fileId
}
