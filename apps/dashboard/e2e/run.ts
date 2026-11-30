import { $ } from 'bun';
import { readdirSync } from 'fs';
import path from 'path';

import prisma from '../../../api/src/config/prisma';
import { scenarios, verificationCode } from '../../../api/src/test/factories';

const FLOWS = path.join(import.meta.dir, 'flows');
const ARTIFACTS = path.resolve(
	import.meta.dir,
	'../../../.e2e-artifacts/dashboard'
);

// The `__expo_disable_*` params turn off the dev client's onboarding, its
// floating tools button (which sits over header buttons) and its launch menu.
const DEV_CLIENT_LINK = `exp+habiti-dashboard://expo-development-client/?__expo_url=${encodeURIComponent('http://localhost:8182')}&__expo_disable_onboarding=1&__expo_disable_fab=1&__expo_disable_auto_launch=1`;

for (const url of [
	'http://localhost:4100/health/live',
	'http://localhost:4110/health',
	'http://localhost:8182/status'
]) {
	const up = await fetch(url).then(
		res => res.ok,
		() => false
	);

	if (!up) {
		console.error(`${url} is down. Start the stack with \`bun stack --e2e\`.`);
		process.exit(1);
	}
}

const flatten = (value: object, prefix = ''): [string, unknown][] =>
	Object.entries(value).flatMap(([key, child]) => {
		const name = `${prefix}${key.toUpperCase()}`;

		return child && typeof child === 'object'
			? flatten(child, `${name}_`)
			: [[name, child] as [string, unknown]];
	});

const filters = process.argv.slice(2);
const flows = readdirSync(FLOWS).filter(
	flow => !filters.length || filters.some(word => flow.includes(word))
);

// Maestro flows cannot run commands, so verification-code.js fetches from here.
Bun.serve({
	port: 4120,
	hostname: '127.0.0.1',
	fetch: async req =>
		new Response(
			await verificationCode(new URL(req.url).searchParams.get('email') ?? '')
		)
});

const failures: string[] = [];

for (const flow of flows) {
	const file = path.join(FLOWS, flow);
	const name = (await Bun.file(file).text()).match(/^# scenario: (\w+)/)?.[1];

	if (!name || !(name in scenarios)) {
		throw new Error(`${flow} must start with "# scenario: <name>"`);
	}

	console.log(`\n▸ ${flow} (${name})`);

	const state = await scenarios[name as keyof typeof scenarios](prisma);
	const vars = flatten({ ...state, dev_client_link: DEV_CLIENT_LINK });
	const args = vars.flatMap(([key, value]) => ['-e', `${key}=${value}`]);
	const { exitCode } =
		await $`maestro test ${args} --test-output-dir ${path.join(ARTIFACTS, flow)} ${file}`.nothrow();

	if (exitCode !== 0) failures.push(flow);
}

console.log(
	failures.length
		? `\nFailed: ${failures.join(', ')}\nScreenshots and logs: ${ARTIFACTS}`
		: `\nAll ${flows.length} flows passed.`
);

process.exit(failures.length ? 1 : 0);
