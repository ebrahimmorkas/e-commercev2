import { useCallback, useMemo, useState } from 'react';
import Card from '../../../../components/common/Card';
import Table from '../../../../components/common/tables';
import Button from '../../../../components/common/Buttons';
import Badge from '../../../../components/common/Badge';
import Switch from '../../../../components/common/Switch';
import Modal from '../../../../components/common/Modal';
import EmptyState from '../../../../components/common/EmptyState';
import Spinner from '../../../../components/common/Spinner';
import BulkActionBar from '../../../../components/common/BulkActionBar';
import { useDiscounts } from '../hooks/useDiscounts';
import { useDiscountLookups } from '../hooks/useDiscountLookups';
import DiscountForm from '../components/DiscountForm';
import { mapApiDiscountToDraft, formatDiscountDate } from '../utils/discountDraft';
import { GIVE_DISCOUNT_TO_CONFIG, DISCOUNT_FLOW_OPTIONS } from '../constants';
import theme from '../theme/theme';
import { useStoreCurrency } from '../../../currency/useStoreCurrency';

const PlusIcon = () => (
  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
  </svg>
);
const PencilIcon = () => (
  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
  </svg>
);
const TrashIcon = () => (
  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
  </svg>
);
const BackIcon = () => (
  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
  </svg>
);

const flowLabel = (doc) => {
  const flow = doc.isOngoingDiscount ? 'ONGOING' : doc.isMinimumDiscountQuantityDiscount ? 'MIN_QTY' : doc.isCouponCodeDiscount ? 'COUPON' : 'SCHEDULED';
  return DISCOUNT_FLOW_OPTIONS.find((f) => f.value === flow)?.label || flow;
};

const valueLabel = (doc, formatMoney) => (doc.discountType === 'PERCENTAGE' ? `${doc.discountValue}% off` : `${formatMoney(doc.discountValue)} off`);

