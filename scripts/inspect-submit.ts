/**
 * One-time exploratory submission per site using clearly-marked QA test
 * data, to capture the REAL success/error DOM markup that Elementor (or
 * WPForms, for prismalia.com) injects after an AJAX form submit. This is
 * necessary because that markup does not exist in the DOM before submit.
 *
 * Run with: npx tsx scripts/inspect-submit.ts
 */
import { chromium } from '@playwright/test'
import fs from 'fs'
import path from 'path'

const SHOT_DIR = path.join(__dirname, '..', 'inspection-screenshots')
fs.mkdirSync(SHOT_DIR, { recursive: true })

const QA_NAME = 'Monitoreo QA'
const QA_MESSAGE = 'Prueba automática de monitoreo — ignorar'

type Site = {
  slug: string
  url: string
  fill: (page: import('@playwright/test').Page) => Promise<void>
  submit: (page: import('@playwright/test').Page) => Promise<void>
}

const SITES: Site[] = [
  {
    slug: 'prismalia',
    url: 'https://prismalia.com/',
    fill: async (page) => {
      const form = page.locator('#wpforms-form-24235')
      await form.locator('input[name="wpforms[fields][6]"]').fill(QA_NAME)
      await form.locator('input[name="wpforms[fields][7]"]').fill('600000000')
      await form.locator('input[name="wpforms[fields][1]"]').fill('monitoreo+prismalia@qa-monitoring.example.com')
      await form.locator('textarea[name="wpforms[fields][2]"]').fill(QA_MESSAGE)
      await form.locator('input[name="wpforms[fields][11][]"]').check()
    },
    submit: async (page) => {
      await page.locator('#wpforms-form-24235 .wpforms-submit').click()
    },
  },
  {
    slug: 'asociacionappa',
    url: 'https://www.asociacionappa.es/contacto/',
    fill: async (page) => {
      const form = page.locator('form.elementor-form')
      await form.locator('#form-field-name').fill(QA_NAME)
      await form.locator('#form-field-email').fill('monitoreo+asociacionappa@qa-monitoring.example.com')
      await form.locator('#form-field-field_3fec535').fill('QA Monitoring')
      await form.locator('#form-field-message').fill('600000000')
      await form.locator('#form-field-field_949e425').fill('Prueba automática de monitoreo')
      await form.locator('#form-field-field_2c31796').fill(QA_MESSAGE)
      await form.locator('#form-field-field_b2d3c97').check()
    },
    submit: async (page) => {
      await page.locator('form.elementor-form button[type="submit"]').click()
    },
  },
  {
    slug: 'aprocm',
    url: 'https://aprocm.com/contacto/',
    fill: async (page) => {
      const form = page.locator('form.elementor-form')
      await form.locator('#form-field-name').fill(QA_NAME)
      await form.locator('#form-field-email').fill('monitoreo+aprocm@qa-monitoring.example.com')
      await form.locator('#form-field-message').fill(QA_MESSAGE)
    },
    submit: async (page) => {
      await page.locator('form.elementor-form button[type="submit"]').click()
    },
  },
  {
    slug: 'mentabeauty',
    url: 'https://mentabeauty.es/contacto',
    fill: async (page) => {
      const form = page.locator('form.elementor-form')
      await form.locator('#form-field-name').fill(QA_NAME)
      await form.locator('#form-field-telefono').fill('600000000')
      await form.locator('#form-field-email').fill('monitoreo+mentabeauty@qa-monitoring.example.com')
      await form.locator('#form-field-message').fill(QA_MESSAGE)
      await form.locator('#form-field-field_5b88e00').selectOption({ index: 1 })
      await form.locator('#form-field-field_74a68a1').check()
    },
    submit: async (page) => {
      await page.locator('form.elementor-form button[type="submit"]').click()
    },
  },
  {
    slug: 'psymtec',
    url: 'https://psymtec.es/contacto/',
    fill: async (page) => {
      const form = page.locator('form.elementor-form')
      await form.locator('#form-field-name').fill(QA_NAME)
      await form.locator('#form-field-field_8e5a28b').fill('QA')
      await form.locator('#form-field-email').fill('monitoreo+psymtec@qa-monitoring.example.com')
      await form.locator('#form-field-message').fill(QA_MESSAGE)
      await form.locator('#form-field-field_deb4716').check()
    },
    submit: async (page) => {
      await page.locator('form.elementor-form button[type="submit"]').click()
    },
  },
  {
    slug: 'competitionactually',
    url: 'https://competitionactually.com/contact/',
    fill: async (page) => {
      const form = page.locator('form.elementor-form')
      await form.locator('#form-field-name').fill(QA_NAME)
      await form.locator('#form-field-email').fill('monitoreo+competitionactually@qa-monitoring.example.com')
      await form.locator('#form-field-message').fill(QA_MESSAGE)
    },
    submit: async (page) => {
      await page.locator('form.elementor-form button[type="submit"]').click()
    },
  },
]

async function run(site: Site) {
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } } as any)
  const consoleErrors: string[] = []
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text())
  })
  try {
    await page.goto(site.url, { waitUntil: 'load', timeout: 45000 })
    await page.waitForTimeout(1500)
    await site.fill(page)
    await site.submit(page)
    // Wait for AJAX response / DOM mutation
    await page.waitForTimeout(6000)

    const successText = await page.evaluate(() => {
      const selectors = [
        '.elementor-message-success',
        '.elementor-message',
        '.wpforms-confirmation-container',
        '.wpforms-confirmation-scroll',
        '[role="alert"]',
      ]
      const found: Record<string, string | null> = {}
      for (const sel of selectors) {
        const el = document.querySelector(sel)
        found[sel] = el ? (el.textContent || '').trim().slice(0, 300) : null
      }
      return found
    })

    await page.screenshot({ path: path.join(SHOT_DIR, `${site.slug}.png`), fullPage: true })

    console.log(`\n=== ${site.slug} ===`)
    console.log('successText candidates:', JSON.stringify(successText, null, 2))
    console.log('console errors:', consoleErrors.slice(0, 10))
  } catch (err) {
    console.log(`\n=== ${site.slug} ERROR ===`)
    console.log((err as Error).message)
    await page.screenshot({ path: path.join(SHOT_DIR, `${site.slug}-error.png`), fullPage: true }).catch(() => {})
  } finally {
    await browser.close()
  }
}

async function main() {
  for (const site of SITES) {
    await run(site)
  }
}

main()
