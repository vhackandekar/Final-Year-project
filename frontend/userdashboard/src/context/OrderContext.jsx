import React, { createContext, useContext, useState, useEffect } from 'react';
import { useAuth } from './AuthContext';
import { useSocket } from './SocketContext';
import { orderAPI, cartAPI, notificationAPI } from '../services/api';

const OrderContext = createContext();

export const useOrders = () => useContext(OrderContext);

export const OrderProvider = ({ children }) => {
  const [orders, setOrders] = useState([]);
  const [cart, setCart] = useState([]);
  const [loading, setLoading] = useState(false);
  const { user } = useAuth();
  const [notifications, setNotifications] = useState([]);

  // 1. Fetch orders history from backend
  const fetchOrders = async () => {
    if (!user?.id) return;
    setLoading(true);
    try {
      const { data } = await orderAPI.getHistory(user.id);
      const formattedOrders = (data || []).map(order => ({
        id: order._id ? order._id.substring(order._id.length - 6) : 'ORD',
        fullId: order._id,
        pharmacyId: order.pharmacyId?._id || order.pharmacyId || null,
        pharmacyName: order.pharmacyId?.name || order.pharmacySelectionLog?.selectedPharmacyName || '',
        name: (order.items && order.items.length > 0)
          ? order.items.map(i => i.medicineId?.name || i.medicineName || "Medicine").join(", ")
          : "Pharmacy Order",
        dosage: order.items?.[0]?.dosagePerDay || order.items?.[0]?.dosage || "As directed",
        qty: order.items?.reduce((sum, i) => sum + (i.quantity || 1), 0) || 1,
        price: order.totalAmount || 0,
        status: order.status || 'CONFIRMED',
        paymentStatus: order.paymentStatus || 'Paid',
        paymentMethod: order.paymentMethod || 'Online Payment',
        date: new Date(order.orderDate || order.createdAt || Date.now()).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }),
        rawDate: order.orderDate || order.createdAt || Date.now(),
        estimate: order.estimatedEndDate ? new Date(order.estimatedEndDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '30-45 mins',
        items: order.items || [],
        image: '💊'
      }));
      setOrders(formattedOrders);
    } catch (error) {
      console.error("Failed to fetch orders:", error);
    } finally {
      setLoading(false);
    }
  };

  const cancelOrder = async (orderId) => {
    try {
      await orderAPI.cancelOrder(orderId);
      await fetchOrders();
      alert("Order cancelled successfully");
    } catch (error) {
      const msg = error.response?.data?.error || "Failed to cancel order";
      console.error("Failed to cancel order:", error);
      alert(msg);
    }
  };

  // 2. Sync Cart with Backend
  const fetchCart = async () => {
    if (!user?.id) return;
    try {
      const { data } = await cartAPI.get();
      if (data && data.items) {
        const mappedCart = data.items
          .filter(item => Boolean(item.medicineId))
          .map(item => ({
            id: item.medicineId._id,
            dbId: item._id,
            pharmacyId: item.medicineId.pharmacyId || null,
            name: item.medicineId.name,
            price: item.medicineId.price,
            qty: item.quantity,
            dosage: item.medicineId.description || item.medicineId.dosage || 'Pharmacist pick',
            image: '💊'
          }));
        setCart(mappedCart);
      }
    } catch (error) {
      console.error("Failed to fetch cart:", error);
    }
  };

  // 3. Fetch Notifications
  const fetchNotifications = async () => {
    if (!user?.id) return;
    try {
      const { data } = await notificationAPI.getUserNotifications(user.id);
      setNotifications(data);
    } catch (error) {
      console.warn("Failed to fetch notifications:", error);
    }
  };

  const markNotificationAsRead = async (id) => {
    try {
      await notificationAPI.markAsRead(id);
      setNotifications(prev => prev.map(n => n._id === id ? { ...n, isRead: true } : n));
    } catch (error) {
      console.error("Failed to mark notification as read:", error);
    }
  };

  const markAllNotificationsAsRead = async () => {
    try {
      await notificationAPI.markAllAsRead(user.id, user.role);
      setNotifications(prev => prev.map(n => ({ ...n, isRead: true })));
    } catch (error) {
      console.error("Failed to mark all notifications as read:", error);
    }
  };

  useEffect(() => {
    let interval;
    if (user?.id) {
      fetchOrders();
      fetchCart();
      fetchNotifications();

      // Poll as a fallback every 60 seconds (instead of 10s now that we have sockets)
      interval = setInterval(() => {
        fetchNotifications();
        fetchOrders(); // Sync history
      }, 60000);
    } else {
      setOrders([]);
      setCart([]);
      setNotifications([]);
    }
    return () => clearInterval(interval);
  }, [user]);

  // 🚀 Real-time Synchronization via Socket.IO
  const socket = useSocket?.();
  useEffect(() => {
    if (socket && user?.id) {
      // Listen for any system notification
      const handleBroadcast = (notif) => {
        console.log("🔔 Real-time Notification Received:", notif);
        setNotifications(prev => [notif, ...prev]);
        // Also refresh stats if needed
      };

      // Listen for order status changes (to update history view)
      const handleOrderConfirmed = () => {
        console.log("📦 Order Confirmed - Refreshing History");
        fetchOrders();
      };

      socket.on('notification', handleBroadcast);
      socket.on('order_confirmed', handleOrderConfirmed);
      socket.on('order_status_updated', handleOrderConfirmed);

      return () => {
        socket.off('notification', handleBroadcast);
        socket.off('order_confirmed', handleOrderConfirmed);
        socket.off('order_status_updated', handleOrderConfirmed);
      };
    }
  }, [socket, user]);

  const [stats, setStats] = useState({
    activeOrders: 0,
    pendingReview: 0,
    newMessages: 0,
    rewardPoints: 0
  });

  useEffect(() => {
    const active = orders.filter(o => ['PENDING', 'CONFIRMED', 'PROCESSING', 'SHIPPED'].includes(o.status.toUpperCase())).length;
    setStats(prev => ({
      ...prev,
      activeOrders: active,
      newMessages: notifications.filter(n => !n.isRead).length
    }));
  }, [orders, notifications]);

  const placeOrder = async (orderData) => {
    try {
      const response = await orderAPI.place({
        userId: user.id,
        pharmacyId: orderData.pharmacyId || undefined,
        isRefillOrder: Boolean(orderData.isRefillOrder),
        items: Array.isArray(orderData.items) ? orderData.items.map(i => ({
          medicineId: i.medicineId?._id || i.medicineId || i.id,
          quantity: i.quantity || 1,
          dosagePerDay: i.dosagePerDay || i.dosage || 'Standard'
        })) : [{
          medicineId: orderData.medicineId?._id || orderData.medicineId || orderData.id,
          quantity: orderData.qty || 1,
          dosagePerDay: orderData.dosage || 'Standard'
        }],
        totalAmount: orderData.totalAmount || (orderData.price * (orderData.qty || 1))
      });
      fetchOrders();
      return response.data;
    } catch (error) {
      console.error("Failed to place order:", error);
      throw error;
    }
  };

  const reorder = async (orderId) => {
    const orderToReorder = orders.find(o => o.id === orderId || o.fullId === orderId);
    if (!orderToReorder) return;
    try {
      await placeOrder({
        ...orderToReorder,
        pharmacyId: orderToReorder.pharmacyId || undefined,
        isRefillOrder: true,
        totalAmount: orderToReorder.price
      });
      alert("Refill order placed cleanly through safety & stock gates!");
    } catch (error) {
      alert(error.response?.data?.error || "Could not place refill order.");
    }
  };

  const addToCart = async (medicine) => {
    try {
      await cartAPI.add({
        userId: user.id,
        medicineId: medicine.id,
        quantity: medicine.qty || 1
      });
      fetchCart();
    } catch (error) {
      const msg = error.response?.data?.error || "Failed to add to cart";
      alert(msg);
      console.error("Add to cart error:", error);
    }
  };

  const removeFromCart = async (itemId) => {
    try {
      await cartAPI.remove(itemId);
      fetchCart();
    } catch (error) {
      console.error("Failed to remove from cart:", error);
    }
  };

  const updateCartQty = async (itemId, qty) => {
    if (qty < 1) {
      removeFromCart(itemId);
      return;
    }
    try {
      const { data: cartData } = await cartAPI.get();
      await cartAPI.update({
        cartId: cartData._id,
        medicineId: itemId,
        quantity: qty
      });
      fetchCart();
    } catch (error) {
      const msg = error.response?.data?.error || "Failed to update quantity";
      alert(msg);
      console.error("Update qty error:", error);
    }
  };

  const placeCartOrder = async (options = {}) => {
    try {
      setLoading(true);
      const { data: cartData } = await cartAPI.get();

      const { paymentMethod = 'COD', selectedIds = [] } = options;

      // If selectedIds is empty, we assume the whole cart (backwards compatibility)
      const itemsToOrder = selectedIds.length > 0
        ? cart.filter(item => selectedIds.includes(item.id))
        : cart;

      const orderData = {
        userId: user.id,
        cartId: cartData._id,
        paymentMethod: paymentMethod,
        items: itemsToOrder.map(item => ({
          medicineId: item.id,
          quantity: item.qty,
          dosagePerDay: item.dosage
        })),
        totalAmount: itemsToOrder.reduce((sum, item) => sum + item.price * item.qty, 0)
      };

      await orderAPI.place(orderData);

      // Refresh data
      await Promise.all([fetchCart(), fetchOrders(), fetchNotifications()]);
      alert("Order placed successfully!");
      return true;

    } catch (error) {
      const msg = error.response?.data?.error || "Failed to initiate order";
      alert(msg);
      console.error("Place order init error:", error);
      throw error;
    } finally {
      setLoading(false);
    }
  };



  const clearCart = async () => {
    try {
      const { data: cartData } = await cartAPI.get();
      if (cartData._id) {
        await cartAPI.clear(cartData._id);
        fetchCart();
      }
    } catch (error) {
      console.error("Failed to clear cart:", error);
    }
  };

  return (
    <OrderContext.Provider value={{
      orders, cart, stats, notifications, loading,
      placeOrder, reorder, cancelOrder,
      addToCart, removeFromCart, updateCartQty, placeCartOrder, clearCart,
      fetchOrders, fetchCart, fetchNotifications, markNotificationAsRead, markAllNotificationsAsRead
    }}>
      {children}
    </OrderContext.Provider>
  );
};
