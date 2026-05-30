const BASE = '/api'

function authHeaders() {
  const token = localStorage.getItem('shopsense_token')
  return token ? { Authorization: `Bearer ${token}` } : {}
}

async function request(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...authHeaders(), ...(options.headers || {}) },
  })
  const data = await res.json().catch(() => ({ error: res.statusText }))
  if (!res.ok) throw new Error(data.error || `Request failed: ${res.status}`)
  return data
}

// ─── Search ───────────────────────────────────────────────────────────────────
export function searchProducts(query, { page = 1, pageSize = 30, minPrice, maxPrice, category, brand } = {}) {
  const params = new URLSearchParams({ q: query, page, pageSize })
  if (minPrice) params.set('minPrice', minPrice)
  if (maxPrice) params.set('maxPrice', maxPrice)
  if (category) params.set('category', category)
  if (brand)    params.set('brand', brand)
  return request(`${BASE}/search?${params}`)
}

export function searchProductsNLP(query, { limit = 30, session_id, minPrice, maxPrice, category, brand } = {}) {
  const params = new URLSearchParams({ q: query, limit })
  if (session_id) params.set('session_id', session_id)
  if (minPrice)   params.set('minPrice', minPrice)
  if (maxPrice)   params.set('maxPrice', maxPrice)
  if (category)   params.set('category', category)
  if (brand)      params.set('brand', brand)
  return request(`${BASE}/search/nlp?${params}`)
}

export async function searchProductsWithImage(query, imageFile, { limit = 20 } = {}) {
  // Resize image before sending
  const base64 = await resizeImage(imageFile)
  return request(`${BASE}/search/multimodal`, {
    method: 'POST',
    body: JSON.stringify({ query, image_base64: base64, limit }),
  })
}

export function getSearchSuggestions(q) {
  if (!q || q.length < 2) return Promise.resolve({ suggestions: [] })
  return request(`${BASE}/search/suggestions?q=${encodeURIComponent(q)}`)
}

// ─── Auth ─────────────────────────────────────────────────────────────────────
export function login(email, password) {
  return request(`${BASE}/auth/login`, { method: 'POST', body: JSON.stringify({ email, password }) })
}

export function signup(name, email, password) {
  return request(`${BASE}/auth/signup`, { method: 'POST', body: JSON.stringify({ name, email, password }) })
}

export function getProfile() {
  return request(`${BASE}/profile`)
}

// ─── Track View ───────────────────────────────────────────────────────────────
export function trackView(product) {
  return request(`${BASE}/track/view`, {
    method: 'POST',
    body: JSON.stringify({
      productId:    String(product._id || product.id || ''),
      productTitle: product.title || '',
      productUrl:   product.url || '',
      productImage: product.image_url || product.image || '',
      productBrand: product.brand || '',
      productPrice: product.price || '',
    }),
  }).catch(() => {})
}

// ─── History ──────────────────────────────────────────────────────────────────
export function getSearchHistory() {
  return request(`${BASE}/history/search`)
}
export function getViewHistory() {
  return request(`${BASE}/history/views`)
}
export function deleteSearchEntry(id) {
  return request(`${BASE}/history/search/${id}`, { method: 'DELETE' })
}
export function deleteViewEntry(id) {
  return request(`${BASE}/history/views/${id}`, { method: 'DELETE' })
}
export function clearSearchHistory() {
  return request(`${BASE}/history/search`, { method: 'DELETE' })
}
export function clearViewHistory() {
  return request(`${BASE}/history/views`, { method: 'DELETE' })
}

// ─── Wishlist ──────────────────────────────────────────────────────────────────
export function getWishlist() {
  return request(`${BASE}/wishlist`)
}
export function addToWishlist(product) {
  return request(`${BASE}/wishlist`, {
    method: 'POST',
    body: JSON.stringify({
      productId: String(product._id || product.id || ''),
      title:    product.title || '',
      url:      product.url || '',
      image:    product.image_url || product.image || '',
      brand:    product.brand || '',
      price:    product.price || '',
      category: product.category || '',
    }),
  })
}
export function removeFromWishlist(productId) {
  return request(`${BASE}/wishlist/${productId}`, { method: 'DELETE' })
}

// ─── Recommendations ──────────────────────────────────────────────────────────
export function getRecommendations(limit = 20) {
  return request(`${BASE}/recommendations?limit=${limit}`)
}

// ─── Session ID ───────────────────────────────────────────────────────────────
export function getSessionId() {
  let id = sessionStorage.getItem('shopsense_session')
  if (!id) {
    id = `sess_${Date.now()}_${Math.random().toString(36).slice(2)}`
    sessionStorage.setItem('shopsense_session', id)
  }
  return id
}

// ─── Image resize helper ──────────────────────────────────────────────────────
export function resizeImage(file, maxDim = 768, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = (e) => {
      const img = new Image()
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height))
        const canvas = document.createElement('canvas')
        canvas.width  = Math.round(img.width * scale)
        canvas.height = Math.round(img.height * scale)
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height)
        resolve(canvas.toDataURL('image/jpeg', quality))
      }
      img.onerror = reject
      img.src = e.target.result
    }
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
}
