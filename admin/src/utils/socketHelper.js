import { io } from 'socket.io-client';

/**
 * Create an authenticated admin/monitor Socket.IO client and join its scoped room.
 */
export function createAdminSocket() {
  const backendUrl = import.meta.env.VITE_BACKEND_URL || 'http://localhost:5000';
  const token = localStorage.getItem('token');
  let user = null;
  try {
    user = JSON.parse(localStorage.getItem('user'));
  } catch {
    user = null;
  }

  const socket = io(backendUrl, {
    auth: token ? { token } : undefined
  });

  const joinRoom = () => {
    socket.emit('join', {
      role: user?.role || 'ADMIN',
      userId: user?.id || user?._id || null
    });
  };

  if (socket.connected) joinRoom();
  socket.on('connect', joinRoom);
  return socket;
}
