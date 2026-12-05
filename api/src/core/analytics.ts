import type { Context } from 'hono';

import type { AppEnv } from '../types/hono';

// Does nothing for a signed-out caller, who has no id to track against.
export const track = (
	c: Context<AppEnv>,
	event: string,
	storeId: string | null,
	properties: Record<string, unknown>
) => {
	if (!c.var.auth) return;

	c.var.services.analytics.track({
		event,
		distinctId: c.var.auth.id,
		properties,
		...(storeId && { groups: { store: storeId } })
	});
};
