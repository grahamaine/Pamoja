import { useMemo } from 'react'
import { AnchorProvider, BN, Program } from '@anchor-lang/core'
import { useAnchorWallet, useConnection, useWallet } from '@solana/wallet-adapter-react'
import { Keypair, PublicKey, SystemProgram, Transaction } from '@solana/web3.js'
import {
  MINT_SIZE, TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction,
  createInitializeMintInstruction, createMintToInstruction, getAssociatedTokenAddressSync,
  getMinimumBalanceForRentExemptMint,
} from '@solana/spl-token'
import idl from './idl/counter_program.json'
import type { CounterProgram } from './idl/counter_program'

export type JobStatus = 'created' | 'funded' | 'released' | 'cancelled' | 'refunded'
export type JobView = {
  pubkey: PublicKey
  customer: PublicKey
  provider: PublicKey
  mint: PublicKey
  amount: number // whole tokens (6 decimals)
  deadline: number
  jobId: BN
  status: JobStatus
}

export const DECIMALS = 6
const enc = new TextEncoder()
const codeKey = (job: string) => `pamoja:code:${job}`
const MINT_KEY = 'pamoja:demo-mint'

export const saveCode = (job: string, code: string) => { try { localStorage.setItem(codeKey(job), code) } catch { /* private mode */ } }
export const loadCode = (job: string) => { try { return localStorage.getItem(codeKey(job)) } catch { return null } }

async function sha256(text: string): Promise<number[]> {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text))))
}

