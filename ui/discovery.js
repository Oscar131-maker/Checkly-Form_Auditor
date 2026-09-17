// Automatic form-URL discovery: given a domain, fetch its sitemap(s), then
// download each page's HTML (in bounded, concurrent batches) to detect
// which pages contain a <form>. All network access goes through
// `safeFetch`, which blocks requests (including redirect hops) to
// private/loopback/link-local addresses to prevent SSRF, since the target
// domain is fully user-supplied.

const dns = require('dns').promises
const net = require('net')

const USER_AGENT = 'Checkly-Checker-UI-FormDiscovery/1.0 (+internal QA tool)'
const FETCH_TIMEOUT_MS = 8000
const MAX_HTML_BYTES = 1.5 * 1024 * 1024
const MAX_SITEMAP_BYTES = 5 * 1024 * 1024
const MAX_ROBOTS_BYTES = 200 * 1024
const MAX_SITEMAP_URLS = 250
const MAX_SITEMAP_DEPTH = 3
const MAX_REDIRECTS = 5
const DEFAULT_CONCURRENCY = 6

function isPrivateAddress(ip) {
  const version = net.isIP(ip)
  if (version === 4) {
    const [a, b] = ip.split('.').map(Number)
    if (a === 10) return true
    if (a === 127) return true
    if (a === 0) return true
    if (a === 169 && b === 254) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    return false
  }
  if (version === 6) {
    const lower = ip.toLowerCase()
    if (lower === '::1' || lower === '::') return true
    if (lower.startsWith('fe80')) return true // link-local
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true // unique local
    if (lower.startsWith('::ffff:')) {
      const v4 = lower.split(':').pop()
      if (net.isIP(v4) === 4) return isPrivateAddress(v4)
    }
    return false
  }
  // Not a valid IP literal at all -> treat as unsafe rather than guess.
  return true
}

function normalizeOrigin(input) {
  let value = String(input || '').trim()
  if (!value) throw new Error('Debes indicar un dominio')
  if (!/^https?:\/\//i.test(value)) value = `https://${value}`
  const parsed = new URL(value)
  return `${parsed.protocol}//${parsed.host}`
}

async function assertPublicHttpUrl(urlString) {
  let parsed
  try {
    parsed = new URL(urlString)
  } catch {
    throw new Error(`URL inválida: ${urlString}`)
  }
  if (!/^https?:$/.test(parsed.protocol)) {
    throw new Error('Solo se permiten URLs http/https')
  }
  if (parsed.hostname.toLowerCase() === 'localhost') {
    throw new Error('No se permiten dominios locales')
  }
  let addresses
  try {
    addresses = await dns.lookup(parsed.hostname, { all: true })
  } catch {
    throw new Error(`No se pudo resolver el dominio: ${parsed.hostname}`)
  }
  if (!addresses.length) {
    throw new Error(`No se pudo resolver el dominio: ${parsed.hostname}`)
  }
  if (addresses.some((a) => isPrivateAddress(a.address))) {
    throw new Error('El dominio resuelve a una dirección de red privada/local, no permitido')
  }
  return parsed
}

async function readBodyWithLimit(res, maxBytes) {
  const reader = res.body && typeof res.body.getReader === 'function' ? res.body.getReader() : null
  if (!reader) return res.text()

  const decoder = new TextDecoder()
  let received = 0
  let text = ''
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    received += value.length
    text += decoder.decode(value, { stream: true })
    if (received >= maxBytes) {
      await reader.cancel().catch(() => {})
      break
    }
  }
  return text
}

/**
 * Fetches a URL while validating every hop (including redirects) against
 * `assertPublicHttpUrl`, and caps the amount of body read into memory.
 */
