import axios from 'axios'
import toast from 'react-hot-toast'
import { idempotencyHeaders } from './idempotency'
import { shrinkFormDataImages } from './shrinkImage'
import { describeSuccess } from './actionSuccess'

const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || '/api',
  headers: {
    'Content-Type': 'application/json',
  },
  timeout: 15000,
})

api.interceptors.request.use((config) => {
  // localStorage can throw SecurityError (storage partitioning, blocked 3rd-party storage);
  // an uncaught throw here would reject every outgoing request.
  let token = null
  try { token = localStorage.getItem('nj_token') } catch { /* treat as logged out */ }
  if (token) config.headers.Authorization = `Bearer ${token}`
  // The axios instance defaults to Content-Type: application/json. When the caller passes
  // FormData (multipart upload), that default suppresses axios's auto-boundary detection,
  // so Spring sees no parts. Drop the header for FormData and let axios + the browser pick
  // the right Content-Type (with boundary) themselves.
  if (typeof FormData !== 'undefined' && config.data instanceof FormData) {
    if (config.headers && 'Content-Type' in config.headers) delete config.headers['Content-Type']
    if (config.headers && 'content-type' in config.headers) delete config.headers['content-type']
  }
  return config
})

// Every upload (driver sign-up, document resubmission, owner sign-up, owner adding a driver,
// end-of-trip photo) goes through here, so photos are shrunk once for all of them.
api.interceptors.request.use(async (config) => {
  if (typeof FormData !== 'undefined' && config.data instanceof FormData) {
    config.data = await shrinkFormDataImages(config.data)
  }
  return config
})

// 503 = the server is overloaded (DB pool, timeouts), not "your session ended": it must never
// clear the token. Reads are retried after Retry-After plus jitter, so a surge's clients don't
// all come back in the same instant. Writes are not: only the caller knows if one is safe to resend.
const BUSY_RETRIES = 2
export function busyRetryDelayMs(retryAfter, random = Math.random) {
  const seconds = Number.parseInt(retryAfter, 10)
  const base = Number.isFinite(seconds) ? Math.min(Math.max(seconds, 1), 10) : 2
  return base * 1000 + Math.floor(random() * 1000)
}

// Every write that succeeds raises the success popup (CelebrationProvider listens). A call can opt
// out with { _silent: true } or { _noSuccess: true }; describeSuccess skips background calls.
function announceSuccess(res) {
  const cfg = res?.config
  if (!cfg || cfg._silent || cfg._noSuccess || typeof window === 'undefined') return
  const info = describeSuccess(cfg.method, cfg.url, cfg.data)
  if (!info) return
  try { window.dispatchEvent(new CustomEvent('nj:action-success', { detail: info })) } catch { /* old browser */ }
}

