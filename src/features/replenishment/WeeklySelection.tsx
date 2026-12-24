import { AlertCircle, ArrowRight, ChevronDown, Pencil } from 'lucide-react'
import { useMemo, useState } from 'react'
import { MAX_ORDER_LINES, MAX_ORDER_UNITS } from '../cart/cartOrderLimits'
import { byCategory, difference, ListHeading, listMoney, ListQuantity, ListSearch, ProductIdentity, type ListState } from './ListControls'
import type { ListRow } from './plan'

type Filter = 'all' | 'picked' | 'changes' | 'new'
type Props = {
  list: ListState
  edit: (category?: string) => void
  preview: () => void
}

function normalize(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('es').trim()
}

function changed(row: ListRow) {
  return !!row.issue || row.priceChanged || (row.cap !== null && row.cap < row.target)
}

function SelectionRow({ row, checked, money, setTarget, alternatives }: {
  row: ListRow
  checked: boolean
  money: (value: number) => string
  setTarget: ListState['setTarget']
  alternatives: () => void
}) {
  const { item, key, name, product, issue, inCart, added, target, total } = row
  const update = (quantity: number) => setTarget(key, quantity)
  const limited = row.cap !== null && row.cap < target
  return <li className={`repl-row${checked ? ' is-selected' : ''}${issue || limited ? ' has-issue' : ''}`}>
    <label className="repl-choice">
      {issue && !checked ? <span className="repl-check"><AlertCircle size={19} aria-label="Revisar" /></span>
        : <span className="repl-check"><input type="checkbox" checked={checked} aria-label={`Elegir ${name}`}
          onChange={() => setTarget(key, checked ? null : item.quantity)} /></span>}
      <ProductIdentity name={name} product={product} options={row.optionNames}>
        {issue ? <small className="repl-warning">{issue}</small>
          : <>
            {total !== null && <span className="repl-price">{target} por {money(total)}</span>}
            {row.offer && <small className="repl-offer">{row.offer}</small>}
            {row.priceChanged && <small>Al guardar, {item.quantity} por {money(row.previousTotal)}</small>}
          </>}
      </ProductIdentity>
    </label>
    <div className="repl-row-actions">
      {issue
        ? <><small>Se conserva en tu lista</small><button type="button" className="repl-link" onClick={alternatives}>Ver alternativas</button></>
        : <>
          <div className="repl-hint">
            <small>{target === item.quantity ? `Habitual · ${item.quantity}` : `Habitual ${item.quantity} · hoy ${target}`}</small>
            {inCart > 0 && <small>{inCart >= target ? `Ya tenés ${inCart} en carrito`
              : checked ? `${inCart} en carrito · sumás ${added}` : `${inCart} en carrito`}</small>}
            {limited && <small className="repl-warning">Máximo disponible hoy · {row.cap}</small>}
          </div>
          <ListQuantity label={`Cantidad de ${name}`} quantity={target} onChange={update} />
        </>}
    </div>
  </li>
}

