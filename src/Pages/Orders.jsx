import { useEffect, useState, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { format, parseISO, addDays } from 'date-fns'
import { el } from 'date-fns/locale'
import { TLDM, LDM_FACTORS, STATUS_COLORS } from '../lib/constants'

function genUUID() {
  return crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36)
}

// Επιστρέφει YYYY-MM-DD για σήμερα
function today() { return new Date().toISOString().substring(0, 10) }

// +7 μέρες σε YYYY-MM-DD string
function plusWeek(ds) {
  if (!ds) return null
  const d = new Date(ds)
  d.setDate(d.getDate() + 7)
  return d.toISOString().substring(0, 10)
}

// Searchable dropdown component
function SearchableSelect({ label, value, onChange, options, placeholder = '— Αναζήτηση —', error = false }) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const ref = useRef(null)

  useEffect(() => {
    function handleClick(e) {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false)
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [])

  useEffect(() => {
    setQuery(value || '')
  }, [value])

  const filtered = options.filter(o =>
    o.toLowerCase().includes(query.toLowerCase())
  ).slice(0, 50)

  function select(val) {
    onChange(val)
    setQuery(val)
    setOpen(false)
  }

  function clear() {
    onChange('')
    setQuery('')
  }

  return (
    <div ref={ref} className="relative">
      {label && <label className={`block text-xs mb-1 ${error ? 'text-red-400' : 'text-slate-400'}`}>{label}</label>}
      <div className="relative">
        <input
          type="text"
          value={query}
          onChange={e => { setQuery(e.target.value); setOpen(true) }}
          onFocus={() => setOpen(true)}
          placeholder={placeholder}
          className={`w-full bg-slate-700 border rounded-xl px-3 py-2 pr-8 text-white text-sm focus:outline-none focus:border-blue-500 ${error ? 'border-red-500' : 'border-slate-600'}`}
        />
        {query && (
          <button
            type="button"
            onClick={clear}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white text-xs"
          >✕</button>
        )}
      </div>
      {open && filtered.length > 0 && (
        <div className="absolute z-50 mt-1 w-full bg-slate-700 border border-slate-600 rounded-xl shadow-xl max-h-52 overflow-y-auto">
          {filtered.map(opt => (
            <button
              key={opt}
              type="button"
              onMouseDown={() => select(opt)}
              className={`w-full text-left px-3 py-2 text-sm hover:bg-slate-600 transition-colors ${opt === value ? 'text-blue-300 font-medium' : 'text-white'}`}
            >
              {opt}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

const STATUSES = ['Open', 'Ανατεθειμένη', 'Delivered']
const PAL_TYPES = ['E', 'B', 'P', 'M', 'χύμα']

const EMPTY = {
  order_num: null,
  client:'', firm:'', from:'', to:'', recip:'',
  pal:'E', qty:'', ldm:'', wgt:'', tmp:'',
  pal2:'E', qty2:'',
  rdy:'', load_date:'', delivery_date:'', price:'', notes:'', status:'Open', truck:'',
  is_recurring: false, recurring_id: null,
}

const TEMP_OPTIONS = [
  { value: '🔵 Κατάψυξη', label: '🔵 Κατάψυξη' },
  { value: '🟢 Συντήρηση', label: '🟢 Συντήρηση' },
  { value: '🟡 Ζεστό',     label: '🟡 Ζεστό'     },
  { value: '⚫ Ξηρό',      label: '⚫ Ξηρό'      },
]

const PAL_LABEL = { E: 'EPAL', B: 'Βιομ.', P: 'Μισή', M: 'Μέτρο', χύμα: 'Χύμα' }

function validate(form) {
  const errors = {}
  if (!form.client?.trim())   errors.client = 'Υποχρεωτικό'
  if (!form.load_date)        errors.load_date = 'Υποχρεωτικό'
  if (!form.ldm && !form.qty) errors.ldm = 'Βάλε LDM ή τεμάχια'
  if (!form.tmp)              errors.tmp = 'Υποχρεωτικό'
  return errors
}

// ── Grouped by client accordion ──────────────────────────────
// Χρώμα αριστερής άκρης ανά status (literal strings για το Tailwind)
const STATUS_BORDER = {
  'Open':          'border-l-blue-500',
  'Ανατεθειμένη': 'border-l-orange-500',
  'Μεταφορά':     'border-l-green-500',
  'Παράδοση':     'border-l-purple-500',
  'Delivered':    'border-l-slate-600',
}

// Σύντομη ημερομηνία: 2026-12-09 → "9 Δεκ"
function shortDate(ds) {
  if (!ds) return ''
  try { return format(parseISO(String(ds).substring(0, 10)), 'd MMM', { locale: el }) } catch { return String(ds).substring(0, 10) }
}

function groupKey(o, groupBy) {
  if (groupBy === 'load') return o.load_id || `single-${o.id}`
  if (groupBy === 'truck') return o.truck || 'Χωρίς φορτηγό'
  if (groupBy === 'day') return (o.load_date || o.rdy || '').substring(0, 10) || 'Χωρίς ημερομηνία'
  return o.client || '—'
}

function groupLabel(key, groupBy) {
  if (groupBy === 'day' && /^\d{4}-\d{2}-\d{2}$/.test(key)) {
    try { return format(parseISO(key), 'EEEE d MMMM', { locale: el }) } catch { return key }
  }
  return key
}

function GroupedOrders({ orders, groupBy = 'client', selectMode = false, selected = new Set(), onToggleSelect = () => {}, trucks = [], onAssignTruck = () => {}, onEdit, onDelete, onDuplicate, onCycleStatus, onWhatsApp, onCreateInvoice, invoiceCounts, STATUS_COLORS, TLDM }) {
  const [openClients, setOpenClients] = useState({})

  // Ομαδοποίηση (ανά πελάτη / φορτηγό / ημέρα), διατηρώντας τη σειρά εμφάνισης
  const groups = []
  const seen = {}
  for (const o of orders) {
    const key = groupKey(o, groupBy)
    if (!seen[key]) { seen[key] = []; groups.push({ client: key, orders: seen[key] }) }
    seen[key].push(o)
  }
  if (groupBy === 'day') groups.sort((a, b) => a.client.localeCompare(b.client))

  // Τίτλος φορτίου (groupage): Φίρμα · ημερομηνία · φορτηγό · αριθμός παραδόσεων
  function loadTitle(gOrders) {
    const f = gOrders[0]
    const d = (f.load_date || f.rdy || '').substring(0, 10)
    const dLabel = d ? format(parseISO(d), 'd MMM', { locale: el }) : ''
    const trucks = [...new Set(gOrders.map(x => x.truck).filter(Boolean))]
    return ['Φορτίο', f.firm, dLabel, trucks.length ? `🚚 ${trucks.join(', ')}` : null, `${gOrders.length} παραδόσεις`]
      .filter(Boolean).join(' · ')
  }

  function toggle(client) {
    setOpenClients(prev => ({ ...prev, [client]: !prev[client] }))
  }

  // Αλλαγή ομαδοποίησης → κλείσιμο όλων
  useEffect(() => { setOpenClients({}) }, [groupBy])

  // Άνοιγμα αυτόματα αν υπάρχει μόνο μία ομάδα
  useEffect(() => {
    if (groups.length === 1) setOpenClients({ [groups[0].client]: true })
  }, [orders.length, groupBy])

  return (
    <div className="space-y-2">
      {groups.map(({ client, orders: gOrders }) => {
        const isOpen = openClients[client] ?? false
        const totalLdm = gOrders.reduce((s, o) => s + (parseFloat(o.ldm) || 0), 0)
        const statuses = [...new Set(gOrders.map(o => o.status))]
        const isLoad = groupBy === 'load' && gOrders.length > 1
        const bare = groupBy === 'load' && gOrders.length === 1   // μονή παραγγελία: χωρίς επικεφαλίδα
        const title = isLoad ? loadTitle(gOrders) : groupLabel(client, groupBy)
        return (
          <div key={client} className={`bg-slate-800 border rounded-2xl overflow-hidden ${isLoad ? 'border-blue-700/60' : 'border-slate-700'}`}>
            {/* Header row */}
            {!bare && (
            <div className="flex items-center hover:bg-slate-700/50 transition-colors">
            <button
              onClick={() => toggle(client)}
              className="flex-1 min-w-0 flex items-center gap-3 px-4 py-3 text-left"
            >
              <span className="text-white font-semibold text-sm flex-1 truncate">{title}</span>
              <div className="flex items-center gap-2 shrink-0">
                {statuses.map(s => (
                  <span key={s} className={`text-xs px-1.5 py-0.5 rounded-md border ${STATUS_COLORS[s] || 'bg-slate-700 text-slate-300 border-slate-600'}`}>{s}</span>
                ))}
                <span className="text-slate-500 text-xs">{gOrders.length} παρ. · {totalLdm.toFixed(1)} LDM</span>
                <span className="text-slate-500 text-sm">{isOpen ? '▲' : '▼'}</span>
              </div>
            </button>
            {/* Φορτηγό ολόκληρου του φορτίου: αλλάζει όλες τις παραδόσεις μαζί */}
            {isLoad && (() => {
              const common = [...new Set(gOrders.map(o => o.truck || ''))]
              const current = common.length === 1 ? common[0] : ''
              const usedTrucks = common.filter(Boolean)
              const missing = gOrders.some(o => !o.truck)
              return (
                <>
                {usedTrucks.length === 1 && missing && (
                  <button
                    onClick={() => onAssignTruck(gOrders.map(o => o.id), usedTrucks[0], gOrders)}
                    className="mr-2 bg-blue-600 hover:bg-blue-500 text-white text-xs px-2.5 py-1.5 rounded-xl shrink-0"
                    title="Βάλε το ίδιο φορτηγό σε όλες τις παραδόσεις"
                  >Όλες στο {usedTrucks[0]}</button>
                )}
                <span className="text-slate-500 text-xs mr-1.5 shrink-0">🚚 Φορτηγό</span>
                <select
                  value={current}
                  onChange={e => onAssignTruck(gOrders.map(o => o.id), e.target.value, gOrders)}
                  title="Φορτηγό για όλο το φορτίο"
                  className={`mr-3 bg-slate-700 border rounded-xl px-2 py-1.5 text-white text-xs focus:outline-none focus:border-blue-500 shrink-0 max-w-[11rem] ${usedTrucks.length === 0 ? 'border-orange-500' : 'border-slate-600'}`}
                >
                  <option value="">{common.length > 1 ? 'Μικτά φορτηγά' : 'Ορισμός φορτηγού…'}</option>
                  {trucks.map(t => <option key={t.id} value={t.tr}>{t.tr}{t.driver ? ' · ' + t.driver : ''}</option>)}
                </select>
                </>
              )
            })()}
            </div>
            )}

            {/* Orders list */}
            {(isOpen || bare) && (
              <div className={`${bare ? '' : 'border-t border-slate-700'} divide-y divide-slate-700/60`}>
                {gOrders.map(o => {
                  const ldm = parseFloat(o.ldm) || 0
                  const pct = Math.min(100, (ldm / TLDM) * 100)
                  const ld = shortDate(o.load_date || o.rdy)
                  const dd = shortDate(o.delivery_date)
                  const invCount = invoiceCounts[o.order_num] || 0
                  const fromTxt = o.firm || o.from || '—'
                  const toTxt = [o.recip, o.to].filter(Boolean).join(' · ') || '—'
                  return (
                    <div key={o.id} className={`group px-4 py-3 hover:bg-slate-700/30 transition-colors border-l-4 ${STATUS_BORDER[o.status] || 'border-l-slate-600'}`}>
                      <div className="flex items-start gap-3">
                        {selectMode && (
                          <input type="checkbox" checked={selected.has(o.id)} onChange={() => onToggleSelect(o.id)}
                            className="accent-blue-500 w-5 h-5 shrink-0 cursor-pointer rounded-md mt-0.5" />
                        )}
                        <div className="flex-1 min-w-0 space-y-1.5">
                          {/* Γραμμή 1: πελάτης */}
                          <div className="flex items-center gap-2 min-w-0">
                            {o.order_num && <span className="text-slate-500 text-xs font-mono shrink-0">#{o.order_num}</span>}
                            <span className="text-white font-semibold text-sm truncate">{o.client || '—'}</span>
                            {o.is_recurring && <span className="text-blue-400 text-xs shrink-0" title="Εβδομαδιαία επανάληψη">↻</span>}
                            {invCount > 0 && <span className="text-xs text-blue-300 bg-blue-900/40 rounded-md px-1.5 py-0.5 shrink-0">{invCount} παραστ.</span>}
                          </div>
                          {/* Γραμμή 2: διαδρομή */}
                          <p className="text-xs text-slate-400 flex items-center gap-1.5 min-w-0">
                            <span className="text-slate-300 truncate max-w-[40%]" title={o.from || ''}>{fromTxt}</span>
                            <span className="text-slate-600 shrink-0">→</span>
                            <span className="truncate" title={toTxt}>{toTxt}</span>
                          </p>
                          {/* Γραμμή 3: φορτίο, ημερομηνίες, φορτηγό */}
                          <div className="flex items-center gap-x-4 gap-y-1 flex-wrap text-xs">
                            <span className="text-slate-300">{o.qty} {PAL_LABEL[o.pal] || o.pal}</span>
                            <span className="flex items-center gap-1.5">
                              <span className={ldm > TLDM ? 'text-red-400' : 'text-slate-300'}>{ldm.toFixed(1)} LDM</span>
                              <span className="w-14 h-1.5 bg-slate-700 rounded-full overflow-hidden">
                                <span className={`block h-full rounded-full ${ldm > TLDM ? 'bg-red-500' : pct >= 90 ? 'bg-green-500' : 'bg-blue-500'}`} style={{ width: `${pct}%` }} />
                              </span>
                            </span>
                            {(ld || dd) && <span className="text-slate-400">{ld || '—'} <span className="text-slate-600">→</span> {dd || '—'}</span>}
                            {o.truck && <span className="bg-slate-700 text-slate-200 rounded-md px-2 py-0.5 font-mono">{o.truck}</span>}
                            {o.price > 0 && <span className="text-green-400 font-medium">€{o.price}</span>}
                          </div>
                        </div>
                        {/* Δεξιά: status + ενέργειες */}
                        <div className="flex flex-col items-end gap-2 shrink-0">
                          <button
                            onClick={() => onCycleStatus(o)}
                            className={`text-xs px-2.5 py-1 rounded-lg border transition-opacity hover:opacity-70 ${STATUS_COLORS[o.status] || 'bg-slate-700 text-slate-300 border-slate-600'}`}
                            title="Κλικ για αλλαγή status"
                          >{o.status}</button>
                          <div className="flex gap-0.5">
                            {o.truck && <button onClick={() => onWhatsApp(o)} className="p-1.5 rounded-lg hover:bg-slate-700 text-slate-400 hover:text-green-400 text-sm" title="Μήνυμα στον οδηγό">📲</button>}
                            <div className="flex gap-0.5 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                              <button onClick={() => onCreateInvoice(o)} className="p-1.5 rounded-lg hover:bg-slate-700 text-slate-400 hover:text-blue-400 text-sm" title="Νέο παραστατικό">📄</button>
                              <button onClick={() => onDuplicate(o)} className="p-1.5 rounded-lg hover:bg-slate-700 text-slate-400 hover:text-white text-sm" title="Αντιγραφή παραγγελίας">⧉</button>
                              <button onClick={() => onEdit(o)} className="p-1.5 rounded-lg hover:bg-slate-700 text-slate-400 hover:text-white text-sm" title="Επεξεργασία">✏️</button>
                              <button onClick={() => onDelete(o.id)} className="p-1.5 rounded-lg hover:bg-red-900/40 text-slate-400 hover:text-red-400 text-sm" title="Διαγραφή">🗑️</button>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

// ── Parse order text ──────────────────────────────────────────────
function parseOrderText(text) {
  const result = {}

  // Ημερομηνίες DD/MM/YY ή DD/MM/YYYY
  const dateMatches = [...text.matchAll(/(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{2,4})/g)]
  if (dateMatches.length > 0) {
    const [, d, m, y] = dateMatches[0]
    const year = y.length === 2 ? '20' + y : y
    result.load_date = `${year}-${m.padStart(2,'0')}-${d.padStart(2,'0')}`
  }
  if (dateMatches.length > 1) {
    const [, d, m, y] = dateMatches[1]
    const year = y.length === 2 ? '20' + y : y
    result.delivery_date = `${year}-${m.padStart(2,'0')}-${d.padStart(2,'0')}`
  }

  // Παλέτες
  const palMatch = text.match(/(\d+)\s*(βιομηχανικ[ήε][ς]?\s*)?παλ[έε]τ/i)
  if (palMatch) result.qty = palMatch[1]

  // Βάρος kg
  const wgtMatch = text.match(/([\d.,]+)\s*κιλ[άα]/i)
  if (wgtMatch) result.wgt = wgtMatch[1].replace(/\./g,'').replace(',','.')

  // Τιμή €
  const priceMatch = text.match(/([\d.,]+)\s*€|€\s*([\d.,]+)/)
  if (priceMatch) {
    const raw = (priceMatch[1] || priceMatch[2]).replace(/\./g,'').replace(',','.')
    result.price = raw
  }

  // Φίρμα — μετά από "εταιρεία", "από" κλπ
  const firmMatch = text.match(/εταιρε[ίι]α\s+([A-ZΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ][A-Za-zΑ-Ωα-ω\s\-]+?)[\s\n:,]/i)
    || text.match(/από\s+(?:την\s+)?([A-ZΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ][A-Za-zΑ-Ωα-ω\s\-]+?)\s*[:.\n]/i)
  if (firmMatch) result.firm = firmMatch[1].trim()

  // Παραλήπτης — μετά από διεύθυνση
  const recipMatch = text.match(/(?:αποθ[ήη]κ[εη][ς]?|παραλ[ήη]πτ[ηη][ς]?)[:\s]+([^\n,]{3,50})/i)
  if (recipMatch) result.recip = recipMatch[1].trim()

  // Τύπος παλέτας
  if (text.match(/βιομηχανικ/i)) result.pal = 'B'
  else if (text.match(/μισ[ήη]/i)) result.pal = 'P'

  // Σημειώσεις
  result.notes = text.trim().substring(0, 300)

  return result
}

export default function Orders() {
  const [searchParams, setSearchParams] = useSearchParams()
  const [orders, setOrders] = useState([])
  const [trucks, setTrucks] = useState([])
  const [firms, setFirms] = useState([])
  const [clients, setClients] = useState([])
  const [loading, setLoading] = useState(true)
  const [invoiceCounts, setInvoiceCounts] = useState({}) // order_num → count
  const [showModal, setShowModal] = useState(false)
  const [editing, setEditing] = useState(null)
  const [msgModal, setMsgModal] = useState(null) // { phone, msg }
  const [showParseModal, setShowParseModal] = useState(false)
  const [parseText, setParseText] = useState('')
  const [form, setForm] = useState(EMPTY)
  const [search, setSearch] = useState('')
  const [filterStatus, setFilterStatus] = useState('all')
  const [filterTemp, setFilterTemp]     = useState('all')
  const [saving, setSaving] = useState(false)
  const [showDelivered, setShowDelivered] = useState(false)
  const [showDispatch, setShowDispatch] = useState(false)
  const [errors, setErrors] = useState({})
  const [filterMonth, setFilterMonth] = useState('')  // 'YYYY-MM' or ''
  const [sortBy, setSortBy] = useState('created')     // 'created' | 'load_date' | 'delivery_date'
  const [recurringDue, setRecurringDue] = useState([]) // παραγγελίες που χρειάζονται κλωνάρισμα
  const [cloningRecurring, setCloningRecurring] = useState(false)
  const [groupBy, setGroupBy] = useState('load')     // 'load' | 'client' | 'truck' | 'day'
  const [quick, setQuick] = useState('all')           // 'all' | 'today' | 'notruck'
  const [toast, setToast] = useState(null)            // { msg, type }
  const toastTimer = useRef(null)
  const searchRef = useRef(null)
  const [selected, setSelected] = useState(new Set())  // επιλεγμένες παραγγελίες για ομαδοποίηση
  const [selectMode, setSelectMode] = useState(false)  // εμφάνιση τετραγωνιδίων επιλογής

  function toggleSelectMode() {
    setSelectMode(v => !v)
    setSelected(new Set())
  }

  function toggleSelect(id) {
    setSelected(prev => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
  }

  // Ένωση των επιλεγμένων παραγγελιών σε ένα φορτίο
  async function groupSelected() {
    const ids = [...selected]
    if (ids.length < 2) return
    const { error } = await supabase.from('orders').update({ load_id: genUUID() }).in('id', ids)
    if (error) { console.error(error); notify('Σφάλμα: έλειπε η στήλη load_id στη Supabase;', 'err'); return }
    setSelected(new Set())
    // Αν οι επιλεγμένες έχουν ήδη ένα (και μόνο ένα) φορτηγό → μπαίνει αυτόματα σε όλες
    const sel = orders.filter(o => ids.includes(o.id))
    const used = [...new Set(sel.map(o => o.truck).filter(Boolean))]
    if (used.length === 1 && sel.some(o => !o.truck)) {
      await assignTruckToLoad(ids, used[0], sel)
    } else {
      await loadOrders()
      notify(used.length > 1
        ? 'Φορτίο δημιουργήθηκε. Οι παραδόσεις έχουν διαφορετικά φορτηγά: διάλεξε ένα από την επικεφαλίδα'
        : `Φορτίο με ${ids.length} παραδόσεις`)
    }
  }

  // Αφαίρεση των επιλεγμένων από το φορτίο τους
  async function ungroupSelected() {
    const ids = [...selected]
    if (ids.length === 0) return
    const { error } = await supabase.from('orders').update({ load_id: null }).in('id', ids)
    if (error) { console.error(error); notify('Σφάλμα αποθήκευσης', 'err'); return }
    setSelected(new Set())
    await loadOrders()
    notify('Αφαιρέθηκαν από το φορτίο')
  }

  function notify(msg, type = 'ok') {
    clearTimeout(toastTimer.current)
    setToast({ msg, type })
    toastTimer.current = setTimeout(() => setToast(null), 2500)
  }

  useEffect(() => { loadAll() }, [])

  // Συντομεύσεις: N = νέα παραγγελία, / = αναζήτηση, Esc = κλείσιμο παραθύρων
  useEffect(() => {
    function onKey(e) {
      if (e.key === 'Escape') { setShowModal(false); setShowParseModal(false); setMsgModal(null); return }
      const tag = e.target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.metaKey || e.ctrlKey || e.altKey) return
      if (showModal || showParseModal || msgModal) return
      if (e.code === 'KeyN') { e.preventDefault(); openNew() }
      if (e.code === 'Slash') { e.preventDefault(); searchRef.current?.focus() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [orders, showModal, showParseModal, msgModal])
  useEffect(() => { if (!loading) loadOrders() }, [showDelivered])

  async function loadAll() {
    const [{ data: f }, { data: c }, { data: t }] = await Promise.all([
      supabase.from('firms').select('id,name,street,num,city,country').order('name'),
      supabase.from('clients').select('id,name,city,address').order('name'),
      supabase.from('trucks').select('*').order('tr'),
    ])
    setFirms(f || [])
    setClients(c || [])
    setTrucks(t || [])
    loadOrders()
    loadInvoiceCounts()
  }

  async function loadInvoiceCounts() {
    const { data } = await supabase.from('invoices').select('order_num').not('order_num', 'is', null)
    if (!data) return
    const counts = {}
    data.forEach(r => {
      if (r.order_num) counts[r.order_num] = (counts[r.order_num] || 0) + 1
    })
    setInvoiceCounts(counts)
  }

  async function loadOrders() {
    setLoading(true)
    let q = supabase.from('orders').select('*').order('created_at', { ascending: false })
    if (!showDelivered) q = q.not('status', 'eq', 'Delivered')
    const { data, error } = await q
    if (error) { console.error('loadOrders error:', error); setLoading(false); return }
    let loaded = data || []

    // Αυτόματο Delivered: όταν περάσει η ημερομηνία παράδοσης μιας ανατεθειμένης παραγγελίας.
    // Οι εβδομαδιαίες (🔁) μένουν μέχρι να υπάρχει νεότερη της ίδιας σειράς, ώστε να δουλεύει το κλωνάρισμα.
    const todayLocal = format(new Date(), 'yyyy-MM-dd')
    const due = loaded.filter(o => {
      if (o.status === 'Delivered' || o.status === 'Open') return false
      if (!o.delivery_date || o.delivery_date.substring(0, 10) >= todayLocal) return false
      if (o.is_recurring && o.recurring_id) {
        const mine = o.load_date || o.rdy || ''
        return loaded.some(x => x.recurring_id === o.recurring_id && (x.load_date || x.rdy || '') > mine)
      }
      return true
    })
    if (due.length > 0) {
      const dueIds = new Set(due.map(o => o.id))
      const { error: dErr } = await supabase.from('orders').update({ status: 'Delivered' }).in('id', [...dueIds])
      if (!dErr) {
        loaded = showDelivered
          ? loaded.map(o => dueIds.has(o.id) ? { ...o, status: 'Delivered' } : o)
          : loaded.filter(o => !dueIds.has(o.id))
        notify(`${due.length} ${due.length === 1 ? 'παραγγελία σημάνθηκε' : 'παραγγελίες σημάνθηκαν'} ως παραδομένες`)
      }
    }

    setOrders(loaded)
    setLoading(false)
    // Έλεγχος για εβδομαδιαίες που χρειάζονται κλωνάρισμα αυτή την εβδομάδα
    checkRecurringDue(loaded)
    // If ?open=<id> in URL, open that order's modal
    const openId = searchParams.get('open')
    if (openId) {
      const target = loaded.find(o => String(o.id) === String(openId))
      if (target) {
        openEdit(target)
        setSearchParams({})
      }
    }
  }

  function checkRecurringDue(allOrders) {
    const todayStr = today()
    // Βρες όλες τις is_recurring=true παραγγελίες
    const recurring = allOrders.filter(o => o.is_recurring && o.recurring_id)
    if (recurring.length === 0) { setRecurringDue([]); return }

    // Για κάθε recurring_id, βρες την πιο πρόσφατη (μεγαλύτερη load_date)
    const byId = {}
    recurring.forEach(o => {
      const ds = o.load_date || o.rdy || ''
      if (!byId[o.recurring_id] || ds > (byId[o.recurring_id].load_date || byId[o.recurring_id].rdy || '')) {
        byId[o.recurring_id] = o
      }
    })

    // Αν η πιο πρόσφατη είναι παλαιότερη από σήμερα, χρειάζεται κλωνάρισμα
    const due = Object.values(byId).filter(o => {
      const lastDate = o.load_date || o.rdy || ''
      return lastDate < todayStr
    })
    setRecurringDue(due)
  }

  async function cloneRecurring() {
    if (recurringDue.length === 0) return
    setCloningRecurring(true)
    const todayStr = today()

    for (const o of recurringDue) {
      // Βρες όλες τις παραγγελίες της ίδιας σειράς
      const allOfSeries = orders.filter(x => x.recurring_id === o.recurring_id)
      const lastDate = allOfSeries.reduce((max, x) => {
        const ds = x.load_date || x.rdy || ''
        return ds > max ? ds : max
      }, '')

      // Δημιούργησε παραγγελίες +7 μέρες μέχρι να φτάσουμε σήμερα ή μετά
      let nextDate = plusWeek(lastDate)
      while (nextDate && nextDate <= todayStr) {
        const { _id, id, created_at, updated_at, load_id, ...rest } = o
        const payload = {
          ...rest,
          status: 'Open',
          truck: null,
          load_date: nextDate,
          delivery_date: o.delivery_date ? plusWeek(o.delivery_date) : null,
          rdy: o.rdy ? plusWeek(o.rdy) : null,
        }
        await supabase.from('orders').insert([payload])
        nextDate = plusWeek(nextDate)
      }
    }

    setCloningRecurring(false)
    await loadOrders()
  }

  async function disableRecurring(o) {
    const todayStr = today()
    // Αφαίρεση is_recurring από αυτή και μελλοντικές της ίδιας σειράς
    const seriesOrders = orders.filter(x => x.recurring_id === o.recurring_id)
    const futureIds = seriesOrders
      .filter(x => (x.load_date || x.rdy || '') >= todayStr && x.id !== o.id)
      .map(x => x.id)

    // Διαγραφή μελλοντικών
    if (futureIds.length > 0) {
      await supabase.from('orders').delete().in('id', futureIds)
    }
    // Απενεργοποίηση recurring σε όλες της σειράς (που μένουν)
    await supabase.from('orders')
      .update({ is_recurring: false, recurring_id: null })
      .eq('recurring_id', o.recurring_id)

    await loadOrders()
  }

  function createInvoiceFromOrder(o) {
    // Ανοίγει Invoices με pre-fill μέσω URL params
    const params = new URLSearchParams({
      new_invoice: '1',
      order_num: o.order_num || '',
      client: o.client || '',
      truck: o.truck || '',
    })
    window.location.href = `/invoices?${params.toString()}`
  }

  function calcLdm(pal, qty) {
    if (!qty || pal === 'χύμα') return ''
    const f = LDM_FACTORS[pal]
    if (!f) return ''
    return (parseFloat(qty) * f).toFixed(2)
  }

  function openNew() {
    setEditing(null)
    // Αυτόματος επόμενος αριθμός παραγγελίας
    const maxNum = orders.reduce((m, o) => Math.max(m, o.order_num || 0), 0)
    setForm({ ...EMPTY, order_num: maxNum + 1 })
    setErrors({})
    setShowModal(true)
  }

  // Ανάθεση φορτηγού σε όλες τις παραδόσεις ενός φορτίου
  async function assignTruckToLoad(ids, truck, gOrders) {
    const { error } = await supabase.from('orders').update({ truck: truck || '' }).in('id', ids)
    if (error) { console.error(error); notify('Σφάλμα αποθήκευσης', 'err'); return }
    if (truck) {
      const openIds = gOrders.filter(o => o.status === 'Open').map(o => o.id)
      if (openIds.length) await supabase.from('orders').update({ status: 'Ανατεθειμένη' }).in('id', openIds)
    } else {
      const assignedIds = gOrders.filter(o => o.status === 'Ανατεθειμένη').map(o => o.id)
      if (assignedIds.length) await supabase.from('orders').update({ status: 'Open' }).in('id', assignedIds)
    }
    await loadOrders()
    notify(truck ? `Φορτηγό ${truck} σε ${ids.length} παραδόσεις` : 'Αφαιρέθηκε το φορτηγό από το φορτίο')
  }

  function duplicateOrder(o) {
    const maxNum = orders.reduce((m, x) => Math.max(m, x.order_num || 0), 0)
    setEditing(null)
    setForm({
      ...EMPTY,
      order_num: maxNum + 1,
      client: o.client || '', firm: o.firm || '', recip: o.recip || '',
      from: o.from || '', to: o.to || '',
      pal: o.pal || 'E', qty: o.qty || '', pal2: o.pal2 || 'E', qty2: o.qty2 || '',
      ldm: o.ldm || '', wgt: o.wgt || '', tmp: o.tmp || '',
      price: o.price || '', notes: o.notes || '',
      _show2: !!o.qty2,
    })
    setErrors({})
    setShowModal(true)
  }

  function openEdit(o) {
    setEditing(o.id)
    setForm({ ...o, _show2: !!(o.qty2) })
    setErrors({})
    setShowModal(true)
  }

  function calcTotalLdm(pal, qty, pal2, qty2) {
    const l1 = parseFloat(calcLdm(pal, qty)) || 0
    const l2 = parseFloat(calcLdm(pal2, qty2)) || 0
    const total = l1 + l2
    return total > 0 ? total.toFixed(2) : ''
  }

  function handleChange(e) {
    const { name, value, type, checked } = e.target
    const val = type === 'checkbox' ? checked : value
    setForm(f => {
      const next = { ...f, [name]: val }
      // Αν απενεργοποιούμε recurring → καλούμε disableRecurring μετά το save
      if (name === 'is_recurring' && !checked && f.recurring_id && editing) {
        next._disableRecurring = true
      }
      if (['qty','pal','qty2','pal2'].includes(name)) {
        next.ldm = calcTotalLdm(next.pal, next.qty, next.pal2, next.qty2)
      }
      // Status → Open: αφαίρεση φορτηγού
      if (name === 'status' && value === 'Open') {
        next.truck = ''
      }
      // Status → Ανατεθειμένη χωρίς φορτηγό: πίσω σε Open
      if (name === 'status' && value === 'Ανατεθειμένη' && !f.truck) {
        next.status = 'Open'
      }
      return next
    })
  }

  function handleSelectClient(value) {
    setForm(f => ({ ...f, client: value }))
  }

  function handleSelectFirm(value) {
    setForm(f => {
      const firm = firms.find(fi => fi.name === value)
      if (firm) {
        const addr = [firm.street, firm.num].filter(Boolean).join(' ')
        const full = [addr, firm.city, firm.country].filter(Boolean).join(', ')
        return { ...f, firm: value, from: full }
      }
      return { ...f, firm: value }
    })
  }

  function handleSelectTruck(value) {
    const tr = value.split(' · ')[0].trim()
    setForm(f => {
      const next = { ...f, truck: tr }
      // Auto-status: βάζεις φορτηγό → Ανατεθειμένη
      if (tr && f.status === 'Open') next.status = 'Ανατεθειμένη'
      // Auto-status: αφαιρείς φορτηγό → Open
      if (!tr) { next.status = 'Open'; next.truck = '' }
      // Auto-LDM αν δεν έχει οριστεί ακόμα
      if (tr && !f.ldm && f.qty && f.pal !== 'χύμα') {
        next.ldm = calcLdm(f.pal, f.qty)
      }
      return next
    })
  }

  function handleClearTruck() {
    setForm(f => ({ ...f, truck: '', status: 'Open' }))
  }

  async function handleSave() {
    const errs = validate(form)
    if ((form._extra || []).some(x => x.client?.trim() && !x.ldm && !x.qty)) {
      errs.extra = 'Βάλε LDM ή τεμάχια σε κάθε επιπλέον πελάτη'
    }
    if (Object.keys(errs).length > 0) { setErrors(errs); return }
    setErrors({})
    setSaving(true)
    const { id: _id, _show2, _extra, ...rest } = form
    // Αν is_recurring=true και δεν έχει recurring_id, δημιούργησε ένα
    const recurringId = form.is_recurring
      ? (form.recurring_id || genUUID())
      : null
    const payload = {
      ...rest,
      order_num: form.order_num ? parseInt(form.order_num) : null,
      qty:   parseFloat(form.qty)   || 0,
      ldm:   parseFloat(form.ldm)   || 0,
      wgt:   parseFloat(form.wgt)   || 0,
      price: parseFloat(form.price) || null,
      qty2:  parseFloat(form.qty2)  || null,
      load_date:     form.load_date     || null,
      delivery_date: form.delivery_date || null,
      rdy:           form.rdy           || null,
      truck:         form.truck         || null,
      is_recurring:  form.is_recurring  || false,
      recurring_id:  recurringId,
    }

    // Κανόνας 1: Φορτηγό → Ανατεθειμένη
    if (payload.truck && payload.status === 'Open') {
      payload.status = 'Ανατεθειμένη'
    }
    // Κανόνας 2: Open → αφαίρεση φορτηγού
    if (payload.status === 'Open') {
      payload.truck = ''
    }
    // Κανόνας 3: Auto-LDM αν λείπει
    if (payload.truck && !payload.ldm && payload.qty && payload.pal !== 'χύμα') {
      payload.ldm = parseFloat(calcLdm(payload.pal, payload.qty)) || 0
    }

    let savedMsg = 'Αποθηκεύτηκε'
    if (editing) {
      const { error } = await supabase.from('orders').update(payload).eq('id', editing)
      if (error) { console.error('Update error:', error); notify('Σφάλμα αποθήκευσης', 'err'); setSaving(false); return }
      // Αν ξεπατήθηκε το recurring → διαγραφή μελλοντικών
      if (form._disableRecurring && form.recurring_id) {
        const todayStr = today()
        const futureIds = orders
          .filter(x => x.recurring_id === form.recurring_id && x.id !== editing && (x.load_date || x.rdy || '') >= todayStr)
          .map(x => x.id)
        if (futureIds.length > 0) await supabase.from('orders').delete().in('id', futureIds)
        await supabase.from('orders').update({ is_recurring: false, recurring_id: null }).eq('recurring_id', form.recurring_id)
      }
    } else {
      // Κύρια παραγγελία + μία παραγγελία για κάθε επιπλέον πελάτη (ίδια φίρμα/φορτηγό/ημερομηνίες)
      const rows = [payload]
      ;(_extra || []).filter(x => x.client?.trim()).forEach((x, i) => {
        rows.push({
          ...payload,
          order_num: payload.order_num ? payload.order_num + i + 1 : null,
          client: x.client,
          recip: x.recip || '',
          to: x.to || '',
          pal: x.pal || 'E',
          qty: parseFloat(x.qty) || 0,
          pal2: 'E',
          qty2: null,
          ldm: parseFloat(x.ldm) || parseFloat(calcLdm(x.pal, x.qty)) || 0,
          wgt: parseFloat(x.wgt) || 0,
          price: parseFloat(x.price) || null,
          is_recurring: false,
          recurring_id: null,
        })
      })
      // Κοινός κωδικός φορτίου ώστε να εμφανίζονται μαζί (groupage)
      if (rows.length > 1) {
        const loadId = genUUID()
        rows.forEach(r => { r.load_id = loadId })
      }
      let { error } = await supabase.from('orders').insert(rows)
      // Αν λείπει η στήλη load_id στη βάση, αποθήκευση χωρίς αυτή
      let noLoadCol = false
      if (error && /load_id/i.test(error.message || '')) {
        rows.forEach(r => { delete r.load_id })
        noLoadCol = true
        ;({ error } = await supabase.from('orders').insert(rows))
      }
      if (error) { console.error('Insert error:', error); notify('Σφάλμα αποθήκευσης', 'err'); setSaving(false); return }
      if (rows.length > 1) {
        savedMsg = noLoadCol
          ? `Δημιουργήθηκαν ${rows.length} παραγγελίες (χωρίς ομαδοποίηση: λείπει η στήλη load_id)`
          : `Δημιουργήθηκε φορτίο με ${rows.length} παραδόσεις`
      }
    }

    // Κανόνας 4: delivery_date + truck → auto avail Διαθέσιμο στο "to"
    if (payload.truck && payload.delivery_date) {
      const ds = payload.delivery_date.substring(0, 10)
      // Βρες αν υπάρχει ήδη avail για αυτό το φορτηγό εκείνη τη μέρα
      const { data: existing } = await supabase
        .from('avail').select('id').eq('tr', payload.truck).eq('fr', ds).maybeSingle()
      const availPayload = { tr: payload.truck, fr: ds, nt: 'Διαθέσιμο', ct: payload.to || '', co: '' }
      if (existing) {
        await supabase.from('avail').update(availPayload).eq('id', existing.id)
      } else {
        await supabase.from('avail').insert([availPayload])
      }
    }

    setSaving(false)
    setShowModal(false)
    await loadOrders()
    notify(savedMsg)
  }

  async function handleDelete(id) {
    if (!confirm('Διαγραφή παραγγελίας;')) return
    await supabase.from('orders').delete().eq('id', id)
    loadOrders()
    notify('Η παραγγελία διαγράφηκε')
  }

  async function cycleStatus(o) {
    // Normalize: παλιά statuses Μεταφορά/Παράδοση → Ανατεθειμένη
    const currentStatus = ['Μεταφορά','Παράδοση'].includes(o.status) ? 'Ανατεθειμένη' : o.status
    const idx = STATUSES.indexOf(currentStatus)
    let next = STATUSES[(idx + 1) % STATUSES.length]
    let truck = o.truck
    // Αν πάμε σε Open → αφαίρεση φορτηγού
    if (next === 'Open') truck = ''
    // Αν πάμε σε Ανατεθειμένη χωρίς φορτηγό → παραμένει Open
    if (next === 'Ανατεθειμένη' && !truck) next = 'Open'
    await supabase.from('orders').update({ status: next, truck }).eq('id', o.id)
    setOrders(prev => prev.map(x => x.id === o.id ? { ...x, status: next, truck } : x))
  }

  async function unassignTruck(o) {
    await supabase.from('orders').update({ truck: '', status: 'Open' }).eq('id', o.id)
    loadOrders()
  }

  function openWhatsApp(o) {
    // Αφαίρεση κενών/παυλών + μετατροπή λατινικών γραμμάτων που μοιάζουν με ελληνικά
    const norm = p => (p || '')
      .replace(/[-\s]/g, '')
      .toUpperCase()
      .replace(/A/g, 'Α').replace(/B/g, 'Β').replace(/E/g, 'Ε')
      .replace(/H/g, 'Η').replace(/I/g, 'Ι').replace(/K/g, 'Κ')
      .replace(/M/g, 'Μ').replace(/N/g, 'Ν').replace(/O/g, 'Ο')
      .replace(/P/g, 'Ρ').replace(/T/g, 'Τ').replace(/X/g, 'Χ')
      .replace(/Y/g, 'Υ').replace(/Z/g, 'Ζ')
    const truck = trucks.find(t => norm(t.tr) === norm(o.truck))
    const firm = firms.find(f => f.name?.toLowerCase() === o.firm?.toLowerCase())
    // Κανονικοποίηση τηλεφώνου σε διεθνή μορφή χωρίς +
    let phone = (truck?.phone || '').replace(/\D/g, '')
    if (phone.startsWith('0030')) phone = phone.slice(2)    // 0030... → 30...
    else if (phone.startsWith('00')) phone = phone.slice(2) // 00X... → X...
    else if (phone.startsWith('6') || phone.startsWith('2')) phone = '30' + phone // 69... → 3069...
    const addr = firm ? [firm.street, firm.num].filter(Boolean).join(' ') : ''
    const city = firm?.city || ''
    const country = firm?.country || ''
    const mapsQuery = [addr, city, country].filter(Boolean).join(', ')
    const mapsUrl = firm?.maps_link
      ? firm.maps_link
      : mapsQuery ? `https://maps.google.com/?q=${encodeURIComponent(mapsQuery)}` : ''
    const rdy = o.rdy ? format(new Date(o.rdy), 'd MMM yyyy', { locale: el }) : '—'
    const msg = [
      'ΑΝΑΘΕΣΗ ΦΟΡΤΙΟΥ',
      '─────────────────',
      'Φίρμα: ' + (o.firm || '-'),
      addr ? 'Οδός: ' + addr : null,
      city ? 'Πόλη: ' + city : null,
      country ? 'Χώρα: ' + country : null,
      mapsUrl ? 'Maps: ' + mapsUrl : null,
      '─────────────────',
      'Παραλήπτης: ' + (o.to || '-'),
      'Ετοιμότητα: ' + rdy,
      'Παλέτες: ' + (o.qty || '-') + ' ' + (o.pal || ''),
      'LDM: ' + (parseFloat(o.ldm) || 0).toFixed(2),
      o.wgt ? 'Βάρος: ' + o.wgt + ' kg' : null,
      o.tmp ? 'Θερμοκρασία: ' + o.tmp : null,
    ].filter(Boolean).join('\n')
    setMsgModal({ phone, msg })
  }

  // LDM per truck (for active non-Delivered orders)
  function truckLdm(truckName) {
    return orders
      .filter(o => o.truck === truckName && o.status !== 'Delivered')
      .reduce((s, o) => s + (parseFloat(o.ldm) || 0), 0)
  }

  // Unique months from orders for filter dropdown
  const availableMonths = [...new Set(
    orders.map(o => (o.load_date || o.rdy || '').substring(0, 7)).filter(Boolean)
  )].sort().reverse()

  const filtered = orders.filter(o => {
    const matchStatus = filterStatus === 'all' || o.status === filterStatus
    const matchTemp   = filterTemp === 'all' || o.tmp === filterTemp
    const q = search.toLowerCase()
    const matchSearch = !q || [o.client, o.firm, o.from, o.to, o.truck].some(v => v?.toLowerCase().includes(q))
    const matchMonth  = !filterMonth || (o.load_date || o.rdy || '').startsWith(filterMonth)
    const matchQuick  = quick === 'all'
      || (quick === 'today' && (o.load_date || o.rdy || '').startsWith(format(new Date(), 'yyyy-MM-dd')))
      || (quick === 'notruck' && !o.truck)
    return matchStatus && matchTemp && matchSearch && matchMonth && matchQuick
  }).sort((a, b) => {
    if (sortBy === 'load_date') {
      const da = a.load_date || a.rdy || ''
      const db = b.load_date || b.rdy || ''
      return db.localeCompare(da)
    }
    if (sortBy === 'delivery_date') {
      const da = a.delivery_date || ''
      const db = b.delivery_date || ''
      return db.localeCompare(da)
    }
    return 0 // default: created_at order from DB
  })

  // Trucks with active orders for dispatch view
  const activeTrucks = trucks.filter(t =>
    orders.some(o => o.truck === t.tr && o.status !== 'Delivered')
  )
  const unassignedOrders = orders.filter(o => !o.truck || o.status === 'Open')

  // Σύνοψη & μετρητές για chips
  const todayStr = format(new Date(), 'yyyy-MM-dd')
  const count = {
    all:      orders.length,
    Open:     orders.filter(o => o.status === 'Open').length,
    assigned: orders.filter(o => o.status === 'Ανατεθειμένη').length,
    Delivered:orders.filter(o => o.status === 'Delivered').length,
    today:    orders.filter(o => (o.load_date || o.rdy || '').startsWith(todayStr)).length,
    notruck:  orders.filter(o => !o.truck).length,
  }
  const filteredLdm = filtered.reduce((s, o) => s + (parseFloat(o.ldm) || 0), 0)

  const chip = (active) =>
    `px-3 py-1.5 rounded-xl text-sm font-medium border transition-colors shrink-0 ${
      active ? 'bg-blue-600 border-blue-500 text-white' : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-white hover:border-slate-500'}`

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <h1 className="text-2xl md:text-3xl font-bold text-white">📦 Παραγγελίες</h1>
        <div className="flex gap-2">
          <button
            onClick={() => setShowDispatch(v => !v)}
            className={`px-4 py-2 rounded-xl text-sm font-medium border transition-colors ${showDispatch ? 'bg-orange-600 border-orange-500 text-white' : 'bg-slate-800 border-slate-600 text-slate-400 hover:text-white'}`}
          >
            🗂 Dispatch {showDispatch ? '▲' : '▼'}
          </button>
          <button onClick={toggleSelectMode}
            className={`px-4 py-2 rounded-xl text-sm font-medium border transition-colors ${selectMode ? 'bg-blue-600 border-blue-500 text-white' : 'bg-slate-800 border-slate-600 text-slate-400 hover:text-white'}`}>
            {selectMode ? '✓ Επιλογή' : 'Επιλογή'}
          </button>
          <button onClick={() => { setParseText(''); setShowParseModal(true) }}
            className="bg-slate-700 hover:bg-slate-600 border border-slate-600 text-slate-300 hover:text-white px-4 py-2 rounded-xl font-medium text-sm">
            📋 Από κείμενο
          </button>
          <button onClick={openNew} className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-xl font-medium text-sm">
            + Νέα Παραγγελία
          </button>
        </div>
      </div>

      {/* ── DISPATCH PANEL ── */}
      {showDispatch && (
        <div className="bg-slate-800 border border-orange-700/40 rounded-3xl p-5 space-y-4">
          <h2 className="text-orange-300 font-bold text-sm uppercase tracking-wide">🗂 Dispatch — Ανάθεση & Στόλος</h2>

          {/* Unassigned orders */}
          {unassignedOrders.length > 0 && (
            <div>
              <p className="text-slate-400 text-xs font-medium mb-2">Αναθέτεσαι ({unassignedOrders.length})</p>
              <div className="space-y-1.5">
                {unassignedOrders.map(o => (
                  <div key={o.id} className="bg-slate-700 rounded-xl px-3 py-2 flex items-center gap-2">
                    <div className="flex-1 min-w-0">
                      <p className="text-white text-sm font-medium truncate">{o.client}</p>
                      <p className="text-slate-400 text-xs">{o.from} → {o.to} · {o.qty} {o.pal} · {(parseFloat(o.ldm)||0).toFixed(2)} LDM</p>
                    </div>
                    <button
                      onClick={() => openEdit(o)}
                      className="shrink-0 text-xs bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 rounded-xl"
                    >
                      Ανάθεση →
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Truck LDM summary */}
          {trucks.length > 0 && (
            <div>
              <p className="text-slate-400 text-xs font-medium mb-2">Στόλος — LDM</p>
              <div className="grid grid-cols-1 gap-2">
                {trucks.map(t => {
                  const ldm = truckLdm(t.tr)
                  const cap = parseFloat(t.ldm) || TLDM
                  const pct = Math.min(100, (ldm / cap) * 100)
                  const over = ldm > cap
                  const tOrders = orders.filter(o => o.truck === t.tr && o.status !== 'Delivered')
                  return (
                    <div key={t.id} className={`bg-slate-700 rounded-2xl px-4 py-3 border ${over ? 'border-red-700' : 'border-slate-600'}`}>
                      <div className="flex items-center gap-3 mb-2">
                        <span className="text-white font-bold text-sm">🚚 {t.tr}</span>
                        <span className="text-slate-400 text-xs">{t.driver}</span>
                        <span className={`ml-auto text-xs font-bold ${over ? 'text-red-400' : 'text-green-400'}`}>
                          {ldm.toFixed(2)} / {cap} LDM {over ? '⚠️' : ''}
                        </span>
                        {t.phone && (
                          <span className="text-slate-500 text-xs">{t.phone}</span>
                        )}
                      </div>
                      <div className="w-full bg-slate-600 rounded-full h-1.5 mb-2">
                        <div
                          className={`h-1.5 rounded-full transition-all ${over ? 'bg-red-500' : pct >= 80 ? 'bg-orange-500' : 'bg-green-500'}`}
                          style={{ width: `${Math.min(100, pct)}%` }}
                        />
                      </div>
                      {tOrders.length > 0 && (
                        <div className="space-y-1">
                          {tOrders.map(o => (
                            <div key={o.id} className="flex items-center gap-2 bg-slate-600/50 rounded-lg px-2 py-1">
                              <span className={`text-xs px-1.5 py-0.5 rounded ${STATUS_COLORS[o.status] || ''}`}>{o.status}</span>
                              <span className="text-white text-xs flex-1 truncate">{o.client}</span>
                              <span className="text-slate-400 text-xs">{(parseFloat(o.ldm)||0).toFixed(2)} LDM</span>
                              <button onClick={() => openWhatsApp(o)} className="text-green-400 hover:text-green-300 text-xs" title="WhatsApp">📲</button>
                              <button onClick={() => unassignTruck(o)} className="text-slate-500 hover:text-red-400 text-xs" title="Αφαίρεση">✕</button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Σύνοψη */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        {[
          { label: 'Παραγγελίες', value: filtered.length, color: 'text-white' },
          { label: 'Χωρίς φορτηγό', value: count.notruck, color: count.notruck > 0 ? 'text-orange-300' : 'text-slate-300' },
          { label: 'Φορτώνουν σήμερα', value: count.today, color: 'text-blue-300' },
          { label: 'Σύνολο LDM', value: filteredLdm.toFixed(1), color: 'text-green-300' },
        ].map(s => (
          <div key={s.label} className="bg-slate-800 border border-slate-700 rounded-2xl px-4 py-2.5">
            <p className="text-slate-500 text-xs">{s.label}</p>
            <p className={`text-xl font-bold ${s.color}`}>{s.value}</p>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="space-y-2">
        {/* Search — full width */}
        <input
          ref={searchRef}
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="🔍 Αναζήτηση...   (πλήκτρο /)"
          className="bg-slate-800 border border-slate-700 rounded-xl px-4 py-2 text-white text-sm w-full focus:outline-none focus:border-blue-500"
        />
        {/* Chips status */}
        <div className="flex gap-2 items-center overflow-x-auto pb-1 scrollbar-none">
          <button onClick={() => { setFilterStatus('all'); setQuick('all') }}
            className={chip(filterStatus === 'all' && quick === 'all')}>Όλες · {count.all}</button>
          <button onClick={() => { setFilterStatus('Open'); setQuick('all') }}
            className={chip(filterStatus === 'Open')}>Open · {count.Open}</button>
          <button onClick={() => { setFilterStatus('Ανατεθειμένη'); setQuick('all') }}
            className={chip(filterStatus === 'Ανατεθειμένη')}>Ανατεθειμένες · {count.assigned}</button>
          <span className="text-slate-700 shrink-0">|</span>
          <button onClick={() => setQuick(q => q === 'today' ? 'all' : 'today')}
            className={chip(quick === 'today')}>Σήμερα · {count.today}</button>
          <button onClick={() => setQuick(q => q === 'notruck' ? 'all' : 'notruck')}
            className={chip(quick === 'notruck')}>Χωρίς φορτηγό · {count.notruck}</button>
          <span className="text-slate-700 shrink-0">|</span>
          <span className="text-slate-500 text-xs shrink-0">Ομαδοποίηση:</span>
          {[['load', 'Φορτίο'], ['client', 'Πελάτης'], ['truck', 'Φορτηγό'], ['day', 'Ημέρα']].map(([k, l]) => (
            <button key={k} onClick={() => setGroupBy(k)} className={chip(groupBy === k)}>{l}</button>
          ))}
        </div>
        {/* Dropdowns — horizontal scroll on mobile */}
        <div className="flex gap-2 items-center overflow-x-auto pb-1 scrollbar-none">
          <select
            value={filterTemp}
            onChange={e => setFilterTemp(e.target.value)}
            className="bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500 shrink-0"
          >
            <option value="all">🌡 Θερμοκρ.</option>
            {TEMP_OPTIONS.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
          <select
            value={filterMonth}
            onChange={e => setFilterMonth(e.target.value)}
            className="bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500 shrink-0"
          >
            <option value="">📅 Μήνας</option>
            {availableMonths.map(m => {
              const [y, mo] = m.split('-')
              const label = format(new Date(parseInt(y), parseInt(mo)-1, 1), 'MMMM yyyy', { locale: el })
              return <option key={m} value={m}>{label}</option>
            })}
          </select>
          <select
            value={sortBy}
            onChange={e => setSortBy(e.target.value)}
            className="bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500 shrink-0"
          >
            <option value="created">↕ Νεότερες</option>
            <option value="load_date">↕ Φόρτωση</option>
            <option value="delivery_date">↕ Παράδοση</option>
          </select>
          <label className="flex items-center gap-2 text-slate-400 text-sm cursor-pointer shrink-0">
            <input type="checkbox" checked={showDelivered} onChange={e => setShowDelivered(e.target.checked)} className="rounded" />
            Παραδ.
          </label>
          <div className="ml-auto text-slate-400 text-sm shrink-0">{filtered.length}</div>
        </div>
      </div>


      {/* Banner εβδομαδιαίων */}
      {recurringDue.length > 0 && (
        <div className="bg-blue-900/30 border border-blue-700/50 rounded-2xl px-4 py-3 flex items-center gap-3 flex-wrap">
          <span className="text-2xl">🔁</span>
          <div className="flex-1 min-w-0">
            <p className="text-blue-200 font-medium text-sm">
              {recurringDue.length === 1
                ? '1 εβδομαδιαία παραγγελία'
                : `${recurringDue.length} εβδομαδιαίες παραγγελίες`} χρειάζονται κλωνάρισμα για αυτή την εβδομάδα
            </p>
            <p className="text-blue-400 text-xs mt-0.5">
              {recurringDue.map(o => o.client).join(', ')}
            </p>
          </div>
          <button
            onClick={cloneRecurring}
            disabled={cloningRecurring}
            className="shrink-0 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white px-4 py-2 rounded-xl text-sm font-medium transition-colors"
          >
            {cloningRecurring ? 'Δημιουργία...' : '✓ Δημιουργία'}
          </button>
          <button
            onClick={() => setRecurringDue([])}
            className="shrink-0 text-slate-500 hover:text-white text-lg px-1"
            title="Παράβλεψη"
          >×</button>
        </div>
      )}

      {loading ? (
        <div className="space-y-2">
          {[0, 1, 2, 3].map(i => <div key={i} className="h-14 bg-slate-800 border border-slate-700 rounded-2xl animate-pulse" />)}
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-slate-800/50 border border-dashed border-slate-700 rounded-2xl py-12 text-center space-y-3">
          <p className="text-slate-400">Δεν βρέθηκαν παραγγελίες</p>
          <button onClick={openNew} className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-xl text-sm font-medium">
            + Νέα Παραγγελία
          </button>
        </div>
      ) : (
        <GroupedOrders
          orders={filtered}
          groupBy={groupBy}
          selectMode={selectMode}
          trucks={trucks}
          onAssignTruck={assignTruckToLoad}
          selected={selected}
          onToggleSelect={toggleSelect}
          onEdit={openEdit}
          onDelete={handleDelete}
          onDuplicate={duplicateOrder}
          onCycleStatus={cycleStatus}
          onWhatsApp={openWhatsApp}
          onCreateInvoice={createInvoiceFromOrder}
          invoiceCounts={invoiceCounts}
          STATUS_COLORS={STATUS_COLORS}
          TLDM={TLDM}
        />
      )}

      {/* ── Parse Modal ── */}
      {showParseModal && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
          <div className="bg-slate-800 rounded-3xl border border-slate-700 w-full max-w-lg p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-white text-lg font-bold">📋 Παραγγελία από κείμενο</h2>
              <button onClick={() => setShowParseModal(false)} className="text-slate-400 hover:text-white text-xl">✕</button>
            </div>
            <p className="text-slate-400 text-xs">Επικόλλησε το email ή μήνυμα — θα εξαγάγω αυτόματα ημερομηνίες, παλέτες, βάρος και τιμή.</p>
            <textarea
              value={parseText}
              onChange={e => setParseText(e.target.value)}
              rows={8}
              placeholder="Επικόλλησε εδώ το κείμενο της παραγγελίας..."
              className="w-full bg-slate-700 border border-slate-600 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500 resize-none"
              autoFocus
            />
            <div className="flex gap-3">
              <button onClick={() => setShowParseModal(false)}
                className="flex-1 bg-slate-700 hover:bg-slate-600 text-white py-2 rounded-xl text-sm">
                Ακύρωση
              </button>
              <button
                onClick={() => {
                  if (!parseText.trim()) return
                  const parsed = parseOrderText(parseText)
                  const maxNum = orders.reduce((m, o) => Math.max(m, o.order_num || 0), 0)
                  setForm({ ...EMPTY, order_num: maxNum + 1, ...parsed })
                  setEditing(null)
                  setErrors({})
                  setShowParseModal(false)
                  setShowModal(true)
                }}
                className="flex-1 bg-blue-600 hover:bg-blue-700 text-white py-2 rounded-xl text-sm font-medium">
                🔍 Ανάλυση & Άνοιγμα
              </button>
            </div>
          </div>
        </div>
      )}

      {showModal && (
        <div className="fixed inset-0 bg-black/60 flex items-start justify-center z-50 p-2 md:p-4 md:items-center">
          <div className="bg-slate-800 rounded-3xl border border-slate-700 w-full max-w-2xl max-h-[95vh] md:max-h-[90vh] overflow-y-auto">
            <div className="p-6">
              <h2 className="text-xl font-bold text-white mb-6">{editing ? '✏️ Επεξεργασία' : '➕ Νέα Παραγγελία'}</h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">

                {/* Πελάτης */}

                {/* Αρ. Παραγγελίας */}
                <div className="col-span-2">
                  <label className="block text-slate-400 text-xs mb-1">Αρ. Παραγγελίας</label>
                  <input
                    type="number"
                    value={form.order_num || ''}
                    onChange={e => setForm(f => ({ ...f, order_num: e.target.value }))}
                    className="w-full bg-slate-700 border border-slate-600 text-white rounded-xl px-3 py-2 text-sm focus:outline-none focus:border-blue-500 font-mono"
                    placeholder="Αυτόματος"
                  />
                </div>

                <div className="col-span-2">
                  <SearchableSelect
                    label={errors.client ? `Πελάτης · ${errors.client}` : 'Πελάτης *'}
                    value={form.client}
                    onChange={handleSelectClient}
                    options={clients.map(c => c.name)}
                    placeholder="Αναζήτηση πελάτη..."
                    error={!!errors.client}
                  />
                </div>

                {/* Φίρμα */}
                <div>
                  <SearchableSelect
                    label="Φίρμα (αποστολή)"
                    value={form.firm}
                    onChange={handleSelectFirm}
                    options={firms.map(f => f.name)}
                    placeholder="Αναζήτηση φίρμας..."
                  />
                </div>

                <Field label="Παραλήπτης" name="recip" value={form.recip} onChange={handleChange} />

                <div>
                  <label className="block text-xs text-slate-400 mb-1">Από (διεύθυνση)</label>
                  <input name="from" value={form.from} onChange={handleChange}
                    className="w-full bg-slate-700 border border-slate-600 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500" />
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">Προς (διεύθυνση)</label>
                  <input name="to" value={form.to} onChange={handleChange}
                    className="w-full bg-slate-700 border border-slate-600 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500" />
                </div>

                {/* Παλέτες — γραμμή 1 */}
                <div className="col-span-2">
                  <label className="block text-xs text-slate-400 mb-1">Παλέτες {errors.ldm && <span className="text-red-400 ml-1">{errors.ldm}</span>}</label>
                  <div className="flex gap-2 items-center">
                    <select name="pal" value={form.pal} onChange={handleChange}
                      className="bg-slate-700 border border-slate-600 rounded-xl px-2 py-2 text-white text-sm focus:outline-none focus:border-blue-500 w-28">
                      {PAL_TYPES.map(p => <option key={p} value={p}>{PAL_LABEL[p]}</option>)}
                    </select>
                    <input name="qty" type="number" value={form.qty} onChange={handleChange} placeholder="Τεμ." min="0"
                      className="bg-slate-700 border border-slate-600 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500 w-20" />
                    {form.qty && form.pal !== 'χύμα' && (
                      <span className="text-slate-400 text-xs shrink-0">{calcLdm(form.pal, form.qty)} LDM</span>
                    )}
                    {!form._show2 && !form.qty2 && (
                      <button type="button" onClick={() => setForm(f => ({ ...f, _show2: true, pal2: 'B', qty2: '' }))}
                        className="text-xs text-blue-400 hover:text-blue-300 shrink-0 ml-1">+ 2ος τύπος</button>
                    )}
                  </div>
                  {/* Γραμμή 2 — προαιρετική */}
                  {(form._show2 || form.qty2) && (
                    <div className="flex gap-2 items-center mt-2">
                      <select name="pal2" value={form.pal2} onChange={handleChange}
                        className="bg-slate-700 border border-slate-600 rounded-xl px-2 py-2 text-white text-sm focus:outline-none focus:border-blue-500 w-28">
                        {PAL_TYPES.map(p => <option key={p} value={p}>{PAL_LABEL[p]}</option>)}
                      </select>
                      <input name="qty2" type="number" value={form.qty2} onChange={handleChange} placeholder="Τεμ." min="0"
                        className="bg-slate-700 border border-slate-600 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500 w-20" />
                      {form.qty2 && form.pal2 !== 'χύμα' && (
                        <span className="text-slate-400 text-xs shrink-0">{calcLdm(form.pal2, form.qty2)} LDM</span>
                      )}
                      <button type="button" onClick={() => setForm(f => ({ ...f, qty2: '', pal2: 'E', _show2: false, ldm: calcTotalLdm(f.pal, f.qty, '', '') }))}
                        className="text-slate-500 hover:text-red-400 text-sm shrink-0">✕</button>
                    </div>
                  )}
                  {/* Σύνολο LDM */}
                  <div className="mt-2 flex items-center gap-2">
                    <span className="text-xs text-slate-400">Σύνολο LDM:</span>
                    <input name="ldm" type="number" value={form.ldm} onChange={handleChange} placeholder="ή χειροκίνητα"
                      className="bg-slate-700 border border-slate-600 rounded-xl px-3 py-1.5 text-white text-sm focus:outline-none focus:border-blue-500 w-28" />
                  </div>
                </div>
                <Field label="Βάρος (kg)" name="wgt" type="number" value={form.wgt} onChange={handleChange} />
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Θερμοκρασία *{errors.tmp && <span className="text-red-400 ml-1">{errors.tmp}</span>}</label>
                  <div className="grid grid-cols-2 gap-2">
                    {TEMP_OPTIONS.map(t => (
                      <button key={t.value} type="button"
                        onClick={() => setForm(f => ({ ...f, tmp: t.value }))}
                        className={`py-2 rounded-xl text-sm font-medium border transition-colors ${
                          form.tmp === t.value
                            ? 'bg-blue-600 border-blue-500 text-white'
                            : 'bg-slate-700 border-slate-600 text-slate-300 hover:bg-slate-600'
                        }`}>
                        {t.label}
                      </button>
                    ))}
                  </div>
                </div>
                {/* Επιπλέον πελάτες (groupage) — μόνο σε νέα παραγγελία */}
                {!editing && (
                  <div className="col-span-2 space-y-3">
                    {(form._extra || []).map((x, i) => {
                      const upd = patch => setForm(f => ({ ...f, _extra: f._extra.map((y, j) => j === i ? { ...y, ...patch } : y) }))
                      return (
                        <div key={i} className="bg-slate-700/40 border border-slate-600 rounded-2xl p-3 space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-slate-300 text-xs font-medium">Πελάτης {i + 2}</span>
                            <button type="button" onClick={() => setForm(f => ({ ...f, _extra: f._extra.filter((_, j) => j !== i) }))}
                              className="text-slate-500 hover:text-red-400 text-sm">✕</button>
                          </div>
                          <SearchableSelect
                            value={x.client}
                            onChange={v => upd({ client: v })}
                            options={clients.map(c => c.name)}
                            placeholder="Αναζήτηση πελάτη..."
                          />
                          <div className="grid grid-cols-2 gap-2">
                            <input value={x.recip} onChange={e => upd({ recip: e.target.value })} placeholder="Παραλήπτης"
                              className="bg-slate-700 border border-slate-600 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500" />
                            <input value={x.to} onChange={e => upd({ to: e.target.value })} placeholder="Προς (διεύθυνση)"
                              className="bg-slate-700 border border-slate-600 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500" />
                          </div>
                          <div className="flex gap-2 items-center flex-wrap">
                            <select value={x.pal} onChange={e => upd({ pal: e.target.value, ldm: calcLdm(e.target.value, x.qty) })}
                              className="bg-slate-700 border border-slate-600 rounded-xl px-2 py-2 text-white text-sm focus:outline-none focus:border-blue-500 w-28">
                              {PAL_TYPES.map(p => <option key={p} value={p}>{PAL_LABEL[p]}</option>)}
                            </select>
                            <input type="number" min="0" value={x.qty} placeholder="Τεμ."
                              onChange={e => upd({ qty: e.target.value, ldm: calcLdm(x.pal, e.target.value) })}
                              className="bg-slate-700 border border-slate-600 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500 w-20" />
                            <input type="number" value={x.ldm} placeholder="LDM" onChange={e => upd({ ldm: e.target.value })}
                              className="bg-slate-700 border border-slate-600 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500 w-24" />
                            <input type="number" value={x.wgt} placeholder="kg" onChange={e => upd({ wgt: e.target.value })}
                              className="bg-slate-700 border border-slate-600 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500 w-24" />
                            <input type="number" value={x.price} placeholder="€" onChange={e => upd({ price: e.target.value })}
                              className="bg-slate-700 border border-slate-600 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500 w-24" />
                          </div>
                        </div>
                      )
                    })}
                    {errors.extra && <p className="text-red-400 text-xs">{errors.extra}</p>}
                    <button type="button"
                      onClick={() => setForm(f => ({ ...f, _extra: [...(f._extra || []), { client: '', recip: '', to: '', pal: 'E', qty: '', ldm: '', wgt: '', price: '' }] }))}
                      className="text-blue-400 hover:text-blue-300 text-sm font-medium">
                      + Προσθήκη παράδοσης στο ίδιο φορτίο (groupage)
                    </button>
                  </div>
                )}

                <Field label="Ημ. Φόρτωσης *" name="load_date" type="date" value={form.load_date} onChange={handleChange} error={errors.load_date} />
                <Field label="Ημ. Παράδοσης" name="delivery_date" type="date" value={form.delivery_date} onChange={handleChange} />
                <Field label="Τιμή (€)" name="price" type="number" value={form.price} onChange={handleChange} />

                {/* Φορτηγό — searchable */}
                <div>
                  <SearchableSelect
                    label="🚚 Φορτηγό"
                    value={form.truck}
                    onChange={handleSelectTruck}
                    options={trucks.map(t => t.tr + (t.driver ? ' · ' + t.driver : ''))}
                    placeholder="Επιλογή φορτηγού..."
                  />
                  {form.truck && (() => {
                    const trName = form.truck.split(' · ')[0]
                    const ldm = truckLdm(trName)
                    const cap = parseFloat(trucks.find(t => t.tr === trName)?.ldm) || TLDM
                    const rem = cap - ldm
                    const fits = rem >= (parseFloat(form.ldm) || 0)
                    return (
                      <p className={`text-xs mt-1 ${fits ? 'text-green-400' : 'text-red-400'}`}>
                        Διαθέσιμο: {rem.toFixed(2)} LDM {fits ? '✓' : '⚠️ Δεν χωράει'}
                      </p>
                    )
                  })()}
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">Status</label>
                  <select name="status" value={form.status} onChange={handleChange}
                    className="w-full bg-slate-700 border border-slate-600 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500">
                    {STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>

                <div className="col-span-2">
                  <label className="block text-xs text-slate-400 mb-1">Σημειώσεις</label>
                  <textarea name="notes" value={form.notes} onChange={handleChange} rows={2}
                    className="w-full bg-slate-700 border border-slate-600 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500 resize-none" />
                </div>

                {/* Εβδομαδιαία επανάληψη */}
                <div className="col-span-2">
                  <label className={`flex items-center gap-3 px-4 py-3 rounded-xl border cursor-pointer transition-colors ${
                    form.is_recurring
                      ? 'bg-blue-900/30 border-blue-700/60'
                      : 'bg-slate-700/50 border-slate-600 hover:bg-slate-700'
                  }`}>
                    <input
                      type="checkbox"
                      name="is_recurring"
                      checked={!!form.is_recurring}
                      onChange={handleChange}
                      className="w-4 h-4 accent-blue-500"
                    />
                    <div>
                      <p className="text-white text-sm font-medium">🔁 Εβδομαδιαία επανάληψη</p>
                      {form.is_recurring
                        ? <p className="text-blue-300 text-xs">Κλωνάρεται αυτόματα κάθε εβδομάδα — ξεπάτησε για ακύρωση</p>
                        : <p className="text-slate-500 text-xs">Ενεργοποίηση για αυτόματη επανάληψη κάθε εβδομάδα</p>
                      }
                    </div>
                  </label>
                  {form.is_recurring && form._disableRecurring && (
                    <p className="text-orange-400 text-xs mt-1 pl-1">⚠️ Κατά την αποθήκευση θα διαγραφούν οι μελλοντικές παραγγελίες</p>
                  )}
                </div>
              </div>

              {form.ldm && (
                <div className={`mt-3 px-4 py-2 rounded-xl text-sm ${parseFloat(form.ldm) > TLDM ? 'bg-red-900/30 text-red-300' : 'bg-slate-700 text-slate-300'}`}>
                  LDM: {parseFloat(form.ldm).toFixed(2)} / {TLDM} {parseFloat(form.ldm) > TLDM ? '⚠️ Υπέρβαση!' : '✓'}
                </div>
              )}

              <div className="flex gap-3 mt-6">
                <button onClick={() => setShowModal(false)} className="flex-1 bg-slate-700 hover:bg-slate-600 text-white py-2 rounded-xl text-sm">
                  Ακύρωση
                </button>
                <button onClick={handleSave} disabled={saving}
                  className="flex-1 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white py-2 rounded-xl text-sm font-medium">
                  {saving ? 'Αποθήκευση...' : '💾 Αποθήκευση'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Μπάρα επιλογής (ομαδοποίηση σε φορτίο) ── */}
      {selected.size > 0 && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[55] bg-slate-800 border border-blue-600 rounded-2xl shadow-2xl px-4 py-3 flex items-center gap-3 flex-wrap justify-center">
          <span className="text-white text-sm font-medium">{selected.size} επιλεγμένες</span>
          <button onClick={groupSelected} disabled={selected.size < 2}
            className="bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white px-3 py-1.5 rounded-xl text-sm font-medium">
            Ομαδοποίηση σε φορτίο
          </button>
          <button onClick={ungroupSelected}
            className="bg-slate-700 hover:bg-slate-600 text-slate-200 px-3 py-1.5 rounded-xl text-sm">
            Αφαίρεση από φορτίο
          </button>
          <button onClick={() => setSelected(new Set())} className="text-slate-400 hover:text-white text-sm px-1">Καθαρισμός</button>
        </div>
      )}

      {/* ── Toast ── */}
      {toast && (
        <div className={`fixed bottom-5 right-5 z-[60] px-4 py-2.5 rounded-xl text-sm font-medium shadow-2xl border ${
          toast.type === 'err' ? 'bg-red-900/90 border-red-700 text-red-100' : 'bg-slate-800 border-green-700 text-green-300'}`}>
          {toast.type === 'err' ? '' : '✓ '}{toast.msg}
        </div>
      )}

      {/* ── WhatsApp / Viber Modal ── */}
      {msgModal && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
          <div className="bg-slate-800 rounded-3xl border border-slate-700 w-full max-w-sm p-6 space-y-4">
            <h2 className="text-white text-lg font-bold text-center">📲 Αποστολή μηνύματος</h2>
            <p className="text-slate-400 text-sm text-center">
              {msgModal.phone ? `📞 ${msgModal.phone}` : '⚠️ Δεν βρέθηκε τηλέφωνο'}
            </p>
            <button
              onClick={() => {
                window.open(`https://wa.me/${msgModal.phone}?text=${encodeURIComponent(msgModal.msg)}`, '_blank')
                setMsgModal(null)
              }}
              className="w-full bg-green-600 hover:bg-green-500 text-white py-3 rounded-2xl font-bold text-sm flex flex-col items-center gap-1"
            >
              <span className="text-2xl">💬</span>
              Αποστολή WhatsApp
            </button>
            <button onClick={() => setMsgModal(null)} className="w-full text-slate-400 hover:text-white text-sm py-2">
              Ακύρωση
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function Field({ label, name, value, onChange, type = 'text', className = '', error = '' }) {
  return (
    <div className={className}>
      <label className="block text-xs mb-1 flex items-center gap-1">
        <span className={error ? 'text-red-400' : 'text-slate-400'}>{label}</span>
        {error && <span className="text-red-400 text-xs">· {error}</span>}
      </label>
      <input
        type={type}
        name={name}
        value={value ?? ''}
        onChange={onChange}
        className={`w-full bg-slate-700 border rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500 ${error ? 'border-red-500' : 'border-slate-600'}`}
      />
    </div>
  )
}