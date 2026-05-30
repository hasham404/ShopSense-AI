import { useState, useEffect, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Search as SearchIcon, Mic, MicOff, Image, X, SlidersHorizontal, Loader2, Wifi, Database, Cpu, Info, Zap, BarChart2 } from 'lucide-react'
import { motion, AnimatePresence } from 'framer-motion'
import ProductCard from '../components/ProductCard'
import AdvancedFilters from '../components/AdvancedFilters'
import { searchProductsNLP, searchProductsWithImage, getSearchSuggestions, getSessionId } from '../services/api'

export default function Search() {
  const [params, setParams] = useSearchParams()
  const [query, setQuery]         = useState(params.get('q') || '')
  const [products, setProducts]   = useState([])
  const [loading, setLoading]     = useState(false)
  const [error, setError]         = useState(null)
  const [parsedInfo, setParsedInfo]   = useState(null)
  const [aiIntent, setAiIntent]       = useState(null)   // Claude's understanding
  const [liveCount, setLiveCount]     = useState(0)
  const [dbCount, setDbCount]         = useState(0)
  const [page, setPage]               = useState(1)
  const [hasMore, setHasMore]         = useState(false)
  const [suggestions, setSuggestions] = useState([])
  const [showSuggestions, setShowSuggestions] = useState(false)
  const [imageFile, setImageFile]     = useState(null)
  const [imagePreview, setImagePreview] = useState(null)
  const [isListening, setIsListening] = useState(false)
  const [filters, setFilters]         = useState({})
  const [showFilters, setShowFilters] = useState(false)
  const [emptySearchMeta, setEmptySearchMeta] = useState({ unrealistic: false, title: '', detail: null })

  const [imageSearchActive, setImageSearchActive] = useState(false)

  const inputRef  = useRef(null)
  const fileRef   = useRef(null)
  const sessionId = useRef(getSessionId())
  const PAGE_SIZE = 30

  // Auto-search when URL query param changes
  useEffect(() => {
    const q = params.get('q')
    if (q) { setQuery(q); performSearch(q) }
  }, [params.get('q')])

  // Suggestions debounce
  useEffect(() => {
    if (query.length < 2) { setSuggestions([]); return }
    const t = setTimeout(async () => {
      try {
        const res = await getSearchSuggestions(query)
        setSuggestions(res.suggestions || [])
      } catch {}
    }, 300)
    return () => clearTimeout(t)
  }, [query])

  /**
   * @param imageFileOverride - pass the File here on immediate post-upload search so we
   *   do not rely on React state (avoids stale closure: setImageFile + setTimeout was
   *   still seeing imageFile === null from the old render).
   */
  async function performSearch(q, opts = {}, imageFileOverride = undefined) {
    const searchQuery = q ?? query
    const img = imageFileOverride !== undefined ? imageFileOverride : imageFile
    if (!String(searchQuery || '').trim() && !img) return

    setLoading(true)
    setError(null)
    setProducts([])
    setAiIntent(null)
    setParsedInfo(null)
    setEmptySearchMeta({ unrealistic: false, title: '', detail: null })
    setPage(1)

    try {
      let res
      if (img) {
        setImageSearchActive(true)
        res = await searchProductsWithImage(searchQuery, img, { limit: PAGE_SIZE })
        setImageSearchActive(false)
      } else {
        res = await searchProductsNLP(searchQuery, {
          limit: PAGE_SIZE,
          session_id: sessionId.current,
          ...filters,
          ...opts,
        })
      }
      setProducts(res.products || [])
      setParsedInfo(res.parsedQuery || null)
      setAiIntent(res.aiIntent || null)
      setLiveCount(res.liveCount || 0)
      setDbCount(res.dbCount || 0)
      setHasMore((res.products || []).length >= PAGE_SIZE)
      setEmptySearchMeta(
        res.unrealisticQuery
          ? {
              unrealistic: true,
              title: res.noProductsMessage || 'No products found',
              detail: res.unrealisticReason || null,
            }
          : { unrealistic: false, title: '', detail: null },
      )
      setParams({ q: searchQuery })
    } catch (err) {
      setError(err.message || 'Search failed')
      setImageSearchActive(false)
    } finally {
      setLoading(false)
      setImageSearchActive(false)
    }
  }

  async function loadMore() {
    if (loading) return
    setLoading(true)
    try {
      const res = await searchProductsNLP(query, {
        limit: PAGE_SIZE,
        session_id: sessionId.current,
        page: page + 1,
        ...filters,
      })
      const newProds = res.products || []
      setProducts(prev => {
        const ids = new Set(prev.map(p => p._id))
        return [...prev, ...newProds.filter(p => !ids.has(p._id))]
      })
      setPage(p => p + 1)
      setHasMore(newProds.length >= PAGE_SIZE)
    } catch {}
    finally { setLoading(false) }
  }

  function handleSubmit(e) {
    e.preventDefault()
    setShowSuggestions(false)
    performSearch()
  }

  function handleSuggestion(s) {
    setQuery(s)
    setShowSuggestions(false)
    performSearch(s)
  }

  function handleImageUpload(e) {
    const file = e.target.files?.[0]
    if (!file) return
    setImageFile(file)
    setImagePreview(URL.createObjectURL(file))
    // Pass file directly — state is async; stale imageFile would skip multimodal search.
    void performSearch(query, {}, file)
  }

  function clearImage() {
    setImageFile(null)
    setImagePreview(null)
    if (fileRef.current) fileRef.current.value = ''
  }

  function toggleVoice() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!SR) return
    if (isListening) { setIsListening(false); return }
    const rec = new SR()
    rec.lang = 'en-US'
    rec.interimResults = false
    rec.onresult = e => {
      const text = e.results[0][0].transcript
      setQuery(text)
      setIsListening(false)
      performSearch(text)
    }
    rec.onend  = () => setIsListening(false)
    rec.onerror = () => setIsListening(false)
    rec.start()
    setIsListening(true)
  }

  // Build a human-readable 1-2 sentence explanation for "Why these products"
  function buildExplanation(intent, parsed) {
    if (!intent) return null
    const filters = parsed?.extracted_filters || {}
    const parts = []

    if (filters.category)              parts.push(filters.category)
    if (filters.brand)                 parts.push(`from ${filters.brand}`)
    if (filters.price?.max && filters.price?.min)
      parts.push(`between Rs ${filters.price.min.toLocaleString()} – ${filters.price.max.toLocaleString()}`)
    else if (filters.price?.max)       parts.push(`under Rs ${filters.price.max.toLocaleString()}`)
    else if (filters.price?.min)       parts.push(`above Rs ${filters.price.min.toLocaleString()}`)
    if (filters.gender)                parts.push(`for ${filters.gender}`)
    if (filters.activity?.[0]?.activity) parts.push(`suited for ${filters.activity[0].activity}`)

    const filterLine = parts.length
      ? `Filtered by ${parts.join(', ')}.`
      : 'Results are ranked by how closely they match your described needs.'

    return `${intent.intent} ${filterLine}`
  }

  return (
    <div className="min-h-screen bg-slate-950 pt-20 pb-16">
      <div className="max-w-7xl mx-auto px-4">

        {/* ── Search Bar ────────────────────────────────────────────── */}
        <div className="sticky top-16 z-30 bg-slate-950/95 backdrop-blur-sm pt-4 pb-3">
          <form onSubmit={handleSubmit} className="relative">
            <div className="flex gap-2 items-center">

              {/* Image preview pill */}
              {imagePreview && (
                <div className="relative shrink-0">
                  <img src={imagePreview} alt="ref" className="w-10 h-10 rounded-lg object-cover border border-violet-500" />
                  <button type="button" onClick={clearImage} className="absolute -top-1 -right-1 bg-red-500 rounded-full p-0.5">
                    <X size={10} />
                  </button>
                </div>
              )}

              <div className="relative flex-1">
                <SearchIcon className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
                <input
                  ref={inputRef}
                  value={query}
                  onChange={e => { setQuery(e.target.value); setShowSuggestions(true) }}
                  onFocus={() => setShowSuggestions(true)}
                  onBlur={() => setTimeout(() => setShowSuggestions(false), 150)}
                  placeholder="Search anything — voice, image, or natural language..."
                  className="w-full pl-11 pr-4 py-3 rounded-xl bg-slate-800 border border-slate-700 text-white placeholder-slate-500 focus:outline-none focus:border-violet-500 transition-colors"
                />

                {/* Autocomplete suggestions */}
                <AnimatePresence>
                  {showSuggestions && suggestions.length > 0 && (
                    <motion.div
                      initial={{ opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      className="absolute top-full left-0 right-0 mt-1 bg-slate-800 border border-slate-700 rounded-xl overflow-hidden z-50 shadow-2xl"
                    >
                      {suggestions.map((s, i) => (
                        <button key={i} type="button" onMouseDown={() => handleSuggestion(s)}
                          className="w-full text-left px-4 py-2.5 hover:bg-slate-700 text-slate-200 text-sm flex items-center gap-2 transition-colors">
                          <SearchIcon size={13} className="text-slate-400" /> {s}
                        </button>
                      ))}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Voice */}
              <button type="button" onClick={toggleVoice} title="Voice search"
                className={`p-3 rounded-xl border transition-colors ${isListening ? 'bg-red-600 border-red-500 animate-pulse' : 'bg-slate-800 border-slate-700 hover:border-violet-500'}`}>
                {isListening ? <MicOff size={18} /> : <Mic size={18} />}
              </button>

              {/* Image upload */}
              <button type="button" onClick={() => fileRef.current?.click()} title="Image search"
                className="p-3 rounded-xl bg-slate-800 border border-slate-700 hover:border-violet-500 transition-colors">
                <Image size={18} />
              </button>
              <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handleImageUpload} />

              {/* Filters toggle */}
              <button type="button" onClick={() => setShowFilters(v => !v)} title="Filters"
                className={`p-3 rounded-xl border transition-colors ${showFilters ? 'bg-violet-600 border-violet-500' : 'bg-slate-800 border-slate-700 hover:border-violet-500'}`}>
                <SlidersHorizontal size={18} />
              </button>

              {/* NLP Engine badge */}
              <div className="hidden sm:flex items-center gap-1.5 px-3 py-2 rounded-xl bg-violet-950/70 border border-violet-800/60 text-violet-300 text-xs font-medium shrink-0 select-none">
                <Cpu size={13} />
                NLP
              </div>

              <button type="submit" className="px-5 py-3 rounded-xl bg-violet-600 hover:bg-violet-500 font-medium transition-colors shrink-0">
                Search
              </button>
            </div>
          </form>

          {/* Filters panel */}
          <AnimatePresence>
            {showFilters && (
              <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
                <AdvancedFilters filters={filters} onChange={setFilters} onApply={() => performSearch()} />
              </motion.div>
            )}
          </AnimatePresence>

          {/* ── Claude intent banner ──────────────────────────────────── */}
          <AnimatePresence>
            {aiIntent && buildExplanation(aiIntent, parsedInfo) && (
              <motion.div
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className="mt-2.5 px-4 py-2.5 rounded-xl bg-slate-800/70 border border-slate-700/60 flex items-start gap-2.5"
              >
                <Info size={14} className="text-violet-400 shrink-0 mt-0.5" />
                <div className="flex-1 min-w-0">
                  <p className="text-[11px] font-semibold text-slate-400 uppercase tracking-wide mb-0.5">
                    Why these products are shown
                  </p>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    {buildExplanation(aiIntent, parsedInfo)}
                  </p>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* ── Extracted filter pills ────────────────────────────────── */}
          {parsedInfo && (
            <div className="mt-2 flex flex-wrap gap-1.5 items-center">
              {parsedInfo.extracted_filters?.category && (
                <span className="px-2 py-0.5 rounded-full bg-violet-900/50 text-violet-300 border border-violet-700/60 text-xs">
                  {parsedInfo.extracted_filters.category}
                </span>
              )}
              {parsedInfo.extracted_filters?.brand && (
                <span className="px-2 py-0.5 rounded-full bg-blue-900/50 text-blue-300 border border-blue-700/60 text-xs">
                  {parsedInfo.extracted_filters.brand}
                </span>
              )}
              {parsedInfo.extracted_filters?.price?.max && (
                <span className="px-2 py-0.5 rounded-full bg-emerald-900/50 text-emerald-300 border border-emerald-700/60 text-xs">
                  under Rs {parsedInfo.extracted_filters.price.max.toLocaleString()}
                </span>
              )}
              {parsedInfo.extracted_filters?.price?.min && !parsedInfo.extracted_filters?.price?.max && (
                <span className="px-2 py-0.5 rounded-full bg-emerald-900/50 text-emerald-300 border border-emerald-700/60 text-xs">
                  Rs {parsedInfo.extracted_filters.price.min.toLocaleString()}+
                </span>
              )}
              {parsedInfo.extracted_filters?.gender && (
                <span className="px-2 py-0.5 rounded-full bg-pink-900/50 text-pink-300 border border-pink-700/60 text-xs">
                  {parsedInfo.extracted_filters.gender}
                </span>
              )}
              {parsedInfo.extracted_filters?.activity?.[0]?.activity && (
                <span className="px-2 py-0.5 rounded-full bg-amber-900/50 text-amber-300 border border-amber-700/60 text-xs">
                  {parsedInfo.extracted_filters.activity[0].activity}
                </span>
              )}
            </div>
          )}
        </div>

        {/* ── Results stats bar ────────────────────────────────────────── */}
        {products.length > 0 && !loading && (
          <div className="mb-3 flex items-center gap-3 text-xs text-slate-500">
            <span className="text-slate-400 font-medium">{products.length} results</span>
            {liveCount > 0 && (
              <span className="flex items-center gap-1 text-emerald-500">
                <Wifi size={11} /> {liveCount} live
              </span>
            )}
            {dbCount > 0 && (
              <span className="flex items-center gap-1 text-slate-500">
                <Database size={11} /> {dbCount} from catalogue
              </span>
            )}
          </div>
        )}

        {/* ── NLP Metrics Panel ───────────────────────────────────────── */}
        {products.length > 0 && !loading && aiIntent && (() => {
          const scored = products.filter(p => typeof p._semanticScore === 'number' && p._semanticScore > 0)
          if (scored.length === 0) return null
          const highMatch = scored.filter(p => p._semanticScore >= 0.7).length
          const goodMatch = scored.filter(p => p._semanticScore >= 0.6 && p._semanticScore < 0.7).length
          return (
            <div className="mb-3 p-3 rounded-xl bg-slate-900/60 border border-slate-700/50">
              <div className="flex items-center gap-1.5 mb-2">
                <BarChart2 size={12} className="text-violet-400" />
                <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wide">NLP Relevance Analysis</span>
              </div>
              <div className="flex flex-wrap gap-2">
                <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-950/50 border border-emerald-800/40">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                  <span className="text-[11px] text-slate-400">High Match</span>
                  <span className="text-[11px] font-bold text-emerald-400">{highMatch}</span>
                </div>
                <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-yellow-950/40 border border-yellow-800/30">
                  <span className="w-2 h-2 rounded-full bg-yellow-500 shrink-0" />
                  <span className="text-[11px] text-slate-400">Good Match</span>
                  <span className="text-[11px] font-bold text-yellow-400">{goodMatch}</span>
                </div>
                <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-800/60 border border-slate-700/50">
                  <span className="text-[11px] text-slate-400">Analysed</span>
                  <span className="text-[11px] font-bold text-slate-300">{scored.length} products</span>
                </div>
              </div>
            </div>
          )
        })()}

        {/* ── Error ───────────────────────────────────────────────────── */}
        {error && (
          <div className="my-6 p-4 rounded-xl bg-red-900/30 border border-red-700 text-red-300 text-sm">
            {error}
          </div>
        )}

        {/* ── Loading skeleton ─────────────────────────────────────────── */}
        {loading && products.length === 0 && (
          <div className="mt-4">
            {imageSearchActive && (
              <motion.div
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                className="mb-4 p-4 rounded-xl bg-violet-950/40 border border-violet-800/50 flex items-center gap-3"
              >
                <Loader2 className="animate-spin text-violet-400 shrink-0" size={20} />
                <div>
                  <p className="text-violet-300 text-sm font-medium">Analysing your image with CLIP vision model...</p>
                  <p className="text-violet-400/70 text-xs mt-0.5">Comparing visual features against product catalogue — this may take a moment</p>
                </div>
              </motion.div>
            )}
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
              {Array.from({ length: 10 }).map((_, i) => (
                <div key={i} className="rounded-2xl bg-slate-800 animate-pulse" style={{ height: 300 }} />
              ))}
            </div>
          </div>
        )}

        {/* ── Product Grid ─────────────────────────────────────────────── */}
        {products.length > 0 && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4 mt-2"
          >
            {products.map((product, i) => (
              <motion.div
                key={product._id || i}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: Math.min(i * 0.03, 0.3) }}
              >
                <ProductCard product={product} />
              </motion.div>
            ))}
          </motion.div>
        )}

        {/* ── Empty state ──────────────────────────────────────────────── */}
        {!loading && products.length === 0 && query && !error && (
          <div className="text-center py-20 text-slate-500">
            <SearchIcon size={48} className="mx-auto mb-4 opacity-30" />
            {emptySearchMeta.unrealistic ? (
              <>
                <p className="text-lg text-slate-300">{emptySearchMeta.title}</p>
                {emptySearchMeta.detail && (
                  <p className="text-sm mt-3 text-slate-400 max-w-md mx-auto leading-relaxed">{emptySearchMeta.detail}</p>
                )}
              </>
            ) : (
              <>
                <p className="text-lg">No results for "{query}"</p>
                <p className="text-sm mt-2">Try rephrasing your query or adjusting filters</p>
              </>
            )}
          </div>
        )}

        {/* ── Load more ────────────────────────────────────────────────── */}
        {hasMore && !loading && products.length > 0 && (
          <div className="text-center mt-8">
            <button onClick={loadMore} className="px-8 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white transition-colors">
              Load More
            </button>
          </div>
        )}

        {loading && products.length > 0 && (
          <div className="flex justify-center mt-8">
            <Loader2 className="animate-spin text-violet-400" size={28} />
          </div>
        )}

      </div>
    </div>
  )
}
