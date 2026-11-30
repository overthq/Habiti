import React from 'react';
import { Button } from '@/components/ui/button';
import { CheckIcon, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
	DropdownMenu,
	DropdownMenuCheckboxItem,
	DropdownMenuContent,
	DropdownMenuTrigger
} from '@/components/ui/dropdown-menu';
import type { StoreProductsSortOption } from '@/hooks/use-store-filters';

const FILTER_CLASS_NAME = 'h-9 rounded-full px-4 text-sm';

const SORT_LABELS: Record<StoreProductsSortOption, string> = {
	default: 'Default',
	'newest-to-oldest': 'Newest',
	'highest-to-lowest-price': 'Price, high to low',
	'lowest-to-highest-price': 'Price, low to high'
};

interface StoreProductFiltersProps {
	sortBy: StoreProductsSortOption;
	onSortChange: (value: StoreProductsSortOption) => void;
	inStock: boolean;
	onInStockChange: (value: boolean) => void;
}

const StoreProductFilters: React.FC<StoreProductFiltersProps> = ({
	sortBy,
	onSortChange,
	inStock,
	onInStockChange
}) => {
	return (
		<div className='flex gap-2'>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<Button variant='outline' className={FILTER_CLASS_NAME}>
						{sortBy === 'default' ? 'Sort' : `Sort: ${SORT_LABELS[sortBy]}`}
						<ChevronDown />
					</Button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align='end' className='w-auto'>
					<DropdownMenuCheckboxItem
						checked={sortBy === 'default'}
						onCheckedChange={() => onSortChange('default')}
					>
						Default
					</DropdownMenuCheckboxItem>
					<DropdownMenuCheckboxItem
						checked={sortBy === 'newest-to-oldest'}
						onCheckedChange={() => onSortChange('newest-to-oldest')}
					>
						Newest to oldest
					</DropdownMenuCheckboxItem>
					<DropdownMenuCheckboxItem
						checked={sortBy === 'highest-to-lowest-price'}
						onCheckedChange={() => onSortChange('highest-to-lowest-price')}
					>
						Highest to lowest price
					</DropdownMenuCheckboxItem>
					<DropdownMenuCheckboxItem
						checked={sortBy === 'lowest-to-highest-price'}
						onCheckedChange={() => onSortChange('lowest-to-highest-price')}
					>
						Lowest to highest price
					</DropdownMenuCheckboxItem>
				</DropdownMenuContent>
			</DropdownMenu>

			<Button
				variant='outline'
				aria-pressed={inStock}
				onClick={() => onInStockChange(!inStock)}
				className={cn(
					FILTER_CLASS_NAME,
					inStock && 'border-foreground/15 bg-muted hover:bg-muted'
				)}
			>
				{inStock && <CheckIcon />}
				In stock
			</Button>
		</div>
	);
};

export default StoreProductFilters;
