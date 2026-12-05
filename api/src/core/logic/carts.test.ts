import { describe, expect, test } from 'bun:test';

import { calculatePaystackFee } from './carts';

describe('calculatePaystackFee', () => {
	test('is always a whole number of kobo', () => {
		for (let subTotal = 0; subTotal <= 20_000_000; subTotal += 100) {
			expect(Number.isInteger(calculatePaystackFee(subTotal))).toBe(true);
		}
	});

	test('drops the part of a kobo that orders never stored', () => {
		expect(calculatePaystackFee(99_900)).toBe(1_498);
	});

	test('adds the flat fee from ₦2,500 and is capped at ₦2,000', () => {
		expect(calculatePaystackFee(249_900)).toBe(3_748);
		expect(calculatePaystackFee(250_000)).toBe(13_750);
		expect(calculatePaystackFee(100_000_000)).toBe(200_000);
	});
});
