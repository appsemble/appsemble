import { defineConfig, devices } from '@playwright/test';

const { APPSEMBLE_REVIEW_DOMAIN, APPSEMBLE_STAGING_DOMAIN, CI, CI_MERGE_REQUEST_IID, E2E_HOST } =
  process.env;

// Static UI tests scan fake sites, so their accessibility metrics stay out of the published report.
const staticOutputDir = 'test-results/static';

/**
 * See https://playwright.dev/docs/test-configuration.
 */
export default defineConfig({
  testMatch: '**/*.spec.ts',
  // Run tests in parallel
  fullyParallel: true,
  // Fail the build on CI if you accidentally left test.only in the source code.
  forbidOnly: Boolean(CI),
  // Retry on CI only
  retries: CI ? 2 : 0,
  // Amount of workers to run tests with
  workers: CI ? 2 : 1,
  // Reporter to use. See https://playwright.dev/docs/test-reporters
  reporter: [
    // Written to the repository root, so attachment paths resolve against the CI job artifacts
    ['junit', { outputFile: '../../junit.xml' }],
    // CI shards write blob reports, which the `e2e report` job merges into one HTML report
    CI ? ['blob'] : ['html', { open: 'never' }],
  ],
  // Prevent the pipeline from timing out
  maxFailures: 6,
  // Overall test timeout - increased for CI stability with cold server starts
  timeout: 60_000,
  // Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions.
  use: {
    // Base URL to use in actions like `await page.goto('/')`.
    baseURL: CI
      ? (E2E_HOST ??
        `https://${
          CI_MERGE_REQUEST_IID
            ? `${CI_MERGE_REQUEST_IID}.${APPSEMBLE_REVIEW_DOMAIN || 'appsemble.review'}`
            : APPSEMBLE_STAGING_DOMAIN || 'staging.appsemble.eu'
        }`)
      : 'http://localhost:9999',
    // Collect trace when retrying the failed test. See https://playwright.dev/docs/trace-viewer
    trace: 'on-first-retry',
    video: 'on',
    ignoreHTTPSErrors: true,
    // Navigation timeout for page.goto() - increased for CI stability
    navigationTimeout: 60_000,
  },

  // Configure projects for major browsers
  projects: [
    {
      name: 'static-chromium',
      testDir: './tests/static-ui',
      outputDir: staticOutputDir,
      use: { ...devices['Desktop Chrome'] },
      fullyParallel: true,
    },
    {
      name: 'static-firefox',
      testDir: './tests/static-ui',
      outputDir: staticOutputDir,
      use: { ...devices['Desktop Firefox'] },
      fullyParallel: true,
    },
    {
      name: 'static-safari',
      testDir: './tests/static-ui',
      outputDir: staticOutputDir,
      // In WebKit, `page.route()` misses the requests of a page that a service worker controls.
      use: { ...devices['Desktop Safari'], serviceWorkers: 'block' },
      fullyParallel: true,
    },
    {
      name: 'create-accounts',
      testMatch: /create-accounts\.setup\.ts/,
      teardown: 'teardown-accounts',
    },
    {
      name: 'chromium',
      testIgnore: '**/static-ui/**',
      use: { ...devices['Desktop Chrome'] },
      dependencies: ['create-accounts'],
    },
    {
      name: 'firefox',
      testIgnore: '**/static-ui/**',
      use: { ...devices['Desktop Firefox'] },
      dependencies: ['create-accounts'],
    },
    {
      name: 'webkit',
      testIgnore: '**/static-ui/**',
      use: { ...devices['Desktop Safari'], serviceWorkers: 'block' },
      dependencies: ['create-accounts'],
    },
    { name: 'teardown-accounts', testMatch: /teardown-accounts\.setup\.ts/ },
  ],
});
