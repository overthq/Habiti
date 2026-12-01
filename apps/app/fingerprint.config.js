const { version } = require('./package.json');

// Fingerprints leave out the app version, so a bump alone would ship an update
// for a runtime version that has no build.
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
