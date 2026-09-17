import { test, expect } from '@playwright/test'
import {
  applyQaRecaptchaBypassHeader,
  assertFormSubmissionOutcome,
  assertNoWafChallenge,
  notifyEmailVerificationWebhook,
  QA_MESSAGE,
  QA_NAME,
  QA_PHONE,
  qaEmail,
} from './helpers/form-check-utils'

const SLUG = 'vanniloholding'
const SITE_URL = 'https://vanniloholding.com'

test('vanniloholding.com - contact form status', async ({ page }) => {
  await page.goto('https://vanniloholding.com/contacto/', { waitUntil: 'load' })
  await assertNoWafChallenge(page)

  const form = page.locator('form.elementor-form')
  await expect(form, 'FALLO_REAL_DE_FORMULARIO: el formulario de Elementor no cargó en la página').toBeVisible({
    timeout: 15000,
  })
  await page.screenshot({ path: 'vanniloholding-01-loaded.png' })

  await form.locator('#form-field-name').fill(QA_NAME)
  await form.locator('#form-field-field_f644a39').fill('QA Monitoring')
  await form.locator('#form-field-email').fill(qaEmail('vanniloholding'))
  await form.locator('#form-field-field_6e28d89').fill(QA_PHONE)
  await form.locator('#form-field-field_d30ccec').fill('QA Monitoring')
  await form.locator('#form-field-message').fill(QA_MESSAGE)
  await form.locator('#form-field-field_e6c686b').check()
  await page.screenshot({ path: 'vanniloholding-02-filled.png' })

  await applyQaRecaptchaBypassHeader(page)
  const submittedAt = new Date().toISOString()
  await form.locator('button[type="submit"]').click()

  try {
    const result = await assertFormSubmissionOutcome(page)
    await page.screenshot({ path: 'vanniloholding-03-result.png' })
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
    await page.screenshot({ path: 'vanniloholding-03-result.png' }).catch(() => {})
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
