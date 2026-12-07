import { useCallback, useEffect, useState } from 'react';
import { getOrderByIdAdmin, getOrderStepOptions, advanceOrderStep, assignDeliveryAgent, unassignDeliveryAgent, changeDeliveryDate, setOrderCourier, setOrderTrackingNumber, setOrderShippingPrice, updateOrderShippingPrice, getOrderUserAddresses, updateOrderShippingAddress, addProductsToOrder, updateOrderItems } from '../api/orderAdminApi';
import { useToast } from '../../../../components/common/Toast';
import { useRealtime } from '../../../realtime/useRealtime';
import { REALTIME_RECONNECTED } from '../../../../utils/socketClient';

// Must match backend's constants/orderRealtimeConstants.js.
const ORDERS_MODULE = 'ORDERS';

/**
 * Owns a single order's detail state plus the two admin mutations
 * (advance step, assign delivery agent), each surfacing errors via toast
 * and returning a boolean so callers can just check the result. Also keeps
 * the open order live: a push for this same order (customer cancelled,
 * payment landed, another admin advanced it) re-fetches it in place.
 */
export const useOrderAdmin = (orderId) => {
  const [order, setOrder] = useState(null);
  const [stepOptions, setStepOptions] = useState([]);
  // Server-computed: both the platform and vendor "edit shipping price" gates are on.
  const [canEditShippingPrice, setCanEditShippingPrice] = useState(false);
  const [canEditShippingAddress, setCanEditShippingAddress] = useState(false);
  const [canEditOrder, setCanEditOrder] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [mutating, setMutating] = useState(false);
  const toast = useToast();

  const fetchOrder = useCallback(async () => {
    if (!orderId) return;
    setLoading(true);
    setError('');
    try {
      const [orderData, stepsData] = await Promise.all([getOrderByIdAdmin(orderId), getOrderStepOptions(orderId)]);
      setOrder(orderData?.order || null);
      setCanEditShippingPrice(orderData?.canEditShippingPrice === true);
      setCanEditShippingAddress(orderData?.canEditShippingAddress === true);
      setCanEditOrder(orderData?.canEditOrder === true);
      setStepOptions(stepsData?.steps || []);
    } catch (err) {
      setError(err.message || 'Failed to load order');
    } finally {
      setLoading(false);
    }
  }, [orderId]);

  useEffect(() => {
    fetchOrder();
  }, [fetchOrder]);

  // Re-fetches order+steps WITHOUT toggling `loading` (mutating already
  // covers the in-flight UI state for these two actions) - used after a
  // mutation instead of trusting the PATCH response's bare order doc, since
  // only GET .../admin/:id runs the item enrichment (live image,
  // return/exchange status per item, see orderService.js).
  const refreshOrderSilently = useCallback(async () => {
    const [orderData, stepsData] = await Promise.all([getOrderByIdAdmin(orderId), getOrderStepOptions(orderId)]);
    setOrder(orderData?.order || null);
    setCanEditShippingPrice(orderData?.canEditShippingPrice === true);
    setCanEditShippingAddress(orderData?.canEditShippingAddress === true);
    setCanEditOrder(orderData?.canEditOrder === true);
    setStepOptions(stepsData?.steps || []);
  }, [orderId]);

  const { subscribe } = useRealtime();

  useEffect(() => {
    if (!orderId) return undefined;

    return subscribe(ORDERS_MODULE, ({ type, data }) => {
      if (type !== REALTIME_RECONNECTED && data?.orderId !== orderId) return;
      // Best-effort: a failed background refresh just leaves the current
      // view as-is rather than surfacing an error for something the admin
      // didn't ask for.
      refreshOrderSilently().catch(() => {});
    });
  }, [subscribe, orderId, refreshOrderSilently]);

  const advanceStep = async (targetStepCode, remarks) => {
    setMutating(true);
    try {
      await advanceOrderStep(orderId, targetStepCode, remarks);
      await refreshOrderSilently();
      toast.success('Order status updated');
      return true;
    } catch (err) {
      toast.error(err.message || 'Could not update order status');
      return false;
    } finally {
      setMutating(false);
    }
  };

  const addShippingPrice = async (shippingAmount) => {
    setMutating(true);
    try {
      await setOrderShippingPrice(orderId, shippingAmount);
      await refreshOrderSilently();
      toast.success('Shipping price added');
      return true;
    } catch (err) {
      toast.error(err.message || 'Could not add shipping price');
      return false;
    } finally {
      setMutating(false);
    }
  };

  const editShippingPrice = async (shippingAmount) => {
    setMutating(true);
    try {
      await updateOrderShippingPrice(orderId, shippingAmount);
      await refreshOrderSilently();
      toast.success('Shipping price updated');
      return true;
    } catch (err) {
      toast.error(err.message || 'Could not update shipping price');
      return false;
    } finally {
      setMutating(false);
    }
  };

  // Stable identity (only depends on orderId) so EditShippingAddressForm's load effect runs once.
  const loadUserAddresses = useCallback(async () => {
    const data = await getOrderUserAddresses(orderId);
    return data?.addresses || [];
  }, [orderId]);

  const editShippingAddress = async (payload) => {
    setMutating(true);
    try {
      await updateOrderShippingAddress(orderId, payload);
      await refreshOrderSilently();
      toast.success('Shipping address updated');
      return true;
    } catch (err) {
      toast.error(err.message || 'Could not update shipping address');
      return false;
    } finally {
      setMutating(false);
    }
  };

  const addProducts = async (items, applyBulkPricing = false, manualTaxAmount = null) => {
    setMutating(true);
    try {
      await addProductsToOrder(orderId, items, applyBulkPricing, manualTaxAmount);
      await refreshOrderSilently();
      toast.success('Products added to the order');
      return true;
    } catch (err) {
      toast.error(err.message || 'Could not add products to the order');
      return false;
    } finally {
      setMutating(false);
    }
  };

  // Changes the quantity of / removes products already on the order (quantity 0 = remove).
  const updateItems = async (items, applyBulkPricing = false) => {
    setMutating(true);
    try {
      const result = await updateOrderItems(orderId, items, applyBulkPricing);
      await refreshOrderSilently();
      toast.success('Order updated');
      // A discount / Free Cash the smaller order no longer qualifies for was given back to the customer.
      const removed = (result?.promotionChanges || []).filter((change) => change.isRemoved).map((change) => change.name);
      if (removed.length > 0) {
        toast.info(`No longer applies to this order and was given back to the customer: ${removed.join(', ')}`);
      }
      return true;
    } catch (err) {
      toast.error(err.message || 'Could not update the order');
      return false;
    } finally {
      setMutating(false);
    }
  };

  const assignAgent = async (deliveryAgentUserId, deliveryDate) => {
    setMutating(true);
    try {
      await assignDeliveryAgent(orderId, deliveryAgentUserId, deliveryDate);
      await refreshOrderSilently();
      toast.success('Delivery agent saved');
      return true;
    } catch (err) {
      toast.error(err.message || 'Could not assign delivery agent');
      return false;
    } finally {
      setMutating(false);
    }
  };

  const unassignAgent = async () => {
    setMutating(true);
    try {
      await unassignDeliveryAgent(orderId);
      await refreshOrderSilently();
      toast.success('Delivery agent removed from the order');
      return true;
    } catch (err) {
      toast.error(err.message || 'Could not remove the delivery agent');
      return false;
    } finally {
      setMutating(false);
    }
  };

  // '' = remove the tracking number.
  const saveTrackingNumber = async (trackingNumber) => {
    setMutating(true);
    try {
      await setOrderTrackingNumber(orderId, trackingNumber);
      await refreshOrderSilently();
      toast.success(trackingNumber ? 'Tracking number saved' : 'Tracking number removed');
      return true;
    } catch (err) {
      toast.error(err.message || 'Could not save the tracking number');
      return false;
    } finally {
      setMutating(false);
    }
  };

  // courierId null = remove the order's courier.
  const saveCourier = async (courierId) => {
    setMutating(true);
    try {
      await setOrderCourier(orderId, courierId);
      await refreshOrderSilently();
      toast.success(courierId ? 'Courier saved' : 'Courier removed from the order');
      return true;
    } catch (err) {
      toast.error(err.message || 'Could not save the courier');
      return false;
    } finally {
      setMutating(false);
    }
  };

  const changeDate = async (deliveryDate) => {
    setMutating(true);
    try {
      await changeDeliveryDate(orderId, deliveryDate);
      await refreshOrderSilently();
      toast.success('Delivery date changed');
      return true;
    } catch (err) {
      toast.error(err.message || 'Could not change the delivery date');
      return false;
    } finally {
      setMutating(false);
    }
  };

  return { order, stepOptions, loading, error, mutating, refetch: fetchOrder, advanceStep, assignAgent, unassignAgent, changeDate, saveCourier, saveTrackingNumber, addShippingPrice, editShippingPrice, canEditShippingPrice, canEditShippingAddress, loadUserAddresses, editShippingAddress, canEditOrder, addProducts, updateItems };
};

export default useOrderAdmin;
