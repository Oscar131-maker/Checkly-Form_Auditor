const API = ''

// If any API call ever comes back unauthenticated (session expired, cookie
// cleared, etc.), send the user straight to the login page instead of
// leaving them looking at a broken/empty app.
const _nativeFetch = window.fetch.bind(window)
window.fetch = async (...args) => {
  const res = await _nativeFetch(...args)
  if (res.status === 401) {
    window.location.href = '/login.html'
  }
  return res
}

// Safely parses a Response body as JSON, falling back to a generic message
// instead of letting a raw "Unexpected token '<' ... is not valid JSON"
// parser error leak out (e.g. if the server/proxy ever returns an HTML
// error page instead of JSON).
async function safeJson(res, fallbackMessage) {
  try {
    return await res.json()
  } catch {
    return { error: fallbackMessage }
  }
}

const projectForm = document.getElementById('project-form')
const projectsList = document.getElementById('projects-list')
const projectNameInput = document.getElementById('project-name')
const projectUrlsInput = document.getElementById('project-urls')
const confirmModal = document.getElementById('confirm-modal')
const confirmModalMessage = document.getElementById('confirm-modal-message')
const confirmModalCancel = document.getElementById('confirm-modal-cancel')
const confirmModalAccept = document.getElementById('confirm-modal-accept')

const discoverDomainInput = document.getElementById('discover-domain')
const discoverStartBtn = document.getElementById('discover-start-btn')
const discoverStatus = document.getElementById('discover-status')
const discoverResults = document.getElementById('discover-results')
const discoverList = document.getElementById('discover-list')
const discoverSummary = document.getElementById('discover-summary')
const discoverSelectAll = document.getElementById('discover-select-all')
const discoverUseBtn = document.getElementById('discover-use-btn')

let projects = []
let pollingTimers = {}
let editingProjectId = null
let highlightProjectId = null
let expandedProjectIds = new Set()
let discoveryPollTimer = null
let discoveryPages = [] // [{ url, hasForm, error }]
let discoverySelected = new Set()

function formatDate(iso) {
  if (!iso) return '-'
  return new Date(iso).toLocaleString('es-ES')
}

function statusBadge(status) {
  const map = {
    success: 'bg-emerald-100 text-emerald-700 border-emerald-200',
    fail: 'bg-rose-100 text-rose-700 border-rose-200',
    error: 'bg-rose-100 text-rose-700 border-rose-200',
    pending: 'bg-amber-100 text-amber-700 border-amber-200',
    running: 'bg-blue-100 text-blue-700 border-blue-200',
    unknown: 'bg-slate-100 text-slate-600 border-slate-200',
  }
  const label = {
    success: 'Éxito',
    fail: 'Fallo',
    error: 'Error',
    pending: 'Pendiente',
    running: 'Ejecutando',
    unknown: 'Desconocido',
  }
  return `<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium border ${map[status] || map.unknown}">${label[status] || status}</span>`
}

function confirmDialog(message) {
  return new Promise((resolve) => {
    confirmModalMessage.textContent = message
    confirmModal.classList.remove('hidden')

    const cleanup = (result) => {
      confirmModal.classList.add('hidden')
      confirmModalAccept.removeEventListener('click', onAccept)
      confirmModalCancel.removeEventListener('click', onCancel)
      resolve(result)
    }
    const onAccept = () => cleanup(true)
    const onCancel = () => cleanup(false)

    confirmModalAccept.addEventListener('click', onAccept)
    confirmModalCancel.addEventListener('click', onCancel)
  })
}

async function fetchProjects() {
  try {
    const res = await fetch(`${API}/api/projects`)
    const freshProjects = await res.json()

    // Preserve any results already known in memory so the history doesn't
    // "flash" back to empty while we re-fetch the authoritative state below.
    const previousResultsById = {}
    projects.forEach((p) => {
      if (p._results) previousResultsById[p.id] = p._results
    })
    projects = freshProjects.map((p) => ({ ...p, _results: previousResultsById[p.id] || null }))
    renderProjects()

    // Now fetch the authoritative results for every project so nothing
    // stays stale or disappears just because the project list was reloaded.
    await Promise.all(projects.map((p) => refreshProjectResults(p.id)))
  } catch (err) {
    console.error('Error cargando proyectos:', err)
    projectsList.innerHTML = `<p class="text-rose-600 text-center py-8">Error cargando proyectos: ${err.message}</p>`
  }
}

