import { useEffect, useState } from 'react'
import { Sparkles, ChevronRight } from 'lucide-react'
import { motion } from 'framer-motion'
import ProductCard from './ProductCard'
import { getRecommendations } from '../services/api'
import { useAuth } from '../context/AuthContext'

export default function Recommendations() {
  const { user } = useAuth()
  const [products, setProducts] = useState([])
  const [loading, setLoading]   = useState(false)
  const [type, setType]         = useState('')

  useEffect(() => {
    if (!user) return
    setLoading(true)
    getRecommendations(12)
      .then(res => { setProducts(res.products || []); setType(res.type || '') })
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [user])

  if (!user || (!loading && products.length === 0)) return null

  return (
    <div className="mt-12">
      <div className="flex items-center gap-2 mb-4">
        <Sparkles className="text-violet-400" size={18} />
        <h2 className="text-lg font-semibold text-white">
          {type === 'content-based' ? 'Recommended For You' : 'Popular Products'}
        </h2>
      </div>

      {loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-56 rounded-2xl bg-slate-800 animate-pulse" />
          ))}
        </div>
      ) : (
        <motion.div
          initial={{ opacity: 0 }} animate={{ opacity: 1 }}
          className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4"
        >
          {products.map((p, i) => (
            <motion.div key={p._id || i} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.04 }}>
              <ProductCard product={p} />
            </motion.div>
          ))}
        </motion.div>
      )}
    </div>
  )
}