api.interceptors.response.use(
  (res) => { announceSuccess(res); return res },
  (err) => {
    const cfg = err.config
    if (err.response?.status === 503 && cfg && (cfg.method || 'get').toLowerCase() === 'get'
        && (cfg._busyRetries || 0) < BUSY_RETRIES) {
      cfg._busyRetries = (cfg._busyRetries || 0) + 1
      // One shared toast id: a dashboard's 30 parallel reads show one message, not 30.
      if (!cfg._silent) toast('Server is busy, retrying...', { id: 'api-busy', duration: 4000 })
      const h = err.response.headers
      const delay = busyRetryDelayMs(typeof h?.get === 'function' ? h.get('retry-after') : h?.['retry-after'])
      return new Promise((resolve) => setTimeout(resolve, delay)).then(() => api(cfg))
    }
    if (err.response?.status === 401) {
      const isAuthRequest = err.config?.url?.includes('/auth/')
      if (!isAuthRequest) {
        try {
          localStorage.removeItem('nj_token')
          localStorage.removeItem('nj_user')
        } catch { /* storage unavailable — in-memory clear below still runs */ }
        // Notify AuthContext so in-memory user/token are cleared before the navigation;
        // otherwise the dashboard renders one stale frame before /login mounts.
        try { window.dispatchEvent(new Event('nj_auth_expired')) } catch { /* SSR safety */ }
        // Don't bounce the user mid-flow if they're already on a public page.
        if (!/^\/(login|signup|driver\/login|owner\/login|packages\/|$)/.test(window.location.pathname)) {
          window.location.href = '/login'
        }
      }
    }
    // Show user-friendly error toast (skip 401 redirects and silent requests)
    const isAuthRedirect = err.response?.status === 401 && !err.config?.url?.includes('/auth/')
    const isSilent = err.config?._silent
    if (!isAuthRedirect && !isSilent) {
      const status = err.response?.status
      const serverMsg = err.response?.data?.error || err.response?.data?.message || ''
      const friendlyMap = {
        'Review already submitted': 'You have already submitted a review for this booking',
        'Booking not found': 'This booking could not be found',
        'Unauthorized': 'You are not authorized to perform this action',
        'Driver not found': 'Driver information is currently unavailable',
        'Pricing not set': 'Pricing has not been configured yet',
      }
      const friendly = Object.entries(friendlyMap).find(([k]) => serverMsg.includes(k))?.[1]
      const message = friendly
        || (status === 400 ? (serverMsg || 'The information you entered is not valid. Please check and try again')
          : status === 403 ? (serverMsg.includes('shared demo account') ? serverMsg : 'Access denied. Please log in with the correct account')
          : status === 404 ? 'The requested information was not found'
          : status === 409 ? 'This action has already been completed'
          : status === 422 ? (serverMsg || 'Please check the details and try again')
          : status === 429 ? 'Too many requests. Please wait a moment and try again'
          : status >= 500 ? 'Our servers are temporarily unavailable. Please try again in a moment'
          : err.code === 'ECONNABORTED' ? 'The request took too long. Please check your connection and try again'
          : !err.response ? 'Unable to reach the server. Please check your internet connection'
          : serverMsg || 'Something went wrong. Please try again')
      // Coalesce repeated errors so a burst of failed calls (e.g. 12 monthly revenue requests)
      // shows a single toast instead of stacking. Use status-class as the toast id for 4xx/5xx.
      const toastId = status >= 500 ? 'api-error-server'
        : status === 401 ? 'api-error-auth'
        : status === 403 ? 'api-error-forbidden'
        : status === 404 ? 'api-error-notfound'
        : !err.response ? 'api-error-network'
        : `api-error-${err.config?.url}`
      toast.error(message, { duration: 4000, id: toastId })
    }
    return Promise.reject(err)
  }
)

// --- In-memory GET cache with TTL + in-flight dedup ---
const cache = new Map()
const inflight = new Map()
const CACHE_TTL = 30000 // 30 seconds

function cachedGet(url, ttl = CACHE_TTL, silent = false) {
  const now = Date.now()
  const cached = cache.get(url)
  if (cached && now - cached.time < ttl) {
    return Promise.resolve(cached.data)
  }
  const pending = inflight.get(url)
  if (pending) return pending
  const req = api.get(url, silent ? { _silent: true } : {})
    .then((res) => {
      cache.set(url, { data: res, time: now })
      inflight.delete(url)
      return res
    })
    .catch((err) => {
      inflight.delete(url)
      throw err
    })
  inflight.set(url, req)
  return req
}

export function invalidateCache(urlPattern) {
  for (const key of cache.keys()) {
    if (key.includes(urlPattern)) cache.delete(key)
  }
}

// Everything cached belongs to whoever was signed in: cleared on login and logout, so the next
// account in this tab never sees the last one's bookings, drivers or /owner/me.
export const clearApiCache = () => invalidateCache('')

// --- Debounce utility ---
const debounceTimers = new Map()
function debouncedGet(url, delay = 300) {
  return new Promise((resolve, reject) => {
    const existing = debounceTimers.get(url)
    if (existing) clearTimeout(existing)
    debounceTimers.set(url, setTimeout(() => {
      debounceTimers.delete(url)
      api.get(url).then(resolve).catch(reject)
    }, delay))
  })
}

