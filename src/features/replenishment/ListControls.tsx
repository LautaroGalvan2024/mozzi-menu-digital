import { Minus, Package, Plus, Search, X } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import { formatMoney } from '../../lib/money'
import type { PublicProduct } from '../../types/domain'
import { ABSOLUTE_MAX_UNITS } from '../cart/cartOrderLimits'
import { StoreProductMedia } from '../store/StoreProductMedia'
import { StoreQuantityInput } from '../store/StoreQuantityInput'
import type { ListRow } from './plan'
import type { useReplenishment } from './useReplenishment'

export type ListState = ReturnType<typeof useReplenishment>
export type Category = { id: string; name: string }

export function listMoney(plan: ListState['plan']) {
  return (amount: number) => formatMoney(amount, plan.currency, plan.locale)
}

export function difference(amount: number, money: (amount: number) => string) {
  return (amount > 0 ? '+' : '') + money(amount)
}

export function PricingDetail({ row }: { row: ListRow }) {
  if (row.hasNotes) return <small>Se conservan las notas. Las ofertas se calculan por renglón.</small>
  return row.offer ? <small className="repl-offer">{row.offer}</small> : null
}

export function byCategory<T extends { category: Category | null }>(rows: T[], categories: Category[]) {
  const groups = new Map<string, T[]>()
  for (const category of categories) groups.set(category.id, [])
  for (const row of rows) {
    const id = row.category?.id ?? ''
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id)!.push(row)
  }
  return [...groups.values()].filter(group => group.length > 0)
}

export function ListHeading({ title, description, children }: {
  title: string
  description: string
  children?: ReactNode
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
  }, [title])
  return <header className="repl-heading">
    <div className="repl-between">
      <h1 ref={heading} tabIndex={-1}>{title}</h1>
      {children}
    </div>
    <p>{description}</p>
  </header>
}

export function ProductIdentity({ name, product, options, children }: {
  name: string
  product: PublicProduct | undefined
  options?: string[]
  children?: ReactNode
}) {
  return <span className="repl-identity">
    <span className="repl-thumb" aria-hidden>
      {product ? <StoreProductMedia product={product} familyImagePath={product.imagePath ?? product.family?.imagePath ?? null} />
        : <Package size={20} />}
    </span>
    <span className="repl-details">
      <strong>{name}</strong>
      {!!options?.length && <small>{options.join(' · ')}</small>}
      {children}
    </span>
  </span>
}

export function ListQuantity({ label, quantity, onChange }: {
  label: string
  quantity: number
  onChange: (quantity: number) => void
}) {
  return <span className="repl-quantity">
    <button type="button" aria-label={`Restar · ${label}`} disabled={quantity <= 1} onClick={() => onChange(quantity - 1)}>
      <Minus size={16} aria-hidden />
    </button>
    <StoreQuantityInput quantity={quantity} max={ABSOLUTE_MAX_UNITS} label={label} onQuantityChange={onChange} />
    <button type="button" aria-label={`Sumar · ${label}`} disabled={quantity >= ABSOLUTE_MAX_UNITS} onClick={() => onChange(quantity + 1)}>
      <Plus size={16} aria-hidden />
    </button>
  </span>
}

export function ListSearch({ value, label, onSearch }: {
  value: string
  label: string
  onSearch: (value: string) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  return <div className="repl-search">
    <Search size={18} aria-hidden />
    <input ref={input} type="search" value={value} aria-label={label} placeholder={label} maxLength={120}
      autoComplete="off" onChange={event => onSearch(event.target.value)} />
    {value && <button type="button" aria-label="Limpiar búsqueda" onClick={() => { onSearch(''); input.current?.focus() }}>
      <X size={17} aria-hidden />
    </button>}
  </div>
}

export function LoadError({ error, retry, busy }: { error: string; retry: () => void; busy: boolean }) {
  return <div className="repl-message is-warning">
    <p role="alert">{error}</p>
    <button type="button" className="repl-link" disabled={busy} onClick={retry}>Reintentar</button>
  </div>
}
