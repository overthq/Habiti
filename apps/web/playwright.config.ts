import { defineConfig, devices } from '@playwright/test';

const CI = Boolean(process.env.CI);
const ARTIFACTS = '../../.e2e-artifacts/web';

export default defineConfig({
	testDir: './e2e',
	outputDir: `${ARTIFACTS}/results`,
	fullyParallel: true,
	forbidOnly: CI,
	retries: 0,
	workers: CI ? 2 : 4,
	timeout: 60_000,
	expect: { timeout: 10_000 },
	reporter: [
		['list'],
		['html', { outputFolder: `${ARTIFACTS}/report`, open: 'never' }]
	],
	use: {
		baseURL: 'http://localhost:3100',
		// GitHub's runners ship Chrome, so CI skips downloading Chromium.
		...(CI && { channel: 'chrome' }),
		trace: 'retain-on-failure',
		screenshot: 'only-on-failure',
		video: 'retain-on-failure'
	},
	projects: [
		{ name: 'desktop', use: { ...devices['Desktop Chrome'] } },
		{
			name: 'mobile',
			use: { ...devices['Pixel 7'] },
			grep: /@mobile/
		}
	],
	webServer: [
		{
			command: 'bun run --cwd ../../api dev:e2e',
			url: 'http://localhost:4100/health/live',
			reuseExistingServer: !CI,
			timeout: 60_000
		},
		{
			command: 'bun run --cwd ../../api fakes:e2e',
			url: 'http://localhost:4110/health',
			reuseExistingServer: !CI
		},
		{
			command: 'bun run dev:e2e',
			url: 'http://localhost:3100',
			reuseExistingServer: !CI,
			timeout: 120_000
		}
	]
});