async function createProject(name, urls) {
  const res = await fetch(`${API}/api/projects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, urls }),
  })
  if (!res.ok) {
    const err = await safeJson(res, 'Error creando proyecto')
    throw new Error(err.error || 'Error creando proyecto')
  }
  return safeJson(res, 'Error creando proyecto')
}

async function updateProjectUrls(id, urls) {
  const res = await fetch(`${API}/api/projects/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ urls }),
  })
  if (!res.ok) {
    const err = await safeJson(res, 'Error actualizando las URLs del proyecto')
    throw new Error(err.error || 'Error actualizando las URLs del proyecto')
  }
  return safeJson(res, 'Error actualizando las URLs del proyecto')
}

async function deleteProject(id) {
  const project = projects.find((p) => p.id === id)
  const label = project ? `"${project.name}"` : 'este proyecto'
  const confirmed = await confirmDialog(`¿Eliminar el proyecto ${label} y todo su historial de resultados? Esta acción no se puede deshacer.`)
  if (!confirmed) return
  await fetch(`${API}/api/projects/${id}`, { method: 'DELETE' })
  stopPolling(id)
  await fetchProjects()
}

async function runChecks(id) {
  expandedProjectIds.add(id)
  await fetch(`${API}/api/projects/${id}/run`, { method: 'POST' })
  startPolling(id)
}

async function fetchResults(id) {
  try {
    const res = await fetch(`${API}/api/projects/${id}/results`)
    if (!res.ok) return { ok: false, data: null }
    // The server responds with the literal JSON value `null` when a
    // project has never been run — that is a valid, successful answer,
    // distinct from a network/server failure to reach the endpoint.
    const data = await res.json()
    return { ok: true, data }
  } catch (err) {
    console.error('Error cargando resultados:', err)
    return { ok: false, data: null }
  }
}

const ERROR_EXPLANATIONS = [
  { pattern: /bloqueo de waf/i, summary: 'El sitio bloqueó la visita automática (protección anti-robots), no significa que el formulario esté roto.' },
  { pattern: /bloqueo de recaptcha/i, summary: 'El formulario respondió, pero la verificación "no soy un robot" (reCAPTCHA) impidió confirmar el envío.' },
  { pattern: /fallo real del formulario|fallo_real_de_formulario/i, summary: 'El formulario tiene un problema real: no cargó, le falta un campo o el sitio devolvió un error.' },
]

function friendlySummary(detail) {
  if (!detail) return 'Ocurrió un problema y no se pudo determinar la causa exacta.'
  const match = ERROR_EXPLANATIONS.find((e) => e.pattern.test(detail))
  return match ? match.summary : detail
}

function renderProjects() {
  if (projects.length === 0) {
    projectsList.innerHTML = `<p class="text-slate-400 text-center py-8">Aún no hay proyectos. Crea uno arriba.</p>`
    return
  }

  projectsList.innerHTML = projects
    .slice()
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .map((project) => {
      const result = project._results || null
      const isRunning = !!result && (result.status === 'running' || result.status === 'pending')
      const isEditing = editingProjectId === project.id
      const shouldHighlight = highlightProjectId === project.id
      const isExpanded = expandedProjectIds.has(project.id)
      return `
        <article
          class="bg-white rounded-2xl shadow-sm border overflow-hidden transition-shadow ${shouldHighlight ? 'border-indigo-300 ring-2 ring-indigo-200' : 'border-slate-100'}"
          data-project-id="${project.id}"
        >
          <div
            onclick="window.toggleProjectDetails('${project.id}')"
            class="p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4 cursor-pointer select-none hover:bg-slate-50 transition-colors"
            title="${isExpanded ? 'Ocultar' : 'Mostrar'} URLs y resultados"
          >
            <div class="flex items-center gap-2">
              <span class="text-slate-400 shrink-0">${iconChevron(isExpanded)}</span>
              <div>
                <h3 class="text-lg font-semibold text-slate-800">${escapeHtml(project.name)}</h3>
                <p class="text-sm text-slate-500 mt-0.5">${project.urls.length} URL${project.urls.length === 1 ? '' : 's'} · Creado el ${formatDate(project.createdAt)}</p>
              </div>
            </div>
            <div class="flex items-center gap-3">
              <button
                onclick="event.stopPropagation(); window.runChecks('${project.id}')"
                ${isRunning ? 'disabled' : ''}
                class="bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white font-semibold px-4 py-2 rounded-lg transition-colors flex items-center gap-2"
              >
                ${isRunning ? spinner() : iconCheck()}
                ${isRunning ? 'Comprobando...' : 'Comprobar formularios'}
              </button>
              <button
                onclick="event.stopPropagation(); window.deleteProject('${project.id}')"
                class="text-slate-400 hover:text-rose-600 p-2 rounded-lg transition-colors"
                title="Eliminar proyecto"
              >
                ${iconTrash()}
              </button>
            </div>
          </div>
          <div class="${isExpanded ? '' : 'hidden'}">
            ${renderUrlsSection(project, isEditing)}
            ${renderResults(result, project.urls, project._resultsFetchFailed)}
          </div>
        </article>
      `
    })
    .join('')
}

