import { test, expect } from '@playwright/test'
import {
  applyQaRecaptchaBypassHeader,
  assertFormSubmissionOutcome,
  assertNoWafChallenge,
  QA_MESSAGE,
  QA_NAME,
  qaEmail,
} from '../helpers/form-check-utils'

const SITE_URL = '{{siteUrl}}'
const SLUG = '{{slug}}'

test(`${SLUG} - dynamic form check`, async ({ page }) => {
  await page.goto(SITE_URL, { waitUntil: 'load' })
  await assertNoWafChallenge(page)

  const formSelectors = [
    'form.elementor-form',
    'form.wpforms-form',
    'form.wpcf7-form',
    'form.contact-form',
    'form[action*="contact"]',
    'form',
  ]

  let form = null
  for (const selector of formSelectors) {
    const locator = page.locator(selector).first()
    const visible = await locator.isVisible().catch(() => false)
    if (visible) {
      form = locator
      break
    }
  }

  if (!form) {
    throw new Error(
      'FALLO_REAL_DE_FORMULARIO: no se detectó ningún formulario visible en la página. Revisar screenshot adjunto.',
    )
  }

  await form.scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${SLUG}-01-loaded.png` })

  // Fill all visible, non-hidden input fields inside the form.
  const fields = await form.locator('input:not([type="hidden"]), select, textarea').all()
  let filledCount = 0

  for (const field of fields) {
    const isVisible = await field.isVisible().catch(() => false)
    if (!isVisible) continue

    const tag = await field.evaluate((el) => el.tagName.toLowerCase()).catch(() => 'input')
    const type = await field.getAttribute('type').catch(() => '')
    const name = await field.getAttribute('name').catch(() => '')
    const inputMode = await field.getAttribute('inputmode').catch(() => '')
    const isRequired = await field.evaluate((el) => (el as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement).required).catch(() => false)

    try {
      if (tag === 'select') {
        const options = await field.locator('option').all()
        for (const option of options) {
          const value = await option.getAttribute('value').catch(() => '')
          if (value && value.trim() !== '') {
            await field.selectOption(value)
            filledCount++
            break
          }
        }
      } else if (type === 'email' || inputMode === 'email' || /email/i.test(name)) {
        await field.fill(qaEmail(SLUG))
        filledCount++
      } else if (type === 'tel' || inputMode === 'tel' || /tel|telefono|phone|movil/i.test(name)) {
        await field.fill('600000000')
        filledCount++
      } else if (type === 'checkbox' || type === 'radio') {
        const shouldCheck = isRequired || /acepto|terms|privacy|condiciones|politica/i.test(name)
        if (shouldCheck) {
          await field.check()
          filledCount++
        }
      } else if (type === 'text' || type === '' || /name|nombre|asunto|subject/i.test(name)) {
        await field.fill(/asunto|subject/i.test(name) ? 'QA Monitoring' : QA_NAME)
        filledCount++
      } else if (tag === 'textarea' || /message|mensaje|comentario|consulta/i.test(name)) {
        await field.fill(QA_MESSAGE)
        filledCount++
      } else {
        // Fallback: fill with a safe default value.
        await field.fill('QA Monitoring')
        filledCount++
      }
    } catch {
      // Ignore individual field fill errors and keep trying the rest.
    }
  }

  if (filledCount === 0) {
    throw new Error(
      'FALLO_REAL_DE_FORMULARIO: se encontró un formulario pero no se pudo llenar ningún campo reconocible.',
    )
  }

  await page.screenshot({ path: `${SLUG}-02-filled.png` })

  await applyQaRecaptchaBypassHeader(page)
  const submittedAt = new Date().toISOString()

  const submitButton = form.locator('button[type="submit"], input[type="submit"]').first()
  await submitButton.click()

  try {
    const result = await assertFormSubmissionOutcome(page)
    await page.screenshot({ path: `${SLUG}-03-result.png` })
    expect(result.outcome).toBe('SUCCESS')
    console.log('Resultado del envío:', JSON.stringify({ ...result, submittedAt }))
  } catch (err) {
    await page.screenshot({ path: `${SLUG}-03-result.png` }).catch(() => {})
    throw err
  }
})
