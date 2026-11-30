import React from 'react';
import { Button } from '@/components/ui/button';
import { HeartIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
	useFollowStoreMutation,
	useUnfollowStoreMutation
} from '@/data/mutations';

interface FollowButtonProps {
	storeId: string;
	isFollowing?: boolean;
}

const FollowButton: React.FC<FollowButtonProps> = ({
	storeId,
	isFollowing
}) => {
	const followStoreMutation = useFollowStoreMutation();
	const unfollowStoreMutation = useUnfollowStoreMutation();

	const handleClick = () => {
		if (isFollowing) {
			unfollowStoreMutation.mutate(storeId);
		} else {
			followStoreMutation.mutate(storeId);
		}
	};

	return (
		<Button
			variant={isFollowing ? 'outline' : 'default'}
			size='lg'
			disabled={isFollowing === undefined}
			onClick={handleClick}
			className='px-4'
		>
			<span className='grid'>
				<span
					className={cn(
						'col-[1] row-[1] inline-flex items-center justify-center gap-1.5',
						isFollowing && 'invisible'
					)}
				>
					<HeartIcon />
					Follow
				</span>
				<span
					className={cn(
						'col-[1] row-[1] inline-flex items-center justify-center gap-1.5',
						!isFollowing && 'invisible'
					)}
				>
					<HeartIcon className='fill-red-500 stroke-red-500' />
					Following
				</span>
			</span>
		</Button>
	);
};

export default FollowButton;
