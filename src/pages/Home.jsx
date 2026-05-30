import { useNavigate } from 'react-router-dom'
import { useState } from 'react'
import { Search, Mic, Image, Zap, Brain, ShoppingBag } from 'lucide-react'
import { motion } from 'framer-motion'

const FEATURES = [
  { icon: Brain, title: 'Understands Intent', desc: 'Says "gaming laptop" and gets laptops, not mice.' },
  { icon: Image, title: 'Image Search',       desc: 'Upload a photo and find visually similar products.' },
  { icon: Mic,   title: 'Voice Search',       desc: 'Speak your query hands-free.' },
  { icon: Zap,   title: 'Live + Database',    desc: 'Real-time scraping from Shopify stores, backed by 70,000+ products.' },
]

const EXAMPLE_QUERIES = [
  'gaming laptop under 150000',
  'office chair for back support',
  'noise cancelling headphones for office calls',
  'women formal shoes comfortable all day',
  'phone for parents with large screen',
  'skincare for oily skin fragrance free',
]

export default function Home() {
  const navigate = useNavigate()
  const [query, setQuery] = useState('')

  function handleSearch(e) {
    e.preventDefault()
    if (query.trim()) navigate(`/search?q=${encodeURIComponent(query.trim())}`)
  }

  return (
    <div className="min-h-screen bg-slate-950 flex flex-col">
      {/* Hero */}
      <div className="flex-1 flex flex-col items-center justify-center px-4 pt-24 pb-16">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
          className="text-center max-w-3xl"
        >
          <div className="flex items-center justify-center gap-2 mb-6">
            <ShoppingBag className="text-violet-400" size={36} />
            <h1 className="text-5xl font-bold bg-gradient-to-r from-violet-400 to-blue-400 bg-clip-text text-transparent">
              ShopSense
            </h1>
          </div>
          <p className="text-slate-400 text-lg mb-10">
            AI-powered multimodal shopping search for Pakistani e-commerce stores.
            Search by text, voice, or image.
          </p>

          {/* Search bar */}
          <form onSubmit={handleSearch} className="relative w-full max-w-2xl mx-auto">
            <input
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Try: gaming laptop under 150k, office chair, women kurta..."
              className="w-full px-5 py-4 pr-14 rounded-2xl bg-slate-800 border border-slate-700 text-white placeholder-slate-500 focus:outline-none focus:border-violet-500 text-base"
            />
            <button
              type="submit"
              className="absolute right-3 top-1/2 -translate-y-1/2 p-2 rounded-xl bg-violet-600 hover:bg-violet-500 transition-colors"
            >
              <Search size={20} />
            </button>
          </form>

          {/* Example queries */}
          <div className="mt-6 flex flex-wrap gap-2 justify-center">
            {EXAMPLE_QUERIES.map(q => (
              <button
                key={q}
                onClick={() => navigate(`/search?q=${encodeURIComponent(q)}`)}
                className="px-3 py-1.5 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 text-sm transition-colors border border-slate-700"
              >
                {q}
              </button>
            ))}
          </div>
        </motion.div>
      </div>

      {/* Features */}
      <div className="max-w-5xl mx-auto px-4 pb-20 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
        {FEATURES.map(({ icon: Icon, title, desc }, i) => (
          <motion.div
            key={title}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 * i }}
            className="glass rounded-2xl p-5"
          >
            <Icon className="text-violet-400 mb-3" size={28} />
            <h3 className="font-semibold text-white mb-1">{title}</h3>
            <p className="text-slate-400 text-sm">{desc}</p>
          </motion.div>
        ))}
      </div>
    </div>
  )
}
