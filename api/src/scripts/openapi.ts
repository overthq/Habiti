import path from 'node:path';

import routes from '../routes';

const document = routes.getOpenAPI31Document({
	openapi: '3.1.0',
	info: { title: 'Habiti API', version: '1.0.0' }
});

const output = path.join(
	import.meta.dir,
	'../../../packages/data/openapi.json'
);
await Bun.write(output, JSON.stringify(document, null, '\t') + '\n');
