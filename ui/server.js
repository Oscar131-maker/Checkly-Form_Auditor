const path = require('path')
require('dotenv').config({ path: path.join(__dirname, '..', '.env') })

const express = require('express')
const helmet = require('helmet')
const cookieSession = require('cookie-session')
const rateLimit = require('express-rate-limit')
const bodyParser = require('body-parser')
const { v4: uuidv4 } = require('uuid')
const fs = require('fs')
const crypto = require('crypto')
const { exec } = require('child_process')
const { promisify } = require('util')

const execAsync = promisify(exec)
const { discoverFormUrls } = require('./discovery')

// --- Required security configuration ---------------------------------------
// Fail fast rather than silently running with insecure defaults (e.g. no
// login, or a predictable session secret). Set these as real environment
// variables (Railway dashboard / local shell / `.env` for local dev).
const AUTH_USERNAME = process.env.AUTH_USERNAME
const AUTH_PASSWORD = process.env.AUTH_PASSWORD
const SESSION_SECRET = process.env.SESSION_SECRET
const IS_PRODUCTION = process.env.NODE_ENV === 'production'

if (!AUTH_USERNAME || !AUTH_PASSWORD || !SESSION_SECRET) {
  console.error(
    'Faltan variables de entorno obligatorias: AUTH_USERNAME, AUTH_PASSWORD y SESSION_SECRET.\n' +
      'Defínelas antes de arrancar el servidor (ver .env.example).',
  )
  process.exit(1)
}
if (SESSION_SECRET.length < 32) {
  console.error('SESSION_SECRET debe tener al menos 32 caracteres. Genera uno con: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"')
  process.exit(1)
}

const app = express()
const PORT = process.env.PORT || 3456
const UI_DIR = path.join(__dirname)
const DATA_DIR = path.join(UI_DIR, 'data')
const DYNAMIC_DIR = path.join(__dirname, '..', '__checks__', 'dynamic')
const TEMPLATES_DIR = path.join(UI_DIR, 'templates')

// Required behind Railway's (or any) reverse proxy so req.ip/req.secure and
// the rate limiter see the real client IP/protocol instead of the proxy's.
app.set('trust proxy', 1)

// --- Security headers (CSP, HSTS, no-sniff, clickjacking, etc.) -----------
// script-src-attr/style-src allow 'unsafe-inline' because the existing UI
// uses inline onclick/onchange handlers and the Tailwind CDN's JIT compiler
// injects inline <style> tags. Tightening this further would require
// removing inline handlers and self-hosting a compiled Tailwind build.
app.use(
  helmet({
    hsts: IS_PRODUCTION,
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", 'https://cdn.tailwindcss.com'],
        scriptSrcAttr: ["'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
    },
  }),
)

// No CORS middleware: the frontend and API are served from the same origin,
// so no cross-origin access is needed. Not sending
// Access-Control-Allow-Origin means browsers block any *other* website from
// reading responses from this API, even if a user is logged in.

app.use(bodyParser.json({ limit: '100kb' }))

app.use(
  cookieSession({
    name: 'checkly_ui_sess',
    keys: [SESSION_SECRET],
    maxAge: 12 * 60 * 60 * 1000,
    httpOnly: true,
    sameSite: 'strict',
    secure: IS_PRODUCTION,
  }),
)

function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(String(a ?? ''))
  const bufB = Buffer.from(String(b ?? ''))
  // Compare fixed-length, zero-padded buffers so the time taken doesn't
  // depend on how many leading characters happen to match or on length,
  // which would otherwise leak information to a timing attacker.
  const len = Math.max(bufA.length, bufB.length, 32)
  const paddedA = Buffer.alloc(len)
  const paddedB = Buffer.alloc(len)
  bufA.copy(paddedA)
  bufB.copy(paddedB)
  return bufA.length === bufB.length && crypto.timingSafeEqual(paddedA, paddedB)
}

function requireAuth(req, res, next) {
  if (req.session && req.session.authenticated) return next()
  return res.status(401).json({ error: 'No autenticado' })
}

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { error: 'Demasiados intentos fallidos. Inténtalo de nuevo en unos minutos.' },
})

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Demasiadas solicitudes. Inténtalo de nuevo en un momento.' },
})
app.use('/api', apiLimiter)

