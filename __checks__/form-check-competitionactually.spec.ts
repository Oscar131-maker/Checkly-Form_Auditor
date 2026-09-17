import { test, expect } from '@playwright/test'
import {
  applyQaRecaptchaBypassHeader,
  assertFormSubmissionOutcome,
  assertNoWafChallenge,
  QA_MESSAGE,
  QA_NAME,
  qaEmail,
} from './helpers/form-check-utils'

test('competitionactually.com - contact form status', async ({ page }) => {
  await page.goto('https://competitionactually.com/contact/', { waitUntil: 'load' })
  await assertNoWafChallenge(page)

  const form = page.locator('form.elementor-form')
  await expect(form, 'FALLO_REAL_DE_FORMULARIO: el formulario de Elementor no cargó en la página').toBeVisible({
    timeout: 15000,
  })
  await page.screenshot({ path: 'competitionactually-01-loaded.png' })

  await form.locator('#form-field-name').fill(QA_NAME)
  await form.locator('#form-field-email').fill(qaEmail('competitionactually'))
  await form.locator('#form-field-message').fill(QA_MESSAGE)
  await page.screenshot({ path: 'competitionactually-02-filled.png' })

  await applyQaRecaptchaBypassHeader(page)
  await form.locator('button[type="submit"]').click()

  const result = await assertFormSubmissionOutcome(page)
  await page.screenshot({ path: 'competitionactually-03-result.png' })
  expect(result.outcome).toBe('SUCCESS')
  console.log('Resultado del envío:', JSON.stringify(result))
})
