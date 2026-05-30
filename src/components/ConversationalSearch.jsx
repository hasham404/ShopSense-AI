/**
 * ShopSense - Conversational Search
 *
 * Floating chat panel that lets users refine searches through conversation.
 * Maintains context so follow-ups like "cheaper ones" or "what about Samsung?"
 * work naturally.
 */

import { useState, useRef, useEffect } from 'react'
import { MessageCircle, X, Send, RotateCcw, Bot, ChevronRight, Sparkles } from 'lucide-react'
import { motion, AnimatePresence } from 'framer-motion'
import { trackView } from '../services/api'
import { useAuth } from '../context/AuthContext'

// ─── Mini product card shown inside assistant messages ─────────────────────────
function MiniProductCard({ product, onOpen }) {
  const [imgError, setImgError] = useState(false)
  const imgSrc = !imgError && (product.image_url || product.image)
    ? `/api/image?url=${encodeURIComponent(product.image_url || product.image)}`
    : null

  const priceRaw = product.price ? String(product.price).split('\n')[0].trim() : null
  const priceNum = priceRaw ? parseFloat(priceRaw.replace(/[^0-9.]/g, '')) : null
  const price = priceNum && priceNum > 10
    ? new Intl.NumberFormat('en-PK', { style: 'currency', currency: 'PKR', maximumFractionDigits: 0 }).format(priceNum)
    : null

  return (
    <div
      onClick={() => onOpen(product)}
      className="shrink-0 w-[120px] bg-slate-800/80 rounded-xl overflow-hidden border border-slate-700 hover:border-violet-500/60 cursor-pointer transition-all hover:-translate-y-0.5 hover:shadow-lg hover:shadow-violet-900/20"
    >
      <div className="h-20 bg-slate-700 overflow-hidden">
        {imgSrc
          ? <img
              src={imgSrc}
              alt={product.title}
              onError={() => setImgError(true)}
              className="w-full h-full object-cover"
            />
          : <div className="w-full h-full flex items-center justify-center text-slate-500 text-xl">?</div>
        }
      </div>
      <div className="p-2">
        {product.brand && (
          <p className="text-violet-400 text-[9px] font-semibold uppercase truncate mb-0.5">{product.brand}</p>
        )}
        <p className="text-white text-[10px] font-medium line-clamp-2 leading-snug mb-1 min-h-[2rem]">
          {product.title}
        </p>
        {price && <p className="text-green-400 text-[10px] font-bold">{price}</p>}
      </div>
    </div>
  )
}

// ─── Typing indicator ──────────────────────────────────────────────────────────
function TypingDots() {
  return (
    <div className="flex justify-start">
      <div className="px-4 py-3 rounded-2xl rounded-tl-sm bg-slate-800 border border-slate-700/80">
        <div className="flex gap-1.5 items-center">
          <span className="w-2 h-2 rounded-full bg-violet-400 animate-bounce" style={{ animationDelay: '0ms' }} />
          <span className="w-2 h-2 rounded-full bg-violet-400 animate-bounce" style={{ animationDelay: '150ms' }} />
          <span className="w-2 h-2 rounded-full bg-violet-400 animate-bounce" style={{ animationDelay: '300ms' }} />
        </div>
      </div>
    </div>
  )
}

