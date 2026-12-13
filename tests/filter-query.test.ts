import { describe, expect, it } from 'vitest'
import { compileFilterQuery } from '../src/filter-query'

describe('source filter query', () => {
  it('combines free text with quoted structured filters', () => {
    expect(compileFilterQuery(' sample ', { artist: 'Jane Doe', tag: ' color ', language: '' }))
      .toBe('sample artist:"Jane Doe" tag:"color"')
  })

  it('omits empty filters', () => {
    expect(compileFilterQuery('', { artist: '', category: 'artist cg' })).toBe('category:"artist cg"')
  })
})