// Auth APIs
// Ends every session of this account on the server (token_version bump), not just this tab's.
// The token is passed in, not read from storage: the request interceptor runs asynchronously,
// after logout has already removed it, so the call would otherwise go out unauthenticated.
export const logoutEverywhere = (token) => api.post('/auth/logout', null, {
  _silent: true,
  headers: token ? { Authorization: `Bearer ${token}` } : {},
})
export const sendOtp = (email) => api.post('/auth/otp/send', { email })
export const userSignup = (data) => api.post('/auth/user/signup', data)
export const userLogin = (data) => api.post('/auth/user/login', data)
// A Google-only traveller saves a password once. The token is passed explicitly because this runs
// before the session is stored (the login page redirects the moment it is).
export const saveUserPassword = (userId, password, token) =>
  api.put(`/user/${userId}/password`, { password }, token ? { headers: { Authorization: `Bearer ${token}` } } : undefined)
export const googleLogin = (token) => api.post('/auth/user/login', { loginType: 'GOOGLE', token })
export const driverLogin = (data) => api.post('/auth/driver/login', data)
// Self-signup uploads four photos, so give it the same generous timeout as owner-created drivers.
export const driverSignup = (formData) => api.post('/auth/driver/signup', formData, { timeout: 60000 })
export const driverVerifySignupEmail = (email, otp) => api.post('/auth/driver/signup/verify-email', { email, otp })
export const ownerLogin = (data) => api.post('/auth/owner/login', data)
export const driverVerifyOtp = (data) => api.post('/auth/driver/verify-otp', data)
export const driverForgotPassword = (data) => api.post('/auth/driver/forgot-password', data)
export const driverRequestResetOtp = (mobile) => api.post('/auth/driver/request-reset-otp', { mobile })
export const ownerForgotPassword = (data) => api.post('/auth/owner/forgot-password', data)
export const userForgotPassword = (data) => api.post('/user/forgot-password', data)

// Travels owner onboarding: apply, fix a rejected application, replace the emailed password.
export const publicCities = () => api.get('/public/cities')
export const ownerSignup = (formData) => api.post('/auth/owner/signup', formData, { timeout: 60000 })
export const ownerResubmitPrefill = (token) => api.get(`/auth/owner/resubmit/${encodeURIComponent(token)}`)
export const ownerResubmit = (token, formData) =>
  api.post(`/auth/owner/resubmit/${encodeURIComponent(token)}`, formData, { timeout: 60000 })
export const ownerChangePassword = (data) => api.post('/owner/change-password', data)

// NammaJourney admin: reviewing owner applications.
export const adminLogin = (data) => api.post('/auth/admin/login', data)
export const adminOwners = (status) => api.get('/admin/owners', { params: { status } })
export const adminOwner = (id) => api.get(`/admin/owners/${id}`)
export const adminOwnerCheck = (id, type, data) => api.put(`/admin/owners/${id}/checks/${type}`, data)
export const adminApproveOwner = (id) => api.post(`/admin/owners/${id}/approve`)
export const adminRejectOwner = (id, reason) => api.post(`/admin/owners/${id}/reject`, { reason })
export const adminResendCredentials = (id) => api.post(`/admin/owners/${id}/resend-credentials`)

// Place Search API (debounced to avoid flooding on keystrokes)
export const searchPlaces = (query) => debouncedGet(`/places/search?q=${encodeURIComponent(query)}`, 350)

// Route Preview API
export const getRoutePreview = (fromLat, fromLon, toLat, toLon) =>
  api.get(`/user/route-preview?fromLat=${fromLat}&fromLon=${fromLon}&toLat=${toLat}&toLon=${toLon}`)

