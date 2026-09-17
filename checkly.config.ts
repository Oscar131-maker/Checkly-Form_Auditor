import { defineConfig } from 'checkly'

/**
 * See https://www.checklyhq.com/docs/cli/project-structure/
 */
const config = defineConfig({
  /* A human friendly name for your project */
  projectName: 'checkly-checker',
  /** A logical ID that needs to be unique across your Checkly account,
  * See https://www.checklyhq.com/docs/cli/constructs/ to learn more about logical IDs.
  */
  logicalId: 'checkly-checker',
  /* Sets default values for Checks */
  checks: {
    /* Manual/low frequency during this validation phase. Checks are also
     * created with `activated: false`, so no scheduled runs happen until
     * we explicitly confirm results and flip them on. */
    frequency: 1440,
    /* Checkly data centers to run your Checks as monitors */
    locations: ['eu-central-1'],
    /** The Checkly Runtime identifier, determining npm packages and the Node.js version available at runtime.
     * See https://www.checklyhq.com/docs/cli/npm-packages/
     */
    runtimeId: '2025.04',
    /* A glob pattern that matches the Checks inside your repo, see https://www.checklyhq.com/docs/constructs/including-checks/#checks-checkmatch */
    checkMatch: '**/__checks__/**/*.check.ts',
    /* Global configuration option for Browser and Multistep checks. See https://www.checklyhq.com/docs/browser-checks/playwright-test/#global-configuration */
    playwrightConfig: {
      timeout: 45000,
      use: {
        viewport: { width: 1280, height: 900 },
      },
    },
    /* We define each check explicitly via BrowserCheck constructs in *.check.ts,
     * so automatic *.spec.ts discovery is intentionally disabled to avoid
     * creating duplicate checks for the same Playwright script. */
  },
  cli: {
    /* The default datacenter location to use when running npx checkly test */
    runLocation: 'eu-central-1',
    /* An array of default reporters to use when a reporter is not specified with the "--reporter" flag */
    reporters: ['list'],
    /* How many times to retry a failing test run when running `npx checkly test` or `npx checkly trigger` (max. 3) */
    retries: 0,
  },
})

export default config
