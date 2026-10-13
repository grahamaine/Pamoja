import { useEffect, useState } from 'react'
import './Splash.css'

const KEY = 'pamoja:splash-seen'
const seen = () => { try { return sessionStorage.getItem(KEY) === '1' } catch { return false } }

/** Full-screen intro shown once per browser session. */
export function Splash() {
  const [phase, setPhase] = useState<'show' | 'out' | 'gone'>(seen() ? 'gone' : 'show')

  useEffect(() => {
    if (phase !== 'show') return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const t1 = setTimeout(() => setPhase('out'), reduce ? 600 : 2200)
    const t2 = setTimeout(() => { setPhase('gone'); try { sessionStorage.setItem(KEY, '1') } catch { /* private mode */ } }, reduce ? 800 : 2900)
    return () => { clearTimeout(t1); clearTimeout(t2) }
  }, [phase])

  if (phase === 'gone') return null
  return (
    <div className={`splash ${phase === 'out' ? 'splash-out' : ''}`} role="presentation" onClick={() => setPhase('out')}>
      <div className="splash-glow" />
      <img className="splash-logo" src="/splash-logo.png" alt="Pamoja — Services & Suppliers, East Africa" />
      <div className="splash-bar"><i /></div>
    </div>
  )
}