// User APIs
export const createBooking = (userId, data, idempotencyKey) => api.post(`/user/${userId}/bookings`, data, { headers: idempotencyHeaders(idempotencyKey) }).then(res => { invalidateCache('bookings'); return res })
export const getUserBookings = (userId) => cachedGet(`/user/${userId}/bookings`)
export const getBookingById = (userId, bookingId) => api.get(`/user/${userId}/bookings/${bookingId}`)
export const updateBooking = (userId, bookingId, data) => api.put(`/user/${userId}/bookings/${bookingId}`, data).then(res => { invalidateCache('bookings'); return res })
export const deleteBooking = (userId, bookingId) => api.delete(`/user/${userId}/bookings/${bookingId}`).then(res => { invalidateCache('bookings'); invalidateCache('payments'); invalidateCache('revenue'); return res })
export const submitReview = (userId, bookingId, data) => api.post(`/user/${userId}/bookings/${bookingId}/reviews`, data).then(res => { invalidateCache('reviews'); return res })
export const initiatePayment = (userId, bookingId, data, idempotencyKey) => api.post(`/user/${userId}/bookings/${bookingId}/payment`, data, { headers: idempotencyHeaders(idempotencyKey) }).then(res => { invalidateCache('payments'); return res })
/** Online (Razorpay) payment: the server creates the order for the booking's fare, then verifies Checkout's signature. */
export const createRazorpayOrder = (userId, bookingId) => api.post(`/user/${userId}/bookings/${bookingId}/payment/razorpay/order`)
export const verifyRazorpayPayment = (userId, bookingId, data) => api.post(`/user/${userId}/bookings/${bookingId}/payment/razorpay/verify`, data).then(res => { invalidateCache('payments'); invalidateCache('bookings'); return res })
export const getUserPayments = (userId) => cachedGet(`/user/${userId}/payments`)
/** Uncached and silent: for the background check that celebrates a verified payment. */
export const pollUserBookings = (userId) => api.get(`/user/${userId}/bookings`, { _silent: true })
export const pollUserPayments = (userId) => api.get(`/user/${userId}/payments`, { _silent: true })
export const getTripSummary = (userId, bookingId) => api.get(`/user/${userId}/bookings/${bookingId}/summary`)

// Ride safety (Telegram updates, emergency contacts, safety check, SOS)
export const getUserTelegramStatus = (userId) => api.get(`/user/${userId}/telegram`, { _silent: true })
export const createUserTelegramLink = (userId) => api.post(`/user/${userId}/telegram-link`)
export const getEmergencyContacts = (userId) => api.get(`/user/${userId}/emergency-contacts`)
export const addEmergencyContact = (userId, contact) => api.post(`/user/${userId}/emergency-contacts`, contact)
export const inviteEmergencyContact = (userId, contactId) => api.post(`/user/${userId}/emergency-contacts/${contactId}/invite`)
export const removeEmergencyContact = (userId, contactId) => api.delete(`/user/${userId}/emergency-contacts/${contactId}`)
export const getTripSafety = (userId, bookingId) => api.get(`/user/${userId}/bookings/${bookingId}/safety`, { _silent: true })
export const answerSafetyCheck = (userId, bookingId, safe) => api.post(`/user/${userId}/bookings/${bookingId}/safety/answer`, { safe })
export const pressSos = (userId, bookingId) => api.post(`/user/${userId}/bookings/${bookingId}/sos`)
/** Public: the share-trip page, opened without logging in. */
export const getSharedTrip = (token) => api.get(`/public/trips/${encodeURIComponent(token)}`, { _silent: true })

