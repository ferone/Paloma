// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { Drawer } from './Drawer'
import { Drawer as PortfolioDrawer } from '../features/portfolio/components/Drawer'

function Host({ disabledInput = false }: { disabledInput?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      <Drawer open={open} onClose={() => setOpen(false)} title="Derivation" eyebrow="Test" describedBy="drawer-body" footer={<button type="button">Submit</button>}>
        <p id="drawer-body">Body text</p>
        <input aria-label="Figure" disabled={disabledInput} />
        <a href="#x">Link</a>
      </Drawer>
    </div>
  )
}

describe('Drawer', () => {
  it('opens as a labelled modal dialog with a footer bar, moves focus to the first enabled control and restores it on close', () => {
    render(<Host />)
    const trigger = screen.getByRole('button', { name: 'Open' })
    trigger.focus()
    fireEvent.click(trigger)
    const dialog = screen.getByRole('dialog', { name: 'Derivation' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(dialog).toHaveAttribute('aria-describedby', 'drawer-body')
    expect(screen.getByRole('button', { name: 'Submit' })).toBeInTheDocument()
    expect(document.activeElement).toBe(screen.getByLabelText('Figure'))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('traps Tab inside the panel and falls back to the close button when the only input is disabled', () => {
    render(<Host disabledInput />)
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    const close = screen.getByRole('button', { name: 'Close' })
    expect(document.activeElement).toBe(close)
    const last = screen.getByRole('button', { name: 'Submit' })
    last.focus()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(document.activeElement).toBe(close)
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(last)
  })

  it('closes on the backdrop click and renders nothing while closed', () => {
    const onClose = vi.fn()
    const { container, rerender } = render(
      <Drawer open={false} onClose={onClose} title="Closed">
        <p>hidden</p>
      </Drawer>,
    )
    expect(container.innerHTML).toBe('')
    rerender(
      <Drawer open onClose={onClose} title="Opened">
        <p>shown</p>
      </Drawer>,
    )
    fireEvent.click(screen.getByRole('dialog').previousElementSibling as Element)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('is the same component under the kept portfolio path', () => {
    expect(PortfolioDrawer).toBe(Drawer)
  })
})