async function safeFetch(urlString, { timeoutMs = FETCH_TIMEOUT_MS, maxBytes = MAX_HTML_BYTES } = {}) {
  let currentUrl = urlString
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const parsed = await assertPublicHttpUrl(currentUrl)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    let res
    try {
      res = await fetch(parsed.toString(), {
        signal: controller.signal,
        redirect: 'manual',
        headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml,application/xml,*/*' },
      })
    } finally {
      clearTimeout(timer)
    }

    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const location = res.headers.get('location')
      if (!location) throw new Error(`Redirección sin cabecera Location en ${currentUrl}`)
      currentUrl = new URL(location, parsed).toString()
      continue
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} al descargar ${currentUrl}`)
    }
    return readBodyWithLimit(res, maxBytes)
  }
  throw new Error(`Demasiadas redirecciones al descargar ${urlString}`)
}

function decodeXmlEntities(str) {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
}

function parseSitemapXml(xml) {
  const locs = []
  const locRegex = /<loc>\s*([^<\s][^<]*?)\s*<\/loc>/gi
  let match
  while ((match = locRegex.exec(xml)) !== null) {
    locs.push(decodeXmlEntities(match[1].trim()))
  }
  const isIndex = /<sitemapindex[\s>]/i.test(xml)
  return { isIndex, locs }
}

function htmlHasForm(html) {
  if (!html) return false
  const withoutComments = html.replace(/<!--[\s\S]*?-->/g, '')
  return /<form[\s>]/i.test(withoutComments)
}

async function mapLimit(items, limit, iteratee) {
  const results = new Array(items.length)
  let nextIndex = 0

  async function worker() {
    for (;;) {
      const current = nextIndex++
      if (current >= items.length) return
      results[current] = await iteratee(items[current], current)
    }
  }

  const workerCount = Math.max(1, Math.min(limit, items.length))
  await Promise.all(Array.from({ length: workerCount }, worker))
  return results
}

async function findSitemapUrls(domainInput) {
  const origin = normalizeOrigin(domainInput)
  const candidates = [`${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`]

  try {
    const robotsTxt = await safeFetch(`${origin}/robots.txt`, { maxBytes: MAX_ROBOTS_BYTES })
    const declared = [...robotsTxt.matchAll(/^sitemap:\s*(\S+)/gim)].map((m) => m[1])
    candidates.unshift(...declared)
  } catch {
    // robots.txt is optional; a missing/broken one just means we rely on
    // the well-known sitemap.xml locations instead.
  }

  const seenSitemaps = new Set()
  const pageUrls = new Set()

  async function crawlSitemap(sitemapUrl, depth) {
    if (depth > MAX_SITEMAP_DEPTH) return
    if (seenSitemaps.has(sitemapUrl)) return
    seenSitemaps.add(sitemapUrl)
    if (pageUrls.size >= MAX_SITEMAP_URLS) return

    let xml
    try {
      xml = await safeFetch(sitemapUrl, { maxBytes: MAX_SITEMAP_BYTES })
    } catch {
      return
    }

    const { isIndex, locs } = parseSitemapXml(xml)
    if (isIndex) {
      for (const loc of locs) {
        if (pageUrls.size >= MAX_SITEMAP_URLS) break
        // eslint-disable-next-line no-await-in-loop
        await crawlSitemap(loc, depth + 1)
      }
    } else {
      for (const loc of locs) {
        if (pageUrls.size >= MAX_SITEMAP_URLS) break
        pageUrls.add(loc)
      }
    }
  }

  for (const candidate of candidates) {
    if (pageUrls.size >= MAX_SITEMAP_URLS) break
    // eslint-disable-next-line no-await-in-loop
    await crawlSitemap(candidate, 0)
  }

  if (pageUrls.size === 0) {
    return { urls: [`${origin}/`], usedFallback: true }
  }

  return { urls: Array.from(pageUrls).slice(0, MAX_SITEMAP_URLS), usedFallback: false }
}

/**
 * Discovers pages under `domain` (via its sitemap, falling back to just the
 * homepage) and checks each one for a <form>. Reports progress incrementally
 * via `onProgress({ processed, total })` so callers can expose live status.
 */
async function discoverFormUrls(domain, { onProgress, concurrency = DEFAULT_CONCURRENCY } = {}) {
  const origin = normalizeOrigin(domain)
  await assertPublicHttpUrl(origin)

  const { urls, usedFallback } = await findSitemapUrls(domain)
  const total = urls.length
  let processed = 0

  const results = await mapLimit(urls, concurrency, async (pageUrl) => {
    let hasForm = false
    let error = null
    try {
      const html = await safeFetch(pageUrl, { maxBytes: MAX_HTML_BYTES })
      hasForm = htmlHasForm(html)
    } catch (err) {
      error = err.message || String(err)
    } finally {
      processed += 1
      if (onProgress) onProgress({ processed, total })
    }
    return { url: pageUrl, hasForm, error }
  })

  return {
    usedFallback,
    total,
    formsFound: results.filter((r) => r.hasForm).length,
    results,
  }
}

module.exports = {
  discoverFormUrls,
  findSitemapUrls,
  parseSitemapXml,
  htmlHasForm,
  isPrivateAddress,
  assertPublicHttpUrl,
  normalizeOrigin,
  mapLimit,
  MAX_SITEMAP_URLS,
}
