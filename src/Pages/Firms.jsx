import { useEffect, useState, useRef, useCallback } from 'react'
import { supabase } from '../lib/supabase'

const EMPTY = { name: '', street: '', num: '', tk: '', city: '', country: 'Ιταλία', contact: '', phone: '', email: '', maps_link: '', notes: '' }

// ── Google Places Autocomplete (χρησιμοποιεί window.google από index.html) ──
function AddressAutocomplete({ onSelect }) {
  const [query, setQuery]     = useState('')
  const [results, setResults] = useState([])
  const [loading, setLoading] = useState(false)
  const [open, setOpen]       = useState(false)
  const timerRef              = useRef(null)
  const svcRef                = useRef(null)
  const sessionToken          = useRef(null)

  function getSvc() {
    if (!svcRef.current && window.google?.maps?.places) {
      svcRef.current = new window.google.maps.places.AutocompleteService()
    }
    return svcRef.current
  }

  function getToken() {
    if (!sessionToken.current && window.google?.maps?.places) {
      sessionToken.current = new window.google.maps.places.AutocompleteSessionToken()
    }
    return sessionToken.current
  }

  const search = useCallback((q) => {
    if (q.length < 3) { setResults([]); setOpen(false); return }
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      const svc = getSvc()
      if (!svc) return
      setLoading(true)
      svc.getPlacePredictions(
        { input: q, sessionToken: getToken() },
        (predictions, status) => {
          setLoading(false)
          if (status === window.google.maps.places.PlacesServiceStatus.OK && predictions) {
            setResults(predictions)
            setOpen(true)
          } else {
            setResults([])
            setOpen(false)
          }
        }
      )
    }, 350)
  }, [])

  function pick(prediction) {
    setQuery(prediction.description)
    setOpen(false)
    setLoading(true)

    const placesDiv = document.createElement('div')
    const svc = new window.google.maps.places.PlacesService(placesDiv)
    svc.getDetails(
      { placeId: prediction.place_id, fields: ['name', 'address_components', 'url'], sessionToken: sessionToken.current },
      (place, status) => {
        sessionToken.current = null // reset token
        setLoading(false)
        if (status !== window.google.maps.places.PlacesServiceStatus.OK || !place) {
          onSelect({ maps_link: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(prediction.description)}` })
          return
        }
        const comps = place.address_components || []
        const get = (...types) => comps.find(c => types.some(t => c.types.includes(t)))?.long_name || ''
        const fields = {
          street:    get('route'),
          num:       get('street_number'),
          tk:        get('postal_code'),
          city:      get('locality', 'administrative_area_level_3', 'postal_town'),
          country:   get('country'),
          maps_link: place.url || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(prediction.description)}`
        }
        if (place.name && !place.name.match(/^\d/)) fields.name = place.name
        onSelect(fields)
      }
    )
  }

  return (
    <div className="col-span-2 relative">
      <label className="block text-xs text-slate-400 mb-1">🔍 Αναζήτηση διεύθυνσης (Google)</label>
      <div className="relative">
        <input
          value={query}
          onChange={e => { setQuery(e.target.value); search(e.target.value) }}
          onFocus={() => results.length > 0 && setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 200)}
          placeholder="π.χ. Via Roma 10, Milano..."
          className="w-full bg-slate-700 border border-blue-500/60 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-400 pr-8"
        />
        {loading && <span className="absolute right-3 top-2.5 text-slate-400 text-xs animate-pulse">⟳</span>}
      </div>
      {open && (
        <div className="absolute z-50 mt-1 w-full bg-slate-800 border border-slate-600 rounded-xl shadow-2xl overflow-hidden">
          {results.map((r) => (
            <button key={r.place_id} type="button"
              onMouseDown={() => pick(r)}
              className="w-full text-left px-3 py-2.5 text-sm text-white hover:bg-slate-700 border-b border-slate-700/50 last:border-0">
              <span className="font-medium">{r.structured_formatting?.main_text}</span>
              <span className="text-slate-400 text-xs ml-2">{r.structured_formatting?.secondary_text}</span>
            </button>
          ))}
        </div>
      )}
      <p className="text-slate-600 text-xs mt-1">Πληκτρολόγησε → επίλεξε για αυτόματη συμπλήρωση</p>
    </div>
  )
}

