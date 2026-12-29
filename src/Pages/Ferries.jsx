import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import * as XLSX from 'xlsx'
import { isLegacyFerryWorkbook, parseLegacyFerries } from '../lib/legacyFerries'
import {
  format, startOfMonth, endOfMonth, startOfWeek, addDays,
  isSameMonth, isToday, isSameDay, parseISO
} from 'date-fns'
import { el } from 'date-fns/locale'

const COMPANIES = ['Hellenic Ferry Services', 'Blue Star']

// Πινακίδα χωρίς κενά/παύλες, με ελληνικά ≡ λατινικά γράμματα
const GR2LAT_PLATE = { Α:'A', Β:'B', Ε:'E', Η:'H', Ι:'I', Κ:'K', Μ:'M', Ν:'N', Ο:'O', Ρ:'P', Τ:'T', Χ:'X', Υ:'Y', Ζ:'Z' }
const normPlateKey = t => (t || '').replace(/[\s-]/g, '').toUpperCase().replace(/[Α-Ω]/g, c => GR2LAT_PLATE[c] || c)

// Short 2-3 letter codes για calendar display
const PORT_SHORT = {
  'Ηγουμενίτσα': 'ΗΓ',
  'Πάτρα':       'ΠΑ',
  'Μπάρι':       'ΜΠΑ',
  'Ανκόνα':      'ΑΝΚ',
  'Βενετία':     'ΒΕΝ',
  'Ancona':      'ΑΝΚ',
  'Bari':        'ΜΠΑ',
  'Venice':      'ΒΕΝ',
  'Venezia':     'ΒΕΝ',
}

// "Ηγουμενίτσα → Μπάρι" → "ΗΓ-ΜΠΑ"
function shortRoute(route) {
  if (!route) return '–'
  const [from, to] = route.split('→').map(s => s.trim())
  const f = PORT_SHORT[from] || from?.substring(0, 2).toUpperCase() || '?'
  const t = PORT_SHORT[to]   || to?.substring(0, 2).toUpperCase()   || '?'
  return `${f}-${t}`
}

// Map κωδικών λιμανιών → ελληνικά
const PORT_MAP = {
  'IG': 'Ηγουμενίτσα', 'HG': 'Ηγουμενίτσα', 'HJG': 'Ηγουμενίτσα', 'IGO': 'Ηγουμενίτσα',
  'BA': 'Μπάρι', 'BARI': 'Μπάρι',
  'PA': 'Πάτρα', 'PAT': 'Πάτρα', 'PATRA': 'Πάτρα', 'ΠΑΤΡΑ': 'Πάτρα',
  'AN': 'Ανκόνα', 'ANC': 'Ανκόνα', 'ANCONA': 'Ανκόνα',
  'VEN': 'Βενετία', 'VENICE': 'Βενετία', 'VENEZIA': 'Βενετία', 'ΒΕΝΕΤΙΑ': 'Βενετία',
}

function normalizePort(code) {
  if (!code) return code
  return PORT_MAP[code.trim().toUpperCase()] || code.trim()
}

// "IG BA" or "HG AN GRIMALDI" → { from, to, company }
function parseRouteField(raw) {
  if (!raw) return { route: '', company: null }
  const parts = raw.trim().split(/\s+/)
  const from = normalizePort(parts[0])
  const to   = normalizePort(parts[1] || '')
  const route = `${from} → ${to}`

  let company = null
  const rest = parts.slice(2).join(' ').toLowerCase()
  if (rest.includes('grimaldi')) company = 'Hellenic Ferry Services'
  else if (rest.includes('attica') || rest.includes('attika')) company = 'Blue Star'

  // Normalize to ROUTES list
  const matched = ROUTES.find(r => r !== '__other__' &&
    r.replace(/\s/g,'').toLowerCase() === route.replace(/\s/g,'').replace(/→/g,'').toLowerCase()
  )
  return { route: matched || route, company }
}

// "IAE6104 DIAMANTHS" or "THEOCHAROPOULOS NXY7402" → { truck, client }
// Plate pattern: 2-3 letters + 3-4 digits (Latin or Greek), possibly with space between letters and digits
function splitPlateClient(raw) {
  if (!raw) return { truck: '', client: '' }
  const parts = raw.trim().split(/\s+/)

  // Find which token looks like a plate
  const plateRe = /^[A-ZΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ]{2,3}\d{3,4}$/i
  const plateStartRe = /^[A-ZΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ]{2,4}$/i
  const digitsRe = /^\d{3,4}$/

  for (let i = 0; i < parts.length; i++) {
    // Case 1: plate in one token e.g. "IAE6104"
    if (plateRe.test(parts[i])) {
      const truck = parts[i]
      const client = [...parts.slice(0, i), ...parts.slice(i + 1)].join(' ')
      return { truck, client }
    }
    // Case 2: plate split across two tokens e.g. "NXT 297" or "E6050BT" (letters+digits in one)
    if (plateStartRe.test(parts[i]) && i + 1 < parts.length && digitsRe.test(parts[i + 1])) {
      const truck = parts[i] + parts[i + 1]
      const client = [...parts.slice(0, i), ...parts.slice(i + 2)].join(' ')
      return { truck, client }
    }
    // Case 3: alphanumeric like "E6050BT"
    if (/^[A-Z]\d{3,4}[A-Z]{1,2}$/i.test(parts[i])) {
      const truck = parts[i]
      const client = [...parts.slice(0, i), ...parts.slice(i + 1)].join(' ')
      return { truck, client }
    }
  }
  // No plate found — whole thing is client
  return { truck: '', client: raw.trim() }
}

// Parse Excel workbook into ferry rows
// Parse a date cell from the clean Excel format
// Handles: DD/MM/YYYY string, ISO string, Date object, Excel serial number
function parseDateCell(v) {
  if (!v) return null
  if (v instanceof Date) {
    const y = v.getUTCFullYear(), m = String(v.getUTCMonth()+1).padStart(2,'0'), d = String(v.getUTCDate()).padStart(2,'0')
    return `${y}-${m}-${d}`
  }
  if (typeof v === 'string') {
    // DD/MM/YYYY or DD/MM/YY
    const ddmm = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/)
    if (ddmm) {
      const day = ddmm[1].padStart(2,'0'), mon = ddmm[2].padStart(2,'0')
      let yr = ddmm[3]
      if (yr.length === 2) yr = '20' + yr
      return `${yr}-${mon}-${day}`
    }
    // ISO: 2026-10-02 or 2026-10-02T...
    if (v.match(/^\d{4}-\d{2}-\d{2}/)) return v.substring(0, 10)
  }
  if (typeof v === 'number' && v > 40000 && v < 60000) {
    const d = new Date(Math.round((v - 25569) * 86400 * 1000))
    const y = d.getUTCFullYear(), mo = String(d.getUTCMonth()+1).padStart(2,'0'), dy = String(d.getUTCDate()).padStart(2,'0')
    return `${y}-${mo}-${dy}`
  }
  return null
}

// Normalize company name from Greek clean-format column
function normalizeCompany(raw) {
  if (!raw) return null
  const s = String(raw).trim().toLowerCase()
  if (s.includes('blue star') || s.includes('attica') || s.includes('bluestar')) return 'Blue Star'
  if (s.includes('hellenic') || s.includes('grimaldi') || s.includes('hfs')) return 'Hellenic Ferry Services'
  // Return as-is (capitalized) if recognized company name
  if (raw.trim().length > 0) return raw.trim()
  return null
}