function renderUrlsSection(project, isEditing) {
  if (isEditing) {
    return `
      <div class="px-5 pb-5">
        <label for="edit-urls-${project.id}" class="block text-xs font-medium text-slate-500 mb-1">URLs de formularios (una por línea)</label>
        <textarea
          id="edit-urls-${project.id}"
          rows="${Math.max(3, project.urls.length)}"
          class="w-full rounded-lg border-slate-300 border px-3 py-2 focus:outline-none focus:ring-2 focus:ring-indigo-500 font-mono text-sm"
        >${escapeHtml(project.urls.join('\n'))}</textarea>
        <div class="flex items-center gap-2 mt-2">
          <button
            onclick="window.saveProjectUrls('${project.id}')"
            class="bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold px-3 py-1.5 rounded-lg transition-colors"
          >Guardar URLs</button>
          <button
            onclick="window.cancelEditUrls()"
            class="text-slate-500 hover:text-slate-700 text-sm font-medium px-3 py-1.5 rounded-lg transition-colors"
          >Cancelar</button>
        </div>
      </div>
    `
  }

  return `
    <div class="px-5 pb-5">
      <div class="flex items-center justify-between mb-1">
        <span class="block text-xs font-medium text-slate-500">URLs de formularios</span>
        <button
          onclick="window.startEditUrls('${project.id}')"
          class="text-xs font-medium text-indigo-600 hover:text-indigo-800"
        >Editar URLs</button>
      </div>
      <ul class="space-y-1">
        ${project.urls
          .map(
            (url) => `
              <li class="text-sm text-slate-600 font-mono truncate" title="${escapeHtml(url)}">${escapeHtml(url)}</li>
            `,
          )
          .join('')}
      </ul>
    </div>
  `
}

