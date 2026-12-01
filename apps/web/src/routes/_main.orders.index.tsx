import { createFileRoute, Link } from '@tanstack/react-router';
import { formatNaira } from '@/utils/currency';
import { useOrdersQuery } from '@/data/queries';
import { formatDate } from '@/utils/date';
import SignInPrompt from '@/components/SignInPrompt';
import { useViewer } from '@/hooks/use-viewer';

export const Route = createFileRoute('/_main/orders/')({
	ssr: false,
	component: OrdersPage
});

function OrdersPage() {
	const { isSignedIn, isLoading: isViewerLoading } = useViewer();
	const { data, isLoading } = useOrdersQuery({ enabled: isSignedIn });

	if (isViewerLoading) {
		return <div />;
	}

	if (!isSignedIn) {
		return (
			<SignInPrompt
				title='Sign in to see your orders'
				description='Track your purchases, download receipts, and keep tabs on deliveries by signing in to your Habiti account.'
			/>
		);
	}

	if (isLoading || !data) {
		return <div />;
	}

	return (
		<div>
			<h1 className='text-2xl font-medium mb-4'>Orders</h1>
			<div className='grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2'>
				{data.orders.map(order => (
					<Link
						className='block'
						to='/orders/$id'
						params={{ id: order.id }}
						key={order.id}
					>
						<div className='p-4 rounded-lg border space-y-2'>
							<p className='text-sm text-muted-foreground leading-none'>
								{formatDate(order.createdAt)}
							</p>
							<div className='flex flex-1 justify-between items-center'>
								<div className='flex gap-4 items-center'>
									<div className='size-14 rounded-full overflow-hidden bg-muted flex items-center justify-center flex-shrink-0'>
										{order.store.image ? (
											<img
												src={order.store.image.path}
												alt={order.store.name}
												className='size-full object-cover'
											/>
										) : (
											<p className='text-muted-foreground uppercase font-medium text-xl'>
												{order.store.name.charAt(0)}
											</p>
										)}
									</div>
									<div>
										<p className='font-medium'>{order.store.name}</p>
										<p>{formatNaira(order.total)}</p>
									</div>
								</div>
							</div>
						</div>
					</Link>
				))}
			</div>
		</div>
	);
}
