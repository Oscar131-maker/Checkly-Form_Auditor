import * as fs from 'fs'
import * as path from 'path'
import { PublicClientApplication, ICachePlugin, TokenCacheContext, AccountInfo } from '@azure/msal-node'

/**
 * Delegated-permission auth against Microsoft Graph for a single mailbox
 * (tecnicoweb@prismalia.com), using the Device Code flow against a
 * well-known, first-party Microsoft public client ID ("Microsoft Graph
 * Command Line Tools"). This deliberately avoids requiring an Azure AD
 * app registration or tenant-admin consent: the user just signs in with
 * their normal mailbox credentials once, in a browser, and grants the
 * (low-risk, read-only, "access my own mailbox") Mail.Read permission to
 * this Microsoft-published app.
 *
 * After the first interactive login, the resulting refresh token is
 * persisted to a local JSON cache file (path below, gitignored) so every
 * subsequent run acquires a fresh access token SILENTLY — no more
 * interactive prompts until the refresh token itself expires (Microsoft's
 * default inactivity window is ~90 days; any successful silent refresh
 * resets that clock).
 */

// "Microsoft Graph Command Line Tools" - Microsoft first-party multi-tenant
// public client, pre-consented in virtually all tenants for delegated
// Graph scopes like Mail.Read. No app registration needed.
const CLIENT_ID = '14d82eec-204b-4c2f-b7e8-296a70dab67e'
const AUTHORITY = 'https://login.microsoftonline.com/common'
const SCOPES = ['Mail.Read']

const CACHE_PATH = process.env.GRAPH_TOKEN_CACHE_PATH ?? path.join(__dirname, '..', 'graph-token-cache.json')

function createCachePlugin(cachePath: string): ICachePlugin {
  return {
    beforeCacheAccess: async (cacheContext: TokenCacheContext) => {
      if (fs.existsSync(cachePath)) {
        cacheContext.tokenCache.deserialize(fs.readFileSync(cachePath, 'utf-8'))
      }
    },
    afterCacheAccess: async (cacheContext: TokenCacheContext) => {
      if (cacheContext.cacheHasChanged) {
        fs.writeFileSync(cachePath, cacheContext.tokenCache.serialize(), 'utf-8')
      }
    },
  }
}

let pcaInstance: PublicClientApplication | null = null

function getPca(): PublicClientApplication {
  if (!pcaInstance) {
    pcaInstance = new PublicClientApplication({
      auth: { clientId: CLIENT_ID, authority: AUTHORITY },
      cache: { cachePlugin: createCachePlugin(CACHE_PATH) },
    })
  }
  return pcaInstance
}

async function acquireTokenSilentIfPossible(): Promise<string | null> {
  const pca = getPca()
  const accounts: AccountInfo[] = await pca.getTokenCache().getAllAccounts()
  if (accounts.length === 0) {
    return null
  }
  try {
    const result = await pca.acquireTokenSilent({ account: accounts[0], scopes: SCOPES })
    return result?.accessToken ?? null
  } catch {
    return null
  }
}

/**
 * Interactive device-code login. Prints a short code + verification URL to
 * the console; the user opens the URL, enters the code, and signs in with
 * tecnicoweb@prismalia.com. Resolves once login completes and the token
 * (+ refresh token) has been cached to disk.
 */
export async function loginInteractive(): Promise<string> {
  const pca = getPca()
  const result = await pca.acquireTokenByDeviceCode({
    scopes: SCOPES,
    deviceCodeCallback: (response) => {
      console.log('\n=== Inicio de sesión requerido ===')
      console.log(response.message)
      console.log('===================================\n')
    },
  })
  if (!result?.accessToken) {
    throw new Error('No se obtuvo un access token tras el login interactivo.')
  }
  return result.accessToken
}

/**
 * Main entry point for scripts that need a Graph access token. Tries a
 * silent refresh first (the normal path for every run after the first);
 * falls back to the interactive device-code flow only if there is no
 * cached session yet (or it has expired/been revoked).
 */
export async function getGraphAccessToken(): Promise<string> {
  const silent = await acquireTokenSilentIfPossible()
  if (silent) {
    return silent
  }
  console.log('No hay una sesión válida en caché — se requiere iniciar sesión interactivamente.')
  return loginInteractive()
}
