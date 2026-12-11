import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import {
  Package, Truck, Calendar, Info, XCircle, ChevronRight,
  Search, Clock, CheckCircle2, ShieldCheck, AlertCircle,
  RefreshCw, Sparkles, Plus, CreditCard, ArrowRight,
  Building, ShoppingBag, Pill
} from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { useOrders } from '../context/OrderContext';
import { Badge, Button } from '../Component/UI';

export default function MyOrders() {
  const navigate = useNavigate();
  const { theme } = useTheme();
  const { orders, fetchOrders, cancelOrder, loading } = useOrders();

  const [filter, setFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  // Sync orders on mount
  useEffect(() => {
    if (fetchOrders) {
      fetchOrders();
    }
  }, []);

  const handleManualRefresh = async () => {
    setRefreshing(true);
    if (fetchOrders) {
      await fetchOrders();
    }
    setTimeout(() => setRefreshing(false), 600);
  };

  // Status helpers
  const getStatusConfig = (status = '') => {
    const s = String(status).toUpperCase();
    switch (s) {
      case 'CONFIRMED':
        return {
          label: 'Order Confirmed',
          color: '#10b981',
          bg: 'rgba(16, 185, 129, 0.12)',
          border: 'rgba(16, 185, 129, 0.25)',
          step: 2,
          icon: CheckCircle2
        };
      case 'IN_WAREHOUSE':
      case 'PROCESSING':
        return {
          label: 'In Warehouse / Packaging',
          color: '#38bdf8',
          bg: 'rgba(56, 189, 248, 0.12)',
          border: 'rgba(56, 189, 248, 0.25)',
          step: 3,
          icon: Building
        };
      case 'SHIPPED':
      case 'OUT_FOR_DELIVERY':
        return {
          label: 'Out for Delivery',
          color: '#a855f7',
          bg: 'rgba(168, 85, 247, 0.12)',
          border: 'rgba(168, 85, 247, 0.25)',
          step: 4,
          icon: Truck
        };
      case 'DELIVERED':
      case 'FULFILLED':
      case 'COMPLETED':
        return {
          label: 'Delivered',
          color: '#10b981',
          bg: 'rgba(16, 185, 129, 0.15)',
          border: 'rgba(16, 185, 129, 0.3)',
          step: 5,
          icon: ShieldCheck
        };
      case 'CANCELLED':
      case 'REJECTED':
        return {
          label: 'Cancelled',
          color: '#ef4444',
          bg: 'rgba(239, 68, 68, 0.12)',
          border: 'rgba(239, 68, 68, 0.25)',
          step: 0,
          icon: XCircle
        };
      default:
        return {
          label: 'Processing Order',
          color: '#f59e0b',
          bg: 'rgba(245, 158, 11, 0.12)',
          border: 'rgba(245, 158, 11, 0.25)',
          step: 1,
          icon: Clock
        };
    }
  };

  // Filter categorization
  const isOrderActive = (status = '') => {
    const s = String(status).toUpperCase();
    return ['CONFIRMED', 'IN_WAREHOUSE', 'PROCESSING', 'SHIPPED', 'PENDING', 'OUT_FOR_DELIVERY'].includes(s);
  };

  const isOrderDelivered = (status = '') => {
    const s = String(status).toUpperCase();
    return ['DELIVERED', 'FULFILLED', 'COMPLETED'].includes(s);
  };

  const isOrderCancelled = (status = '') => {
    const s = String(status).toUpperCase();
    return ['CANCELLED', 'REJECTED'].includes(s);
  };

  const filteredOrders = (orders || []).filter(order => {
    // 1. Status Filter
    if (filter === 'ACTIVE' && !isOrderActive(order.status)) return false;
    if (filter === 'DELIVERED' && !isOrderDelivered(order.status)) return false;
    if (filter === 'CANCELLED' && !isOrderCancelled(order.status)) return false;

    // 2. Search
    const searchLower = (search || '').trim().toLowerCase();
    if (!searchLower) return true;

    const nameMatch = (order.name || '').toLowerCase().includes(searchLower);
    const idMatch = (order.id || '').toLowerCase().includes(searchLower) || (order.fullId || '').toLowerCase().includes(searchLower);
    const dateMatch = (order.date || '').toLowerCase().includes(searchLower);

    return nameMatch || idMatch || dateMatch;
  });

  // Summary Metrics
  const activeCount = (orders || []).filter(o => isOrderActive(o.status)).length;
  const deliveredCount = (orders || []).filter(o => isOrderDelivered(o.status)).length;
  const totalSpent = (orders || [])
    .filter(o => !isOrderCancelled(o.status))
    .reduce((sum, o) => sum + (Number(o.price) || 0), 0);

  const trackerSteps = [
    { num: 1, label: 'Placed' },
    { num: 2, label: 'Confirmed' },
    { num: 3, label: 'Dispensed' },
    { num: 4, label: 'In Transit' }
  ];

  return (
    <div className="p-4 sm:p-8 max-w-6xl mx-auto space-y-8 animate-fade-in">
      {/* ========================================================================= */}
      {/* 1. PAGE HEADER & QUICK METRICS                                            */}
      {/* ========================================================================= */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 pb-6 border-b border-black/5 dark:border-white/10">
        <div>
          <div className="flex items-center gap-3 mb-2">
            <div className="w-10 h-10 rounded-2xl bg-brand-primary/10 border border-brand-primary/20 flex items-center justify-center text-brand-primary shadow-sm">
              <ShoppingBag size={22} />
            </div>
            <div>
              <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-slate-900 dark:text-white">
                My Orders
              </h1>
              <p className="text-xs sm:text-sm font-medium text-slate-500 dark:text-slate-400 mt-0.5">
                Track live autonomous fulfillment, delivery status, and prescription medications
              </p>
            </div>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-3">
          <button
            onClick={handleManualRefresh}
            className={`p-2.5 rounded-xl border border-black/10 dark:border-white/10 bg-white/50 dark:bg-white/5 text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10 transition-all shadow-sm ${refreshing ? 'animate-spin' : ''}`}
            title="Refresh Orders"
          >
            <RefreshCw size={16} />
          </button>

          <button
            onClick={() => navigate('/history')}
            className="px-4 py-2.5 rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-white/5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:border-brand-primary/40 transition-all flex items-center gap-2 shadow-sm"
          >
            <Calendar size={15} />
            <span>Full History</span>
          </button>

          <button
            onClick={() => navigate('/chat')}
            className="px-5 py-2.5 rounded-xl bg-brand-primary hover:bg-brand-secondary text-white text-xs font-black uppercase tracking-wider transition-all shadow-lg shadow-brand-primary/25 flex items-center gap-2"
          >
            <Plus size={16} />
            <span>Order Medicine</span>
          </button>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 2. STATS SUMMARY CARDS                                                    */}
      {/* ========================================================================= */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {/* Active Shipments Card */}
        <div className="p-5 rounded-2xl bg-white dark:bg-[#121929] border border-black/5 dark:border-white/10 shadow-sm relative overflow-hidden flex items-center justify-between">
          <div className="space-y-1">
            <span className="text-[10px] font-black uppercase tracking-widest text-slate-400 dark:text-slate-500">
              Active Shipments
            </span>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-black text-slate-900 dark:text-white">{activeCount}</span>
              {activeCount > 0 && (
                <span className="text-[11px] font-bold text-emerald-500 animate-pulse">● In Transit</span>
              )}
            </div>
          </div>
          <div className="w-11 h-11 rounded-xl bg-emerald-500/10 text-emerald-500 flex items-center justify-center">
            <Truck size={22} />
          </div>
        </div>

        {/* Delivered Orders Card */}
        <div className="p-5 rounded-2xl bg-white dark:bg-[#121929] border border-black/5 dark:border-white/10 shadow-sm relative overflow-hidden flex items-center justify-between">
          <div className="space-y-1">
            <span className="text-[10px] font-black uppercase tracking-widest text-slate-400 dark:text-slate-500">
              Successfully Delivered
            </span>
            <div className="text-2xl font-black text-slate-900 dark:text-white">
              {deliveredCount}
            </div>
          </div>
          <div className="w-11 h-11 rounded-xl bg-blue-500/10 text-blue-500 flex items-center justify-center">
            <ShieldCheck size={22} />
          </div>
        </div>

        {/* Total Spent Card */}
        <div className="p-5 rounded-2xl bg-white dark:bg-[#121929] border border-black/5 dark:border-white/10 shadow-sm relative overflow-hidden flex items-center justify-between">
          <div className="space-y-1">
            <span className="text-[10px] font-black uppercase tracking-widest text-slate-400 dark:text-slate-500">
              Total Order Value
            </span>
            <div className="text-2xl font-black text-brand-primary">
              ₹{totalSpent.toFixed(2)}
            </div>
          </div>
          <div className="w-11 h-11 rounded-xl bg-brand-primary/10 text-brand-primary flex items-center justify-center">
            <CreditCard size={22} />
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 3. SEARCH & STATUS FILTER TABS                                            */}
      {/* ========================================================================= */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4">
        {/* Filter Buttons */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1 sm:pb-0 no-scrollbar">
          {[
            { label: 'All Orders', value: 'ALL', count: (orders || []).length },
            { label: 'Active & In-Transit', value: 'ACTIVE', count: activeCount, highlight: activeCount > 0 },
            { label: 'Delivered', value: 'DELIVERED', count: deliveredCount },
            { label: 'Cancelled', value: 'CANCELLED', count: (orders || []).filter(o => isOrderCancelled(o.status)).length }
          ].map(tab => (
            <button
              key={tab.value}
              onClick={() => setFilter(tab.value)}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap flex items-center gap-2 ${filter === tab.value
                ? 'bg-brand-primary text-white shadow-md shadow-brand-primary/20'
                : 'bg-white dark:bg-white/5 text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10 border border-black/5 dark:border-white/5'
                }`}
            >
              <span>{tab.label}</span>
              <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${filter === tab.value
                ? 'bg-white/20 text-white'
                : tab.highlight
                  ? 'bg-emerald-500/15 text-emerald-500'
                  : 'bg-black/5 dark:bg-white/10 text-slate-400'
                }`}>
                {tab.count}
              </span>
            </button>
          ))}
        </div>

        {/* Search Bar */}
        <div className="relative min-w-[260px]">
          <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder="Search medicine, batch ID..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-10 pr-4 py-2 text-xs font-medium rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-white/5 text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:border-brand-primary/50 transition-all shadow-sm"
          />
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 4. ORDERS LISTING                                                         */}
      {/* ========================================================================= */}
      <div className="space-y-4">
        {loading ? (
          <div className="py-24 text-center rounded-3xl border border-black/5 dark:border-white/5 bg-white/50 dark:bg-white/5">
            <div className="w-10 h-10 border-3 border-brand-primary border-t-transparent rounded-full animate-spin mx-auto mb-4" />
            <p className="text-sm font-bold text-slate-400">Loading your pharmacy orders...</p>
          </div>
        ) : filteredOrders.length > 0 ? (
          filteredOrders.map((order, index) => {
            const config = getStatusConfig(order.status);
            const StatusIcon = config.icon;
            const isCancelled = isOrderCancelled(order.status);
            const isDelivered = isOrderDelivered(order.status);

            return (
              <motion.div
                key={order.fullId || order.id || index}
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: index * 0.05 }}
                className="group relative"
              >
                <div className="p-6 rounded-3xl bg-white dark:bg-[#0f172a] border border-black/5 dark:border-white/10 hover:border-brand-primary/30 transition-all duration-300 shadow-sm hover:shadow-xl hover:shadow-brand-primary/5 space-y-6">

                  {/* Top Bar: Order ID, Date, Amount, Status Badge */}
                  <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-black/5 dark:border-white/5">
                    <div className="flex items-center gap-3">
                      <span className="font-mono text-xs font-black px-2.5 py-1 rounded-lg bg-black/5 dark:bg-white/5 text-slate-700 dark:text-slate-300 border border-black/5 dark:border-white/5">
                        #{order.id}
                      </span>
                      <span className="text-xs text-slate-400 dark:text-slate-500 font-medium flex items-center gap-1.5">
                        <Calendar size={13} /> {order.date}
                      </span>
                      <span className="text-xs text-slate-400 dark:text-slate-500 font-medium">
                        • {order.paymentMethod || 'Online'} ({order.paymentStatus || 'Paid'})
                      </span>
                    </div>

                    <div className="flex items-center gap-3">
                      {/* Price Display */}
                      <span className="text-lg font-black text-slate-900 dark:text-white">
                        ₹{Number(order.price || 0).toFixed(2)}
                      </span>

                      {/* Status Badge */}
                      <span
                        style={{
                          background: config.bg,
                          color: config.color,
                          border: `1px solid ${config.border}`
                        }}
                        className="px-3 py-1 rounded-full text-xs font-black uppercase tracking-wider inline-flex items-center gap-1.5"
                      >
                        <StatusIcon size={13} />
                        <span>{config.label}</span>
                      </span>
                    </div>
                  </div>

                  {/* Middle Section: Items & Fulfillment Progress */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
                    {/* Left: Medicine Item Info (7 cols) */}
                    <div className="lg:col-span-7 flex items-start gap-4">
                      <div className="w-14 h-14 rounded-2xl bg-brand-primary/10 border border-brand-primary/20 flex items-center justify-center text-2xl shrink-0 shadow-inner">
                        💊
                      </div>
                      <div className="space-y-1.5 min-w-0 flex-1">
                        <h3 className="font-black text-base text-slate-900 dark:text-white truncate group-hover:text-brand-primary transition-colors">
                          {order.name}
                        </h3>
                        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400 font-medium">
                          <span className="inline-flex items-center gap-1 bg-black/5 dark:bg-white/5 px-2 py-0.5 rounded-md">
                            <Pill size={12} className="text-brand-primary" /> {order.dosage}
                          </span>
                          <span>•</span>
                          <span>{order.qty} Unit{order.qty > 1 ? 's' : ''}</span>
                          <span>•</span>
                          <span className="text-emerald-500 font-bold">
                            ETA: {order.estimate}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Right: Stepper Progress Tracker (5 cols) */}
                    <div className="lg:col-span-5 border-t lg:border-t-0 lg:border-l border-black/5 dark:border-white/5 pt-4 lg:pt-0 lg:pl-6">
                      {!isCancelled ? (
                        <div className="space-y-2">
                          <div className="flex justify-between text-[11px] font-bold text-slate-400 dark:text-slate-500">
                            <span>Order Placed</span>
                            <span>Dispensing</span>
                            <span>Delivery</span>
                          </div>

                          {/* Progress Line */}
                          <div className="w-full h-2 rounded-full bg-black/5 dark:bg-white/5 overflow-hidden relative">
                            <div
                              className="h-full rounded-full transition-all duration-700 bg-gradient-to-r from-brand-primary via-blue-500 to-emerald-500"
                              style={{
                                width: isDelivered ? '100%' : `${Math.min(100, Math.max(25, config.step * 25))}%`
                              }}
                            />
                          </div>

                          <div className="flex justify-between items-center text-[10px] text-slate-400 font-semibold">
                            <span>Prescription Approved</span>
                            <span className="text-brand-primary font-bold">{config.label}</span>
                          </div>
                        </div>
                      ) : (
                        <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs font-bold flex items-center gap-2">
                          <XCircle size={16} />
                          <span>Order was cancelled and payment refunded.</span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Bottom Footer: Details & Cancel Actions */}
                  <div className="flex items-center justify-between pt-4 border-t border-black/5 dark:border-white/5">
                    <span className="text-xs text-slate-400 dark:text-slate-500 font-medium">
                      Managed by Dr. Saahil AI Pharmacist Core
                    </span>

                    <div className="flex items-center gap-2">
                      {/* Cancel button if order is still active */}
                      {['PENDING', 'CONFIRMED', 'PROCESSING'].includes(String(order.status).toUpperCase()) && (
                        <button
                          onClick={() => {
                            if (window.confirm("Are you sure you want to cancel this prescription order?")) {
                              cancelOrder(order.fullId);
                            }
                          }}
                          className="px-4 py-2 rounded-xl text-xs font-bold text-red-400 hover:text-red-500 hover:bg-red-500/10 transition-all flex items-center gap-1.5"
                        >
                          <XCircle size={14} />
                          <span>Cancel</span>
                        </button>
                      )}

                      {/* Details Button */}
                      <button
                        onClick={() => navigate(`/orders/${order.fullId}`)}
                        className="px-4 py-2 rounded-xl text-xs font-bold bg-black/5 dark:bg-white/10 hover:bg-brand-primary hover:text-white text-slate-800 dark:text-slate-200 transition-all flex items-center gap-1.5 shadow-sm"
                      >
                        <span>View Details</span>
                        <ChevronRight size={14} />
                      </button>
                    </div>
                  </div>

                </div>
              </motion.div>
            );
          })
        ) : (
          /* Empty State */
          <div className="py-28 px-4 rounded-3xl border-2 border-dashed border-black/10 dark:border-white/10 bg-white/30 dark:bg-white/5 text-center space-y-4">
            <div className="w-16 h-16 rounded-3xl bg-brand-primary/10 border border-brand-primary/20 text-brand-primary flex items-center justify-center mx-auto shadow-sm">
              <Package size={28} />
            </div>
            <div>
              <h3 className="text-lg font-black text-slate-900 dark:text-white">
                {search ? 'No Matching Orders Found' : 'No Pharmacy Orders Yet'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto mt-1">
                {search
                  ? `No orders match your search term "${search}". Try clearing the search.`
                  : "Start a conversation with our AI Pharmacist to request prescribed medicines, check inventory, and order with 30-minute delivery."}
              </p>
            </div>
            {search ? (
              <button
                onClick={() => setSearch('')}
                className="px-5 py-2 rounded-xl bg-black/5 dark:bg-white/10 text-xs font-bold hover:bg-black/10 dark:hover:bg-white/15 transition-all text-slate-700 dark:text-slate-200"
              >
                Clear Search Filter
              </button>
            ) : (
              <button
                onClick={() => navigate('/chat')}
                className="px-6 py-2.5 rounded-xl bg-brand-primary hover:bg-brand-secondary text-white text-xs font-black uppercase tracking-wider transition-all shadow-lg shadow-brand-primary/25 inline-flex items-center gap-2"
              >
                <Sparkles size={15} />
                <span>Order with Dr. Saahil</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
