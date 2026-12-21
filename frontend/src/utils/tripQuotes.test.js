import { describe, it, expect } from 'vitest'
import { addDays, tripDates, sortQuotes, lowestKeys, quoteKey, quoteParams, quoteBookingFields, routePairKey } from './tripQuotes'

const q = (ownerId, total, category = 'SEDAN') => ({ ownerId, total, category })

describe('trip dates', () => {
  it('1 day keeps toDate = fromDate, 2 days adds one', () => {
    expect(tripDates('2026-12-25', 1)).toEqual({ fromDate: '2026-12-25', toDate: '2026-12-25' })
    expect(tripDates('2026-12-25', 2)).toEqual({ fromDate: '2026-12-25', toDate: '2026-12-26' })
  })
  it('rolls over month and year ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
  })
  it('returns empty for a missing date', () => { expect(addDays('', 1)).toBe('') })
})

describe('quotes', () => {
  it('sorts by total ascending without mutating', () => {
    const list = [q(1, 4000), q(2, 3500)]
    expect(sortQuotes(list).map((x) => x.ownerId)).toEqual([2, 1])
    expect(list[0].ownerId).toBe(1)
  })
  it('badges the cheapest only when there is a choice', () => {
    expect(lowestKeys([q(1, 4000), q(2, 3500)])).toEqual(new Set([quoteKey(q(2, 0))]))
    expect(lowestKeys([q(1, 4000)]).size).toBe(0)
    expect(lowestKeys([]).size).toBe(0)
  })
  it('badges ties together', () => {
    expect(lowestKeys([q(1, 3500), q(2, 3500), q(3, 4000)]).size).toBe(2)
  })
  it('builds the query with safe defaults', () => {
    expect(quoteParams({ fromLat: 1, fromLon: 2, toLat: 3, toLon: 4 }, { fromDate: '2026-12-25', days: '2', members: '0', acType: 'x' }))
      .toMatchObject({ days: 2, members: 1, acType: 'AC', fromDate: '2026-12-25' })
  })
  it('adds owner, category and dates to the booking', () => {
    expect(quoteBookingFields(q(12, 100, 'SUV'), '2026-12-25', 2))
      .toEqual({ ownerId: 12, carCategory: 'SUV', serviceMode: 'TRIP', fromDate: '2026-12-25', toDate: '2026-12-26' })
  })
  it('keys a route pair only when both ends are known', () => {
    expect(routePairKey({ fromLat: 1, fromLon: 2, toLat: null, toLon: null })).toBeNull()
    expect(routePairKey({ fromLat: 1, fromLon: 2, toLat: 3, toLon: 4 })).toBe('1,2>3,4')
  })
})
