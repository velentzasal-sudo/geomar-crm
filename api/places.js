
const GOOGLE_API_KEY = process.env.GOOGLE_PLACES_KEY || 'AIzaSyC145IdWrjYx-Rpjn4mL8AgFhk96NReKRM'

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS')
  if (req.method === 'OPTIONS') return res.status(200).end()

  const { type, input, place_id, sessiontoken } = req.query

  try {
    if (type === 'autocomplete') {
      const response = await fetch('https://places.googleapis.com/v1/places:autocomplete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': GOOGLE_API_KEY,
        },
        body: JSON.stringify({
          input,
          sessionToken: sessiontoken || undefined,
        })
      })
      const data = await response.json()
      // Μετατρέπουμε στο παλιό format για συμβατότητα με το Firms.jsx
      const predictions = (data.suggestions || []).map(s => ({
        place_id: s.placePrediction?.placeId,
        description: s.placePrediction?.text?.text || '',
        structured_formatting: {
          main_text: s.placePrediction?.structuredFormat?.mainText?.text || '',
          secondary_text: s.placePrediction?.structuredFormat?.secondaryText?.text || '',
        }
      }))
      return res.status(200).json({ predictions })

    } else if (type === 'details') {
      const response = await fetch(`https://places.googleapis.com/v1/places/${place_id}`, {
        headers: {
          'X-Goog-Api-Key': GOOGLE_API_KEY,
          'X-Goog-FieldMask': 'displayName,addressComponents,googleMapsUri',
        }
      })
      const place = await response.json()
      // Μετατρέπουμε στο παλιό format
      const address_components = (place.addressComponents || []).map(c => ({
        long_name: c.longText,
        types: c.types,
      }))
      return res.status(200).json({
        result: {
          name: place.displayName?.text || '',
          url: place.googleMapsUri || '',
          address_components,
        }
      })

    } else {
      return res.status(400).json({ error: 'Invalid type' })
    }
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
}
