import React from 'react';
import { themes, useTheme } from '@habiti/components';
import {
	getStateFromPath,
	LinkingOptions,
	NavigationContainer,
	PathConfigMap
} from '@react-navigation/native';
import { StatusBar } from 'expo-status-bar';
import { useShallow } from 'zustand/react/shallow';
import * as Updates from 'expo-updates';
import * as Notifications from 'expo-notifications';
import {
	createNativeBottomTabNavigator,
	createNativeBottomTabScreen,
	type NativeBottomTabIcon
} from '@react-navigation/bottom-tabs/unstable';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import Landing from '../screens/Landing';
import Register from '../screens/Register';
import Order from '../screens/Order';
import StoreSelect from '../screens/StoreSelect';
import Verify from '../screens/Verify';
import Product from '../screens/Product';
import ProductCategories from '../screens/ProductCategories';
import ProductImages from '../screens/ProductImages';
import ProductDetails from '../screens/ProductDetails';
import Orders from '../screens/Orders';
import AddCategory from '../screens/AddCategory';
import AddManager from '../screens/AddManager';
import AddPayout from '../screens/AddPayout';
import AddProduct from '../screens/AddProduct';
import CreateStore from '../screens/CreateStore';
import CustomerInfo from '../screens/CustomerInfo';
import EditCategory from '../screens/EditCategory';
import Addresses from '../screens/Addresses';
import AddAddress from '../screens/AddAddress';
import EditAddress from '../screens/EditAddress';
import SelectBank from '../screens/SelectBank';
import EnterAccountNumber from '../screens/EnterAccountNumber';
import ConfirmPayoutAccount from '../screens/ConfirmPayoutAccount';
import Appearance from '../screens/Appearance';
import ManageAccount from '../screens/ManageAccount';
import EditProfile from '../screens/EditProfile';
import UpdateEmail from '../screens/UpdateEmail';
import Categories from '../screens/Categories';
import EditStore from '../screens/EditStore';
import Managers from '../screens/Managers';
import Store from '../screens/Store';
import PayoutAccount from '../screens/PayoutAccount';
import Transactions from '../screens/Transactions';
import Transaction from '../screens/Transaction';
import BalanceDetails from '../screens/BalanceDetails';
import ManageStore from '../screens/ManageStore';
import Profile from '../screens/Profile';
import Products from '../screens/Products';

import useStore from '../state';
import {
	ACCOUNT_CREATION_ENABLED,
	STORE_CREATION_ENABLED
} from '../lib/features';

import {
	AppStackParamList,
	ProductStackParamList,
	PayoutAccountStackParamList,
	StoreStackParamList,
	MainTabParamList,
	OrdersStackParamList,
	ProductsStackParamList,
	ProfileStackParamList
} from '../navigation/types';
import { Linking, Platform } from 'react-native';
import CustomHeader from '../components/CustomHeader';
import { navigationRef } from '../lib/navigation';
import { createSheetScreens } from './Sheets';

const USE_CUSTOM_HEADER = Platform.OS === 'android';

Notifications.setNotificationHandler({
	handleNotification: async () => ({
		shouldShowAlert: true,
		shouldPlaySound: true,
		shouldSetBadge: false,
		shouldShowBanner: true,
		shouldShowList: true
	})
});

// Pulled out to ensure type inference does not break.
const mainScreens: PathConfigMap<MainTabParamList> = {
	Orders: {
		initialRouteName: 'OrdersList',
		screens: {
			OrdersList: 'orders',
			Order: 'orders/:orderId'
		}
	},
	Products: {
		initialRouteName: 'ProductsList',
		screens: {
			ProductsList: 'products',
			Product: {
				screens: {
					'Product.Main': 'products/:productId'
				}
			}
		}
	},
	Store: {
		initialRouteName: 'StoreHome',
		screens: {
			StoreHome: 'store',
			Transactions: 'store/transactions',
			Transaction: 'store/transactions/:transactionId'
		}
	}
};

