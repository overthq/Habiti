import { createFileRoute, Link } from '@tanstack/react-router';
import { isAxiosError } from 'axios';
import React from 'react';
import SignInPrompt from '@/components/SignInPrompt';
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
	AlertDialogTrigger
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
	DialogTrigger
} from '@/components/ui/dialog';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import {
	useConfirmUpdateEmailMutation,
	useDeleteCardMutation,
	useDeleteCurrentUserMutation,
	useResendUpdateEmailCodeMutation,
	useUpdateCurrentUserMutation,
	useUpdateEmailMutation
} from '@/data/mutations';
import { useCardsQuery, useCurrentUserQuery } from '@/data/queries';
import type { CurrentUser, UpdateEmailResponse } from '@habiti/data';
import { zodResolver } from '@hookform/resolvers/zod';
import { PlusIcon, Trash2Icon } from 'lucide-react';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';

export const Route = createFileRoute('/_main/profile/settings')({
	ssr: false,
	component: SettingsPage
});

const profileFormSchema = z.object({
	name: z.string()
});

interface AccountTabProps {
	user: CurrentUser;
}

const AccountTab: React.FC<AccountTabProps> = ({ user }) => {
	const updateCurrentUserMutation = useUpdateCurrentUserMutation();
	const deleteCurrentUserMutation = useDeleteCurrentUserMutation();

	const form = useForm<z.infer<typeof profileFormSchema>>({
		resolver: zodResolver(profileFormSchema),
		defaultValues: {
			name: user.name
		}
	});

	const onSubmit = (data: z.infer<typeof profileFormSchema>) => {
		updateCurrentUserMutation.mutate(data);
	};

	const handleDeleteAccount = () => {
		deleteCurrentUserMutation.mutate();
	};

	return (
		<div>
			<h2 className='font-medium my-4'>Your profile</h2>

			<form onSubmit={form.handleSubmit(onSubmit)}>
				<Controller
					name='name'
					control={form.control}
					render={({ field, fieldState }) => (
						<Field data-invalid={fieldState.invalid}>
							<FieldLabel htmlFor='name'>Name</FieldLabel>
							<Input
								{...field}
								id='name'
								aria-invalid={fieldState.invalid}
								autoComplete='off'
							/>
							{fieldState.invalid && <FieldError errors={[fieldState.error]} />}
						</Field>
					)}
				/>

				<Button type='submit' className='mt-4'>
					Save
				</Button>
			</form>

			<Separator className='my-4' />

			<h2 className='font-medium mb-1'>Email</h2>

			<div className='flex items-center justify-between gap-4'>
				<p className='truncate text-muted-foreground'>
					{user.email ?? 'No email added'}
				</p>
				<UpdateEmailDialog currentEmail={user.email} />
			</div>

			<Separator className='my-4' />

			<PaymentsTab />

			<Separator className='my-4' />

			<div className='space-y-2'>
				<h2 className='font-medium'>Delete account</h2>

				<p className='text-sm text-muted-foreground mb-3'>
					Deleting your account will also delete any data associated, including
					orders and carts.
				</p>

				<AlertDialog>
					<AlertDialogTrigger asChild>
						<Button variant='destructive'>Delete account</Button>
					</AlertDialogTrigger>
					<AlertDialogContent>
						<AlertDialogHeader>
							<AlertDialogTitle>Delete account</AlertDialogTitle>
							<AlertDialogDescription>
								Are you sure you want to delete your account? This action cannot
								be undone.
							</AlertDialogDescription>
						</AlertDialogHeader>
						<AlertDialogFooter>
							<AlertDialogCancel>Cancel</AlertDialogCancel>
							<AlertDialogAction onClick={handleDeleteAccount}>
								Confirm
							</AlertDialogAction>
						</AlertDialogFooter>
					</AlertDialogContent>
				</AlertDialog>
			</div>
		</div>
	);
};

interface UpdateEmailDialogProps {
	currentEmail: string | null;
}

