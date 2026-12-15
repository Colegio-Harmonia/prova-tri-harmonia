'use client'

import { useRef, useState, type KeyboardEvent } from 'react'
import type { ExamKind } from '@/db/schema'
import StatusList from '../status/StatusList'

// Arquivadas por tipo de avaliação. A lista e as permissões são as mesmas de
// cada tipo (professor vê só o que é dele). Recuperação fica só para consulta:
// quando uma prova é substituída, a anterior é arquivada pela própria
// recuperação, e restaurá-la deixaria duas versões ativas para o aluno.
export const ARCHIVED_COLLECTIONS = [
  { kind: 'prova', label: 'Provas', collection: 'provas', singular: 'prova', allowRestore: true },
  { kind: 'atividade', label: 'Atividades', collection: 'atividades', singular: 'atividade', allowRestore: true },
  { kind: 'reforco_enem', label: 'Reforço ENEM', collection: 'reforços ENEM', singular: 'reforço ENEM', allowRestore: true },
  { kind: 'recuperacao', label: 'Recuperação', collection: 'provas de recuperação', singular: 'prova de recuperação', allowRestore: false },
] as const satisfies ReadonlyArray<{ kind: ExamKind; label: string; collection: string; singular: string; allowRestore: boolean }>

type ArchivedKind = (typeof ARCHIVED_COLLECTIONS)[number]['kind']

export default function ArchivedCollections({ currentUserId, isCoordenacao, refreshKey = 0, onArchiveChange }: {
  currentUserId: number | null
  isCoordenacao: boolean
  /** Muda quando o ano é arquivado ou desfeito no painel acima: a lista recarrega. */
  refreshKey?: number
  /** Uma prova foi arquivada ou restaurada na lista: o painel do ano recarrega. */
  onArchiveChange?: () => void
}) {
  const [kind, setKind] = useState<ArchivedKind>('prova')
  const refs = useRef<Array<HTMLButtonElement | null>>([])
  const active = ARCHIVED_COLLECTIONS.find((item) => item.kind === kind)!

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = ARCHIVED_COLLECTIONS.length - 1
    const target = event.key === 'ArrowRight' ? (index === last ? 0 : index + 1)
      : event.key === 'ArrowLeft' ? (index === 0 ? last : index - 1)
      : event.key === 'Home' ? 0 : event.key === 'End' ? last : null
    if (target === null) return
    event.preventDefault()
    setKind(ARCHIVED_COLLECTIONS[target].kind)
    refs.current[target]?.focus()
  }

  return <div>
    <div role="tablist" aria-label="Tipo de avaliação arquivada" className="flex gap-1 overflow-x-auto border-b border-border">
      {ARCHIVED_COLLECTIONS.map((item, index) => {
        const selected = item.kind === kind
        return <button key={item.kind} ref={(node) => { refs.current[index] = node }} type="button" role="tab" id={`arquivadas-${item.kind}`} aria-selected={selected} aria-controls="arquivadas-lista" tabIndex={selected ? 0 : -1}
          onClick={() => setKind(item.kind)} onKeyDown={(event) => onKeyDown(event, index)}
          className={`min-h-10 whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium ${selected ? 'border-harmonia-green text-content-primary' : 'border-transparent text-content-secondary hover:text-content-primary'}`}>{item.label}</button>
      })}
    </div>
    <div role="tabpanel" id="arquivadas-lista" aria-labelledby={`arquivadas-${kind}`} className="mt-4">
      {!active.allowRestore && <p className="mb-4 rounded border border-border bg-surface-subtle p-3 text-sm text-content-secondary">Prova de recuperação arquivada fica só para consulta. Quando a prova de um aluno é trocada, a anterior é arquivada pela própria recuperação; para trocar de novo, use a tela da recuperação.</p>}
      {/* key: trocar de tipo recomeça a lista (filtros e página são de cada tipo). */}
      <StatusList key={kind} currentUserId={currentUserId} isCoordenacao={isCoordenacao} examKind={kind} archivedOnly allowRestore={active.allowRestore}
        collectionLabel={active.collection} singularLabel={active.singular} refreshKey={refreshKey} onArchiveChange={onArchiveChange} />
    </div>
  </div>
}