export default function Firms() {
  const [firms, setFirms] = useState([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [showModal, setShowModal] = useState(false)
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState(EMPTY)
  const [saving, setSaving] = useState(false)

  useEffect(() => { loadFirms() }, [])

  async function loadFirms() {
    setLoading(true)
    const { data } = await supabase.from('firms').select('*').order('name')
    setFirms(data || [])
    setLoading(false)
  }

  function openNew() { setEditing(null); setForm(EMPTY); setShowModal(true) }
  function openEdit(f) { setEditing(f.id); setForm({ ...f }); setShowModal(true) }

  function handleChange(e) {
    const { name, value } = e.target
    setForm(f => ({ ...f, [name]: value }))
  }

  async function handleSave() {
    setSaving(true)
    const { id: _id, ...payload } = form
    if (editing) {
      await supabase.from('firms').update(payload).eq('id', editing)
    } else {
      await supabase.from('firms').insert([payload])
    }
    setSaving(false)
    setShowModal(false)
    loadFirms()
  }

  async function handleDelete(id) {
    if (!confirm('Διαγραφή φίρμας;')) return
    await supabase.from('firms').delete().eq('id', id)
    loadFirms()
  }

  function mapsUrl(f) {
    const addr = [f.street, f.num, f.tk, f.city, f.country].filter(Boolean).join(' ')
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addr)}`
  }

  const filtered = firms.filter(f => {
    const q = search.toLowerCase()
    return !q || [f.name, f.city, f.country, f.contact].some(v => v?.toLowerCase().includes(q))
  })

  return (
    <div className="p-6 space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-bold text-white">🏭 Φίρμες</h1>
        <button onClick={openNew} className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-xl font-medium text-sm">
          + Νέα Φίρμα
        </button>
      </div>

      <div className="flex gap-3 items-center">
        <input
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="🔍 Αναζήτηση..."
          className="bg-slate-800 border border-slate-700 rounded-xl px-4 py-2 text-white text-sm w-56 focus:outline-none focus:border-blue-500"
        />
        <div className="ml-auto text-slate-400 text-sm">{filtered.length} φίρμες</div>
      </div>

      {loading ? (
        <p className="text-slate-400">Φόρτωση...</p>
      ) : (
        <div className="space-y-2">
          {filtered.map(f => (
            <div key={f.id} className="bg-slate-800 border border-slate-700 rounded-2xl px-4 py-3 flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <p className="text-white font-medium text-sm">{f.name}</p>
                <p className="text-slate-400 text-xs truncate">
                  {[f.street, f.num, f.tk, f.city, f.country].filter(Boolean).join(', ')}
                  {f.contact ? ` · ${f.contact}` : ''}
                  {f.phone ? ` · 📞 ${f.phone}` : ''}
                </p>
              </div>
              <div className="flex gap-1 shrink-0">
                <a href={f.maps_link || mapsUrl(f)} target="_blank" rel="noopener noreferrer"
                  className={`p-1.5 rounded-lg hover:bg-slate-700 text-sm ${f.maps_link ? 'text-green-400 hover:text-green-300' : 'text-slate-400 hover:text-blue-400'}`}
                  title={f.maps_link ? 'Google Maps (custom link)' : 'Google Maps (αυτόματο)'}>🗺️</a>
                {f.email && (
                  <a href={`mailto:${f.email}`}
                    className="p-1.5 rounded-lg hover:bg-slate-700 text-slate-400 hover:text-blue-400 text-sm">✉️</a>
                )}
                <button onClick={() => openEdit(f)} className="p-1.5 rounded-lg hover:bg-slate-700 text-slate-400 hover:text-white text-sm">✏️</button>
                <button onClick={() => handleDelete(f.id)} className="p-1.5 rounded-lg hover:bg-red-900/40 text-slate-400 hover:text-red-400 text-sm">🗑️</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {showModal && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
          <div className="bg-slate-800 rounded-3xl border border-slate-700 w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="p-6">
              <h2 className="text-xl font-bold text-white mb-6">{editing ? '✏️ Επεξεργασία' : '➕ Νέα Φίρμα'}</h2>
              <div className="grid grid-cols-2 gap-4">
                <FF label="Επωνυμία" name="name" value={form.name} onChange={handleChange} className="col-span-2" />
                <AddressAutocomplete onSelect={fields => setForm(f => ({ ...f, ...fields }))} />
                <FF label="Οδός" name="street" value={form.street} onChange={handleChange} />
                <FF label="Αριθμός" name="num" value={form.num} onChange={handleChange} />
                <FF label="ΤΚ" name="tk" value={form.tk} onChange={handleChange} />
                <FF label="Πόλη" name="city" value={form.city} onChange={handleChange} />
                <FF label="Χώρα" name="country" value={form.country} onChange={handleChange} />
                <FF label="Επαφή" name="contact" value={form.contact} onChange={handleChange} />
                <FF label="Τηλέφωνο" name="phone" value={form.phone} onChange={handleChange} />
                <FF label="Email" name="email" type="email" value={form.email} onChange={handleChange} />
                <div className="col-span-2">
                  <label className="block text-xs text-slate-400 mb-1">📍 Google Maps Link</label>
                  <div className="flex gap-2">
                    <input type="url" name="maps_link" value={form.maps_link || ''} onChange={handleChange}
                      placeholder="https://maps.google.com/..."
                      className="flex-1 bg-slate-700 border border-slate-600 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500" />
                    {form.maps_link && (
                      <a href={form.maps_link} target="_blank" rel="noopener noreferrer"
                        className="bg-slate-600 hover:bg-slate-500 text-white px-3 py-2 rounded-xl text-sm">🗺️</a>
                    )}
                  </div>
                  <p className="text-slate-600 text-xs mt-1">Επικόλλησε το link από Google Maps — θα χρησιμοποιείται στο WhatsApp</p>
                </div>
                <div className="col-span-2">
                  <label className="block text-xs text-slate-400 mb-1">Σημειώσεις</label>
                  <textarea name="notes" value={form.notes || ''} onChange={handleChange} rows={2}
                    className="w-full bg-slate-700 border border-slate-600 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500 resize-none" />
                </div>
              </div>
              <div className="flex gap-3 mt-6">
                <button onClick={() => setShowModal(false)} className="flex-1 bg-slate-700 hover:bg-slate-600 text-white py-2 rounded-xl text-sm">Ακύρωση</button>
                <button onClick={handleSave} disabled={saving} className="flex-1 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white py-2 rounded-xl text-sm font-medium">
                  {saving ? 'Αποθήκευση...' : '💾 Αποθήκευση'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function FF({ label, name, value, onChange, type = 'text', className = '' }) {
  return (
    <div className={className}>
      <label className="block text-xs text-slate-400 mb-1">{label}</label>
      <input type={type} name={name} value={value ?? ''} onChange={onChange}
        className="w-full bg-slate-700 border border-slate-600 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500" />
    </div>
  )
}