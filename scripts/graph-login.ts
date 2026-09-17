import 'dotenv/config'
import { getGraphAccessToken } from './graph-auth'

/**
 * Run this ONCE to perform the interactive device-code login against
 * tecnicoweb@prismalia.com and cache the resulting refresh token to
 * `graph-token-cache.json` (gitignored). After this succeeds, every other
 * script in this project that calls `getGraphAccessToken()` will acquire
 * fresh tokens silently, with no further prompts.
 *
 * Usage: npx tsx scripts/graph-login.ts
 */
async function main() {
  const token = await getGraphAccessToken()
  console.log('Login exitoso. Access token (primeros 20 caracteres):', token.slice(0, 20) + '...')

  const res = await fetch('https://graph.microsoft.com/v1.0/me', {
    headers: { Authorization: `Bearer ${token}` },
  })
  const me = await res.json()
  console.log('Cuenta autenticada:', JSON.stringify(me, null, 2))
}

main().catch((err) => {
  console.error('Error durante el login:', err)
  process.exit(1)
})
