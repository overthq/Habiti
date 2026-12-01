import '../config/json';

import prisma from '../config/prisma';
import { scenarios, verificationCode } from '../test/factories';

const [command, arg = ''] = process.argv.slice(2);

const run = async () => {
	if (command === 'scenario' && arg in scenarios) {
		return scenarios[arg as keyof typeof scenarios](prisma);
	}

	if (command === 'otp') return verificationCode(arg);

	throw new Error(
		`Usage: e2e otp EMAIL | e2e scenario ${Object.keys(scenarios).join('|')}`
	);
};

console.log(JSON.stringify(await run()));
process.exit(0);
