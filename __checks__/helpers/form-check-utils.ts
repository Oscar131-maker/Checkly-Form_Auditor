import { Page } from '@playwright/test'

/**
 * Shared QA test-data conventions for all form checks in this project.
 * Values are intentionally identifiable as test/monitoring traffic.
 */
export const QA_NAME = 'Monitoreo QA'
export const QA_MESSAGE = 'Prueba automática de monitoreo — ignorar'
export const QA_PHONE = '600000000'

export function qaEmail(slug: string): string {
  return `monitoreo+${slug}@qa-monitoring.example.com`
}

/**
 * Second-layer verification: notifies an external Power Automate flow
 * (triggered via "When an HTTP request is received") after EVERY run of a
 * form check, regardless of whether it passed or failed. Checkly's own
 * Alert Channels only fire on failure/recovery transitions, which would
 * miss the most important case here — the UI reports SUCCESS, but the
 * notification email never actually lands in the inbox — so we call this
 * webhook directly from the test instead.
 *
 * Reads the target URL from the `EMAIL_VERIFICATION_WEBHOOK_URL` env var
 * (configure with `npx checkly env add EMAIL_VERIFICATION_WEBHOOK_URL "<url>"`).
 * If unset, this is a no-op — safe to leave in specs for sites where the
 * Power Automate flow hasn't been wired up yet.
 *
 * Never throws: a failure to reach the webhook must not affect the
 * check's own pass/fail result.
 */
export interface EmailVerificationPayload {
  /** Short site identifier, matches the suffix used by qaEmail(), e.g. "mentabeauty". */
  slug: string
  /** Human-readable site URL, for the Power Automate report. */
  siteUrl: string
  /** The unique QA email address used for this site's form submission. */
  qaEmail: string
  /** Whether the Checkly UI-level check considered the submission a success. */
  outcome: 'SUCCESS' | 'FAILURE'
  /** Short detail: the success method/text, or the error message, for context in the report. */
  detail: string
  /** ISO timestamp of when the form was submitted, so Power Automate can window its mailbox search. */
  submittedAt: string
}

export async function notifyEmailVerificationWebhook(payload: EmailVerificationPayload): Promise<void> {
  const url = process.env.EMAIL_VERIFICATION_WEBHOOK_URL
  if (!url) {
    return
  }
  try {
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
  } catch (err) {
    console.warn('AVISO: no se pudo notificar al webhook de verificación de email (no afecta el resultado del check):', err)
  }
}

/**
 * Applies the `X-QA-Monitoring-Token` header (used by the
 * `qa-recaptcha-bypass.php` WPCode snippet installed on each site) to all
 * subsequent requests on this page. Reads the shared secret from the
 * `QA_MONITORING_BYPASS_SECRET` environment variable (configured via
 * `npx checkly env add QA_MONITORING_BYPASS_SECRET "<secret>"`).
 *
 * If the env var is not set, this is a no-op: the check will run without
 * the bypass and reCAPTCHA will apply normally (useful for confirming the
 * bypass snippet itself is working, by comparing behavior with/without it).
 */
export async function applyQaRecaptchaBypassHeader(page: Page): Promise<void> {
  const secret = process.env.QA_MONITORING_BYPASS_SECRET
  if (!secret) {
    return
  }
  await page.setExtraHTTPHeaders({ 'X-QA-Monitoring-Token': secret })
}

/**
 * Detects a WAF/anti-bot challenge page (e.g. Cloudflare "Just a moment...",
 * "Bot Verification") served instead of the real page content. This is a
 * DISTINCT failure category from reCAPTCHA v3 form-submission scoring: it
 * means the site's edge/WAF blocked the request from Checkly's cloud IP
 * before the page (and form) ever rendered, so the form itself was never
 * reachable. Throws a clearly labeled error if detected.
 */
