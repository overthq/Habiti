import React from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useGlobalSearchQuery } from '@/data/queries';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

import { Search } from 'lucide-react';
import { Button } from './ui/button';
import { Input } from './ui/input';

const SearchInput = () => {
	const [query, setQuery] = React.useState('');
	const [debouncedQuery, setDebouncedQuery] = React.useState(query);
	const { data } = useGlobalSearchQuery(debouncedQuery);
	const navigate = useNavigate();

	React.useEffect(() => {
		const handler = setTimeout(() => {
			setDebouncedQuery(query);
		}, 300);

		return () => {
			clearTimeout(handler);
		};
	}, [query]);

	const results = React.useMemo(() => {
		const productResults =
			data?.products?.map(product => ({
				id: product.id,
				title: product.name,
				description: product.description,
				type: 'product' as const,
				image: product.images?.[0]?.path || null
			})) ?? [];

		const storeResults =
			data?.stores?.map(store => ({
				id: store.id,
				title: store.name,
				description: store.description ?? undefined,
				type: 'store' as const,
				image: store.image?.path || null
			})) ?? [];

		return [...productResults, ...storeResults];
	}, [data]);

	return (
		<SearchBar
			query={query}
			placeholder='Search products and stores'
			results={results}
			onQueryChange={setQuery}
			onResultClick={result => {
				if (result.type === 'product') {
					navigate({ to: '/product/$id', params: { id: result.id } });
				} else {
					navigate({ to: '/store/$id', params: { id: result.id } });
				}
			}}
		/>
	);
};

interface SearchResult {
	id: string;
	title: string;
	description?: string;
	image?: string | null;
	type: 'product' | 'store';
}

interface SearchBarProps {
	placeholder?: string;
	query: string;
	results?: SearchResult[];
	onQueryChange?: (query: string) => void;
	onResultClick?: (result: SearchResult) => void;
	className?: string;
}

export function SearchBar({
	query,
	onQueryChange,
	placeholder = 'Search...',
	results = [],
	onResultClick,
	className
}: SearchBarProps) {
	const [isOpen, setIsOpen] = React.useState(false);
	const containerRef = React.useRef<HTMLDivElement>(null);

	React.useEffect(() => {
		const handleClickOutside = (event: MouseEvent) => {
			if (
				containerRef.current &&
				!containerRef.current.contains(event.target as Node)
			) {
				setIsOpen(false);
			}
		};

		document.addEventListener('mousedown', handleClickOutside);
		return () => document.removeEventListener('mousedown', handleClickOutside);
	}, []);

	const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const value = e.target.value;
		setIsOpen(value.length > 0);
		onQueryChange?.(value);
	};

	const handleClear = () => {
		setIsOpen(false);
		onQueryChange?.('');
	};

	const handleResultClick = (result: SearchResult) => {
		onQueryChange?.(result.title);
		setIsOpen(false);
		onResultClick?.(result);
	};

	const showPanel = isOpen && query.length > 0;

	return (
		<div
			ref={containerRef}
			className={cn(
				'group relative w-full',
				showPanel && 'drop-shadow-lg',
				className
			)}
		>
			<div
				className={cn(
					'relative z-50 flex items-center gap-3 rounded-3xl border border-input bg-background px-4 transition-colors group-focus-within:border-foreground/20',
					showPanel && 'rounded-b-none border-b-transparent'
				)}
			>
				<Search className='size-5 shrink-0 text-muted-foreground' />
				<Input
					type='text'
					placeholder={placeholder}
					value={query}
					onChange={handleInputChange}
					onFocus={() => query.length > 0 && setIsOpen(true)}
					className='h-auto rounded-none border-0 bg-transparent px-0 py-[11px] text-base leading-6 shadow-none focus-visible:ring-0 md:text-base dark:bg-transparent'
				/>
				{query && (
					<Button
						variant='ghost'
						size='icon'
						onClick={handleClear}
						className='-mr-2 size-8 shrink-0 rounded-full'
					>
						<X className='size-5' />
						<span className='sr-only'>Clear search</span>
					</Button>
				)}
			</div>

			{showPanel && (
				<div className='absolute inset-x-0 top-full z-50 overflow-hidden rounded-b-3xl border border-t-0 border-input bg-background transition-colors group-focus-within:border-foreground/20'>
					<div className='mx-4 border-t border-border' />

					{results.length > 0 && (
						<div className='max-h-96 overflow-y-auto p-2'>
							{results.map(result => (
								<button
									key={result.id}
									onClick={() => handleResultClick(result)}
									className='flex w-full items-center gap-3 rounded-2xl px-3 py-2 text-left transition-colors hover:bg-accent hover:text-accent-foreground'
								>
									<div
										className={cn(
											'size-10 bg-muted overflow-hidden shrink-0',
											result.type === 'store' ? 'rounded-full' : 'rounded-xl'
										)}
									>
										{result.image && (
											<img
												src={result.image}
												alt={result.title}
												className='size-full object-cover'
												width={32}
												height={32}
											/>
										)}
									</div>
									<div className='flex min-w-0 flex-col items-start'>
										<span className='font-medium text-popover-foreground truncate'>
											{result.title}
										</span>
										{result.description && (
											<span className='text-sm text-muted-foreground line-clamp-1'>
												{result.description}
											</span>
										)}
									</div>
								</button>
							))}
						</div>
					)}

					{results.length === 0 && (
						<p className='p-5 text-center text-sm text-muted-foreground'>
							No results found
						</p>
					)}
				</div>
			)}
		</div>
	);
}

export default SearchInput;
