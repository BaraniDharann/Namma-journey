import React, { useEffect, useState } from 'react'
import DashboardLayout from '../../components/DashboardLayout'
import { useAuth } from '../../context/AuthContext'
import { getDriverProfile, toggleDriverAvailability, updateDriverProfile, closeDriverAccount } from '../../utils/api'
import Icon from '../../components/dash/Icon'
import { Panel, PageHead, StatusPill, Skeleton } from '../../components/dash/ui'
import EarningsPanel from '../../components/driver/EarningsPanel'
import HomeAreaPanel from '../../components/driver/HomeAreaPanel'
import CloseAccountPanel from '../../components/profile/CloseAccountPanel'
import PrivateImage, { BlurredPhoto } from '../../components/PrivateImage'
import { F } from '../../utils/indianFormats'
import { maskPhone, maskEmail, maskId } from '../../utils/privacy'
import toast from 'react-hot-toast'

const errorText = (e, fallback) => e.response?.data?.error || e.response?.data?.message || fallback
const labelStyle = { display: 'block', fontSize: 13, fontWeight: 700, color: 'var(--pc-ink-2)', marginBottom: 6 }
const inputStyle = { width: '100%', padding: '8px 12px' }

const navItems = [
  { path: '/driver/dashboard', icon: '', label: 'Dashboard' },
  { path: '/driver/bookings', icon: '', label: 'My Trips' },
  { path: '/driver/profile', icon: '', label: 'Profile' },
]

const DOCS = [['photo', 'camera', 'Driver Photo'], ['licensePhoto', 'card', 'License'], ['aadhaarPhoto', 'shield', 'Aadhaar']]


