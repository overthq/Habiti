import { type ColumnDef } from '@tanstack/react-table';
import { DataTable, type DataTableFeatures } from '../ui/data-table';
import { useStoreOrdersQuery } from '@/data/queries';
import { type StoreOrder } from '@habiti/data';
import { formatNaira } from '@/utils/format';
import OrderStatusPill from '../order-status-pill';
import { Button } from '../ui/button';
import { Link } from '@tanstack/react-router';

const columns: ColumnDef<DataTableFeatures, StoreOrder>[] = [
	{
		id: 'name',
		header: 'Customer',
		cell: ({ row }) => (
			<Button variant='link' asChild className='px-0 w-fit'>
				<Link to='/users/$id' params={{ id: row.original.user.id }}>
					{row.original.user.name}
				</Link>
			</Button>
		)
	},
	{
		header: 'Total',
		accessorKey: 'total',
		cell: ({ row }) => `${formatNaira(row.original.total)}`
	},
	{
		header: 'Status',
		accessorKey: 'status',
		cell: ({ row }) => <OrderStatusPill status={row.original.status} />
	},
	{
		header: 'Created At',
		accessorKey: 'createdAt',
		cell: ({ row }) => new Date(row.original.createdAt).toLocaleDateString()
	}
];

const StoreOrders = ({ storeId }: { storeId: string }) => {
	const { data } = useStoreOrdersQuery(storeId);

	if (!data) return null;

	return (
		<div>
			<DataTable columns={columns} data={data.orders} />
		</div>
	);
};

export default StoreOrders;