function renderResults(result, urls, fetchFailed) {
  if (fetchFailed && !result) {
    return `<div class="px-5 pb-5 border-t border-slate-100 pt-4"><p class="text-sm text-amber-600">No se pudo cargar el estado más reciente (problema de conexión). Reintentando automáticamente…</p></div>`
  }

  if (!result) {
    return `<div class="px-5 pb-5 border-t border-slate-100 pt-4"><p class="text-sm text-slate-400">Este proyecto todavía no se ha comprobado. Pulsa "Comprobar formularios" para ejecutar la primera verificación.</p></div>`
  }

  const items = result.items || urls.map((url) => ({ url, status: 'unknown', detail: 'Sin resultado' }))
  const summary = {
    success: items.filter((i) => i.status === 'success').length,
    fail: items.filter((i) => i.status === 'fail' || i.status === 'error').length,
    pending: items.filter((i) => i.status === 'pending' || i.status === 'running').length,
  }

  return `
    <div class="border-t border-slate-100 bg-slate-50/50 px-5 py-4">
      <div class="flex flex-wrap items-center gap-3 mb-3">
        ${statusBadge(result.status)}
        <span class="text-sm text-slate-600">${summary.success} éxitos · ${summary.fail} fallos · ${summary.pending} pendientes</span>
        ${fetchFailed ? '<span class="text-xs text-amber-600">(mostrando el último estado conocido; reintentando actualización…)</span>' : ''}
        ${result.startedAt ? `<span class="text-xs text-slate-400 ml-auto">Iniciado: ${formatDate(result.startedAt)}</span>` : ''}
        ${result.finishedAt ? `<span class="text-xs text-slate-400">Finalizado: ${formatDate(result.finishedAt)}</span>` : ''}
      </div>
      <ul class="space-y-2">
        ${items
          .map((item) => `
            <li class="bg-white rounded-lg border border-slate-100 p-3 flex flex-col md:flex-row md:items-start gap-2 md:gap-4">
              <div class="md:w-48 shrink-0">${statusBadge(item.status)}</div>
              <div class="flex-1 min-w-0">
                <p class="text-sm font-medium text-slate-800 truncate" title="${escapeHtml(item.url)}">${escapeHtml(item.url)}</p>
                <p class="text-sm text-slate-500 mt-0.5">${escapeHtml(friendlySummary(item.detail))}</p>
                ${item.error ? `
                  <details class="mt-2">
                    <summary class="text-xs text-slate-400 cursor-pointer hover:text-slate-600">Ver detalle técnico</summary>
                    <pre class="mt-1 text-xs bg-rose-50 text-rose-700 rounded p-2 overflow-x-auto">${escapeHtml(item.error)}</pre>
                  </details>
                ` : ''}
                ${item.logs ? `
                  <details class="mt-2">
                    <summary class="text-xs text-slate-400 cursor-pointer hover:text-slate-600">Ver registro completo del check (logs de Checkly)</summary>
                    <pre class="mt-1 text-xs bg-slate-800 text-slate-100 rounded p-2 overflow-x-auto">${escapeHtml(item.logs)}</pre>
                  </details>
                ` : ''}
              </div>
            </li>
          `)
          .join('')}
      </ul>
    </div>
  `
}

function escapeHtml(text) {
  if (text == null) return ''
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')
}

function spinner() {
  return `<svg class="animate-spin h-4 w-4" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle><path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"></path></svg>`
}

function iconCheck() {
  return `<svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" viewBox="0 0 20 20" fill="currentColor"><path fill-rule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clip-rule="evenodd" /></svg>`
}

function iconTrash() {
  return `<svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" viewBox="0 0 20 20" fill="currentColor"><path fill-rule="evenodd" d="M9 2a1 1 0 00-.894.553L7.382 4H4a1 1 0 000 2v10a2 2 0 002 2h8a2 2 0 002-2V6a1 1 0 100-2h-3.382l-.724-1.447A1 1 0 0011 2H9zM7 8a1 1 0 012 0v6a1 1 0 11-2 0V8zm5-1a1 1 0 00-1 1v6a1 1 0 102 0V8a1 1 0 00-1-1z" clip-rule="evenodd" /></svg>`
}

function iconChevron(expanded) {
  return `<svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4 transition-transform ${expanded ? 'rotate-90' : ''}" viewBox="0 0 20 20" fill="currentColor"><path fill-rule="evenodd" d="M7.293 14.707a1 1 0 010-1.414L10.586 10 7.293 6.707a1 1 0 011.414-1.414l4 4a1 1 0 010 1.414l-4 4a1 1 0 01-1.414 0z" clip-rule="evenodd" /></svg>`
}

function toggleProjectDetails(projectId) {
  if (expandedProjectIds.has(projectId)) {
    expandedProjectIds.delete(projectId)
  } else {
    expandedProjectIds.add(projectId)
  }
  renderProjects()
}

async function refreshProjectResults(projectId) {
  const { ok, data } = await fetchResults(projectId)
  const project = projects.find((p) => p.id === projectId)
  if (!project) return

  if (!ok) {
    // Network/server failure: keep whatever we already knew instead of
    // wiping the visible history, and just flag that the last refresh
    // attempt failed so the UI can say so without alarming the user.
    project._resultsFetchFailed = true
    renderProjects()
    return
  }

  project._resultsFetchFailed = false
  project._results = data // `data` is `null` when the project has never been run — that is expected.
  renderProjects()

  if (data && (data.status === 'running' || data.status === 'pending')) {
    startPolling(projectId)
  } else {
    stopPolling(projectId)
  }
}