// Driver APIs
export const getDriverBookings = (driverId) => cachedGet(`/driver/${driverId}/bookings`)
// Ride Now: the one ride offered right now (204 when none). Uncached, because an offer lives for
// seconds, and silent, because it runs in the background on every online phone.
export const getDriverOffer = (driverId) => api.get(`/driver/${driverId}/offer`, { _silent: true })
export const reportDriverPresence = (driverId, latitude, longitude) => api.put(`/driver/${driverId}/presence`, { latitude, longitude }, { _silent: true })
// Where a driver works: State -> District -> Town. Picking a town creates its City-ride zone.
export const getPlaceStates = () => cachedGet('/public/places/states', 300000, true)
export const getPlaces = (state) => api.get('/public/places', { params: { state }, _silent: true })
export const getDriverHomeArea = (driverId) => api.get(`/driver/${driverId}/home-area`, { _silent: true })
export const setDriverHomeArea = (driverId, area) => api.put(`/driver/${driverId}/home-area`, area)
// Before a City ride is booked: is the pickup in a zone, and how many free drivers are near it.
export const getCityAvailability = (lat, lon) => api.get('/user/city-availability', { params: { lat, lon }, _silent: true })
// Platform admin: waiting riders and free drivers per H3 hexagon in one zone.
export const getZoneHeatmap = (cityId) => api.get(`/owner/cities/${cityId}/heatmap`)
export const updateDriverModes = (driverId, modes) => api.put(`/driver/${driverId}/modes`, modes).then(res => { invalidateCache('driver'); return res })
// City mode: fares for bike, auto and car over one route, and the owner's fare settings.
export const getCityFareEstimate = ({ fromLat, fromLon, toLat, toLon }) => api.get('/user/city-fares/estimate', { params: { fromLat, fromLon, toLat, toLon }, _silent: true })
// Every demo owner's price for one Trip (cars). Short cache: the same route/date/days/members is asked often while a rider compares.
export const getTripQuotes = (params) => cachedGet(`/user/trip-quotes?${new URLSearchParams(params).toString()}`, 30000, true)
export const getCityFares = () => api.get('/owner/city-fares')
export const getCities = () => api.get('/owner/cities')
export const createCity = (city) => api.post('/owner/cities', city)
export const updateCity = (id, city) => api.put(`/owner/cities/${id}`, city)
export const setCityFare = (vehicleType, fare) => api.put(`/owner/city-fares/${vehicleType}`, fare)
export const updateDriverVehicle = (driverId, vehicle) => api.put(`/owner/drivers/${driverId}/vehicle`, vehicle).then(res => { invalidateCache('drivers'); return res })
export const driverBookingAction = (driverId, bookingId, action) => api.post(`/driver/${driverId}/bookings/${bookingId}/action`, { action }).then(res => { invalidateCache('bookings'); return res })
export const endTrip = (driverId, bookingId) => api.post(`/driver/${driverId}/bookings/${bookingId}/end-trip`).then(res => { invalidateCache('bookings'); invalidateCache('payments'); return res })
export const markCashReceived = (driverId, bookingId, data) => api.post(`/driver/${driverId}/bookings/${bookingId}/cash-payment`, data).then(res => { invalidateCache('bookings'); invalidateCache('payments'); return res })
// Telegram trip alerts are mandatory for drivers: { required, linked } decides whether the app
// shows only the connect screen. The link is the driver's own one-time t.me connect link.
export const getDriverTelegramStatus = (driverId) => api.get(`/driver/${driverId}/telegram`, { _silent: true })
// Where a driver's application stands. Silent: the gate shows its own retry screen on failure.
export const getDriverVerification = (driverId) => api.get(`/driver/${driverId}/verification`, { _silent: true })
export const resubmitDriverDocuments = (driverId, formData) => api.put(`/driver/${driverId}/documents`, formData, { timeout: 60000, _silent: true })
export const createOwnTelegramLink = (driverId) => api.post(`/driver/${driverId}/telegram-link`)
export const startTrip = (driverId, bookingId) => api.post(`/driver/${driverId}/bookings/${bookingId}/start-trip`).then(res => { invalidateCache('bookings'); return res })
export const uploadEndTripPhoto = (driverId, bookingId, photoFile) => {
  const formData = new FormData()
  formData.append('photo', photoFile)
  // Don't set Content-Type — axios fills in the multipart boundary automatically when given FormData.
  return api.post(`/driver/${driverId}/bookings/${bookingId}/end-trip-photo`, formData, { timeout: 60000 })
    .then(res => { invalidateCache('bookings'); return res })
}
// Live tracking runs on a 5s poll (reader) and a 3s publish (driver). Both are background
// chatter the user never triggered, and "no fix yet" is a normal 404 on a trip that hasn't
// started — so neither may raise a toast. Callers already treat failure as "no update".
export const getDriverLocation = (bookingId) => api.get(`/driver/location/${bookingId}`, { _silent: true })
export const updateDriverLocation = (data) => api.post(`/driver/location/update`, data, { _silent: true })

