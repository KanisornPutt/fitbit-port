import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { HrvQualityNote } from './HrvQualityNote'

describe('HrvQualityNote (RH-05)', () => {
  it('explains a low-quality night with its coverage', () => {
    render(<HrvQualityNote quality={{ night: '2026-12-12', coverage: 0.21, low_quality: true }} />)
    expect(screen.getByTestId('hrv-quality-note')).toHaveTextContent(/covered only part of the night, so it's left out/)
    expect(screen.getByTestId('hrv-quality-note')).toHaveTextContent('about 21%')
  })

  it('shows nothing for a good night, an unknown night or no data', () => {
    const { container, rerender } = render(<HrvQualityNote quality={{ night: '2026-12-12', coverage: 0.97, low_quality: false }} />)
    expect(container).toBeEmptyDOMElement()
    rerender(<HrvQualityNote quality={{ night: '2026-12-12', coverage: null, low_quality: false }} />)
    expect(container).toBeEmptyDOMElement()
    rerender(<HrvQualityNote quality={null} />)
    expect(container).toBeEmptyDOMElement()
  })
})
