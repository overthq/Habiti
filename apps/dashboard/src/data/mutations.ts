import {
	QueryClient,
	useMutation,
	useQueryClient
} from '@tanstack/react-query';
import { NavigationProp, useNavigation } from '@react-navigation/native';
import { useShallow } from 'zustand/react/shallow';
import * as AppleAuthentication from 'expo-apple-authentication';
import * as SecureStore from 'expo-secure-store';

import useStore from '../state';
import { AppStackParamList } from '../navigation/types';
import {
	createCurrentStoreAddress,
	createCurrentStoreCategory,
	createCurrentStorePayout,
	createCurrentStorePayoutAccount,
	createCurrentStoreProduct,
	createStore,
	deleteCurrentStoreAddress,
	deleteCurrentStoreCategory,
	deleteCurrentStorePayoutAccount,
	deleteCurrentStoreProduct,
	deleteCurrentUser,
	deleteStore,
	PushTokenType,
	saveUserPushToken,
	switchStore,
	updateCurrentStore,
	updateCurrentStoreAddress,
	updateCurrentStoreCategory,
	updateCurrentStoreOrder,
	updateCurrentStoreProduct,
	updateCurrentStoreProductCategories,
	confirmUpdateEmail,
	resendUpdateEmailCode,
	updateCurrentUser,
	updateEmail,
	verifyCurrentStoreBankAccount,
	type AddressBody,
	type CategoryBody,
	type CreatePayoutAccountBody,
	type CreatePayoutBody,
	type CreateProductBody,
	type CreateStoreBody,
	type UpdateCurrentUserBody,
	type UpdateOrderBody,
	type UpdateProductBody,
	type UpdateProductCategoriesBody,
	type UpdateStoreBody,
	type VerifyBankAccountBody
} from '@habiti/data';
import { requestPushPermission } from '../utils/notifications';
import { activateStore, endSession, performLogout } from '../lib/auth';
import { ACCOUNT_CREATION_ENABLED } from '../lib/features';
import env from '../lib/env';
import { Alert } from 'react-native';

interface RegisterArgs {
	email: string;
	name: string;
}

export const useRegisterMutation = () => {
	const { navigate } = useNavigation<NavigationProp<AppStackParamList>>();

	return useMutation({
		mutationFn: async (input: RegisterArgs) => {
			const response = await fetch(`${env.apiUrl}/auth/register`, {
				method: 'POST',
				body: JSON.stringify(input),
				headers: {
					'Content-Type': 'application/json'
				}
			});

			if (!response.ok) {
				throw new Error('Unable to create account');
			}

			return response.json();
		},
		onSuccess: (_, variables) => {
			navigate('Verify', { email: variables.email });
		},
		onError: () => {
			Alert.alert(
				'Unable to register',
				'An error occurred while trying to create your account'
			);
		}
	});
};

interface AuthenticateArgs {
	email: string;
}

export const useAuthenticateMutation = () => {
	const { navigate } = useNavigation<NavigationProp<AppStackParamList>>();

	return useMutation({
		mutationFn: async (input: AuthenticateArgs) => {
			const response = await fetch(`${env.apiUrl}/auth/login`, {
				method: 'POST',
				body: JSON.stringify(input),
				headers: {
					'Content-Type': 'application/json'
				}
			});

			if (!response.ok) {
				const error = new Error('Unable to log in') as Error & {
					status?: number;
				};
				error.status = response.status;
				throw error;
			}

			return response.json();
		},
		onSuccess: (_, variables) => {
			navigate('Verify', { email: variables.email });
		},
		onError: (error: Error & { status?: number }, variables) => {
			// No account exists for this email. Steer the user toward creating one
			// rather than dropping them on a Verify screen with no code coming.
			if (error.status === 404) {
				if (ACCOUNT_CREATION_ENABLED) {
					Alert.alert(
						'No account found',
						`We couldn't find an account for ${variables.email}. Would you like to create one?`,
						[
							{ text: 'Cancel', style: 'cancel' },
							{ text: 'Create account', onPress: () => navigate('Register') }
						]
					);
				} else {
					Alert.alert(
						'No account found',
						`We couldn't find an account for ${variables.email}. Create an account on the web to get started.`
					);
				}
				return;
			}

			Alert.alert(
				'Unable to log in',
				'An error occurred while trying to log you in. Please try again.'
			);
		}
	});
};

interface VerifyCodeArgs {
	email: string;
	code: string;
}