app.post('/api/login', loginLimiter, (req, res) => {
  const { username, password } = req.body || {}
  if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
    return res.status(400).json({ error: 'Usuario y contraseña son obligatorios' })
  }
  const validUser = timingSafeEqualStr(username, AUTH_USERNAME)
  const validPass = timingSafeEqualStr(password, AUTH_PASSWORD)
  if (!validUser || !validPass) {
    return res.status(401).json({ error: 'Credenciales inválidas' })
  }
  req.session.authenticated = true
  res.json({ ok: true })
})

app.post('/api/logout', (req, res) => {
  req.session = null
  res.json({ ok: true })
})

app.get('/api/session', (req, res) => {
  res.json({ authenticated: !!(req.session && req.session.authenticated) })
})

app.get('/api/health', (_req, res) => {
  res.json({ ok: true })
})

// Everything under /api registered from this point on requires a valid
// session (login/logout/session/health above are intentionally public).
app.use('/api', requireAuth)

// Serve the SPA shell only to authenticated sessions; anonymous visitors are
// sent to the login page. login.html/app assets themselves stay public
// (they contain no data — every real API call is protected above).
app.get('/', (req, res, next) => {
  if (!(req.session && req.session.authenticated)) {
    return res.redirect('/login.html')
  }
  next()
})
app.use(express.static(path.join(UI_DIR, 'public')))

const projectsFile = path.join(DATA_DIR, 'projects.json')
const resultsFile = path.join(DATA_DIR, 'results.json')

function readJson(file) {
  try {
    if (!fs.existsSync(file)) return {}
    const raw = fs.readFileSync(file, 'utf-8')
    return raw ? JSON.parse(raw) : {}
  } catch (err) {
    console.error('Error leyendo', file, err)
    return {}
  }
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(data, null, 2))
}

function sanitizeSlug(text) {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
}

function readProjects() {
  return readJson(projectsFile)
}

function writeProjects(projects) {
  writeJson(projectsFile, projects)
}

function readResults() {
  return readJson(resultsFile)
}

function writeResults(results) {
  writeJson(resultsFile, results)
}

function cleanDynamicDir() {
  if (!fs.existsSync(DYNAMIC_DIR)) {
    fs.mkdirSync(DYNAMIC_DIR, { recursive: true })
    return
  }
  fs.readdirSync(DYNAMIC_DIR).forEach((file) => {
    fs.rmSync(path.join(DYNAMIC_DIR, file), { recursive: true, force: true })
  })
}

function generateCheckFiles(project) {
  const specTemplate = fs.readFileSync(path.join(TEMPLATES_DIR, 'dynamic-spec.ts'), 'utf-8')
  const checkTemplate = fs.readFileSync(path.join(TEMPLATES_DIR, 'dynamic-check.ts'), 'utf-8')

  project.urls.forEach((url, index) => {
    const urlObj = new URL(url)
    const slug = `${sanitizeSlug(project.name)}-${sanitizeSlug(urlObj.hostname)}-${index}`
    const checkFileName = `form-check-${slug}.check.ts`
    const specFileName = `form-check-${slug}.spec.ts`

    const checkContent = checkTemplate
      .replace(/\{\{slug\}\}/g, slug)
      .replace(/\{\{name\}\}/g, project.name)
      .replace(/\{\{siteUrl\}\}/g, url)

    const specContent = specTemplate
      .replace(/\{\{slug\}\}/g, slug)
      .replace(/\{\{siteUrl\}\}/g, url)

    fs.writeFileSync(path.join(DYNAMIC_DIR, checkFileName), checkContent)
    fs.writeFileSync(path.join(DYNAMIC_DIR, specFileName), specContent)
  })
}

function stripAnsi(str) {
  // eslint-disable-next-line no-control-regex
  return (str || '').replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '')
}

/**
 * The Checkly CLI's "list" reporter, run with --verbose, prints a detailed
 * block per check (console logs from the Playwright script, assertion
 * errors, stack traces, "View result/trace/video" links) directly to
 * stdout. This extracts that per-check block by name so the UI can show
 * the same diagnostic detail a developer would see on the Checkly
 * dashboard, without requiring anyone to click through to it.
 */
