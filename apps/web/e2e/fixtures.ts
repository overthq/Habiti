import { execFileSync } from 'node:child_process';
import path from 'node:path';

import { expect, type Page } from '@playwright/test';

export { expect, test } from '@playwright/test';

const API_DIR = path.resolve(import.meta.dirname, '../../../api');

const runE2ECommand = (...args: string[]) =>
	JSON.parse(
		execFileSync('bun', ['run', '--silent', 'e2e', ...args], {
			cwd: API_DIR,
			encoding: 'utf8',
			// Keeps the API's logs out of the output.
			env: { ...process.env, LOG_LEVEL: 'fatal' }
		})
	);

type User = { id: string; name: string; email: string };
type Product = { id: string; name: string; unitPrice: number };
type Card = { last4: string };
type Order = { id: string };

// What each scenario returns is in api/src/test/factories.ts.
type Scenario = {
	merchant: User;
	shopper: User;
	store: { id: string; name: string };
	category: { name: string };
	products: [Product, Product, Product];
	card: Card;
	decliningCard: Card;
	orders: { unpaid: Order; readyForPickup: Order };
};

export const scenario = (name: string): Scenario =>
	runE2ECommand('scenario', name);

export const verificationCode = (email: string): string =>
	runE2ECommand('otp', email);

export const signIn = async (page: Page, email: string) => {
	// Some pages have their own "Sign in" button below the nav's.
	await page.getByRole('button', { name: 'Sign in' }).first().click();

	const login = page.getByRole('dialog', { name: 'Log in' });
	await login.getByLabel('Email').fill(email);
	await login.getByRole('button', { name: 'Send login link' }).click();

	const verify = page.getByRole('dialog', { name: 'Verify your code' });
	await verify.getByLabel('Verification code').fill(verificationCode(email));
	await verify.getByRole('button', { name: 'Submit' }).click();

	await expect(page.getByRole('button', { name: 'Account' })).toBeVisible();
};

export const formatNaira = (kobo: number) =>
	new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN' }).format(
		kobo / 100
	);