const UpdateEmailDialog: React.FC<UpdateEmailDialogProps> = ({
	currentEmail
}) => {
	const [open, setOpen] = React.useState(false);
	const [step, setStep] = React.useState<'email' | 'current' | 'new'>('email');

	const updateEmailMutation = useUpdateEmailMutation();
	const confirmMutation = useConfirmUpdateEmailMutation();
	const resendMutation = useResendUpdateEmailCodeMutation();

	const emailForm = useForm({
		resolver: zodResolver(
			z.object({
				email: z
					.string()
					.email()
					.refine(email => email !== currentEmail, 'This is already your email')
			})
		),
		defaultValues: { email: '' }
	});
	const [code, setCode] = React.useState('');
	const [codeError, setCodeError] = React.useState<string>();

	const resetCode = () => {
		setCode('');
		setCodeError(undefined);
	};

	const handleOpenChange = (next: boolean) => {
		setOpen(next);
		setStep('email');
		emailForm.reset();
		resetCode();
	};

	const handleStep = ({ step: next }: UpdateEmailResponse) => {
		resetCode();

		if (next === 'done') handleOpenChange(false);
		else setStep(next);
	};

	const errorMessage = (error: unknown) =>
		(isAxiosError(error) && error.response?.data?.message) ||
		'Something went wrong. Please try again.';

	const handleCodeError = (error: unknown) => {
		const isGone = isAxiosError(error) && error.response?.status === 410;

		resetCode();
		setStep(prev => (isGone ? 'email' : prev));
		if (isGone) emailForm.setError('email', { message: errorMessage(error) });
		else setCodeError(errorMessage(error));
	};

	return (
		<Dialog open={open} onOpenChange={handleOpenChange}>
			<DialogTrigger asChild>
				<Button variant='outline'>{currentEmail ? 'Change' : 'Add'}</Button>
			</DialogTrigger>
			<DialogContent className='sm:max-w-[425px]'>
				{step === 'email' ? (
					<>
						<DialogHeader>
							<DialogTitle>
								{currentEmail ? 'Change your email' : 'Add an email'}
							</DialogTitle>
							<DialogDescription>
								We will send a code to confirm it is yours.
							</DialogDescription>
						</DialogHeader>
						<form
							className='grid gap-4'
							onSubmit={emailForm.handleSubmit(data =>
								updateEmailMutation.mutate(data, {
									onSuccess: handleStep,
									onError: error =>
										emailForm.setError('email', {
											message: errorMessage(error)
										})
								})
							)}
						>
							<Controller
								name='email'
								control={emailForm.control}
								render={({ field, fieldState }) => (
									<Field data-invalid={fieldState.invalid}>
										<FieldLabel htmlFor='new-email'>New email</FieldLabel>
										<Input
											{...field}
											id='new-email'
											type='email'
											autoComplete='email'
											aria-invalid={fieldState.invalid}
										/>
										{fieldState.invalid && (
											<FieldError errors={[fieldState.error]} />
										)}
									</Field>
								)}
							/>
							<Button type='submit' disabled={updateEmailMutation.isPending}>
								Continue
							</Button>
						</form>
					</>
				) : (
					<>
						<DialogHeader>
							<DialogTitle>
								{step === 'current' ? 'Confirm it’s you' : 'Confirm new email'}
							</DialogTitle>
							<DialogDescription>
								We sent a code to{' '}
								{step === 'current'
									? currentEmail
									: emailForm.getValues('email')}
							</DialogDescription>
						</DialogHeader>
						<form
							className='grid gap-4'
							onSubmit={event => {
								event.preventDefault();
								confirmMutation.mutate(
									{ code },
									{ onSuccess: handleStep, onError: handleCodeError }
								);
							}}
						>
							<Field data-invalid={!!codeError}>
								<FieldLabel htmlFor='email-code'>Verification code</FieldLabel>
								<Input
									id='email-code'
									value={code}
									onChange={event => setCode(event.target.value)}
									inputMode='numeric'
									autoComplete='one-time-code'
									maxLength={6}
									placeholder='000000'
									aria-invalid={!!codeError}
								/>
								{codeError && <FieldError>{codeError}</FieldError>}
							</Field>
							<Button type='submit' disabled={confirmMutation.isPending}>
								Confirm
							</Button>
							<Button
								type='button'
								variant='ghost'
								disabled={resendMutation.isPending}
								onClick={() =>
									resendMutation.mutate(undefined, { onError: handleCodeError })
								}
							>
								Resend code
							</Button>
							{step === 'current' && (
								<Link
									to='/support'
									className='text-center text-sm text-muted-foreground underline'
								>
									Can’t access this email?
								</Link>
							)}
						</form>
					</>
				)}
			</DialogContent>
		</Dialog>
	);
};

const PaymentsTab = () => {
	const { isLoading, data } = useCardsQuery();
	const deleteCardMutation = useDeleteCardMutation();

	const handleDeleteCard = (cardId: string) => {
		deleteCardMutation.mutate(cardId);
	};

	if (isLoading || !data) {
		return <div />;
	}

	return (
		<div>
			<h2 className='font-medium mt-4 mb-1'>Payment methods</h2>

			<p className='text-sm text-muted-foreground mb-4'>
				Your payment methods are stored securely by Paystack.
			</p>

			{data.cards.length === 0 && (
				<div>
					<p>You do not have any payment methods set up.</p>
				</div>
			)}

			{data.cards.map(card => (
				<div
					key={card.id}
					className='flex items-center justify-between py-3 border rounded-md p-2 px-3'
				>
					<p className='capitalize'>
						{card.cardType} {`*${card.last4}`}
					</p>

					<Button
						onClick={() => handleDeleteCard(card.id)}
						variant='outline'
						size='icon'
						aria-label={`Remove card ending ${card.last4}`}
					>
						<Trash2Icon />
					</Button>
				</div>
			))}

			<Button className='mt-4'>
				<PlusIcon /> Add card
			</Button>
		</div>
	);
};

function SettingsPage() {
	const { data, isLoading } = useCurrentUserQuery();
	const isSignedIn = Boolean(data?.user && !data.user.isAnonymous);

	if (!isLoading && !isSignedIn) {
		return (
			<SignInPrompt
				title='Sign in to manage your profile'
				description='Update your details, manage payment methods, and keep your preferences in sync by signing in to your Habiti account.'
			/>
		);
	}

	if (isLoading || !data) {
		return <div />;
	}

	return (
		<div className='max-w-xl'>
			<h1 className='text-2xl font-medium mb-4'>Settings</h1>

			<AccountTab user={data.user} />
		</div>
	);
}
