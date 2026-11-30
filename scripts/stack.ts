import { $ } from 'bun';
import path from 'path';

const services = [
	{ name: 'api', cwd: 'api', dev: 'dev', e2e: 'dev:e2e' },
	{ name: 'fakes', cwd: 'api', dev: 'fakes', e2e: 'fakes:e2e' },
	{ name: 'web', cwd: 'apps/web', dev: 'dev', e2e: 'dev:e2e' },
	{ name: 'admin', cwd: 'apps/admin', dev: 'dev' },
	{ name: 'app', cwd: 'apps/app', dev: 'start' },
	{ name: 'dashboard', cwd: 'apps/dashboard', dev: 'start', e2e: 'start:e2e' }
];

const args = process.argv.slice(2);
const env = args.includes('--e2e') ? 'e2e' : 'dev';
const session = env === 'e2e' ? 'Habiti E2E' : 'Habiti';
const names = args.filter(arg => arg !== '--e2e');

if (names[0] === 'down') {
	await $`rex kill ${session}`;
	process.exit();
}

const available = services.filter(service => service[env]);
const unknown = names.find(name => !available.some(s => s.name === name));

if (unknown) {
	console.error(
		`No service "${unknown}". Usage: bun stack [--e2e] [down | ${available.map(s => s.name).join(' ')}]`
	);
	process.exit(1);
}

const { sessions } = await $`rex ls --json`.json();
let exists = sessions.some((s: { label: string }) => s.label === session);
const tabs: string[] = exists
	? (await $`rex window ls -s ${session} --json`.json()).windows.map(
			(window: { label: string }) => window.label
		)
	: [];

for (const service of available) {
	const { name } = service;
	if (tabs.includes(name) || (names.length && !names.includes(name))) continue;

	const target = exists
		? ['window', 'new', '-s', session, name, '--focus=false']
		: ['new', session, '--window', name];
	const cwd = path.resolve(import.meta.dir, '..', service.cwd);

	await $`rex ${target} -c ${cwd} --shell zsh --interactive --keep-open -- bun run ${service[env]!}`;
	exists = true;
}