// Owner APIs
export const getOwnerBookings = () => cachedGet('/owner/bookings')
export const getAllReviews = () => cachedGet('/owner/reviews')
export const getPendingPayments = () => cachedGet('/owner/payments/pending')
// City-ride UPI payments and City rides: the platform owner's screens (403 for other owners).
export const getPendingCityPayments = () => api.get('/owner/platform/payments/pending')
export const getCityRides = () => api.get('/owner/platform/city-rides')
/** Independent drivers' balances and UPI IDs; recording a transfer changes them, so never cached. */
export const getPayouts = () => api.get('/owner/payouts')
export const recordPayout = (driverId, data) => api.post(`/owner/payouts/${driverId}`, data)
export const verifyPayment = (paymentId) => api.post(`/owner/payments/${paymentId}/verify`).then(res => { invalidateCache('payments'); invalidateCache('bookings'); invalidateCache('revenue'); return res })
// vehicleId is optional: without it the driver's usual car goes on the trip. Silent: the modal shows the API's message.
export const assignDriver = (bookingId, driverId, vehicleId) => api.post(`/owner/bookings/${bookingId}/assign-driver`, { driverId, vehicleId: vehicleId || null }, { _silent: true }).then(res => { invalidateCache('bookings'); return res })
// Free drivers and suitable free cars for one Trip, each driver's usual car marked.
export const getAssignOptions = (bookingId) => api.get(`/owner/bookings/${bookingId}/assign-options`, { _silent: true })
export const getDriverTripPhoto = (bookingId) => api.get(`/owner/bookings/${bookingId}/driver-photo`)
export const getDailyRevenue = (date) => api.get(`/owner/revenue/daily?date=${date}`)
export const getMonthlyRevenue = (year, month, opts = {}) => api.get(`/owner/revenue/monthly?year=${year}&month=${month}`, opts.silent ? { _silent: true } : {})
// All 12 months in one request — the chart used to fire getMonthlyRevenue twelve times per view.
export const getMonthlyRevenueSeries = (year, opts = {}) => api.get(`/owner/revenue/monthly-series?year=${year}`, opts.silent ? { _silent: true } : {})
export const getYearlyRevenue = (year) => api.get(`/owner/revenue/yearly?year=${year}`)

// Who is signed in: travels name, Owner ID, masked bank, assignment mode, and `platform` (NJO-0001 only).
export const getOwnerMe = () => cachedGet('/owner/me', 60000, true)
// Trip prices per car category, and whether Trips are assigned automatically or by hand.
export const getTripRates = () => api.get('/owner/trip-rates')
export const setTripRate = (category, rate) => api.put(`/owner/trip-rates/${category}`, rate, { _silent: true })
export const setAssignmentMode = (mode) => api.put('/owner/assignment-mode', { mode }, { _silent: true }).then(res => { invalidateCache('/owner/me'); return res })

// The owner's cars. Writes are silent: the Vehicles page shows the API's message itself.
export const getOwnerVehicles = () => api.get('/owner/vehicles')
export const createVehicle = (formData) => api.post('/owner/vehicles', formData, { timeout: 60000, _silent: true })
export const updateVehicle = (id, data) => api.put(`/owner/vehicles/${id}`, data, { _silent: true })
export const deactivateVehicle = (id) => api.post(`/owner/vehicles/${id}/deactivate`, null, { _silent: true })
export const activateVehicle = (id) => api.post(`/owner/vehicles/${id}/activate`, null, { _silent: true })
// City / Travel / Off for one car; a City car names its driver. Pairing changes the driver too.
export const setVehicleMode = (id, mode, driverId) =>
  api.put(`/owner/vehicles/${id}/mode`, { mode, driverId: driverId ?? null }, { _silent: true }).then(res => { invalidateCache('drivers'); return res })
// City rides done in my City cars: what the platform owes me, or I owe it.
export const getCityEarnings = () => api.get('/owner/city-earnings')
// Platform owner: travels owners' City-ride balances, and recording a UPI transfer with one.
export const getOwnerPayouts = () => api.get('/owner/owner-payouts')
export const recordOwnerPayout = (ownerId, data) => api.post(`/owner/owner-payouts/${ownerId}`, data)
// Driver creation does multipart upload + DB writes + dispatches a welcome email — give it a
// longer timeout than the default 15s and let axios pick the multipart boundary itself.
export const createDriver = (formData) => api.post('/owner/drivers', formData, { timeout: 60000 })
  .then(res => { invalidateCache('drivers'); return res })
