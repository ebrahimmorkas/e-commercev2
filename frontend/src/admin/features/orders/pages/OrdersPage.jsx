import { useEffect, useMemo, useState } from 'react';
import Card from '../../../../components/common/Card';
import Table from '../../../../components/common/tables';
import Badge from '../../../../components/common/Badge';
import EmptyState from '../../../../components/common/EmptyState';
import Button from '../../../../components/common/Buttons';
import SearchInput from '../../../../components/common/SearchInput';
import Dropdown from '../../../../components/common/DropDown';
import { getOrderStatusOptions } from '../api/orderAdminApi';
import { useOrdersAdmin } from '../hooks/useOrdersAdmin';
import { useRealtime } from '../../../realtime/useRealtime';
import LiveIndicator from '../../../realtime/LiveIndicator';
import { CONNECTION_STATUS } from '../../../../utils/socketClient';
import OrderDetailModal from '../components/OrderDetailModal';
import { filterBySearch } from '../../../../utils/searchFilter';
import { formatOrderMoney, formatOrderDateTime, stepBadgeVariant, orderSourceLabel, orderSourceVariant } from '../utils/formatOrder';
import theme from '../theme/theme';

// Client-side search: the admin endpoint returns every order at once, and live pushes keep that
// list current, so filtering it here also covers orders arriving while a search is active
// (matching rules: utils/searchFilter.js). Limited to what the list rows carry - order number,
// source, status, payment, the address snapshot, and the customer's name/phone for walk-in
// orders. Online orders only carry a user id here, not the customer's name.
// Status filter value meaning "no filter" - a real option, so the admin can always pick it to go back.
const ALL_STATUSES = 'ALL';

const orderSearchFields = (order) => [
  order.orderNumber,
  orderSourceLabel(order),
  order.currentStepName,
  order.currentStepCode,
  order.payment?.status,
  order.payment?.method,
  order.payment?.transactionId,
  order.customerName,
  order.walkInCustomer?.name,
  order.walkInCustomer?.phone,
  order.walkInCustomer?.whatsapp,
  order.walkInCustomer?.email,
  order.shippingAddressSnapshot?.building,
  order.shippingAddressSnapshot?.cityName,
  order.shippingAddressSnapshot?.stateName,
  order.shippingAddressSnapshot?.pincode,
];

/**
 * Admin order management: all orders for this vendor, with a detail view
 * that supports advancing an order's workflow step and assigning a
 * delivery agent. Backed by GET /api/orders/admin (orderAdminApi.js).
 *
 * NOTE: Order only stores a reference to its (now-deactivated) cart, not a
 * line-item snapshot, and there's no route to fetch a deactivated cart by
 * id - so, like the storefront's own order pages, this can't show "what was
 * in this order," only totals/status/addresses.
 */
