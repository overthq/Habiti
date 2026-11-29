import React from 'react';
import { LinkIcon, MessageCircleIcon } from 'lucide-react';
import type { GetStoreResponse, StoreDetail } from '@habiti/data';
import FollowButton from './FollowButton';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

interface StoreHeaderProps {
	store: StoreDetail;
	viewerContext: GetStoreResponse['viewerContext'];
}

const InstagramIcon = () => (
	<svg
		viewBox='0 0 24 24'
		fill='none'
		stroke='currentColor'
		strokeWidth={2}
		strokeLinecap='round'
		strokeLinejoin='round'
		className='size-4'
		aria-hidden
	>
		<rect width='20' height='20' x='2' y='2' rx='5' />
		<circle cx='12' cy='12' r='4' />
		<path d='M17.5 6.5h.01' />
	</svg>
);

const XIcon = () => (
	<svg viewBox='0 0 24 24' fill='currentColor' className='size-3.5' aria-hidden>
		<path d='M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z' />
	</svg>
);

const compactFormatter = new Intl.NumberFormat('en', { notation: 'compact' });

const Stat = ({ value, label }: { value: number; label: string }) => (
	<span>
		<span className='font-semibold text-foreground tabular-nums'>
			{compactFormatter.format(value)}
		</span>{' '}
		{value === 1 ? label : `${label}s`}
	</span>
);

const StoreHeader: React.FC<StoreHeaderProps> = ({ store, viewerContext }) => {
	const instagram = store.instagram?.replace(/^@/, '');
	const twitter = store.twitter?.replace(/^@/, '');
	const website = store.website?.replace(/^https?:\/\//, '').replace(/\/$/, '');

	const links = [
		website && {
			href: `https://${website}`,
			label: website,
			icon: <LinkIcon className='size-4' />
		},
		instagram && {
			href: `https://instagram.com/${instagram}`,
			label: `@${instagram} on Instagram`,
			icon: <InstagramIcon />
		},
		twitter && {
			href: `https://x.com/${twitter}`,
			label: `@${twitter} on X`,
			icon: <XIcon />
		}
	].filter(Boolean) as {
		href: string;
		label: string;
		icon: React.ReactNode;
	}[];

	return (
		<div className='mb-10 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 sm:gap-x-8'>
			<div className='col-[1] row-[1/3] sm:row-[1/5] self-center rounded-full size-20 sm:size-36 overflow-hidden bg-muted flex justify-center items-center'>
				{store.image ? (
					<img
						src={store.image.path}
						alt={store.name}
						className='size-full object-cover'
					/>
				) : (
					<p className='text-3xl sm:text-5xl font-medium text-muted-foreground'>
						{store.name.charAt(0)}
					</p>
				)}
			</div>

			<div className='col-[2] row-[1] self-end flex min-w-0 items-center gap-2'>
				<h1 className='text-2xl font-semibold truncate'>{store.name}</h1>
				{store.unlisted && <Badge variant='secondary'>Unlisted</Badge>}
			</div>

			<div className='col-[1/3] row-[4] mt-4 flex gap-2 *:flex-1 sm:col-[2] sm:*:flex-none'>
				<FollowButton
					storeId={store.id}
					isFollowing={viewerContext?.isFollowing}
				/>
				{store.whatsapp && (
					<Button variant='outline' size='lg' className='px-4' asChild>
						<a
							href={`https://wa.me/${store.whatsapp}?text=${encodeURIComponent(
								`Hi ${store.name}, I found your store on Habiti.`
							)}`}
							target='_blank'
							rel='noreferrer noopener'
						>
							<MessageCircleIcon />
							WhatsApp
						</a>
					</Button>
				)}
			</div>

			<div className='col-[2] row-[2] self-start mt-1 sm:mt-2 flex flex-wrap items-center gap-x-6 gap-y-1 text-muted-foreground'>
				<Stat value={store.products.length} label='product' />
				<Stat value={store.followerCount} label='follower' />
				{links.length > 0 && (
					<div className='flex items-center gap-4 sm:border-l sm:pl-6'>
						{links.map(link => (
							<a
								key={link.href}
								href={link.href}
								target='_blank'
								rel='noreferrer noopener'
								aria-label={link.label}
								title={link.label}
								className='inline-flex hover:text-foreground transition-colors'
							>
								{link.icon}
							</a>
						))}
					</div>
				)}
			</div>

			{store.description && (
				<p className='col-[1/3] row-[3] mt-4 max-w-2xl line-clamp-3 sm:col-[2]'>
					{store.description}
				</p>
			)}
		</div>
	);
};

export default StoreHeader;
