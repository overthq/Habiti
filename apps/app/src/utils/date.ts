import { format } from 'date-fns';

export const relativeTimestamp = (timestamp: string) => {
	return format(new Date(timestamp), 'MMM d, yyyy');
};
