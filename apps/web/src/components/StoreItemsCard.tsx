import { Link } from '@tanstack/react-router';
import type { Address, StoreWithImage } from '@habiti/data';

import { formatNaira } from '@/utils/currency';
import { formatDate } from '@/utils/date';

interface StoreItem {
	id: string;
	name: string;
	imagePath?: string;
	quantity: number;
	unitPrice: number;
}

interface StoreItemsCardProps {
	store: StoreWithImage;
	createdAt: string;
	items: StoreItem[];
	pickupAddress?: Address;
}

const StoreItemsCard = ({
	store,
	createdAt,
	items,
	pickupAddress
}: StoreItemsCardProps) => (
	<div className='rounded-xl border bg-card'>
		<Link
			to='/store/$id'
			params={{ id: store.id }}
			className='flex items-center gap-3 border-b p-4'
		>
			<div className='size-12 rounded-full bg-muted flex items-center justify-center overflow-hidden shrink-0'>
				{store.image ? (
					<img
						src={store.image.path}
						alt={store.name}
						className='size-full object-cover'
					/>
				) : (
					<p className='text-muted-foreground uppercase font-medium text-lg'>
						{store.name.charAt(0)}
					</p>
				)}
			</div>
			<div>
				<h1 className='font-medium'>{store.name}</h1>
				<p className='text-muted-foreground text-sm'>
					Created on {formatDate(createdAt)}
				</p>
			</div>
		</Link>

		<ul className='divide-y'>
			{items.map(item => (
				<li key={item.id} className='flex items-center gap-4 p-4'>
					<div className='size-16 rounded-lg bg-muted overflow-hidden shrink-0'>
						{item.imagePath && (
							<img
								src={item.imagePath}
								alt={item.name}
								className='size-full object-cover'
								loading='lazy'
							/>
						)}
					</div>
					<div className='flex-1 min-w-0'>
						<p className='font-medium truncate'>{item.name}</p>
						<p className='text-sm text-muted-foreground'>
							{item.quantity} × {formatNaira(item.unitPrice)}
						</p>
					</div>
					<p className='font-medium'>
						{formatNaira(item.unitPrice * item.quantity)}
					</p>
				</li>
			))}
		</ul>

		{pickupAddress && (
			<div className='border-t p-4 text-sm'>
				<p className='text-muted-foreground mb-1'>Pickup location</p>
				<p className='font-medium'>{pickupAddress.name}</p>
				<p className='text-muted-foreground'>
					{[pickupAddress.line1, pickupAddress.line2]
						.filter(Boolean)
						.join(', ')}
					, {pickupAddress.city}, {pickupAddress.state}
				</p>
			</div>
		)}
	</div>
);

export default StoreItemsCard;
