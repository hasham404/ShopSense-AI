import { createContext, useContext, useState, useEffect } from 'react'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [token, setToken] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const t = localStorage.getItem('shopsense_token')
    const u = localStorage.getItem('shopsense_user')
    if (t && u) {
      // Validate token against server — auto-logout if expired or invalid
      fetch('/api/profile', {
        headers: { Authorization: `Bearer ${t}` },
      })
        .then(res => {
          if (res.ok) {
            setToken(t)
            setUser(JSON.parse(u))
          } else {
            // Token is invalid or expired — clear everything
            localStorage.removeItem('shopsense_token')
            localStorage.removeItem('shopsense_user')
          }
        })
        .catch(() => {
          // Server unreachable — still load from localStorage so UI works offline
          try { setToken(t); setUser(JSON.parse(u)) } catch {}
        })
        .finally(() => setLoading(false))
    } else {
      setLoading(false)
    }
  }, [])

  function login(tokenVal, userVal) {
    setToken(tokenVal)
    setUser(userVal)
    localStorage.setItem('shopsense_token', tokenVal)
    localStorage.setItem('shopsense_user', JSON.stringify(userVal))
  }

  function logout() {
    setToken(null)
    setUser(null)
    localStorage.removeItem('shopsense_token')
    localStorage.removeItem('shopsense_user')
  }

  return (
    <AuthContext.Provider value={{ user, token, login, logout, loading }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  return useContext(AuthContext)
}
