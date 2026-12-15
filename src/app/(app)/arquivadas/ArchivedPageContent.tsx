'use client'

import { useCallback, useState } from 'react'
import AcademicYearArchivePanel from './AcademicYearArchivePanel'
import ArchivedCollections from './ArchivedCollections'

// Liga o painel do ano à lista: arquivar ou desfazer o ano recarrega a lista,
// e restaurar uma prova na lista atualiza os números do painel. Sem isso, a
// lista só mostrava as provas recém-arquivadas depois de recarregar a página.
export default function ArchivedPageContent({ showYearPanel, defaultYear, currentUserId, isCoordenacao }: {
  showYearPanel: boolean
  defaultYear: number
  currentUserId: number | null
  isCoordenacao: boolean
}) {
  const [listVersion, setListVersion] = useState(0)
  const [panelVersion, setPanelVersion] = useState(0)
  const refreshList = useCallback(() => setListVersion((value) => value + 1), [])
  const refreshPanel = useCallback(() => setPanelVersion((value) => value + 1), [])

  return <>
    {showYearPanel && <div className="mt-6"><AcademicYearArchivePanel defaultYear={defaultYear} refreshKey={panelVersion} onChanged={refreshList} /></div>}
    <div className="mt-6">
      <ArchivedCollections currentUserId={currentUserId} isCoordenacao={isCoordenacao} refreshKey={listVersion}
        onArchiveChange={showYearPanel ? refreshPanel : undefined} />
    </div>
  </>
}
