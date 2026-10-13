import type { IncomingMessage, ServerResponse } from 'node:http'
import { sendCode } from './_sendCode.ts'

// Vercel serverless entry point: POST /api/send-code
export default async function handler(req: IncomingMessage & { body?: unknown }, res: ServerResponse) {
  res.setHeader('Content-Type', 'application/json')
  if (req.method !== 'POST') { res.statusCode = 405; res.end('{"ok":false,"error":"POST only."}'); return }
  const { status, body } = await sendCode(req.body, process.env)
  res.statusCode = status
  res.end(JSON.stringify(body))
}
