import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

const KopargaonMap = ({ mapData, onSelectPharmacy }) => {
    const containerRef = useRef(null);
    const mapInstanceRef = useRef(null);
    const onSelectRef = useRef(onSelectPharmacy);

    useEffect(() => {
        onSelectRef.current = onSelectPharmacy;
    }, [onSelectPharmacy]);

    useEffect(() => {
        if (!containerRef.current || !mapData) return;

        // Clean up previous map instance on re-render
        if (mapInstanceRef.current) {
            mapInstanceRef.current.remove();
            mapInstanceRef.current = null;
        }

        const centerLat = mapData.center?.lat || 19.8885;
        const centerLng = mapData.center?.lng || 74.4780;

        const map = L.map(containerRef.current, {
            center: [centerLat, centerLng],
            zoom: 14,
            scrollWheelZoom: false
        });
        mapInstanceRef.current = map;

        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            attribution: '&copy; OpenStreetMap contributors'
        }).addTo(map);

        const bounds = [[centerLat, centerLng]];

        // User Marker
        const userIcon = L.divIcon({
            className: 'custom-user-pin',
            html: `<div style="background:#2563eb;color:white;border:2px solid white;border-radius:9999px;width:24px;height:24px;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:900;box-shadow:0 2px 8px rgba(0,0,0,0.4);">You</div>`,
            iconSize: [24, 24],
            iconAnchor: [12, 12]
        });
        L.marker([centerLat, centerLng], { icon: userIcon })
            .addTo(map)
            .bindPopup('<b>Your Location (Kopargaon)</b>');

        // Facility or Pharmacy Markers
        (mapData.markers || []).forEach((m, idx) => {
            if (typeof m.lat !== 'number' || typeof m.lng !== 'number') return;
            bounds.push([m.lat, m.lng]);

            const isHospital = mapData.type === 'HOSPITALS';
            const bg = isHospital
                ? (m.isSelected ? '#10b981' : (m.emergency24x7 ? '#ef4444' : '#f97316'))
                : (m.isSelected ? '#10b981' : '#6366f1');
            const label = isHospital ? (m.isSelected ? '★ 🏥' : '🏥') : `#${m.rank || idx + 1}`;

            const pinIcon = L.divIcon({
                className: 'custom-poi-pin',
                html: `<div style="background:${bg};color:white;border:2px solid white;border-radius:9999px;min-width:26px;height:26px;padding:0 6px;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:800;box-shadow:0 2px 8px rgba(0,0,0,0.4);">${label}</div>`,
                iconSize: [28, 28],
                iconAnchor: [14, 14]
            });

            const popupHtml = isHospital
                ? `<div style="font-size:12px;line-height:1.4;">
                    <strong>${m.name}</strong><br/>
                    <span style="color:#64748b">${m.specialty || m.category}</span><br/>
                    📍 ${m.distanceKm} km away<br/>
                    📞 <a href="tel:${m.phone || '108'}">${m.phone || '108'}</a>
                   </div>`
                : `<div style="font-size:12px;line-height:1.4;">
                    <strong>#${m.rank} ${m.name}</strong><br/>
                    📍 ${m.distanceKm} km · ⭐ ${m.rating}${m.totalPrice != null ? ` · ₹${m.totalPrice}` : ''}<br/>
                    <span style="color:#64748b">${m.address}</span>
                   </div>`;

            const marker = L.marker([m.lat, m.lng], { icon: pinIcon })
                .addTo(map)
                .bindPopup(popupHtml);

            if (m.isSelected && idx === 0) {
                marker.openPopup();
            }

            if (!isHospital) {
                marker.on('click', () => {
                    if (onSelectRef.current) onSelectRef.current(m.id);
                });
            }
        });

        if (bounds.length > 1) {
            map.fitBounds(bounds, { padding: [30, 30], maxZoom: 15 });
        }

        return () => {
            if (mapInstanceRef.current) {
                mapInstanceRef.current.remove();
                mapInstanceRef.current = null;
            }
        };
    }, [mapData]);

    return (
        <div className="mt-3 rounded-2xl overflow-hidden border border-brand-border-color shadow-lg">
            <div className="px-3 py-2 bg-black/20 flex items-center justify-between text-[10px] font-black uppercase tracking-widest">
                <span>
                    {mapData?.title || (mapData?.type === 'HOSPITALS'
                        ? '🗺️ Kopargaon Emergency Hospitals & Doctors Map'
                        : '🗺️ Kopargaon In-Stock Pharmacies Map (Ranked)')}
                </span>
                <span className="opacity-60">OpenStreetMap</span>
            </div>
            <div ref={containerRef} style={{ width: '100%', height: '220px', zIndex: 1 }} />
        </div>
    );
};

export default KopargaonMap;
