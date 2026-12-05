import { type ColumnDef } from '@tanstack/react-table';
import { useUserSessionsQuery } from '@/data/queries';
import { type Session, type User } from '@habiti/data';
import { DataTable, type DataTableFeatures } from '../ui/data-table';
import StatusPill from '../status-pill';

interface UserSessionsProps {
	user: User;
}

const columns: ColumnDef<DataTableFeatures, Session>[] = [
	{
		header: 'IP Address',
		accessorKey: 'ipAddress',
		cell: ({ row }) => (
			<span className='font-mono text-sm'>
				{row.original.ipAddress ?? 'Unknown'}
			</span>
		)
	},
	{
		header: 'User Agent',
		accessorKey: 'userAgent',
		cell: ({ row }) => (
			<span className='max-w-xs truncate text-sm'>
				{row.original.userAgent ?? 'Unknown'}
			</span>
		)
	},
	{
		header: 'Status',
		accessorKey: 'revoked',
		cell: ({ row }) => (
			<StatusPill
				tone={row.original.revoked ? 'gray' : 'green'}
				label={row.original.revoked ? 'Revoked' : 'Active'}
			/>
		)
	},
	{
		header: 'Last Active',
		accessorKey: 'lastActiveAt',
		cell: ({ row }) => new Date(row.original.lastActiveAt).toLocaleDateString()
	},
	{
		header: 'Created At',
		accessorKey: 'createdAt',
		cell: ({ row }) => new Date(row.original.createdAt).toLocaleDateString()
	}
];

const UserSessions = ({ user }: UserSessionsProps) => {
	const { data, isLoading } = useUserSessionsQuery(user.id);

	if (isLoading) return <div>Loading...</div>;

	if (!data) return <div>No sessions found</div>;

	return (
		<div>
			<DataTable data={data.sessions} columns={columns} />
		</div>
	);
};

export default UserSessions;
