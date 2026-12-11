import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { HowTheNightWent } from './HowTheNightWent'
import { makeQuality } from './qualityFixtures'

describe('HowTheNightWent', () => {
  it('groups measures under their part with points, and adds the not-scored group last', () => {
    render(<HowTheNightWent date="2026-12-11" quality={makeQuality()} />)
    const cont = screen.getByRole('region', { name: 'Continuity' })
    expect(cont).toHaveTextContent('19 / 25')
    expect(within(cont).getByText('Time to fall asleep')).toBeInTheDocument()
    expect(within(cont).getByText('6 min')).toBeInTheDocument()
    const groups = screen.getAllByRole('region')
    expect(groups.map((g) => g.getAttribute('aria-label'))).toEqual(['Duration', 'Continuity', 'Restoration', 'Depth', 'Regularity', 'Also from this night'])
    const extra = groups[5]
    expect(extra).toHaveTextContent('not scored')
    expect(extra).toHaveTextContent('Lowest heart rate')
    expect(extra).toHaveTextContent('at 6:31 AM')
    expect(extra).toHaveTextContent('Efficiency')
  })

  it('shows a verdict chip, a track for measures with a domain, and a dash with no track for a missing value', () => {
    render(<HowTheNightWent date="2026-12-11" quality={makeQuality()} />)
    const cont = screen.getByRole('region', { name: 'Continuity' })
    const rows = cont.querySelectorAll(':scope > div.grid')
    expect(rows).toHaveLength(4)
    expect(within(rows[0] as HTMLElement).getByText('Good')).toBeInTheDocument()
    expect(within(rows[0] as HTMLElement).getByTestId('track')).toBeInTheDocument()
    expect(within(rows[3] as HTMLElement).getByText('—')).toBeInTheDocument()
    expect(within(rows[3] as HTMLElement).queryByTestId('track')).not.toBeInTheDocument()
    expect(within(rows[3] as HTMLElement).queryByText(/^(Good|Fair|Low)$/)).not.toBeInTheDocument()
  })

  it('gives every measure with a standard or usual an info tooltip', () => {
    render(<HowTheNightWent date="2026-12-11" quality={makeQuality()} />)
    expect(screen.getAllByRole('tooltip').length).toBeGreaterThan(8)
  })

  it('skips a part that has no measures, and renders nothing without a night or quality', () => {
    const q = makeQuality({ measures: makeQuality().measures.filter((m) => m.part !== 'depth'), parts: makeQuality().parts.filter((p) => p.key !== 'depth') })
    const { container, rerender } = render(<HowTheNightWent date="2026-12-11" quality={q} />)
    expect(screen.queryByRole('region', { name: 'Depth' })).not.toBeInTheDocument()
    rerender(<HowTheNightWent date="2026-12-11" quality={null} />)
    expect(container).toBeEmptyDOMElement()
    rerender(<HowTheNightWent date={null} quality={makeQuality()} />)
    expect(container).toBeEmptyDOMElement()
  })
})
