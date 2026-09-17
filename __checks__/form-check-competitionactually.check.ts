import { BrowserCheck } from 'checkly/constructs'
import * as path from 'path'

new BrowserCheck('form-check-competitionactually', {
  name: 'Form Check - Competition Actually (competitionactually.com)',
  activated: false, // manual/low mode: activate only after confirming local test results
  frequency: 1440,
  tags: ['contact-form', 'qa-status-check', 'phase-1-status-only'],
  locations: ['eu-central-1'],
  code: {
    entrypoint: path.join(__dirname, 'form-check-competitionactually.spec.ts'),
  },
})
