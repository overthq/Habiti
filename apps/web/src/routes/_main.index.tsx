import { createFileRoute, Link } from '@tanstack/react-router';
import React from 'react';
import { ChevronRight } from 'lucide-react';
import { formatNaira } from '@/utils/currency';

import { Skeleton } from '@/components/ui/skeleton';
import { useLandingHighlightsQuery, useOrdersQuery } from '@/data/queries';
import {
	OrderStatus,
	type FeaturedProduct,
	type StoreWithImage,
	type UserOrder
} from '@habiti/data';
import {
	useRecentlyViewedStore,
	type RecentlyViewedProduct
} from '@/state/recently-viewed-store';
import { useViewer } from '@/hooks/use-viewer';
import Product from '@/components/store/Product';
import Rail from '@/components/Rail';
import { getLandingHighlights } from '@habiti/data';
import { smartAppBannerMeta } from '@/utils/smart-app-banner';

export const Route = createFileRoute('/_main/')({
	head: () => {
		const banner = smartAppBannerMeta('/');
		return { meta: banner ? [banner] : [] };
	},
	loader: ({ context }) =>
		context.queryClient.ensureQueryData({
			queryKey: ['landing-highlights'],
			queryFn: getLandingHighlights,
			staleTime: 5 * 60 * 1000
		}),
	component: HomePage
});

function HomePage() {
	const { data, isLoading } = useLandingHighlightsQuery();
	const recentlyViewedProducts = useRecentlyViewedStore(
		state => state.products
	);

	return (
		<div className='space-y-8'>
			<ReadyForPickupSection />
			<TrendingStoresSection
				stores={data?.trendingStores ?? []}
				isLoading={isLoading}
			/>

			<FeaturedProductsSection
				products={data?.featuredProducts ?? []}
				isLoading={isLoading}
			/>

			<RecentlyViewedSection products={recentlyViewedProducts} />
		</div>
	);
}

const ReadyForPickupSection: React.FC = () => {
	const { isSignedIn } = useViewer();
	const { data } = useOrdersQuery({ enabled: isSignedIn });

	const pickupOrders = (data?.orders ?? []).filter(
		o => o.status === OrderStatus.ReadyForPickup
	);

	if (!isSignedIn || pickupOrders.length === 0) {
		return null;
	}

	return (
		<Section title='Ready for pickup'>
			<div className='grid grid-cols-1 md:grid-cols-2 gap-2'>
				{pickupOrders.map(order => (
					<PickupOrderCard key={order.id} order={order} />
				))}
			</div>
		</Section>
	);
};

interface PickupOrderCardProps {
	order: UserOrder;
}

const PickupOrderCard: React.FC<PickupOrderCardProps> = ({ order }) => {
	return (
		<Link className='block' to='/orders/$id' params={{ id: order.id }}>
			<div className='p-4 rounded-xl border bg-card transition-colors hover:bg-accent'>
				<div className='flex gap-4 items-center'>
					<div className='size-14 rounded-full overflow-hidden bg-muted shrink-0'>
						{order.store.image && (
							<img
								src={order.store.image?.path}
								alt={order.store.name}
								className='size-full object-cover'
							/>
						)}
					</div>
					<div>
						<p className='font-medium'>{order.store.name}</p>
						<p className='text-sm text-muted-foreground'>
							{formatNaira(order.total)}
						</p>
					</div>
					<ChevronRight className='ml-auto size-5 shrink-0 text-muted-foreground' />
				</div>
			</div>
		</Link>
	);
};

interface SectionProps {
	title: string;
}

const Section: React.FC<React.PropsWithChildren<SectionProps>> = ({
	title,
	children
}) => {
	return (
		<section className='space-y-4'>
			<div className='flex flex-wrap items-end justify-between gap-4'>
				<div>
					<h2 className='text-lg font-medium'>{title}</h2>
				</div>
			</div>
			{children}
		</section>
	);
};

interface TrendingStoresSectionProps {
	stores: StoreWithImage[];
	isLoading: boolean;
}

