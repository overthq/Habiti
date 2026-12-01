const { version } = require('./package.json');

module.exports = {
	extraSources: [
		{
			type: 'contents',
			id: 'appVersion',
			contents: version,
			reasons: ['appVersion']
		}
	]
};
