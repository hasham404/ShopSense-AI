import { useState, useEffect } from 'react'
import { Search, Eye, Trash2, ExternalLink } from 'lucide-react'
import { motion } from 'framer-motion'
import { useNavigate } from 'react-router-dom'
import {
  getSearchHistory, getViewHistory,
  deleteSearchEntry, deleteViewEntry,
  clearSearchHistory, clearViewHistory,
} from '../services/api'

export default function History() {
  const navigate = useNavigate()
  const [tab, setTab]               = useState('search')
  const [searchHistory, setSearch]  = useState([])
  const [viewHistory, setViews]     = useState([])
  const [loading, setLoading]       = useState(true)

  useEffect(() => {
    Promise.all([getSearchHistory(), getViewHistory()])
      .then(([s, v]) => { setSearch(s.history || []); setViews(v.history || []) })
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [])

  async function deleteSearch(id) {
    await deleteSearchEntry(id).catch(() => {})
    setSearch(prev => prev.filter(h => h._id !== id))
  }
  async function deleteView(id) {
    await deleteViewEntry(id).catch(() => {})
    setViews(prev => prev.filter(h => h._id !== id))
  }
  async function clearAll(type) {
    if (type === 'search') {
      await clearSearchHistory().catch(() => {})
      setSearch([])
    } else {
      await clearViewHistory().catch(() => {})
      setViews([])
    }
  }

  function formatDate(d) {
    return new Date(d).toLocaleDateString('en-PK', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  }

  return (
    <div className="min-h-screen bg-slate-950 pt-24 pb-16 px-4">
      <div className="max-w-4xl mx-auto">
        <h1 className="text-2xl font-bold text-white mb-6">History</h1>

        {/* Tabs */}
        <div className="flex gap-2 mb-6">
          {[['search', 'Search History', Search], ['views', 'Viewed Products', Eye]].map(([key, label, Icon]) => (
            <button key={key} onClick={() => setTab(key)}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium transition-colors ${tab === key ? 'bg-violet-600 text-white' : 'bg-slate-800 text-slate-400 hover:text-white'}`}>
              <Icon size={14} />{label}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="space-y-3">{Array.from({ length: 5 }).map((_, i) => <div key={i} className="h-14 rounded-xl bg-slate-800 animate-pulse" />)}</div>
        ) : tab === 'search' ? (
          <>
            {searchHistory.length > 0 && (
              <div className="flex justify-end mb-3">
                <button onClick={() => clearAll('search')} className="text-sm text-red-400 hover:text-red-300 flex items-center gap-1">
                  <Trash2 size={14} /> Clear All
                </button>
              </div>
            )}
            {searchHistory.length === 0 ? (
              <p className="text-slate-500 text-center py-16">No search history yet.</p>
            ) : (
              <div className="space-y-2">
                {searchHistory.map(h => (
                  <motion.div key={h._id} initial={{ opacity: 0 }} animate={{ opacity: 1 }}
                    className="flex items-center justify-between px-4 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 transition-colors group">
                    <button onClick={() => navigate(`/search?q=${encodeURIComponent(h.query)}`)}
                      className="flex items-center gap-3 flex-1 text-left">
                      <Search size={14} className="text-slate-400 shrink-0" />
                      <div>
                        <p className="text-white text-sm">{h.query}</p>
                        <p className="text-slate-500 text-xs">{formatDate(h.timestamp)} · {h.resultCount ?? 0} results · {h.mode}</p>
                      </div>
                    </button>
                    <button onClick={() => deleteSearch(h._id)}
                      className="p-1.5 rounded-lg text-slate-500 hover:text-red-400 opacity-0 group-hover:opacity-100 transition-all">
                      <Trash2 size={14} />
                    </button>
                  </motion.div>
                ))}
              </div>
            )}
          </>
        ) : (
          <>
            {viewHistory.length > 0 && (
              <div className="flex justify-end mb-3">
                <button onClick={() => clearAll('views')} className="text-sm text-red-400 hover:text-red-300 flex items-center gap-1">
                  <Trash2 size={14} /> Clear All
                </button>
              </div>
            )}
            {viewHistory.length === 0 ? (
              <p className="text-slate-500 text-center py-16">No viewed products yet.</p>
            ) : (
              <div className="space-y-2">
                {viewHistory.map(h => (
                  <motion.div key={h._id} initial={{ opacity: 0 }} animate={{ opacity: 1 }}
                    className="flex items-center justify-between px-4 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 transition-colors group">
                    <div className="flex items-center gap-3 flex-1 min-w-0">
                      {h.productImage ? (
                        <img src={`/api/image?url=${encodeURIComponent(h.productImage)}`} alt=""
                          className="w-10 h-10 rounded-lg object-cover shrink-0 bg-slate-700"
                          onError={e => { e.target.style.display='none' }} />
                      ) : (
                        <div className="w-10 h-10 rounded-lg bg-slate-700 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <p className="text-white text-sm truncate">{h.productTitle}</p>
                        <p className="text-slate-500 text-xs">{h.productBrand} · {formatDate(h.timestamp)}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {h.productUrl && (
                        <a href={h.productUrl} target="_blank" rel="noopener noreferrer"
                          className="p-1.5 rounded-lg text-slate-400 hover:text-violet-400 transition-colors">
                          <ExternalLink size={14} />
                        </a>
                      )}
                      <button onClick={() => deleteView(h._id)}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-red-400 opacity-0 group-hover:opacity-100 transition-all">
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </motion.div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
