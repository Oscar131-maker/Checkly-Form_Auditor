import { BrowserCheck } from 'checkly/constructs'
import * as path from 'path'

new BrowserCheck('form-check-asociacionappa', {
  name: 'Form Check - Asociacion APPA (asociacionappa.es) [FORMULARIO OCULTO - REVISAR]',
  activated: false, // manual/low mode: activate only after confirming local test results
  frequency: 1440,
  tags: ['contact-form', 'qa-status-check', 'phase-1-status-only', 'needs-manual-review'],
  locations: ['eu-central-1'],
  code: {
    entrypoint: path.join(__dirname, 'form-check-asociacionappa.spec.ts'),
  },
})
