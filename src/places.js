const GOOGLE_API_KEY = process.env.GOOGLE_PLACES_KEY || 'AIzaSyC145IdWrjYx-Rpjn4mL8AgFhk96NReKRM'

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS')
  if (req.method === 'OPTIONS') return res.status(200).end()

  const { type, input, place_id, sessiontoken } = req.query

  let url
  if (type === 'autocomplete') {
    url = `https://maps.googleapis.com/maps/api/place/autocomplete/json?input=${encodeURIComponent(input || '')}&types=address&sessiontoken=${sessiontoken || ''}&key=${GOOGLE_API_KEY}`
  } else if (type === 'details') {
    url = `https://maps.googleapis.com/maps/api/place/details/json?place_id=${place_id}&fields=address_components,url&sessiontoken=${sessiontoken || ''}&key=${GOOGLE_API_KEY}`
  } else {
    return res.status(400).json({ error: 'Invalid type' })
  }

  try {
    const response = await fetch(url)
    const data = await response.json()
    res.status(200).json(data)
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
}
