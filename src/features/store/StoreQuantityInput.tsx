import { useRef, useState } from 'react'
import { MAX_ORDER_UNITS } from '../../lib/order-limits'

const MIN_QUANTITY = 1

function readQuantity(value: string) {
  return /^\d+$/.test(value.trim()) ? Number(value.trim()) : null
}

interface StoreQuantityInputProps {
  quantity: number
  max?: number | undefined
  label: string
  onQuantityChange: (quantity: number) => void
}

export function StoreQuantityInput({ quantity, label, onQuantityChange, max = MAX_ORDER_UNITS }: StoreQuantityInputProps) {
  const [draft, setDraft] = useState<string | null>(null)
  const initialQuantity = useRef(quantity)
  const parsed = draft === null ? quantity : readQuantity(draft)
  const invalid = draft !== null && draft !== '' && (parsed === null || parsed < MIN_QUANTITY || parsed > max)

  return <input
    aria-label={label}
    aria-invalid={invalid || undefined}
    className="store-quantity-input"
    type="text"
    inputMode="numeric"
    autoComplete="off"
    value={draft ?? String(quantity)}
    onFocus={event => {
      initialQuantity.current = quantity
      event.currentTarget.select()
    }}
    onChange={event => {
      const value = event.currentTarget.value
      setDraft(value)
      const next = readQuantity(value)
      if (next !== null && next >= MIN_QUANTITY && next <= max && next !== quantity) onQuantityChange(next)
    }}
    onBlur={event => {
      const entered = readQuantity(event.currentTarget.value)
      const next = entered === null || entered === initialQuantity.current ? initialQuantity.current : Math.min(max, Math.max(MIN_QUANTITY, entered))
      setDraft(null)
      if (next !== quantity) onQuantityChange(next)
    }}
    onKeyDown={event => {
      if (event.key === 'Enter') {
        event.preventDefault()
        event.currentTarget.blur()
      }
    }}
  />
}
