import { describe, expect, mock, test } from 'bun:test';
import type { Context } from 'hono';

import { track } from './analytics';
import type { AppEnv } from '../types/hono';

const context = (auth?: { id: string }) => {
	const send = mock(() => {});
	const c = {
		var: { auth, services: { analytics: { track: send } } }
	} as unknown as Context<AppEnv>;

	return { c, send };
};

describe('track', () => {
	test('attributes the event to the caller and the store', () => {
		const { c, send } = context({ id: 'user-1' });

		track(c, 'store_viewed', 'store-1', { storeName: 'Shoes' });

		expect(send).toHaveBeenCalledWith({
			event: 'store_viewed',
			distinctId: 'user-1',
			properties: { storeName: 'Shoes' },
			groups: { store: 'store-1' }
		});
	});

	test('leaves the group out when no store is involved', () => {
		const { c, send } = context({ id: 'user-1' });

		track(c, 'card_deleted', null, { cardId: 'card-1' });

		expect(send).toHaveBeenCalledWith({
			event: 'card_deleted',
			distinctId: 'user-1',
			properties: { cardId: 'card-1' }
		});
	});

	test('sends nothing for a signed-out caller', () => {
		const { c, send } = context();

		track(c, 'product_viewed', 'store-1', {});

		expect(send).not.toHaveBeenCalled();
	});
});
