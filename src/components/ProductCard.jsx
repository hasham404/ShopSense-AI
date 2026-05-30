import { useState, memo, useCallback } from 'react'
import { Heart, ExternalLink, Star, Wifi, ShoppingBag, Zap } from 'lucide-react'
import { trackView, addToWishlist, removeFromWishlist } from '../services/api'
import { useAuth } from '../context/AuthContext'

const PLACEHOLDER = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">' +
  '<rect fill="#1e293b" width="200" height="200"/>' +
  '<text y="50%" x="50%" dominant-baseline="middle" text-anchor="middle" fill="#475569" font-size="48">?</text></svg>'
)

function formatPrice(raw) {
  if (!raw) return null
  const str = String(raw).split('\n')[0].trim()
  if (!str || str === '0') return null
  if (/call for price/i.test(str)) return 'Call for Price'
  const n = parseFloat(str.replace(/[^0-9.]/g, ''))
  if (isNaN(n) || n <= 10) return null
  return new Intl.NumberFormat('en-PK', { style: 'currency', currency: 'PKR', maximumFractionDigits: 0 }).format(n)
}

function ProductCard({ product, onWishlistChange }) {
  const { user } = useAuth()
  const [wishlisted, setWishlisted] = useState(false)
  const [imgSrc, setImgSrc]         = useState(
    product.image_url || product.image || product.imageUrl
      ? `/api/image?url=${encodeURIComponent(product.image_url || product.image || product.imageUrl)}`
      : PLACEHOLDER
  )

  const handleOpen = useCallback(async () => {
    if (product.url) {
      if (user) trackView(product)
      window.open(product.url, '_blank', 'noopener,noreferrer')
    }
  }, [product, user])

  async function toggleWishlist(e) {
    e.stopPropagation()
    if (!user) return
    try {
      if (wishlisted) {
        await removeFromWishlist(String(product._id || product.id || ''))
        setWishlisted(false)
      } else {
        await addToWishlist(product)
        setWishlisted(true)
      }
      onWishlistChange?.()
    } catch (err) {
      if (err.message?.includes('401') || err.message?.toLowerCase().includes('token')) {
        alert('Your session has expired. Please sign in again.')
      }
    }
  }

  const price = formatPrice(product.price)
  const rating = parseFloat(product.rating)
  const isLive = product._live

  return (
    <div
      onClick={handleOpen}
      className="group relative bg-slate-800 rounded-2xl overflow-hidden border border-slate-700 hover:border-violet-500/60 transition-all duration-200 cursor-pointer hover:shadow-xl hover:shadow-violet-900/20 hover:-translate-y-0.5"
    >
      {/* Live badge */}
      {isLive && (
        <div className="absolute top-2 left-2 z-10 flex items-center gap-1 px-2 py-0.5 rounded-full bg-green-600/90 text-white text-xs font-medium">
          <Wifi size={10} /> Live
        </div>
      )}

      {/* Wishlist button */}
      {user && (
        <button
          onClick={toggleWishlist}
          className={`absolute top-2 right-2 z-10 p-1.5 rounded-full transition-all duration-150 ${
            wishlisted
              ? 'bg-pink-600 text-white'
              : 'bg-slate-900/70 text-slate-400 hover:text-pink-400 opacity-0 group-hover:opacity-100'
          }`}
        >
          <Heart size={14} fill={wishlisted ? 'currentColor' : 'none'} />
        </button>
      )}

      {/* Product image */}
      <div className="relative aspect-square bg-slate-700 overflow-hidden">
        <img
          src={imgSrc}
          alt={product.title}
          loading="lazy"
          onError={() => setImgSrc(PLACEHOLDER)}
          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
        />
      </div>

      {/* Info */}
      <div className="p-3">
        {/* Brand + Source */}
        <div className="flex items-center justify-between mb-1">
          {product.brand && (
            <span className="text-xs text-violet-400 font-medium truncate max-w-[60%]">{product.brand}</span>
          )}
          {product.site_name && (
            <span className="text-xs text-slate-500 truncate">{product.site_name}</span>
          )}
        </div>

        {/* Title */}
        <p className="text-white text-sm font-medium line-clamp-2 leading-snug mb-2 min-h-[2.5rem]">
          {product.title}
        </p>

        {/* Price */}
        {price && (
          <p className="text-green-400 font-bold text-sm mb-1">{price}</p>
        )}

        {/* Rating */}
        {!isNaN(rating) && rating > 0 && (
          <div className="flex items-center gap-1 mb-2">
            <Star size={11} className="text-yellow-400" fill="currentColor" />
            <span className="text-xs text-slate-400">{rating.toFixed(1)}</span>
          </div>
        )}

        {/* Category tag */}
        {product.category && (
          <span className="inline-block text-xs px-2 py-0.5 rounded-full bg-slate-700 text-slate-400">
            {String(product.category).split(',')[0].trim().substring(0, 20)}
          </span>
        )}

        {/* NLP Relevance Score Bar */}
        {typeof product._semanticScore === 'number' && product._semanticScore > 0 && (
          <div className="mt-2 pt-2 border-t border-slate-700/50">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[10px] text-slate-500 flex items-center gap-1">
                <Zap size={9} className="text-violet-400" />
                NLP Match
              </span>
              <span className={`text-[10px] font-bold ${
                product._semanticScore >= 0.7 ? 'text-emerald-400' :
                product._semanticScore >= 0.6 ? 'text-yellow-400' : 'text-slate-500'
              }`}>
                {Math.round(product._semanticScore * 100)}%
              </span>
            </div>
            <div className="w-full h-1.5 bg-slate-700 rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-500 ${
                  product._semanticScore >= 0.7 ? 'bg-emerald-500' :
                  product._semanticScore >= 0.6 ? 'bg-yellow-500' : 'bg-slate-500'
                }`}
                style={{ width: `${Math.round(product._semanticScore * 100)}%` }}
              />
            </div>
          </div>
        )}

        {/* View Product link */}
        {product.url && (
          <div className="mt-2 flex items-center gap-1 text-xs text-slate-500 group-hover:text-violet-400 transition-colors">
            <ExternalLink size={11} />
            <span>View Product</span>
          </div>
        )}
      </div>
    </div>
  )
}

export default memo(ProductCard, (prev, next) => prev.product._id === next.product._id)
