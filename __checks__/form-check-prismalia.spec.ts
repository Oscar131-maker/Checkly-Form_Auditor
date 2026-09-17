import { test, expect } from '@playwright/test'
import {
  applyQaRecaptchaBypassHeader,
  assertNoWafChallenge,
  QA_MESSAGE,
  QA_NAME,
  QA_PHONE,
  qaEmail,
} from './helpers/form-check-utils'

/**
 * prismalia.com uses WPForms (NOT the native Elementor Form widget) embedded
 * on the homepage, with a full-page redirect to /gracias/ on success. This
 * is different from the other 5 sites, which use Elementor Pro forms with
 * an inline AJAX success/error message - do not assume a shared selector.
 */
test('prismalia.com - contact form status', async ({ page }) => {
  await page.goto('https://prismalia.com/', { waitUntil: 'load' })
  // Screenshot BEFORE any assertion, so we always have visual evidence
  // even if the form never appears (e.g. bot-protection challenge page).
  await page.screenshot({ path: 'prismalia-00-initial-load.png' })

  await assertNoWafChallenge(page)
  const pageTitle = await page.title()

  // NOTE: the numeric WPForms form ID (e.g. #wpforms-form-24235) is NOT
  // stable across page loads (varies with cache/page-builder revisions),
  // so we match by class instead of a hardcoded ID.
  const form = page.locator('form.wpforms-form').first()
  const formVisible = await form
    .waitFor({ state: 'visible', timeout: 15000 })
    .then(() => true)
    .catch(() => false)
  await page.screenshot({ path: 'prismalia-01-loaded.png' })

  if (!formVisible) {
    throw new Error(
      'FALLO_REAL_DE_FORMULARIO: el formulario WPForms no cargó en la página (no relacionado con reCAPTCHA, ' +
        `no se detectó challenge de WAF). Título de página: "${pageTitle}". Revisar screenshot adjunto.`,
    )
  }

  await form.locator('input[name="wpforms[fields][6]"]').fill(QA_NAME)
  await form.locator('input[name="wpforms[fields][7]"]').fill(QA_PHONE)
  await form.locator('input[name="wpforms[fields][1]"]').fill(qaEmail('prismalia'))
  await form.locator('textarea[name="wpforms[fields][2]"]').fill(QA_MESSAGE)
  await form.locator('input[name="wpforms[fields][11][]"]').check()
  await page.screenshot({ path: 'prismalia-02-filled.png' })

  await applyQaRecaptchaBypassHeader(page)
  await form.locator('.wpforms-submit').click()

  // Success is a full-page redirect to /gracias/ with an "¡Gracias!" heading.
  const noConfirmation = await page
    .waitForURL(/\/gracias\/?$/, { timeout: 20000 })
    .then(() => false)
    .catch(() => true)

  await page.screenshot({ path: 'prismalia-03-result.png' })

  if (noConfirmation) {
    // Could not confirm the /gracias redirect. Distinguish reCAPTCHA block vs real failure.
    const errorText = await page
      .locator('.wpforms-error, [role="alert"]')
      .first()
      .textContent()
      .catch(() => null)

    if (errorText && /recaptcha/i.test(errorText)) {
      throw new Error(`POSIBLE_BLOQUEO_RECAPTCHA: el formulario respondió con: "${errorText}"`)
    }
    throw new Error(
      'POSIBLE_BLOQUEO_RECAPTCHA (o formulario colgado): no se confirmó la redirección a /gracias/ tras el envío. ' +
        `Mensaje de error visible: ${errorText ?? 'ninguno'}. Revisar screenshot adjunto.`,
    )
  }

  await expect(page.locator('h1')).toContainText('Gracias')
})
