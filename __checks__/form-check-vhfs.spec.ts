import { test, expect } from '@playwright/test'
import {
  applyQaRecaptchaBypassHeader,
  assertFormSubmissionOutcome,
  assertNoWafChallenge,
  notifyEmailVerificationWebhook,
  QA_MESSAGE,
  QA_PHONE,
  qaEmail,
} from './helpers/form-check-utils'

const SLUG = 'vhfs'
const SITE_URL = 'https://vhfs.es'

/**
 * KNOWN DIFFERENCE vs other sites in this project: the contact form on
 * vhfs.es is a two-step Elementor form (a "financing calculator"). Step 1
 * requires picking an "amount" and "term" option (rendered as clickable
 * `.option` divs, not real inputs) before the "Siguiente" button reveals
 * step 2 with the actual name/cif/phone/email/message fields and the real
 * "Enviar" submit button. There is also a cookie-consent banner that can
 * cover the form on first load.
 */
test('vhfs.es - contact form status', async ({ page }) => {
  await page.goto('https://vhfs.es/contacto/', { waitUntil: 'load' })
  await assertNoWafChallenge(page)

  const cookieAcceptButton = page.getByRole('button', { name: /aceptar todo/i })
  await cookieAcceptButton
    .click({ timeout: 5000 })
    .catch(() => {
      /* banner may not appear on every run (consent already granted, etc.) */
    })

  const form = page.locator('form.elementor-form')
  await expect(form, 'FALLO_REAL_DE_FORMULARIO: el formulario de Elementor no cargó en la página').toBeVisible({
    timeout: 15000,
  })
  await page.screenshot({ path: 'vhfs-01-loaded.png' })

  // Step 1: financing amount + term (clickable option pills, not <select>).
  await form.locator('text=100.000 €').first().click()
  await form.locator('text=3 meses').first().click()
  await page.screenshot({ path: 'vhfs-02-step1-selected.png' })

  await form.getByRole('button', { name: /siguiente/i }).click({ force: true })

  // Step 2: company/contact details.
  await form.locator('#form-field-name').waitFor({ state: 'visible', timeout: 10000 })
  await form.locator('#form-field-name').fill('QA Monitoring')
  await form.locator('#form-field-cif').fill('B00000000')
  await form.locator('#form-field-telefono').fill(QA_PHONE)
  await form.locator('#form-field-email').fill(qaEmail(SLUG))
  await form.locator('#form-field-message').fill(QA_MESSAGE)
  await form.locator('#form-field-field_05d5be0').check()
  await page.screenshot({ path: 'vhfs-03-step2-filled.png' })

  await applyQaRecaptchaBypassHeader(page)
  const submittedAt = new Date().toISOString()
  await form.getByRole('button', { name: /^enviar$/i }).click()

  try {
    const result = await assertFormSubmissionOutcome(page)
    await page.screenshot({ path: 'vhfs-04-result.png' })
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
    await page.screenshot({ path: 'vhfs-04-result.png' }).catch(() => {})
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
