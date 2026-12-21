// Pure helpers for the multi-owner Trip quotes flow (booking page, trip over the City limit).

/** Local calendar maths on yyyy-MM-dd, so a timezone never shifts the day. */
export function addDays(iso, n) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return ''
  const [y, m, d] = iso.split('-').map(Number)
  const dt = new Date(y, m - 1, d + n)
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
}

/** 1 day = up & down the same day (toDate = fromDate); 2 days = back the next day. */
export function tripDates(fromDate, days) {
  const d = Number(days) === 2 ? 2 : 1
  return { fromDate, toDate: addDays(fromDate, d - 1) }
}

/** Cheapest first, as the server returns them; sorted again so the badge never depends on order. */
export function sortQuotes(quotes) {
  return [...(quotes || [])].sort((a, b) => Number(a.total) - Number(b.total))
}

/** Key of one quote card (an owner can quote several car categories). */
export const quoteKey = (q) => `${q.ownerId}:${q.category}`

/** Keys that carry the "Lowest price" badge: all quotes tied at the lowest total, only when there is a choice. */
export function lowestKeys(quotes) {
  if (!quotes || quotes.length < 2) return new Set()
  const min = Math.min(...quotes.map((q) => Number(q.total)))
  return new Set(quotes.filter((q) => Number(q.total) === min).map(quoteKey))
}

/** Query for GET trip-quotes. */
export function quoteParams({ fromLat, fromLon, toLat, toLon }, { fromDate, days, members, acType }) {
  return {
    fromLat, fromLon, toLat, toLon, fromDate, days: Number(days) === 2 ? 2 : 1,
    members: Math.max(1, Number(members) || 1), acType: acType === 'NON_AC' ? 'NON_AC' : 'AC',
  }
}

/** Fields added to the normal booking request when the traveller books one owner's quote. */
export function quoteBookingFields(quote, fromDate, days) {
  return { ownerId: quote.ownerId, carCategory: quote.category, serviceMode: 'TRIP', ...tripDates(fromDate, days) }
}

/** Once-per-route key for the "book as a Trip?" popup. */
export const routePairKey = (f) => (f.fromLat && f.toLat ? `${f.fromLat},${f.fromLon}>${f.toLat},${f.toLon}` : null)
