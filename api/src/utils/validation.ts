import type { Context } from 'hono';
import type { core } from 'zod';

type ValidationResult =
	| { success: true; data: unknown }
	| { success: false; error: core.$ZodError };

export const zodHook = (result: ValidationResult, c: Context) => {
	if (!result.success) {
		const errors = result.error.issues.map(issue => ({
			field: issue.path.join('.'),
			message: issue.message,
			code: issue.code
		}));

		return c.json({ message: 'Validation failed', errors }, 400);
	}
};
