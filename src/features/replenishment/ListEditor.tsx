import { ArrowLeft, Bookmark, Pencil, Undo2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { cartProductName } from '../../lib/catalog-presentation'
import { currentProductPrice } from '../../lib/money'
import type { CartLine, PublicProduct, PublicRestaurant } from '../../types/domain'
import { ABSOLUTE_MAX_UNITS } from '../cart/cartOrderLimits'
import { repeatLine } from '../checkout/repeat-order'
import { fetchPublicCatalogGroup, fetchPublicProductsByIds } from '../public-menu/api'
import { ProductDialog } from '../public-menu/ProductDialog'
import { CatalogPicker } from './CatalogPicker'
import { byCategory, ListHeading, listMoney, ListQuantity, ProductIdentity, type ListState } from './ListControls'
import { HistoryPicker, SourceButtons, type useListSources } from './ListSources'
import { fromCartLine, listItemKey, MAX_LIST_ITEMS, type ListItem } from './items'

export type Picker = 'catalog' | 'orders' | 'habits'
export type ListStart = { picker?: Picker; category?: string; initial?: CartLine }

type Entry = {
  item: ListItem
  name: string
  product: PublicProduct | undefined
  optionNames: string[]
  removed?: boolean
}

type Config = { product: PublicProduct; variants: PublicProduct[]; now: Date; editing?: CartLine }

function entryFromLine(line: CartLine, product?: PublicProduct): Entry {
  return {
    item: fromCartLine(line), product,
    name: product ? cartProductName(product) : line.productName,
    optionNames: line.selectedOptions.map(option => option.name),
  }
}

function initialDraft(list: ListState, initial?: CartLine) {
  const entries: Entry[] = list.rows.map(({ item, name, product, optionNames }) => ({ item, name, product, optionNames }))
  if (!initial) return entries
  const candidate = entryFromLine(initial)
  if (!entries.some(entry => listItemKey(entry.item) === listItemKey(candidate.item))) entries.unshift(candidate)
  return entries
}

export function ListEditor({ list, restaurant, sources, start, close }: {
  list: ListState
  restaurant: PublicRestaurant
  sources: ReturnType<typeof useListSources>
  start: ListStart
  close: () => void
}) {
  const [version] = useState(list.version)
  const [entries, setEntries] = useState(() => initialDraft(list, start.initial))
  const [picker, setPicker] = useState(start.picker)
  const [config, setConfig] = useState<Config>()
  const [finding, setFinding] = useState(false)
  const [message, setMessage] = useState('')
  const initialKey = start.initial && listItemKey(fromCartLine(start.initial))
  const [focus, setFocus] = useState<string | undefined>(initialKey)
  const [highlighted, setHighlighted] = useState<string | undefined>(initialKey)
  const [error, setError] = useState('')
  const nodes = useRef(new Map<string, HTMLLIElement>())
  const { slug } = restaurant
  const { categories, serverNow: now, busy, conflict } = list
  const money = listMoney(list.plan)
  const current = entries.filter(entry => !entry.removed).map(entry => entry.item)
  const over = current.length > MAX_LIST_ITEMS
  const duplicate = initialKey && list.rows.some(row => row.key === initialKey)
  const stale = version !== list.version
  const blocked = busy || finding || conflict || stale

  useEffect(() => {
    const initial = start.initial
    if (!initial || duplicate) return
    let active = true
    void fetchPublicProductsByIds(slug, [initial.productId], 'store').then(({ products }) => {
      const product = products.find(candidate => candidate.id === initial.productId)
      if (!active) return
      if (!product) {
        setError('Este producto ya no se publica. Quitalo o buscá otra opción.')
        return
      }
      setEntries(previous => previous.map(entry => listItemKey(entry.item) === initialKey
        ? { ...entry, product, name: cartProductName(product) } : entry))
    }).catch(() => { if (active) setError('No pudimos actualizar la ficha. Volvé a buscar el producto.') })
    return () => { active = false }
  }, [slug, start.initial, duplicate, initialKey])

  useEffect(() => {
    if (picker || !focus) return
    const node = nodes.current.get(focus)
    if (!node) return
    node.focus({ preventScroll: true })
    node.scrollIntoView?.({ block: 'nearest' })
    setFocus(undefined)
  }, [focus, picker])

  function update(key: string, change: (entry: Entry) => Entry) {
    setEntries(records => records.map(entry => listItemKey(entry.item) === key ? change(entry) : entry))
    setMessage('')
    setError('')
  }

  function include(incoming: Entry[], replacing?: string) {
    const first = incoming[0]
    if (!first) return
    const key = listItemKey(first.item)
    const next = new Map(entries.map(row => [listItemKey(row.item), row]))
    const exists = next.has(key) && key !== replacing && !next.get(key)?.removed
    if (replacing && replacing !== key && !exists) next.delete(replacing)
    for (const entry of incoming) {
      const id = listItemKey(entry.item)
      if (replacing === id || !next.has(id) || next.get(id)?.removed) next.set(id, entry)
    }
    setEntries([...next.values()])
    setMessage(exists ? 'Ya estaba en tu lista. Conservamos su cantidad habitual.' : 'Revisá las cantidades y guardá los cambios.')
    setError('')
    setConfig(undefined)
    setPicker(undefined)
    setHighlighted(key)
    setFocus(key)
  }

  async function configure(entry: Entry) {
    const { product } = entry
    if (!product) return
    setFinding(true)
    setError('')
    try {
      const variants = product.family ? (await fetchPublicCatalogGroup(slug, product.family.id, 'store')).group.variants : [product]
      const line = repeatLine({ ...entry.item, name: entry.name, lineTotalCents: 0 }, product, now)
      // Preserve removed option IDs until the buyer explicitly clears them.
      const missing = entry.item.optionIds.filter(id => !line.selectedOptions.some(option => option.id === id))
      for (const id of missing) {
        line.selectedOptions.push({ id, groupName: '', name: 'Opción anterior', priceDeltaCents: 0 })
      }
      setConfig({ product, variants, now, editing: line })
    } catch {
      setError('No pudimos consultar las variantes. Volvé a intentarlo.')
    } finally {
      setFinding(false)
    }
  }

  function save() {
    if (blocked || over) return
    void list.save(current).then(saved => { if (saved) close() })
  }

  const grouped = byCategory(entries.map(entry => ({
    ...entry, category: categories.find(category => category.id === entry.product?.categoryId) ?? null,
  })), categories)

  return <>
    <ListHeading title="Editar lista" description="Guardá las cantidades que solés pedir. Lo que elegiste para hoy se conserva.">
      <button type="button" className="repl-link" disabled={busy} onClick={close}>Cancelar</button>
    </ListHeading>
    {stale && <p role="alert" className="repl-message is-warning">Tu lista cambió en otro equipo. Cancelá para consultar la versión actual.</p>}
    <div className="repl-layout">
      <div className="repl-body">
        <fieldset className="repl-editor" disabled={blocked}>
          <legend className="sr-only">Productos habituales</legend>
          {picker ? <div className="repl-card repl-picker">
            <button type="button" className="repl-link" onClick={() => setPicker(undefined)}><ArrowLeft size={16} aria-hidden />Volver a la edición</button>
            {picker === 'catalog' ? <CatalogPicker restaurant={restaurant} now={now} category={start.category ?? ''}
              choose={(product, variants, time) => setConfig({ product, variants, now: time })} />
              : <HistoryPicker sources={sources} kind={picker} slug={slug} current={current} now={now}
                add={items => include(items.map(({ item, product }) => entryFromLine(repeatLine({ ...item, name: product.name, lineTotalCents: 0 }, product, now), product)))} />}
          </div> : <>
            <SourceButtons compact sources={sources} choose={source => { setPicker(source); setError(''); setMessage('') }} />
            {error && <p className="repl-message is-warning" role="alert">{error}</p>}
            {(message || start.initial) && <p role="status" className="repl-message">
              {message || (duplicate ? 'Ya estaba en tu lista. Conservamos su cantidad habitual.' : 'Confirmá la cantidad habitual y guardá los cambios.')}
            </p>}
            {grouped.map(group => <section key={group[0]!.category?.id ?? 'unknown'}>
              <h2>{group[0]!.category?.name ?? 'Otros productos'}</h2>
              <ul className="repl-stack">{group.map(entry => {
                const { item, product, name, removed } = entry
                const key = listItemKey(item)
                const weekly = list.selection[key]
                return <li className={`repl-card repl-edit-item${key === highlighted ? ' is-highlighted' : ''}`} key={key}
                  tabIndex={-1} ref={node => { if (node) nodes.current.set(key, node); else nodes.current.delete(key) }}>
                  {removed ? <div className="repl-between">
                    <span>{name} · Quitado</span>
                    <button className="repl-link" type="button" onClick={() => update(key, row => ({ ...row, removed: false }))}>
                      <Undo2 size={16} aria-hidden />Deshacer
                    </button>
                  </div> : <>
                    <ProductIdentity product={product} name={name} options={entry.optionNames}>
                      {!product ? <small>Sin ficha actual</small> : !product.available ? <small>Sin disponibilidad hoy</small>
                        : <small>{money(currentProductPrice(product, now))} por unidad</small>}
                    </ProductIdentity>
                    <div className="repl-between">
                      <span>Cantidad habitual</span>
                      {product ? <ListQuantity label={`Cantidad habitual de ${name}`} quantity={item.quantity}
                        onChange={quantity => update(key, row => ({ ...row, item: { ...row.item, quantity } }))} /> : <strong>{item.quantity}</strong>}
                    </div>
                    {!!weekly && weekly !== item.quantity && <small>Para hoy elegiste {weekly}. Se conserva esa cantidad.</small>}
                    <div className="repl-between">
                      <button className="repl-link repl-remove" type="button" aria-label={`Quitar ${name} de la lista`}
                        onClick={() => update(key, row => ({ ...row, removed: true }))}>Quitar de la lista</button>
                      {product && (product.family || product.optionGroups.length > 0 || item.optionIds.length > 0) &&
                        <button className="repl-link" type="button" onClick={() => void configure(entry)}><Pencil size={15} aria-hidden />Opciones</button>}
                    </div>
                  </>}
                </li>
              })}</ul>
            </section>)}
          </>}
        </fieldset>
      </div>
      {!picker && <aside className="repl-summary">
        <h2>Mi lista</h2>
        <div className="repl-between repl-summary-line" role="status">
          <span>{current.length} de {MAX_LIST_ITEMS} productos</span>
          {over && <strong className="repl-warning">Quitá {current.length - MAX_LIST_ITEMS} para guardar.</strong>}
          {!current.length && !!entries.length && <span>La lista quedará vacía.</span>}
        </div>
        <button className="repl-primary" type="button" disabled={blocked || over || !entries.length} onClick={save}>
          <Bookmark size={17} aria-hidden />{busy ? 'Guardando…' : 'Guardar cambios'}
        </button>
      </aside>}
    </div>
    {config && <ProductDialog product={config.product} variants={config.variants} restaurant={restaurant} forList maxQuantity={ABSOLUTE_MAX_UNITS} now={config.now}
      {...(config.editing && { initialLine: config.editing })} onClose={() => setConfig(undefined)}
      onAdd={line => include([entryFromLine(line, config.variants.find(product => product.id === line.productId))],
        config.editing && listItemKey(fromCartLine(config.editing)))} />}
  </>
}