const linking: LinkingOptions<AppStackParamList> = {
	prefixes: ['habiti-dashboard://'],
	config: {
		screens: {
			Main: { screens: mainScreens }
		}
	},
	getStateFromPath(path, options) {
		if (!useStore.getState().activeStore) return undefined;
		return getStateFromPath(path, options);
	},
	async getInitialURL() {
		const url = await Linking.getInitialURL();

		if (url != null) {
			return url;
		}

		const response = Notifications.getLastNotificationResponse();

		return (
			(response?.notification.request.content.data?.url as string) ?? undefined
		);
	},
	subscribe(listener) {
		const onReceiveURL = ({ url }: { url: string }) => listener(url);

		const eventListenerSubscription = Linking.addEventListener(
			'url',
			onReceiveURL
		);

		const subscription = Notifications.addNotificationResponseReceivedListener(
			response => {
				const url = response.notification.request.content.data?.url;

				if (typeof url === 'string') {
					listener(url);
				}
			}
		);

		return () => {
			eventListenerSubscription.remove();
			subscription.remove();
		};
	}
};

const AppStack = createNativeStackNavigator<AppStackParamList, 'AppStack'>();
const ProductStack = createNativeStackNavigator<
	ProductStackParamList,
	'ProductStack'
>();
const ProductsStack = createNativeStackNavigator<
	ProductsStackParamList,
	'ProductsStack'
>();
const OrdersStack = createNativeStackNavigator<
	OrdersStackParamList,
	'OrdersStack'
>();
const StoreStack = createNativeStackNavigator<
	StoreStackParamList,
	'StoreStack'
>();
const ProfileStack = createNativeStackNavigator<
	ProfileStackParamList,
	'ProfileStack'
>();
const PayoutAccountStack = createNativeStackNavigator<
	PayoutAccountStackParamList,
	'PayoutAccountStack'
>();

type TabIcon =
	| NativeBottomTabIcon
	| ((props: { focused: boolean }) => NativeBottomTabIcon);

const tabIcons: Record<keyof MainTabParamList, TabIcon> = Platform.select<
	Record<keyof MainTabParamList, TabIcon>
>({
	ios: {
		Orders: ({ focused }) => ({
			type: 'sfSymbol',
			name: focused ? 'tray.fill' : 'tray'
		}),
		Products: ({ focused }) => ({
			type: 'sfSymbol',
			name: focused ? 'tag.fill' : 'tag'
		}),
		Store: ({ focused }) => ({
			type: 'sfSymbol',
			name: focused ? 'bag.fill' : 'bag'
		}),
		Profile: ({ focused }) => ({
			type: 'sfSymbol',
			name: focused ? 'person.fill' : 'person'
		})
	},
	default: {
		Orders: { type: 'image', source: require('../../assets/tabs/inbox.png') },
		Products: { type: 'image', source: require('../../assets/tabs/tag.png') },
		Store: {
			type: 'image',
			source: require('../../assets/tabs/shopping-bag.png')
		},
		Profile: { type: 'image', source: require('../../assets/tabs/user.png') }
	}
});

const ProductStackNavigator = () => {
	return (
		<ProductStack.Navigator id='ProductStack'>
			<ProductStack.Group
				screenOptions={{
					header: USE_CUSTOM_HEADER ? CustomHeader : undefined
				}}
			>
				<ProductStack.Screen
					name='Product.Main'
					component={Product}
					options={({ navigation }) => ({
						headerTitle: 'Product',
						headerBackButtonDisplayMode: 'minimal',
						unstable_headerLeftItems: () => [
							{
								type: 'button',
								label: 'Back',
								icon: { type: 'sfSymbol', name: 'chevron.left' },
								onPress: () => {
									navigation.getParent()?.goBack();
								}
							}
						]
					})}
				/>
			</ProductStack.Group>
		</ProductStack.Navigator>
	);
};

