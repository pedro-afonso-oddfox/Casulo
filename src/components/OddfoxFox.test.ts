import { describe, expect, it } from 'vitest'
import { oddfoxUrl } from './OddfoxFox'

describe('link "Feito pela Oddfox"', () => {
  it('abre o site na língua da app, com UTM', () => {
    expect(oddfoxUrl('pt')).toBe('https://oddfox.pt/pt/?utm_source=casulo&utm_medium=app&utm_campaign=made_by')
    expect(oddfoxUrl('br')).toContain('oddfox.pt/pt/?')
    expect(oddfoxUrl('fr')).toContain('oddfox.pt/fr/?')
    expect(oddfoxUrl('es')).toContain('oddfox.pt/es/?')
    expect(oddfoxUrl('en')).toContain('oddfox.pt/?')
    expect(oddfoxUrl('de')).toContain('oddfox.pt/?')
  })
})
