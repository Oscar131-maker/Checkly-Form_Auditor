const form = document.getElementById('login-form')
const errorEl = document.getElementById('login-error')
const submitBtn = document.getElementById('login-submit')

form.addEventListener('submit', async (e) => {
  e.preventDefault()
  errorEl.classList.add('hidden')
  submitBtn.disabled = true
  submitBtn.textContent = 'Entrando...'

  try {
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: document.getElementById('username').value,
        password: document.getElementById('password').value,
      }),
    })
    const data = await res.json().catch(() => ({}))

    if (!res.ok) {
      errorEl.textContent = data.error || 'No se pudo iniciar sesión.'
      errorEl.classList.remove('hidden')
      return
    }

    window.location.href = '/'
  } catch (err) {
    errorEl.textContent = 'Error de conexión. Inténtalo de nuevo.'
    errorEl.classList.remove('hidden')
  } finally {
    submitBtn.disabled = false
    submitBtn.textContent = 'Entrar'
  }
})
