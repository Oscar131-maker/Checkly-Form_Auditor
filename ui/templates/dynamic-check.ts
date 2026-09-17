import { BrowserCheck } from 'checkly/constructs'
import * as path from 'path'

new BrowserCheck('form-check-{{slug}}', {
  name: 'Dynamic Form Check - {{name}} ({{siteUrl}})',
  activated: false,
  frequency: 1440,
  tags: ['dynamic-form-check', 'contact-form'],
  locations: ['eu-central-1'],
  code: {
    entrypoint: path.join(__dirname, 'form-check-{{slug}}.spec.ts'),
  },
})
