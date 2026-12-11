import React, { createContext, useContext, useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { useAuth } from './AuthContext';

const SocketContext = createContext();

export const useSocket = () => useContext(SocketContext);

export const SocketProvider = ({ children }) => {
    const { user } = useAuth();
    const [socket, setSocket] = useState(null);

    useEffect(() => {
        if (user) {
            const token = localStorage.getItem('token');
            const newSocket = io('http://localhost:5000', {
                transports: ['websocket'],
                auth: token ? { token } : undefined,
                query: { userId: user.id || user._id }
            });

            newSocket.on('connect', () => {
                console.log('Admin Socket connected:', newSocket.id);
                newSocket.emit('join', { role: user.role || 'ADMIN', userId: user.id || user._id });
            });

            setSocket(newSocket);

            return () => {
                newSocket.disconnect();
            };
        }
    }, [user]);

    return (
        <SocketContext.Provider value={socket}>
            {children}
        </SocketContext.Provider>
    );
};