const DiscountsPage = () => {
  // Amounts are in the store currency (Company Settings).
  const { formatMoney } = useStoreCurrency();
  const {
    discounts, loading, error, mutating, createDiscount, editDiscount, removeDiscount, toggleStatus, fetchDiscountById,
    bulkToggleStatus, bulkRemoveDiscounts,
  } = useDiscounts();
  const lookups = useDiscountLookups();

  const [view, setView] = useState('list');
  const [editingDraft, setEditingDraft] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [loadingEdit, setLoadingEdit] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [selectedIds, setSelectedIds] = useState([]);
  const [bulkDeleteConfirmOpen, setBulkDeleteConfirmOpen] = useState(false);

  const openAdd = () => {
    setEditingDraft(null);
    setEditingId(null);
    setSelectedIds([]);
    setView('add');
  };

  const openEdit = async (discount) => {
    setLoadingEdit(true);
    const full = await fetchDiscountById(discount._id);
    setLoadingEdit(false);
    if (!full) return;
    setEditingDraft(mapApiDiscountToDraft(full));
    setEditingId(full._id);
    setSelectedIds([]);
    setView('edit');
  };

  const closeForm = () => {
    setView('list');
    setEditingDraft(null);
    setEditingId(null);
  };

  const handleSubmit = async (fields, excelFile) => {
    const result = view === 'edit' ? await editDiscount(editingId, fields, excelFile) : await createDiscount(fields, excelFile);
    if (result.success) closeForm();
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const success = await removeDiscount(deleteTarget._id);
    if (success) setDeleteTarget(null);
  };

  // --- Bulk multi-select actions (checkbox column) --------------------------
  // Admin list endpoints never return status 'D' rows, so every selected
  // discount is already 'A' or 'I' - eligibility only separates those two
  // for the status-toggle buttons; Delete applies to the full selection.
  const selectedDiscounts = useMemo(
    () => discounts.filter((d) => selectedIds.includes(d._id)),
    [discounts, selectedIds]
  );
  const activateEligibleIds = useMemo(
    () => selectedDiscounts.filter((d) => d.status === 'I').map((d) => d._id),
    [selectedDiscounts]
  );
  const deactivateEligibleIds = useMemo(
    () => selectedDiscounts.filter((d) => d.status === 'A').map((d) => d._id),
    [selectedDiscounts]
  );

  // Tracks which specific bulk action is in flight so only that button shows
  // a spinner - `mutating` alone is shared across every mutation in the hook
  // and would otherwise light up every bulk button at once for any one of them.
  const [bulkAction, setBulkAction] = useState(null);


  // Activating (switch or bulk "Mark Active") asks whether to email the
  // customers again - the list has no form with the checkbox. Holds
  // { label, run(notifyCustomers) } while the question is open.
  const [activateConfirm, setActivateConfirm] = useState(null);
  const [activating, setActivating] = useState(false);

  const handleToggleStatus = useCallback((item) => {
    if (item.status === 'A') return toggleStatus(item);
    setActivateConfirm({ label: `"${item.name}"`, run: (notifyCustomers) => toggleStatus(item, notifyCustomers) });
    return undefined;
  }, [toggleStatus]);

  const handleConfirmActivate = async (notifyCustomers) => {
    setActivating(true);
    await activateConfirm.run(notifyCustomers);
    setActivating(false);
    setActivateConfirm(null);
  };

  const handleBulkActivate = () => {
    const ids = activateEligibleIds;
    setActivateConfirm({
      label: `${ids.length} discount${ids.length === 1 ? '' : 's'}`,
      run: async (notifyCustomers) => {
        setBulkAction('activate');
        await bulkToggleStatus(ids, 'A', notifyCustomers);
        setBulkAction(null);
        setSelectedIds([]);
      },
    });
  };

  const handleBulkDeactivate = async () => {
    setBulkAction('deactivate');
    await bulkToggleStatus(deactivateEligibleIds, 'I');
    setBulkAction(null);
    setSelectedIds([]);
  };

  const handleConfirmBulkDelete = async () => {
    setBulkAction('delete');
    await bulkRemoveDiscounts(selectedIds);
    setBulkAction(null);
    setBulkDeleteConfirmOpen(false);
    setSelectedIds([]);
  };

  const bulkActions = [
    {
      key: 'activate',
      label: `Mark Active (${activateEligibleIds.length})`,
      variant: theme.button.primary,
      onClick: handleBulkActivate,
      loading: bulkAction === 'activate',
      disabled: mutating,
      hidden: activateEligibleIds.length === 0,
    },
    {
      key: 'deactivate',
      label: `Mark Inactive (${deactivateEligibleIds.length})`,
      variant: theme.button.secondary,
      onClick: handleBulkDeactivate,
      loading: bulkAction === 'deactivate',
      disabled: mutating,
      hidden: deactivateEligibleIds.length === 0,
    },
    {
      key: 'delete',
      label: `Delete (${selectedIds.length})`,
      variant: theme.button.danger,
      onClick: () => setBulkDeleteConfirmOpen(true),
      disabled: mutating,
      hidden: selectedIds.length === 0,
    },
  ];

  const columns = useMemo(
    () => [
      {
        key: 'name',
        label: 'Discount',
        render: (row) => (
          <div className="min-w-0">
            <p className={`font-medium truncate ${theme.text.heading}`}>{row.name}</p>
            <p className={`text-xs truncate ${theme.text.muted}`}>{GIVE_DISCOUNT_TO_CONFIG[row.giveDiscountTo]?.label || row.giveDiscountTo}</p>
          </div>
        ),
      },
      {
        key: 'discountValue',
        label: 'Value',
        render: (row) => <span className="tabular-nums">{valueLabel(row, formatMoney)}</span>,
      },
      {
        key: 'flow',
        label: 'Flow',
        render: (row) => <Badge variant={theme.badge.default} size="sm">{flowLabel(row)}</Badge>,
      },
      {
        key: 'window',
        label: 'Window',
        render: (row) =>
          row.isOngoingDiscount
            ? 'Ongoing'
            : row.startDate || row.endDate
              ? `${formatDiscountDate(row.startDate, row.timezone)} – ${formatDiscountDate(row.endDate, row.timezone)}`
              : '—',
      },
      {
        key: 'precedence',
        label: 'Precedence',
        align: 'center',
        render: (row) => <span className="tabular-nums">{row.precedence ?? 0}</span>,
      },
      {
        key: 'status',
        label: 'Status',
        align: 'center',
        render: (row) => (
          <div className="flex items-center justify-center">
            <Switch
              checked={row.status === 'A'}
              onChange={() => handleToggleStatus(row)}
              disabled={mutating}
              color={theme.switch.color}
              aria-label={`Toggle status for ${row.name}`}
            />
          </div>
        ),
      },
    ],
    [mutating, handleToggleStatus, formatMoney]
  );

  const actions = [
    { label: 'Edit', icon: <PencilIcon />, variant: theme.button.secondary, onClick: openEdit },
    { label: 'Delete', icon: <TrashIcon />, variant: theme.button.danger, onClick: setDeleteTarget },
  ];

  if (view === 'add' || view === 'edit') {
    if (lookups.loading || loadingEdit) {
      return (
        <div className="max-w-5xl mx-auto p-4 sm:p-6 flex justify-center py-20">
          <Spinner size="lg" />
        </div>
      );
    }
    return (
      <div className="max-w-5xl mx-auto p-4 sm:p-6">
        <div className="flex items-center gap-2 mb-5">
          <Button type="button" isIconOnly size="sm" variant={theme.button.ghost} ariaLabel="Back to discounts" onClick={closeForm}>
            <BackIcon />
          </Button>
          <div>
            <p className={`text-xs ${theme.text.muted}`}>Discounts</p>
            <h1 className={`text-xl font-bold leading-tight ${theme.text.heading}`}>{view === 'edit' ? 'Edit Discount' : 'Add Discount'}</h1>
          </div>
        </div>
        {lookups.error && (
          <p className={`mb-4 text-sm ${theme.alert.error.text} ${theme.alert.error.background} border ${theme.alert.error.border} rounded-lg px-4 py-2`}>{lookups.error}</p>
        )}
        <DiscountForm mode={view} initialDraft={editingDraft} lookups={lookups} onSubmit={handleSubmit} onCancel={closeForm} submitting={mutating} />
      </div>
    );
  }

  return (
    <div className="max-w-8xl mx-auto p-4 sm:p-6">
      <Card
        title={<span className="font-bold">Discounts</span>}
        subtitle="Create and manage storewide, product, category and coupon-code discounts"
        headerActions={
          <Button variant={theme.button.primary} leftIcon={<PlusIcon />} onClick={openAdd}>
            Add Discount
          </Button>
        }
      >
        {error && (
          <p className={`mb-4 text-sm ${theme.alert.error.text} ${theme.alert.error.background} border ${theme.alert.error.border} rounded-lg px-4 py-2`}>{error}</p>
        )}

        {loading ? (
          <div className="flex justify-center py-16">
            <Spinner size="lg" />
          </div>
        ) : discounts.length === 0 ? (
          <EmptyState
            title="No discounts yet"
            description="Create your first discount to start offering savings to customers."
            action={
              <Button variant={theme.button.primary} leftIcon={<PlusIcon />} onClick={openAdd}>
                Add Discount
              </Button>
            }
          />
        ) : (
          <>
            <div className="hidden md:block">
              <BulkActionBar selectedCount={selectedIds.length} onClear={() => setSelectedIds([])} actions={bulkActions} />
              <Table
                columns={columns}
                data={discounts}
                keyField="_id"
                actions={selectedIds.length > 0 ? [] : actions}
                selectable
                selectedKeys={selectedIds}
                onSelectionChange={setSelectedIds}
                pageSize={20}
              />
            </div>

            <div className="md:hidden space-y-3">
              {discounts.map((discount) => (
                <div key={discount._id} className="rounded-xl border border-gray-200 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className={`font-medium truncate ${theme.text.heading}`}>{discount.name}</p>
                      <p className={`text-xs truncate ${theme.text.muted}`}>{GIVE_DISCOUNT_TO_CONFIG[discount.giveDiscountTo]?.label || discount.giveDiscountTo}</p>
                    </div>
                    <Switch
                      checked={discount.status === 'A'}
                      onChange={() => handleToggleStatus(discount)}
                      disabled={mutating}
                      color={theme.switch.color}
                      aria-label={`Toggle status for ${discount.name}`}
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 mt-2">
                    <Badge variant={theme.badge.default} size="sm">{valueLabel(discount, formatMoney)}</Badge>
                    <Badge variant="gray" size="sm">{flowLabel(discount)}</Badge>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 mt-3 pt-3 border-t border-gray-100 *:flex-1">
                    <Button variant={theme.button.secondary} size="sm" leftIcon={<PencilIcon />} onClick={() => openEdit(discount)} fullWidth>
                      Edit
                    </Button>
                    <Button variant={theme.button.danger} size="sm" leftIcon={<TrashIcon />} onClick={() => setDeleteTarget(discount)} fullWidth>
                      Delete
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </Card>

      <Modal
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        title="Delete Discount"
        size="sm"
        footer={
          <>
            <Button variant={theme.button.ghost} onClick={() => setDeleteTarget(null)} disabled={mutating}>
              Cancel
            </Button>
            <Button variant={theme.button.danger} onClick={handleConfirmDelete} loading={mutating}>
              Delete
            </Button>
          </>
        }
      >
        <p className={`text-sm ${theme.text.body}`}>
          Are you sure you want to delete <span className={`font-medium ${theme.text.heading}`}>{deleteTarget?.name}</span>? This action cannot be undone.
        </p>
      </Modal>

      <Modal
        isOpen={bulkDeleteConfirmOpen}
        onClose={() => setBulkDeleteConfirmOpen(false)}
        title="Delete Discounts"
        size="sm"
        footer={
          <>
            <Button variant={theme.button.ghost} onClick={() => setBulkDeleteConfirmOpen(false)} disabled={mutating}>
              Cancel
            </Button>
            <Button variant={theme.button.danger} onClick={handleConfirmBulkDelete} loading={mutating}>
              Delete
            </Button>
          </>
        }
      >
        <p className={`text-sm ${theme.text.body}`}>
          Are you sure you want to delete <span className={`font-medium ${theme.text.heading}`}>{selectedIds.length}</span> discount{selectedIds.length === 1 ? '' : 's'}? This action cannot be undone.
        </p>
      </Modal>
      <Modal
        isOpen={!!activateConfirm}
        onClose={() => !activating && setActivateConfirm(null)}
        title="Email customers?"
        size="sm"
        footer={
          <>
            <Button variant={theme.button.ghost} onClick={() => setActivateConfirm(null)} disabled={activating}>
              Cancel
            </Button>
            <Button variant={theme.button.secondary} onClick={() => handleConfirmActivate(false)} disabled={activating}>
              Activate only
            </Button>
            <Button variant={theme.button.primary} onClick={() => handleConfirmActivate(true)} loading={activating}>
              Activate and notify
            </Button>
          </>
        }
      >
        <p className={`text-sm ${theme.text.body}`}>
          You are activating {activateConfirm?.label}. Do you also want to email the customers it is for? (Who gets
          the email is set in Company Settings &gt; Discount and Free Cash.)
        </p>
      </Modal>
    </div>
  );
};

export default DiscountsPage;
