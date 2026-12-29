// Import από το παλιό Excel "karabia.xls":
//   φύλλο "SF ANEK"                 → Blue Star
//   φύλλο "HELLENIC FERRY SERVICES" → Hellenic Ferry Services
// Γραμμή: Ημερομηνία | Δρομολόγιο (κωδικοί λιμανιών) | Πινακίδα (+ όνομα) | Όνομα | Κόστος ...
import * as XLSX from 'xlsx'

const SHEET_COMPANY = {
  'SF ANEK': 'Blue Star',
  'HELLENIC FERRY SERVICES': 'Hellenic Ferry Services',
}

// Φύλλο του νέου format (Ημερομηνία | Δρομολόγιο | Πινακίδα | Εταιρεία | Πελάτης | Κόστος) έχει επικεφαλίδα «Ημερομηνία» στο A1.
// Φύλλο του παλιού karabia.xls με το ίδιο όνομα εταιρείας ΔΕΝ έχει.
const isNewFormatSheet = (wb, name) => String(wb.Sheets[name]?.A1?.v || '').trim() === 'Ημερομηνία'
const isLegacySheet = (wb, name) => !!SHEET_COMPANY[name.trim().toUpperCase()] && !isNewFormatSheet(wb, name)

export function isLegacyFerryWorkbook(wb) {
  return wb.SheetNames.some(n => isLegacySheet(wb, n))
}

// Ελληνικά → λατινικά (1:1 για τα γράμματα πινακίδας, ώστε να κρατιούνται οι θέσεις των χαρακτήρων)
const GR2LAT = {
  Α:'A', Β:'B', Ε:'E', Η:'H', Ι:'I', Κ:'K', Μ:'M', Ν:'N', Ο:'O', Ρ:'P', Τ:'T', Χ:'X', Υ:'Y', Ζ:'Z',
}
const toLatPlate = s => s.toUpperCase().replace(/[Α-Ω]/g, c => GR2LAT[c] || c)

// Μεταγραφή για λιμάνια (Π→P, Ρ→R, Γ→G κ.λπ.)
const GR2LAT_PORT = {
  Α:'A', Β:'B', Γ:'G', Δ:'D', Ε:'E', Ζ:'Z', Η:'H', Θ:'TH', Ι:'I', Κ:'K', Λ:'L', Μ:'M', Ν:'N', Ξ:'X',
  Ο:'O', Π:'P', Ρ:'R', Σ:'S', Σ:'S', Τ:'T', Υ:'Y', Φ:'F', Χ:'X', Ψ:'PS', Ω:'O',
}
const lettersForPorts = s =>
  s.toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[Α-Ω]/g, c => GR2LAT_PORT[c] || c).replace(/[^A-Z]/g, '')

const PORT_PATTERNS = [
  [/^(HGOUMENITSA|HGOYMENITSA|IGOUMENITSA|HGOUM|HGOYM|HG|IG)/, 'Ηγουμενίτσα'],
  [/^(ANKONA|ANCONA|AN)/,                                        'Ανκόνα'],
  [/^(BRINDISI|BRIND|BR)/,                                       'Μπρίντιζι'],
  [/^(MPARI|BARI|BA)/,                                           'Μπάρι'],
  [/^(PATRAS|PATRA|PA)/,                                         'Πάτρα'],
  [/^(VENETIA|BENETIA|VENICE|VENEZIA|VEN)/,                      'Βενετία'],
  [/^(HRAKLEIO|HRAKL|IRAKL)/,                                    'Ηράκλειο'],
  [/^(PEIRAIA|PIRAEUS|PEIR)/,                                    'Πειραιάς'],
]

export function parseRoute(raw) {
  let s = lettersForPorts(String(raw || ''))
  const ports = []
  while (s && ports.length < 2) {
    let hit = false
    for (const [re, name] of PORT_PATTERNS) {
      const m = s.match(re)
      if (m) { ports.push(name); s = s.slice(m[0].length); hit = true; break }
    }
    if (!hit) s = s.slice(1)   // αγνόησε άγνωστο γράμμα (π.χ. όνομα εταιρείας μετά)
  }
  return ports.length === 2 ? `${ports[0]} → ${ports[1]}` : null
}

