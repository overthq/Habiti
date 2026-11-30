const response = http.get(
	'http://127.0.0.1:4120/?email=' + encodeURIComponent(EMAIL)
);
if (!response.ok) throw new Error(response.body);
output.code = response.body;
