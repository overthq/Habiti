import type React from 'react';
import { createFileRoute, Link } from '@tanstack/react-router';
import { ArrowLeft, CreditCard, Loader2, PackageCheck } from 'lucide-react';

import SignInPrompt from '@/components/SignInPrompt';
import StoreItemsCard from '@/components/StoreItemsCard';
import { Button } from '@/components/ui/button';
import { useOrderQuery } from '@/data/queries';
import {
	useCompleteOrderPaymentMutation,
	useConfirmPickupMutation
} from '@/data/mutations';
import { useViewer } from '@/hooks/use-viewer';
import { OrderStatus } from '@habiti/data';

import { formatNaira } from '@/utils/currency';

export const Route = createFileRoute('/_main/orders/$id')({
	ssr: false,
	component: OrderPage
});

function OrderPage() {
	const { id } = Route.useParams();
	const { isSignedIn, isLoading: isViewerLoading } = useViewer();
	const { data, isLoading } = useOrderQuery(id, {
		enabled: isSignedIn && Boolean(id)
	});
	const completePaymentMutation = useCompleteOrderPaymentMutation();
	const confirmPickupMutation = useConfirmPickupMutation();

	const handleCompletePayment = () => {
		completePaymentMutation.mutate(id);
	};

	const handleConfirmPickup = () => {
		confirmPickupMutation.mutate(id);
	};

	if (isViewerLoading) {
		return <div />;
	}

	if (!isSignedIn) {
		return (
			<SignInPrompt
				title='Sign in to view this order'
				description='Order details are only available to the customer who placed them. Please sign in to continue.'
			/>
		);
	}

	if (isLoading || !data) {
		return <div />;
	}

	const { order } = data;

	return (
		<div>
			<Link
				to='/orders'
				className='flex gap-2 items-center text-muted-foreground text-sm mb-8'
			>
				<ArrowLeft className='size-4' /> <p>Back to orders</p>
			</Link>

			<div className='grid gap-8 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start'>
				<div className='space-y-6'>
					{order.status === OrderStatus.PaymentPending && (
						<OrderStatusCard
							icon={<CreditCard className='size-5' />}
							title='Payment pending'
							description='This order is awaiting payment. Complete your payment to process the order.'
							actionLabel='Complete payment'
							onAction={handleCompletePayment}
							isActionPending={completePaymentMutation.isPending}
						/>
					)}

					{order.status === OrderStatus.ReadyForPickup && (
						<OrderStatusCard
							icon={<PackageCheck className='size-5' />}
							title='Ready for pickup'
							description='Your order is ready for pickup.'
							actionLabel='Confirm pickup'
							onAction={handleConfirmPickup}
							isActionPending={confirmPickupMutation.isPending}
						/>
					)}

					<StoreItemsCard
						store={order.store}
						createdAt={order.createdAt}
						pickupAddress={order.store.addresses?.[0]}
						items={order.products.map(
							({ product, productId, unitPrice, quantity }) => ({
								id: productId,
								name: product.name,
								imagePath: product.images?.[0]?.path,
								quantity,
								unitPrice
							})
						)}
					/>
				</div>

				<aside className='rounded-xl border bg-card p-5 lg:sticky lg:top-24'>
					<div className='space-y-1 text-sm'>
						<div className='flex justify-between text-muted-foreground'>
							<p>Subtotal</p>
							<p>{formatNaira(order.total)}</p>
						</div>
						<div className='flex justify-between text-muted-foreground'>
							<p>Transaction fee</p>
							<p>{formatNaira(order.transactionFee)}</p>
						</div>
						<div className='flex justify-between text-muted-foreground'>
							<p>Service fee</p>
							<p>{formatNaira(order.serviceFee)}</p>
						</div>
						<div className='flex justify-between pt-2 text-base font-medium'>
							<p>Total</p>
							<p>
								{formatNaira(
									order.total + order.transactionFee + order.serviceFee
								)}
							</p>
						</div>
					</div>
				</aside>
			</div>
		</div>
	);
}

interface OrderStatusCardProps {
	icon: React.ReactNode;
	title: string;
	description: string;
	actionLabel: string;
	onAction: () => void;
	isActionPending: boolean;
}

const OrderStatusCard = ({
	icon,
	title,
	description,
	actionLabel,
	onAction,
	isActionPending
}: OrderStatusCardProps) => (
	<section aria-label={title} className='rounded-xl border bg-card p-4'>
		<div className='flex flex-col gap-4 sm:flex-row sm:items-center'>
			<div className='flex flex-1 items-start gap-3'>
				<div className='flex size-10 shrink-0 items-center justify-center rounded-full bg-muted'>
					{icon}
				</div>
				<div>
					<p className='font-medium'>{title}</p>
					<p className='text-sm text-muted-foreground'>{description}</p>
				</div>
			</div>
			<Button
				onClick={onAction}
				disabled={isActionPending}
				className='w-full sm:w-auto'
			>
				{isActionPending ? <Loader2 className='size-4 animate-spin' /> : null}
				{actionLabel}
			</Button>
		</div>
	</section>
);