export const getOwnerDrivers = () => cachedGet('/owner/drivers')
// Independent City-ride drivers: platform owner only.
export const getIndependentDrivers = () => api.get('/owner/platform/drivers')
// My own drivers' licence (Sarathi) and RC (Vahan) checks; both must be VERIFIED before approving.
export const getDriverChecks = (driverId) => api.get(`/owner/drivers/${driverId}/checks`)
export const recordDriverCheck = (driverId, type, result, note) =>
  api.put(`/owner/drivers/${driverId}/checks/${type}`, { result, note }, { _silent: true })
export const setDriverDefaultVehicle = (driverId, vehicleId) =>
  api.put(`/owner/drivers/${driverId}/default-vehicle`, { vehicleId }, { _silent: true }).then(res => { invalidateCache('drivers'); return res })
// Uncached on purpose: an owner deciding on an application must always see the current state,
// and the document URLs are signed and expire.
export const getDriverApplications = (status) => api.get('/owner/driver-applications', { params: { status } })
export const approveDriver = (driverId, opts = {}) => api.post(`/owner/drivers/${driverId}/approve`, null, opts.silent ? { _silent: true } : {})
  .then(res => { invalidateCache('drivers'); return res })
export const rejectDriver = (driverId, reason, opts = {}) => api.post(`/owner/drivers/${driverId}/reject`, { reason }, opts.silent ? { _silent: true } : {})
  .then(res => { invalidateCache('drivers'); return res })
export const getOwnerDriverById = (driverId) => api.get(`/owner/drivers/${driverId}`)
export const deleteOwnerDriver = (driverId) => api.delete(`/owner/drivers/${driverId}`)
  .then(res => { invalidateCache('drivers'); return res })
// Mints a one-time Telegram onboarding link. POST, not GET, because the response is a
// credential — whoever opens it can accept and reject that driver's trips until redeemed.
// Each call revokes the previous link, so it must never be issued speculatively on render.
export const createDriverTelegramLink = (driverId) => api.post(`/owner/drivers/${driverId}/telegram-link`)
  .then(res => { invalidateCache('drivers'); return res })
export const getDriverProfile = (driverId) => api.get(`/driver/${driverId}/profile`)
export const getDriverEarnings = (driverId) => api.get(`/driver/${driverId}/earnings`)
export const setDriverPayoutUpi = (driverId, upiId) => api.put(`/driver/${driverId}/payout-upi`, { upiId })
// Commission a driver owes on cash rides, paid to the owner's UPI and confirmed by the owner
export const getDriverDues = (driverId) => api.get(`/driver/${driverId}/dues`)
export const submitDriverDuesPayment = (driverId, amount, utr) => api.post(`/driver/${driverId}/dues/payments`, { amount, utr })
export const payDriverDuesOnline = (driverId) => api.post(`/driver/${driverId}/dues/pay-online`, null, { _noSuccess: true })
export const getPendingDues = () => api.get('/owner/dues/pending')
export const confirmDues = (paymentId) => api.post(`/owner/dues/${paymentId}/confirm`)
export const rejectDues = (paymentId) => api.post(`/owner/dues/${paymentId}/reject`)
export const toggleDriverAvailability = (driverId, status) => api.put(`/driver/${driverId}/availability`, { status }).then(res => { invalidateCache('driver'); return res })
export const updateUserProfile = (userId, data) => api.put(`/user/${userId}/profile`, data).then(res => { invalidateCache('profile'); return res })

// Own-profile edits and "Delete account" (the account is closed: details wiped, history kept).
// Silent: each screen shows the API's reason itself ("Current password is wrong", open trips, ...).
export const updateDriverProfile = (driverId, data) => api.put(`/driver/${driverId}/profile`, data, { _silent: true })
export const updateOwnerDetails = (data) => api.put('/owner/me', data, { _silent: true }).then(res => { invalidateCache('/owner/me'); return res })
export const updateOwnerPayout = (data) => api.put('/owner/me/payout', data, { _silent: true }).then(res => { invalidateCache('/owner/me'); return res })
export const getOwnerClosurePreview = () => api.get('/owner/me/closure-preview', { _silent: true })
export const closeUserAccount = (userId, password) => api.post(`/user/${userId}/close`, { password }, { _silent: true })
export const closeDriverAccount = (driverId, password) => api.post(`/driver/${driverId}/close`, { password }, { _silent: true })
export const closeOwnerAccount = (password) => api.post('/owner/me/close', { password }, { _silent: true })

