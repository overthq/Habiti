import * as Application from 'expo-application';
import * as Updates from 'expo-updates';
import React from 'react';
import { Alert, Linking, Pressable, StyleSheet, View } from 'react-native';
import {
	Avatar,
	Icon,
	Screen,
	ScreenHeader,
	Separator,
	Typography,
	useTheme
} from '@habiti/components';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import StoreMenuRow from '../components/StoreMenuRow';
import { useCurrentUserQuery } from '../data/queries';
import { useLogoutMutation } from '../data/mutations';
import type { ProfileStackScreenProps } from '../navigation/types';

const PRIVACY_POLICY_URL = 'https://habiti.app/privacy-policy';
const SUPPORT_URL = 'https://habiti.app/support';
const ACCEPTABLE_USE_URL = 'https://habiti.app/acceptable-use';

const Profile = ({ navigation }: ProfileStackScreenProps<'ProfileHome'>) => {
	const { top } = useSafeAreaInsets();
	const { theme } = useTheme();
	const logoutMutation = useLogoutMutation();
	const { data } = useCurrentUserQuery();

	const user = data?.user;

	const handleLogOut = React.useCallback(() => {
		Alert.alert('Log out', 'Are you sure you want to log out?', [
			{ text: 'Cancel', style: 'cancel' },
			{ text: 'Log out', onPress: () => logoutMutation.mutate() }
		]);
	}, [logoutMutation]);

	return (
		<Screen style={{ paddingTop: top }}>
			<ScreenHeader title='Profile' />

			{user && (
				<Pressable
					onPress={() => navigation.navigate('EditProfile')}
					style={[styles.userCard, { backgroundColor: theme.input.background }]}
				>
					<Avatar size={56} fallbackText={user.name} />
					<View style={styles.userInfo}>
						<Typography weight='medium' size='large'>
							{user.name}
						</Typography>
						<Typography variant='secondary' style={{ fontSize: 15 }}>
							Edit profile
						</Typography>
					</View>
					<Icon name='chevron-right' color={theme.text.secondary} size={20} />
				</Pressable>
			)}

			<View>
				<StoreMenuRow
					title='Manage Account'
					onPress={() => navigation.navigate('ManageAccount')}
				/>
				<StoreMenuRow
					title='Appearance'
					onPress={() => navigation.navigate('Appearance')}
				/>
				<Separator style={{ marginVertical: 8 }} />
				<StoreMenuRow
					title='Privacy'
					onPress={() => Linking.openURL(PRIVACY_POLICY_URL)}
					icon='arrow-up-right'
				/>
				<StoreMenuRow
					title='Support'
					onPress={() => Linking.openURL(SUPPORT_URL)}
					icon='arrow-up-right'
				/>
				<StoreMenuRow
					title='Acceptable Use'
					onPress={() => Linking.openURL(ACCEPTABLE_USE_URL)}
					icon='arrow-up-right'
				/>
				<Separator style={{ marginVertical: 8 }} />
				<StoreMenuRow
					title='Log out'
					onPress={handleLogOut}
					icon='log-out'
					destructive
				/>
			</View>

			<VersionInfo />
		</Screen>
	);
};

const VersionInfo: React.FC = () => {
	const update = Updates.isEmbeddedLaunch
		? 'embedded'
		: (Updates.updateId?.slice(0, 8) ?? 'none');

	return (
		<Typography
			variant='secondary'
			size='small'
			selectable
			style={styles.version}
		>
			{`Version ${Application.nativeApplicationVersion} (${Application.nativeBuildVersion})\nUpdate ${update}${Updates.channel ? ` · ${Updates.channel}` : ''}`}
		</Typography>
	);
};

const styles = StyleSheet.create({
	version: {
		paddingVertical: 16,
		textAlign: 'center'
	},
	userCard: {
		flexDirection: 'row',
		alignItems: 'center',
		paddingVertical: 12,
		paddingHorizontal: 16,
		marginBottom: 12,
		borderRadius: 24,
		borderCurve: 'continuous'
	},
	userInfo: {
		marginLeft: 12,
		gap: 4,
		flex: 1
	}
});

export default Profile;
