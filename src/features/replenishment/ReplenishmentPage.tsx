import { Activity, useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { Bookmark } from 'lucide-react'
import { commercePath } from '../../lib/commerce-channel'
import type { CartLine, PublicRestaurant } from '../../types/domain'
import type { AccountRequest } from '../account/api'
import { ListHeading, LoadError } from './ListControls'
import { ListEditor, type ListStart } from './ListEditor'
import { ListReview } from './ListReview'
import { SourceButtons, useListSources } from './ListSources'
import { WeeklySelection } from './WeeklySelection'
import { fromCartLine, inputSchema } from './items'
import { useReplenishment } from './useReplenishment'
import './replenishment.css'

type Props = {
  slug: string
  request: AccountRequest
  restaurant: PublicRestaurant
  initialItem?: CartLine
  onConsumeInitialItem?: () => void
}

function initialDraft(item: CartLine | undefined): ListStart | null {
  if (!item || typeof item.productName !== 'string' || !Array.isArray(item.selectedOptions)) return null
  if (!item.selectedOptions.every(option => typeof option?.id === 'string' && typeof option.name === 'string')) return null
  return inputSchema.safeParse([fromCartLine(item)]).success ? { initial: item } : null
}

export function ReplenishmentPage({ slug, request, restaurant, initialItem, onConsumeInitialItem }: Props) {
  const navigate = useNavigate()
  const list = useReplenishment()
  const [editor, setEditor] = useState<ListStart | null>(() => initialDraft(initialItem))
  const [visited, setVisited] = useState(false)
  const [mounted, setMounted] = useState(false)
  const sources = useListSources(request, list.ready && !list.disabled && (visited || !!editor || !list.rows.length))
  const savedScroll = useRef(0)
  const errorRef = useRef<HTMLDivElement>(null)
  const store = commercePath(slug, 'store')

  // The initial item may arrive before the account snapshot. Hidden Activity
  // children still render, so never seed an editor from a loading placeholder.
  useEffect(() => {
    if (list.ready) setMounted(true)
  }, [list.ready])

  useEffect(() => {
    if (initialItem) onConsumeInitialItem?.()
  }, [initialItem, onConsumeInitialItem])

  useEffect(() => {
    if (!list.busy && (list.error || list.changed || list.conflict)) {
      errorRef.current?.scrollIntoView?.({ block: 'nearest' })
    }
  }, [list.error, list.changed, list.conflict, list.busy])

  function changeView() {
    savedScroll.current = window.scrollY
    window.scrollTo?.({ top: 0, behavior: 'instant' })
  }

  function back() {
    setEditor(null)
    if (list.review) list.cancelReview()
    requestAnimationFrame(() => window.scrollTo?.({ top: savedScroll.current, behavior: 'instant' }))
  }

  function edit(start: ListStart) {
    changeView()
    setVisited(true)
    setEditor(start)
  }

  async function preview() {
    savedScroll.current = window.scrollY
    await list.preview()
    window.scrollTo?.({ top: 0, behavior: 'instant' })
  }

  async function apply() {
    if (await list.apply()) void navigate(store + '/carrito')
    else window.scrollTo?.({ top: 0, behavior: 'instant' })
  }

  if (list.disabled) return null
  return <div className="repl">
    {!list.ready && (list.loading ? <p className="repl-message" role="status">Actualizando tu lista…</p>
      : <LoadError error={list.error || 'No pudimos recuperar tu lista.'} retry={() => void list.reload()} busy={list.busy} />)}
    {list.ready && (list.error || list.notice) && <div ref={errorRef} className={`repl-message${list.error || list.changed ? ' is-warning' : ''}`}>
      <p role={list.error ? 'alert' : 'status'}>{list.error || list.notice}</p>
      {list.conflict && <>
        {editor && <p>Al volver a cargar, vas a descartar los cambios sin guardar en este equipo.</p>}
        <button className="repl-link" type="button" disabled={list.busy}
          onClick={() => void list.reload().then(reloaded => { if (reloaded) setEditor(null) })}>Volver a cargar</button>
      </>}
      {list.error && !list.conflict && !editor && <button className="repl-link" type="button" disabled={list.busy}
        onClick={() => void list.reload()}>Reintentar</button>}
    </div>}
    {editor && (list.ready || mounted) && <Activity mode={list.ready ? 'visible' : 'hidden'}>
      <ListEditor start={editor} list={list} restaurant={restaurant} sources={sources} close={back} />
    </Activity>}
    {!editor && list.review && <ListReview plan={list.review} busy={list.busy} cancel={back} apply={() => void apply()} />}
    {list.ready && !list.rows.length && !editor && <div className="repl-start">
      <ListHeading title="Mi lista de reposición" description="Guardá lo que solés comprar. Cada semana elegí qué te falta." />
      <SourceButtons sources={sources} choose={picker => edit({ picker })} />
      <div className="repl-message">
        <strong><Bookmark size={16} aria-hidden />También desde el catálogo</strong>
        <p>Abrí un producto y elegí «Guardar en mi lista». Podés cambiar la cantidad habitual cuando quieras.</p>
      </div>
      <Link className="repl-link" to={store}>Seguir comprando</Link>
    </div>}
    {!!list.rows.length && <Activity mode={!list.review && !editor && list.ready ? 'visible' : 'hidden'}>
      <WeeklySelection list={list} edit={category => edit(category === undefined ? {} : { picker: 'catalog', category })}
        preview={() => void preview()} />
    </Activity>}
  </div>
}
