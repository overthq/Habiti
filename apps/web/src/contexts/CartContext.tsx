import React from 'react';
import { useIsMutating } from '@tanstack/react-query';

import {
	useCreateOrderMutation,
	useUpdateCartProductQuantityMutation
} from '@/data/mutations';
import { useCartQuery } from '@/data/queries';

import { usePreferenceStore } from '@/state/preference-store';
import useDebounce from '@/hooks/use-debounce';
import type { Card, CartDetail, CartItem, GetCartResponse } from '@habiti/data';
import { useParams } from '@tanstack/react-router';
import { useAuthStore } from '@/state/auth-store';
import { useViewer } from '@/hooks/use-viewer';

interface CartContextType {
	cart: CartDetail;
	cards: Card[];
	products: CartItem[];
	disabled: boolean;
	handleSubmit: () => Promise<void>;
	selectedCard: string | null;
	setSelectedCard: (cardId: string) => void;
	updateProductQuantity: (productId: string, quantity: number) => void;
	removeProductFromCart: (productId: string) => void;
	dispatch: React.Dispatch<Action>;
	isPlacingOrder: boolean;
}

const CartContext = React.createContext<CartContextType | null>(null);

interface CartProviderProps {
	children: React.ReactNode;
	cart: CartDetail;
	viewerContext: GetCartResponse['viewerContext'];
	isAuthenticated: boolean;
}

export const CartProvider: React.FC<CartProviderProps> = ({
	children,
	cart,
	viewerContext,
	isAuthenticated
}) => {
	const updateCartProductQuantityMutation =
		useUpdateCartProductQuantityMutation();

	const createOrderMutation = useCreateOrderMutation();
	const isCartUpdating = useIsMutating({ mutationKey: ['update-cart'] }) > 0;
	const { toggleAuthModal } = useAuthStore();

	const { defaultCard, setPreference } = usePreferenceStore();
	const [selectedCard, setSelectedCard] = React.useState(defaultCard);
	const { state, dispatch } = useCartReducer(cart.products);
	const pendingUpdatesRef = React.useRef<Map<string, number>>(new Map());

	React.useEffect(() => {
		dispatch({ type: 'reset', products: cart.products });
	}, [cart.products, dispatch]);

	React.useEffect(() => {
		const firstCard = viewerContext?.cards[0];

		if (firstCard && !defaultCard && !selectedCard) {
			setSelectedCard(firstCard.id);
		}
	}, [viewerContext?.cards, defaultCard, selectedCard]);

	const anyCartProductIsOverQuantity = React.useMemo(() => {
		return state.some(product => product.quantity > product.product.quantity);
	}, [state]);

	const disabled = React.useMemo(() => {
		return (
			anyCartProductIsOverQuantity ||
			isCartUpdating ||
			createOrderMutation.isPending ||
			pendingUpdatesRef.current.size > 0
		);
	}, [
		isCartUpdating,
		createOrderMutation.isPending,
		anyCartProductIsOverQuantity
	]);

	const processBatchedUpdates = React.useCallback(() => {
		const updates = Array.from(pendingUpdatesRef.current.entries());
		if (updates.length === 0) return;

		updates.forEach(([productId, quantity]) => {
			updateCartProductQuantityMutation.mutate({
				cartId: cart.id,
				productId,
				quantity
			});
		});

		pendingUpdatesRef.current.clear();
	}, [cart.id, updateCartProductQuantityMutation]);

	const debouncedProcessBatchedUpdates = useDebounce(
		processBatchedUpdates,
		1000
	);

	const removeProductFromCart = (productId: string) => {
		dispatch({ type: 'remove', productId });

		pendingUpdatesRef.current.set(productId, 0);
		debouncedProcessBatchedUpdates();
	};

	const updateProductQuantity = async (productId: string, quantity: number) => {
		dispatch({ type: 'update', productId, quantity });

		pendingUpdatesRef.current.set(productId, quantity);
		debouncedProcessBatchedUpdates();
	};

	const handleSubmit = React.useCallback(async () => {
		if (!isAuthenticated) {
			toggleAuthModal();
			return;
		}

		createOrderMutation.mutate({
			cartId: cart.id,
			cardId: selectedCard
		});

		setPreference({ defaultCard: selectedCard });
	}, [
		cart.id,
		selectedCard,
		createOrderMutation,
		setPreference,
		isAuthenticated,
		toggleAuthModal
	]);

	return (
		<CartContext.Provider
			value={{
				cart,
				cards: viewerContext?.cards ?? [],
				products: state,
				disabled,
				handleSubmit,
				selectedCard,
				setSelectedCard,
				updateProductQuantity,
				removeProductFromCart,
				dispatch,
				isPlacingOrder: createOrderMutation.isPending
			}}
		>
			{children}
		</CartContext.Provider>
	);
};

type AddAction = {
	type: 'add';
	product: CartItem;
};

type RemoveAction = {
	type: 'remove';
	productId: string;
};

type UpdateAction = {
	type: 'update';
	productId: string;
	quantity: number;
};

type ResetAction = {
	type: 'reset';
	products: CartItem[];
};

type Action = AddAction | RemoveAction | UpdateAction | ResetAction;

const useCartReducer = (initialState: CartItem[]) => {
	const [state, dispatch] = React.useReducer(
		(state: CartItem[], action: Action) => {
			switch (action.type) {
				case 'add':
					return [...state, action.product];
				case 'remove':
					return state.filter(
						product => product.productId !== action.productId
					);
				case 'update':
					return state.map(product =>
						product.productId === action.productId
							? {
									...product,
									quantity: Math.max(action.quantity, 0)
								}
							: product
					);
				case 'reset':
					return action.products;
			}
		},
		initialState
	);

	return { state, dispatch };
};

interface CartContextWrapperProps {
	children: React.ReactNode;
}

const CartContextWrapper: React.FC<CartContextWrapperProps> = ({
	children
}) => {
	const { id: cartId } = useParams({ strict: false }) as { id: string };
	const { isSignedIn } = useViewer();
	const { data, isLoading, error } = useCartQuery(cartId, {
		enabled: Boolean(cartId)
	});

	if (error) {
		return (
			<div className='flex items-center justify-center min-h-[60vh] text-center px-4 text-destructive'>
				Unable to load this cart. Please refresh and try again.
			</div>
		);
	}

	if (isLoading || !data) {
		return (
			<div className='flex items-center justify-center min-h-[60vh]'>
				<div className='animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-primary'></div>
			</div>
		);
	}

	if (!data?.cart) return null;

	return (
		<CartProvider
			cart={data.cart}
			viewerContext={data.viewerContext}
			isAuthenticated={isSignedIn}
		>
			{children}
		</CartProvider>
	);
};

export const useCart = () => {
	const context = React.useContext(CartContext);

	if (!context) {
		throw new Error('useCart must be used within a CartProvider');
	}

	return context;
};

export default CartContextWrapper;
