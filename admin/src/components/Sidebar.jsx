import { useState, useEffect, useCallback } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { createAdminSocket } from '../utils/socketHelper';
import {
  LayoutDashboard, Package, ShoppingCart,
  Settings, LogOut, Users, FileText, Bot, ShieldAlert
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { getDashboardStats } from '../utils/api';

const baseNavItems = [
  { to: '/dashboard', icon: LayoutDashboard, label: 'Dashboard' },
  { to: '/inventory', icon: Package, label: 'Inventory' },
  { to: '/orders', icon: ShoppingCart, label: 'Orders', key: 'orders' },
  { to: '/ai-intelligence', icon: Bot, label: 'Admin AI' },
  { to: '/prescriptions', icon: FileText, label: 'Prescriptions' },
  { to: '/governance', icon: ShieldAlert, label: 'Audit & Rules' },
  { to: '/manage-vendors', icon: Users, label: 'Manage Vendors' },
  { to: '/settings', icon: Settings, label: 'Settings' },
];

export default function Sidebar() {
  const { logout, user, token } = useAuth();
  const navigate = useNavigate();
  const [pendingOrdersCount, setPendingOrdersCount] = useState(0);

  const fetchPendingCount = useCallback(async () => {
    if (!token) return;
    try {
      const res = await getDashboardStats();
      setPendingOrdersCount(res.data?.pendingOrders ?? 0);
    } catch {
      // keep existing count on transient network errors
    }
  }, [token]);

  useEffect(() => {
    fetchPendingCount();
    const interval = setInterval(fetchPendingCount, 30000);

    const socket = createAdminSocket();

    socket.on('order_created', fetchPendingCount);
    socket.on('order_confirmed', fetchPendingCount);
    socket.on('order_updated_admin', fetchPendingCount);
    socket.on('order_updated', fetchPendingCount);

    return () => {
      clearInterval(interval);
      socket.disconnect();
    };
  }, [fetchPendingCount]);

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  return (
    <aside className="sidebar">
      <div className="sidebar-logo">
        <div className="logo-icon">💊</div>
        <div className="logo-text">
          <h2>AI Pharmacy</h2>
          <span>{user?.role === 'PLATFORM_MONITOR' ? 'Platform Monitor' : (user?.pharmacyName || 'Admin Panel')}</span>
        </div>
      </div>

      <nav className="sidebar-nav">
        {baseNavItems.map(({ to, icon: Icon, label, key }) => {
          const liveBadge = key === 'orders' && pendingOrdersCount > 0 ? String(pendingOrdersCount) : null;
          return (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
            >
              <Icon size={18} />
              {label}
              {liveBadge && <span className="nav-badge green">{liveBadge}</span>}
            </NavLink>
          );
        })}
      </nav>

      <div className="sidebar-footer">
        <button className="signout-btn" onClick={handleLogout}>
          <LogOut size={18} />
          Sign Out
        </button>
      </div>
    </aside>
  );
}
