import React, { useEffect, useState } from 'react'
import Icon from '../dash/Icon'
import { Panel, Empty } from '../dash/ui'
import { inr } from '../../dash/metrics'
import { categoryLabel } from '../../utils/carCategories'
import { getTripQuotes } from '../../utils/api'
import { sortQuotes, lowestKeys, quoteKey, quoteParams } from '../../utils/tripQuotes'

/**
 * One card per owner's price for the same Trip. `onBook(quote)` books that owner's car.
 * Loads when the route, date, days, members or AC choice changes; a stale answer is never shown.
 */
export default function TripQuotes({ coords, fromDate, days, members, acType, onBook, booking }) {
  const ready = Boolean(coords.fromLat && coords.toLat && fromDate)
  const key = ready ? JSON.stringify([coords.fromLat, coords.fromLon, coords.toLat, coords.toLon, fromDate, days, members, acType]) : null
  const [state, setState] = useState({ key: null, loading: false, error: '', data: null })

  useEffect(() => {
    if (!key) return undefined
    let live = true
    setState({ key, loading: true, error: '', data: null })
    getTripQuotes(quoteParams(coords, { fromDate, days, members, acType }))
      .then((r) => { if (live) setState({ key, loading: false, error: '', data: r.data }) })
      .catch((e) => { if (live) setState({ key, loading: false, data: null, error: e.response?.data?.message || 'Prices could not be loaded. Please try again.' }) })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` carries every input
  }, [key])

  const cur = state.key === key ? state : { loading: ready, error: '', data: null }
  const quotes = sortQuotes(cur.data?.quotes)
  const lowest = lowestKeys(quotes)

  let body
  if (!ready) body = <Empty icon="calendar" title="Pick a pickup date">Choose the date to see every owner&apos;s price.</Empty>
  else if (cur.loading) body = <div role="status" style={{ display: 'flex', gap: 10, alignItems: 'center', padding: 16, color: 'var(--pc-muted)' }}><div className="spinner" style={{ width: 18, height: 18 }} />Finding owners with a car free…</div>
  else if (cur.error) body = <p role="alert" style={{ margin: 0, fontSize: 13.5, fontWeight: 700, color: 'var(--pc-warn)' }}>{cur.error}</p>
  else if (!quotes.length) body = <Empty icon="car" title="No cars free">No owner has a car free for these dates - try another date.</Empty>
  else body = (
    <div style={{ display: 'grid', gap: 12 }}>
      {cur.data?.distanceKm != null && (
        <p style={{ margin: 0, fontSize: 12.5, color: 'var(--pc-muted)' }}>
          {Number(cur.data.distanceKm).toFixed(0)} km one way · {Number(cur.data.roundTripKm).toFixed(0)} km up &amp; down · {cur.data.days} day{cur.data.days > 1 ? 's' : ''}
        </p>
      )}
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 12 }} aria-label="Owner prices">
        {quotes.map((q) => (
          <li key={quoteKey(q)} style={{
            display: 'grid', gridTemplateColumns: 'minmax(0,1fr) auto', gap: 12, alignItems: 'center', padding: 14, borderRadius: 14,
            border: lowest.has(quoteKey(q)) ? '2px solid var(--pc-brand)' : '1px solid var(--pc-line)', background: 'var(--pc-panel)',
          }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                <b style={{ fontSize: 15, overflowWrap: 'anywhere' }}>{q.travelsName}</b>
                {lowest.has(quoteKey(q)) && <span style={{ fontSize: 11, fontWeight: 800, padding: '3px 8px', borderRadius: 999, background: 'var(--pc-brand-soft)', color: 'var(--pc-brand-deep)' }}>Lowest price</span>}
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--pc-ink-2)', marginTop: 4 }}>
                {categoryLabel(q.category)} · {q.seats} seats · {q.ratingCount > 0 && q.avgRating != null ? `★ ${Number(q.avgRating).toFixed(1)} (${q.ratingCount})` : 'New'}
              </div>
              {!q.autoAssign && <div style={{ fontSize: 12, color: 'var(--pc-muted)', marginTop: 2 }}>Owner assigns the driver after you book</div>}
            </div>
            <div style={{ textAlign: 'right' }}>
              <div className="pc-figure" style={{ fontSize: 22, color: 'var(--pc-brand-deep)' }}>{inr(q.total)}</div>
              <button type="button" className="pc-btn pc-btn-sm" disabled={booking} onClick={() => onBook(q)} style={{ marginTop: 6, minHeight: 40 }}
                aria-label={`Book ${q.travelsName} ${categoryLabel(q.category)} for ${inr(q.total)}`}>
                <Icon name="check" size={14} />Book
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
  return <Panel title="Cars from owners" meta="Up & down price">{body}</Panel>
}