const ProductsStackNavigator = () => (
	<ProductsStack.Navigator id='ProductsStack' initialRouteName='ProductsList'>
		<ProductsStack.Screen
			name='ProductsList'
			component={Products}
			// Hidden, but names the back button on screens above it.
			options={{ headerShown: false, title: 'Products' }}
		/>
		<ProductsStack.Screen
			name='Product'
			component={ProductStackNavigator}
			options={{ headerShown: false }}
		/>
	</ProductsStack.Navigator>
);

const OrdersStackNavigator = () => (
	<OrdersStack.Navigator id='OrdersStack' initialRouteName='OrdersList'>
		<OrdersStack.Screen
			name='OrdersList'
			component={Orders}
			options={{ headerShown: false, title: 'Orders' }}
		/>

		<OrdersStack.Group
			screenOptions={{ header: USE_CUSTOM_HEADER ? CustomHeader : undefined }}
		>
			<OrdersStack.Screen
				name='Order'
				component={Order}
				options={{ headerBackButtonDisplayMode: 'minimal' }}
			/>
			<OrdersStack.Screen
				name='CustomerInfo'
				component={CustomerInfo}
				options={{
					headerTitle: 'Customer Information',
					headerBackButtonDisplayMode: 'minimal'
				}}
			/>
			<OrdersStack.Screen
				name='Product'
				component={ProductStackNavigator}
				options={{ headerShown: false }}
			/>
		</OrdersStack.Group>
	</OrdersStack.Navigator>
);

const StoreStackNavigator = () => {
	return (
		<StoreStack.Navigator id='StoreStack' initialRouteName='StoreHome'>
			<StoreStack.Screen
				name='StoreHome'
				component={Store}
				options={{ headerShown: false, title: 'Store' }}
			/>

			<StoreStack.Group
				screenOptions={{ header: USE_CUSTOM_HEADER ? CustomHeader : undefined }}
			>
				<StoreStack.Screen
					name='BalanceDetails'
					component={BalanceDetails}
					options={{
						headerBackButtonDisplayMode: 'minimal',
						headerTitle: 'Balance Details'
					}}
				/>
				<StoreStack.Screen
					name='EditStore'
					component={EditStore}
					options={{
						headerBackButtonDisplayMode: 'minimal',
						headerTitle: 'Edit Store'
					}}
				/>
				<StoreStack.Screen
					name='PayoutAccount'
					component={PayoutAccount}
					options={{
						headerBackButtonDisplayMode: 'minimal',
						headerTitle: 'Payout Account'
					}}
				/>
				<StoreStack.Screen
					name='Managers'
					component={Managers}
					options={{ headerBackButtonDisplayMode: 'minimal' }}
				/>
				<StoreStack.Screen
					name='Categories'
					component={Categories}
					options={{ headerBackButtonDisplayMode: 'minimal' }}
				/>
				<StoreStack.Screen
					name='Addresses'
					component={Addresses}
					options={{ headerBackButtonDisplayMode: 'minimal' }}
				/>
				<StoreStack.Screen
					name='ManageStore'
					component={ManageStore}
					options={{
						headerBackButtonDisplayMode: 'minimal',
						headerTitle: 'Manage Store'
					}}
				/>
				<StoreStack.Screen
					name='Transactions'
					component={Transactions}
					options={{ headerBackButtonDisplayMode: 'minimal' }}
				/>
				<StoreStack.Screen
					name='Transaction'
					component={Transaction}
					options={{
						headerBackButtonDisplayMode: 'minimal',
						headerTitle: 'Transaction'
					}}
				/>
			</StoreStack.Group>
		</StoreStack.Navigator>
	);
};