const TrendingStoresSection: React.FC<TrendingStoresSectionProps> = ({
	stores,
	isLoading
}) => {
	return (
		<Section title='Trending stores'>
			{isLoading ? (
				<TrendingStoresSkeleton />
			) : stores.length ? (
				<Rail label='Trending stores' bleed>
					{stores.map(store => (
						<StoreCard key={store.id} store={store} />
					))}
				</Rail>
			) : (
				<EmptyState message='No stores to show yet. Check back shortly!' />
			)}
		</Section>
	);
};

interface StoreCardProps {
	store: StoreWithImage;
}

const StoreCard: React.FC<StoreCardProps> = ({ store }) => {
	return (
		<Link
			to='/store/$id'
			params={{ id: store.id }}
			className='rounded-2xl hover:border-foreground/40 transition-colors'
		>
			<div className='items-center justify-center gap-4 w-24 overflow-hidden'>
				<div className='size-24 rounded-full bg-muted flex items-center justify-center overflow-hidden text-3xl font-medium'>
					{store.image?.path ? (
						<img
							src={store.image.path}
							alt={store.name}
							className='size-full object-cover'
						/>
					) : (
						spanFallback(store.name)
					)}
				</div>
				<div className='mt-2'>
					<p className='text-center text-sm truncate'>{store.name}</p>
				</div>
			</div>
		</Link>
	);
};

const spanFallback = (label: string) => (
	<span className='text-muted-foreground uppercase'>{label.charAt(0)}</span>
);

const TrendingStoresSkeleton = () => (
	<div className='grid gap-4 md:grid-cols-2 lg:grid-cols-3'>
		{Array.from({ length: 3 }).map((_, index) => (
			<div key={index} className='rounded-2xl border p-5 space-y-4'>
				<div className='flex items-center gap-4'>
					<Skeleton className='size-14 rounded-xl' />
					<div className='space-y-2 flex-1'>
						<Skeleton className='h-4 w-3/4' />
						<Skeleton className='h-3 w-full' />
					</div>
				</div>
				<Skeleton className='h-4 w-1/3' />
			</div>
		))}
	</div>
);

interface FeaturedProductsSectionProps {
	products: FeaturedProduct[];
	isLoading: boolean;
}

const FeaturedProductsSection: React.FC<FeaturedProductsSectionProps> = ({
	products,
	isLoading
}) => {
	return (
		<Section title='Featured products'>
			{isLoading ? (
				<FeaturedProductsSkeleton />
			) : products.length ? (
				<Rail label='Featured products' bleed>
					{products.map(product => (
						<Product
							key={product.id}
							id={product.id}
							name={product.name}
							unitPrice={product.unitPrice}
							imagePath={product.images[0]?.path}
						/>
					))}
				</Rail>
			) : (
				<EmptyState message='No product highlights yet. Try searching for something specific.' />
			)}
		</Section>
	);
};

const FeaturedProductsSkeleton = () => (
	<div className='grid gap-4 sm:grid-cols-2 lg:grid-cols-3'>
		{Array.from({ length: 3 }).map((_, index) => (
			<div key={index} className='rounded-2xl border overflow-hidden'>
				<Skeleton className='aspect-square w-full' />
				<div className='p-4 space-y-2'>
					<Skeleton className='h-4 w-2/3' />
					<Skeleton className='h-4 w-full' />
					<Skeleton className='h-5 w-1/4' />
				</div>
			</div>
		))}
	</div>
);

interface RecentlyViewedSectionProps {
	products: RecentlyViewedProduct[];
}

const RecentlyViewedSection: React.FC<RecentlyViewedSectionProps> = ({
	products
}) => {
	return (
		<Section title='Recently viewed'>
			{products.length ? (
				<Rail label='Recently viewed' bleed>
					{products.map(product => (
						<Product
							key={product.id}
							id={product.id}
							name={product.name}
							unitPrice={product.unitPrice}
							imagePath={product.image ?? undefined}
						/>
					))}
				</Rail>
			) : (
				<EmptyState message='You have not viewed any products yet. Explore featured picks to get started.' />
			)}
		</Section>
	);
};

const EmptyState = ({ message }: { message: string }) => (
	<div className='rounded-2xl border border-dashed p-10 text-center text-muted-foreground'>
		{message}
	</div>
);