const OrdersPage = () => {
  const { orders, loading, error, refetch } = useOrdersAdmin();
  const { status, reconnect } = useRealtime();
  const [selectedOrderId, setSelectedOrderId] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  // ALL_STATUSES = no filter. Options: "All statuses", this store's workflow
  // steps, then the built-in statuses - picking "All statuses" goes back to every order.
  const [statusFilter, setStatusFilter] = useState(ALL_STATUSES);
  const [statusOptions, setStatusOptions] = useState([]);

  useEffect(() => {
    let cancelled = false;
    getOrderStatusOptions()
      .then((data) => {
        if (!cancelled) {
          setStatusOptions([
            { value: ALL_STATUSES, label: 'All statuses' },
            ...(data?.statuses || []).map((status) => ({ value: status.code, label: status.name })),
          ]);
        }
      })
      // Best-effort: without the options the page still works, just without the filter.
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const filteredOrders = useMemo(() => {
    const byStatus = statusFilter !== ALL_STATUSES ? orders.filter((order) => order.currentStepCode === statusFilter) : orders;
    return filterBySearch(byStatus, searchTerm, orderSearchFields);
  }, [orders, searchTerm, statusFilter]);
  const isSearching = searchTerm.trim() !== '' || statusFilter !== ALL_STATUSES;
  const statusFilterLabel = statusOptions.find((option) => option.value === statusFilter)?.label;

  // While the live connection is up the list keeps itself current, so a manual Refresh is only offered when
  // it can actually help: the connection is down/reconnecting (the list may be stale), or the last load
  // failed (Refresh doubles as the retry - hiding it then would leave no way to try again).
  const showRefresh = status !== CONNECTION_STATUS.CONNECTED || !!error;

  // Refetch first, THEN reconnect: the fetch is what refreshes an expired
  // access token, and the socket's handshake reads that token. (No-op unless
  // the socket has actually given up - see reconnectSocket.)
  const handleRefresh = async () => {
    await refetch();
    reconnect();
  };

  const columns = useMemo(
    () => [
      {
        key: 'orderNumber',
        label: 'Order #',
        sortable: true,
        render: (row) => <span className={`font-medium ${theme.text.heading}`}>{row.orderNumber}</span>,
      },
      {
        key: 'customerName',
        label: 'Customer',
        sortable: true,
        render: (row) => row.customerName || '—',
      },
      {
        key: 'source',
        label: 'Source',
        // Short labels keep the column narrow - the Customer column already names walk-ins.
        render: (row) => (
          <Badge variant={orderSourceVariant(row)} className="whitespace-nowrap">
            {row.isWalkInCustomer ? 'Walk-in' : row.isPlacedByAdmin ? 'Admin' : 'Online'}
          </Badge>
        ),
      },
      { key: 'orderPlacedAt', label: 'Placed On', sortable: true, render: (row) => formatOrderDateTime(row.orderPlacedAt) },
      {
        key: 'currentStepName',
        label: 'Status',
        render: (row) => <Badge variant={stepBadgeVariant(row.currentStepCode)}>{row.currentStepName}</Badge>,
      },
      {
        key: 'grandTotal',
        label: 'Grand Total',
        align: 'right',
        sortable: true,
        render: (row) => formatOrderMoney(row, row.grandTotal),
      },
      {
        key: 'paymentStatus',
        label: 'Payment',
        align: 'center',
        render: (row) => row.payment?.status || 'PENDING',
      },
      {
        key: 'view',
        label: 'View',
        align: 'center',
        headerClassName: 'px-2! w-px',
        className: 'px-2! w-px',
        render: (row) => (
          <button
            type="button"
            onClick={() => setSelectedOrderId(row._id)}
            className="inline-flex items-center justify-center rounded-lg border border-gray-300 bg-white p-1.5 text-gray-700 hover:bg-gray-50 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 md:px-2.5 md:text-sm md:font-medium"
            aria-label={`View order ${row.orderNumber || ''}`}
            title="View order"
          >
            <svg className="w-4 h-4 md:hidden" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
            </svg>
            <span className="hidden md:inline">View</span>
          </button>
        ),
      },
    ],
    []
  );

  return (
    <div className="max-w-8xl mx-auto p-6">
      <Card
        title={<span className="font-bold">Orders</span>}
        subtitle="View and manage every order placed on your storefront"
        headerActions={
          <div className="flex flex-wrap items-center gap-3">
            <LiveIndicator />
            {showRefresh && (
              <Button variant={theme.button.secondary} onClick={handleRefresh}>
                Refresh
              </Button>
            )}
          </div>
        }
      >
        {error && (
          <p
            className={`mb-4 text-sm ${theme.alert.error.text} ${theme.alert.error.background} border ${theme.alert.error.border} rounded-lg px-4 py-2`}
          >
            {error}
          </p>
        )}

        {!loading && orders.length > 0 && (
          <div className="flex flex-col sm:flex-row sm:items-start gap-3">
            <div className="flex-1 min-w-0">
              <SearchInput
                value={searchTerm}
                onChange={setSearchTerm}
                placeholder="Search order #, status, payment, customer or city…"
                ariaLabel="Search orders"
                matchCount={filteredOrders.length}
                totalCount={orders.length}
                itemLabel="orders"
              />
            </div>
            {statusOptions.length > 0 && (
              <div className="sm:w-60 shrink-0">
                <Dropdown
                  placeholder="All statuses"
                  options={statusOptions}
                  value={statusFilter}
                  onChange={(value) => setStatusFilter(value || ALL_STATUSES)}
                  clearable
                  aria-label="Filter orders by status"
                />
              </div>
            )}
          </div>
        )}

        <Table
          columns={columns}
          data={filteredOrders}
          keyField="_id"
          loading={loading}
          pageSize={15}
          resetPageOn={`${searchTerm}|${statusFilter}`}
          onRowClick={(row) => setSelectedOrderId(row._id)}
          emptyComponent={
            isSearching && orders.length > 0 ? (
              <EmptyState
                size="sm"
                title="No matching orders"
                description={
                  searchTerm.trim()
                    ? `Nothing matches "${searchTerm.trim()}"${statusFilter !== ALL_STATUSES ? ` in "${statusFilterLabel}"` : ''}. Try an order number, status or payment method.`
                    : `No orders are "${statusFilterLabel || statusFilter}" right now.`
                }
                action={
                  <Button
                    variant={theme.button.secondary}
                    onClick={() => {
                      setSearchTerm('');
                      setStatusFilter(ALL_STATUSES);
                    }}
                  >
                    Clear filters
                  </Button>
                }
              />
            ) : (
              <EmptyState title="No orders yet" description="Orders placed on your storefront will show up here." />
            )
          }
        />
      </Card>

      <OrderDetailModal
        orderId={selectedOrderId}
        onClose={() => setSelectedOrderId(null)}
        onChanged={refetch}
      />
    </div>
  );
};

export default OrdersPage;
