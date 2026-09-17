/**
 * Fetches the latest status of the 6 form-check-* Browser Checks from the
 * Checkly Public API and prints a summary table:
 *   sitio | estado | última corrida | posible causa (si falló)
 *
 * Endpoints used (per https://www.checklyhq.com/docs/api-reference/overview/,
 * verified against the current OpenAPI spec at api.checklyhq.com/openapi.json):
 *   - GET /v1/checks              (list checks, filtered by tag)
 *   - GET /v1/check-statuses      (current pass/fail status per check)
 *   - GET /v2/check-results/{id}  (latest raw result, to extract failure reason)
 *
 * Usage: npx tsx scripts/status-report.ts
 * Requires CHECKLY_API_KEY and CHECKLY_ACCOUNT_ID in the environment (.env).
 */
import 'dotenv/config'

const API_BASE = 'https://api.checklyhq.com'
const API_KEY = process.env.CHECKLY_API_KEY
const ACCOUNT_ID = process.env.CHECKLY_ACCOUNT_ID

if (!API_KEY || !ACCOUNT_ID) {
  console.error('ERROR: falta CHECKLY_API_KEY o CHECKLY_ACCOUNT_ID en el entorno (.env).')
  process.exit(1)
}

const headers = {
  Authorization: `Bearer ${API_KEY}`,
  'x-checkly-account': ACCOUNT_ID as string,
}

type Check = { id: string; name: string; tags?: string[] }
type CheckStatus = {
  checkId: string
  name: string
  hasFailures: boolean
  hasErrors: boolean
  isDegraded: boolean
  updated_at?: string
  lastCheckRunId?: string
}

async function apiGet<T>(path: string): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, { headers })
  if (!res.ok) {
    throw new Error(`GET ${path} -> ${res.status} ${res.statusText}: ${await res.text()}`)
  }
  return res.json() as Promise<T>
}

/**
 * Classifies a failure reason string (or raw result JSON) into one of the
 * three categories used by our checks, matching the error prefixes thrown
 * in __checks__/helpers/form-check-utils.ts.
 */
function classifyFailure(raw: string): string {
  if (/POSIBLE_BLOQUEO_DE_WAF/i.test(raw)) return 'Posible bloqueo de WAF/anti-bot (no reCAPTCHA)'
  if (/POSIBLE_BLOQUEO_RECAPTCHA/i.test(raw)) return 'Posible bloqueo de reCAPTCHA v3'
  if (/FALLO_REAL_DE_FORMULARIO/i.test(raw)) return 'Fallo real de formulario'
  return 'Fallo sin clasificar - revisar manualmente'
}

async function getLatestFailureReason(checkId: string): Promise<string | null> {
  try {
    const results = await apiGet<any[]>(`/v2/check-results/${checkId}?limit=1&resultType=FINAL`)
    if (!results || results.length === 0) return null
    const raw = JSON.stringify(results[0])
    return classifyFailure(raw)
  } catch (err) {
    return `No se pudo obtener el detalle del resultado: ${(err as Error).message}`
  }
}

async function main() {
  const checksResponse = await apiGet<{ data?: Check[] } | Check[]>('/v1/checks?limit=100&tag=contact-form')
  const checks: Check[] = Array.isArray(checksResponse) ? checksResponse : checksResponse.data ?? []

  if (checks.length === 0) {
    console.log('No se encontraron checks con el tag "contact-form". ¿Ya se desplegaron con `npx checkly deploy`?')
    return
  }

  const statusesResponse = await apiGet<{ data?: CheckStatus[] } | CheckStatus[]>('/v1/check-statuses?limit=100')
  const statuses: CheckStatus[] = Array.isArray(statusesResponse) ? statusesResponse : statusesResponse.data ?? []
  const statusByCheckId = new Map(statuses.map((s) => [s.checkId, s]))

  const rows: { site: string; status: string; lastRun: string; cause: string }[] = []

  for (const check of checks) {
    const status = statusByCheckId.get(check.id)
    const site = check.name
    const state = !status ? 'SIN DATOS (aún no ha corrido)' : status.hasFailures || status.isDegraded ? 'FALLO' : 'OK'
    const lastRun = status?.updated_at ?? 'N/A'
    let cause = '-'

    if (status?.hasFailures) {
      cause = (await getLatestFailureReason(check.id)) ?? 'No se pudo determinar la causa'
    }

    rows.push({ site, status: state, lastRun, cause })
  }

  console.log('\nResumen de estado de los checks de formulario de contacto:\n')
  console.log('| Sitio | Estado | Última corrida | Posible causa si falló |')
  console.log('|---|---|---|---|')
  for (const row of rows) {
    console.log(`| ${row.site} | ${row.status} | ${row.lastRun} | ${row.cause} |`)
  }
  console.log('')
}

main().catch((err) => {
  console.error('Error ejecutando el reporte:', err)
  process.exit(1)
})