// Parse clean Excel format:
// Row 0 (or first row): headers — Ημερομηνία | Δρομολόγιο | Πινακίδα | Εταιρεία | Πελάτης | Κόστος (€)
// Section header rows: company name (bold/colored) — skip these (no valid date in col0)
// Data rows: DD/MM/YYYY | Greek route | plate | company | client | numeric cost
function parseExcelToFerries(workbook) {
  const results = []
  // Διαβάζονται ΟΛΑ τα φύλλα (π.χ. «Blue Star» και «Hellenic Ferry Services»)· φύλλα χωρίς έγκυρες ημερομηνίες (Lists, Οδηγίες) αγνοούνται
  for (const sheetName of workbook.SheetNames) {
  const ws = workbook.Sheets[sheetName]
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true })
  const sheetCompany = normalizeCompany(sheetName)

  for (const row of rows) {
    if (!row || row.every(c => c === null || c === undefined || c === '')) continue

    const c0 = row[0]   // Date: DD/MM/YYYY or Excel date
    const c1 = String(row[1] || '').trim()   // Route (already Greek)
    const c2 = String(row[2] || '').trim()   // Plate / truck
    const c3 = row[3]                         // Company
    const c4 = row[4]                         // Client / notes
    const c5 = row[5]                         // Cost (€)

    // Skip header row and section header rows (no valid date in col0)
    const departure = parseDateCell(c0)
    if (!departure) continue

    // Skip rows with no route (totals rows, etc.)
    if (!c1) continue

    const route = c1  // Already in Greek from clean format
    const truck = c2 ? c2.replace(/\s+/g, '').toUpperCase() : null
    const company = normalizeCompany(c3) || (['Blue Star', 'Hellenic Ferry Services'].includes(sheetCompany) ? sheetCompany : 'Blue Star')
    const client = c4 ? String(c4).trim() : null

    // Cost: number directly or parse string like "1.234,56" or "1234.56"
    let total_cost = null
    if (typeof c5 === 'number') {
      total_cost = c5
    } else if (c5 && typeof c5 === 'string') {
      // Handle Greek number format: "1.234,56" → 1234.56
      const cleaned = c5.replace(/\./g, '').replace(',', '.')
      const n = parseFloat(cleaned)
      if (!isNaN(n)) total_cost = n
    }

    results.push({
      departure,
      route,
      truck:       truck || null,
      meters:      16.5,
      price_per_m: null,
      total_cost:  total_cost || null,
      company,
      booking_ref: null,
      notes:       client || null,
    })
  }
  }

  return results
}

const ROUTES = [
  'Πάτρα → Μπάρι',
  'Πάτρα → Ανκόνα',
  'Πάτρα → Βενετία',
  'Ηγουμενίτσα → Μπάρι',
  'Ηγουμενίτσα → Ανκόνα',
  'Ηγουμενίτσα → Βενετία',
  'Μπάρι → Πάτρα',
  'Ανκόνα → Πάτρα',
  'Βενετία → Πάτρα',
  'Μπάρι → Ηγουμενίτσα',
  'Ανκόνα → Ηγουμενίτσα',
  'Βενετία → Ηγουμενίτσα',
  '__other__',
]

// €/μέτρο ανά δρομολόγιο και ημέρα (0=Δευτέρα ... 6=Κυριακή)
const PRICE_TABLE = {
  'Πάτρα → Μπάρι':          [59.8, 63.8, 59.8, 59.8, 59.8, 59.8, 59.8],
  'Πάτρα → Ανκόνα':         [103.1,103.1,103.1,103.1,107.1,103.1,103.1],
  'Πάτρα → Βενετία':        [102.5,102.5,102.5,102.5,108.5,102.5,102.5],
  'Ηγουμενίτσα → Μπάρι':    [50,   56,   50,   50,   50,   50,   50  ],
  'Ηγουμενίτσα → Ανκόνα':   [76,   77,   76,   76,   77,   77,   76  ],
  'Ηγουμενίτσα → Βενετία':  [100,  100,  100,  100,  106,  100,  100 ],
  'Μπάρι → Πάτρα':          [60.8, 60.8, 60.8, 60.8, 68.8, 68.8, 60.8],
  'Ανκόνα → Πάτρα':         [109.1,109.1,109.1,109.1,114.1,114,  109.1],
  'Βενετία → Πάτρα':        [115.5,115.5,115.5,115.5,115.5,129.5,115.5],
  'Μπάρι → Ηγουμενίτσα':    [53,   53,   53,   53,   57,   57,   53  ],
  'Ανκόνα → Ηγουμενίτσα':   [80,   80,   80,   87,   87,   93,   80  ],
  'Βενετία → Ηγουμενίτσα':  [113,  113,  113,  113,  113,  127,  113 ],
}

function getPricePerM(route, dateStr) {
  if (!route || !dateStr) return null
  const prices = PRICE_TABLE[route]
  if (!prices) return null
  const dow = (new Date(dateStr).getDay() + 6) % 7
  return prices[dow]
}

const EMPTY = {
  route: '', truck: '', meters: 16.5,
  price_per_m: '', total_cost: '',
  company: 'Hellenic Ferry Services', booking_ref: '', notes: ''
}

const COMPANY_COLORS = {
  'Hellenic Ferry Services': 'bg-orange-900/50 border-orange-600 text-orange-200',
  'Blue Star':            'bg-blue-900/60 border-blue-500 text-blue-200',
}