function findNextUnindentedLineStart(output, fromIndex) {
  let idx = fromIndex
  while (idx < output.length) {
    const nextLineEnd = output.indexOf('\n', idx)
    const lineEnd = nextLineEnd === -1 ? output.length : nextLineEnd
    const line = output.slice(idx, lineEnd)
    if (line.trim() !== '' && !/^\s/.test(line)) {
      return idx
    }
    idx = nextLineEnd === -1 ? output.length : nextLineEnd + 1
  }
  return output.length
}

function extractPerCheckLogs(rawOutput, checkNames) {
  const output = stripAnsi(rawOutput)
  const positions = []

  for (const name of checkNames) {
    if (!name) continue
    let searchFrom = 0
    while (searchFrom < output.length) {
      const idx = output.indexOf(name, searchFrom)
      if (idx === -1) break
      const lineStart = output.lastIndexOf('\n', idx) + 1
      const prefix = output.slice(lineStart, idx)
      // A title line looks like "<symbol> <name> (<duration>)" and is not
      // indented, unlike the detail lines that follow it.
      if (/^[^\s]{0,2}\s?$/.test(prefix)) {
        positions.push({ name, start: lineStart })
        break
      }
      searchFrom = idx + name.length
    }
  }

  positions.sort((a, b) => a.start - b.start)
  const logsByName = {}
  positions.forEach((pos, i) => {
    const nextPositionStart = i + 1 < positions.length ? positions[i + 1].start : Infinity
    // A block ends either where the next check's title begins, or at the
    // next unindented line (e.g. the CLI's trailing summary footer),
    // whichever comes first.
    const titleLineEnd = output.indexOf('\n', pos.start)
    const searchFrom = titleLineEnd === -1 ? output.length : titleLineEnd + 1
    const footerStart = findNextUnindentedLineStart(output, searchFrom)
    const end = Math.min(nextPositionStart, footerStart)
    const block = output.slice(pos.start, end).trim()
    if (block) logsByName[pos.name] = block
  })
  return logsByName
}

async function runCheckly(project) {
  const runId = uuidv4()
  const results = readResults()
  const projectResults = {
    projectId: project.id,
    runId,
    status: 'running',
    startedAt: new Date().toISOString(),
    finishedAt: null,
    items: project.urls.map((url) => ({
      url,
      status: 'pending',
      detail: 'En cola',
      error: null,
      duration: null,
    })),
  }
  results[project.id] = projectResults
  writeResults(results)

  try {
    cleanDynamicDir()
    generateCheckFiles(project)

    // --verbose + the "list" reporter make the CLI print a detailed block per
    // check to stdout (console logs from the Playwright script, assertion
    // errors, stack traces) in addition to the machine-readable JSON report.
    const cmd = `npx checkly test --grep "Dynamic Form Check" --reporter json --reporter list --verbose`
    let reportPath = path.join(__dirname, '..', 'checkly-json-report.json')
    if (fs.existsSync(reportPath)) {
      fs.unlinkSync(reportPath)
    }

    let commandOutput = ''
    try {
      const { stdout } = await execAsync(cmd, {
        cwd: path.join(__dirname, '..'),
        timeout: 300000,
        env: { ...process.env },
      })
      commandOutput = stdout || ''
    } catch (execErr) {
      // Checkly returns exit code 1 when checks fail, but the JSON report is still written.
      commandOutput = execErr.stdout || execErr.message || ''
    }

    let checklyReport = null
    try {
      if (fs.existsSync(reportPath)) {
        checklyReport = JSON.parse(fs.readFileSync(reportPath, 'utf-8'))
      }
    } catch (parseErr) {
      console.error('No se pudo parsear JSON de Checkly:', parseErr)
    }

    if (checklyReport && Array.isArray(checklyReport.checks)) {
      const logsByName = extractPerCheckLogs(commandOutput, checklyReport.checks.map((c) => c.name))

      projectResults.items = project.urls.map((url) => {
        const check = checklyReport.checks.find((c) => (c.name && c.name.includes(url)) || (c.filename && c.filename.includes(url)))
        if (!check) {
          return { url, status: 'unknown', detail: 'No se encontró resultado para esta URL', error: null, duration: null, logs: null }
        }
        const hasError = check.result === 'Fail' || check.result === 'FAIL' || !!check.runError
        const duration = check.durationMilliseconds ?? null
        const logs = logsByName[check.name] || null

        if (hasError) {
          const errorMessage = check.runError || `El check falló. Ver detalles en Checkly: ${check.link || checklyReport.link || ''}`
          const cause = classifyError(errorMessage)
          return { url, status: 'fail', detail: cause, error: errorMessage, duration, logs }
        }
        return {
          url,
          status: 'success',
          detail: 'Formulario validado correctamente',
          error: null,
          duration,
          link: check.link || null,
          logs,
        }
      })
    } else {
      projectResults.items = project.urls.map((url) => ({
        url,
        status: 'unknown',
        detail: 'No se pudo parsear el reporte de Checkly. Revisa la consola del servidor.',
        error: commandOutput.slice(-500),
        duration: null,
      }))
    }

    projectResults.status = 'completed'
    projectResults.finishedAt = new Date().toISOString()
  } catch (err) {
    console.error('Error ejecutando Checkly:', err)
    projectResults.status = 'error'
    projectResults.finishedAt = new Date().toISOString()
    projectResults.items = project.urls.map((url) => ({
      url,
      status: 'error',
      detail: 'Error ejecutando el workflow de Checkly',
      error: err.message || String(err),
      duration: null,
    }))
  }

  results[project.id] = projectResults
  writeResults(results)
  return projectResults
}

