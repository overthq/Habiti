import { createHmac, randomUUID } from 'crypto';
import { Hono } from 'hono';

const PORT = Number(Bun.env.FAKES_PORT ?? 4010);
const SECRET = Bun.env.PAYSTACK_SECRET_KEY ?? 'sk_test_local_fake';
const WEBHOOK_URL =
	Bun.env.PAYSTACK_WEBHOOK_URL ?? 'http://localhost:4000/webhooks/paystack';

type Charge = {
	id: number;
	reference: string;
	email: string;
	amount: number;
	metadata: unknown;
	status: 'pending' | 'success' | 'failed';
	authorization: ReturnType<typeof cardAuthorization> | null;
};

type Transfer = {
	id: number;
	reference: string;
	transfer_code: string;
	amount: number;
	reason: string;
	status: 'pending' | 'success';
};

const charges = new Map<string, Charge>();
const transfers = new Map<string, Transfer>();
const images = new Map<string, Blob>();

// Paystack ids are unique across restarts, and the API dedupes webhooks on them.
let nextId = Date.now();

const ok = <T>(data: T) => ({ status: true, message: 'ok', data });

const sendWebhook = async (event: string, data: unknown) => {
	if (!WEBHOOK_URL) return;

	const body = JSON.stringify({ event, data });
	const signature = createHmac('sha512', SECRET).update(body).digest('hex');

	const result = await fetch(WEBHOOK_URL, {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			'x-paystack-signature': signature
		},
		body
	}).then(
		res => res.status,
		error => error
	);

	console.log(`webhook ${event} ->`, result);
};

const chargeData = ({ email, ...charge }: Charge) => ({
	...charge,
	channel: 'card',
	currency: 'NGN',
	gateway_response: charge.status === 'success' ? 'Approved' : 'Declined',
	customer: { email }
});

const cardAuthorization = (email: string, code = `AUTH_${randomUUID()}`) => ({
	authorization_code: code,
	bin: '408408',
	last4: '4081',
	exp_month: '12',
	exp_year: '2030',
	channel: 'card',
	card_type: 'visa',
	bank: 'Test Bank',
	country_code: 'NG',
	brand: 'visa',
	reusable: true,
	// Paystack keeps one signature per card, so one per shopper here.
	signature: `SIG_${Bun.hash(email).toString(16)}`,
	account_name: null
});

const createCharge = (body: {
	email: string;
	amount: number | string;
	metadata?: unknown;
}) => {
	const charge: Charge = {
		id: nextId++,
		reference: `ref_${randomUUID()}`,
		email: body.email,
		amount: Number(body.amount),
		metadata: body.metadata ?? null,
		status: 'pending',
		authorization: null
	};

	charges.set(charge.reference, charge);

	return charge;
};

const app = new Hono();

app.post('/transaction/initialize', async c => {
	const { reference } = createCharge(await c.req.json());

	return c.json(
		ok({
			authorization_url: `${server.url.origin}/checkout/${reference}`,
			access_code: reference,
			reference
		})
	);
});

app.post('/transaction/charge_authorization', async c => {
	const body = await c.req.json();
	const code: string = body.authorization_code;
	const charge = createCharge(body);

	charge.status = code.includes('decline') ? 'failed' : 'success';

	if (charge.status === 'success') {
		charge.authorization = cardAuthorization(charge.email, code);
		setTimeout(() => sendWebhook('charge.success', chargeData(charge)), 100);
	}

	return c.json(ok(chargeData(charge)));
});

app.get('/transaction/verify/:reference', c => {
	const charge = charges.get(c.req.param('reference'));

	return charge ? c.json(ok(chargeData(charge))) : c.notFound();
});

app.get('/checkout/:reference', c => {
	const charge = charges.get(c.req.param('reference'));

	if (!charge) return c.notFound();

	return c.html(
		`<h1>Fake Paystack</h1>
<p>${charge.email} is paying ₦${charge.amount / 100}.</p>
<form method="post"><button>Pay</button></form>`
	);
});

app.post('/checkout/:reference', async c => {
	const charge = charges.get(c.req.param('reference'));

	if (!charge) return c.notFound();

	if (charge.status === 'pending') {
		charge.status = 'success';
		charge.authorization = cardAuthorization(charge.email);
		await sendWebhook('charge.success', chargeData(charge));
	}

	return c.html(
		'<h1>Paid</h1><script>setTimeout(() => window.close(), 300)</script>'
	);
});

app.get('/bank/resolve', c =>
	c.json(
		ok({
			account_number: c.req.query('account_number'),
			account_name: 'E2E TEST ACCOUNT',
			bank_id: 9
		})
	)
);

app.post('/transferrecipient', async c => {
	const { name, account_number, bank_code } = await c.req.json();

	return c.json(
		ok({
			recipient_code: `RCP_${randomUUID()}`,
			details: {
				account_number,
				account_name: name,
				bank_code,
				bank_name: 'Test Bank'
			}
		})
	);
});

app.post('/transfer', async c => {
	const body = await c.req.json();
	const transfer: Transfer = {
		id: nextId++,
		reference: body.reference,
		transfer_code: `TRF_${randomUUID()}`,
		amount: Number(body.amount),
		reason: body.reason,
		status: 'pending'
	};

	transfers.set(transfer.reference, transfer);

	setTimeout(() => {
		transfer.status = 'success';
		sendWebhook('transfer.success', transfer);
	}, 500);

	return c.json(ok(transfer));
});

app.post('/refund', async c => {
	const { transaction, amount } = await c.req.json();
	const refund = {
		id: nextId++,
		status: 'processed',
		transaction_reference: transaction,
		refund_reference: `TRF_${randomUUID()}`,
		amount,
		currency: 'NGN'
	};

	setTimeout(() => sendWebhook('refund.processed', refund), 100);

	return c.json(ok({ ...refund, status: 'pending' }));
});

app.get('/transfer/verify/:reference', c => {
	const transfer = transfers.get(c.req.param('reference'));

	return transfer ? c.json(ok(transfer)) : c.notFound();
});

app.post('/v1_1/:cloud/image/upload', async c => {
	const { file } = await c.req.parseBody();
	const id = randomUUID();
	images.set(id, await (await fetch(String(file))).blob());

	return c.json({
		secure_url: `${server.url.origin}/images/${id}`,
		public_id: id
	});
});

app.get('/images/:id', c => {
	const image = images.get(c.req.param('id'));

	return image ? new Response(image) : c.notFound();
});

app.get('/health', c => c.json({ status: 'ok' }));

export const server = Bun.serve({ port: PORT, fetch: req => app.fetch(req) });

console.log(`Fake Paystack and Cloudinary on ${server.url.origin}`);
