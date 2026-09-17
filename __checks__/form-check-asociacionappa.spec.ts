import { test, expect } from '@playwright/test'
import {
  applyQaRecaptchaBypassHeader,
  assertFormSubmissionOutcome,
  assertNoWafChallenge,
  notifyEmailVerificationWebhook,
  QA_MESSAGE,
  QA_NAME,
  qaEmail,
} from './helpers/form-check-utils'

const SLUG = 'asociacionappa'
const SITE_URL = 'https://www.asociacionappa.es'

/**
 * KNOWN ISSUE (verified during exploratory inspection, see project notes):
 * the Elementor form on this page renders with CSS `visibility: hidden`
 * even after the page fully loads and is scrolled into view. This looks
 * like a broken/never-triggered Elementor entrance animation, UNRELATED to
 * reCAPTCHA. This check is written defensively: it fails fast with a
 * distinct "FALLO_REAL_DE_FORMULARIO" reason if the form stays invisible,
 * instead of timing out ambiguously.
 */
test('asociacionappa.es - contact form status', async ({ page }) => {
  await page.goto('https://www.asociacionappa.es/contacto/', { waitUntil: 'load' })
  await assertNoWafChallenge(page)

  const form = page.locator('form.elementor-form')
  await form.scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'asociacionappa-01-loaded.png' })

  const becameVisible = await form
    .locator('#form-field-name')
    .waitFor({ state: 'visible', timeout: 10000 })
    .then(() => true)
    .catch(() => false)

  if (!becameVisible) {
    throw new Error(
      'FALLO_REAL_DE_FORMULARIO: el formulario existe en el DOM pero permanece con `visibility: hidden` ' +
        'incluso tras cargar y hacer scroll. No relacionado con reCAPTCHA. Revisar manualmente ' +
        '(posible animación de entrada de Elementor rota). Ver screenshot adjunto.',
    )
  }

  await form.locator('#form-field-name').fill(QA_NAME)
  await form.locator('#form-field-email').fill(qaEmail('asociacionappa'))
  await form.locator('#form-field-field_3fec535').fill('QA Monitoring')
  await form.locator('#form-field-message').fill('600000000')
  await form.locator('#form-field-field_949e425').fill('Prueba automática de monitoreo')
  await form.locator('#form-field-field_2c31796').fill(QA_MESSAGE)
  await form.locator('#form-field-field_b2d3c97').check()
  await page.screenshot({ path: 'asociacionappa-02-filled.png' })

  await applyQaRecaptchaBypassHeader(page)
  const submittedAt = new Date().toISOString()
  await form.locator('button[type="submit"]').click()

  try {
    const result = await assertFormSubmissionOutcome(page)
    await page.screenshot({ path: 'asociacionappa-03-result.png' })
    await notifyEmailVerificationWebhook({
      slug: SLUG,
      siteUrl: SITE_URL,
      qaEmail: qaEmail(SLUG),
      outcome: 'SUCCESS',
      detail: JSON.stringify(result),
      submittedAt,
    })
    expect(result.outcome).toBe('SUCCESS')
    console.log('Resultado del envío:', JSON.stringify(result))
  } catch (err) {
    await page.screenshot({ path: 'asociacionappa-03-result.png' }).catch(() => {})
    await notifyEmailVerificationWebhook({
      slug: SLUG,
      siteUrl: SITE_URL,
      qaEmail: qaEmail(SLUG),
      outcome: 'FAILURE',
      detail: err instanceof Error ? err.message : String(err),
      submittedAt,
    })
    throw err
  }
})