function classifyError(message) {
  if (!message) return 'Fallo sin clasificar - revisar manualmente'
  if (/POSIBLE_BLOQUEO_DE_WAF/i.test(message)) return 'Posible bloqueo de WAF/anti-bot'
  if (/POSIBLE_BLOQUEO_RECAPTCHA/i.test(message)) return 'Posible bloqueo de reCAPTCHA v3'
  if (/FALLO_REAL_DE_FORMULARIO/i.test(message)) return 'Fallo real del formulario'
  return message
}

app.get('/api/projects', (_req, res) => {
  const projects = readProjects()
  res.json(Object.values(projects))
})

function normalizeUrls(urls) {
  return urls
    .map((u) => String(u).trim())
    .filter((u) => u.length > 0)
    .map((u) => {
      if (!/^https?:\/\//i.test(u)) return `https://${u}`
      return u
    })
}

app.post('/api/projects', (req, res) => {
  const { name, urls } = req.body
  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'El nombre del proyecto es obligatorio' })
  }
  if (!Array.isArray(urls) || urls.length === 0) {
    return res.status(400).json({ error: 'Debes proporcionar al menos una URL' })
  }

  const validUrls = normalizeUrls(urls)
  if (validUrls.length === 0) {
    return res.status(400).json({ error: 'Debes proporcionar al menos una URL válida' })
  }

  const project = {
    id: uuidv4(),
    name: name.trim(),
    urls: validUrls,
    createdAt: new Date().toISOString(),
  }

  const projects = readProjects()
  projects[project.id] = project
  writeProjects(projects)
  res.status(201).json(project)
})

app.put('/api/projects/:id', (req, res) => {
  const projects = readProjects()
  const project = projects[req.params.id]
  if (!project) {
    return res.status(404).json({ error: 'Proyecto no encontrado' })
  }

  const { name, urls } = req.body

  if (name !== undefined) {
    if (typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ error: 'El nombre del proyecto es obligatorio' })
    }
    project.name = name.trim()
  }

  if (urls !== undefined) {
    if (!Array.isArray(urls) || urls.length === 0) {
      return res.status(400).json({ error: 'Debes proporcionar al menos una URL' })
    }
    const validUrls = normalizeUrls(urls)
    if (validUrls.length === 0) {
      return res.status(400).json({ error: 'Debes proporcionar al menos una URL válida' })
    }
    project.urls = validUrls
  }

  project.updatedAt = new Date().toISOString()
  projects[project.id] = project
  writeProjects(projects)
  res.json(project)
})

app.delete('/api/projects/:id', (req, res) => {
  const projects = readProjects()
  if (!projects[req.params.id]) {
    return res.status(404).json({ error: 'Proyecto no encontrado' })
  }
  delete projects[req.params.id]
  writeProjects(projects)

  const results = readResults()
  delete results[req.params.id]
  writeResults(results)

  res.json({ ok: true })
})

