// Bun also loads `api/.env`, so without this the tests would write to the
// development database.
const database = URL.parse(process.env.DATABASE_URL ?? '')?.pathname.slice(1);

if (!database?.endsWith('_e2e')) {
	throw new Error(
		`Refusing to run tests against "${database ?? 'no database'}". ` +
			'Use `bun run test`, which runs them against the e2e database.'
	);
}

// The tests' own fake Paystack, so they neither need the e2e stack nor send
// its API webhooks.
process.env.FAKES_PORT = '0';
process.env.PAYSTACK_WEBHOOK_URL = '';

const { server } = await import('../src/test/fakes');

process.env.PAYSTACK_BASE_URL = server.url.origin;

export {};
