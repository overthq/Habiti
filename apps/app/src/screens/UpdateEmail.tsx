import React from 'react';
import { Alert, Linking } from 'react-native';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
	Button,
	FormInput,
	Input,
	Screen,
	Spacer,
	TextButton,
	Typography
} from '@habiti/components';
import type { ApiError, UpdateEmailResponse } from '@habiti/data';

import {
	useConfirmUpdateEmailMutation,
	useResendUpdateEmailCodeMutation,
	useUpdateEmailMutation
} from '../data/mutations';
import type { ProfileStackScreenProps } from '../navigation/types';

const SUPPORT_URL = 'https://habiti.app/support';

const emailSchema = z.object({ email: z.string().email() });

const UpdateEmail: React.FC<ProfileStackScreenProps<'Profile.UpdateEmail'>> = ({
	navigation,
	route
}) => {
	const { currentEmail } = route.params;
	const [step, setStep] = React.useState<'email' | 'current' | 'new'>('email');

	const updateEmailMutation = useUpdateEmailMutation();
	const confirmMutation = useConfirmUpdateEmailMutation();
	const resendMutation = useResendUpdateEmailCodeMutation();

	const emailForm = useForm({
		resolver: zodResolver(emailSchema),
		defaultValues: { email: '' },
		mode: 'onChange'
	});
	const [code, setCode] = React.useState('');

	const newEmail = emailForm.watch('email');

	const handleStep = ({ step: next }: UpdateEmailResponse) => {
		setCode('');

		if (next === 'done') {
			navigation.goBack();
			Alert.alert('Email updated', 'Other devices were signed out.');
		} else {
			setStep(next);
		}
	};

	const handleError = (error: Error) => {
		const { response } = error as ApiError;

		Alert.alert(response?.data?.message ?? 'Something went wrong. Try again.');

		if (response?.status === 410) {
			setCode('');
			setStep('email');
		}
	};

	const callbacks = { onSuccess: handleStep, onError: handleError };

	if (step === 'email') {
		return (
			<Screen>
				<Spacer y={16} />
				<FormInput
					name='email'
					label='New email'
					control={emailForm.control}
					keyboardType='email-address'
					autoCapitalize='none'
					autoCorrect={false}
					autoFocus
				/>
				<Spacer y={16} />
				<Button
					text='Continue'
					onPress={() =>
						emailForm.handleSubmit(values =>
							updateEmailMutation.mutate(values, callbacks)
						)()
					}
					loading={updateEmailMutation.isPending}
					disabled={!emailForm.formState.isValid || newEmail === currentEmail}
				/>
			</Screen>
		);
	}

	return (
		<Screen key={step}>
			<Spacer y={16} />
			<Typography size='xxlarge' weight='bold'>
				{step === 'current' ? 'Confirm it’s you' : 'Confirm new email'}
			</Typography>
			<Spacer y={4} />
			<Typography variant='secondary'>
				We sent a code to {step === 'current' ? currentEmail : newEmail}
			</Typography>
			<Spacer y={24} />
			<Input
				label='Verification code'
				value={code}
				onChangeText={setCode}
				keyboardType='number-pad'
				textContentType='oneTimeCode'
				autoComplete='sms-otp'
				maxLength={6}
				autoFocus
			/>
			<Spacer y={16} />
			<Button
				text='Confirm'
				onPress={() => confirmMutation.mutate({ code }, callbacks)}
				loading={confirmMutation.isPending}
				disabled={code.length !== 6}
			/>
			<Spacer y={16} />
			<TextButton
				onPress={() =>
					resendMutation.mutate(undefined, {
						onSuccess: () => Alert.alert('Code sent'),
						onError: handleError
					})
				}
			>
				Resend code
			</TextButton>
			{step === 'current' && (
				<>
					<Spacer y={16} />
					<TextButton onPress={() => Linking.openURL(SUPPORT_URL)}>
						Can’t access this email?
					</TextButton>
				</>
			)}
		</Screen>
	);
};

export default UpdateEmail;