function FilterBar({ list, filter, category, choose, chooseCategory }: {
  list: ListState
  category: string
  filter: Filter
  choose: (filter: Filter) => void
  chooseCategory: (category: string) => void
}) {
  const { rows, categories, selection } = list
  const controls: [Filter, string][] = [
    ['all', 'Todos'],
    ['picked', `Elegidos · ${Object.keys(selection).length}`],
    ['changes', `Cambios · ${rows.filter(changed).length}`],
  ]
  const ids = new Set(rows.map(row => row.category?.id))
  return <div className="repl-filters">
    {controls.map(([key, label]) => <button type="button" key={key} aria-pressed={filter === key}
      onClick={() => choose(key)}>{label}</button>)}
    {ids.size > 1 && <label className={`repl-rubros${category ? ' is-active' : ''}`}>
      <span>{categories.find(entry => entry.id === category)?.name ?? 'Rubros'}</span>
      <ChevronDown size={15} aria-hidden />
      <select value={category} aria-label="Filtrar por rubro" onChange={event => chooseCategory(event.target.value)}>
        <option value="">Todos los rubros</option>
        {categories.filter(entry => ids.has(entry.id)).map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
      </select>
    </label>}
  </div>
}

function Limits({ list, showNew }: { list: ListState; showNew: () => void }) {
  const { plan, rows, selection } = list
  const excessLines = plan.lineCount - MAX_ORDER_LINES
  const excessUnits = plan.totalUnits - MAX_ORDER_UNITS
  const newLines = rows.filter(row => selection[row.key] && !row.inCart && row.added > 0).length
  return <div className="repl-message is-warning">
    <strong>Ajustá tu selección</strong>
    <p role="status">{excessLines > 0 ? `Te pasás por ${excessLines} ${excessLines === 1 ? 'renglón' : 'renglones'}.` : ''}
      {excessUnits > 0 ? (excessUnits === 1 ? ' Sobra 1 unidad.' : ` Sobran ${excessUnits} unidades.`) : ''} Tu carrito sigue igual.</p>
    <div className="repl-limits">
      <label>Renglones · {plan.lineCount} de {MAX_ORDER_LINES}<progress value={plan.lineCount} max={MAX_ORDER_LINES} /></label>
      <label>Unidades · {plan.totalUnits} de {MAX_ORDER_UNITS}<progress value={plan.totalUnits} max={MAX_ORDER_UNITS} /></label>
    </div>
    {excessLines > 0 && newLines > 0 && <button type="button" className="repl-link" onClick={showNew}>
      Ver {newLines} {newLines === 1 ? 'producto nuevo' : 'productos nuevos'}
    </button>}
  </div>
}

export function WeeklySelection({ list, edit, preview }: Props) {
  const { rows, selection, plan, setTarget, categories, busy } = list
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [category, setCategory] = useState('')
  const [announcement, setAnnouncement] = useState('')
  const money = listMoney(plan)
  const picked = Object.keys(selection).length
  const over = plan.lineCount > MAX_ORDER_LINES || plan.totalUnits > MAX_ORDER_UNITS
  const currentCategory = categories.some(entry => entry.id === category) && rows.some(row => row.category?.id === category) ? category : ''
  const groups = useMemo(() => {
    const tokens = normalize(search).split(/\s+/)
    return byCategory(rows.filter(row => {
      if (currentCategory && row.category?.id !== currentCategory) return false
      if (filter === 'picked' && !selection[row.key]) return false
      if (filter === 'new' && (!selection[row.key] || row.inCart || !row.added)) return false
      if (filter === 'changes' && !changed(row)) return false
      const text = normalize([row.name, row.product?.code, row.category?.name, ...row.optionNames].join(' '))
      return tokens.every(token => text.includes(token))
    }), categories)
  }, [rows, categories, selection, currentCategory, filter, search])

  function reset(next: Filter) {
    setFilter(next)
    setSearch('')
    setCategory('')
  }

  function toggleGroup(group: ListRow[], clear: boolean) {
    const eligible = group.filter(row => !row.issue && !selection[row.key])
    if (clear) {
      for (const row of group) if (selection[row.key]) setTarget(row.key, null)
    } else {
      for (const row of eligible) setTarget(row.key, row.item.quantity)
    }
    const excluded = group.length - eligible.length
    setAnnouncement(clear ? 'Desmarcaste los productos visibles.' : `Se marcaron ${eligible.length}. ` +
      (excluded ? `${excluded} ya estaban elegidos o no están disponibles.` : ''))
  }

  return <>
    <ListHeading title="Mi lista de reposición"
      description={`${rows.length} ${rows.length === 1 ? 'producto guardado' : 'productos guardados'} · Elegí qué pedir esta semana.`}>
      <button type="button" className="repl-link" onClick={() => edit()} disabled={busy}><Pencil size={15} aria-hidden />Editar lista</button>
    </ListHeading>
    <div className="repl-layout">
      <div className="repl-body">
        <div className="repl-toolbar">
          <ListSearch value={search} label="Buscar en mi lista" onSearch={setSearch} />
          <FilterBar list={list} filter={filter} category={currentCategory} choose={next => next === 'all' ? reset('all') : setFilter(next)} chooseCategory={setCategory} />
        </div>
        {filter === 'new' && <button type="button" className="repl-link" onClick={() => reset('all')}>Solo renglones nuevos · Ver todos</button>}
        {over && <Limits list={list} showNew={() => reset('new')} />}
        {plan.blocked && !over && plan.issues.length > 0 &&
          <ul className="repl-message is-warning" role="alert">{plan.issues.map((reason, i) => <li key={i}>{reason}</li>)}</ul>}
        <p className="repl-announcement" role="status">{announcement}</p>
        <fieldset disabled={busy} className="repl-categories">
          <legend className="sr-only">Productos para esta semana</legend>
          {groups.map(group => {
            const category = group[0]!.category
            const canAdd = group.some(row => !row.issue && !selection[row.key])
            const canClear = group.some(row => selection[row.key])
            const partial = filter !== 'all' || search.trim()
            return <section key={category?.id ?? 'missing'}>
              <div className="repl-between repl-category">
                <h2>{category?.name ?? 'Fuera del catálogo'}</h2>
                {(canAdd || canClear) && <button type="button" className="repl-link" onClick={() => toggleGroup(group, !canAdd)}>
                  {canAdd ? (partial ? 'Marcar visibles' : 'Marcar categoría') : (partial ? 'Desmarcar visibles' : 'Desmarcar categoría')}
                </button>}
              </div>
              <ul className="repl-stack">{group.map(row => <SelectionRow key={row.key} row={row} money={money}
                checked={!!selection[row.key]} setTarget={setTarget} alternatives={() => edit(row.category?.id ?? '')} />)}</ul>
            </section>
          })}
        </fieldset>
        {!groups.length && <div className="repl-message"><p>{filter === 'picked' && !picked
          ? 'Todavía no elegiste productos para esta semana.' : 'No hay productos con estos filtros.'}</p>
          <button type="button" className="repl-link" onClick={() => reset('all')}>Ver toda mi lista</button></div>}
      </div>
      <aside aria-label="Resumen de selección" className="repl-summary">
        <h2>Esta semana</h2>
        <dl className="repl-breakdown">
          <div><dt>Elegidos</dt><dd>{picked} de {rows.length}</dd></div>
          <div><dt>Carrito actual</dt><dd>{money(plan.cartSubtotal)}</dd></div>
          <div><dt>Renglones</dt><dd>{plan.lineCount} / {MAX_ORDER_LINES}</dd></div>
          <div><dt>Unidades</dt><dd>{plan.totalUnits} / {MAX_ORDER_UNITS}</dd></div>
        </dl>
        <div className="repl-between repl-summary-line" role="status">
          {plan.blocked && (picked > 0 || over) ? <span className="repl-warning">{over
            ? `${plan.lineCount} de ${MAX_ORDER_LINES} renglones · ${plan.totalUnits} de ${MAX_ORDER_UNITS} unidades` : 'Revisá los productos marcados'}</span>
            : !picked ? <span>Elegí productos para empezar</span>
            : !plan.addedUnits ? <span>Ya tenés esas cantidades en tu carrito</span>
            : <><span>Sumás {plan.addedUnits} {plan.addedUnits === 1 ? 'unidad' : 'unidades'}</span>
              <strong>{difference(plan.subtotal - plan.cartSubtotal, money)}</strong></>}
        </div>
        {!plan.blocked && <div className="repl-between repl-desktop-total"><span>Subtotal estimado</span><strong>{money(plan.subtotal)}</strong></div>}
        <button className="repl-primary" type="button" disabled={busy || !picked || (!plan.blocked && !plan.addedUnits)} onClick={preview}>
          {busy ? 'Actualizando…' : plan.blocked && picked ? 'Revisar selección' : 'Revisar carrito'}<ArrowRight size={18} aria-hidden />
        </button>
      </aside>
    </div>
  </>
}