export function useEscrow() {
  const { connection } = useConnection()
  const wallet = useAnchorWallet()
  const { signMessage } = useWallet()

  return useMemo(() => {
    if (!wallet) return null
    const provider = new AnchorProvider(connection, wallet, { commitment: 'confirmed' })
    const program = new Program<CounterProgram>(idl as CounterProgram, provider)
    const me = wallet.publicKey

    const jobPda = (customer: PublicKey, id: BN) =>
      PublicKey.findProgramAddressSync([enc.encode('job'), customer.toBytes(), id.toArrayLike(Buffer, 'le', 8)], program.programId)[0]
    const vaultPda = (job: PublicKey) =>
      PublicKey.findProgramAddressSync([enc.encode('vault'), job.toBytes()], program.programId)[0]

    const toView = (pubkey: PublicKey, a: Awaited<ReturnType<typeof program.account.job.fetch>>): JobView => ({
      pubkey, customer: a.customer, provider: a.provider, mint: a.mint,
      amount: a.amount.toNumber() / 10 ** DECIMALS, deadline: a.deadline.toNumber(), jobId: a.jobId,
      status: Object.keys(a.status)[0] as JobStatus,
    })

    const listJobs = async () => {
      const [asCustomer, asProvider] = await Promise.all([
        program.account.job.all([{ memcmp: { offset: 8, bytes: me.toBase58() } }]),
        program.account.job.all([{ memcmp: { offset: 8 + 32, bytes: me.toBase58() } }]),
      ])
      const seen = new Set<string>()
      const out: JobView[] = []
      for (const j of [...asCustomer, ...asProvider]) {
        const k = j.publicKey.toBase58()
        if (!seen.has(k)) { seen.add(k); out.push(toView(j.publicKey, j.account)) }
      }
      return out.sort((a, b) => b.jobId.cmp(a.jobId))
    }

    /** Creates a demo stablecoin mint owned by the user and mints them `tokens` of it. */
    const getDemoTokens = async (tokens = 100) => {
      let mint: PublicKey
      const stored = (() => { try { return localStorage.getItem(MINT_KEY) } catch { return null } })()
      const tx = new Transaction()
      const signers: Keypair[] = []
      if (stored) {
        mint = new PublicKey(stored)
      } else {
        const kp = Keypair.generate()
        mint = kp.publicKey
        signers.push(kp)
        tx.add(
          SystemProgram.createAccount({
            fromPubkey: me, newAccountPubkey: mint, space: MINT_SIZE,
            lamports: await getMinimumBalanceForRentExemptMint(connection), programId: TOKEN_PROGRAM_ID,
          }),
          createInitializeMintInstruction(mint, DECIMALS, me, null),
        )
      }
      const ata = getAssociatedTokenAddressSync(mint, me)
      tx.add(
        createAssociatedTokenAccountIdempotentInstruction(me, ata, me, mint),
        createMintToInstruction(mint, ata, me, tokens * 10 ** DECIMALS),
      )
      await provider.sendAndConfirm(tx, signers)
      try { localStorage.setItem(MINT_KEY, mint.toBase58()) } catch { /* private mode */ }
      return mint
    }

    const demoBalance = async () => {
      const stored = (() => { try { return localStorage.getItem(MINT_KEY) } catch { return null } })()
      if (!stored) return { mint: null as PublicKey | null, balance: 0 }
      const mint = new PublicKey(stored)
      try {
        const r = await connection.getTokenAccountBalance(getAssociatedTokenAddressSync(mint, me))
        return { mint, balance: r.value.uiAmount ?? 0 }
      } catch { return { mint, balance: 0 } }
    }

    const createJob = async (providerKey: PublicKey, mint: PublicKey, amount: number, deadlineSecs: number) => {
      const id = new BN(Date.now())
      const code = String(Math.floor(1000 + Math.random() * 9000))
      const job = jobPda(me, id)
      await program.methods
        .createJob(id, providerKey, mint, new BN(Math.round(amount * 10 ** DECIMALS)), await sha256(code), new BN(deadlineSecs))
        .accounts({ customer: me } as never).rpc()
      saveCode(job.toBase58(), code)
      return { job, code }
    }

    const fund = (j: JobView) =>
      program.methods.fundJob().accounts({
        customer: me, job: j.pubkey, mint: j.mint,
        customerToken: getAssociatedTokenAddressSync(j.mint, me), vault: vaultPda(j.pubkey),
      } as never).rpc()

    const release = (j: JobView, code: string) =>
      program.methods.release(code).accounts({
        provider: me, job: j.pubkey, mint: j.mint, vault: vaultPda(j.pubkey),
        providerToken: getAssociatedTokenAddressSync(j.mint, me),
      } as never)
        .preInstructions([createAssociatedTokenAccountIdempotentInstruction(me, getAssociatedTokenAddressSync(j.mint, me), me, j.mint)])
        .rpc()

    const cancel = (j: JobView) =>
      program.methods.cancel().accounts({ customer: me, job: j.pubkey } as never).rpc()

    const refund = (j: JobView) =>
      program.methods.refund().accounts({
        customer: me, job: j.pubkey, mint: j.mint, vault: vaultPda(j.pubkey),
        customerToken: getAssociatedTokenAddressSync(j.mint, me),
      } as never).rpc()

    /** Asks the server to text the job's confirmation code to the customer's phone. */
    const textCode = async (j: JobView, phone: string) => {
      const code = loadCode(j.pubkey.toBase58())
      if (!code) throw new Error('This browser does not have the code for this job.')
      if (!signMessage) throw new Error('This wallet cannot sign messages, so it cannot request an SMS.')
      const ts = Math.floor(Date.now() / 1000)
      const sig = await signMessage(enc.encode(`pamoja-sms:${j.pubkey.toBase58()}:${ts}`))
      const res = await fetch('/api/send-code', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ job: j.pubkey.toBase58(), phone, code, ts, signature: btoa(String.fromCharCode(...sig)) }),
      })
      const data = await res.json().catch(() => ({ error: 'Unexpected server response.' }))
      if (!res.ok) throw new Error(data.error ?? 'Could not send SMS.')
    }

    return { me, textCode, listJobs, getDemoTokens, demoBalance, createJob, fund, release, cancel, refund }
  }, [connection, wallet, signMessage])
}
