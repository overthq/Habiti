import { createFileRoute, Link } from '@tanstack/react-router';
import { getCart } from '@habiti/data';
import React from 'react';
import { Button } from '@/components/ui/button';
import CartContextWrapper, { useCart } from '@/contexts/CartContext';
import { formatNaira } from '@/utils/currency';
import { AlertCircleIcon, ArrowLeft, Loader2 } from 'lucide-react';
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue
} from '@/components/ui/select';
import {
	FieldDescription,
	FieldGroup,
	FieldLegend,
	FieldSet
} from '@/components/ui/field';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Separator } from '@/components/ui/separator';
import StoreItemsCard from '@/components/StoreItemsCard';

export const Route = createFileRoute('/_main/carts/$id')({
	ssr: false,
	loader: ({ context, params }) =>
		context.queryClient.prefetchQuery({
			queryKey: ['carts', params.id],
			queryFn: () => getCart(params.id)
		}),
	component: CartPage
});

const CardSelector = () => {
	const { cards, selectedCard, setSelectedCard } = useCart();

	const hasNoCards = cards.length === 0;
	const hasNoSelection = !selectedCard;

	return (
		<div>
			<FieldGroup>
				<FieldSet>
					<FieldLegend className='font-medium'>Payment method</FieldLegend>

					{!hasNoCards && (
						<FieldDescription>
							Choose how you want to pay for this order.
						</FieldDescription>
					)}

					{(hasNoCards || hasNoSelection) && (
						<Alert>
							<AlertCircleIcon className='size-4' />
							<AlertTitle>No saved payment methods</AlertTitle>
							<AlertDescription>
								{hasNoCards
									? 'You do not currently have any cards added to your account. Clicking the "Place order" button below will give you the opportunity to add one while you pay.'
									: 'You have not selected a payment method. Clicking the "Place order" button below will give you the opportunity to add one while you pay.'}
							</AlertDescription>
						</Alert>
					)}

					{!hasNoCards && (
						<Select value={selectedCard || ''} onValueChange={setSelectedCard}>
							<SelectTrigger className='w-full'>
								<SelectValue placeholder='Select a payment method' />
							</SelectTrigger>
							<SelectContent>
								{cards.map(card => (
									<SelectItem key={card.id} value={card.id}>
										{card.cardType.charAt(0).toUpperCase() +
											card.cardType.slice(1).toLowerCase()}{' '}
										*{card.last4}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					)}
				</FieldSet>
			</FieldGroup>
		</div>
	);
};

const CartMain = () => {
	const { cart, handleSubmit, disabled, isPlacingOrder } = useCart();

	return (
		<div>
			<Link
				to='/cart'
				className='flex gap-2 items-center text-muted-foreground text-sm mb-8'
			>
				<ArrowLeft className='size-4' /> <p>Back to cart</p>
			</Link>

			<div className='grid gap-8 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start'>
				<StoreItemsCard
					store={cart.store}
					createdAt={cart.createdAt}
					pickupAddress={cart.store.addresses?.[0]}
					items={cart.products.map(cartProduct => ({
						id: cartProduct.productId,
						name: cartProduct.product.name,
						imagePath: cartProduct.product.images[0]?.path,
						quantity: cartProduct.quantity,
						unitPrice: cartProduct.product.unitPrice
					}))}
				/>

				<aside className='space-y-6 rounded-xl border bg-card p-5 lg:sticky lg:top-24'>
					<CardSelector />

					<Separator />

					<div className='space-y-1 text-sm'>
						<div className='flex justify-between text-muted-foreground'>
							<p>Subtotal</p>
							<p>{formatNaira(cart.total)}</p>
						</div>
						<div className='flex justify-between text-muted-foreground'>
							<p>Transaction fee</p>
							<p>{formatNaira(cart.fees.transaction)}</p>
						</div>
						<div className='flex justify-between text-muted-foreground'>
							<p>Service fee</p>
							<p>{formatNaira(cart.fees.service)}</p>
						</div>
						<div className='flex justify-between pt-2 text-base font-medium'>
							<p>Total</p>
							<p>{formatNaira(cart.fees.total + cart.total)}</p>
						</div>
					</div>

					<Button className='w-full' disabled={disabled} onClick={handleSubmit}>
						{isPlacingOrder ? (
							<Loader2 className='size-4 animate-spin' />
						) : null}
						Place order
					</Button>
				</aside>
			</div>
		</div>
	);
};

function CartPage() {
	return (
		<CartContextWrapper>
			<CartMain />
		</CartContextWrapper>
	);
}