export default function DriverProfile() {
  const { user, updateUser } = useAuth()
  const [profile, setProfile] = useState(null)
  const [loading, setLoading] = useState(true)
  const [toggling, setToggling] = useState(false)
  const [form, setForm] = useState(null) // non-null while editing
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')
  const [saved, setSaved] = useState(false)

  const startEdit = () => {
    const p = profile || {}
    setForm({ name: p.name || '', mobile: p.mobile || '', email: p.email || '', currentPassword: '' })
    setFormError(''); setSaved(false)
  }
  // Cleaned as typed to the official format (utils/indianFormats); the password is left as typed.
  const KIND = { name: 'name', mobile: 'mobile', email: 'email' }
  const setField = (k) => (e) => setForm((f) => ({ ...f, [k]: KIND[k] ? F[KIND[k]].clean(e.target.value) : e.target.value }))
  // Mobile is the login ID and email gets reset codes, so changing either asks for the password.
  const loginChanged = !!form && (form.mobile.trim() !== (profile?.mobile || '')
    || form.email.trim().toLowerCase() !== (profile?.email || '').toLowerCase())

  const saveEdit = async () => {
    const problem = F.name.error(form.name, 'Name') || F.mobile.error(form.mobile) || (form.email.trim() ? F.email.error(form.email) : '')
    if (problem) { setFormError(problem); return }
    setSaving(true); setFormError('')
    try {
      const res = await updateDriverProfile(user.userId, {
        name: form.name, mobile: form.mobile.trim(), email: form.email.trim(),
        currentPassword: loginChanged ? form.currentPassword : null,
      })
      setProfile(res.data)
      updateUser({ name: res.data.name, mobile: res.data.mobile, email: res.data.email })
      setForm(null); setSaved(true)
    } catch (e) {
      setFormError(errorText(e, 'Could not save your details'))
    } finally {
      setSaving(false)
    }
  }

  const imgUrl = (path) => {
    if (!path) return null
    if (path.startsWith('http')) return path
    return path.startsWith('/') ? path : `/${path}`
  }

  useEffect(() => {
    if (!user?.userId) return
    getDriverProfile(user.userId)
      .then(r => setProfile(r.data))
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [user?.userId])

  const handleToggleAvailability = async () => {
    if (toggling) return
    const newStatus = profile?.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE'
    setToggling(true)
    try {
      await toggleDriverAvailability(user.userId, newStatus)
      setProfile(prev => ({ ...prev, status: newStatus }))
    } catch {
      toast.error('Could not change your availability. Please try again.')
    } finally {
      setToggling(false)
    }
  }

  const d = profile || {}
  const isActive = d.status === 'ACTIVE'
  const initial = (d.name || user?.name || 'D')[0].toUpperCase()


  return (
    <DashboardLayout navItems={navItems} role="ROLE_DRIVER">
      <PageHead title="Driver Profile" sub="Manage your availability and details" />

      {loading ? (
        <div className="pc-grid"><Panel span={12}><Skeleton rows={5} /></Panel></div>
      ) : (
        <div className="pc-grid">
          <Panel
            span={7}
            title="Profile"
            meta={<StatusPill status={isActive ? 'ACTIVE' : 'INACTIVE'} />}
            action={!form && (
              <button type="button" className="pc-btn pc-btn-ghost" onClick={startEdit}>
                <Icon name="edit" />Edit
              </button>
            )}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 18 }}>
              {imgUrl(d.photo)
                ? <BlurredPhoto src={imgUrl(d.photo)} alt="Driver" style={{ width: 72, height: 72, borderRadius: 20, objectFit: 'cover', border: '3px solid var(--pc-line)' }} />
                : <div aria-hidden="true" style={{ width: 72, height: 72, borderRadius: 20, background: 'var(--pc-rail)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 30, fontWeight: 800, color: '#fff' }}>{initial}</div>
              }
              <div style={{ minWidth: 0 }}>
                <h2 style={{ fontWeight: 800, fontSize: 22, color: 'var(--pc-ink)', margin: '0 0 6px' }}>{d.name || user?.name || 'Driver'}</h2>
                <div className="pc-chips">
                  {d.emailVerified && <span className="pc-chip"><Icon name="check" size={14} />Verified</span>}
                  <span className="pc-chip">{isActive ? 'ACTIVE' : 'INACTIVE'}</span>
                </div>
              </div>
            </div>
            {saved && (
              <div className="alert-success" role="status" style={{ padding: '10px 14px', fontSize: 13.5, display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12 }}>
                <Icon name="check" size={16} />Your details are saved.
              </div>
            )}
            {form ? (
              <div style={{ display: 'grid', gap: 12 }}>
                <div>
                  <label htmlFor="drv-name" style={labelStyle}>Name</label>
                  <input id="drv-name" className="input-field" maxLength={F.name.max} value={form.name} onChange={setField("name")} style={inputStyle} />
                </div>
                <div>
                  <label htmlFor="drv-mobile" style={labelStyle}>Mobile (your login ID)</label>
                  <input id="drv-mobile" className="input-field" type="tel" inputMode="numeric" maxLength={10} value={form.mobile} onChange={setField('mobile')} style={inputStyle} />
                </div>
                <div>
                  <label htmlFor="drv-email" style={labelStyle}>Email</label>
                  <input id="drv-email" className="input-field" type="email" maxLength={F.email.max} value={form.email} onChange={setField('email')} style={inputStyle} />
                </div>
                {loginChanged && (
                  <div>
                    <label htmlFor="drv-password" style={labelStyle}>Current password</label>
                    <input id="drv-password" className="input-field" type="password" autoComplete="current-password" value={form.currentPassword} onChange={setField('currentPassword')} style={inputStyle} />
                    <div style={{ fontSize: 12, color: 'var(--pc-muted)', marginTop: 4 }}>Needed to change your mobile or email.</div>
                  </div>
                )}
                <div style={{ fontSize: 12.5, color: 'var(--pc-muted)' }}>
                  License and Aadhaar are verified documents; ask your owner or NammaJourney to change them.
                </div>
                {formError && <div className="pc-error" role="alert"><Icon name="alert" size={16} /><span>{formError}</span></div>}
                <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                  <button type="button" className="pc-btn pc-btn-ghost" onClick={() => setForm(null)} disabled={saving}>Cancel</button>
                  <button type="button" className="pc-btn" onClick={saveEdit} disabled={saving}>
                    <Icon name="check" />{saving ? 'Saving...' : 'Save changes'}
                  </button>
                </div>
              </div>
            ) : (
            <div className="pc-rows">
              {[
                ['Name', d.name || user?.name],
                ['Mobile', maskPhone(d.mobile || user?.mobile)],
                ['Email', maskEmail(d.email || user?.email)],
                ['License Number', maskId(d.licenseNumber)],
                ['Aadhaar Number', maskId(d.aadhaarNumber)],
                ['Joined', d.createdAt ? new Date(d.createdAt).toLocaleDateString('en-IN') : null],
              ].filter(([, v]) => v).map(([k, v]) => (
                <div key={k} className="pc-row" style={{ gridTemplateColumns: 'auto minmax(0, 1fr)' }}>
                  <span style={{ color: 'var(--pc-muted)', fontWeight: 700 }}>{k}</span>
                  <b style={{ textAlign: 'right', color: 'var(--pc-ink-2)', overflowWrap: 'anywhere' }}>{v}</b>
                </div>
              ))}
            </div>
            )}
          </Panel>

          <Panel span={5} title="Availability" meta={isActive ? 'online' : 'offline'}>
            <p style={{ margin: '0 0 6px', fontWeight: 800, fontSize: 16, color: isActive ? 'var(--pc-good)' : 'var(--pc-bad)' }}>
              {isActive ? 'Available for Trips' : 'Offline - Not Available'}
            </p>
            <p style={{ margin: '0 0 16px', fontSize: 13.5, color: 'var(--pc-muted)', fontWeight: 600 }}>
              {isActive ? 'You will receive new trip requests' : 'You won\'t receive any trip requests'}
            </p>
            <button
              type="button"
              className="pc-switch"
              role="switch"
              aria-checked={isActive}
              aria-label="Available for trips"
              onClick={handleToggleAvailability}
              disabled={toggling}
            >
              <span className="pc-switch-track" />
              {isActive ? 'Online' : 'Offline'}
            </button>
          </Panel>

          {d.servesCity !== false && <HomeAreaPanel driverId={user.userId} />}

          <Panel span={12} title="Documents" meta={`${DOCS.filter(([key]) => d[key]).length} of ${DOCS.length} uploaded`}>
            <p style={{ margin: '0 0 12px', fontSize: 12.5, color: 'var(--pc-muted)', display: 'flex', alignItems: 'center', gap: 6 }}>
              <Icon name="lock" size={14} />Blurred for your privacy.
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
              {DOCS.map(([key, icon, label]) => (
                <div key={key} style={{ padding: 14, textAlign: 'center', borderRadius: 16, background: 'var(--pc-panel)', border: `1.5px solid ${d[key] ? 'var(--pc-brand-deep)' : 'var(--pc-line)'}` }}>
                  {imgUrl(d[key])
                    ? <div style={{ marginBottom: 8 }}><PrivateImage src={imgUrl(d[key])} alt={label} /></div>
                    : <div style={{ marginBottom: 8, width: '100%', height: 96, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--pc-wash)', borderRadius: 12, border: '2px dashed var(--pc-line)', color: 'var(--pc-muted)' }}><Icon name={icon} size={28} /></div>
                  }
                  <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--pc-ink)', marginBottom: 4 }}>{label}</div>
                  <div style={{ fontSize: 11.5, fontWeight: 700, color: d[key] ? 'var(--pc-brand-deep)' : 'var(--pc-muted)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    {d[key] ? <><Icon name="check" size={13} />Uploaded</> : 'Not uploaded'}
                  </div>
                </div>
              ))}
            </div>
          </Panel>

          {d.fleet === 'INDEPENDENT' && <EarningsPanel driverId={user.userId} />}

          <CloseAccountPanel onClose={(password) => closeDriverAccount(user.userId, password)} />
        </div>
      )}
    </DashboardLayout>
  )
}