function startPolling(projectId) {
  if (pollingTimers[projectId]) return
  refreshProjectResults(projectId)
  pollingTimers[projectId] = setInterval(() => refreshProjectResults(projectId), 3000)
}

function stopPolling(projectId) {
  if (pollingTimers[projectId]) {
    clearInterval(pollingTimers[projectId])
    delete pollingTimers[projectId]
  }
}

projectForm.addEventListener('submit', async (e) => {
  e.preventDefault()
  const name = projectNameInput.value.trim()
  const urls = projectUrlsInput.value.split('\n').map((u) => u.trim()).filter(Boolean)
  if (!name || urls.length === 0) return

  const submitButton = projectForm.querySelector('button[type="submit"]')
  const originalText = submitButton.innerHTML
  submitButton.disabled = true
  submitButton.innerHTML = `${spinner()} Creando...`

  try {
    const created = await createProject(name, urls)
    projectForm.reset()
    await fetchProjects()
    highlightNewProject(created.id)
  } catch (err) {
    alert(err.message)
  } finally {
    submitButton.disabled = false
    submitButton.innerHTML = originalText
  }
})

function highlightNewProject(projectId) {
  highlightProjectId = projectId
  expandedProjectIds.add(projectId)
  renderProjects()
  const card = projectsList.querySelector(`[data-project-id="${projectId}"]`)
  if (card) {
    card.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }
  setTimeout(() => {
    highlightProjectId = null
    renderProjects()
  }, 2500)
}

function startEditUrls(projectId) {
  editingProjectId = projectId
  expandedProjectIds.add(projectId)
  renderProjects()
  const textarea = document.getElementById(`edit-urls-${projectId}`)
  if (textarea) textarea.focus()
}

function cancelEditUrls() {
  editingProjectId = null
  renderProjects()
}

async function saveProjectUrls(projectId) {
  const textarea = document.getElementById(`edit-urls-${projectId}`)
  const urls = textarea.value.split('\n').map((u) => u.trim()).filter(Boolean)
  if (urls.length === 0) {
    alert('Debes dejar al menos una URL.')
    return
  }
  try {
    await updateProjectUrls(projectId, urls)
    editingProjectId = null
    await fetchProjects()
  } catch (err) {
    alert(err.message)
  }
}

window.runChecks = runChecks
window.deleteProject = deleteProject
window.startEditUrls = startEditUrls
window.cancelEditUrls = cancelEditUrls
window.saveProjectUrls = saveProjectUrls
window.toggleProjectDetails = toggleProjectDetails

// --- Automatic form-URL discovery -------------------------------------------

function setDiscoveryUiRunning(isRunning) {
  discoverStartBtn.disabled = isRunning
  discoverStartBtn.innerHTML = isRunning ? `${spinner()} Buscando...` : 'Buscar formularios'
  discoverDomainInput.disabled = isRunning
}

function stopDiscoveryPolling() {
  if (discoveryPollTimer) {
    clearInterval(discoveryPollTimer)
    discoveryPollTimer = null
  }
}

async function startDiscovery() {
  const domain = discoverDomainInput.value.trim()
  if (!domain) {
    alert('Indica un dominio, por ejemplo: https://ejemplo.com')
    return
  }

  stopDiscoveryPolling()
  discoveryPages = []
  discoverySelected = new Set()
  discoverResults.classList.add('hidden')
  discoverList.innerHTML = ''
  setDiscoveryUiRunning(true)
  discoverStatus.textContent = 'Buscando sitemap...'

  try {
    const res = await fetch(`${API}/api/discover`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ domain }),
    })
    const data = await safeJson(res, 'No se pudo iniciar la búsqueda')
    if (!res.ok) throw new Error(data.error || 'No se pudo iniciar la búsqueda')

    discoveryPollTimer = setInterval(() => pollDiscoveryJob(data.jobId), 1500)
    pollDiscoveryJob(data.jobId)
  } catch (err) {
    setDiscoveryUiRunning(false)
    discoverStatus.textContent = `Error: ${err.message}`
  }
}

