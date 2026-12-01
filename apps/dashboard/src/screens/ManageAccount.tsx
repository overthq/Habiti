import React from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import {
	Button,
	Screen,
	Separator,
	Spacer,
	Typography
} from '@habiti/components';

import { useCurrentUserQuery } from '../data/queries';
import { useDeleteAccountMutation } from '../data/mutations';
import type { ProfileStackScreenProps } from '../navigation/types';

const ManageAccount = ({
	navigation
}: ProfileStackScreenProps<'ManageAccount'>) => {
	const { data } = useCurrentUserQuery();
	const { mutate: deleteAccount } = useDeleteAccountMutation();

	const handleDeleteAccount = React.useCallback(() => {
		Alert.alert(
			'Delete Account',
			'Are you sure you want to delete your account? This action is permanent and cannot be undone.',
			[
				{ text: 'Cancel', style: 'cancel' },
				{
					text: 'Delete',
					style: 'destructive',
					onPress: () => deleteAccount()
				}
			]
		);
	}, [deleteAccount]);

	return (
		<Screen>
			<Spacer y={16} />

			{data && (
				<>
					<Pressable
						accessibilityRole='button'
						onPress={() =>
							navigation.navigate('UpdateEmail', {
								currentEmail: data.user.email
							})
						}
					>
						<Typography size='small' weight='medium'>
							Email address
						</Typography>
						<Spacer y={4} />
						<View style={styles.row}>
							<Typography variant='secondary' style={styles.email}>
								{data.user.email ?? 'No email added'}
							</Typography>
							<Typography weight='medium'>
								{data.user.email ? 'Change' : 'Add'}
							</Typography>
						</View>
					</Pressable>

					<Spacer y={24} />

					<Separator />

					<Spacer y={24} />
				</>
			)}

			<Button
				text='Delete Account'
				onPress={handleDeleteAccount}
				variant='destructive'
			/>

			<Spacer y={8} />

			<Typography variant='secondary' size='small'>
				Deleting your account will permanently remove all your data, including
				your stores, products, and order history.
			</Typography>
		</Screen>
	);
};

const styles = StyleSheet.create({
	row: {
		flexDirection: 'row',
		justifyContent: 'space-between',
		gap: 16
	},
	email: {
		flexShrink: 1
	}
});

export default ManageAccount;