const ProfileStackNavigator = () => (
	<ProfileStack.Navigator id='ProfileStack' initialRouteName='ProfileHome'>
		<ProfileStack.Screen
			name='ProfileHome'
			component={Profile}
			options={{ headerShown: false, title: 'Profile' }}
		/>

		<ProfileStack.Group
			screenOptions={{ header: USE_CUSTOM_HEADER ? CustomHeader : undefined }}
		>
			<ProfileStack.Screen
				name='Appearance'
				component={Appearance}
				options={{ headerBackButtonDisplayMode: 'minimal' }}
			/>
			<ProfileStack.Screen
				name='ManageAccount'
				component={ManageAccount}
				options={{
					headerBackButtonDisplayMode: 'minimal',
					headerTitle: 'Manage Account'
				}}
			/>
			<ProfileStack.Screen
				name='EditProfile'
				component={EditProfile}
				options={{
					headerBackButtonDisplayMode: 'minimal',
					headerTitle: 'Edit Profile'
				}}
			/>
			<ProfileStack.Screen
				name='UpdateEmail'
				component={UpdateEmail}
				options={{
					headerBackButtonDisplayMode: 'minimal',
					headerTitle: 'Email'
				}}
			/>
		</ProfileStack.Group>
	</ProfileStack.Navigator>
);

const MainTabs = createNativeBottomTabNavigator<MainTabParamList, 'MainTab'>({
	id: 'MainTab',
	initialRouteName: 'Orders',
	screenOptions: ({ theme }) => {
		const { text } = themes[theme.dark ? 'dark' : 'light'];

		return {
			headerShown: false,
			tabBarActiveTintColor: text.primary,
			tabBarInactiveTintColor: text.tertiary,
			tabBarLabelVisibilityMode:
				Platform.OS === 'android' ? 'labeled' : 'unlabeled'
		};
	},
	screens: {
		Orders: createNativeBottomTabScreen({
			screen: OrdersStackNavigator,
			options: { tabBarIcon: tabIcons.Orders }
		}),
		Products: createNativeBottomTabScreen({
			screen: ProductsStackNavigator,
			options: { tabBarIcon: tabIcons.Products }
		}),
		Store: createNativeBottomTabScreen({
			screen: StoreStackNavigator,
			options: { tabBarIcon: tabIcons.Store }
		}),
		Profile: createNativeBottomTabScreen({
			screen: ProfileStackNavigator,
			options: { tabBarIcon: tabIcons.Profile }
		})
	}
});

const MainTabNavigator = MainTabs.getComponent();

const AddPayoutAccountNavigator = () => (
	<PayoutAccountStack.Navigator
		id='PayoutAccountStack'
		initialRouteName='PayoutAccount.SelectBank'
		screenOptions={{
			header: USE_CUSTOM_HEADER ? CustomHeader : undefined,
			headerBackButtonDisplayMode: 'minimal'
		}}
	>
		<PayoutAccountStack.Screen
			name='PayoutAccount.SelectBank'
			component={SelectBank}
			options={({ navigation }) => ({
				headerTitle: 'Select Bank',
				unstable_headerLeftItems: () => [
					{
						type: 'button',
						label: 'Close',
						icon: { type: 'sfSymbol', name: 'xmark' },
						onPress: () => navigation.getParent()?.goBack()
					}
				]
			})}
		/>
		<PayoutAccountStack.Screen
			name='PayoutAccount.EnterAccount'
			component={EnterAccountNumber}
			options={{ headerTitle: 'Account Number' }}
		/>
		<PayoutAccountStack.Screen
			name='PayoutAccount.Confirm'
			component={ConfirmPayoutAccount}
			options={{ headerTitle: 'Confirm Details' }}
		/>
	</PayoutAccountStack.Navigator>
);