// ─── Main component ────────────────────────────────────────────────────────────
export default function ConversationalSearch() {
  const { user } = useAuth()
  const [open, setOpen]       = useState(false)
  const [messages, setMessages] = useState([])
  const [input, setInput]     = useState('')
  const [loading, setLoading] = useState(false)
  const bottomRef  = useRef(null)
  const inputRef   = useRef(null)

  // Scroll to bottom when new messages arrive
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, loading])

  // Focus input when panel opens
  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 150)
  }, [open])

  async function sendMessage(e) {
    e?.preventDefault()
    if (!input.trim() || loading) return

    const userText = input.trim()
    setInput('')
    setLoading(true)

    // Add user message immediately
    setMessages(prev => [...prev, { role: 'user', content: userText }])

    try {
      // Build history with rich context so follow-ups carry over category/filters.
      // For assistant messages, include both the reply text AND the structured
      // search context (searchQuery, category, filters) so Claude can see what
      // was actually searched and refine accordingly.
      const history = messages.map(m => {
        if (m.role === 'assistant') {
          const ctx = m.searchMeta
            ? `[Searched: ${m.searchMeta.searchQuery || ''}` +
              (m.searchMeta.category ? ` | category: ${m.searchMeta.category}` : '') +
              (m.searchMeta.brand ? ` | brand: ${m.searchMeta.brand}` : '') +
              (m.searchMeta.maxPrice ? ` | maxPrice: ${m.searchMeta.maxPrice}` : '') +
              (m.searchMeta.minPrice ? ` | minPrice: ${m.searchMeta.minPrice}` : '') +
              (m.searchMeta.gender ? ` | gender: ${m.searchMeta.gender}` : '') +
              `]\n${m.content}`
            : (m.searchContext || m.content)
          return { role: m.role, content: ctx }
        }
        return { role: m.role, content: m.content }
      }).filter(m => m.content?.trim())

      // Find the most recent assistant message's filters to pass as previousFilters
      const lastAssistant = [...messages].reverse().find(m => m.role === 'assistant' && m.searchMeta)
      const previousFilters = lastAssistant?.searchMeta || null

      const res = await fetch('/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(localStorage.getItem('shopsense_token')
            ? { Authorization: `Bearer ${localStorage.getItem('shopsense_token')}` }
            : {}),
        },
        body: JSON.stringify({ messages: history, query: userText, previousFilters }),
      })

      const data = await res.json()

      setMessages(prev => [...prev, {
        role:          'assistant',
        content:       data.reply || 'Here are some products for you!',
        searchContext: data.searchQuery || userText,
        searchMeta: {
          searchQuery: data.searchQuery || userText,
          category:    data.filters?.category || null,
          brand:       data.filters?.brand || null,
          minPrice:    data.filters?.minPrice || null,
          maxPrice:    data.filters?.maxPrice || null,
          gender:      data.filters?.gender || null,
        },
        products:      data.products   || [],
        refinement:    data.refinement || null,
      }])
    } catch {
      setMessages(prev => [...prev, {
        role:     'assistant',
        content:  'Something went wrong. Please try again.',
        products: [],
      }])
    } finally {
      setLoading(false)
      setTimeout(() => inputRef.current?.focus(), 50)
    }
  }

  function openProduct(product) {
    if (user) trackView(product)
    if (product.url) window.open(product.url, '_blank', 'noopener,noreferrer')
  }

  return (
    <>
      {/* ── Floating button ─────────────────────────────────────────── */}
      <button
        onClick={() => setOpen(v => !v)}
        title="ShopSense Assistant"
        className="fixed bottom-6 right-6 z-50 w-14 h-14 rounded-full bg-violet-600 hover:bg-violet-500 shadow-2xl shadow-violet-900/50 flex items-center justify-center transition-all duration-200 hover:scale-110 active:scale-95"
      >
        <AnimatePresence mode="wait">
          {open
            ? <motion.div key="close" initial={{ rotate: -90, opacity: 0 }} animate={{ rotate: 0, opacity: 1 }} exit={{ rotate: 90, opacity: 0 }} transition={{ duration: 0.15 }}>
                <X size={22} />
              </motion.div>
            : <motion.div key="chat" initial={{ rotate: 90, opacity: 0 }} animate={{ rotate: 0, opacity: 1 }} exit={{ rotate: -90, opacity: 0 }} transition={{ duration: 0.15 }}>
                <MessageCircle size={22} />
              </motion.div>
          }
        </AnimatePresence>
        {/* Unread dot when chat has messages but is closed */}
        {!open && messages.length > 0 && (
          <span className="absolute top-1 right-1 w-3 h-3 bg-green-500 rounded-full border-2 border-slate-950" />
        )}
      </button>

      {/* ── Chat panel ──────────────────────────────────────────────── */}
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0,  scale: 1 }}
            exit={{   opacity: 0, y: 16, scale: 0.96 }}
            transition={{ type: 'spring', damping: 28, stiffness: 320 }}
            className="fixed bottom-24 right-6 z-50 w-[380px] h-[560px] bg-slate-900 border border-slate-700/80 rounded-2xl shadow-2xl shadow-black/70 flex flex-col overflow-hidden"
          >
            {/* Header */}
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800 shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-full bg-violet-600 flex items-center justify-center shrink-0">
                  <Bot size={15} />
                </div>
                <div>
                  <p className="text-white text-sm font-semibold leading-tight">ShopSense Assistant</p>
                  <p className="text-slate-500 text-[10px]">Conversational product search</p>
                </div>
              </div>
              {messages.length > 0 && (
                <button
                  onClick={() => setMessages([])}
                  title="New conversation"
                  className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-500 hover:text-slate-300 transition-colors"
                >
                  <RotateCcw size={13} />
                </button>
              )}
            </div>

            {/* Messages area */}
            <div className="flex-1 overflow-y-auto p-4 space-y-3">

              {/* Empty state */}
              {messages.length === 0 && (
                <div className="h-full flex flex-col items-center justify-center text-center px-6 pb-4">
                  <div className="w-14 h-14 rounded-2xl bg-violet-900/30 border border-violet-700/40 flex items-center justify-center mb-3">
                    <Sparkles size={22} className="text-violet-400" />
                  </div>
                  <p className="text-slate-200 text-sm font-semibold mb-1.5">Ask me anything</p>
                  <p className="text-slate-500 text-xs leading-relaxed mb-4">
                    Describe what you're looking for and I'll find the best products. Keep chatting to refine your results.
                  </p>
                  <div className="space-y-2 w-full">
                    {[
                      'Something comfortable to sit on for long work hours',
                      'A gift for my mother under 5 thousand',
                      'Wireless earphones that stay in during exercise',
                    ].map((hint, i) => (
                      <button
                        key={i}
                        onClick={() => { setInput(hint); inputRef.current?.focus() }}
                        className="w-full text-left px-3 py-2 rounded-xl bg-slate-800/60 border border-slate-700/60 hover:border-violet-500/50 text-slate-400 hover:text-slate-200 text-xs transition-colors"
                      >
                        {hint}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Message bubbles */}
              {messages.map((msg, i) => (
                <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                  {msg.role === 'user' ? (
                    /* User bubble */
                    <div className="max-w-[78%] px-3.5 py-2.5 rounded-2xl rounded-tr-sm bg-violet-600 text-white text-sm leading-relaxed">
                      {msg.content}
                    </div>
                  ) : (
                    /* Assistant bubble */
                    <div className="max-w-[92%] space-y-2">
                      {/* Refinement pill */}
                      {msg.refinement && (
                        <div className="flex items-center gap-1 text-[10px] text-violet-400 px-1">
                          <ChevronRight size={10} />
                          <span>{msg.refinement}</span>
                        </div>
                      )}
                      {/* Reply text */}
                      <div className="px-3.5 py-2.5 rounded-2xl rounded-tl-sm bg-slate-800 border border-slate-700/80 text-slate-200 text-sm leading-relaxed">
                        {msg.content}
                      </div>
                      {/* Product cards */}
                      {msg.products?.length > 0 && (
                        <div className="flex gap-2 overflow-x-auto pb-1" style={{ scrollbarWidth: 'thin' }}>
                          {msg.products.map((p, j) => (
                            <MiniProductCard key={j} product={p} onOpen={openProduct} />
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}

              {/* Typing indicator */}
              {loading && <TypingDots />}

              <div ref={bottomRef} />
            </div>

            {/* Input */}
            <form onSubmit={sendMessage} className="px-3 py-3 border-t border-slate-800 flex gap-2 shrink-0">
              <input
                ref={inputRef}
                value={input}
                onChange={e => setInput(e.target.value)}
                placeholder="Describe what you need..."
                disabled={loading}
                className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-800 border border-slate-700 focus:border-violet-500 text-white text-sm placeholder-slate-500 focus:outline-none transition-colors disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={!input.trim() || loading}
                className="p-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-40 disabled:cursor-not-allowed transition-colors shrink-0"
              >
                <Send size={15} />
              </button>
            </form>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}
