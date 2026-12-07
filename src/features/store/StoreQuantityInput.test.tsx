import { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { StoreQuantityInput } from './StoreQuantityInput'

afterEach(cleanup)

function Fixture() {
  const [quantity, setQuantity] = useState(3)
  return <><StoreQuantityInput label="Cantidad de puré" quantity={quantity} onQuantityChange={setQuantity} /><output>{quantity * 10}</output><button>Agregar</button></>
}

describe('cantidad editable de la tienda', () => {
  it('permite pegar una cantidad entera y actualizar el subtotal sin perder el foco', async () => {
    const user = userEvent.setup()
    render(<Fixture />)
    const input = screen.getByRole('textbox', { name: 'Cantidad de puré' })
    await user.click(input)
    await user.paste('24')
    expect(screen.getByRole('status').textContent).toBe('240')
    await user.keyboard('{Enter}')
    expect((input as HTMLInputElement).value).toBe('24')
  })

  it('mantiene los límites existentes y descarta un decimal o un campo vacío', () => {
    render(<Fixture />)
    const input = screen.getByRole('textbox', { name: 'Cantidad de puré' }) as HTMLInputElement
    for (const [entry, expected] of [['101', '100'], ['2,5', '100'], ['', '100'], ['0', '1']]) {
      fireEvent.focus(input)
      fireEvent.change(input, { target: { value: entry } })
      fireEvent.blur(input)
      expect(input.value).toBe(expected)
    }
  })
})
