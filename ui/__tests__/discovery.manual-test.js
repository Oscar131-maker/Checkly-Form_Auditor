// Manual, throwaway verification for ui/discovery.js pure-function logic.
// Run with: node ui/__tests__/discovery.manual-test.js
// Fully offline: no network calls, safe to run anywhere/anytime.

const assert = require('assert')
const {
  parseSitemapXml,
  htmlHasForm,
  isPrivateAddress,
  normalizeOrigin,
  mapLimit,
} = require('../discovery')

let failures = 0
function check(name, fn) {
  try {
    fn()
    console.log('OK:', name)
  } catch (err) {
    failures++
    console.error('FAIL:', name, '-', err.message)
  }
}

// --- parseSitemapXml --------------------------------------------------------

check('parses a plain urlset sitemap', () => {
  const xml = `<?xml version="1.0"?>
    <urlset>
      <url><loc>https://example.com/</loc></url>
      <url><loc>https://example.com/contacto/</loc></url>
    </urlset>`
  const { isIndex, locs } = parseSitemapXml(xml)
  assert.strictEqual(isIndex, false)
  assert.deepStrictEqual(locs, ['https://example.com/', 'https://example.com/contacto/'])
})

check('detects a sitemap index and its nested <loc> entries', () => {
  const xml = `<sitemapindex>
      <sitemap><loc>https://example.com/sitemap-pages.xml</loc></sitemap>
      <sitemap><loc>https://example.com/sitemap-posts.xml</loc></sitemap>
    </sitemapindex>`
  const { isIndex, locs } = parseSitemapXml(xml)
  assert.strictEqual(isIndex, true)
  assert.strictEqual(locs.length, 2)
})

check('decodes XML entities inside <loc>', () => {
  const xml = '<urlset><url><loc>https://example.com/?a=1&amp;b=2</loc></url></urlset>'
  const { locs } = parseSitemapXml(xml)
  assert.strictEqual(locs[0], 'https://example.com/?a=1&b=2')
})

check('returns no locs for malformed/empty XML', () => {
  const { locs } = parseSitemapXml('<not-a-sitemap></not-a-sitemap>')
  assert.strictEqual(locs.length, 0)
})

// --- htmlHasForm -------------------------------------------------------------

check('detects a simple <form> tag', () => {
  assert.strictEqual(htmlHasForm('<html><body><form action="/x"></form></body></html>'), true)
})

check('detects uppercase <FORM> tag', () => {
  assert.strictEqual(htmlHasForm('<FORM></FORM>'), true)
})

check('returns false when there is no form', () => {
  assert.strictEqual(htmlHasForm('<html><body><p>No forms here</p></body></html>'), false)
})

check('ignores forms inside HTML comments', () => {
  assert.strictEqual(htmlHasForm('<!-- <form action="/x"></form> --><p>hi</p>'), false)
})

check('returns false for empty/null input', () => {
  assert.strictEqual(htmlHasForm(''), false)
  assert.strictEqual(htmlHasForm(null), false)
})

// --- isPrivateAddress (SSRF guard) -------------------------------------------

check('flags loopback, private and link-local IPv4 ranges', () => {
  assert.strictEqual(isPrivateAddress('127.0.0.1'), true)
  assert.strictEqual(isPrivateAddress('10.0.0.5'), true)
  assert.strictEqual(isPrivateAddress('192.168.1.1'), true)
  assert.strictEqual(isPrivateAddress('172.16.0.1'), true)
  assert.strictEqual(isPrivateAddress('172.31.255.255'), true)
  assert.strictEqual(isPrivateAddress('169.254.169.254'), true) // cloud metadata endpoint
})

check('allows public IPv4 addresses', () => {
  assert.strictEqual(isPrivateAddress('8.8.8.8'), false)
  assert.strictEqual(isPrivateAddress('172.32.0.1'), false) // just outside the 172.16/12 block
})

check('flags IPv6 loopback and unique-local ranges', () => {
  assert.strictEqual(isPrivateAddress('::1'), true)
  assert.strictEqual(isPrivateAddress('fe80::1'), true)
  assert.strictEqual(isPrivateAddress('fd00::1'), true)
})

// --- normalizeOrigin ----------------------------------------------------------

check('adds https:// when the scheme is missing', () => {
  assert.strictEqual(normalizeOrigin('example.com'), 'https://example.com')
})

check('preserves an explicit http:// scheme', () => {
  assert.strictEqual(normalizeOrigin('http://example.com/some/path'), 'http://example.com')
})

check('strips path/query, keeping only the origin', () => {
  assert.strictEqual(normalizeOrigin('https://example.com/a/b?x=1'), 'https://example.com')
})

check('throws on empty input', () => {
  assert.throws(() => normalizeOrigin(''))
})

// --- mapLimit (async; awaited properly below, not via the sync `check` helper) ---

Promise.resolve().then(async () => {
  let asyncFailures = 0

  try {
    const results = await mapLimit([50, 10, 30, 5, 20], 2, async (ms) => {
      await new Promise((resolve) => setTimeout(resolve, ms))
      return ms
    })
    assert.deepStrictEqual(results, [50, 10, 30, 5, 20])
    console.log('OK (async): mapLimit preserves order')
  } catch (err) {
    asyncFailures++
    console.error('FAIL (async): mapLimit preserves order -', err.message)
  }

  try {
    let active = 0
    let maxActive = 0
    await mapLimit(Array.from({ length: 12 }, (_, i) => i), 3, async () => {
      active++
      maxActive = Math.max(maxActive, active)
      await new Promise((resolve) => setTimeout(resolve, 10))
      active--
    })
    assert.ok(maxActive <= 3, `expected max 3 concurrent, got ${maxActive}`)
    console.log('OK (async): mapLimit respects concurrency limit')
  } catch (err) {
    asyncFailures++
    console.error('FAIL (async): mapLimit respects concurrency limit -', err.message)
  }

  try {
    await assert.rejects(
      mapLimit([1, 2, 3], 2, async (n) => {
        if (n === 2) throw new Error('boom')
        return n
      }),
    )
    console.log('OK (async): mapLimit propagates per-item errors')
  } catch (err) {
    asyncFailures++
    console.error('FAIL (async): mapLimit propagates per-item errors -', err.message)
  }

  const total = failures + asyncFailures
  console.log(total === 0 ? '\nAll assertions passed.' : `\n${total} assertion(s) FAILED.`)
  process.exit(total === 0 ? 0 : 1)
})