const Routes: React.FC = () => {
	const { isUpdatePending } = Updates.useUpdates();

	React.useEffect(() => {
		if (isUpdatePending) {
			Updates.reloadAsync();
		}
	}, [isUpdatePending]);

	const { theme } = useTheme();
	const { signedIn, activeStore } = useStore(
		useShallow(state => ({
			signedIn: state.signedIn,
			activeStore: state.activeStore
		}))
	);
	const hasHydrated = React.useSyncExternalStore(
		useStore.persist.onFinishHydration,
		useStore.persist.hasHydrated
	);

	if (!hasHydrated) return null;

	return (
		<NavigationContainer
			ref={navigationRef}
			theme={theme.navigation}
			linking={linking}
		>
			<StatusBar style={theme.statusBar} />
			<AppStack.Navigator
				key={signedIn ? 'authenticated' : 'unauthenticated'}
				id='AppStack'
				initialRouteName={
					signedIn ? (activeStore ? 'Main' : 'StoreSelect') : 'Landing'
				}
				screenOptions={{ headerShown: false }}
			>
				{signedIn ? (
					<>
						<AppStack.Screen name='StoreSelect' component={StoreSelect} />
						<AppStack.Screen name='Main' component={MainTabNavigator} />
						<AppStack.Group
							screenOptions={({ navigation }) => ({
								presentation: 'modal',
								headerShown: true,
								header: USE_CUSTOM_HEADER ? CustomHeader : undefined,
								headerBackButtonDisplayMode: 'minimal',
								unstable_headerLeftItems: () => [
									{
										type: 'button',
										label: 'Back',
										icon: { type: 'sfSymbol', name: 'xmark' },
										onPress: navigation.goBack
									}
								]
							})}
						>
							<AppStack.Screen
								name='Modal.AddProduct'
								component={AddProduct}
								options={{ headerTitle: 'Add Product' }}
							/>
							<AppStack.Screen
								name='Modal.AddPayout'
								component={AddPayout}
								options={{ headerTitle: 'Add Payout' }}
							/>
							<AppStack.Screen
								name='Modal.AddCategory'
								component={AddCategory}
								options={{ headerTitle: 'Add Category' }}
							/>
							<AppStack.Screen
								name='Modal.EditCategory'
								component={EditCategory}
								options={{ headerTitle: 'Edit Category' }}
							/>
							<AppStack.Screen
								name='Modal.AddAddress'
								component={AddAddress}
								options={{ headerTitle: 'Add Address' }}
							/>
							<AppStack.Screen
								name='Modal.EditAddress'
								component={EditAddress}
								options={{ headerTitle: 'Edit Address' }}
							/>
							<AppStack.Screen
								name='Modal.AddManager'
								component={AddManager}
								options={{ headerTitle: 'Add Manager' }}
							/>
							{STORE_CREATION_ENABLED && (
								<AppStack.Screen
									name='Modal.CreateStore'
									component={CreateStore}
									options={{ headerTitle: 'Create Store' }}
								/>
							)}
							<AppStack.Screen
								name='Modal.AddPayoutAccount'
								component={AddPayoutAccountNavigator}
								options={{ headerShown: false }}
							/>
							<AppStack.Screen
								name='Modal.Order'
								component={Order}
								options={{ headerTitle: 'Order' }}
							/>
							<AppStack.Screen
								name='Modal.EditProductDetails'
								component={ProductDetails}
								options={{ headerTitle: 'Product Details' }}
							/>
							<AppStack.Screen
								name='Modal.EditProductImages'
								component={ProductImages}
								options={{ headerTitle: 'Media' }}
							/>
							<AppStack.Screen
								name='Modal.EditProductCategories'
								component={ProductCategories}
								options={{ headerTitle: 'Categories' }}
							/>
							<AppStack.Screen
								name='Modal.Transactions'
								component={Transactions}
								options={{ headerTitle: 'Transactions' }}
							/>
						</AppStack.Group>
						{Platform.OS === 'ios' && createSheetScreens(AppStack, theme)}
					</>
				) : (
					<AppStack.Group>
						<AppStack.Screen name='Landing' component={Landing} />
						{ACCOUNT_CREATION_ENABLED && (
							<AppStack.Screen name='Register' component={Register} />
						)}
						<AppStack.Screen name='Verify' component={Verify} />
					</AppStack.Group>
				)}
			</AppStack.Navigator>
		</NavigationContainer>
	);
};

export default Routes;