export const useVerifyCodeMutation = () => {
	const logIn = useStore(useShallow(state => state.logIn));

	return useMutation({
		mutationFn: async (input: VerifyCodeArgs) => {
			const response = await fetch(`${env.apiUrl}/auth/verify-code`, {
				method: 'POST',
				body: JSON.stringify(input),
				headers: {
					'Content-Type': 'application/json'
				}
			});

			return response.json();
		},
		onSuccess: async data => {
			logIn(data.accessToken);
			await SecureStore.setItemAsync('refreshToken', data.refreshToken);

			requestPushPermission()
				.then(pushToken => {
					if (pushToken) {
						saveUserPushToken({
							token: pushToken,
							type: PushTokenType.Merchant
						});
					}
				})
				.catch(err => console.warn('Push token registration failed:', err));
		}
	});
};

export const useAppleSignInMutation = () => {
	const logIn = useStore(useShallow(state => state.logIn));

	return useMutation({
		mutationFn: async () => {
			const credential = await AppleAuthentication.signInAsync({
				requestedScopes: [
					AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
					AppleAuthentication.AppleAuthenticationScope.EMAIL
				]
			});

			if (!credential.identityToken) {
				throw new Error('Apple sign-in failed');
			}

			const response = await fetch(`${env.apiUrl}/auth/apple`, {
				method: 'POST',
				body: JSON.stringify({
					identityToken: credential.identityToken,
					// Merchant accounts are only created through the gated
					// flows — Apple here signs in to an existing account.
					createIfMissing: ACCOUNT_CREATION_ENABLED
				}),
				headers: {
					'Content-Type': 'application/json'
				}
			});

			const data = await response.json();

			if (!response.ok) {
				const error = new Error(
					data?.message ?? 'Apple sign-in failed'
				) as Error & { status?: number };
				error.status = response.status;
				throw error;
			}

			return data as {
				accessToken: string;
				refreshToken: string;
				userId: string;
			};
		},
		onSuccess: async data => {
			logIn(data.accessToken);
			await SecureStore.setItemAsync('refreshToken', data.refreshToken);

			requestPushPermission()
				.then(pushToken => {
					if (pushToken) {
						saveUserPushToken({
							token: pushToken,
							type: PushTokenType.Merchant
						});
					}
				})
				.catch(err => console.warn('Push token registration failed:', err));
		},
		onError: (error: Error & { status?: number; code?: string }) => {
			// User dismissed the native Apple sheet — not an error.
			if (error.code === 'ERR_REQUEST_CANCELED') {
				return;
			}

			if (error.status === 404) {
				Alert.alert(
					'No account found',
					'No Habiti account is linked to this Apple ID. Log in with your email, or create an account on the web to get started.'
				);
				return;
			}

			Alert.alert(
				'Unable to log in',
				'An error occurred while trying to log you in. Please try again.'
			);
		}
	});
};

export const useUpdateCurrentStoreMutation = () => {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: (body: UpdateStoreBody) => updateCurrentStore(body),
		onSuccess: () => {
			queryClient.invalidateQueries({ queryKey: ['stores', 'current'] });
		}
	});
};

export const useUpdateCurrentUserMutation = () => {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: (body: UpdateCurrentUserBody) => updateCurrentUser(body),
		onSuccess: () => {
			queryClient.invalidateQueries({ queryKey: ['users', 'current'] });
		}
	});
};

export const useUpdateEmailMutation = () =>
	useMutation({ mutationFn: updateEmail });

export const useConfirmUpdateEmailMutation = () => {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: confirmUpdateEmail,
		onSuccess: ({ step }) => {
			if (step === 'done') {
				return queryClient.invalidateQueries({
					queryKey: ['users', 'current']
				});
			}
		}
	});
};

export const useResendUpdateEmailCodeMutation = () =>
	useMutation({ mutationFn: resendUpdateEmailCode });

export const useEditProfileMutation = useUpdateCurrentUserMutation;

export const useUpdateProductMutation = () => {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: (args: { productId: string; body: UpdateProductBody }) => {
			return updateCurrentStoreProduct(args.productId, args.body);
		},
		onSuccess: () => {
			queryClient.invalidateQueries({
				queryKey: ['stores', 'current', 'products']
			});
		}
	});
};

export const useCreateProductMutation = () => {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: (input: CreateProductBody) => createCurrentStoreProduct(input),
		onSuccess: () => {
			queryClient.invalidateQueries({
				queryKey: ['stores', 'current', 'products']
			});
		}
	});
};

export const useUpdateOrderMutation = () => {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: (args: { orderId: string; body: UpdateOrderBody }) => {
			return updateCurrentStoreOrder(args.orderId, args.body);
		},
		onSuccess: () => {
			queryClient.invalidateQueries({
				queryKey: ['stores', 'current', 'orders']
			});
		},
		onError: error => {
			console.log(error);
		}
	});
};

export const useDeleteProductMutation = () => {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: (productId: string) => deleteCurrentStoreProduct(productId),
		onSuccess: () => {
			queryClient.invalidateQueries({
				queryKey: ['stores', 'current', 'products']
			});
		}
	});
};

