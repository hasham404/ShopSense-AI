import { useState, useEffect } from 'react'
import { Heart, Trash2, ExternalLink, ShoppingBag } from 'lucide-react'
import { motion, AnimatePresence } from 'framer-motion'
import { getWishlist, removeFromWishlist } from '../services/api'

export default function Wishlist() {
  const [products, setProducts] = useState([])
  const [loading, setLoading]   = useState(true)

  useEffect(() => {
    getWishlist()
      .then(res => setProducts(res.products || []))
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [])

  async function remove(productId) {
    await removeFromWishlist(productId).catch(() => {})
    setProducts(prev => prev.filter(p => p.productId !== productId))
  }

  function formatPrice(price) {
    if (!price) return ''
    const n = parseFloat(String(price).replace(/[^\d.]/g, ''))
    return isNaN(n) ? price : `Rs ${n.toLocaleString('en-PK')}`
  }

  return (
    <div className="min-h-screen bg-slate-950 pt-24 pb-16 px-4">
      <div className="max-w-5xl mx-auto">
        <div className="flex items-center gap-3 mb-6">
          <Heart className="text-pink-400" size={24} />
          <h1 className="text-2xl font-bold text-white">Wishlist</h1>
          {products.length > 0 && <span className="text-slate-400 text-sm">({products.length} items)</span>}
        </div>

        {loading ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
            {Array.from({ length: 8 }).map((_, i) => <div key={i} className="h-64 rounded-2xl bg-slate-800 animate-pulse" />)}
          </div>
        ) : products.length === 0 ? (
          <div className="text-center py-24">
            <ShoppingBag className="mx-auto text-slate-600 mb-4" size={56} />
            <p className="text-slate-400 text-lg">Your wishlist is empty</p>
            <p className="text-slate-500 text-sm mt-2">Save products while browsing to see them here</p>
          </div>
        ) : (
          <AnimatePresence>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
              {products.map(p => (
                <motion.div key={p.productId}
                  initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }}
                  className="bg-slate-800 rounded-2xl overflow-hidden border border-slate-700 hover:border-violet-500/50 transition-colors group">
                  {/* Image */}
                  <div className="relative aspect-square bg-slate-700">
                    {p.image ? (
                      <img src={`/api/image?url=${encodeURIComponent(p.image)}`} alt={p.title}
                        className="w-full h-full object-cover"
                        onError={e => { e.currentTarget.src = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect fill="%231e293b" width="100" height="100"/><text y="50%" x="50%" dominant-baseline="middle" text-anchor="middle" fill="%23475569" font-size="30">?</text></svg>' }} />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-slate-600">
                        <ShoppingBag size={40} />
                      </div>
                    )}
                    <button onClick={() => remove(p.productId)}
                      className="absolute top-2 right-2 p-1.5 rounded-full bg-red-600/80 hover:bg-red-500 opacity-0 group-hover:opacity-100 transition-all">
                      <Trash2 size={13} />
                    </button>
                  </div>
                  {/* Info */}
                  <div className="p-3">
                    {p.brand && <p className="text-xs text-violet-400 font-medium mb-1 truncate">{p.brand}</p>}
                    <p className="text-white text-sm font-medium line-clamp-2 leading-tight mb-2">{p.title}</p>
                    {p.price && <p className="text-green-400 font-semibold text-sm">{formatPrice(p.price)}</p>}
                    {p.url && (
                      <a href={p.url} target="_blank" rel="noopener noreferrer"
                        className="mt-2 flex items-center gap-1 text-xs text-slate-400 hover:text-violet-400 transition-colors">
                        <ExternalLink size={12} /> View Product
                      </a>
                    )}
                  </div>
                </motion.div>
              ))}
            </div>
          </AnimatePresence>
        )}
      </div>
    </div>
  )
}