app.post('/api/projects/:id/run', async (req, res) => {
  const projects = readProjects()
  const project = projects[req.params.id]
  if (!project) {
    return res.status(404).json({ error: 'Proyecto no encontrado' })
  }

  res.json({ ok: true, runId: uuidv4() })

  runCheckly(project).catch((err) => {
    console.error('Error en background runCheckly:', err)
  })
})

app.get('/api/projects/:id/results', (req, res) => {
  const results = readResults()
  res.json(results[req.params.id] || null)
})

// --- Automatic form-URL discovery -----------------------------------------
// In-memory only: discovery jobs are ephemeral scratch work, not data the
// user needs to keep, unlike projects/results (which are persisted to disk).
const discoveryJobs = {}
const DISCOVERY_JOB_TTL_MS = 30 * 60 * 1000
const DISCOVERY_JOB_TIMEOUT_MS = 8 * 60 * 1000

function cleanupOldDiscoveryJobs() {
  const now = Date.now()
  for (const [id, job] of Object.entries(discoveryJobs)) {
    if (now - job.createdAtMs > DISCOVERY_JOB_TTL_MS) {
      delete discoveryJobs[id]
    }
  }
}

app.post('/api/discover', (req, res) => {
  cleanupOldDiscoveryJobs()
  const { domain } = req.body
  if (!domain || typeof domain !== 'string' || !domain.trim()) {
    return res.status(400).json({ error: 'Debes indicar un dominio' })
  }

  const jobId = uuidv4()
  const job = {
    id: jobId,
    domain: domain.trim(),
    status: 'running',
    stage: 'Buscando sitemap...',
    processed: 0,
    total: 0,
    usedFallback: false,
    results: [],
    error: null,
    createdAtMs: Date.now(),
  }
  discoveryJobs[jobId] = job

  const timeoutHandle = setTimeout(() => {
    if (job.status === 'running') {
      job.status = 'error'
      job.error = 'La búsqueda tardó demasiado y se canceló. Prueba con un dominio más pequeño o revisa la URL.'
    }
  }, DISCOVERY_JOB_TIMEOUT_MS)

  discoverFormUrls(job.domain, {
    onProgress: ({ processed, total }) => {
      if (job.status !== 'running') return
      job.processed = processed
      job.total = total
      job.stage = `Analizando páginas (${processed}/${total})...`
    },
  })
    .then((outcome) => {
      clearTimeout(timeoutHandle)
      if (job.status !== 'running') return
      job.status = 'completed'
      job.stage = 'Completado'
      job.total = outcome.total
      job.processed = outcome.total
      job.usedFallback = outcome.usedFallback
      job.results = outcome.results
    })
    .catch((err) => {
      clearTimeout(timeoutHandle)
      if (job.status !== 'running') return
      job.status = 'error'
      job.error = err.message || String(err)
    })

  res.status(202).json({ jobId })
})

app.get('/api/discover/:jobId', (req, res) => {
  const job = discoveryJobs[req.params.jobId]
  if (!job) {
    return res.status(404).json({ error: 'Búsqueda no encontrada o expirada' })
  }
  res.json(job)
})

// --- Always respond with JSON, never leak an HTML error page to fetch() ---
// Without this, an unexpected condition (payload too large, malformed JSON
// body, unhandled exception, unknown route under /api, etc.) falls through
// to Express's default HTML error page. The frontend then tries to
// `res.json()` that HTML and blows up with a confusing
// "Unexpected token '<' ... is not valid JSON" alert instead of a clear
// message.
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Ruta no encontrada' })
})

app.use((err, req, res, next) => {
  console.error('Error no controlado:', err)
  if (res.headersSent) return next(err)
  const status = err.status || err.statusCode || 500
  const message =
    err.type === 'entity.too.large'
      ? 'La solicitud es demasiado grande.'
      : err.type === 'entity.parse.failed'
        ? 'El cuerpo de la solicitud no es JSON válido.'
        : 'Error interno del servidor.'
  res.status(status).json({ error: message })
})

app.listen(PORT, () => {
  console.log(`Checkly Checker UI corriendo en http://localhost:${PORT}`)
})