export async function assertNoWafChallenge(page: Page): Promise<void> {
  const pageTitle = await page.title().catch(async (err) => {
    // Some sites trigger a client-side redirect/reload right after the
    // `load` event (e.g. WAF/anti-bot JS challenge), which destroys the
    // execution context mid-read. Wait for the page to settle and retry
    // once instead of failing the whole check on a transient race.
    if (!/execution context was destroyed/i.test(err instanceof Error ? err.message : String(err))) {
      throw err
    }
    await page.waitForLoadState('load').catch(() => {})
    return page.title()
  })
  const bodyText = await page
    .locator('body')
    .innerText()
    .catch(() => '')
  const looksLikeChallenge =
    /just a moment|checking your browser|attention required|cloudflare|bot verification|verifying you are human|access denied/i.test(
      `${pageTitle} ${bodyText}`,
    )
  if (looksLikeChallenge) {
    throw new Error(
      'POSIBLE_BLOQUEO_DE_WAF (no de reCAPTCHA): la página devolvió lo que parece un challenge de ' +
        `Cloudflare/anti-bot en lugar del contenido real. Título: "${pageTitle}". Revisar screenshot adjunto ` +
        'y considerar si la IP de la infraestructura en la nube de Checkly está siendo bloqueada por el WAF del sitio.',
    )
  }
}

/**
 * After submitting a native Elementor Pro form, inspects the
 * `.elementor-message` node injected by Elementor's AJAX handler and
 * classifies the outcome into one of three buckets:
 *
 *  - SUCCESS: `.elementor-message-success` class present.
 *  - Throws "POSIBLE_BLOQUEO_RECAPTCHA": the message text mentions reCAPTCHA
 *    (Elementor's own wording for a failed score/validation), OR no message
 *    ever appeared (silent hang), both of which are consistent with a
 *    reCAPTCHA v3 low-score block from cloud infrastructure, NOT a broken
 *    form.
 *  - Throws "FALLO_REAL_DE_FORMULARIO": any other error message (server
 *    error, broken field, etc.).
 *
 * This function does not swallow errors — it throws so the Checkly check
 * is marked as failed, but with a clearly labeled reason in the error
 * message/logs, per the "status only" scope of this monitoring phase.
 */
export async function assertElementorFormOutcome(
  page: Page,
  opts: { messageSelector?: string; timeoutMs?: number } = {},
): Promise<{ outcome: 'SUCCESS'; text: string }> {
  const messageSelector = opts.messageSelector ?? '.elementor-message'
  const timeoutMs = opts.timeoutMs ?? 15000
  const message = page.locator(messageSelector).first()

  const appeared = await message
    .waitFor({ state: 'visible', timeout: timeoutMs })
    .then(() => true)
    .catch(() => false)

  if (!appeared) {
    throw new Error(
      'POSIBLE_BLOQUEO_RECAPTCHA (o formulario colgado): no apareció ningún mensaje de éxito/error ' +
        `tras el envío dentro de ${timeoutMs}ms. Revisar screenshot adjunto. No se confirma que el ` +
        'formulario esté roto: podría ser un bloqueo silencioso de reCAPTCHA v3 por bajo score desde ' +
        'la infraestructura en la nube de Checkly.',
    )
  }

  const text = (await message.textContent())?.trim() ?? ''
  const isSuccess = await message.evaluate((el) => el.classList.contains('elementor-message-success'))

  if (isSuccess) {
    return { outcome: 'SUCCESS', text }
  }

  if (/recaptcha/i.test(text)) {
    throw new Error(`POSIBLE_BLOQUEO_RECAPTCHA: el formulario respondió con: "${text}"`)
  }

  throw new Error(`FALLO_REAL_DE_FORMULARIO: el formulario respondió con: "${text}"`)
}

/**
 * Heuristic to recognize a "thank you" / confirmation page URL. Used only to
 * WARN when a redirect happens to a URL that doesn't look like a
 * confirmation page (helps catch forms that redirect somewhere unexpected,
 * e.g. back to the homepage, which could indicate a misconfigured or
 * "forgotten" thank-you page). Not used to fail the check on its own.
 */
const THANK_YOU_URL_PATTERN = /gracias|thank[-_]?you|success|confirmaci[oó]n|enviado|enviada/i

/**
 * Resolves with the value of whichever promise in `promises` FULFILLS
 * first (unlike `Promise.race`, a promise that REJECTS does not "win" the
 * race — we keep waiting for the others). Resolves to `null` if all of the
 * promises reject.
 */
