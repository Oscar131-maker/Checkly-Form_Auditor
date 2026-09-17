/**
 * Exploratory script: navigates to each target URL, locates Elementor
 * contact forms, and dumps the real selectors (form id/class, input
 * name/id/type, submit button, and success-message container) so we
 * can write accurate Browser Checks per site.
 *
 * Run with: npx tsx scripts/inspect-forms.ts
 * (or: npx ts-node scripts/inspect-forms.ts)
 */
import { chromium } from '@playwright/test'

const SITES = [
  { slug: 'prismalia', url: 'https://prismalia.com/' },
  { slug: 'asociacionappa', url: 'https://www.asociacionappa.es/contacto/' },
  { slug: 'aprocm', url: 'https://aprocm.com/contacto/' },
  { slug: 'mentabeauty', url: 'https://mentabeauty.es/contacto' },
  { slug: 'psymtec', url: 'https://psymtec.es/contacto/' },
  { slug: 'competitionactually', url: 'https://competitionactually.com/contact/' },
]

async function inspectSite(url: string) {
  const browser = await chromium.launch()
  const page = await browser.newPage()
  try {
    await page.goto(url, { waitUntil: 'networkidle', timeout: 45000 })
  } catch (e) {
    await page.goto(url, { waitUntil: 'load', timeout: 45000 }).catch(() => {})
  }

  // Elementor forms are wrapped in .elementor-widget-form / form.elementor-form
  const result = await page.evaluate(() => {
    const forms = Array.from(document.querySelectorAll('form.elementor-form, form[class*="elementor"], form'))
    return forms.map((form) => {
      const el = form as HTMLFormElement
      const container = el.closest('[class*="elementor-widget-form"]') as HTMLElement | null
      const fields = Array.from(el.querySelectorAll('input, textarea, select')).map((f) => {
        const field = f as HTMLInputElement
        return {
          tag: field.tagName.toLowerCase(),
          type: field.type || null,
          name: field.name || null,
          id: field.id || null,
          placeholder: field.placeholder || null,
          required: field.required || false,
          classList: field.className || null,
        }
      })
      const submit = el.querySelector('button[type="submit"], button.elementor-button, input[type="submit"]')
      return {
        formId: el.id || null,
        formClass: el.className || null,
        formName: el.getAttribute('name') || null,
        containerClass: container ? container.className : null,
        containerDataId: container ? container.getAttribute('data-id') : null,
        fields,
        submitSelector: submit
          ? {
              tag: submit.tagName.toLowerCase(),
              text: submit.textContent?.trim() || null,
              classList: (submit as HTMLElement).className || null,
            }
          : null,
      }
    })
  })

  // Common Elementor success/error message containers
  const successCandidates = await page.evaluate(() => {
    const selectors = [
      '.elementor-message-success',
      '.elementor-form .elementor-message',
      '[role="alert"]',
      '.elementor-form-success-message',
    ]
    return selectors.filter((sel) => document.querySelector(sel) !== null)
  })

  await browser.close()
  return { forms: result, successMessageSelectorsPresentBeforeSubmit: successCandidates }
}

async function main() {
  for (const site of SITES) {
    console.log('\n================================================')
    console.log(`SITE: ${site.slug} -> ${site.url}`)
    console.log('================================================')
    try {
      const data = await inspectSite(site.url)
      console.log(JSON.stringify(data, null, 2))
    } catch (err) {
      console.log('ERROR inspecting site:', (err as Error).message)
    }
  }
}

main()
