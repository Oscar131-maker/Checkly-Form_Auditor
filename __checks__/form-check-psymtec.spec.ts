import { test, expect } from '@playwright/test'
import {
  applyQaRecaptchaBypassHeader,
  assertFormSubmissionOutcome,
  assertNoWafChallenge,
  QA_MESSAGE,
  QA_NAME,
  qaEmail,
} from './helpers/form-check-utils'

test('psymtec.es - contact form status', async ({ page }) => {
  await page.goto('https://psymtec.es/contacto/', { waitUntil: 'load' })
  await assertNoWafChallenge(page)

  // NOTE: this page also has an unrelated `form.elementor-search-form` widget;
  // we scope strictly to the contact form to avoid selecting the wrong one.
  const form = page.locator('form.elementor-form').filter({ has: page.locator('#form-field-email') })
  await expect(form, 'FALLO_REAL_DE_FORMULARIO: el formulario de Elementor no cargó en la página').toBeVisible({
    timeout: 15000,
  })
  await page.screenshot({ path: 'psymtec-01-loaded.png' })

  await form.locator('#form-field-name').fill(QA_NAME)
  await form.locator('#form-field-field_8e5a28b').fill('QA')
  await form.locator('#form-field-email').fill(qaEmail('psymtec'))
  await form.locator('#form-field-message').fill(QA_MESSAGE)
  await form.locator('#form-field-field_deb4716').check()
  await page.screenshot({ path: 'psymtec-02-filled.png' })

  await applyQaRecaptchaBypassHeader(page)
  await form.locator('button[type="submit"]').click()

  const result = await assertFormSubmissionOutcome(page)
  await page.screenshot({ path: 'psymtec-03-result.png' })
  expect(result.outcome).toBe('SUCCESS')
  console.log('Resultado del envío:', JSON.stringify(result))
})
