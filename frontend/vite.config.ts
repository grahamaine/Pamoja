import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { sendCode } from './api/_sendCode.ts'

/** Serves /api/send-code in `vite dev`, using the same handler as the Vercel function. */
function smsApi(env: Record<string, string>): Plugin {
  return {
    name: 'pamoja-sms-api',
    configureServer(server) {
      server.middlewares.use('/api/send-code', async (req, res) => {
        res.setHeader('Content-Type', 'application/json')
        if (req.method !== 'POST') { res.statusCode = 405; res.end('{"ok":false,"error":"POST only."}'); return }
        let raw = ''
        for await (const chunk of req) raw += chunk
        let input: unknown
        try { input = JSON.parse(raw) } catch { input = null }
        const { status, body } = await sendCode(input, env)
        res.statusCode = status
        res.end(JSON.stringify(body))
      })
    },
  }
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), smsApi(loadEnv(mode, process.cwd(), ''))],
  define: { global: 'globalThis' },
}))
