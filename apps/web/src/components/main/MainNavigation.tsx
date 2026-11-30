import { Link, useNavigate } from '@tanstack/react-router';

import {
	CircleUserIcon,
	LogOutIcon,
	SettingsIcon,
	ShoppingCartIcon,
	UserIcon
} from 'lucide-react';
import { Button } from '../ui/button';
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger
} from '../ui/dropdown-menu';
import { Badge } from '../ui/badge';
import { useAuthStore } from '@/state/auth-store';
import { useViewer } from '@/hooks/use-viewer';
import Logo from './Logo';
import SearchInput from '../SearchInput';
import { useLogoutMutation } from '@/data/mutations';
import { useCartsQuery } from '@/data/queries';

const ProfileDropdown = () => {
	const logoutMutation = useLogoutMutation();
	const navigate = useNavigate();

	const handleLogOut = async () => {
		await logoutMutation.mutateAsync();
		navigate({ to: '/' });
	};

	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button variant='ghost' aria-label='Account'>
					<CircleUserIcon className='size-5' />
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align='end' className='w-auto'>
				<DropdownMenuItem asChild>
					<Link to='/profile'>
						<UserIcon className='w-4 h-4' />
						Profile
					</Link>
				</DropdownMenuItem>
				<DropdownMenuItem asChild>
					<Link to='/profile/settings'>
						<SettingsIcon className='w-4 h-4' />
						Settings
					</Link>
				</DropdownMenuItem>
				<DropdownMenuItem onClick={handleLogOut}>
					<LogOutIcon className='w-4 h-4' />
					Logout
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
};

const AuthButtons = () => {
	const { openAuthModal } = useAuthStore();

	return (
		<div className='flex items-center gap-1'>
			<Button onClick={() => openAuthModal('login')}>Sign in</Button>
			<Button variant='ghost' onClick={() => openAuthModal('signup')}>
				Sign up
			</Button>
		</div>
	);
};

const MainNavigation = () => {
	const { isSignedIn } = useViewer();
	const { data: cartsData } = useCartsQuery();

	const showCartBadge = (cartsData?.carts?.length ?? 0) > 0;

	return (
		<div className='border-b bg-background py-3 mb-4 fixed top-0 w-full z-40'>
			<div className='max-w-6xl mx-auto px-4 flex flex-col md:flex-row md:justify-between gap-3'>
				<div className='flex flex-1 gap-4 items-center justify-between md:justify-start'>
					<nav className='flex gap-4 items-center'>
						<Link
							className='text-muted-foreground hover:text-foreground transition-colors duration-200'
							to='/'
							aria-label='Home'
						>
							<Logo width={24} height={24} />
						</Link>
					</nav>

					<div className='flex items-center gap-3 md:hidden'>
						<Button asChild variant='ghost' size='icon'>
							<Link to='/cart' aria-label='Cart'>
								<span className='relative inline-flex'>
									<ShoppingCartIcon className='size-5' />
									{showCartBadge ? (
										<Badge
											variant='destructive'
											className='absolute -top-1 -right-1 size-2 rounded-full bg-destructive p-0 ring-2 ring-background'
										/>
									) : null}
								</span>
							</Link>
						</Button>
						{isSignedIn ? <ProfileDropdown /> : <AuthButtons />}
					</div>
				</div>

				<div className='w-full md:grow md:max-w-lg md:mx-auto'>
					<SearchInput />
				</div>

				<div className='hidden md:flex flex-1 justify-end items-center gap-3'>
					<Button asChild variant='ghost' size='icon'>
						<Link to='/cart' aria-label='Cart'>
							<span className='relative inline-flex'>
								<ShoppingCartIcon className='size-5' />
								{showCartBadge ? (
									<Badge
										variant='destructive'
										className='absolute -top-1 -right-1 size-2 rounded-full bg-destructive p-0 ring-2 ring-background'
									/>
								) : null}
							</span>
						</Link>
					</Button>
					{isSignedIn ? <ProfileDropdown /> : <AuthButtons />}
				</div>
			</div>
		</div>
	);
};

export default MainNavigation;