export default function Ferries() {
  const [bookings, setBookings]         = useState([])
  const [summaries, setSummaries]       = useState([])
  const [showSummary, setShowSummary]   = useState(false)
  const [settlements, setSettlements]   = useState([])      // πληρωμές προς εταιρείες ανά μήνα
  const [settleOk, setSettleOk]         = useState(true)    // false αν δεν υπάρχει ο πίνακας ferry_settlements
  const [showDebt, setShowDebt]         = useState(true)
  const [trucks, setTrucks]             = useState([])
  const [loading, setLoading]           = useState(true)
  const [current, setCurrent]           = useState(new Date())
  const [selected, setSelected]         = useState(null)
  const [modal, setModal]               = useState(false)
  const [form, setForm]                 = useState(EMPTY)
  const [truckSearch, setTruckSearch]   = useState('')
  const [truckDropOpen, setTruckDropOpen] = useState(false)
  const [editing, setEditing]   = useState(null)
  const [saving, setSaving]     = useState(false)
  const [importModal, setImportModal] = useState(false)
  const [importAll, setImportAll]     = useState([])
  const [importMonth, setImportMonth] = useState('all')
  const importRows = importMonth === 'all' ? importAll : importAll.filter(r => r.departure.startsWith(importMonth))
  // Το όνομα έρχεται από το Fleet (στήλη «Οδηγός»), όχι από το Excel
  const fleetNameByPlate = new Map(trucks.map(t => [normPlateKey(t.tr), (t.driver || '').trim()]))
  const fleetName = r => fleetNameByPlate.get(normPlateKey(r.truck)) || ''
  const importProblems = (() => {
    const missing = new Set(), noName = new Set(); let noPlate = 0
    for (const r of importRows) {
      if (!r.truck) { noPlate++; continue }
      const k = normPlateKey(r.truck)
      if (!fleetNameByPlate.has(k)) missing.add(r.truck)
      else if (!fleetNameByPlate.get(k)) noName.add(r.truck)
    }
    return { missing: [...missing], noName: [...noName], noPlate }
  })()
  const importMonths = [...new Set(importAll.map(r => r.departure.substring(0, 7)))].sort()
  const [importing, setImporting]     = useState(false)
  const [importDone, setImportDone]   = useState(null) // { inserted, skipped }

  // Φίλτρο πινακίδας στο calendar
  const [calPlate, setCalPlate] = useState('')

  // Tab λίστας + φίλτρα
  const [listTab, setListTab]         = useState(false) // false=calendar, true=list
  const [listCompany, setListCompany] = useState('')
  const [listRoute, setListRoute]     = useState('')

  // Popup επεξεργασίας chip
  const [chipPopup, setChipPopup] = useState(null) // { bookingId, x, y }

  useEffect(() => {
    loadAll()
    supabase.from('trucks').select('tr,driver').order('tr').then(({ data }) => setTrucks(data || []))
  }, [])

  async function loadAll() {
    setLoading(true)
    const { data } = await supabase.from('ferries').select('*').order('departure')
    // Οι μηνιαίες συνόψεις (route «Σύνοψη …») μετράνε στο Στόλο, όχι στο ημερολόγιο
    const { data: st, error: stErr } = await supabase.from('ferry_settlements').select('*')
    if (stErr) setSettleOk(false); else { setSettleOk(true); setSettlements(st || []) }
    const isSum = b => (b.route || '').startsWith('Σύνοψη')
    setBookings((data || []).filter(b => !isSum(b)))
    setSummaries((data || []).filter(isSum))
    setLoading(false)
  }

  // Κρατήσεις για συγκεκριμένη μέρα (με φίλτρο πινακίδας αν υπάρχει)
  function bookingsForDay(date) {
    const ds = format(date, 'yyyy-MM-dd')
    return bookings.filter(b => {
      if (b.departure !== ds) return false
      if (calPlate) {
        const q = calPlate.replace(/[-\s]/g,'').toUpperCase()
        return (b.truck || '').replace(/[-\s]/g,'').toUpperCase().includes(q)
      }
      return true
    })
  }

  // Λίστα με φίλτρα
  const listBookings = bookings.filter(b => {
    if (listCompany && b.company !== listCompany) return false
    if (listRoute   && b.route   !== listRoute)   return false
    return true
  }).sort((a,b) => b.departure.localeCompare(a.departure))

  // Σύνολο κόστους μήνα
  const monthStart = startOfMonth(current)
  const monthEnd   = endOfMonth(current)
  const monthDs    = format(monthStart, 'yyyy-MM-dd')
  const monthDe    = format(monthEnd, 'yyyy-MM-dd')
  const monthBookings = bookings.filter(b => b.departure >= monthDs && b.departure <= monthDe)
  const monthSummaries = summaries.filter(b => b.departure >= monthDs && b.departure <= monthDe)
  const sumTotal   = monthSummaries.reduce((s, b) => s + (parseFloat(b.total_cost) || 0), 0)
  const sumTickets = monthSummaries.reduce((s, b) => s + (parseInt(b.tickets) || 1), 0)
  // ── Οφειλές προς εταιρείες ανά μήνα ──
  const coKey = c => (c === 'Blue Star' ? 'Blue Star' : (c === 'Hellenic Ferry Services' || c === 'Hellenic Sea Ferries') ? 'Hellenic Ferry Services' : null)
  const debtMonths = (() => {
    const map = {}
    ;[...bookings, ...summaries].forEach(b => {
      const k = coKey(b.company); const m = (b.departure || '').substring(0, 7)
      const cost = parseFloat(b.total_cost) || 0
      if (!k || !m || !cost) return
      map[m] = map[m] || { 'Blue Star': 0, 'Hellenic Ferry Services': 0, tickets: 0 }
      map[m][k] += cost
      map[m].tickets += parseInt(b.tickets) || 1
    })
    return Object.entries(map).sort((a, b) => b[0].localeCompare(a[0]))
  })()
  const isPaid = (m, c) => settlements.some(x => x.month === m && x.company === c && x.paid)
  const owed = { 'Blue Star': 0, 'Hellenic Ferry Services': 0 }
  debtMonths.forEach(([m, v]) => COMPANIES.forEach(c => { if (!isPaid(m, c)) owed[c] += v[c] }))
  async function togglePaid(m, c) {
    const existing = settlements.find(x => x.month === m && x.company === c)
    const paid = !(existing && existing.paid)
    const row = { month: m, company: c, paid, paid_at: paid ? new Date().toISOString() : null }
    const { error } = existing
      ? await supabase.from('ferry_settlements').update(row).eq('id', existing.id)
      : await supabase.from('ferry_settlements').insert([row])
    if (error) { alert('Δεν αποθηκεύτηκε: ' + error.message); return }
    const { data } = await supabase.from('ferry_settlements').select('*')
    setSettlements(data || [])
  }
  const fmtEur = n => n.toLocaleString('el-GR', { minimumFractionDigits: 2 }) + ' €'
  const monthName = m => { const [y, mo] = m.split('-'); return new Date(parseInt(y), parseInt(mo) - 1, 1).toLocaleDateString('el-GR', { month: 'long', year: 'numeric' }) }
  const monthTotal = monthBookings.reduce((sum, b) => sum + (parseFloat(b.total_cost) || 0), 0) + sumTotal
  const companyTotals = Object.fromEntries(
    COMPANIES.map(c => [c, monthBookings.filter(b => b.company === c).reduce((s, b) => s + (parseFloat(b.total_cost)||0), 0)])
  )

  // Ημέρες ημερολογίου
  const calStart = startOfWeek(monthStart, { weekStartsOn: 1 })
  const days = []
  let d = calStart
  while (days.length < 42) { days.push(d); d = addDays(d, 1) }

  function openNew(date) {
    setEditing(null)
    const ds = format(date, 'yyyy-MM-dd')
    const ppm = getPricePerM(EMPTY.route, ds)
    setForm({ ...EMPTY, price_per_m: ppm || '', total_cost: ppm ? +(ppm * 16.5).toFixed(2) : '' })
    setSelected(date)
    setModal(true)
  }

  function openEdit(b) {
    setEditing(b.id)
    setForm({
      route:       b.route || '',
      truck:       b.truck || '',
      meters:      b.meters ?? 16.5,
      price_per_m: b.price_per_m ?? '',
      total_cost:  b.total_cost ?? '',
      company:     b.company || 'Hellenic Ferry Services',
      booking_ref: b.booking_ref || '',
      notes:       b.notes || '',
    })
    setSelected(parseISO(b.departure))
    setModal(true)
  }

  function handleChange(e) {
    const { name, value } = e.target
    setForm(f => {
      const next = { ...f, [name]: value }
      if (name === 'route') {
        const ds  = selected ? format(selected, 'yyyy-MM-dd') : ''
        const ppm = getPricePerM(value, ds)
        if (ppm !== null) {
          next.price_per_m = ppm
          next.total_cost  = +(ppm * (parseFloat(f.meters) || 16.5)).toFixed(2)
        }
      }
      if (name === 'price_per_m' || name === 'meters') {
        const ppm = parseFloat(name === 'price_per_m' ? value : f.price_per_m) || 0
        const m   = parseFloat(name === 'meters' ? value : f.meters) || 16.5
        next.total_cost = ppm ? +(ppm * m).toFixed(2) : ''
      }
      return next
    })
  }

  async function handleSave() {
    if (!form.route || !selected) return
    setSaving(true)
    const payload = {
      route:       form.route,
      departure:   format(selected, 'yyyy-MM-dd'),
      truck:       form.truck || null,
      meters:      parseFloat(form.meters) || 16.5,
      price_per_m: parseFloat(form.price_per_m) || null,
      total_cost:  parseFloat(form.total_cost) || null,
      company:     form.company || null,
      booking_ref: form.booking_ref || null,
      notes:       form.notes || null,
    }
    if (editing) {
      await supabase.from('ferries').update(payload).eq('id', editing)
    } else {
      await supabase.from('ferries').insert([payload])
    }
    setSaving(false)
    setModal(false)
    loadAll()
  }

  function handleImportFile(e) {
    const file = e.target.files[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = ev => {
      const data = new Uint8Array(ev.target.result)
      const wb = XLSX.read(data, { type: 'array', cellDates: true })
      // Παλιό αρχείο «karabia.xls» (φύλλα SF ANEK / HELLENIC FERRY SERVICES) ή το απλό format 6 στηλών
      const legacy = isLegacyFerryWorkbook(wb)
      const rows = legacy ? parseLegacyFerries(wb) : parseExcelToFerries(wb)
      setImportAll(rows)
      // Στο παλιό αρχείο ξεκινάμε με τον μήνα που βλέπεις στο ημερολόγιο (αν υπάρχει), αλλιώς όλα
      const cur = format(current, 'yyyy-MM')
      setImportMonth(legacy && rows.some(r => r.departure.startsWith(cur)) ? cur : 'all')
      setImportDone(null)
      setImportModal(true)
    }
    reader.readAsArrayBuffer(file)
    e.target.value = '' // reset so same file can be re-selected
  }

  async function handleImportConfirm() {
    if (!importRows.length) return
    setImporting(true)
    let inserted = 0, skipped = 0

    // Fetch existing records to detect duplicates (departure + truck + route)
    // Οι πινακίδες συγκρίνονται χωρίς κενά και με ελληνικά/λατινικά γράμματα ως ίδια
    const GR = { Α:'A', Β:'B', Ε:'E', Η:'H', Ι:'I', Κ:'K', Μ:'M', Ν:'N', Ο:'O', Ρ:'P', Τ:'T', Χ:'X', Υ:'Y', Ζ:'Z' }
    const nPlate = t => (t || '').replace(/[\s-]/g, '').toUpperCase().replace(/[Α-Ω]/g, c => GR[c] || c)
    const { data: existing } = await supabase.from('ferries').select('departure,truck,route')
    const existingSet = new Set(
      (existing || []).map(r => `${r.departure}|${nPlate(r.truck)}|${r.route}`)
    )

    const fresh = []
    for (const src of importRows) {
      const row = { ...src, notes: fleetName(src) || null }
      if (!row.departure || !row.route) { skipped++; continue }
      const key = `${row.departure}|${nPlate(row.truck)}|${row.route}`
      if (existingSet.has(key)) { skipped++; continue }
      existingSet.add(key)
      fresh.push(row)
    }
    // Εισαγωγή ανά 100· αν αποτύχει ένα κομμάτι, δοκιμή μία-μία
    for (let i = 0; i < fresh.length; i += 100) {
      const chunk = fresh.slice(i, i + 100)
      const { error } = await supabase.from('ferries').insert(chunk)
      if (!error) { inserted += chunk.length; continue }
      for (const row of chunk) {
        const { error: e2 } = await supabase.from('ferries').insert([row])
        if (e2) skipped++; else inserted++
      }
    }
    setImporting(false)
    setImportDone({ inserted, skipped })
    loadAll()
  }

  async function handleDeleteMonth() {
    if (!importRows.length) return
    // Detect month range from import rows
    const dates = importRows.map(r => r.departure).filter(Boolean).sort()
    const monthStart = dates[0].substring(0, 7) + '-01'
    const monthEnd   = dates[dates.length - 1].substring(0, 7) + '-31'
    const label = dates[0].substring(0, 7) // e.g. "2026-10"
    if (!window.confirm(`Διαγραφή ΟΛΩΝ των εγγραφών του ${label} από τη βάση;\nΘα ξαναμπούν με το Import.`)) return
    setImporting(true)
    await supabase.from('ferries').delete().gte('departure', monthStart).lte('departure', monthEnd)
    setImporting(false)
    setImportDone(null)
    loadAll()
  }

  async function handleDelete(id) {
    if (!window.confirm('Διαγραφή κράτησης;')) return
    await supabase.from('ferries').delete().eq('id', id)
    loadAll()
  }

  function exportXlsx() {
    const rows = monthBookings.map(b => ({
      'Ημερομηνία':   b.departure || '',
      'Δρομολόγιο':   b.route || '',
      'Εταιρεία':     b.company || '',
      'Φορτηγό':      b.truck || '',
      'Μέτρα':        b.meters ?? 16.5,
      '€/μέτρο':      b.price_per_m ?? '',
      'Σύνολο (€)':   b.total_cost ?? '',
      'Αρ. Κράτησης': b.booking_ref || '',
      'Σημειώσεις':   b.notes || '',
    }))

    // Σύνολα ανά εταιρεία
    const summaryRows = [
      {},
      { 'Δρομολόγιο': 'ΣΥΝΟΛΑ', 'Εταιρεία': 'Hellenic Ferry Services', 'Σύνολο (€)': companyTotals['Hellenic Ferry Services'] },
      { 'Δρομολόγιο': '',        'Εταιρεία': 'Blue Star',               'Σύνολο (€)': companyTotals['Blue Star'] },
      { 'Δρομολόγιο': '',        'Εταιρεία': 'ΓΕΝΙΚΟ ΣΥΝΟΛΟ',           'Σύνολο (€)': monthTotal },
    ]

    const ws = XLSX.utils.json_to_sheet([...rows, ...summaryRows])
    ws['!cols'] = [
      { wch: 12 }, { wch: 28 }, { wch: 24 }, { wch: 12 },
      { wch: 8 },  { wch: 10 }, { wch: 12 }, { wch: 16 }, { wch: 24 },
    ]
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, format(current, 'MMM yyyy', { locale: el }))
    XLSX.writeFile(wb, `Καράβια_${format(current, 'yyyy-MM', { locale: el })}.xlsx`)
  }

  const DAY_LABELS = ['Δευ', 'Τρι', 'Τετ', 'Πεμ', 'Παρ', 'Σαβ', 'Κυρ']

  return (
    <div className="p-4 md:p-6 flex flex-col h-full gap-4">

      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-white">⛴️ Καράβια</h1>
          <p className="text-slate-400 text-sm mt-0.5">
            {format(current, 'MMMM yyyy', { locale: el })}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => setCurrent(c => addDays(startOfMonth(c), -1))}
            className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-sm transition-colors">‹</button>
          <button onClick={() => setCurrent(new Date())}
            className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-sm transition-colors">Σήμερα</button>
          <button onClick={() => setCurrent(c => addDays(endOfMonth(c), 1))}
            className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-sm transition-colors">›</button>
          <label className="px-3 py-2 bg-purple-700 hover:bg-purple-600 text-white rounded-xl text-sm transition-colors cursor-pointer">
            📂 Import
            <input type="file" accept=".xlsx,.xls" className="hidden" onChange={handleImportFile} />
          </label>
          <button onClick={exportXlsx}
            className="px-3 py-2 bg-green-700 hover:bg-green-600 text-white rounded-xl text-sm transition-colors">
            📥 Excel
          </button>
        </div>
      </div>

      {/* Σύνολα μήνα */}
      <div className="grid grid-cols-4 gap-3">
        <div className="bg-orange-900/30 border border-orange-600/50 rounded-2xl px-4 py-3">
          <p className="text-orange-300 text-xs font-medium uppercase tracking-wide mb-1">Hellenic Ferry Services</p>
          <p className="text-white text-xl font-bold">{companyTotals['Hellenic Ferry Services'].toLocaleString('el-GR', { minimumFractionDigits: 2 })} €</p>
          <p className="text-orange-400 text-xs mt-0.5">{monthBookings.filter(b => b.company === 'Hellenic Ferry Services').length} κρατήσεις</p>
        </div>
        <div className="bg-blue-900/40 border border-blue-500/50 rounded-2xl px-4 py-3">
          <p className="text-blue-300 text-xs font-medium uppercase tracking-wide mb-1">Blue Star</p>
          <p className="text-white text-xl font-bold">{companyTotals['Blue Star'].toLocaleString('el-GR', { minimumFractionDigits: 2 })} €</p>
          <p className="text-blue-400 text-xs mt-0.5">{monthBookings.filter(b => b.company === 'Blue Star').length} κρατήσεις</p>
        </div>
        <div className="bg-slate-800 border border-slate-600 rounded-2xl px-4 py-3">
          <p className="text-slate-400 text-xs font-medium uppercase tracking-wide mb-1">Σύνολο {format(current, 'MMM', { locale: el })}</p>
          <p className="text-green-400 text-xl font-bold">{monthTotal.toLocaleString('el-GR', { minimumFractionDigits: 2 })} €</p>
          <p className="text-slate-500 text-xs mt-0.5">{monthBookings.length} κρατήσεις{sumTickets > 0 ? ` + ${sumTickets} εισιτήρια (σύνοψη)` : ''}</p>
        </div>
        <div className="bg-slate-800 border border-slate-600 rounded-2xl px-4 py-3">
          <p className="text-slate-400 text-xs font-medium uppercase tracking-wide mb-1">Εισιτήρια</p>
          <p className="text-white text-xl font-bold">{monthBookings.length + sumTickets}</p>
          <p className="text-slate-500 text-xs mt-0.5">εισιτήρια μηνός</p>
        </div>
      </div>

      {/* Οφειλές προς εταιρείες + ιστορικό ανά μήνα */}
      {debtMonths.length > 0 && (
        <div className="bg-slate-800 border border-slate-700 rounded-2xl p-4">
          <button onClick={() => setShowDebt(v => !v)} className="w-full flex items-center justify-between text-left gap-3 flex-wrap">
            <p className="text-slate-300 font-semibold text-xs uppercase tracking-wide">💶 Χρωστάμε</p>
            <span className="text-sm font-bold">
              <span className="text-cyan-300">Blue Star {fmtEur(owed['Blue Star'])}</span>
              <span className="text-slate-600 mx-2">·</span>
              <span className="text-blue-300">Hellenic {fmtEur(owed['Hellenic Ferry Services'])}</span>
              <span className="text-slate-500 text-xs ml-2">{showDebt ? '▲' : '▼'}</span>
            </span>
          </button>
          {showDebt && (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-slate-500 text-xs uppercase tracking-wide border-b border-slate-700">
                    <th className="text-left pb-2 pr-3">Μήνας</th>
                    <th className="text-right pb-2 pr-3">Blue Star</th>
                    <th className="text-right pb-2 pr-3">Hellenic</th>
                    <th className="text-right pb-2 pr-3">Σύνολο</th>
                    <th className="text-right pb-2">Εισ.</th>
                  </tr>
                </thead>
                <tbody>
                  {debtMonths.map(([m, v]) => (
                    <tr key={m} className="border-b border-slate-700/50 hover:bg-slate-700/30">
                      <td className="py-1.5 pr-3">
                        <button onClick={() => { const [y, mo] = m.split('-'); setCurrent(new Date(parseInt(y), parseInt(mo) - 1, 1)) }}
                          className="text-white capitalize hover:text-blue-300 text-left" title="Άνοιγμα στο ημερολόγιο">{monthName(m)}</button>
                      </td>
                      {COMPANIES.slice().reverse().map(c => {
                        const paid = isPaid(m, c)
                        return (
                          <td key={c} className="py-1.5 pr-3 text-right">
                            <span className={paid ? 'text-slate-500 line-through' : 'text-white font-medium'}>{fmtEur(v[c])}</span>
                            {settleOk && v[c] > 0 && (
                              <button onClick={() => togglePaid(m, c)}
                                className={`ml-2 text-xs px-1.5 py-0.5 rounded-md border ${paid ? 'bg-green-900/40 border-green-700 text-green-300' : 'bg-slate-700 border-slate-600 text-slate-400 hover:text-white'}`}>
                                {paid ? '✓ πληρώθηκε' : 'πληρώθηκε;'}
                              </button>
                            )}
                          </td>
                        )
                      })}
                      <td className="py-1.5 pr-3 text-right text-green-400 font-semibold">{fmtEur(v['Blue Star'] + v['Hellenic Ferry Services'])}</td>
                      <td className="py-1.5 text-right text-slate-400">{v.tickets}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!settleOk && <p className="text-amber-400 text-xs mt-2">Για να σημειώνεις «πληρώθηκε», τρέξε το SQL του πίνακα ferry_settlements στο Supabase.</p>}
            </div>
          )}
        </div>
      )}

      {/* Σύνοψη εισιτηρίων ανά φορτηγό (μηνιαία σύνολα χωρίς ημερομηνίες) */}
      {monthSummaries.length > 0 && (
        <div className="bg-slate-800 border border-slate-700 rounded-2xl p-4">
          <button onClick={() => setShowSummary(v => !v)} className="w-full flex items-center justify-between text-left">
            <p className="text-slate-300 font-semibold text-xs uppercase tracking-wide">
              🚢 Σύνοψη εισιτηρίων · {monthSummaries.length} φορτηγά · {sumTickets} εισιτήρια
            </p>
            <span className="text-slate-100 font-bold text-sm">
              {sumTotal.toLocaleString('el-GR', { minimumFractionDigits: 2 })} € <span className="text-slate-500 text-xs ml-1">{showSummary ? '▲' : '▼'}</span>
            </span>
          </button>
          {showSummary && (
            <div className="mt-3 space-y-1.5 max-h-80 overflow-y-auto">
              {[...monthSummaries].sort((a, b) => (a.notes || '').localeCompare(b.notes || '', 'el')).map(b => (
                <div key={b.id} className="flex items-center justify-between bg-slate-700/40 rounded-xl px-3 py-2 text-sm">
                  <div className="min-w-0">
                    <span className="text-white font-medium">{b.truck}</span>
                    <span className="text-slate-400 ml-2">{b.notes}</span>
                  </div>
                  <div className="shrink-0 ml-3 text-right">
                    <span className="text-slate-400 text-xs mr-3">{parseInt(b.tickets) || 1} εισ.</span>
                    <span className="text-green-400 font-semibold">{(parseFloat(b.total_cost) || 0).toLocaleString('el-GR', { minimumFractionDigits: 2 })} €</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab switch + calPlate filter */}
      <div className="flex items-center gap-3">
        <div className="flex bg-slate-800 border border-slate-700 rounded-xl p-0.5">
          <button onClick={() => setListTab(false)}
            className={`px-3 py-1.5 rounded-lg text-sm transition-colors ${!listTab ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'}`}>
            📅 Ημερολόγιο
          </button>
          <button onClick={() => setListTab(true)}
            className={`px-3 py-1.5 rounded-lg text-sm transition-colors ${listTab ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'}`}>
            📋 Λίστα
          </button>
        </div>

        {!listTab && (
          <input
            value={calPlate}
            onChange={e => setCalPlate(e.target.value)}
            placeholder="🔍 Πινακίδα..."
            className="bg-slate-800 border border-slate-700 rounded-xl px-3 py-1.5 text-white text-sm w-40 focus:outline-none focus:border-blue-500 placeholder-slate-500"
          />
        )}

        {listTab && (
          <>
            <select value={listCompany} onChange={e => setListCompany(e.target.value)}
              className="bg-slate-800 border border-slate-700 rounded-xl px-3 py-1.5 text-white text-sm focus:outline-none focus:border-blue-500">
              <option value="">Όλες εταιρείες</option>
              {COMPANIES.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
            <select value={listRoute} onChange={e => setListRoute(e.target.value)}
              className="bg-slate-800 border border-slate-700 rounded-xl px-3 py-1.5 text-white text-sm focus:outline-none focus:border-blue-500">
              <option value="">Όλα δρομολόγια</option>
              {[...new Set(bookings.map(b => b.route).filter(Boolean))].sort().map(r => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          </>
        )}
      </div>

      {/* Ημερολόγιο + Sidebar */}
      <div className="flex gap-4 flex-1 min-h-0">

      {/* Λίστα view */}
      {listTab ? (
        <div className="flex-1 overflow-y-auto space-y-1.5 min-w-0">
          {listBookings.length === 0 ? (
            <p className="text-slate-500 text-center py-12">Δεν βρέθηκαν κρατήσεις</p>
          ) : listBookings.map(b => (
            <div key={b.id} className={`border rounded-2xl px-4 py-3 flex items-center gap-3 ${COMPANY_COLORS[b.company] || 'bg-slate-800 border-slate-700'}`}>
              <div className="shrink-0 text-center w-12">
                <p className="text-white font-bold text-sm">{b.departure ? format(parseISO(b.departure), 'd') : '—'}</p>
                <p className="text-xs opacity-60">{b.departure ? format(parseISO(b.departure), 'MMM', { locale: el }) : ''}</p>
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-white font-semibold text-sm">{b.route}</p>
                <p className="text-xs opacity-70 font-mono">{b.truck || '—'}</p>
              </div>
              <div className="shrink-0">
                <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${b.company === 'Blue Star' ? 'bg-blue-700/60 text-blue-200' : 'bg-orange-700/60 text-orange-200'}`}>
                  {b.company === 'Blue Star' ? 'BS' : 'HFS'}
                </span>
              </div>
              <div className="text-right shrink-0">
                <p className="text-green-300 font-bold text-sm">{b.total_cost ? `${b.total_cost.toLocaleString('el-GR')}€` : '—'}</p>
                <p className="text-xs opacity-60">{b.meters ?? 16.5}m</p>
              </div>
              <div className="flex gap-1 shrink-0">
                <button onClick={() => openEdit(b)} className="px-2 py-1 bg-black/20 hover:bg-black/40 rounded-lg text-xs">✏️</button>
                <button onClick={() => handleDelete(b.id)} className="px-2 py-1 bg-black/20 hover:bg-red-900/60 rounded-lg text-xs">🗑️</button>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {/* Ημερολόγιο */}
      {!listTab && (loading ? (
        <div className="text-slate-400 py-8 text-center flex-1">Φόρτωση...</div>
      ) : (
        <div className="bg-slate-800/50 border border-slate-700 rounded-2xl overflow-hidden flex-1 min-w-0">
          {/* Επικεφαλίδες ημερών */}
          <div className="grid grid-cols-7 border-b border-slate-700">
            {DAY_LABELS.map(l => (
              <div key={l} className="py-2 text-center text-xs font-medium text-slate-500 uppercase tracking-wide">{l}</div>
            ))}
          </div>

          {/* Ημέρες */}
          <div className="grid grid-cols-7">
            {days.map((day, i) => {
              const dayBookings = bookingsForDay(day)
              const inMonth     = isSameMonth(day, current)
              const isSelected  = selected && isSameDay(day, selected)
              const today       = isToday(day)

              return (
                <div
                  key={i}
                  onClick={() => setSelected(day)}
                  className={`min-h-20 border-b border-r border-slate-700/50 p-1.5 cursor-pointer transition-colors relative
                    ${!inMonth ? 'opacity-30' : ''}
                    ${isSelected ? 'bg-blue-900/30' : 'hover:bg-slate-700/30'}
                  `}
                >
                  <div className={`text-xs font-medium w-6 h-6 flex items-center justify-center rounded-full mb-1
                    ${today ? 'bg-blue-600 text-white' : 'text-slate-400'}
                  `}>{format(day, 'd')}</div>

                  {dayBookings.slice(0, 3).map(b => (
                    <div key={b.id}
                      onClick={e => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); setChipPopup({ bookingId: b.id, x: r.left, y: r.bottom + 4 }) }}
                      className={`text-xs px-1 py-0.5 rounded border mb-0.5 flex items-center gap-1 overflow-hidden cursor-pointer hover:brightness-125 ${COMPANY_COLORS[b.company] || 'bg-slate-700 border-slate-600 text-slate-300'}`}>
                      <span className="font-bold shrink-0 font-mono tracking-tight">{b.truck || '–'}</span>
                      <span className="opacity-70 truncate">{shortRoute(b.route)}</span>
                    </div>
                  ))}
                  {dayBookings.length > 3 && (
                    <div className="text-xs text-slate-500 pl-1">+{dayBookings.length - 3}</div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      ))}

      {/* Sidebar: λεπτομέρειες επιλεγμένης μέρας */}
      {selected && (
        <div className="w-72 shrink-0 bg-slate-800/50 border border-slate-700 rounded-2xl flex flex-col overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-slate-700">
            <div>
              <p className="text-white font-semibold text-sm">{format(selected, 'EEEE d MMMM', { locale: el })}</p>
              <p className="text-slate-500 text-xs">{bookingsForDay(selected).length} κρατήσεις</p>
            </div>
            <div className="flex gap-2">
              <button onClick={() => openNew(selected)}
                className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-medium transition-colors">
                + Κράτηση
              </button>
              <button onClick={() => setSelected(null)} className="text-slate-400 hover:text-white text-xl leading-none">×</button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            {bookingsForDay(selected).length === 0 ? (
              <p className="text-slate-500 text-sm text-center py-8">Δεν υπάρχουν κρατήσεις</p>
            ) : (
              bookingsForDay(selected).map(b => (
                <div key={b.id} className={`border rounded-2xl px-3 py-3 space-y-2 ${COMPANY_COLORS[b.company] || 'bg-slate-800 border-slate-700'}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-white font-semibold text-sm truncate">{b.route}</p>
                      <p className="text-xs opacity-70 mt-0.5 truncate">{b.company}</p>
                    </div>
                    <div className="flex gap-1 shrink-0">
                      <button onClick={() => openEdit(b)}
                        className="px-2 py-1 bg-black/20 hover:bg-black/40 rounded-lg text-xs transition-colors">✏️</button>
                      <button onClick={() => handleDelete(b.id)}
                        className="px-2 py-1 bg-black/20 hover:bg-red-900/60 rounded-lg text-xs transition-colors">🗑️</button>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    {b.truck && <div><span className="opacity-60">Φορτηγό</span><p className="font-medium">{b.truck}</p></div>}
                    <div><span className="opacity-60">Μέτρα</span><p className="font-medium">{b.meters ?? 16.5}m</p></div>
                    <div><span className="opacity-60">Κόστος</span><p className="font-bold text-green-300">{b.total_cost ? `${b.total_cost.toLocaleString('el-GR')}€` : '—'}</p></div>
                  </div>
                  {b.booking_ref && <p className="text-xs opacity-60">#{b.booking_ref}</p>}
                  {b.notes && <p className="text-xs opacity-60">💬 {b.notes}</p>}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      </div>{/* end flex row */}

      {/* Backdrop to close chip popup on outside click */}
      {chipPopup && <div className="fixed inset-0 z-50" onClick={() => setChipPopup(null)} />}

      {/* Chip popup — quick edit overlay */}
      {chipPopup && (() => {
        const b = bookings.find(x => x.id === chipPopup.bookingId)
        if (!b) return null
        return (
          <div
            style={{ position: 'fixed', top: chipPopup.y, left: chipPopup.x, zIndex: 60 }}
            className="bg-slate-800 border border-slate-600 rounded-2xl shadow-2xl p-4 w-72"
            onClick={e => e.stopPropagation()}
          >
            {/* Close */}
            <div className="flex items-center justify-between mb-3">
              <p className="text-white font-semibold text-sm">{b.route}</p>
              <button onClick={() => setChipPopup(null)} className="text-slate-400 hover:text-white text-xl leading-none">×</button>
            </div>
            <div className="space-y-2 text-xs">
              <div className="flex gap-2 items-center">
                <span className="text-slate-400 w-20 shrink-0">Εταιρεία</span>
                <span className="text-white font-medium">{b.company}</span>
              </div>
              <div className="flex gap-2 items-center">
                <span className="text-slate-400 w-20 shrink-0">Φορτηγό</span>
                <span className="text-white font-mono">{b.truck || '—'}</span>
              </div>
              <div className="flex gap-2 items-center">
                <span className="text-slate-400 w-20 shrink-0">Αναχώρηση</span>
                <span className="text-white">{b.departure ? format(parseISO(b.departure), 'd MMM yyyy', { locale: el }) : '—'}</span>
              </div>
              <div className="flex gap-2 items-center">
                <span className="text-slate-400 w-20 shrink-0">Κόστος</span>
                <span className="text-green-300 font-bold">{b.total_cost ? `${b.total_cost.toLocaleString('el-GR')}€` : '—'}</span>
              </div>
              {b.booking_ref && (
                <div className="flex gap-2 items-center">
                  <span className="text-slate-400 w-20 shrink-0">Ref</span>
                  <span className="text-white">#{b.booking_ref}</span>
                </div>
              )}
            </div>
            <div className="flex gap-2 mt-4">
              <button onClick={() => { openEdit(b); setChipPopup(null) }}
                className="flex-1 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-medium transition-colors">
                ✏️ Επεξεργασία
              </button>
              <button onClick={() => { handleDelete(b.id); setChipPopup(null) }}
                className="px-3 py-2 bg-slate-700 hover:bg-red-900/60 text-slate-300 rounded-xl text-xs transition-colors">
                🗑️
              </button>
            </div>
          </div>
        )
      })()}

      {/* Modal κράτησης */}
      {modal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-4">
          <div className="bg-slate-800 rounded-t-3xl sm:rounded-3xl border border-slate-700 w-full sm:max-w-md p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-white">{editing ? '✏️ Επεξεργασία' : '+ Νέα Κράτηση'}</h2>
                {selected && <p className="text-slate-400 text-sm">{format(selected, 'EEEE d MMMM yyyy', { locale: el })}</p>}
              </div>
              <button onClick={() => setModal(false)} className="text-slate-400 hover:text-white text-2xl">×</button>
            </div>

            <div className="space-y-3">
              {/* Εταιρεία */}
              <div>
                <label className="block text-xs text-slate-400 mb-1">Εταιρεία</label>
                <div className="flex gap-2">
                  {COMPANIES.map(c => (
                    <button key={c} type="button"
                      onClick={() => setForm(f => ({ ...f, company: c }))}
                      className={`flex-1 py-2 rounded-xl text-xs font-medium border transition-colors ${
                        form.company === c
                          ? COMPANY_COLORS[c]
                          : 'bg-slate-700 border-slate-600 text-slate-400'
                      }`}>
                      {c}
                    </button>
                  ))}
                </div>
              </div>

              {/* Δρομολόγιο */}
              <div>
                <label className="block text-xs text-slate-400 mb-1">Δρομολόγιο *</label>
                <select
                  value={ROUTES.includes(form.route) ? form.route : (form.route ? '__other__' : '')}
                  onChange={e => {
                    if (e.target.value === '__other__') setForm(f => ({ ...f, route: '' }))
                    else handleChange({ target: { name: 'route', value: e.target.value } })
                  }}
                  className="w-full bg-slate-700 border border-slate-600 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500">
                  <option value="">— Επιλογή —</option>
                  {ROUTES.filter(r => r !== '__other__').map(r => <option key={r} value={r}>{r}</option>)}
                  <option value="__other__">✏️ Άλλο δρομολόγιο...</option>
                </select>
                {!ROUTES.filter(r => r !== '__other__').includes(form.route) && (
                  <input
                    name="route" value={form.route} onChange={handleChange}
                    placeholder="π.χ. Πειραιάς → Χανιά"
                    className="w-full mt-2 bg-slate-700 border border-blue-500 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-400"
                  />
                )}
              </div>

              {/* Φορτηγό — searchable */}
              <div className="relative">
                <label className="block text-xs text-slate-400 mb-1">Φορτηγό</label>
                <input
                  type="text"
                  value={truckSearch || form.truck}
                  onFocus={() => { setTruckSearch(''); setTruckDropOpen(true) }}
                  onChange={e => { setTruckSearch(e.target.value); setTruckDropOpen(true) }}
                  onBlur={() => setTimeout(() => setTruckDropOpen(false), 150)}
                  placeholder="Αναζήτηση πινακίδας..."
                  className="w-full bg-slate-700 border border-slate-600 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500"
                />
                {truckDropOpen && (
                  <div className="absolute z-10 mt-1 w-full bg-slate-800 border border-slate-600 rounded-xl shadow-xl max-h-48 overflow-y-auto">
                    <div
                      className="px-3 py-2 text-sm text-slate-400 hover:bg-slate-700 cursor-pointer"
                      onMouseDown={() => { setForm(f => ({ ...f, truck: '' })); setTruckSearch(''); setTruckDropOpen(false) }}>
                      — Χωρίς φορτηγό —
                    </div>
                    {trucks
                      .filter(t => !truckSearch || t.tr.toLowerCase().includes(truckSearch.toLowerCase()) || (t.driver || '').toLowerCase().includes(truckSearch.toLowerCase()))
                      .map(t => (
                        <div key={t.tr}
                          className="px-3 py-2 text-sm text-white hover:bg-slate-700 cursor-pointer flex justify-between"
                          onMouseDown={() => { setForm(f => ({ ...f, truck: t.tr })); setTruckSearch(''); setTruckDropOpen(false) }}>
                          <span className="font-medium">{t.tr}</span>
                          {t.driver && <span className="text-slate-400 text-xs">{t.driver}</span>}
                        </div>
                      ))
                    }
                    {trucks.filter(t => !truckSearch || t.tr.toLowerCase().includes(truckSearch.toLowerCase())).length === 0 && (
                      <div className="px-3 py-2 text-sm text-slate-500 italic">Δεν βρέθηκε</div>
                    )}
                  </div>
                )}
              </div>

              {/* Μέτρα / €/μ / Σύνολο */}
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Μέτρα</label>
                  <input type="number" name="meters" value={form.meters} onChange={handleChange} step="0.01"
                    className="w-full bg-slate-700 border border-slate-600 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500" />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    €/μ {form.route && <span className="text-blue-400">(auto)</span>}
                  </label>
                  <input type="number" name="price_per_m" value={form.price_per_m} onChange={handleChange} step="0.1"
                    className="w-full bg-slate-700 border border-slate-600 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500" />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Σύνολο €</label>
                  <input type="number" name="total_cost" value={form.total_cost} onChange={handleChange}
                    className="w-full bg-slate-700 border border-slate-600 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500" />
                </div>
              </div>

              {/* Αρ. Κράτησης / Σημειώσεις */}
              <div>
                <label className="block text-xs text-slate-400 mb-1">Αρ. Κράτησης</label>
                <input name="booking_ref" value={form.booking_ref} onChange={handleChange}
                  className="w-full bg-slate-700 border border-slate-600 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500" />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Σημειώσεις</label>
                <textarea name="notes" value={form.notes} onChange={handleChange} rows={2}
                  className="w-full bg-slate-700 border border-slate-600 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500 resize-none" />
              </div>
            </div>

            <div className="flex gap-3 pt-2">
              <button onClick={() => setModal(false)}
                className="flex-1 bg-slate-700 hover:bg-slate-600 text-white py-2 rounded-xl text-sm transition-colors">
                Ακύρωση
              </button>
              <button onClick={handleSave} disabled={saving || !form.route}
                className="flex-1 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white py-2 rounded-xl text-sm font-medium transition-colors">
                {saving ? 'Αποθήκευση...' : '💾 Αποθήκευση'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Import Modal */}
      {importModal && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-slate-800 rounded-3xl border border-slate-700 w-full max-w-4xl flex flex-col max-h-[90vh]">
            {/* Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-700 shrink-0">
              <div>
                <h2 className="text-lg font-bold text-white">📂 Import από Excel</h2>
                <p className="text-slate-400 text-sm">{importRows.length} εγγραφές βρέθηκαν</p>
              </div>
              {importMonths.length > 1 && (
                <select value={importMonth} onChange={e => setImportMonth(e.target.value)}
                  className="ml-auto mr-4 bg-slate-700 border border-slate-600 rounded-xl px-3 py-1.5 text-white text-sm">
                  <option value="all">Όλοι οι μήνες ({importAll.length})</option>
                  {importMonths.map(m => (
                    <option key={m} value={m}>{m} ({importAll.filter(r => r.departure.startsWith(m)).length})</option>
                  ))}
                </select>
              )}
              <button onClick={() => setImportModal(false)} className="text-slate-400 hover:text-white text-2xl">×</button>
            </div>

            {/* Ειδοποίηση: λείπει το όνομα στο Fleet */}
            {(importProblems.missing.length > 0 || importProblems.noName.length > 0 || importProblems.noPlate > 0) && (
              <div className="mx-4 mt-3 bg-amber-900/30 border border-amber-600/50 rounded-xl px-4 py-3 text-sm text-amber-200 space-y-1 shrink-0">
                <p className="font-semibold">⚠ Λείπει το όνομα από το Fleet</p>
                {importProblems.missing.length > 0 && <p>Δεν υπάρχουν στο Fleet: <span className="font-mono">{importProblems.missing.join(', ')}</span></p>}
                {importProblems.noName.length > 0 && <p>Υπάρχουν στο Fleet αλλά χωρίς όνομα (Οδηγός): <span className="font-mono">{importProblems.noName.join(', ')}</span></p>}
                {importProblems.noPlate > 0 && <p>{importProblems.noPlate} γραμμές χωρίς πινακίδα.</p>}
                <p className="text-amber-300/80 text-xs">Οι γραμμές θα περάσουν χωρίς όνομα. Καλύτερα συμπλήρωσε πρώτα το Fleet και μετά κάνε το import.</p>
              </div>
            )}

            {/* Preview table */}
            <div className="flex-1 overflow-auto p-4">
              {importRows.length === 0 ? (
                <p className="text-slate-400 text-center py-8">Δεν βρέθηκαν έγκυρες εγγραφές</p>
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-slate-400 text-xs uppercase tracking-wide border-b border-slate-700">
                      <th className="text-left pb-2 pr-3">Ημ/νία</th>
                      <th className="text-left pb-2 pr-3">Δρομολόγιο</th>
                      <th className="text-left pb-2 pr-3">Πινακίδα</th>
                      <th className="text-left pb-2 pr-3">Εταιρεία</th>
                      <th className="text-left pb-2 pr-3">Όνομα (από Fleet)</th>
                      <th className="text-right pb-2">Κόστος</th>
                    </tr>
                  </thead>
                  <tbody>
                    {importRows.map((r, i) => (
                      <tr key={i} className="border-b border-slate-700/50 hover:bg-slate-700/30">
                        <td className="py-1.5 pr-3 text-white font-mono text-xs">{r.departure}</td>
                        <td className="py-1.5 pr-3 text-white">{r.route}</td>
                        <td className="py-1.5 pr-3 text-cyan-300 font-mono text-xs">{r.truck || '—'}</td>
                        <td className="py-1.5 pr-3">
                          <span className={`text-xs px-2 py-0.5 rounded-full border ${
                            r.company === 'Blue Star' ? 'bg-cyan-900/50 border-cyan-700 text-cyan-300' :
'bg-blue-900/50 border-blue-700 text-blue-300'
                          }`}>{r.company}</span>
                        </td>
                        <td className="py-1.5 pr-3 text-xs">
                          {fleetName(r)
                            ? <span className="text-slate-300">{fleetName(r)}</span>
                            : <span className="text-amber-400">{!r.truck ? '⚠ χωρίς πινακίδα' : fleetNameByPlate.has(normPlateKey(r.truck)) ? '⚠ λείπει όνομα στο Fleet' : '⚠ δεν υπάρχει στο Fleet'}</span>}
                        </td>
                        <td className="py-1.5 text-right text-green-300 font-medium">
                          {r.total_cost ? `${r.total_cost.toLocaleString('el-GR')}€` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {/* Result message */}
            {importDone && (
              <div className="px-6 py-3 border-t border-slate-700 bg-slate-900/50 shrink-0">
                <p className="text-green-400 font-medium">
                  ✅ {importDone.inserted} εγγραφές εισήχθησαν
                  {importDone.skipped > 0 && <span className="text-yellow-400 ml-2">⚠️ {importDone.skipped} παραλείφθηκαν</span>}
                </p>
              </div>
            )}

            {/* Footer */}
            <div className="flex gap-3 px-6 py-4 border-t border-slate-700 shrink-0">
              <button onClick={() => setImportModal(false)}
                className="flex-1 bg-slate-700 hover:bg-slate-600 text-white py-2 rounded-xl text-sm transition-colors">
                {importDone ? 'Κλείσιμο' : 'Ακύρωση'}
              </button>
              {!importDone && (
                <>
                  <button onClick={handleDeleteMonth} disabled={importing || importRows.length === 0}
                    className="bg-red-900/60 hover:bg-red-800 disabled:opacity-50 text-red-300 px-4 py-2 rounded-xl text-sm transition-colors"
                    title="Διαγραφή όλων των εγγραφών του μήνα πριν την εισαγωγή">
                    🗑️ Εκκαθάριση μηνός
                  </button>
                  <button onClick={handleImportConfirm} disabled={importing || importRows.length === 0}
                    className="flex-1 bg-purple-600 hover:bg-purple-700 disabled:opacity-50 text-white py-2 rounded-xl text-sm font-medium transition-colors">
                    {importing ? 'Εισαγωγή...' : `💾 Εισαγωγή ${importRows.length} εγγραφών`}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

    </div>
  )
}