async function pollDiscoveryJob(jobId) {
  try {
    const res = await fetch(`${API}/api/discover/${jobId}`)
    if (!res.ok) throw new Error('No se pudo consultar el estado de la búsqueda')
    const job = await safeJson(res, 'No se pudo consultar el estado de la búsqueda')

    if (job.status === 'running') {
      discoverStatus.textContent = job.stage || 'Buscando...'
      return
    }

    stopDiscoveryPolling()
    setDiscoveryUiRunning(false)

    if (job.status === 'error') {
      discoverStatus.textContent = `Error: ${job.error}`
      return
    }

    discoveryPages = job.results || []
    discoverySelected = new Set(discoveryPages.filter((p) => p.hasForm && !p.error).map((p) => p.url))
    const fallbackNote = job.usedFallback ? ' (no se encontró sitemap; solo se analizó la página principal)' : ''
    discoverStatus.textContent = `Analizadas ${job.total} página(s)${fallbackNote}.`
    renderDiscoveryResults()
  } catch (err) {
    stopDiscoveryPolling()
    setDiscoveryUiRunning(false)
    discoverStatus.textContent = `Error: ${err.message}`
  }
}

function renderDiscoveryResults() {
  const formsFound = discoveryPages.filter((p) => p.hasForm).length
  discoverSummary.textContent = `${formsFound} con formulario de ${discoveryPages.length} analizadas`
  discoverResults.classList.toggle('hidden', discoveryPages.length === 0)

  const sorted = discoveryPages.slice().sort((a, b) => {
    if (!!b.hasForm !== !!a.hasForm) return b.hasForm ? 1 : -1
    return a.url.localeCompare(b.url)
  })

  discoverList.innerHTML = sorted
    .map((page) => {
      const checked = discoverySelected.has(page.url)
      const label = page.error
        ? `<span class="text-rose-500" title="${escapeHtml(page.error)}">Error al analizar</span>`
        : page.hasForm
          ? '<span class="text-emerald-600">Formulario detectado</span>'
          : '<span class="text-slate-400">Sin formulario</span>'
      return `
        <li class="flex items-center gap-2 text-xs py-1 px-1 rounded hover:bg-slate-50">
          <input
            type="checkbox"
            class="rounded border-slate-300 shrink-0"
            data-url="${escapeHtml(page.url)}"
            ${checked ? 'checked' : ''}
            ${page.error ? 'disabled' : ''}
            onchange="window.toggleDiscoverySelection(this.dataset.url, this.checked)"
          />
          <span class="flex-1 min-w-0 truncate font-mono text-slate-700" title="${escapeHtml(page.url)}">${escapeHtml(page.url)}</span>
          ${label}
        </li>
      `
    })
    .join('')

  const selectableCount = discoveryPages.filter((p) => !p.error).length
  discoverSelectAll.checked = selectableCount > 0 && discoverySelected.size === selectableCount
}

function toggleDiscoverySelection(url, isChecked) {
  if (isChecked) discoverySelected.add(url)
  else discoverySelected.delete(url)
  renderDiscoveryResults()
}

function toggleDiscoverySelectAll(isChecked) {
  discoverySelected = isChecked
    ? new Set(discoveryPages.filter((p) => !p.error).map((p) => p.url))
    : new Set()
  renderDiscoveryResults()
}

function useSelectedDiscoveryUrls() {
  if (discoverySelected.size === 0) {
    alert('Selecciona al menos una URL.')
    return
  }
  const existing = projectUrlsInput.value.split('\n').map((u) => u.trim()).filter(Boolean)
  const merged = Array.from(new Set([...existing, ...discoverySelected]))
  projectUrlsInput.value = merged.join('\n')
  projectUrlsInput.scrollIntoView({ behavior: 'smooth', block: 'center' })
}

window.toggleDiscoverySelection = toggleDiscoverySelection

discoverStartBtn.addEventListener('click', startDiscovery)
discoverDomainInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault()
    startDiscovery()
  }
})
discoverSelectAll.addEventListener('change', (e) => toggleDiscoverySelectAll(e.target.checked))
discoverUseBtn.addEventListener('click', useSelectedDiscoveryUrls)

const logoutBtn = document.getElementById('logout-btn')
if (logoutBtn) {
  logoutBtn.addEventListener('click', async () => {
    await fetch(`${API}/api/logout`, { method: 'POST' })
    window.location.href = '/login.html'
  })
}

async function init() {
  await fetchProjects()
}

init()
