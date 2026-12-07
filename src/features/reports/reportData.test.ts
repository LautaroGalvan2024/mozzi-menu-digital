import { describe, expect, it, vi } from 'vitest'
import { averageCents, changeLabel, previousRange, rangeError } from './reportData'

vi.mock('../../lib/supabase/client', () => ({ supabase: {} }))

describe('períodos de entregas', () => {
  it('compara igual cantidad de fechas civiles al pasar por un año bisiesto', () => {
    expect(previousRange({ from: '2024-03-01', to: '2024-03-03' }))
      .toEqual({ from: '2024-02-27', to: '2024-02-29' })
  })

  it('acepta 366 fechas inclusivas y marca rangos mayores, invertidos o imposibles', () => {
    expect(rangeError({ from: '2024-01-01', to: '2024-12-31' })).toBeNull()
    expect(rangeError({ from: '2024-01-01', to: '2025-01-01' })).toContain('366')
    expect(rangeError({ from: '2026-12-07', to: '2026-12-06' })).toBeTruthy()
    expect(rangeError({ from: '2026-02-29', to: '2026-03-01' })).toBeTruthy()
  })
})

describe('ticket y comparación con el período anterior', () => {
  it('redondea el ticket al centavo conservando montos mayores que el entero seguro', () => {
    expect(averageCents(9007199254740993n, 2)).toBe(4503599627370497n)
    expect(averageCents(0n, 3)).toBe(0n)
    expect(averageCents(0n, 0)).toBeNull()
  })

  it('distingue base cero, ticket desconocido y variaciones positivas o negativas', () => {
    expect(changeLabel(2n, 0n, 'es-AR')).toBeNull()
    expect(changeLabel(null, 20n, 'es-AR')).toBeNull()
    expect(changeLabel(11n, 10n, 'es-AR')).toBe('+10 %')
    expect(changeLabel(2n, 3n, 'es-AR')).toBe('−33,3 %')
    expect(changeLabel(0n, 12n, 'es-AR')).toBe('−100 %')
  })
})
