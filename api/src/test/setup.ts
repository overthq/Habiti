// Bun also loads `api/.env`, so without this the tests would write to the
// development database.
const database = URL.parse(process.env.DATABASE_URL ?? '')?.pathname.slice(1);

if (!database?.endsWith('_e2e')) {
	throw new Error(
		`Refusing to run tests against "${database ?? 'no database'}". ` +
			'Use `bun run test`, which runs them against the e2e database.'
	);
}
