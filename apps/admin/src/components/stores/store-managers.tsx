import { type ColumnDef } from '@tanstack/react-table';
import { Link } from '@tanstack/react-router';

import { DataTable, type DataTableFeatures } from '../ui/data-table';
import { useStoreManagersQuery } from '@/data/queries';

import { type StoreManagerWithUser } from '@habiti/data';
import { Button } from '../ui/button';

const columns: ColumnDef<DataTableFeatures, StoreManagerWithUser>[] = [
	{
		header: 'Name',
		accessorKey: 'manager.name',
		cell: ({ row }) => (
			<Button variant='link' asChild className='px-0 w-fit'>
				<Link to='/users/$id' params={{ id: row.original.manager.id }}>
					{row.original.manager.name}
				</Link>
			</Button>
		)
	},
	{
		header: 'Email',
		accessorKey: 'manager.email'
	},
	{
		header: 'Manager Since',
		accessorKey: 'createdAt',
		cell: ({ row }) => new Date(row.original.createdAt).toLocaleDateString()
	}
];

const StoreManagers = ({ storeId }: { storeId: string }) => {
	const { data } = useStoreManagersQuery(storeId);

	if (!data) return null;

	return (
		<div>
			<DataTable columns={columns} data={data.managers} />
		</div>
	);
};

export default StoreManagers;
