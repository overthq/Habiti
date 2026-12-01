import React from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import { useForm } from 'react-hook-form';
import { HeaderButton } from '@react-navigation/elements';
import {
	Button,
	FormInput,
	Screen,
	Separator,
	Spacer,
	Typography
} from '@habiti/components';

import { useCurrentUserQuery } from '../data/queries';
import {
	useDeleteAccountMutation,
	useEditProfileMutation
} from '../data/mutations';

import type { ProfileStackScreenProps } from '../navigation/types';
import type { CurrentUser } from '@habiti/data';

const AccountSettings: React.FC<
	ProfileStackScreenProps<'Profile.AccountSettings'>
> = ({ navigation }) => {
	const { data, isLoading } = useCurrentUserQuery();

	if (isLoading || !data) return <View />;

	return (
		<AccountSettingsMain navigation={navigation} currentUser={data.user} />
	);
};

interface AccountSettingsMainProps {
	navigation: ProfileStackScreenProps<'Profile.AccountSettings'>['navigation'];
	currentUser: CurrentUser;
}

interface AccountSettingsFormValues {
	name: string;
}

const AccountSettingsMain: React.FC<AccountSettingsMainProps> = ({
	navigation,
	currentUser
}) => {
	const editProfile = useEditProfileMutation();
	const { mutate: deleteAccount } = useDeleteAccountMutation();

	const { control, handleSubmit, formState } =
		useForm<AccountSettingsFormValues>({
			defaultValues: {
				name: currentUser.name
			}
		});

	const onSubmit = React.useCallback(
		async (values: AccountSettingsFormValues) => {
			editProfile.mutate(values);
		},
		[editProfile]
	);

	React.useLayoutEffect(() => {
		navigation.setOptions({
			headerRight: () => (
				<HeaderButton
					onPress={handleSubmit(onSubmit)}
					disabled={!formState.isDirty}
				>
					<Typography>Save</Typography>
				</HeaderButton>
			),
			unstable_headerRightItems: () => [
				{
					type: 'button',
					label: 'Save',
					onPress: handleSubmit(onSubmit),
					disabled: !formState.isDirty
				}
			]
		});
	}, [navigation, handleSubmit, onSubmit, formState.isDirty]);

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

			<FormInput name='name' label='Name' control={control} />

			<Spacer y={16} />

			<Pressable
				accessibilityRole='button'
				onPress={() =>
					navigation.navigate('Profile.UpdateEmail', {
						currentEmail: currentUser.email
					})
				}
			>
				<Typography size='small' weight='medium'>
					Email address
				</Typography>
				<Spacer y={4} />
				<View style={styles.row}>
					<Typography variant='secondary'>
						{currentUser.email ?? 'No email added'}
					</Typography>
					<Typography weight='medium'>
						{currentUser.email ? 'Change' : 'Add'}
					</Typography>
				</View>
			</Pressable>

			<Spacer y={24} />

			<Separator />

			<Spacer y={24} />

			<Button
				text='Delete Account'
				onPress={handleDeleteAccount}
				variant='destructive'
			/>

			<Spacer y={8} />

			<Typography variant='secondary' size='small'>
				Deleting your account will permanently remove all your data, including
				your orders, carts, and order history.
			</Typography>
		</Screen>
	);
};

const styles = StyleSheet.create({
	row: {
		flexDirection: 'row',
		justifyContent: 'space-between',
		gap: 16
	}
});

export default AccountSettings;