function firstFulfilled<T>(promises: Promise<T>[]): Promise<T | null> {
  return new Promise((resolve) => {
    let pending = promises.length
    let settled = false
    for (const p of promises) {
      p.then((value) => {
        if (!settled) {
          settled = true
          resolve(value)
        }
      }).catch(() => {
        pending -= 1
        if (pending === 0 && !settled) {
          resolve(null)
        }
      })
    }
  })
}

/**
 * Generalized success detector for Elementor Pro Forms that covers BOTH
 * common success patterns observed across sites:
 *
 *  1. Inline AJAX message (`.elementor-message-success`) on the same page.
 *  2. A full-page REDIRECT to a separate "thank you" page (Elementor's
 *     "Redirect to a Page/URL" success action) — many sites in this project
 *     are configured this way instead of showing an inline message.
 *
 * Whichever happens FIRST after submit is used to determine the outcome, so
 * this does not require knowing in advance which pattern a given site uses.
 * The resulting `method` and `finalUrl`/`text` are returned so the caller
 * (and the Checkly check logs/report) can record which pattern was used —
 * this is what lets us notice, over time, if a site's thank-you page
 * redirect ever silently disappears (e.g. someone reconfigures the form).
 */
export async function assertFormSubmissionOutcome(
  page: Page,
  opts: { messageSelector?: string; timeoutMs?: number } = {},
): Promise<
  | { outcome: 'SUCCESS'; method: 'redirect'; finalUrl: string; looksLikeThankYouUrl: boolean }
  | { outcome: 'SUCCESS'; method: 'inline-message'; text: string }
> {
  const messageSelector = opts.messageSelector ?? '.elementor-message'
  const timeoutMs = opts.timeoutMs ?? 15000
  const startUrl = page.url()

  type RaceResult = { type: 'redirect' } | { type: 'message' }

  const redirectResult: Promise<RaceResult> = page
    .waitForURL((url) => url.toString() !== startUrl, { timeout: timeoutMs })
    .then(() => ({ type: 'redirect' }))

  const messageLocator = page.locator(messageSelector).first()
  const messageResult: Promise<RaceResult> = messageLocator
    .waitFor({ state: 'visible', timeout: timeoutMs })
    .then(() => ({ type: 'message' }))

  const winner = await firstFulfilled([redirectResult, messageResult])

  if (winner?.type === 'redirect') {
    const finalUrl = page.url()
    const looksLikeThankYouUrl = THANK_YOU_URL_PATTERN.test(finalUrl)
    if (!looksLikeThankYouUrl) {
      console.warn(
        `AVISO_REDIRECT_INESPERADO: el formulario redirigió a "${finalUrl}" tras el envío, pero esa URL ` +
          'no contiene ninguna palabra típica de página de agradecimiento (gracias/thank-you/success/' +
          'confirmación). Verificar manualmente si esto es realmente un envío exitoso o si la página de ' +
          'agradecimiento fue mal configurada/perdida.',
      )
    }
    return { outcome: 'SUCCESS', method: 'redirect', finalUrl, looksLikeThankYouUrl }
  }

  if (winner?.type === 'message') {
    const text = (await messageLocator.textContent())?.trim() ?? ''
    const isSuccess = await messageLocator.evaluate((el) => el.classList.contains('elementor-message-success'))

    if (isSuccess) {
      return { outcome: 'SUCCESS', method: 'inline-message', text }
    }

    if (/recaptcha/i.test(text)) {
      throw new Error(`POSIBLE_BLOQUEO_RECAPTCHA: el formulario respondió con: "${text}"`)
    }

    throw new Error(`FALLO_REAL_DE_FORMULARIO: el formulario respondió con: "${text}"`)
  }

  throw new Error(
    'POSIBLE_BLOQUEO_RECAPTCHA (o formulario colgado): no apareció ningún mensaje de éxito/error ni se ' +
      `detectó redirección tras el envío dentro de ${timeoutMs}ms. Revisar screenshot adjunto. No se ` +
      'confirma que el formulario esté roto: podría ser un bloqueo silencioso de reCAPTCHA v3 por bajo ' +
      'score desde la infraestructura en la nube de Checkly.',
  )
}
