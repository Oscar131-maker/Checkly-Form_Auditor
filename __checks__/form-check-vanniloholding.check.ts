import { BrowserCheck } from 'checkly/constructs'
import * as path from 'path'

new BrowserCheck('form-check-vanniloholding', {
  name: 'Form Check - Vannilo Holding (vanniloholding.com)',
  activated: false, // manual/low mode: activate only after confirming local test results
  frequency: 1440,
  tags: ['contact-form', 'qa-status-check', 'phase-1-status-only'],
  locations: ['eu-central-1'],
  code: {
    entrypoint: path.join(__dirname, 'form-check-vanniloholding.spec.ts'),
  },
})
