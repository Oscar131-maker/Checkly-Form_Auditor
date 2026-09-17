import 'dotenv/config'
import { chromium } from '@playwright/test'

async function main() {
  const secret = process.env.QA_MONITORING_BYPASS_SECRET
  console.log('Secret loaded from env:', secret ? `${secret.slice(0, 6)}...(${secret.length} chars)` : 'MISSING')

  const browser = await chromium.launch()
  const page = await browser.newPage()

  page.on('request', (req) => {
    if (req.url().includes('admin-ajax.php')) {
      console.log('--- REQUEST to admin-ajax.php ---')
      console.log('Headers:', JSON.stringify(req.headers(), null, 2))
      console.log('PostData:', req.postData()?.slice(0, 500))
    }
  })
  page.on('response', async (res) => {
    if (res.url().includes('admin-ajax.php')) {
      console.log('--- RESPONSE from admin-ajax.php ---')
      console.log('Status:', res.status())
      console.log('Response headers:', JSON.stringify(res.headers(), null, 2))
      try {
        const body = await res.text()
        console.log('Body:', body.slice(0, 2000))
      } catch (e) {
        console.log('Could not read body:', e)
      }
    }
  })

  await page.goto('https://mentabeauty.es/contacto', { waitUntil: 'load' })
  if (secret) {
    await page.setExtraHTTPHeaders({ 'X-QA-Monitoring-Token': secret })
  }

  // Dismiss cookie consent banner if present, so it doesn't block Elementor's JS.
  const acceptBtn = page.getByRole('button', { name: /aceptar/i }).first()
  const hasBanner = await acceptBtn.isVisible({ timeout: 5000 }).catch(() => false)
  if (hasBanner) {
    console.log('Cookie banner detected, clicking Aceptar...')
    await acceptBtn.click()
    await page.waitForTimeout(1000)
  } else {
    console.log('No cookie banner detected.')
  }

  await page.screenshot({ path: 'debug-menta2-00-loaded.png' })

  const form = page.locator('form.elementor-form').first()
  await form.waitFor({ state: 'visible', timeout: 15000 })
  console.log('Form found and visible.')

  await form.locator('#form-field-name').fill('Monitoreo QA')
  await form.locator('#form-field-telefono').fill('600000000')
  await form.locator('#form-field-email').fill('monitoreo+debug@qa-monitoring.example.com')
  await form.locator('#form-field-message').fill('Prueba automática de monitoreo — ignorar')
  await form.locator('#form-field-field_5b88e00').selectOption({ index: 1 })
  await form.locator('#form-field-field_74a68a1').check()
  console.log('Form filled.')
  await page.screenshot({ path: 'debug-menta2-01-filled.png' })

  await form.locator('button[type="submit"]').click()
  console.log('Submit clicked, waiting...')
  await page.waitForTimeout(8000)
  await page.screenshot({ path: 'debug-menta2-02-result.png' })
  console.log('Final URL:', page.url())
  const bodyText = await page.locator('body').innerText().catch(() => '(could not read body)')
  console.log('Body text (first 1000 chars):', bodyText.slice(0, 1000))

  await browser.close()
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
