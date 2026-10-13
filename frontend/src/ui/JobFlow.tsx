import { useCallback, useEffect, useState } from 'react'
import { PublicKey } from '@solana/web3.js'
import { loadCode, useEscrow, type JobView } from '../useEscrow'
import './JobFlow.css'

const STATUS_LABEL: Record<JobView['status'], string> = {
  created: 'Awaiting deposit',
  funded: 'Locked in escrow',
  released: 'Paid out',
  cancelled: 'Cancelled',
  refunded: 'Refunded',
}

export function JobFlow() {
  const escrow = useEscrow()
  const [jobs, setJobs] = useState<JobView[]>([])
  const [bal, setBal] = useState<{ mint: PublicKey | null; balance: number }>({ mint: null, balance: 0 })
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [providerAddr, setProviderAddr] = useState('')
  const [amount, setAmount] = useState('25')
  const [hours, setHours] = useState('24')
  const [phones, setPhones] = useState<Record<string, string>>({})
  const [codes, setCodes] = useState<Record<string, string>>({})

  const refresh = useCallback(async () => {
    if (!escrow) return
    const [j, b] = await Promise.all([escrow.listJobs(), escrow.demoBalance()])
    setJobs(j)
    setBal(b)
  }, [escrow])

  useEffect(() => { refresh().catch(console.error) }, [refresh])

  if (!escrow) {
    return <div className="card flow-empty"><p>Connect your wallet (top right) to create or manage jobs. Use a devnet wallet — no real money.</p></div>
  }
  const me = escrow.me.toBase58()

  const run = async (label: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(label); setMsg(null)
    try { await fn(); setMsg({ kind: 'ok', text: ok }); await refresh() }
    catch (e) { setMsg({ kind: 'err', text: friendly(e) }) }
    finally { setBusy('') }
  }

  const create = (e: React.FormEvent) => {
    e.preventDefault()
    return run('create', async () => {
      if (!bal.mint) throw new Error('Get demo USDC first.')
      const providerKey = new PublicKey(providerAddr.trim())
      const deadline = Math.floor(Date.now() / 1000) + Math.round(Number(hours) * 3600)
      await escrow.createJob(providerKey, bal.mint, Number(amount), deadline)
    }, 'Job created. Now deposit the payment into escrow.')
  }

  const mine = jobs.filter((j) => j.customer.toBase58() === me)
  const forMe = jobs.filter((j) => j.provider.toBase58() === me && j.customer.toBase58() !== me)
  const now = Math.floor(Date.now() / 1000)

  return (
    <div className="flow">
      <div className="card flow-top">
        <div>
          <span className="flow-label">Your wallet</span>
          <code>{me.slice(0, 6)}…{me.slice(-6)}</code>
          <button className="linklike" onClick={() => navigator.clipboard?.writeText(me)}>copy</button>
        </div>
        <div>
          <span className="flow-label">Demo USDC</span>
          <strong>{bal.balance}</strong>
        </div>
        <button className="btn btn-ghost" disabled={!!busy} onClick={() => run('tokens', () => escrow.getDemoTokens(100), 'Added 100 demo USDC to your wallet.')}>
          {busy === 'tokens' ? 'Minting…' : 'Get 100 demo USDC'}
        </button>
      </div>

      {msg && <p className={`flow-msg ${msg.kind}`} role="status">{msg.text}</p>}

      <div className="flow-cols">
        <form className="card flow-form" onSubmit={create}>
          <h3>1 · Book a service (customer)</h3>
          <label>Provider wallet address
            <input value={providerAddr} onChange={(e) => setProviderAddr(e.target.value)} placeholder="Provider's Solana address" required />
          </label>
          <div className="row">
            <label>Price (USDC)<input type="number" min="1" step="any" value={amount} onChange={(e) => setAmount(e.target.value)} required /></label>
            <label>Refund after (hours)<input type="number" min="0.01" step="any" value={hours} onChange={(e) => setHours(e.target.value)} required /></label>
          </div>
          <button className="btn btn-primary" disabled={!!busy}>{busy === 'create' ? 'Creating…' : 'Create job'}</button>
          <small>Tip: to test alone, open a second wallet and paste its address as the provider.</small>
        </form>

        <div className="flow-lists">
          <h3>Your bookings (customer)</h3>
          {mine.length === 0 && <p className="empty">No bookings yet.</p>}
          {mine.map((j) => {
            const code = loadCode(j.pubkey.toBase58())
            const k = j.pubkey.toBase58()
            return (
              <article className="card job" key={k}>
                <header><strong>{j.amount} USDC</strong><span className={`chip chip-${j.status}`}>{STATUS_LABEL[j.status]}</span></header>
                <p className="who">Provider {j.provider.toBase58().slice(0, 6)}…</p>
                {j.status === 'funded' && code && <p className="code">Confirmation code: <b>{code}</b><small>Give it to the provider only when the service is done.</small></p>}
                {j.status === 'funded' && code && (
                  <form className="actions" onSubmit={(e) => { e.preventDefault(); run(k, () => escrow.textCode(j, (phones[k] ?? '').replace(/[\s-]/g, '')), 'Code sent by SMS.') }}>
                    <input type="tel" placeholder="+256700000000" value={phones[k] ?? ''} onChange={(e) => setPhones({ ...phones, [k]: e.target.value })} required />
                    <button className="btn btn-ghost" disabled={!!busy}>Text me the code</button>
                  </form>
                )}
                <div className="actions">
                  {j.status === 'created' && <>
                    <button className="btn btn-primary" disabled={!!busy} onClick={() => run(k, () => escrow.fund(j), 'Deposit locked in escrow.')}>Deposit {j.amount} USDC</button>
                    <button className="btn btn-ghost" disabled={!!busy} onClick={() => run(k, () => escrow.cancel(j), 'Job cancelled.')}>Cancel</button>
                  </>}
                  {j.status === 'funded' && (j.deadline < now
                    ? <button className="btn btn-ghost" disabled={!!busy} onClick={() => run(k, () => escrow.refund(j), 'Refunded to your wallet.')}>Claim refund</button>
                    : <small>Refund available after {new Date(j.deadline * 1000).toLocaleString()}</small>)}
                </div>
              </article>
            )
          })}

          <h3>Jobs for you (provider)</h3>
          {forMe.length === 0 && <p className="empty">No jobs assigned to this wallet.</p>}
          {forMe.map((j) => {
            const k = j.pubkey.toBase58()
            return (
              <article className="card job" key={k}>
                <header><strong>{j.amount} USDC</strong><span className={`chip chip-${j.status}`}>{STATUS_LABEL[j.status]}</span></header>
                <p className="who">Customer {j.customer.toBase58().slice(0, 6)}…</p>
                {j.status === 'funded' && (
                  <form className="actions" onSubmit={(e) => { e.preventDefault(); run(k, () => escrow.release(j, codes[k] ?? ''), 'Paid! The funds are in your wallet.') }}>
                    <input inputMode="numeric" maxLength={6} placeholder="Customer's code" value={codes[k] ?? ''} onChange={(e) => setCodes({ ...codes, [k]: e.target.value })} required />
                    <button className="btn btn-primary" disabled={!!busy}>Release payment</button>
                  </form>
                )}
              </article>
            )
          })}
        </div>
      </div>
    </div>
  )
}

function friendly(e: unknown): string {
  const s = String(e)
  if (s.includes('WrongCode')) return 'That code is not correct.'
  if (s.includes('TooEarly')) return 'The refund deadline has not passed yet.'
  if (s.includes('insufficient funds') || s.includes('0x1')) return 'Not enough balance. Get demo USDC and make sure you have devnet SOL.'
  if (s.includes('User rejected')) return 'You cancelled the request in your wallet.'
  if (s.includes('Invalid public key')) return 'That provider address is not a valid Solana address.'
  return s.length > 200 ? s.slice(0, 200) + '…' : s
}