export const useCreateProductCategoryMutation = () => {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: (body: CategoryBody) => {
			return createCurrentStoreCategory(body);
		},
		onSuccess: () => {
			queryClient.invalidateQueries({
				queryKey: ['stores', 'current', 'categories']
			});
		}
	});
};

export const useSwitchStoreMutation = () => {
	return useMutation({
		mutationFn: (storeId: string) => switchStore(storeId),
		onSuccess: ({ accessToken }, storeId) => {
			activateStore(storeId, accessToken);
		},
		onError: () => {
			Alert.alert(
				'Unable to switch store',
				'An error occurred while trying to open this store'
			);
		}
	});
};

export const useCreateStoreMutation = () => {
	return useMutation({
		mutationFn: async (body: CreateStoreBody) => {
			const { store, accessToken } = await createStore(body);

			// Older API deployments don't return a token from store creation.
			return {
				store,
				accessToken: accessToken ?? (await switchStore(store.id)).accessToken
			};
		},
		onSuccess: ({ store, accessToken }) => {
			activateStore(store.id, accessToken);
		},
		onError: () => {
			Alert.alert(
				'Unable to create store',
				'An error occurred while trying to create your store'
			);
		}
	});
};

export const useDeleteStoreMutation = () => {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: (storeId: string) => deleteStore(storeId),
		onSuccess: () => {
			queryClient.invalidateQueries({
				queryKey: ['stores']
			});
		}
	});
};

export const useUpdateProductCategoryMutation = () => {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: (args: { categoryId: string; body: CategoryBody }) => {
			return updateCurrentStoreCategory(args.categoryId, args.body);
		},
		onSuccess: () => {
			queryClient.invalidateQueries({
				queryKey: ['stores', 'current', 'categories']
			});
		}
	});
};

export const useDeleteProductCategoryMutation = (categoryId: string) => {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: () => deleteCurrentStoreCategory(categoryId),
		onSuccess: () => {
			queryClient.invalidateQueries({
				queryKey: ['stores', 'current', 'categories']
			});
		}
	});
};

export const useUpdateProductCategoriesMutation = () => {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: (args: {
			productId: string;
			body: UpdateProductCategoriesBody;
		}) => {
			return updateCurrentStoreProductCategories(args.productId, args.body);
		},
		onSuccess: ({ product }) => {
			queryClient.invalidateQueries({
				queryKey: ['stores', 'current', 'products', product.id]
			});
		}
	});
};

export const useCreatePayoutMutation = () => {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: (body: CreatePayoutBody) => createCurrentStorePayout(body),
		onSuccess: () => {
			queryClient.invalidateQueries({
				queryKey: ['stores', 'current', 'transactions']
			});
			queryClient.invalidateQueries({
				queryKey: ['stores', 'current']
			});
		}
	});
};

export const useVerifyBankAccountMutation = () => {
	return useMutation({
		mutationFn: (body: VerifyBankAccountBody) =>
			verifyCurrentStoreBankAccount(body)
	});
};

const invalidatePayoutAccounts = (queryClient: QueryClient) => {
	queryClient.invalidateQueries({
		queryKey: ['stores', 'current', 'payout-accounts']
	});
	queryClient.invalidateQueries({ queryKey: ['stores', 'current'] });
};

export const useCreatePayoutAccountMutation = () => {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: (body: CreatePayoutAccountBody) =>
			createCurrentStorePayoutAccount(body),
		onSuccess: () => invalidatePayoutAccounts(queryClient)
	});
};

export const useDeletePayoutAccountMutation = () => {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: (payoutAccountId: string) =>
			deleteCurrentStorePayoutAccount(payoutAccountId),
		onSuccess: () => invalidatePayoutAccounts(queryClient)
	});
};

export const useCreateAddressMutation = () => {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: (body: AddressBody) => createCurrentStoreAddress(body),
		onSuccess: () => {
			queryClient.invalidateQueries({
				queryKey: ['stores', 'current', 'addresses']
			});
		}
	});
};

export const useUpdateAddressMutation = () => {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: (args: { addressId: string; body: AddressBody }) => {
			return updateCurrentStoreAddress(args.addressId, args.body);
		},
		onSuccess: () => {
			queryClient.invalidateQueries({
				queryKey: ['stores', 'current', 'addresses']
			});
		}
	});
};

export const useDeleteAddressMutation = (addressId: string) => {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: () => deleteCurrentStoreAddress(addressId),
		onSuccess: () => {
			queryClient.invalidateQueries({
				queryKey: ['stores', 'current', 'addresses']
			});
		}
	});
};

export const useLogoutMutation = () => {
	return useMutation({ mutationFn: performLogout });
};

export const useDeleteAccountMutation = () => {
	return useMutation({
		mutationFn: () => deleteCurrentUser(),
		onSuccess: endSession
	});
};