// Public APIs (silent — landing page has fallbacks)
export const getPublicReviews = () => cachedGet('/public/reviews', 5000, true)
// Trip prices by car category; only the categories that are priced come back.
export const getPublicTripRates = () => cachedGet('/public/trip-rates', 60000, true)
export const getPublicCityFares = () => cachedGet('/public/city-fares', 60000, true)

// Travel Package APIs (Public)
export const getPublicPackages = (params = {}) => {
  const query = new URLSearchParams(params).toString()
  return cachedGet(`/public/packages${query ? '?' + query : ''}`, 60000, true)
}
export const getPublicPackageById = (id) => cachedGet(`/public/packages/${id}`, 60000)

// Travel Package APIs (User)
export const bookPackage = (userId, data, idempotencyKey) => api.post(`/user/${userId}/package-bookings`, data, { headers: idempotencyHeaders(idempotencyKey) }).then(res => { invalidateCache('package-bookings'); return res })
export const getUserPackageBookings = (userId) => cachedGet(`/user/${userId}/package-bookings`)
export const cancelPackageBooking = (userId, bookingId, reason) => api.post(`/user/${userId}/package-bookings/${bookingId}/cancel`, { reason }).then(res => { invalidateCache('package-bookings'); return res })

// Travel Package APIs (Owner)
export const getOwnerPackages = () => cachedGet('/owner/packages')
export const createPackage = (data) => api.post('/owner/packages', data).then(res => { invalidateCache('packages'); return res })
export const updatePackage = (id, data) => api.put(`/owner/packages/${id}`, data).then(res => { invalidateCache('packages'); return res })
export const togglePackage = (id) => api.post(`/owner/packages/${id}/toggle`).then(res => { invalidateCache('packages'); return res })
export const deletePackage = (id) => api.delete(`/owner/packages/${id}`).then(res => { invalidateCache('packages'); return res })
export const getOwnerPackageBookings = (status) => {
  const query = status ? `?status=${status}` : ''
  return cachedGet(`/owner/package-bookings${query}`)
}
export const confirmPackageBooking = (bookingId) => api.post(`/owner/package-bookings/${bookingId}/confirm`).then(res => { invalidateCache('package-bookings'); return res })
export const cancelOwnerPackageBooking = (bookingId, reason) => api.post(`/owner/package-bookings/${bookingId}/cancel`, { reason }).then(res => { invalidateCache('package-bookings'); return res })
export const completePackageBooking = (bookingId) => api.post(`/owner/package-bookings/${bookingId}/complete`).then(res => { invalidateCache('package-bookings'); return res })

// Notification APIs
// The bell polls these every 10s in the background. The user never asked for them, so a failure
// must not raise a toast — otherwise one bad poll re-arms the same toast forever and buries
// whatever the page is actually telling them.
export const getNotifications = (recipientId, role) =>
  api.get(`/notifications?recipientId=${recipientId}&role=${role}`, { _silent: true })

export const getUnreadCount = (recipientId, role) =>
  api.get(`/notifications/unread-count?recipientId=${recipientId}&role=${role}`, { _silent: true })

export const markNotificationAsRead = (notificationId) =>
  api.put(`/notifications/${notificationId}/read`)

export const markAllNotificationsAsRead = (recipientId, role) =>
  api.put(`/notifications/read-all?recipientId=${recipientId}&role=${role}`)

// The bell now polls only the count (see components/notificationPoll.js). cachedGet's short TTL
// and in-flight dedup fold the focus + visibilitychange pair, and React StrictMode's double
// effect, into one request. Call invalidateCache('/notifications') after marking anything read.
export const getUnreadCountCached = (recipientId, role) =>
  cachedGet(`/notifications/unread-count?recipientId=${recipientId}&role=${role}`, 2000, true)

// Fetched when the panel opens, not on a timer. The server caps it anyway (default 50).
export const getLatestNotifications = (recipientId, role, limit = 50) =>
  api.get(`/notifications?recipientId=${recipientId}&role=${role}&limit=${limit}`, { _silent: true })

export default api
