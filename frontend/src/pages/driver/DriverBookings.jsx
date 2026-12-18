import React, { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import DashboardLayout from '../../components/DashboardLayout'
import LiveTrackingMap from '../../components/LiveTrackingMap'
import { useAuth } from '../../context/AuthContext'
import { getDriverBookings, driverBookingAction, endTrip, markCashReceived, startTrip, uploadEndTripPhoto, invalidateCache } from '../../utils/api'
import Pagination, { usePagination } from '../../components/Pagination'
import Icon from '../../components/dash/Icon'
import { Panel, PageHead, StatusPill, Empty, Skeleton } from '../../components/dash/ui'
import { inr, shortPlace } from '../../dash/metrics'
import { useCelebrate } from '../../components/celebrate/Celebration'
import { announceTripState } from '../../hooks/useDriverDispatch'
import { telHref } from '../../utils/privacy'

const navItems = [
  { path: '/driver/dashboard', icon: '', label: 'Dashboard' },
  { path: '/driver/bookings', icon: '', label: 'My Trips' },
  { path: '/driver/profile', icon: '', label: 'Profile' },
]

const FILTERS = ['ALL', 'PENDING', 'CONFIRMED', 'STARTED', 'COMPLETED', 'CANCELLED']

// Shared modal chrome: the legacy overlay/box classes are restyled inside the shell; these
// only pin the stacking order and strip the box's default padding so the header bar is flush.
const overlayStyle = { position: 'fixed', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }
const boxStyle = (maxWidth) => ({ maxWidth, width: '90%', padding: 0, overflow: 'hidden' })
const modalHead = { background: 'var(--pc-rail)', padding: '18px 24px', color: '#fff' }
const modalTitle = { fontWeight: 800, fontSize: 18, color: '#fff', margin: 0, display: 'flex', alignItems: 'center', gap: 8 }
const modalSub = { fontSize: 13, color: 'rgba(255,255,255,0.72)', margin: '4px 0 0' }

const isCityRide = (b) => b?.serviceMode === 'CITY'

function CameraModal({ bookingId, driverId, onPhotoCaptured, onClose }) {
  const videoRef = React.useRef(null)
  const canvasRef = React.useRef(null)
  const [stream, setStream] = React.useState(null)
  const [captured, setCaptured] = React.useState(null)
  const [uploading, setUploading] = React.useState(false)
  const [error, setError] = React.useState('')

  React.useEffect(() => {
    let mediaStream = null
    const startCamera = async () => {
      try {
        mediaStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }
        })
        setStream(mediaStream)
        if (videoRef.current) {
          videoRef.current.srcObject = mediaStream
        }
      } catch {
        setError('Camera access denied. Please allow camera permission to take your photo.')
      }
    }
    startCamera()
    return () => {
      if (mediaStream) mediaStream.getTracks().forEach(t => t.stop())
    }
  }, [])

  const capture = () => {
    const video = videoRef.current
    const canvas = canvasRef.current
    if (!video || !canvas) return
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    canvas.getContext('2d').drawImage(video, 0, 0)
    setCaptured(canvas.toDataURL('image/jpeg', 0.85))
  }

  const retake = () => setCaptured(null)

  const submit = async () => {
    if (!captured) return
    setUploading(true)
    try {
      const blob = await fetch(captured).then(r => r.blob())
      const file = new File([blob], `driver_${driverId}_trip_${bookingId}.jpg`, { type: 'image/jpeg' })
      await uploadEndTripPhoto(driverId, bookingId, file)
      if (stream) stream.getTracks().forEach(t => t.stop())
      onPhotoCaptured()
    } catch {
      setError('Failed to upload photo. Please try again.')
    }
    setUploading(false)
  }

  return (
    <div className="modal-overlay" style={overlayStyle}>
      <div className="modal-box" style={{ ...boxStyle(440), textAlign: 'center' }}>
        <div style={modalHead}>
          <h3 style={{ ...modalTitle, justifyContent: 'center' }}><Icon name="camera" />Driver Photo Verification</h3>
          <p style={modalSub}>Take a live selfie before ending the trip</p>
        </div>
        <div style={{ padding: 24 }}>
          {error && <div className="pc-error" style={{ marginBottom: 14, textAlign: 'left' }}><Icon name="alert" /><span>{error}</span></div>}
          <div style={{ position: 'relative', borderRadius: 16, overflow: 'hidden', background: '#000', marginBottom: 16, aspectRatio: '4/3' }}>
            {!captured ? (
              <video ref={videoRef} autoPlay playsInline muted style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
            ) : (
              <img src={captured} alt="Captured" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            )}
            <canvas ref={canvasRef} style={{ display: 'none' }} />
          </div>
          <div style={{ display: 'flex', gap: 10 }}>
            {!captured ? (
              <>
                <button type="button" className="pc-btn pc-btn-ghost" onClick={onClose} style={{ flex: 1 }}>Cancel</button>
                <button type="button" className="pc-btn" onClick={capture} disabled={!stream || !!error} style={{ flex: 1 }}><Icon name="camera" />Capture Photo</button>
              </>
            ) : (
              <>
                <button type="button" className="pc-btn pc-btn-ghost" onClick={retake} style={{ flex: 1 }}><Icon name="refresh" />Retake</button>
                <button type="button" className="pc-btn pc-btn-teal" onClick={submit} disabled={uploading} style={{ flex: 1 }}>
                  {uploading ? 'Uploading...' : <><Icon name="check" />Submit &amp; End Trip</>}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

function QrModal({ qrData, onClose }) {
  return (
    <div className="modal-overlay" style={overlayStyle}>
      <div className="modal-box" style={{ ...boxStyle(380), textAlign: 'center' }}>
        <div style={modalHead}>
          <h3 style={{ ...modalTitle, justifyContent: 'center' }}><Icon name="qr" />Show QR to Customer</h3>
          <p style={modalSub}>Amount: <strong style={{ color: '#fff' }}>{inr(qrData.amount)}</strong></p>
        </div>
        <div style={{ padding: 24 }}>
          <p style={{ fontSize: 12.5, color: 'var(--pc-muted)', margin: '0 0 16px', fontWeight: 600 }}>Customer scans and pays with GPay, PhonePe, Paytm, any UPI app or a card</p>
          {qrData.upiQrCode && (
            <img src={qrData.upiQrCode} alt="Razorpay payment QR" style={{ width: 220, height: 220, borderRadius: 16, border: '2px solid var(--pc-line)', marginBottom: 16 }} />
          )}
          <p style={{ fontSize: 12.5, color: 'var(--pc-muted)', margin: '0 0 12px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
            <span className="spinner" style={{ width: 14, height: 14 }} />
            Waiting for payment · confirmed automatically by Razorpay
          </p>
          <button type="button" className="pc-btn pc-btn-ghost" onClick={onClose} style={{ width: '100%' }}>Close</button>
        </div>
      </div>
    </div>
  )
}

const errorText = (err, fallback) => err?.response?.data?.message || err?.response?.data?.error || fallback

export default function DriverBookings() {
  const { user } = useAuth()
  const celebrate = useCelebrate()
  const [bookings, setBookings] = useState([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState('ALL')
  const [actionLoading, setActionLoading] = useState(null)
  const [qrData, setQrData] = useState(null)
  const [trackingBooking, setTrackingBooking] = useState(null)
  const [cameraBookingId, setCameraBookingId] = useState(null)

  const load = async () => {
    try {
      const res = await getDriverBookings(user.userId)
      setBookings(res.data || [])
    } catch { /* ignore */ }
    setLoading(false)
  }

  useEffect(() => { load() }, [user.userId])

  // While the payment QR is up, check every few seconds whether Razorpay has confirmed it: the
  // webhook completes the trip, and then the QR closes on its own.
  useEffect(() => {
    if (!qrData?.bookingId) return undefined
    const id = setInterval(async () => {
      try {
        invalidateCache('/bookings')
        const res = await getDriverBookings(user.userId)
        const list = res.data || []
        setBookings(list)
        if (list.find(b => b.bookingId === qrData.bookingId)?.status === 'COMPLETED') {
          setQrData(null)
          celebrate({ title: 'Payment received', message: `${inr(qrData.amount)} paid online. Trip completed.` })
        }
      } catch { /* keep waiting */ }
    }, 4000)
    return () => clearInterval(id)
  }, [qrData, user.userId, celebrate])
  // Starting or ending a trip here changes whether presence reports should pause.
  useEffect(() => { if (!loading) announceTripState(bookings) }, [bookings, loading])

  const filtered = filter === 'ALL' ? bookings : bookings.filter(b => b.status === filter)
  const { paginatedItems, currentPage, totalPages, setCurrentPage } = usePagination(filtered, 6)

  const handleAction = async (bookingId, action) => {
    setActionLoading(bookingId + action)
    try {
      await driverBookingAction(user.userId, bookingId, action)
      if (action === 'ACCEPT') {
        setBookings(prev => prev.map(b => b.bookingId === bookingId ? { ...b, status: 'CONFIRMED' } : b))
        const trip = bookings.find(b => b.bookingId === bookingId)
        celebrate({
          title: 'Trip accepted',
          message: trip ? `${shortPlace(trip.fromPlace)} → ${shortPlace(trip.toPlace)}. The traveller has been told you're on the way.` : 'The traveller has been told you\'re on the way.',
        })
      } else {
        // Rejecting unassigns the trip — it goes to another driver, not to CANCELLED, and it
        // leaves this driver's list entirely. Showing a status the booking never enters was
        // misleading, so drop the card and reconcile with the server.
        setBookings(prev => prev.filter(b => b.bookingId !== bookingId))
        load()
      }
    } catch { /* ignore */ }
    setActionLoading(null)
  }

  // The photo check at the end is for owners' Travel trips only. A City ride (independent driver
  // or an owner's City car) just ends: no camera step.
  const handleEndTrip = (booking) => {
    if (isCityRide(booking)) finishTrip(booking.bookingId)
    else setCameraBookingId(booking.bookingId)
  }

  const handlePhotoCapturedAndEndTrip = () => {
    const bookingId = cameraBookingId
    setCameraBookingId(null)
    finishTrip(bookingId)
  }

  const finishTrip = async (bookingId) => {
    setActionLoading(bookingId + 'END')
    try {
      const res = await endTrip(user.userId, bookingId)
      // The ride is over: stop sharing its location. The driver is free for the next ride from here.
      setTrackingBooking((t) => (t?.bookingId === bookingId ? null : t))
      if (res.data?.upiQrCode) setQrData(res.data)
      else if (res.data?.message) toast(res.data.message, { duration: 7000 })
      else toast('Ride ended. Collect cash and tap "Cash received", or show the payment QR.', { duration: 7000 })
      load()
    } catch (err) {
      toast.error(errorText(err, 'Could not end the ride. Please try again.'))
    }
    setActionLoading(null)
  }

  const handleStartTrip = async (booking) => {
    setActionLoading(booking.bookingId + 'START')
    try {
      await startTrip(user.userId, booking.bookingId)
      setTrackingBooking({ ...booking, status: 'STARTED' })
      load()
    } catch { /* ignore */ }
    setActionLoading(null)
  }

  const handleCash = async (bookingId, amount) => {
    setActionLoading(bookingId + 'CASH')
    try {
      await markCashReceived(user.userId, bookingId, { amountReceived: amount })
      load()
    } catch (err) {
      toast.error(errorText(err, 'Could not record the cash payment. Please try again.'))
    }
    setActionLoading(null)
  }

  const busy = (b, action) => actionLoading === b.bookingId + action
  const filterChip = (on) => ({
    border: 0, cursor: 'pointer', fontFamily: 'inherit',
    background: on ? 'var(--pc-ink)' : 'var(--pc-wash)',
    color: on ? '#fff' : 'var(--pc-ink-2)',
  })

  return (
    <DashboardLayout navItems={navItems} role="ROLE_DRIVER">
      {cameraBookingId && (
        <CameraModal
          bookingId={cameraBookingId}
          driverId={user.userId}
          onPhotoCaptured={handlePhotoCapturedAndEndTrip}
          onClose={() => setCameraBookingId(null)}
        />
      )}
      {qrData && <QrModal qrData={qrData} onClose={() => setQrData(null)} />}
      {trackingBooking && (
        <div className="modal-overlay" style={overlayStyle}>
          <div className="modal-box" style={boxStyle(600)}>
            <div style={{ ...modalHead, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={modalTitle}><Icon name="nav" />Live Navigation</h3>
              <button type="button" aria-label="Close live navigation" onClick={() => setTrackingBooking(null)} style={{ background: 'rgba(255,255,255,0.12)', border: 'none', width: 32, height: 32, borderRadius: 8, cursor: 'pointer', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="x" size={16} /></button>
            </div>
            <div style={{ padding: 20 }}>
              <LiveTrackingMap
                bookingId={trackingBooking.bookingId}
                fromLat={trackingBooking.fromLat}
                fromLon={trackingBooking.fromLon}
                toLat={trackingBooking.toLat}
                toLon={trackingBooking.toLon}
                fromPlace={trackingBooking.fromPlace}
                toPlace={trackingBooking.toPlace}
                travelMembers={trackingBooking.travelMembers}
                isDriver={true}
                driverId={user.userId}
              />
            </div>
          </div>
        </div>
      )}

      <PageHead title="My Trips" sub={`${bookings.length} total assigned trips`} />

      <div className="pc-grid">
        <Panel span={12} title="Filter by status" meta={loading ? undefined : `${filtered.length} shown`}>
          <div className="pc-chips" role="group" aria-label="Filter trips by status">
            {FILTERS.map(f => (
              <button key={f} type="button" className="pc-chip" aria-pressed={filter === f}
                onClick={() => { setFilter(f); setCurrentPage(1) }}
                style={filterChip(filter === f)}>{f}</button>
            ))}
          </div>
        </Panel>

        {loading ? (
          <Panel span={12}><Skeleton rows={4} /></Panel>
        ) : filtered.length === 0 ? (
          <Panel span={12}>
            <Empty icon="car" title="No trips found">Trips assigned by owner will appear here</Empty>
          </Panel>
        ) : (
          paginatedItems.map(b => (
            <Panel key={b.bookingId} span={12} title={`${b.fromDate} – ${b.toDate}`} meta={<StatusPill status={b.status} />}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: 18 }}>
                <div style={{ flex: '1 1 280px', minWidth: 0 }}>
                  <div className="pc-route">
                    <i /><div>{b.fromPlace}<small>Pickup · {b.userName}</small></div>
                    <span className="pc-route-ln" /><span />
                    <i className="is-end" /><div>{b.toPlace}<small>Drop · {b.distanceKm?.toFixed(1)} km</small></div>
                  </div>
                  <div className="pc-chips" style={{ marginTop: 14 }}>
                    <span className="pc-chip"><Icon name="user" size={15} />{b.userName}</span>
                    {b.userPhone && <a className="pc-chip" href={telHref(b.userPhone)} aria-label={`Call ${b.userName || 'passenger'}`}><Icon name="phone" size={15} />Call</a>}
                    <span className="pc-chip"><Icon name="users" size={15} />{`${b.travelMembers} persons`}</span>
                    <span className="pc-chip"><Icon name="car" size={15} />{b.acType}</span>
                    {b.bookingType === 'HOUR_BASED' && (
                      <span className="pc-chip"><Icon name="clock" size={15} />{b.bookingHours}h @ {inr(b.pricePerHourAtBooking)}/hr</span>
                    )}
                  </div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 12, marginLeft: 'auto' }}>
                  <div style={{ textAlign: 'right' }}>
                    <div className="pc-figure" style={{ fontSize: 28, color: 'var(--pc-ink)' }}>{inr(b.totalAmount)}</div>
                    <small style={{ color: 'var(--pc-muted)', fontWeight: 700 }}>fare</small>
                    {b.advancePaid && (
                      <div style={{ fontSize: 12, color: 'var(--pc-muted)', marginTop: 2 }}>
                        {inr(b.advanceAmount)} paid in advance · <strong style={{ color: 'var(--pc-ink)' }}>collect {inr(b.amountDue)}</strong>
                      </div>
                    )}
                  </div>
                  <div className="pc-chips" style={{ justifyContent: 'flex-end' }}>
                    {b.status === 'PENDING' && (
                      <>
                        <button type="button" className="pc-btn pc-btn-ghost pc-btn-sm" onClick={() => handleAction(b.bookingId, 'REJECT')} disabled={busy(b, 'REJECT')}>
                          {busy(b, 'REJECT') ? '...' : <><Icon name="x" size={15} />Reject</>}
                        </button>
                        <button type="button" className="pc-btn pc-btn-sm" onClick={() => handleAction(b.bookingId, 'ACCEPT')} disabled={busy(b, 'ACCEPT')}>
                          {busy(b, 'ACCEPT') ? '...' : <><Icon name="check" size={15} />Accept</>}
                        </button>
                      </>
                    )}
                    {/* A confirmed trip has to be started before it can be ended or paid in cash -
                        the server refuses both otherwise (PaymentService). */}
                    {b.status === 'CONFIRMED' && (
                      <button type="button" className="pc-btn pc-btn-teal pc-btn-sm" onClick={() => handleStartTrip(b)} disabled={busy(b, 'START')}>
                        {busy(b, 'START') ? '...' : <><Icon name="nav" size={15} />Start trip</>}
                      </button>
                    )}
                    {b.status === 'STARTED' && (
                      <>
                        {!b.tripEndedAt && (
                          <button type="button" className="pc-btn pc-btn-sm" onClick={() => setTrackingBooking(b)}>
                            <Icon name="pin" size={15} />Track
                          </button>
                        )}
                        {b.tripEndedAt ? (
                          // Ended (e.g. on arrival at the drop point) but not yet paid: the driver
                          // picks how. endTrip again returns the existing open link/QR.
                          <button type="button" className="pc-btn pc-btn-teal pc-btn-sm" onClick={() => finishTrip(b.bookingId)} disabled={busy(b, 'END')}>
                            {busy(b, 'END') ? '...' : <><Icon name="check" size={15} />Show payment QR</>}
                          </button>
                        ) : (
                          <button type="button" className="pc-btn pc-btn-teal pc-btn-sm" onClick={() => handleEndTrip(b)} disabled={busy(b, 'END')}>
                            {busy(b, 'END') ? '...' : isCityRide(b)
                              ? <><Icon name="check" size={15} />End ride</>
                              : <><Icon name="camera" size={15} />End trip</>}
                          </button>
                        )}
                        <button type="button" className="pc-btn pc-btn-ghost pc-btn-sm" onClick={() => handleCash(b.bookingId, b.amountDue ?? b.totalAmount)} disabled={busy(b, 'CASH')}>
                          {busy(b, 'CASH') ? '...' : <><Icon name="wallet" size={15} />Cash received</>}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </Panel>
          ))
        )}
      </div>
      {!loading && filtered.length > 0 && <div style={{ marginTop: 16 }}><Pagination currentPage={currentPage} totalPages={totalPages} onPageChange={setCurrentPage} /></div>}
    </DashboardLayout>
  )
}
