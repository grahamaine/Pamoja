import { createHash } from 'node:crypto'
import { BorshAccountsCoder } from '@anchor-lang/core'
import { Connection, PublicKey, clusterApiUrl } from '@solana/web3.js'
import nacl from 'tweetnacl'
import idl from '../src/idl/counter_program.json' with { type: 'json' }

export type Env = Record<string, string | undefined>
export type Result = { status: number; body: { ok: boolean; error?: string } }

const MAX_AGE_SECS = 300
const COOLDOWN_MS = 60_000
const lastSent = new Map<string, number>() // best-effort per-instance limit; swap for Redis when deployed at scale

const fail = (status: number, error: string): Result => ({ status, body: { ok: false, error } })

/**
 * Texts a funded job's confirmation code to the customer.
 * The request must carry a wallet signature from the job's customer, and the code
 * must match the hash stored on-chain, so this can't be used to send arbitrary SMS.
 */
export async function sendCode(input: unknown, env: Env): Promise<Result> {
  const { job, phone, code, ts, signature } = (input ?? {}) as Record<string, unknown>
  if (typeof job !== 'string' || typeof phone !== 'string' || typeof code !== 'string'
    || typeof ts !== 'number' || typeof signature !== 'string') return fail(400, 'Missing or invalid fields.')
  if (!/^\+\d{9,15}$/.test(phone)) return fail(400, 'Phone number must be in international format, e.g. +256700000000.')
  if (!/^\d{4,6}$/.test(code)) return fail(400, 'Invalid code.')
  if (Math.abs(Date.now() / 1000 - ts) > MAX_AGE_SECS) return fail(400, 'Request expired. Try again.')

  const apiKey = env.AT_API_KEY
  if (!apiKey) return fail(500, 'SMS is not configured on the server.')

  let jobKey: PublicKey
  try { jobKey = new PublicKey(job) } catch { return fail(400, 'Invalid job address.') }

  const cluster = env.SOLANA_RPC_URL ?? clusterApiUrl('devnet')
  const info = await new Connection(cluster, 'confirmed').getAccountInfo(jobKey)
  if (!info || info.owner.toBase58() !== (idl as { address: string }).address) return fail(404, 'Job not found.')

  const acct = new BorshAccountsCoder(idl as never).decode('Job', info.data) as {
    customer: PublicKey; code_hash: number[]; status: Record<string, unknown>
  }
  if (!('funded' in acct.status)) return fail(409, 'Job is not funded.')

  const message = new TextEncoder().encode(`pamoja-sms:${job}:${ts}`)
  const sigOk = nacl.sign.detached.verify(message, Buffer.from(signature, 'base64'), acct.customer.toBytes())
  if (!sigOk) return fail(401, 'Signature does not match the job customer.')

  const hash = createHash('sha256').update(code).digest()
  if (!hash.equals(Buffer.from(acct.code_hash))) return fail(400, 'Code does not match this job.')

  const now = Date.now()
  if (now - (lastSent.get(job) ?? 0) < COOLDOWN_MS) return fail(429, 'A code was just sent. Wait a minute before retrying.')
  lastSent.set(job, now)

  const sandbox = (env.AT_USERNAME ?? 'sandbox') === 'sandbox'
  const res = await fetch(`https://api${sandbox ? '.sandbox' : ''}.africastalking.com/version1/messaging`, {
    method: 'POST',
    headers: { apiKey, Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      username: env.AT_USERNAME ?? 'sandbox',
      to: phone,
      message: `Pamoja: your confirmation code is ${code}. Give it to the provider only when the service is done.`,
      ...(env.AT_SENDER_ID ? { from: env.AT_SENDER_ID } : {}),
    }),
  })
  const data = await res.json().catch(() => null) as { SMSMessageData?: { Recipients?: { status: string }[] } } | null
  const status = data?.SMSMessageData?.Recipients?.[0]?.status
  if (!res.ok || (status && status !== 'Success')) {
    lastSent.delete(job)
    return fail(502, `SMS provider error${status ? `: ${status}` : ''}.`)
  }
  return { status: 200, body: { ok: true } }
}