const PLATE_RES = [
  /(^|[^A-Z0-9])([A-Z]{2,3}\s?\d{3,4})(?=$|[^0-9])/,        // IAE 1431, IAE1431, NXT 297
  /(^|[^A-Z0-9])(E\s?\d{4}\s?[A-Z]{2})(?=$|[^A-Z0-9])/,      // E5883HP, E 5883 HP, E6050 ΒΤ
  /(^|[^A-Z0-9])([A-Z]{3}\d{4})(?=\d(?:$|[^0-9]))/,          // IAE14310 (λάθος 5ο ψηφίο)
]

// Επιστρέφει { truck, owner } από ελεύθερο κείμενο πινακίδας + ονόματος
export function splitPlateOwner(text) {
  const orig = String(text || '').replace(/\s+/g, ' ').trim()
  const lat = toLatPlate(orig)
  for (let k = 0; k < PLATE_RES.length; k++) {
    const m = lat.match(PLATE_RES[k])
    if (m) {
      const start = m.index + m[1].length
      const end = start + m[2].length + (k === 2 ? 1 : 0)   // k=2: περίσσιο ψηφίο μετά την πινακίδα
      const owner = (orig.slice(0, start) + ' ' + orig.slice(end)).replace(/\s+/g, ' ').replace(/\b(TREILER|TRAILER|TRAKTOR|TRAKTORAS)\b/gi, '').trim()
      return { truck: m[2].replace(/\s/g, ''), owner }
    }
  }
  return { truck: '', owner: orig }
}

const cellDate = v => {
  if (v instanceof Date && !isNaN(v)) {
    // Το xlsx με cellDates δίνει ώρα UTC· στρογγυλοποίηση σε ημέρα
    const d = new Date(v.getTime() + 12 * 3600 * 1000)
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
  }
  return null
}

export function parseLegacyFerries(wb, { fromDate = '2026-01-01' } = {}) {
  const out = []
  for (const name of wb.SheetNames) {
    if (!isLegacySheet(wb, name)) continue
    const company = SHEET_COMPANY[name.trim().toUpperCase()]
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: null, raw: true })
    for (const r of rows) {
      const departure = cellDate(r[0])
      if (!departure || departure < fromDate) continue
      const route = parseRoute(r[1])
      if (!route) continue
      // κείμενο πινακίδας/ονόματος: τα κελιά μετά το δρομολόγιο ως το πρώτο αριθμητικό (κόστος)
      let cost = null
      const textParts = []
      for (let i = 2; i < Math.min(r.length, 12); i++) {
        const c = r[i]
        if (c === null || c === '') continue
        if (typeof c === 'number') { if (cost === null && c > 50) cost = Math.round(c * 100) / 100; if (cost !== null) break; continue }
        const t = String(c).trim()
        if (/^[,.\s]*$/.test(t) || /^(OK|ΟΚ|FPA)$/i.test(t)) continue
        if (cost === null) textParts.push(t)
        else break
      }
      const { truck, owner: rawOwner } = splitPlateOwner(textParts.join(' '))
      // «TSAKOUMIS 1135.24»: το ποσό γράφτηκε μέσα στο κελί του ονόματος
      let owner = rawOwner
      const tail = owner.match(/\s+(\d{3,4}(?:[.,]\d{1,2})?)$/)
      if (tail) {
        if (cost === null) cost = parseFloat(tail[1].replace(',', '.'))
        owner = owner.slice(0, tail.index).trim()
      }
      out.push({
        departure, route,
        truck: truck ? toLatPlate(truck) : null,
        meters: 16.5, price_per_m: null,
        total_cost: cost,
        company, booking_ref: null,
        notes: owner || null,
      })
    }
  }
  return out.sort((a, b) => a.departure.localeCompare(b.departure))
}
