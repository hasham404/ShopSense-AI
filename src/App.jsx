import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider, useAuth } from './context/AuthContext'
import Navbar from './components/Navbar'
import Home from './pages/Home'
import Search from './pages/Search'
import Auth from './pages/Auth'
import History from './pages/History'
import Wishlist from './pages/Wishlist'
import ConversationalSearch from './components/ConversationalSearch'

function ProtectedRoute({ children }) {
  const { user } = useAuth()
  return user ? children : <Navigate to="/auth" replace />
}

function AppRoutes() {
  return (
    <div className="min-h-screen bg-slate-950">
      <Navbar />
      <ConversationalSearch />
      <Routes>
        <Route path="/"         element={<Home />} />
        <Route path="/search"   element={<Search />} />
        <Route path="/auth"     element={<Auth />} />
        <Route path="/history"  element={<ProtectedRoute><History /></ProtectedRoute>} />
        <Route path="/wishlist" element={<ProtectedRoute><Wishlist /></ProtectedRoute>} />
        <Route path="*"         element={<Navigate to="/" replace />} />
      </Routes>
    </div>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </BrowserRouter>
  )
}
