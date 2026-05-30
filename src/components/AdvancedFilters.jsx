import { useState } from 'react'

const CATEGORIES = [
  'laptop', 'phone', 'headphones', 'tablet', 'camera', 'smartwatch', 'gpu',
  'sofa', 'chair', 'furniture', 'clothing', 'shoes', 'bags',
  'beauty', 'skincare', 'hair', 'medical', 'home',
]

const SORT_OPTIONS = [
  { value: '',           label: 'Most Relevant' },
  { value: 'price_asc',  label: 'Price: Low to High' },
  { value: 'price_desc', label: 'Price: High to Low' },
  { value: 'rating',     label: 'Highest Rated' },
]

export default function AdvancedFilters({ filters, onChange, onApply }) {
  const [local, setLocal] = useState({
    minPrice: filters.minPrice || '',
    maxPrice: filters.maxPrice || '',
    category: filters.category || '',
    brand:    filters.brand    || '',
    sortBy:   filters.sortBy   || '',
  })

  function update(key, val) {
    const updated = { ...local, [key]: val }
    setLocal(updated)
    onChange(updated)
  }

  return (
    <div className="mt-3 p-4 rounded-xl bg-slate-800/80 border border-slate-700 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
      {/* Min Price */}
      <div>
        <label className="block text-xs text-slate-400 mb-1">Min Price (Rs)</label>
        <input
          type="number" min="0" value={local.minPrice}
          onChange={e => update('minPrice', e.target.value)}
          placeholder="0"
          className="w-full px-3 py-2 rounded-lg bg-slate-700 border border-slate-600 text-white text-sm focus:outline-none focus:border-violet-500"
        />
      </div>

      {/* Max Price */}
      <div>
        <label className="block text-xs text-slate-400 mb-1">Max Price (Rs)</label>
        <input
          type="number" min="0" value={local.maxPrice}
          onChange={e => update('maxPrice', e.target.value)}
          placeholder="Any"
          className="w-full px-3 py-2 rounded-lg bg-slate-700 border border-slate-600 text-white text-sm focus:outline-none focus:border-violet-500"
        />
      </div>

      {/* Category */}
      <div>
        <label className="block text-xs text-slate-400 mb-1">Category</label>
        <select value={local.category} onChange={e => update('category', e.target.value)}
          className="w-full px-3 py-2 rounded-lg bg-slate-700 border border-slate-600 text-white text-sm focus:outline-none focus:border-violet-500">
          <option value="">All Categories</option>
          {CATEGORIES.map(c => <option key={c} value={c} className="capitalize">{c}</option>)}
        </select>
      </div>

      {/* Brand */}
      <div>
        <label className="block text-xs text-slate-400 mb-1">Brand</label>
        <input
          type="text" value={local.brand}
          onChange={e => update('brand', e.target.value)}
          placeholder="e.g. Samsung"
          className="w-full px-3 py-2 rounded-lg bg-slate-700 border border-slate-600 text-white text-sm focus:outline-none focus:border-violet-500"
        />
      </div>

      {/* Sort */}
      <div>
        <label className="block text-xs text-slate-400 mb-1">Sort By</label>
        <select value={local.sortBy} onChange={e => update('sortBy', e.target.value)}
          className="w-full px-3 py-2 rounded-lg bg-slate-700 border border-slate-600 text-white text-sm focus:outline-none focus:border-violet-500">
          {SORT_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </div>

      {/* Apply */}
      <div className="col-span-full flex justify-end gap-2 pt-1">
        <button onClick={() => {
          const reset = { minPrice: '', maxPrice: '', category: '', brand: '', sortBy: '' }
          setLocal(reset); onChange(reset)
        }} className="px-4 py-2 rounded-lg text-sm text-slate-400 hover:text-white bg-slate-700 hover:bg-slate-600 transition-colors">
          Reset
        </button>
        <button onClick={onApply}
          className="px-5 py-2 rounded-lg text-sm bg-violet-600 hover:bg-violet-500 text-white font-medium transition-colors">
          Apply Filters
        </button>
      </div>
    </div>
  )
}
